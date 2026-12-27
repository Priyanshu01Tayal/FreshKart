-- ============================================================================
-- FreshKart Migration: Store Settings Admin INSERT Policy & FreshKart Config
-- Version: 1.2
-- Description:
--   1. Adds missing INSERT RLS policy on store_settings for authenticated admins.
--      Without this policy, Supabase client upsert (HTTP POST) operations fail
--      with 403 Forbidden even when executed by authenticated admins.
--   2. Synchronizes confirmed FreshKart store configuration (Thana Bhawan,
--      PIN 247777, min order ₹501, max radius 10 km, phone 9027500401,
--      Saturday closed, Festival Mode false).
--   3. Sets address_verification_logs_address_id_fkey to DEFERRABLE INITIALLY DEFERRED
--      so BEFORE INSERT triggers can log address submissions without FK violations.
--   4. Harmonizes place_order() with public.orders schema (delivery_address JSONB)
--      and drops legacy ambiguous overloads.
-- ============================================================================

-- 1. Grant INSERT Policy to Authenticated Admins
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE tablename = 'store_settings'
          AND policyname = 'Admins can insert store settings'
    ) THEN
        CREATE POLICY "Admins can insert store settings"
            ON public.store_settings FOR INSERT
            TO authenticated
            WITH CHECK (public.is_admin(auth.uid()));
    END IF;
END $$;

-- 2. Synchronize Confirmed FreshKart Store Configuration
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
    updated_at = timezone('utc'::text, now())
WHERE singleton_guard = true;

-- 3. Fallback Insert in Case Singleton Row Does Not Exist
INSERT INTO public.store_settings (
    singleton_guard,
    store_name,
    store_address,
    latitude,
    longitude,
    serviceable_pincodes,
    min_order_value,
    standard_delivery_fee,
    free_delivery_threshold,
    delivery_radius_km,
    free_delivery_km,
    per_km_fee_beyond_free_km,
    closed_days_of_week,
    is_festival_season,
    contact_phone,
    is_store_open,
    is_delivery_available,
    updated_at
)
SELECT
    true,
    'FreshKart',
    'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh – 247777.',
    29.5854896,
    77.4168883,
    ARRAY['247777'],
    501.00,
    0.00,
    501.00,
    10.00,
    5.00,
    15.00,
    ARRAY[6],
    false,
    '9027500401',
    true,
    true,
    timezone('utc'::text, now())
WHERE NOT EXISTS (SELECT 1 FROM public.store_settings WHERE singleton_guard = true);

-- 4. Make address_verification_logs Foreign Key Deferrable
DO $$
BEGIN
    ALTER TABLE public.address_verification_logs
        DROP CONSTRAINT IF EXISTS address_verification_logs_address_id_fkey,
        ADD CONSTRAINT address_verification_logs_address_id_fkey
        FOREIGN KEY (address_id) REFERENCES public.addresses(id) ON DELETE CASCADE
        DEFERRABLE INITIALLY DEFERRED;
EXCEPTION WHEN OTHERS THEN
    NULL;
END $$;

-- 5. Drop Legacy 3-Argument Overload of place_order to Prevent Call Ambiguity
DROP FUNCTION IF EXISTS public.place_order(UUID, JSONB, TEXT);

-- 6. Canonical place_order Implementation using delivery_address JSONB column
CREATE OR REPLACE FUNCTION public.place_order(
    p_address_id UUID,
    p_items JSONB,
    p_customer_notes TEXT DEFAULT NULL,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_user_id UUID;
    v_store public.store_settings%ROWTYPE;
    v_address public.addresses%ROWTYPE;
    v_distance_km NUMERIC := NULL;
    v_order_id UUID;
    v_order_number TEXT;
    v_subtotal NUMERIC(10, 2) := 0.00;
    v_delivery_fee NUMERIC(10, 2) := 0.00;
    v_total_amount NUMERIC(10, 2) := 0.00;
    v_today_isodow INT;

    -- Existing order check for idempotency
    v_existing_order RECORD;

    -- Cursor variables for items
    v_item RECORD;
    v_prod public.products%ROWTYPE;
    v_effective_price NUMERIC(10, 2);
    v_line_total NUMERIC(10, 2);
BEGIN
    -- 1. Authentication Check
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required: You must be logged in to place an order.';
    END IF;

    -- 2. Idempotency Check (prevent duplicate orders on retries / app restarts)
    IF p_idempotency_key IS NOT NULL AND trim(p_idempotency_key) <> '' THEN
        SELECT id, order_number, subtotal, delivery_fee, total_amount, status
        INTO v_existing_order
        FROM public.orders
        WHERE idempotency_key = p_idempotency_key AND customer_id = v_user_id;

        IF FOUND THEN
            RETURN jsonb_build_object(
                'success', true,
                'order_id', v_existing_order.id,
                'order_number', v_existing_order.order_number,
                'subtotal', v_existing_order.subtotal,
                'delivery_fee', v_existing_order.delivery_fee,
                'total_amount', v_existing_order.total_amount,
                'status', v_existing_order.status,
                'is_duplicate_request', true
            );
        END IF;
    END IF;

    -- 3. Validate Items Array
    IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Cart is empty. Please add items to your cart.';
    END IF;

    -- 4. Validate Store Operational Switches & Configuration
    SELECT * INTO v_store FROM public.store_settings LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Store configuration not found. Please contact store support.';
    END IF;

    IF NOT v_store.is_store_open THEN
        RAISE EXCEPTION 'FreshKart store is currently closed. Please check back during operating hours.';
    END IF;

    IF NOT v_store.is_delivery_available THEN
        RAISE EXCEPTION 'Delivery services are temporarily paused. Please try again shortly.';
    END IF;

    -- Block order placement if store dispatch coordinates are unconfigured
    IF v_store.latitude IS NULL OR v_store.longitude IS NULL THEN
        RAISE EXCEPTION 'Store physical dispatch location is not yet verified. Orders cannot be accepted at this time.';
    END IF;

    -- Block order placement if store dispatch contact phone is unconfigured
    IF v_store.contact_phone IS NULL OR trim(v_store.contact_phone) = '' THEN
        RAISE EXCEPTION 'Store contact phone is not yet configured. Orders cannot be accepted at this time.';
    END IF;

    -- 5. Weekly Schedule & Festival Season Validation (Asia/Kolkata Timezone)
    -- In ISO 8601: 1 = Monday, ..., 6 = Saturday, 7 = Sunday
    v_today_isodow := EXTRACT(ISODOW FROM (timezone('Asia/Kolkata', now())));

    IF NOT v_store.is_festival_season THEN
        IF v_today_isodow = ANY(v_store.closed_days_of_week) THEN
            IF v_today_isodow = 6 THEN
                RAISE EXCEPTION 'FreshKart is closed on Saturdays. We will be happy to serve you tomorrow!';
            ELSE
                RAISE EXCEPTION 'FreshKart is closed today. We will be happy to serve you on our next operating day!';
            END IF;
        END IF;
    END IF;

    -- 6. Validate Delivery Address Ownership
    SELECT * INTO v_address
    FROM public.addresses
    WHERE id = p_address_id AND user_id = v_user_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid delivery address selected.';
    END IF;

    -- 7. Server-Authoritative Delivery Serviceability & Allowlist Check
    IF v_store.serviceable_pincodes IS NULL OR array_length(v_store.serviceable_pincodes, 1) IS NULL OR array_length(v_store.serviceable_pincodes, 1) = 0 THEN
        RAISE EXCEPTION 'Store delivery zones are not yet configured by administrator. Orders cannot be accepted at this time.';
    END IF;

    IF v_address.pincode IS NULL OR NOT (v_address.pincode = ANY(v_store.serviceable_pincodes)) THEN
        RAISE EXCEPTION 'Delivery is not available in PIN code %. We currently deliver only to: %',
            COALESCE(v_address.pincode, 'Unknown'),
            array_to_string(v_store.serviceable_pincodes, ', ');
    END IF;

    -- 8. Fail-Closed Admin Address Verification & Distance Check
    IF v_address.verification_status <> 'APPROVED' OR NOT v_address.is_verified_geocoded OR v_address.latitude IS NULL OR v_address.longitude IS NULL THEN
        IF v_address.verification_status = 'REJECTED' THEN
            RAISE EXCEPTION 'Delivery address was rejected during verification (%): Please update your address.',
                COALESCE(v_address.rejection_reason, 'Address unserviceable');
        ELSE
            RAISE EXCEPTION 'Delivery address is pending admin location verification. Orders can only be placed with approved addresses.';
        END IF;
    END IF;

    -- Verify coordinate bounds
    IF v_address.latitude < -90.0 OR v_address.latitude > 90.0 OR
       v_address.longitude < -180.0 OR v_address.longitude > 180.0 THEN
        RAISE EXCEPTION 'Invalid geographic coordinates detected on address.';
    END IF;

    -- Calculate server-authoritative Haversine distance
    v_distance_km := public.calculate_haversine_km(
        v_store.latitude, v_store.longitude,
        v_address.latitude, v_address.longitude
    );

    IF v_distance_km > v_store.delivery_radius_km THEN
        RAISE EXCEPTION 'Address is outside our % km delivery zone (calculated distance: % km).',
            v_store.delivery_radius_km, v_distance_km;
    END IF;

    -- 9. Lock Products & Calculate Server-Authoritative Subtotal
    FOR v_item IN
        SELECT
            (x->>'product_id')::UUID AS product_id,
            (x->>'quantity')::INT AS quantity
        FROM jsonb_array_elements(p_items) AS x
    LOOP
        IF v_item.quantity IS NULL OR v_item.quantity <= 0 THEN
            RAISE EXCEPTION 'Quantity for all items must be greater than zero.';
        END IF;

        -- ACQUIRE ROW-LEVEL LOCK (FOR UPDATE)
        SELECT * INTO v_prod
        FROM public.products
        WHERE id = v_item.product_id AND is_active = true
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Product % is unavailable or discontinued.', v_item.product_id;
        END IF;

        -- Check available stock
        IF v_prod.stock_quantity < v_item.quantity THEN
            RAISE EXCEPTION 'Insufficient stock for "%". Requested: %, Available: %.',
                v_prod.name, v_item.quantity, v_prod.stock_quantity;
        END IF;

        -- Server-evaluated pricing: discount_price takes precedence if valid
        IF v_prod.discount_price IS NOT NULL AND v_prod.discount_price >= 0 THEN
            v_effective_price := v_prod.discount_price;
        ELSE
            v_effective_price := v_prod.price;
        END IF;

        v_line_total := ROUND((v_effective_price * v_item.quantity)::NUMERIC, 2);
        v_subtotal := v_subtotal + v_line_total;
    END LOOP;

    -- 10. Minimum Order Value Check (₹501.00)
    IF v_subtotal < v_store.min_order_value THEN
        RAISE EXCEPTION 'Order subtotal of ₹% is below minimum order value of ₹%.',
            v_subtotal, v_store.min_order_value;
    END IF;

    -- 11. Distance-Based Delivery Fee Calculation: CEIL(distance - 5.0) * 15 (Max ₹75.00)
    IF v_distance_km <= v_store.free_delivery_km THEN
        v_delivery_fee := 0.00;
    ELSE
        v_delivery_fee := CEIL(v_distance_km - v_store.free_delivery_km) * v_store.per_km_fee_beyond_free_km;
        IF v_delivery_fee > 75.00 THEN
            v_delivery_fee := 75.00;
        END IF;
    END IF;

    v_total_amount := v_subtotal + v_delivery_fee;

    -- 12. Generate Human-Readable Order Number (FK-YYYYMMDD-XXXX) in Asia/Kolkata date
    v_order_number := 'FK-' || to_char(timezone('Asia/Kolkata', now()), 'YYYYMMDD') || '-' ||
                      upper(substring(replace(gen_random_uuid()::text, '-', ''), 1, 6));

    -- 13. Insert Order with Address Snapshot (using canonical delivery_address JSONB column)
    INSERT INTO public.orders (
        order_number,
        customer_id,
        status,
        subtotal,
        delivery_fee,
        total_amount,
        delivery_address,
        customer_notes,
        payment_method,
        cod_status,
        placed_at,
        idempotency_key
    ) VALUES (
        v_order_number,
        v_user_id,
        'PLACED',
        v_subtotal,
        v_delivery_fee,
        v_total_amount,
        jsonb_build_object(
            'address_id', v_address.id,
            'address_line1', v_address.address_line1,
            'address_line2', v_address.address_line2,
            'landmark', v_address.landmark,
            'city', v_address.city,
            'state', v_address.state,
            'pincode', v_address.pincode,
            'verified_distance_km', v_distance_km,
            'recipient_name', v_address.recipient_name,
            'phone', v_address.phone
        ),
        p_customer_notes,
        'COD',
        'PENDING_COLLECTION',
        timezone('utc'::text, now()),
        p_idempotency_key
    )
    RETURNING id INTO v_order_id;

    -- 14. Insert Order Items and Decrement Product Inventory
    FOR v_item IN
        SELECT
            (x->>'product_id')::UUID AS product_id,
            (x->>'quantity')::INT AS quantity
        FROM jsonb_array_elements(p_items) AS x
    LOOP
        SELECT * INTO v_prod FROM public.products WHERE id = v_item.product_id;

        IF v_prod.discount_price IS NOT NULL AND v_prod.discount_price >= 0 THEN
            v_effective_price := v_prod.discount_price;
        ELSE
            v_effective_price := v_prod.price;
        END IF;

        INSERT INTO public.order_items (
            order_id,
            product_id,
            product_name,
            unit,
            unit_price,
            quantity,
            total_price
        ) VALUES (
            v_order_id,
            v_prod.id,
            v_prod.name,
            v_prod.unit,
            v_effective_price,
            v_item.quantity,
            ROUND((v_effective_price * v_item.quantity)::NUMERIC, 2)
        );

        UPDATE public.products
        SET stock_quantity = stock_quantity - v_item.quantity,
            updated_at = timezone('utc'::text, now())
        WHERE id = v_prod.id;
    END LOOP;

    -- 15. Initial State Machine Audit Log Entry
    INSERT INTO public.order_status_logs (
        order_id,
        previous_status,
        new_status,
        changed_by,
        remarks
    ) VALUES (
        v_order_id,
        NULL,
        'PLACED',
        v_user_id,
        'Order placed via Cash on Delivery'
    );

    -- 16. Return Order Confirmation Summary
    RETURN jsonb_build_object(
        'success', true,
        'order_id', v_order_id,
        'order_number', v_order_number,
        'subtotal', v_subtotal,
        'delivery_fee', v_delivery_fee,
        'total_amount', v_total_amount,
        'status', 'PLACED',
        'verified_distance_km', v_distance_km
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.place_order(UUID, JSONB, TEXT, TEXT) TO authenticated;
