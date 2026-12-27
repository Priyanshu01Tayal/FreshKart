-- ============================================================================
-- FreshKart Migration 16: Fix Invalid format() Specifier in place_order()
-- Version: 1.0
-- Root Cause:
--   PostgreSQL's format() function only supports %s, %I, and %L specifiers.
--   Migration 14 used printf-style '%.2f' in the initial order_status_logs
--   INSERT inside public.place_order(), causing:
--     ERROR: unrecognized format() type specifier "."
-- Fix:
--   Replaces '%.2f' with '%s' formatted via to_char(ROUND(..., 2), 'FM999999990.00').
--   Preserves all authentication, RLS, serviceability, GPS, pricing, stock lock,
--   idempotency, and COD rules verbatim.
-- ============================================================================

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
    v_distance_km NUMERIC(6, 2) := NULL;
    v_order_id UUID;
    v_order_number TEXT;
    v_subtotal NUMERIC(10, 2) := 0.00;
    v_delivery_fee NUMERIC(10, 2) := 0.00;
    v_total_amount NUMERIC(10, 2) := 0.00;
    v_today_isodow INT;
    v_existing_order RECORD;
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

    -- 2. Serialize & Check Idempotency Key (prevents duplicate orders on double-clicks / retries)
    IF p_idempotency_key IS NOT NULL AND trim(p_idempotency_key) <> '' THEN
        PERFORM pg_advisory_xact_lock(hashtext(v_user_id::text || ':' || trim(p_idempotency_key)));

        SELECT id, order_number, subtotal, delivery_fee, total_amount, status, distance_km
        INTO v_existing_order
        FROM public.orders
        WHERE idempotency_key = trim(p_idempotency_key) AND customer_id = v_user_id;

        IF FOUND THEN
            RETURN jsonb_build_object(
                'success', true,
                'order_id', v_existing_order.id,
                'order_number', v_existing_order.order_number,
                'subtotal', v_existing_order.subtotal,
                'delivery_fee', v_existing_order.delivery_fee,
                'total_amount', v_existing_order.total_amount,
                'status', v_existing_order.status,
                'distance_km', v_existing_order.distance_km,
                'verified_distance_km', v_existing_order.distance_km,
                'is_duplicate_request', true
            );
        END IF;
    END IF;

    -- 3. Validate Items Array
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Cart is empty. Please add items to your cart.';
    END IF;

    -- 4. Validate Store Operational Switches & Configuration
    SELECT * INTO v_store FROM public.store_settings WHERE singleton_guard = true LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Store configuration not found. Please contact store support.';
    END IF;

    IF NOT v_store.is_store_open THEN
        RAISE EXCEPTION 'FreshKart store is currently closed. Please check back during operating hours.';
    END IF;

    IF NOT v_store.is_delivery_available THEN
        RAISE EXCEPTION 'Delivery services are temporarily paused. Please try again shortly.';
    END IF;

    IF v_store.latitude IS NULL OR v_store.longitude IS NULL THEN
        RAISE EXCEPTION 'Store physical dispatch location is not configured. Orders cannot be accepted at this time.';
    END IF;

    IF v_store.contact_phone IS NULL OR trim(v_store.contact_phone) = '' THEN
        RAISE EXCEPTION 'Store contact phone is not configured. Orders cannot be accepted at this time.';
    END IF;

    -- 5. Weekly Schedule & Festival Season Validation (Asia/Kolkata IST)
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

    -- 7. Serviceable PIN Code Check
    IF v_store.serviceable_pincodes IS NULL OR array_length(v_store.serviceable_pincodes, 1) IS NULL OR array_length(v_store.serviceable_pincodes, 1) = 0 THEN
        RAISE EXCEPTION 'Store delivery zones are not yet configured by administrator.';
    END IF;

    IF v_address.pincode IS NULL OR NOT (trim(v_address.pincode) = ANY(v_store.serviceable_pincodes)) THEN
        RAISE EXCEPTION 'Delivery is not available in PIN code %. We currently deliver only to: %',
            COALESCE(v_address.pincode, 'Unknown'),
            array_to_string(v_store.serviceable_pincodes, ', ');
    END IF;

    -- 8. Require Valid Customer GPS Coordinates (Manual admin pre-approval NOT required for launch)
    IF v_address.latitude IS NULL OR v_address.longitude IS NULL THEN
        RAISE EXCEPTION 'GPS location is required before placing an order. Please tap "Use Current Location" to capture your delivery coordinates.';
    END IF;

    IF v_address.latitude < -90.0 OR v_address.latitude > 90.0 OR
       v_address.longitude < -180.0 OR v_address.longitude > 180.0 THEN
        RAISE EXCEPTION 'Invalid GPS coordinates detected on delivery address.';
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

    -- 9. Aggregate Items, Lock Products in Deterministic Order & Calculate Server-Authoritative Subtotal
    FOR v_item IN
        SELECT
            (x->>'product_id')::UUID AS product_id,
            SUM((x->>'quantity')::INT)::INT AS quantity
        FROM jsonb_array_elements(p_items) AS x
        GROUP BY (x->>'product_id')::UUID
        ORDER BY (x->>'product_id')::UUID
    LOOP
        IF v_item.quantity IS NULL OR v_item.quantity <= 0 THEN
            RAISE EXCEPTION 'Quantity for all items must be greater than zero.';
        END IF;

        SELECT * INTO v_prod
        FROM public.products
        WHERE id = v_item.product_id AND is_active = true
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Product % is unavailable or discontinued.', v_item.product_id;
        END IF;

        IF v_prod.stock_quantity < v_item.quantity THEN
            RAISE EXCEPTION 'Insufficient stock for "%". Requested: %, Available: %.',
                v_prod.name, v_item.quantity, v_prod.stock_quantity;
        END IF;

        IF v_prod.discount_price IS NOT NULL AND v_prod.discount_price >= 0 THEN
            v_effective_price := v_prod.discount_price;
        ELSE
            v_effective_price := v_prod.price;
        END IF;

        v_line_total := ROUND((v_effective_price * v_item.quantity)::NUMERIC, 2);
        v_subtotal := v_subtotal + v_line_total;
    END LOOP;

    -- 10. Minimum Order Value Check
    IF v_subtotal < v_store.min_order_value THEN
        RAISE EXCEPTION 'Order subtotal of ₹% is below minimum order value of ₹%.',
            v_subtotal, v_store.min_order_value;
    END IF;

    -- 11. Authoritative Distance-Based Delivery Fee Calculation:
    --     Up to free_delivery_km (5 km) = FREE; beyond = CEIL(distance - free_delivery_km) * per_km_fee (15)
    IF v_distance_km <= v_store.free_delivery_km THEN
        v_delivery_fee := 0.00;
    ELSE
        v_delivery_fee := CEIL(v_distance_km - v_store.free_delivery_km) * v_store.per_km_fee_beyond_free_km;
    END IF;

    v_total_amount := v_subtotal + v_delivery_fee;

    -- 12. Generate Human-Readable Order Number (FK-YYYYMMDD-XXXXXX)
    v_order_number := 'FK-' || to_char(timezone('Asia/Kolkata', now()), 'YYYYMMDD') || '-' ||
                      upper(substring(replace(gen_random_uuid()::text, '-', ''), 1, 6));

    -- 13. Insert Order with Immutable Delivery Address + GPS Snapshot
    INSERT INTO public.orders (
        order_number,
        customer_id,
        status,
        subtotal,
        delivery_fee,
        total_amount,
        distance_km,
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
        v_distance_km,
        jsonb_build_object(
            'address_id', v_address.id,
            'recipient_name', v_address.recipient_name,
            'phone', v_address.phone,
            'address_line1', v_address.address_line1,
            'address_line2', v_address.address_line2,
            'landmark', v_address.landmark,
            'city', v_address.city,
            'state', v_address.state,
            'pincode', v_address.pincode,
            'latitude', v_address.latitude,
            'longitude', v_address.longitude,
            'gps_accuracy', v_address.gps_accuracy,
            'distance_km', v_distance_km,
            'verified_distance_km', v_distance_km
        ),
        NULLIF(trim(COALESCE(p_customer_notes, '')), ''),
        'COD',
        'PENDING_COLLECTION',
        timezone('utc'::text, now()),
        NULLIF(trim(COALESCE(p_idempotency_key, '')), '')
    )
    RETURNING id INTO v_order_id;

    -- 14. Insert Order Items & Atomically Decrement Stock (aggregated)
    FOR v_item IN
        SELECT
            (x->>'product_id')::UUID AS product_id,
            SUM((x->>'quantity')::INT)::INT AS quantity
        FROM jsonb_array_elements(p_items) AS x
        GROUP BY (x->>'product_id')::UUID
        ORDER BY (x->>'product_id')::UUID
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

    -- 15. Initial Audit Log Entry (uses valid PostgreSQL %s specifier with to_char)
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
        format('Order placed via Cash on Delivery (%s km from store)', to_char(ROUND(v_distance_km::NUMERIC, 2), 'FM999999990.00'))
    );

    -- 16. Return Confirmation Summary
    RETURN jsonb_build_object(
        'success', true,
        'order_id', v_order_id,
        'order_number', v_order_number,
        'subtotal', v_subtotal,
        'delivery_fee', v_delivery_fee,
        'total_amount', v_total_amount,
        'status', 'PLACED',
        'distance_km', v_distance_km,
        'verified_distance_km', v_distance_km
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.place_order(UUID, JSONB, TEXT, TEXT) TO authenticated;
