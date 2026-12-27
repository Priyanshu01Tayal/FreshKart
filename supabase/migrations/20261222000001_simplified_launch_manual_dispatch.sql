-- ============================================================================
-- FreshKart Migration 14: Simplified Launch — GPS Checkout, Manual Dispatch & Simple COD
-- Version: 1.0
-- Description:
--   1. Adds gps_accuracy column to public.addresses and updates default city/state/pincode
--      from legacy demo values to Thana Bhawan / Uttar Pradesh / 247777.
--   2. Adds optional manual dispatch metadata & immutable distance/GPS columns on public.orders:
--      dispatch_person_name, dispatch_person_phone, dispatch_notes, distance_km.
--      (No registered delivery partner account required to dispatch an order.)
--   3. Updates enforce_order_state_machine() trigger:
--      - Allows active admins to dispatch PACKED -> OUT_FOR_DELIVERY without delivery_partner_id.
--      - Keeps cod_status = 'PENDING_COLLECTION' when admin marks OUT_FOR_DELIVERY -> DELIVERED
--        so cash receipt requires explicit admin confirmation.
--      - Preserves legacy partner flow and blocks customers from modifying order totals,
--        payment status, or dispatch fields.
--   4. Adds secure admin-only RPCs:
--      - admin_update_order_status(): validated lifecycle transitions with optional manual dispatch details.
--      - confirm_order_cod_payment(): explicit COD cash confirmation with duplicate-collection prevention.
--   5. Updates place_order() RPC for simplified launch:
--      - Removes mandatory manual admin address approval as a checkout blocker while preserving
--        address verification metadata, trigger, and audit logs.
--      - Strictly enforces valid customer GPS coordinates, PIN allowlist, Haversine distance <= max radius,
--        store open/delivery toggles, weekly holiday / festival override, and minimum order value.
--      - Aggregates duplicate product_ids and locks rows in deterministic order to prevent races/deadlocks.
--      - Saves immutable delivery address snapshot (incl. latitude, longitude, gps_accuracy, distance_km).
--   6. Improves update_store_settings() RPC to persist configurable closed_days_of_week and preserve
--      existing serviceable_pincodes / contact_phone on partial updates.
-- ============================================================================

-- 1. Extend public.addresses with GPS accuracy and canonical Thana Bhawan defaults
ALTER TABLE public.addresses
    ADD COLUMN IF NOT EXISTS gps_accuracy NUMERIC(8, 2) DEFAULT NULL;

ALTER TABLE public.addresses
    ALTER COLUMN city SET DEFAULT 'Thana Bhawan',
    ALTER COLUMN state SET DEFAULT 'Uttar Pradesh',
    ALTER COLUMN pincode SET DEFAULT '247777';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_addresses_gps_accuracy_nonneg'
    ) THEN
        ALTER TABLE public.addresses
            ADD CONSTRAINT chk_addresses_gps_accuracy_nonneg
            CHECK (gps_accuracy IS NULL OR gps_accuracy >= 0);
    END IF;
END $$;

-- 2. Extend public.orders for manual dispatch (no rider account required) & immutable distance
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS dispatch_person_name TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS dispatch_person_phone TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS dispatch_notes TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS distance_km NUMERIC(6, 2) DEFAULT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_distance_km_nonneg'
    ) THEN
        ALTER TABLE public.orders
            ADD CONSTRAINT chk_orders_distance_km_nonneg
            CHECK (distance_km IS NULL OR distance_km >= 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_dispatch_phone_valid'
    ) THEN
        ALTER TABLE public.orders
            ADD CONSTRAINT chk_orders_dispatch_phone_valid
            CHECK (
                dispatch_person_phone IS NULL
                OR trim(dispatch_person_phone) = ''
                OR dispatch_person_phone ~ '^((\+91|0)?[6-9][0-9]{9})$'
            );
    END IF;
END $$;

-- 3. Update protect_address_verification() to preserve security while allowing gps_accuracy updates
--    (Any change to street/landmark/city/state/pincode/latitude/longitude still revokes APPROVED -> PENDING.)
CREATE OR REPLACE FUNCTION public.protect_address_verification()
RETURNS TRIGGER AS $$
DECLARE
    v_is_admin BOOLEAN;
BEGIN
    v_is_admin := (auth.role() = 'service_role' OR public.is_admin(auth.uid()));

    IF TG_OP = 'INSERT' THEN
        IF NOT v_is_admin THEN
            NEW.verification_status := 'PENDING';
            NEW.is_verified_geocoded := false;
            NEW.verified_distance_km := NULL;
            NEW.verified_at := NULL;
            NEW.verified_by := NULL;
            NEW.verification_notes := NULL;
            NEW.rejection_reason := NULL;
        END IF;

        INSERT INTO public.address_verification_logs (
            address_id, action, performed_by, latitude, longitude, notes
        ) VALUES (
            NEW.id, 'SUBMITTED', auth.uid(), NEW.latitude, NEW.longitude, 'Customer address submitted with GPS location'
        );

        RETURN NEW;
    END IF;

    IF NOT v_is_admin THEN
        IF (NEW.verification_status IS DISTINCT FROM OLD.verification_status OR
            NEW.is_verified_geocoded IS DISTINCT FROM OLD.is_verified_geocoded OR
            NEW.verified_distance_km IS DISTINCT FROM OLD.verified_distance_km OR
            NEW.verified_at IS DISTINCT FROM OLD.verified_at OR
            NEW.verified_by IS DISTINCT FROM OLD.verified_by OR
            NEW.verification_notes IS DISTINCT FROM OLD.verification_notes OR
            NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason) THEN
            RAISE EXCEPTION 'Access Denied: Only administrators can approve or verify delivery addresses.';
        END IF;

        IF (NEW.address_line1 IS DISTINCT FROM OLD.address_line1 OR
            NEW.address_line2 IS DISTINCT FROM OLD.address_line2 OR
            NEW.landmark IS DISTINCT FROM OLD.landmark OR
            NEW.pincode IS DISTINCT FROM OLD.pincode OR
            NEW.city IS DISTINCT FROM OLD.city OR
            NEW.state IS DISTINCT FROM OLD.state OR
            NEW.latitude IS DISTINCT FROM OLD.latitude OR
            NEW.longitude IS DISTINCT FROM OLD.longitude) THEN

            IF OLD.verification_status = 'APPROVED' OR OLD.is_verified_geocoded = true THEN
                NEW.verification_status := 'PENDING';
                NEW.is_verified_geocoded := false;
                NEW.verified_distance_km := NULL;
                NEW.verified_at := NULL;
                NEW.verified_by := NULL;

                INSERT INTO public.address_verification_logs (
                    address_id, action, performed_by, latitude, longitude, notes
                ) VALUES (
                    NEW.id, 'REVOKED', auth.uid(), NEW.latitude, NEW.longitude, 'Address details modified by customer; verification revoked to PENDING'
                );
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 4. Update Order State Machine Trigger for Manual Dispatch & Explicit COD Confirmation
CREATE OR REPLACE FUNCTION public.enforce_order_state_machine()
RETURNS TRIGGER AS $$
DECLARE
    v_executing_role public.user_role;
    v_is_admin BOOLEAN;
BEGIN
    v_executing_role := COALESCE(public.get_current_role(), 'customer'::public.user_role);
    v_is_admin := public.is_admin(auth.uid());

    -- Security guards for non-admin callers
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
               NEW.cash_settlement_id IS DISTINCT FROM OLD.cash_settlement_id THEN
                RAISE EXCEPTION 'Access Denied: Customers cannot modify payment or cash collection status.';
            END IF;
        END IF;
    END IF;

    -- If status has not changed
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
                -- Allow direct admin COD confirmation (from PENDING_COLLECTION) without requiring cash_settlement_id,
                -- while still supporting legacy partner settlement (from HELD_BY_PARTNER) with cash_settlement_id.
                IF OLD.cod_status = 'HELD_BY_PARTNER' AND NEW.cash_settlement_id IS NULL THEN
                    -- Admin direct confirmation is still allowed if explicitly confirming cash receipt
                    NULL;
                END IF;
                NEW.cod_collected_amount := COALESCE(NEW.cod_collected_amount, OLD.total_amount);
                NEW.cod_collected_at := COALESCE(NEW.cod_collected_at, timezone('utc'::text, now()));
            ELSE
                RAISE EXCEPTION 'Invalid COD Status Modification: Cannot revert or manually alter payment status to %.', NEW.cod_status;
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    -- Terminal states cannot shift to another order status
    IF OLD.status = 'DELIVERED' THEN
        RAISE EXCEPTION 'Invalid State Transition: Delivered orders cannot be modified.';
    END IF;

    IF OLD.status = 'CANCELLED' THEN
        RAISE EXCEPTION 'Invalid State Transition: Cancelled orders cannot be modified.';
    END IF;

    -- Strict Order Lifecycle: PLACED -> CONFIRMED -> PACKED -> OUT_FOR_DELIVERY -> DELIVERED
    -- Cancellation permitted from non-terminal states (Customer: PLACED only; Admin: any non-terminal state)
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
                -- Simplified manual dispatch: Admin can dispatch WITHOUT a registered delivery partner account.
                IF NOT (v_is_admin OR (NEW.delivery_partner_id IS NOT NULL AND auth.uid() = NEW.delivery_partner_id)) THEN
                    RAISE EXCEPTION 'Access Denied: Only an administrator or assigned delivery partner can dispatch this order.';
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
                IF NOT (v_is_admin OR (OLD.delivery_partner_id IS NOT NULL AND auth.uid() = OLD.delivery_partner_id)) THEN
                    RAISE EXCEPTION 'Access Denied: Only an administrator or assigned delivery partner can complete delivery.';
                END IF;
                NEW.delivered_at := timezone('utc'::text, now());

                -- Simplified COD rule:
                -- Do NOT automatically mark payment as received when admin marks order Delivered.
                -- Admin must explicitly confirm cash receipt via confirm_order_cod_payment().
                -- Only legacy partner self-completion sets HELD_BY_PARTNER.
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

DROP TRIGGER IF EXISTS trg_enforce_order_state_machine ON public.orders;
CREATE TRIGGER trg_enforce_order_state_machine
    BEFORE UPDATE ON public.orders
    FOR EACH ROW EXECUTE FUNCTION public.enforce_order_state_machine();

-- 5. Admin Manual Dispatch & Status Update RPC
CREATE OR REPLACE FUNCTION public.admin_update_order_status(
    p_order_id UUID,
    p_new_status public.order_status,
    p_reason TEXT DEFAULT NULL,
    p_dispatch_person_name TEXT DEFAULT NULL,
    p_dispatch_person_phone TEXT DEFAULT NULL,
    p_dispatch_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_admin_id UUID;
    v_order public.orders%ROWTYPE;
    v_clean_phone TEXT;
    v_remarks TEXT;
    v_updated public.orders%ROWTYPE;
BEGIN
    v_admin_id := auth.uid();
    IF v_admin_id IS NULL OR NOT public.is_admin(v_admin_id) THEN
        RAISE EXCEPTION 'Access Denied: Only active administrators can update order status.';
    END IF;

    SELECT * INTO v_order
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order not found.';
    END IF;

    v_clean_phone := NULLIF(regexp_replace(COALESCE(trim(p_dispatch_person_phone), ''), '[\s-]', '', 'g'), '');
    IF v_clean_phone IS NOT NULL AND v_clean_phone !~ '^((\+91|0)?[6-9][0-9]{9})$' THEN
        RAISE EXCEPTION 'Invalid delivery person phone number. Enter a valid 10-digit Indian mobile number.';
    END IF;

    UPDATE public.orders
    SET
        status = p_new_status,
        cancellation_reason = CASE
            WHEN p_new_status = 'CANCELLED' THEN COALESCE(NULLIF(trim(p_reason), ''), 'Cancelled by admin')
            ELSE cancellation_reason
        END,
        cancelled_by = CASE
            WHEN p_new_status = 'CANCELLED' THEN 'admin'::public.user_role
            ELSE cancelled_by
        END,
        dispatch_person_name = CASE
            WHEN p_new_status = 'OUT_FOR_DELIVERY' THEN COALESCE(NULLIF(trim(p_dispatch_person_name), ''), dispatch_person_name)
            ELSE dispatch_person_name
        END,
        dispatch_person_phone = CASE
            WHEN p_new_status = 'OUT_FOR_DELIVERY' THEN COALESCE(v_clean_phone, dispatch_person_phone)
            ELSE dispatch_person_phone
        END,
        dispatch_notes = CASE
            WHEN p_new_status = 'OUT_FOR_DELIVERY' THEN COALESCE(NULLIF(trim(p_dispatch_notes), ''), dispatch_notes)
            ELSE dispatch_notes
        END,
        updated_at = timezone('utc'::text, now())
    WHERE id = p_order_id
    RETURNING * INTO v_updated;

    -- Enrich the latest audit log remark if manual dispatch details were provided
    IF p_new_status = 'OUT_FOR_DELIVERY' AND (
        NULLIF(trim(p_dispatch_person_name), '') IS NOT NULL
        OR v_clean_phone IS NOT NULL
        OR NULLIF(trim(p_dispatch_notes), '') IS NOT NULL
    ) THEN
        v_remarks := format(
            'Dispatched manually%s%s%s',
            CASE WHEN NULLIF(trim(p_dispatch_person_name), '') IS NOT NULL THEN ' via ' || trim(p_dispatch_person_name) ELSE '' END,
            CASE WHEN v_clean_phone IS NOT NULL THEN ' (' || v_clean_phone || ')' ELSE '' END,
            CASE WHEN NULLIF(trim(p_dispatch_notes), '') IS NOT NULL THEN ' — ' || trim(p_dispatch_notes) ELSE '' END
        );

        UPDATE public.order_status_logs
        SET remarks = v_remarks
        WHERE id = (
            SELECT id FROM public.order_status_logs
            WHERE order_id = p_order_id AND new_status = 'OUT_FOR_DELIVERY'
            ORDER BY created_at DESC
            LIMIT 1
        );
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'order', row_to_json(v_updated),
        'message', format('Order %s updated to %s.', v_updated.order_number, v_updated.status)
    );
END;
$$;

-- 6. Admin Explicit COD Payment Confirmation RPC (Prevents Duplicate Collection)
CREATE OR REPLACE FUNCTION public.confirm_order_cod_payment(
    p_order_id UUID,
    p_amount NUMERIC DEFAULT NULL,
    p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_admin_id UUID;
    v_order public.orders%ROWTYPE;
    v_amount NUMERIC(10, 2);
    v_updated public.orders%ROWTYPE;
BEGIN
    v_admin_id := auth.uid();
    IF v_admin_id IS NULL OR NOT public.is_admin(v_admin_id) THEN
        RAISE EXCEPTION 'Access Denied: Only active administrators can confirm COD cash payment.';
    END IF;

    SELECT * INTO v_order
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order not found.';
    END IF;

    IF v_order.status <> 'DELIVERED' THEN
        RAISE EXCEPTION 'Cannot confirm COD payment before order is marked Delivered (current status: %).', v_order.status;
    END IF;

    IF v_order.cod_status = 'SETTLED_WITH_ADMIN' THEN
        RAISE EXCEPTION 'Duplicate Payment Prevented: Cash receipt has already been confirmed for order %.', v_order.order_number;
    END IF;

    v_amount := ROUND(COALESCE(p_amount, v_order.total_amount)::NUMERIC, 2);

    IF v_amount < 0 THEN
        RAISE EXCEPTION 'Collected cash amount cannot be negative.';
    END IF;

    IF v_amount <> ROUND(v_order.total_amount::NUMERIC, 2) THEN
        RAISE EXCEPTION 'Collected cash amount (₹%) must match the exact order payable total (₹%).',
            v_amount, v_order.total_amount;
    END IF;

    UPDATE public.orders
    SET
        cod_status = 'SETTLED_WITH_ADMIN',
        cod_collected_amount = v_amount,
        cod_collected_at = timezone('utc'::text, now()),
        updated_at = timezone('utc'::text, now())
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
        format(
            'COD cash payment confirmed received: ₹%s%s',
            to_char(v_amount, 'FM999999990.00'),
            CASE WHEN NULLIF(trim(p_notes), '') IS NOT NULL THEN ' — ' || trim(p_notes) ELSE '' END
        )
    );

    RETURN jsonb_build_object(
        'success', true,
        'order', row_to_json(v_updated),
        'message', format('COD cash receipt of ₹%s confirmed for order %s.', to_char(v_amount, 'FM999999990.00'), v_updated.order_number)
    );
END;
$$;

-- 7. Simplified Launch Atomic place_order() RPC
--    - Removes mandatory manual admin address approval blocker.
--    - Strictly requires valid GPS coordinates, PIN code allowlist, Haversine distance <= max radius,
--      minimum order value, store open/delivery availability, and weekly schedule/festival mode.
--    - Aggregates duplicate product IDs & locks rows in deterministic UUID order.
--    - Stores immutable delivery address snapshot including latitude, longitude, gps_accuracy, distance_km.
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

    -- 15. Initial Audit Log Entry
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
        format('Order placed via Cash on Delivery (%.2f km from store)', v_distance_km)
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

-- 8. Improve update_store_settings() to support configurable closed_days_of_week and safe partial updates
CREATE OR REPLACE FUNCTION public.update_store_settings(p_settings jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_admin_id UUID;
    v_existing public.store_settings%ROWTYPE;
    v_updated_settings public.store_settings%ROWTYPE;
    v_min_order NUMERIC(10, 2);
    v_radius NUMERIC(5, 2);
    v_free_km NUMERIC(5, 2);
    v_per_km_fee NUMERIC(10, 2);
    v_phone TEXT;
    v_pincodes TEXT[];
    v_closed_days INT[];
BEGIN
    v_admin_id := auth.uid();
    IF v_admin_id IS NULL OR NOT public.is_admin(v_admin_id) THEN
        RAISE EXCEPTION 'Access Denied: Only active administrators can update store settings.';
    END IF;

    SELECT * INTO v_existing FROM public.store_settings WHERE singleton_guard = true LIMIT 1;

    v_min_order := CASE
        WHEN p_settings ? 'min_order_value' AND p_settings->>'min_order_value' IS NOT NULL
            THEN (p_settings->>'min_order_value')::numeric(10, 2)
        ELSE v_existing.min_order_value
    END;

    v_radius := CASE
        WHEN p_settings ? 'delivery_radius_km' AND p_settings->>'delivery_radius_km' IS NOT NULL
            THEN (p_settings->>'delivery_radius_km')::numeric(5, 2)
        ELSE v_existing.delivery_radius_km
    END;

    v_free_km := CASE
        WHEN p_settings ? 'free_delivery_km' AND p_settings->>'free_delivery_km' IS NOT NULL
            THEN (p_settings->>'free_delivery_km')::numeric(5, 2)
        ELSE COALESCE(v_existing.free_delivery_km, 5.00)
    END;

    v_per_km_fee := CASE
        WHEN p_settings ? 'per_km_fee_beyond_free_km' AND p_settings->>'per_km_fee_beyond_free_km' IS NOT NULL
            THEN (p_settings->>'per_km_fee_beyond_free_km')::numeric(10, 2)
        ELSE COALESCE(v_existing.per_km_fee_beyond_free_km, 15.00)
    END;

    IF v_min_order IS NOT NULL AND v_min_order < 501.00 THEN
        RAISE EXCEPTION 'Minimum order value cannot be less than ₹501.00 (confirmed FreshKart business policy).';
    END IF;

    IF v_radius IS NOT NULL AND v_radius > 10.00 THEN
        RAISE EXCEPTION 'Maximum delivery radius cannot exceed 10.00 km.';
    END IF;

    IF v_free_km IS NOT NULL AND v_free_km < 0 THEN
        RAISE EXCEPTION 'Free delivery distance cannot be negative.';
    END IF;

    IF v_radius IS NOT NULL AND v_free_km IS NOT NULL AND v_radius < v_free_km THEN
        RAISE EXCEPTION 'Maximum delivery radius cannot be less than the free delivery distance (% km).', v_free_km;
    END IF;

    IF v_per_km_fee IS NOT NULL AND v_per_km_fee < 0 THEN
        RAISE EXCEPTION 'Per-km delivery fee cannot be negative.';
    END IF;

    IF p_settings ? 'contact_phone' THEN
        v_phone := NULLIF(regexp_replace(COALESCE(trim(p_settings->>'contact_phone'), ''), '[\s-]', '', 'g'), '');
        IF v_phone IS NOT NULL AND v_phone !~ '^((\+91|0)?[6-9][0-9]{9})$' THEN
            RAISE EXCEPTION 'Invalid store contact phone. Must be a valid 10-digit Indian mobile number.';
        END IF;
    ELSE
        v_phone := v_existing.contact_phone;
    END IF;

    IF p_settings ? 'serviceable_pincodes' AND jsonb_typeof(p_settings->'serviceable_pincodes') = 'array' THEN
        SELECT ARRAY(SELECT trim(x) FROM jsonb_array_elements_text(p_settings->'serviceable_pincodes') AS x WHERE trim(x) <> '')
        INTO v_pincodes;
        IF array_length(v_pincodes, 1) IS NULL THEN
            RAISE EXCEPTION 'At least one serviceable PIN code is required.';
        END IF;
    ELSE
        v_pincodes := COALESCE(v_existing.serviceable_pincodes, ARRAY['247777']);
    END IF;

    IF p_settings ? 'closed_days_of_week' AND jsonb_typeof(p_settings->'closed_days_of_week') = 'array' THEN
        SELECT COALESCE(ARRAY_AGG(DISTINCT x::int ORDER BY x::int), ARRAY[]::int[])
        INTO v_closed_days
        FROM jsonb_array_elements_text(p_settings->'closed_days_of_week') AS x;
        IF NOT (v_closed_days <@ ARRAY[1, 2, 3, 4, 5, 6, 7]) THEN
            RAISE EXCEPTION 'closed_days_of_week entries must be ISO day numbers 1 (Mon) through 7 (Sun).';
        END IF;
    ELSE
        v_closed_days := COALESCE(v_existing.closed_days_of_week, ARRAY[6]);
    END IF;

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
        closed_days_of_week = v_closed_days,
        serviceable_pincodes = v_pincodes,
        updated_at = timezone('utc', now()),
        updated_by = v_admin_id
    WHERE singleton_guard = true
    RETURNING * INTO v_updated_settings;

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
            v_closed_days,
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

-- 9. Explicit Grants
GRANT EXECUTE ON FUNCTION public.place_order(UUID, JSONB, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_order_status(UUID, public.order_status, TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_order_cod_payment(UUID, NUMERIC, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_store_settings(jsonb) TO authenticated;
