-- ============================================================================
-- FreshKart Migration 17: Complete Delivery Partner Management & Dispatch RPCs
-- Version: 1.0
-- Description:
--   1. Adds optional partner_accepted_at column to public.orders so assigned
--      delivery partners can formally accept a PACKED order before confirming pickup.
--   2. Enhances register_delivery_partner() with optional real email (falls back
--      to <10-digit-phone>@freshkart.local), strong bcrypt cost, and phone_verified=false.
--   3. Adds update_delivery_partner() admin-only RPC to edit name, phone, email,
--      active status, and optionally reset rider password securely.
--   4. Adds admin_assign_order_to_partner() admin-only RPC to assign PACKED orders
--      to active registered delivery partners (keeping Manual Dispatch Mode intact).
--   5. Adds partner_accept_order() RPC for active assigned riders to accept orders.
--   6. Tightens enforce_order_state_machine() so deactivated delivery partners
--      (is_active = false) cannot perform order status transitions even with a cached JWT.
--   No duplicate tables created. Existing RLS policies preserved.
-- ============================================================================

-- 1. Track rider acceptance on assigned orders
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS partner_accepted_at TIMESTAMPTZ DEFAULT NULL;

-- 2. Replace register_delivery_partner() (drop old 3-arg overload to prevent ambiguity)
DROP FUNCTION IF EXISTS public.register_delivery_partner(TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.register_delivery_partner(
    p_full_name TEXT,
    p_phone TEXT,
    p_password TEXT DEFAULT 'FreshKart@123',
    p_email TEXT DEFAULT NULL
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
    v_profile_email TEXT;
    v_auth_email TEXT;
    v_encrypted_pw TEXT;
    v_new_profile public.profiles%ROWTYPE;
BEGIN
    v_admin_id := auth.uid();
    IF v_admin_id IS NULL OR NOT public.is_admin(v_admin_id) THEN
        RAISE EXCEPTION 'Access Denied: Only active administrators can register delivery partners.';
    END IF;

    IF p_full_name IS NULL OR trim(p_full_name) = '' THEN
        RAISE EXCEPTION 'Partner full name is required.';
    END IF;

    v_clean_phone := regexp_replace(trim(COALESCE(p_phone, '')), '[\s-]', '', 'g');
    IF v_clean_phone ~ '^\+91[6-9][0-9]{9}$' THEN
        v_normalized_phone := v_clean_phone;
    ELSIF v_clean_phone ~ '^91[6-9][0-9]{9}$' THEN
        v_normalized_phone := '+' || v_clean_phone;
    ELSIF v_clean_phone ~ '^0[6-9][0-9]{9}$' THEN
        v_normalized_phone := '+91' || substring(v_clean_phone from 2);
    ELSIF v_clean_phone ~ '^[6-9][0-9]{9}$' THEN
        v_normalized_phone := '+91' || v_clean_phone;
    ELSE
        RAISE EXCEPTION 'Invalid mobile number. Please provide a valid 10-digit Indian mobile number.';
    END IF;

    IF p_password IS NULL OR length(p_password) < 6 THEN
        RAISE EXCEPTION 'Password must be at least 6 characters long.';
    END IF;

    IF NULLIF(trim(COALESCE(p_email, '')), '') IS NOT NULL THEN
        v_profile_email := lower(trim(p_email));
        IF v_profile_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
            RAISE EXCEPTION 'Invalid email address format.';
        END IF;
        v_auth_email := v_profile_email;
    ELSE
        v_profile_email := NULL;
        v_auth_email := substring(v_normalized_phone from 4) || '@freshkart.local';
    END IF;

    IF EXISTS (SELECT 1 FROM public.profiles WHERE phone_number = v_normalized_phone) THEN
        RAISE EXCEPTION 'A user or delivery partner with phone number % is already registered.', v_normalized_phone;
    END IF;

    IF v_profile_email IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles WHERE lower(email) = v_profile_email) THEN
        RAISE EXCEPTION 'A user or delivery partner with email % is already registered.', v_profile_email;
    END IF;

    IF EXISTS (SELECT 1 FROM auth.users WHERE phone = v_normalized_phone OR lower(email) = v_auth_email) THEN
        RAISE EXCEPTION 'An authentication account with this mobile number or email already exists.';
    END IF;

    v_user_id := gen_random_uuid();
    v_encrypted_pw := extensions.crypt(p_password, extensions.gen_salt('bf', 10));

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
        v_auth_email,
        v_encrypted_pw,
        timezone('utc', now()),
        v_normalized_phone,
        NULL,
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
        jsonb_build_object('full_name', trim(p_full_name)),
        false,
        timezone('utc', now()),
        timezone('utc', now())
    );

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
        jsonb_build_object('sub', v_user_id::text, 'email', v_auth_email, 'email_verified', true, 'phone_verified', false),
        'email',
        timezone('utc', now()),
        timezone('utc', now()),
        timezone('utc', now())
    );

    UPDATE public.profiles
    SET role = 'delivery_partner'::public.user_role,
        full_name = trim(p_full_name),
        phone_number = v_normalized_phone,
        phone_verified = false,
        email = v_profile_email,
        is_active = true,
        updated_at = timezone('utc', now())
    WHERE id = v_user_id
    RETURNING * INTO v_new_profile;

    IF NOT FOUND THEN
        INSERT INTO public.profiles (
            id,
            phone_number,
            phone_verified,
            email,
            full_name,
            role,
            is_active,
            created_at,
            updated_at
        ) VALUES (
            v_user_id,
            v_normalized_phone,
            false,
            v_profile_email,
            trim(p_full_name),
            'delivery_partner'::public.user_role,
            true,
            timezone('utc', now()),
            timezone('utc', now())
        )
        RETURNING * INTO v_new_profile;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'partner', row_to_json(v_new_profile),
        'login_email', v_auth_email,
        'message', 'Delivery partner registered successfully.'
    );
END;
$function$;

-- 3. Update / Edit / Reset Password / Activate-Deactivate Delivery Partner RPC
CREATE OR REPLACE FUNCTION public.update_delivery_partner(
    p_partner_id UUID,
    p_full_name TEXT DEFAULT NULL,
    p_phone TEXT DEFAULT NULL,
    p_email TEXT DEFAULT NULL,
    p_is_active BOOLEAN DEFAULT NULL,
    p_new_password TEXT DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
    v_admin_id UUID;
    v_existing public.profiles%ROWTYPE;
    v_clean_phone TEXT;
    v_normalized_phone TEXT;
    v_profile_email TEXT;
    v_auth_email TEXT;
    v_updated public.profiles%ROWTYPE;
BEGIN
    v_admin_id := auth.uid();
    IF v_admin_id IS NULL OR NOT public.is_admin(v_admin_id) THEN
        RAISE EXCEPTION 'Access Denied: Only active administrators can update delivery partners.';
    END IF;

    SELECT * INTO v_existing
    FROM public.profiles
    WHERE id = p_partner_id AND role = 'delivery_partner'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Delivery partner not found.';
    END IF;

    v_normalized_phone := v_existing.phone_number;
    IF p_phone IS NOT NULL AND trim(p_phone) <> '' THEN
        v_clean_phone := regexp_replace(trim(p_phone), '[\s-]', '', 'g');
        IF v_clean_phone ~ '^\+91[6-9][0-9]{9}$' THEN
            v_normalized_phone := v_clean_phone;
        ELSIF v_clean_phone ~ '^91[6-9][0-9]{9}$' THEN
            v_normalized_phone := '+' || v_clean_phone;
        ELSIF v_clean_phone ~ '^0[6-9][0-9]{9}$' THEN
            v_normalized_phone := '+91' || substring(v_clean_phone from 2);
        ELSIF v_clean_phone ~ '^[6-9][0-9]{9}$' THEN
            v_normalized_phone := '+91' || v_clean_phone;
        ELSE
            RAISE EXCEPTION 'Invalid mobile number. Please provide a valid 10-digit Indian mobile number.';
        END IF;

        IF EXISTS (SELECT 1 FROM public.profiles WHERE phone_number = v_normalized_phone AND id <> p_partner_id) THEN
            RAISE EXCEPTION 'Another user or delivery partner already uses phone number %.', v_normalized_phone;
        END IF;
        IF EXISTS (SELECT 1 FROM auth.users WHERE phone = v_normalized_phone AND id <> p_partner_id) THEN
            RAISE EXCEPTION 'Another authentication account already uses phone number %.', v_normalized_phone;
        END IF;
    END IF;

    IF p_email IS NOT NULL THEN
        IF trim(p_email) = '' THEN
            v_profile_email := NULL;
            v_auth_email := substring(v_normalized_phone from 4) || '@freshkart.local';
        ELSE
            v_profile_email := lower(trim(p_email));
            IF v_profile_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
                RAISE EXCEPTION 'Invalid email address format.';
            END IF;
            v_auth_email := v_profile_email;
        END IF;

        IF v_profile_email IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles WHERE lower(email) = v_profile_email AND id <> p_partner_id) THEN
            RAISE EXCEPTION 'Another account already uses email %.', v_profile_email;
        END IF;
        IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_auth_email AND id <> p_partner_id) THEN
            RAISE EXCEPTION 'Another authentication account already uses email %.', v_auth_email;
        END IF;
    ELSE
        v_profile_email := v_existing.email;
        SELECT email INTO v_auth_email FROM auth.users WHERE id = p_partner_id;
        -- Keep generated @freshkart.local alias synced when phone changes and no custom email exists
        IF v_profile_email IS NULL AND v_normalized_phone IS DISTINCT FROM v_existing.phone_number THEN
            v_auth_email := substring(v_normalized_phone from 4) || '@freshkart.local';
        END IF;
    END IF;

    IF p_new_password IS NOT NULL AND trim(p_new_password) <> '' THEN
        IF length(p_new_password) < 6 THEN
            RAISE EXCEPTION 'New password must be at least 6 characters long.';
        END IF;
    END IF;

    UPDATE auth.users
    SET
        email = v_auth_email,
        phone = v_normalized_phone,
        encrypted_password = CASE
            WHEN p_new_password IS NOT NULL AND trim(p_new_password) <> ''
                THEN extensions.crypt(p_new_password, extensions.gen_salt('bf', 10))
            ELSE encrypted_password
        END,
        email_confirmed_at = COALESCE(email_confirmed_at, timezone('utc', now())),
        updated_at = timezone('utc', now())
    WHERE id = p_partner_id;

    UPDATE auth.identities
    SET
        identity_data = jsonb_build_object(
            'sub', p_partner_id::text,
            'email', v_auth_email,
            'email_verified', true,
            'phone_verified', false
        ),
        updated_at = timezone('utc', now())
    WHERE user_id = p_partner_id AND provider = 'email';

    UPDATE public.profiles
    SET
        full_name = COALESCE(NULLIF(trim(p_full_name), ''), full_name),
        phone_number = v_normalized_phone,
        email = v_profile_email,
        is_active = COALESCE(p_is_active, is_active),
        updated_at = timezone('utc', now())
    WHERE id = p_partner_id
    RETURNING * INTO v_updated;

    RETURN jsonb_build_object(
        'success', true,
        'partner', row_to_json(v_updated),
        'login_email', v_auth_email,
        'message', 'Delivery partner updated successfully.'
    );
END;
$function$;

-- 4. Admin Assign Packed Order to Active Delivery Partner RPC
CREATE OR REPLACE FUNCTION public.admin_assign_order_to_partner(
    p_order_id UUID,
    p_delivery_partner_id UUID,
    p_notes TEXT DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_admin_id UUID;
    v_order public.orders%ROWTYPE;
    v_partner public.profiles%ROWTYPE;
    v_updated public.orders%ROWTYPE;
BEGIN
    v_admin_id := auth.uid();
    IF v_admin_id IS NULL OR NOT public.is_admin(v_admin_id) THEN
        RAISE EXCEPTION 'Access Denied: Only active administrators can assign delivery partners.';
    END IF;

    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order not found.';
    END IF;

    IF v_order.status <> 'PACKED' THEN
        RAISE EXCEPTION 'Orders can only be assigned to a delivery partner while in PACKED status (current: %).', v_order.status;
    END IF;

    SELECT * INTO v_partner
    FROM public.profiles
    WHERE id = p_delivery_partner_id AND role = 'delivery_partner' AND is_active = true;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Selected delivery partner is not active or does not exist.';
    END IF;

    UPDATE public.orders
    SET
        delivery_partner_id = v_partner.id,
        dispatch_person_name = v_partner.full_name,
        dispatch_person_phone = v_partner.phone_number,
        dispatch_notes = COALESCE(NULLIF(trim(p_notes), ''), dispatch_notes),
        partner_accepted_at = CASE
            WHEN delivery_partner_id IS DISTINCT FROM v_partner.id THEN NULL
            ELSE partner_accepted_at
        END,
        updated_at = timezone('utc', now())
    WHERE id = p_order_id
    RETURNING * INTO v_updated;

    INSERT INTO public.order_status_logs (
        order_id,
        previous_status,
        new_status,
        changed_by,
        remarks
    ) VALUES (
        p_order_id,
        v_order.status,
        v_order.status,
        v_admin_id,
        format('Assigned to delivery partner %s (%s)', v_partner.full_name, COALESCE(v_partner.phone_number, 'No phone'))
    );

    RETURN jsonb_build_object(
        'success', true,
        'order', row_to_json(v_updated),
        'message', format('Order %s assigned to %s.', v_updated.order_number, v_partner.full_name)
    );
END;
$function$;

-- 5. Delivery Partner Accept Order RPC (formal acceptance before confirming pickup)
CREATE OR REPLACE FUNCTION public.partner_accept_order(p_order_id UUID)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_caller_id UUID;
    v_order public.orders%ROWTYPE;
    v_updated public.orders%ROWTYPE;
BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL OR NOT public.is_delivery_partner(v_caller_id) THEN
        RAISE EXCEPTION 'Access Denied: Only active delivery partners can accept assigned orders.';
    END IF;

    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND OR v_order.delivery_partner_id IS DISTINCT FROM v_caller_id THEN
        RAISE EXCEPTION 'Access Denied: Order is not assigned to you.';
    END IF;

    IF v_order.status <> 'PACKED' THEN
        RAISE EXCEPTION 'Only PACKED orders can be accepted (current status: %).', v_order.status;
    END IF;

    IF v_order.partner_accepted_at IS NOT NULL THEN
        RETURN jsonb_build_object(
            'success', true,
            'order', row_to_json(v_order),
            'message', 'Order already accepted.'
        );
    END IF;

    UPDATE public.orders
    SET
        partner_accepted_at = timezone('utc', now()),
        updated_at = timezone('utc', now())
    WHERE id = p_order_id
    RETURNING * INTO v_updated;

    INSERT INTO public.order_status_logs (
        order_id,
        previous_status,
        new_status,
        changed_by,
        remarks
    ) VALUES (
        p_order_id,
        v_order.status,
        v_order.status,
        v_caller_id,
        'Order accepted by assigned delivery partner'
    );

    RETURN jsonb_build_object(
        'success', true,
        'order', row_to_json(v_updated),
        'message', format('Order %s accepted. Ready for pickup.', v_updated.order_number)
    );
END;
$function$;

-- 6. Tighten enforce_order_state_machine() so deactivated riders cannot mutate orders
CREATE OR REPLACE FUNCTION public.enforce_order_state_machine()
RETURNS TRIGGER AS $$
DECLARE
    v_executing_role public.user_role;
    v_is_admin BOOLEAN;
    v_is_active_partner BOOLEAN;
BEGIN
    v_executing_role := COALESCE(public.get_current_role(), 'customer'::public.user_role);
    v_is_admin := public.is_admin(auth.uid());
    v_is_active_partner := public.is_delivery_partner(auth.uid());

    IF NOT v_is_admin THEN
        IF NEW.delivery_partner_id IS DISTINCT FROM OLD.delivery_partner_id OR
           NEW.dispatch_person_name IS DISTINCT FROM OLD.dispatch_person_name OR
           NEW.dispatch_person_phone IS DISTINCT FROM OLD.dispatch_person_phone OR
           NEW.dispatch_notes IS DISTINCT FROM OLD.dispatch_notes THEN
            RAISE EXCEPTION 'Access Denied: Only administrators can assign or modify dispatch details.';
        END IF;

        IF NEW.subtotal IS DISTINCT FROM OLD.subtotal OR
           NEW.delivery_fee IS DISTINCT FROM OLD.delivery_fee OR
           NEW.total_amount IS DISTINCT FROM OLD.total_amount OR
           NEW.delivery_address IS DISTINCT FROM OLD.delivery_address OR
           NEW.distance_km IS DISTINCT FROM OLD.distance_km THEN
            RAISE EXCEPTION 'Access Denied: Order totals and delivery snapshots cannot be modified by customers or partners.';
        END IF;

        IF v_executing_role = 'customer' THEN
            IF NEW.cod_status IS DISTINCT FROM OLD.cod_status OR
               NEW.cod_collected_amount IS DISTINCT FROM OLD.cod_collected_amount OR
               NEW.cod_collected_at IS DISTINCT FROM OLD.cod_collected_at OR
               NEW.cash_settlement_id IS DISTINCT FROM OLD.cash_settlement_id OR
               NEW.partner_accepted_at IS DISTINCT FROM OLD.partner_accepted_at THEN
                RAISE EXCEPTION 'Access Denied: Customers cannot modify payment or delivery acceptance status.';
            END IF;
        END IF;
    END IF;

    IF NEW.status = OLD.status THEN
        IF NEW.cod_status IS DISTINCT FROM OLD.cod_status THEN
            IF NOT v_is_admin THEN
                RAISE EXCEPTION 'Access Denied: Only administrators can update payment status.';
            END IF;

            IF OLD.cod_status = 'SETTLED_WITH_ADMIN' THEN
                RAISE EXCEPTION 'Duplicate Payment Prevented: Cash has already been confirmed and recorded for this order.';
            END IF;

            IF NEW.cod_status = 'SETTLED_WITH_ADMIN' THEN
                IF OLD.status <> 'DELIVERED' THEN
                    RAISE EXCEPTION 'Invalid Payment Update: COD cash can only be confirmed after the order is marked Delivered.';
                END IF;
                NEW.cod_collected_amount := COALESCE(NEW.cod_collected_amount, OLD.total_amount);
                NEW.cod_collected_at := COALESCE(NEW.cod_collected_at, timezone('utc'::text, now()));
            ELSE
                RAISE EXCEPTION 'Invalid COD Status Modification: Cannot revert or manually alter payment status to %.', NEW.cod_status;
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    IF OLD.status = 'DELIVERED' THEN
        RAISE EXCEPTION 'Invalid State Transition: Delivered orders cannot be modified.';
    END IF;

    IF OLD.status = 'CANCELLED' THEN
        RAISE EXCEPTION 'Invalid State Transition: Cancelled orders cannot be modified.';
    END IF;

    CASE OLD.status
        WHEN 'PLACED' THEN
            IF NEW.status = 'CONFIRMED' THEN
                IF NOT v_is_admin THEN
                    RAISE EXCEPTION 'Access Denied: Only administrators can confirm orders.';
                END IF;
                NEW.confirmed_at := timezone('utc'::text, now());
            ELSIF NEW.status = 'CANCELLED' THEN
                IF NOT (v_is_admin OR auth.uid() = OLD.customer_id) THEN
                    RAISE EXCEPTION 'Access Denied: You cannot cancel this order.';
                END IF;
                NEW.cancelled_at := timezone('utc'::text, now());
                NEW.cancelled_by := CASE WHEN v_is_admin THEN 'admin'::public.user_role ELSE v_executing_role END;
            ELSE
                RAISE EXCEPTION 'Invalid State Transition: Order in PLACED state can only move to CONFIRMED or CANCELLED.';
            END IF;

        WHEN 'CONFIRMED' THEN
            IF NEW.status = 'PACKED' THEN
                IF NOT v_is_admin THEN
                    RAISE EXCEPTION 'Access Denied: Only administrators can mark orders as PACKED.';
                END IF;
                NEW.packed_at := timezone('utc'::text, now());
            ELSIF NEW.status = 'CANCELLED' THEN
                IF NOT v_is_admin THEN
                    RAISE EXCEPTION 'Customer cannot cancel once order is confirmed. Contact store support.';
                END IF;
                NEW.cancelled_at := timezone('utc'::text, now());
                NEW.cancelled_by := 'admin'::public.user_role;
            ELSE
                RAISE EXCEPTION 'Invalid State Transition: Order in CONFIRMED state can only move to PACKED or CANCELLED.';
            END IF;

        WHEN 'PACKED' THEN
            IF NEW.status = 'OUT_FOR_DELIVERY' THEN
                -- Admin can dispatch either via registered partner OR Manual Dispatch Mode.
                -- Delivery partner must be ACTIVE and explicitly assigned to this order.
                IF NOT (v_is_admin OR (v_is_active_partner AND NEW.delivery_partner_id IS NOT NULL AND auth.uid() = NEW.delivery_partner_id)) THEN
                    RAISE EXCEPTION 'Access Denied: Only an administrator or the active assigned delivery partner can dispatch this order.';
                END IF;
                NEW.dispatched_at := timezone('utc'::text, now());
            ELSIF NEW.status = 'CANCELLED' THEN
                IF NOT v_is_admin THEN
                    RAISE EXCEPTION 'Access Denied: Only administrators can cancel packed orders.';
                END IF;
                NEW.cancelled_at := timezone('utc'::text, now());
                NEW.cancelled_by := 'admin'::public.user_role;
            ELSE
                RAISE EXCEPTION 'Invalid State Transition: Order in PACKED state can only move to OUT_FOR_DELIVERY or CANCELLED.';
            END IF;

        WHEN 'OUT_FOR_DELIVERY' THEN
            IF NEW.status = 'DELIVERED' THEN
                IF NOT (v_is_admin OR (v_is_active_partner AND OLD.delivery_partner_id IS NOT NULL AND auth.uid() = OLD.delivery_partner_id)) THEN
                    RAISE EXCEPTION 'Access Denied: Only an administrator or the active assigned delivery partner can complete delivery.';
                END IF;
                NEW.delivered_at := timezone('utc'::text, now());

                IF NOT v_is_admin AND OLD.delivery_partner_id IS NOT NULL THEN
                    NEW.cod_status := 'HELD_BY_PARTNER';
                    NEW.cod_collected_amount := COALESCE(NEW.cod_collected_amount, OLD.total_amount);
                    NEW.cod_collected_at := timezone('utc'::text, now());
                END IF;
            ELSIF NEW.status = 'CANCELLED' THEN
                IF NOT v_is_admin THEN
                    RAISE EXCEPTION 'Access Denied: Only administrators can cancel dispatched orders.';
                END IF;
                NEW.cancelled_at := timezone('utc'::text, now());
                NEW.cancelled_by := 'admin'::public.user_role;
            ELSE
                RAISE EXCEPTION 'Invalid State Transition: Dispatched order can only move to DELIVERED or CANCELLED.';
            END IF;

        ELSE
            RAISE EXCEPTION 'Unknown order status: %', OLD.status;
    END CASE;

    IF NEW.status = 'CANCELLED' AND (NEW.cancellation_reason IS NULL OR trim(NEW.cancellation_reason) = '') THEN
        NEW.cancellation_reason := 'Cancelled by ' || v_executing_role::text;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 7. Explicit Grants
GRANT EXECUTE ON FUNCTION public.register_delivery_partner(TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_delivery_partner(UUID, TEXT, TEXT, TEXT, BOOLEAN, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_assign_order_to_partner(UUID, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.partner_accept_order(UUID) TO authenticated;
