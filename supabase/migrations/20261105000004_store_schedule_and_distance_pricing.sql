-- ============================================================================
-- FreshKart Migration 11: Store Schedule, Distance Pricing & Manual Address Verification
-- Version: 1.2
-- Description:
--   1. Adds weekly closing schedule and festival-season override to store_settings.
--   2. Adds server-side distance-based delivery pricing (free up to 5km, ₹15 per started km beyond).
--   3. Makes store coordinates and phone nullable until verified by store owner.
--   4. Initializes confirmed store settings: FreshKart (Owner: Anil Kumar), Thana Bhawan,
--      GPS (29.5854896, 77.4168883), PIN 247777, min order ₹501, Saturday closed normally.
--   5. Configures genuine store contact phone (9027500401 confirmed by owner Anil Kumar).
--   6. Implements zero-API-cost manual admin address verification workflow:
--      - Adds verification_status ('PENDING', 'APPROVED', 'REJECTED'), verified_by, verified_at,
--        notes, and rejection_reason columns.
--      - Creates address_verification_logs audit trail table.
--      - Enforces tamper protection trigger: customer cannot self-verify; modifications revoke approval.
--      - Adds secure review_address_verification() RPC for authorized administrators.
--   7. Updates place_order() RPC with strict fail-closed admin verification, schedule checks
--      in Asia/Kolkata timezone, store contact phone check, and CEIL distance fee calculation.
-- ============================================================================

-- 1. Store Coordinates & Phone Safety (Allow safely unconfigured initial state)
ALTER TABLE public.store_settings
    ALTER COLUMN latitude DROP NOT NULL,
    ALTER COLUMN longitude DROP NOT NULL,
    ALTER COLUMN contact_phone DROP DEFAULT,
    ALTER COLUMN contact_phone DROP NOT NULL;

-- 2. Add Weekly Schedule & Festival Override Columns
ALTER TABLE public.store_settings
    ADD COLUMN IF NOT EXISTS closed_days_of_week INT[] NOT NULL DEFAULT ARRAY[6],
    ADD COLUMN IF NOT EXISTS is_festival_season BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS free_delivery_km NUMERIC(5, 2) NOT NULL DEFAULT 5.00,
    ADD COLUMN IF NOT EXISTS per_km_fee_beyond_free_km NUMERIC(10, 2) NOT NULL DEFAULT 15.00;

-- Ensure existing rows satisfy radius and phone constraints before adding checks
UPDATE public.store_settings
SET delivery_radius_km = 10.00
WHERE delivery_radius_km > 10.00;

-- 3. Dedicated One-Time Store Initialization Marker & Safe Store Setup
-- Provides an explicit, transaction-safe marker table to guarantee that the confirmed FreshKart
-- store configuration is applied exactly once upon first migration execution, and skipped
-- completely on any subsequent manual reruns so that admin dashboard customizations are never overwritten.

CREATE TABLE IF NOT EXISTS public.store_initialization_markers (
    marker_key TEXT PRIMARY KEY,
    initialized_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    metadata JSONB DEFAULT '{}'::jsonb
);

ALTER TABLE public.store_initialization_markers ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE tablename = 'store_initialization_markers'
          AND policyname = 'Admins can view initialization markers'
    ) THEN
        CREATE POLICY "Admins can view initialization markers"
            ON public.store_initialization_markers FOR SELECT
            TO authenticated
            USING (public.is_admin(auth.uid()));
    END IF;
END $$;

UPDATE public.store_settings
SET contact_phone = '9027500401'
WHERE (contact_phone IS NULL OR contact_phone = '+919999999999' OR contact_phone LIKE '%9999999999%')
  AND NOT EXISTS (
      SELECT 1 FROM public.store_initialization_markers
      WHERE marker_key = 'freshkart_first_store_initialization'
  );

-- Ensure constraints exist safely
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_store_closed_days_valid'
    ) THEN
        ALTER TABLE public.store_settings
            ADD CONSTRAINT chk_store_closed_days_valid
            CHECK (closed_days_of_week <@ ARRAY[1, 2, 3, 4, 5, 6, 7]);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_store_free_delivery_km_nonneg'
    ) THEN
        ALTER TABLE public.store_settings
            ADD CONSTRAINT chk_store_free_delivery_km_nonneg
            CHECK (free_delivery_km >= 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_store_per_km_fee_nonneg'
    ) THEN
        ALTER TABLE public.store_settings
            ADD CONSTRAINT chk_store_per_km_fee_nonneg
            CHECK (per_km_fee_beyond_free_km >= 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_delivery_radius_gte_free_radius'
    ) THEN
        ALTER TABLE public.store_settings
            ADD CONSTRAINT chk_delivery_radius_gte_free_radius
            CHECK (delivery_radius_km >= free_delivery_km);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_delivery_radius_max_10km'
    ) THEN
        ALTER TABLE public.store_settings
            ADD CONSTRAINT chk_delivery_radius_max_10km
            CHECK (delivery_radius_km <= 10.00);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_store_contact_phone_valid'
    ) THEN
        ALTER TABLE public.store_settings
            ADD CONSTRAINT chk_store_contact_phone_valid
            CHECK (contact_phone IS NULL OR contact_phone ~ '^((\+91|0)?[6-9][0-9]{9})$');
    END IF;
END $$;

-- One-Time Store Initialization Execution:
-- Applies confirmed store settings if not already marked as completed.
-- Confirmed settings: FreshKart (Owner: Anil Kumar), In front of Satyam Jewellers, Chowk Bazar,
-- Thana Bhawan, GPS (29.5854896, 77.4168883), PIN 247777, min order ₹501, Saturday closed, phone 9027500401.
DO $$
DECLARE
    v_already_initialized BOOLEAN;
BEGIN
    -- Acquire transaction-level advisory lock to serialize concurrent initialization
    PERFORM pg_advisory_xact_lock(hashtext('freshkart_store_initialization_lock'));

    SELECT EXISTS (
        SELECT 1 FROM public.store_initialization_markers
        WHERE marker_key = 'freshkart_first_store_initialization'
    ) INTO v_already_initialized;

    IF NOT v_already_initialized THEN
        -- Case A: Singleton row exists (e.g. initial Koramangala placeholder or NULL address)
        -- -> Update it with the confirmed FreshKart store configuration
        UPDATE public.store_settings
        SET
            store_name = 'FreshKart',
            store_address = 'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh, India',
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

        -- Case B: No singleton row exists
        -- -> Insert the confirmed FreshKart store configuration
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
            is_delivery_available
        )
        SELECT
            true,
            'FreshKart',
            'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh, India',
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
            true
        WHERE NOT EXISTS (SELECT 1 FROM public.store_settings WHERE singleton_guard = true);

        -- Record explicit one-time initialization completion marker
        INSERT INTO public.store_initialization_markers (marker_key, metadata)
        VALUES (
            'freshkart_first_store_initialization',
            jsonb_build_object(
                'store_name', 'FreshKart',
                'owner', 'Anil Kumar',
                'location', 'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan',
                'pin', '247777',
                'coordinates', '29.5854896, 77.4168883',
                'contact_phone', '9027500401',
                'initialized_by', 'migration_11'
            )
        )
        ON CONFLICT (marker_key) DO NOTHING;
    END IF;
END $$;

-- 4. Add Manual Admin Address Verification Metadata to public.addresses
ALTER TABLE public.addresses
    ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'PENDING',
    ADD COLUMN IF NOT EXISTS is_verified_geocoded BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS verified_distance_km NUMERIC(5, 2) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS verified_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS verification_notes TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS rejection_reason TEXT DEFAULT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_address_verification_status'
    ) THEN
        ALTER TABLE public.addresses
            ADD CONSTRAINT chk_address_verification_status
            CHECK (verification_status IN ('PENDING', 'APPROVED', 'REJECTED'));
    END IF;
END $$;

-- 5. Address Verification Audit Log Table
CREATE TABLE IF NOT EXISTS public.address_verification_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    address_id UUID NOT NULL REFERENCES public.addresses(id) ON DELETE CASCADE,
    action TEXT NOT NULL CHECK (action IN ('SUBMITTED', 'APPROVED', 'REJECTED', 'REVOKED')),
    performed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    distance_km NUMERIC(5, 2) DEFAULT NULL,
    latitude NUMERIC(10, 7) DEFAULT NULL,
    longitude NUMERIC(10, 7) DEFAULT NULL,
    notes TEXT DEFAULT NULL,
    rejection_reason TEXT DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.address_verification_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies WHERE tablename = 'address_verification_logs' AND policyname = 'Admins can view all address verification logs'
    ) THEN
        CREATE POLICY "Admins can view all address verification logs"
            ON public.address_verification_logs FOR SELECT
            TO authenticated
            USING (public.is_admin(auth.uid()));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies WHERE tablename = 'address_verification_logs' AND policyname = 'Users can view verification logs for their own addresses'
    ) THEN
        CREATE POLICY "Users can view verification logs for their own addresses"
            ON public.address_verification_logs FOR SELECT
            TO authenticated
            USING (
                EXISTS (
                    SELECT 1 FROM public.addresses a
                    WHERE a.id = address_verification_logs.address_id AND a.user_id = auth.uid()
                )
            );
    END IF;
END $$;

-- Enable Admin inspection and updates on public.addresses for manual verification
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies WHERE tablename = 'addresses' AND policyname = 'Admins can view all addresses for verification'
    ) THEN
        CREATE POLICY "Admins can view all addresses for verification"
            ON public.addresses FOR SELECT
            TO authenticated
            USING (public.is_admin(auth.uid()));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies WHERE tablename = 'addresses' AND policyname = 'Admins can update addresses for verification'
    ) THEN
        CREATE POLICY "Admins can update addresses for verification"
            ON public.addresses FOR UPDATE
            TO authenticated
            USING (public.is_admin(auth.uid()))
            WITH CHECK (public.is_admin(auth.uid()));
    END IF;
END $$;

-- 6. Address Verification Tamper Protection Trigger
CREATE OR REPLACE FUNCTION public.protect_address_verification()
RETURNS TRIGGER AS $$
DECLARE
    v_is_admin BOOLEAN;
BEGIN
    v_is_admin := (auth.role() = 'service_role' OR public.is_admin(auth.uid()));

    -- On INSERT: Untrusted clients cannot insert addresses pre-marked as APPROVED or with verified distance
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

        -- Record initial submission log
        INSERT INTO public.address_verification_logs (
            address_id, action, performed_by, latitude, longitude, notes
        ) VALUES (
            NEW.id, 'SUBMITTED', auth.uid(), NEW.latitude, NEW.longitude, 'Customer address submitted for verification'
        );

        RETURN NEW;
    END IF;

    -- On UPDATE:
    IF NOT v_is_admin THEN
        -- Customers cannot directly alter verification status, approval flags, or reviewer metadata
        IF (NEW.verification_status IS DISTINCT FROM OLD.verification_status OR
            NEW.is_verified_geocoded IS DISTINCT FROM OLD.is_verified_geocoded OR
            NEW.verified_distance_km IS DISTINCT FROM OLD.verified_distance_km OR
            NEW.verified_at IS DISTINCT FROM OLD.verified_at OR
            NEW.verified_by IS DISTINCT FROM OLD.verified_by OR
            NEW.verification_notes IS DISTINCT FROM OLD.verification_notes OR
            NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason) THEN
            RAISE EXCEPTION 'Access Denied: Only administrators can approve or verify delivery addresses.';
        END IF;

        -- If customer modifies street, landmark, pincode, city, state, or GPS coordinates, automatically revoke approval back to PENDING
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

DROP TRIGGER IF EXISTS trg_protect_address_verification ON public.addresses;
CREATE TRIGGER trg_protect_address_verification
    BEFORE INSERT OR UPDATE ON public.addresses
    FOR EACH ROW EXECUTE FUNCTION public.protect_address_verification();

-- 7. Secure Admin RPC to Review and Approve/Reject Address Verification
CREATE OR REPLACE FUNCTION public.review_address_verification(
    p_address_id UUID,
    p_action TEXT,
    p_rejection_reason TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_caller_id UUID;
    v_address public.addresses%ROWTYPE;
    v_store public.store_settings%ROWTYPE;
    v_distance_km NUMERIC(5, 2);
BEGIN
    -- 1. Must be authenticated admin
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL OR NOT public.is_admin(v_caller_id) THEN
        RAISE EXCEPTION 'Access Denied: Only administrators can review and approve addresses.';
    END IF;

    -- 2. Validate action
    IF p_action NOT IN ('APPROVE', 'REJECT') THEN
        RAISE EXCEPTION 'Invalid verification action. Must be APPROVE or REJECT.';
    END IF;

    -- 3. Fetch address
    SELECT * INTO v_address FROM public.addresses WHERE id = p_address_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Address not found.';
    END IF;

    -- 4. Execute action
    IF p_action = 'APPROVE' THEN
        IF v_address.latitude IS NULL OR v_address.longitude IS NULL THEN
            RAISE EXCEPTION 'Address cannot be approved without customer-submitted GPS coordinates.';
        END IF;

        -- Get store coordinates
        SELECT * INTO v_store FROM public.store_settings LIMIT 1;
        IF v_store.latitude IS NULL OR v_store.longitude IS NULL THEN
            RAISE EXCEPTION 'Store physical coordinates are not configured.';
        END IF;

        -- Calculate server distance
        v_distance_km := public.calculate_haversine_km(
            v_store.latitude, v_store.longitude,
            v_address.latitude, v_address.longitude
        );

        IF v_distance_km > v_store.delivery_radius_km THEN
            RAISE EXCEPTION 'Address is % km away, which exceeds store maximum delivery radius of % km.',
                v_distance_km, v_store.delivery_radius_km;
        END IF;

        UPDATE public.addresses
        SET
            verification_status = 'APPROVED',
            is_verified_geocoded = true,
            verified_distance_km = v_distance_km,
            verified_at = timezone('utc'::text, now()),
            verified_by = v_caller_id,
            verification_notes = p_notes,
            rejection_reason = NULL,
            updated_at = timezone('utc'::text, now())
        WHERE id = p_address_id;

        INSERT INTO public.address_verification_logs (
            address_id, action, performed_by, distance_km, latitude, longitude, notes
        ) VALUES (
            p_address_id, 'APPROVED', v_caller_id, v_distance_km, v_address.latitude, v_address.longitude, p_notes
        );

        RETURN jsonb_build_object(
            'success', true,
            'status', 'APPROVED',
            'distance_km', v_distance_km,
            'message', 'Address successfully approved and serviceable.'
        );
    ELSE
        -- REJECT
        UPDATE public.addresses
        SET
            verification_status = 'REJECTED',
            is_verified_geocoded = false,
            verified_distance_km = NULL,
            verified_at = timezone('utc'::text, now()),
            verified_by = v_caller_id,
            verification_notes = p_notes,
            rejection_reason = COALESCE(p_rejection_reason, 'Address location could not be verified.'),
            updated_at = timezone('utc'::text, now())
        WHERE id = p_address_id;

        INSERT INTO public.address_verification_logs (
            address_id, action, performed_by, rejection_reason, notes
        ) VALUES (
            p_address_id, 'REJECTED', v_caller_id, p_rejection_reason, p_notes
        );

        RETURN jsonb_build_object(
            'success', true,
            'status', 'REJECTED',
            'message', 'Address marked as rejected.'
        );
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.review_address_verification(UUID, TEXT, TEXT, TEXT) TO authenticated;

-- 6. Hardened Atomic place_order() RPC with Distance Pricing, Schedule & Store Checks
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

    -- 11. Distance-Based Delivery Fee Calculation: CEIL(distance - 5.0) * 15
    IF v_distance_km <= v_store.free_delivery_km THEN
        v_delivery_fee := 0.00;
    ELSE
        v_delivery_fee := CEIL(v_distance_km - v_store.free_delivery_km) * v_store.per_km_fee_beyond_free_km;
    END IF;

    v_total_amount := v_subtotal + v_delivery_fee;

    -- 12. Generate Human-Readable Order Number (FK-YYYYMMDD-XXXX) in Asia/Kolkata date
    v_order_number := 'FK-' || to_char(timezone('Asia/Kolkata', now()), 'YYYYMMDD') || '-' ||
                      upper(substring(replace(gen_random_uuid()::text, '-', ''), 1, 6));

    -- 13. Insert Order with Snapshot
    INSERT INTO public.orders (
        order_number,
        customer_id,
        status,
        subtotal,
        delivery_fee,
        total_amount,
        delivery_address_id,
        delivery_address_snapshot,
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
        v_address.id,
        jsonb_build_object(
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
            price,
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
