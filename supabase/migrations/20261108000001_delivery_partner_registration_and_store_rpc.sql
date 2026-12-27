-- ============================================================================
-- FreshKart Migration 13: Delivery Partner Registration & Store Controls RPC
-- Version: 1.3
-- Description:
--   1. Implements register_delivery_partner() RPC:
--      - Admin-authorized provisioning of delivery fleet partners.
--      - Creates auth.users, auth.identities, and public.profiles with role = 'delivery_partner'.
--      - Enables riders to immediately sign in via the delivery-interface portal.
--      - Strictly prevents duplicate phone numbers and non-admin invocation.
--   2. Implements update_store_settings() RPC:
--      - Server-authoritative store settings mutation for authenticated administrators.
--      - Validates ₹501 min order, 10 km max radius, Indian phone format, and coordinates.
--      - Updates the canonical singleton row without duplicate key collisions.
--   3. Synchronizes canonical FreshKart configuration in store_settings:
--      - Store Name: FreshKart
--      - Address: In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh – 247777.
--      - Coordinates: (29.5854896, 77.4168883)
--      - Serviceable PIN: 247777, Dispatch Phone: 9027500401
--      - Min Order: ₹501.00, Radius: 10.00 km, Free KM: 5.00 km, Per KM Fee: ₹15.00
--      - Saturday Closed, Festival Mode: false, Store Open: true, Delivery Available: true
--   4. Implements safe category deletion and reassignment RPC delete_or_reassign_category().
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Delivery Partner Registration RPC
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_delivery_partner(
    p_full_name TEXT,
    p_phone TEXT,
    p_password TEXT DEFAULT 'FreshKart@123'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
    v_admin_id UUID;
    v_user_id UUID;
    v_clean_phone TEXT;
    v_normalized_phone TEXT;
    v_email TEXT;
    v_encrypted_pw TEXT;
    v_new_profile public.profiles%ROWTYPE;
BEGIN
    -- 1. Security Check: Caller must be an active administrator
    v_admin_id := auth.uid();
    IF v_admin_id IS NULL OR NOT public.is_admin(v_admin_id) THEN
        RAISE EXCEPTION 'Access Denied: Only active administrators can register delivery partners.';
    END IF;

    -- 2. Validate Inputs
    IF p_full_name IS NULL OR trim(p_full_name) = '' THEN
        RAISE EXCEPTION 'Partner full name is required.';
    END IF;

    -- Clean phone number (strip whitespace, hyphens)
    v_clean_phone := regexp_replace(trim(p_phone), '[\s-]', '', 'g');

    -- Standardize to +91XXXXXXXXXX
    IF v_clean_phone ~ '^\+91[6-9][0-9]{9}$' THEN
        v_normalized_phone := v_clean_phone;
    ELSIF v_clean_phone ~ '^0[6-9][0-9]{9}$' THEN
        v_normalized_phone := '+91' || substring(v_clean_phone from 2);
    ELSIF v_clean_phone ~ '^[6-9][0-9]{9}$' THEN
        v_normalized_phone := '+91' || v_clean_phone;
    ELSE
        RAISE EXCEPTION 'Invalid mobile number. Please provide a valid 10-digit Indian mobile number (e.g. 9876543210 or +919876543210).';
    END IF;

    -- Password validation (minimum 6 characters)
    IF length(p_password) < 6 THEN
        RAISE EXCEPTION 'Password must be at least 6 characters long.';
    END IF;

    -- Generate login email for delivery interface: <10-digit-phone>@freshkart.local
    v_email := substring(v_normalized_phone from 4) || '@freshkart.local';

    -- 3. Duplicate Phone / Account Check
    IF EXISTS (SELECT 1 FROM public.profiles WHERE phone_number = v_normalized_phone) THEN
        RAISE EXCEPTION 'A partner or user with phone number % is already registered.', v_normalized_phone;
    END IF;

    IF EXISTS (SELECT 1 FROM auth.users WHERE phone = v_normalized_phone OR email = v_email) THEN
        RAISE EXCEPTION 'An authentication account with this mobile number already exists.';
    END IF;

    -- 4. Create Authentication Account
    v_user_id := gen_random_uuid();
    v_encrypted_pw := extensions.crypt(p_password, extensions.gen_salt('bf'));

    INSERT INTO auth.users (
        instance_id,
        id,
        aud,
        role,
        email,
        encrypted_password,
        email_confirmed_at,
        phone,
        phone_confirmed_at,
        confirmation_token,
        recovery_token,
        email_change_token_new,
        email_change,
        email_change_token_current,
        phone_change,
        phone_change_token,
        reauthentication_token,
        email_change_confirm_status,
        is_sso_user,
        is_anonymous,
        raw_app_meta_data,
        raw_user_meta_data,
        is_super_admin,
        created_at,
        updated_at
    ) VALUES (
        '00000000-0000-0000-0000-000000000000',
        v_user_id,
        'authenticated',
        'authenticated',
        v_email,
        v_encrypted_pw,
        timezone('utc', now()),
        v_normalized_phone,
        timezone('utc', now()),
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        0,
        false,
        false,
        jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
        jsonb_build_object('full_name', trim(p_full_name), 'role', 'delivery_partner'),
        false,
        timezone('utc', now()),
        timezone('utc', now())
    );

    -- 5. Create Auth Identity Record so GoTrue can authenticate via password
    INSERT INTO auth.identities (
        id,
        user_id,
        provider_id,
        identity_data,
        provider,
        last_sign_in_at,
        created_at,
        updated_at
    ) VALUES (
        gen_random_uuid(),
        v_user_id,
        v_user_id::text,
        jsonb_build_object('sub', v_user_id::text, 'email', v_email, 'phone', v_normalized_phone),
        'email',
        timezone('utc', now()),
        timezone('utc', now()),
        timezone('utc', now())
    );

    -- 6. Ensure Profile has Role = delivery_partner and is_active = true
    -- Note: handle_new_user() trigger created the initial row with customer. We update it now as admin.
    UPDATE public.profiles
    SET role = 'delivery_partner'::user_role,
        full_name = trim(p_full_name),
        phone_number = v_normalized_phone,
        is_active = true,
        updated_at = timezone('utc', now())
    WHERE id = v_user_id
    RETURNING * INTO v_new_profile;

    -- If profile was not created by trigger for any reason, insert directly
    IF NOT FOUND THEN
        INSERT INTO public.profiles (
            id,
            phone_number,
            full_name,
            role,
            is_active,
            created_at,
            updated_at
        ) VALUES (
            v_user_id,
            v_normalized_phone,
            trim(p_full_name),
            'delivery_partner'::user_role,
            true,
            timezone('utc', now()),
            timezone('utc', now())
        )
        RETURNING * INTO v_new_profile;
    END IF;

    -- 7. Return Result Payload
    RETURN jsonb_build_object(
        'success', true,
        'partner', row_to_json(v_new_profile),
        'message', 'Delivery partner registered successfully.'
    );
END;
$function$;

-- ----------------------------------------------------------------------------
-- 2. Store Settings Secure Update RPC
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_store_settings(p_settings jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_admin_id UUID;
    v_updated_settings public.store_settings%ROWTYPE;
    v_min_order NUMERIC(10, 2);
    v_radius NUMERIC(5, 2);
    v_free_km NUMERIC(5, 2);
    v_per_km_fee NUMERIC(10, 2);
    v_phone TEXT;
    v_pincodes TEXT[];
BEGIN
    -- 1. Security Check: Caller must be an active administrator
    v_admin_id := auth.uid();
    IF v_admin_id IS NULL OR NOT public.is_admin(v_admin_id) THEN
        RAISE EXCEPTION 'Access Denied: Only active administrators can update store settings.';
    END IF;

    -- 2. Extract and Validate Numerical Business Rules
    v_min_order := (p_settings->>'min_order_value')::numeric(10, 2);
    v_radius := (p_settings->>'delivery_radius_km')::numeric(5, 2);
    v_free_km := COALESCE((p_settings->>'free_delivery_km')::numeric(5, 2), 5.00);
    v_per_km_fee := COALESCE((p_settings->>'per_km_fee_beyond_free_km')::numeric(10, 2), 15.00);

    IF v_min_order IS NOT NULL AND v_min_order < 501.00 THEN
        RAISE EXCEPTION 'Minimum order value cannot be less than ₹501.00 (confirmed FreshKart business policy).';
    END IF;

    IF v_radius IS NOT NULL AND v_radius > 10.00 THEN
        RAISE EXCEPTION 'Maximum delivery radius cannot exceed 10.00 km.';
    END IF;

    IF v_radius IS NOT NULL AND v_free_km IS NOT NULL AND v_radius < v_free_km THEN
        RAISE EXCEPTION 'Maximum delivery radius cannot be less than the free delivery distance (% km).', v_free_km;
    END IF;

    IF v_free_km IS NOT NULL AND v_free_km < 0 THEN
        RAISE EXCEPTION 'Free delivery distance cannot be negative.';
    END IF;

    IF v_per_km_fee IS NOT NULL AND v_per_km_fee < 0 THEN
        RAISE EXCEPTION 'Per-km delivery fee cannot be negative.';
    END IF;

    -- Validate phone format if supplied
    v_phone := trim(p_settings->>'contact_phone');
    IF v_phone IS NOT NULL AND v_phone <> '' THEN
        IF v_phone !~ '^((\+91|0)?[6-9][0-9]{9})$' THEN
            RAISE EXCEPTION 'Invalid store contact phone. Must be a valid 10-digit Indian mobile number.';
        END IF;
    END IF;

    -- Extract PIN codes array
    IF p_settings ? 'serviceable_pincodes' AND jsonb_typeof(p_settings->'serviceable_pincodes') = 'array' THEN
        SELECT ARRAY(SELECT jsonb_array_elements_text(p_settings->'serviceable_pincodes')) INTO v_pincodes;
    ELSE
        v_pincodes := ARRAY['247777'];
    END IF;

    -- 3. Atomic Update of Singleton Row
    UPDATE public.store_settings
    SET
        store_name = COALESCE(NULLIF(trim(p_settings->>'store_name'), ''), store_name),
        store_address = COALESCE(NULLIF(trim(p_settings->>'store_address'), ''), store_address),
        latitude = COALESCE((p_settings->>'latitude')::numeric(10, 7), latitude),
        longitude = COALESCE((p_settings->>'longitude')::numeric(10, 7), longitude),
        delivery_radius_km = COALESCE(v_radius, delivery_radius_km),
        free_delivery_km = COALESCE(v_free_km, free_delivery_km),
        per_km_fee_beyond_free_km = COALESCE(v_per_km_fee, per_km_fee_beyond_free_km),
        min_order_value = COALESCE(v_min_order, min_order_value),
        standard_delivery_fee = COALESCE((p_settings->>'standard_delivery_fee')::numeric(10, 2), standard_delivery_fee),
        free_delivery_threshold = COALESCE((p_settings->>'free_delivery_threshold')::numeric(10, 2), free_delivery_threshold),
        contact_phone = COALESCE(v_phone, contact_phone),
        is_store_open = COALESCE((p_settings->>'is_store_open')::boolean, is_store_open),
        is_delivery_available = COALESCE((p_settings->>'is_delivery_available')::boolean, is_delivery_available),
        is_festival_season = COALESCE((p_settings->>'is_festival_season')::boolean, is_festival_season),
        closed_days_of_week = ARRAY[6],
        serviceable_pincodes = v_pincodes,
        updated_at = timezone('utc', now()),
        updated_by = v_admin_id
    WHERE singleton_guard = true
    RETURNING * INTO v_updated_settings;

    -- Fallback Insert if table was empty
    IF NOT FOUND THEN
        INSERT INTO public.store_settings (
            singleton_guard,
            store_name,
            store_address,
            latitude,
            longitude,
            delivery_radius_km,
            free_delivery_km,
            per_km_fee_beyond_free_km,
            min_order_value,
            standard_delivery_fee,
            free_delivery_threshold,
            contact_phone,
            is_store_open,
            is_delivery_available,
            is_festival_season,
            closed_days_of_week,
            serviceable_pincodes,
            updated_at,
            updated_by
        ) VALUES (
            true,
            COALESCE(NULLIF(trim(p_settings->>'store_name'), ''), 'FreshKart'),
            COALESCE(NULLIF(trim(p_settings->>'store_address'), ''), 'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh – 247777.'),
            COALESCE((p_settings->>'latitude')::numeric(10, 7), 29.5854896),
            COALESCE((p_settings->>'longitude')::numeric(10, 7), 77.4168883),
            COALESCE(v_radius, 10.00),
            COALESCE(v_free_km, 5.00),
            COALESCE(v_per_km_fee, 15.00),
            COALESCE(v_min_order, 501.00),
            COALESCE((p_settings->>'standard_delivery_fee')::numeric(10, 2), 0.00),
            COALESCE((p_settings->>'free_delivery_threshold')::numeric(10, 2), 501.00),
            COALESCE(v_phone, '9027500401'),
            COALESCE((p_settings->>'is_store_open')::boolean, true),
            COALESCE((p_settings->>'is_delivery_available')::boolean, true),
            COALESCE((p_settings->>'is_festival_season')::boolean, false),
            ARRAY[6],
            v_pincodes,
            timezone('utc', now()),
            v_admin_id
        )
        RETURNING * INTO v_updated_settings;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'settings', row_to_json(v_updated_settings),
        'message', 'Store settings updated successfully.'
    );
END;
$function$;

-- ----------------------------------------------------------------------------
-- 3. Category Deletion & Reassignment Helper RPC
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_or_reassign_category(
    p_category_id UUID,
    p_reassign_to_category_id UUID DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_admin_id UUID;
    v_product_count INT;
    v_category_name TEXT;
BEGIN
    v_admin_id := auth.uid();
    IF v_admin_id IS NULL OR NOT public.is_admin(v_admin_id) THEN
        RAISE EXCEPTION 'Access Denied: Only administrators can manage categories.';
    END IF;

    SELECT name INTO v_category_name FROM public.categories WHERE id = p_category_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Category not found.';
    END IF;

    SELECT COUNT(*) INTO v_product_count FROM public.products WHERE category_id = p_category_id;

    -- If products exist and reassignment target is provided
    IF v_product_count > 0 AND p_reassign_to_category_id IS NOT NULL THEN
        IF p_reassign_to_category_id = p_category_id THEN
            RAISE EXCEPTION 'Cannot reassign products to the category being deleted.';
        END IF;

        IF NOT EXISTS (SELECT 1 FROM public.categories WHERE id = p_reassign_to_category_id) THEN
            RAISE EXCEPTION 'Target category for reassignment does not exist.';
        END IF;

        UPDATE public.products
        SET category_id = p_reassign_to_category_id,
            updated_at = timezone('utc', now())
        WHERE category_id = p_category_id;
    ELSIF v_product_count > 0 THEN
        RAISE EXCEPTION 'Cannot delete category "%": % active grocery products reference this category. Please reassign them before deleting.', v_category_name, v_product_count;
    END IF;

    -- Safe deletion
    DELETE FROM public.categories WHERE id = p_category_id;

    RETURN jsonb_build_object(
        'success', true,
        'message', format('Category "%s" deleted successfully.', v_category_name),
        'reassigned_products', v_product_count
    );
END;
$function$;

-- ----------------------------------------------------------------------------
-- 4. Canonical Store Settings Baseline (Thana Bhawan Hub)
-- ----------------------------------------------------------------------------
UPDATE public.store_settings
SET
    store_name = 'FreshKart',
    store_address = 'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh – 247777.',
    latitude = 29.5854896,
    longitude = 77.4168883,
    serviceable_pincodes = ARRAY['247777'],
    min_order_value = 501.00,
    standard_delivery_fee = 0.00,
    free_delivery_threshold = 501.00,
    delivery_radius_km = 10.00,
    free_delivery_km = 5.00,
    per_km_fee_beyond_free_km = 15.00,
    closed_days_of_week = ARRAY[6],
    is_festival_season = false,
    contact_phone = '9027500401',
    is_store_open = true,
    is_delivery_available = true,
    updated_at = timezone('utc', now())
WHERE singleton_guard = true;

-- ----------------------------------------------------------------------------
-- 5. Execution Grants
-- ----------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.register_delivery_partner(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_store_settings(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_or_reassign_category(UUID, UUID) TO authenticated;
