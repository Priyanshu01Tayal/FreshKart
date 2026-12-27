-- ============================================================================
-- FreshKart Migration 15: Email OTP Auth & Customer Profile Fields
-- Version: 1.0
-- Description:
--   1. Adds nullable email and phone_verified (DEFAULT false) columns to public.profiles.
--   2. Backfills email from auth.users (excluding internal @freshkart.local aliases)
--      and sets phone_verified = true ONLY where auth.users.phone_confirmed_at IS NOT NULL.
--   3. Adds case-insensitive unique index on profiles.email (where NOT NULL) to prevent
--      duplicate email associations.
--   4. Updates handle_new_user() trigger to populate email and phone_verified=false for
--      email-OTP signups while strictly hardcoding role = 'customer'.
--   5. Extends protect_user_role() trigger so non-admin users cannot forge phone_verified,
--      spoof another email address, or escalate role. Changing phone_number resets
--      phone_verified back to false so unverified mobile numbers are never shown as verified.
-- ============================================================================

-- 1. Add email and phone_verified columns to public.profiles
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS email TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT false;

-- Case-insensitive unique index on email when present
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_email_unique
    ON public.profiles (lower(email))
    WHERE email IS NOT NULL;

-- 2. Backfill existing accounts safely (preserves existing phone-based & admin accounts)
UPDATE public.profiles p
SET
    email = CASE
        WHEN u.email IS NOT NULL AND u.email NOT LIKE '%@freshkart.local'
            THEN lower(trim(u.email))
        ELSE p.email
    END,
    phone_verified = CASE
        WHEN u.phone_confirmed_at IS NOT NULL AND p.phone_number IS NOT NULL AND p.phone_number = u.phone
            THEN true
        ELSE p.phone_verified
    END
FROM auth.users u
WHERE p.id = u.id;

-- 3. Update handle_new_user() trigger (strictly forces role = 'customer')
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.profiles (
        id,
        email,
        phone_number,
        phone_verified,
        full_name,
        role,
        is_active
    ) VALUES (
        NEW.id,
        CASE
            WHEN NEW.email IS NOT NULL AND trim(NEW.email) <> '' AND lower(NEW.email) NOT LIKE '%@freshkart.local'
                THEN lower(trim(NEW.email))
            ELSE NULL
        END,
        NULLIF(trim(COALESCE(NEW.phone, '')), ''),
        (NEW.phone_confirmed_at IS NOT NULL AND NEW.phone IS NOT NULL AND trim(NEW.phone) <> ''),
        COALESCE(NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'full_name', '')), ''), 'Customer'),
        'customer'::public.user_role, -- STRICT HARDCODE: Public registration is always customer
        true
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 4. Harden protect_user_role() trigger to also protect phone_verified & email spoofing
CREATE OR REPLACE FUNCTION public.protect_user_role()
RETURNS TRIGGER AS $$
DECLARE
    v_is_admin BOOLEAN;
    v_auth_email TEXT;
BEGIN
    v_is_admin := (auth.role() = 'service_role' OR public.is_admin(auth.uid()));

    -- Prevent non-admin role changes
    IF NEW.role IS DISTINCT FROM OLD.role AND NOT v_is_admin THEN
        RAISE EXCEPTION 'Access Denied: You cannot alter user roles.';
    END IF;

    IF NOT v_is_admin THEN
        -- Prevent customers from forging phone_verified = true
        IF NEW.phone_verified IS DISTINCT FROM OLD.phone_verified THEN
            IF NEW.phone_verified = true THEN
                RAISE EXCEPTION 'Access Denied: Mobile number verification cannot be set manually.';
            END IF;
        END IF;

        -- Changing mobile contact number automatically clears phone_verified
        IF NEW.phone_number IS DISTINCT FROM OLD.phone_number THEN
            NEW.phone_verified := false;
        END IF;

        -- Normalize email if supplied and ensure it matches auth.users.email (prevents spoofing / unauthorized linking)
        IF NEW.email IS DISTINCT FROM OLD.email THEN
            SELECT lower(trim(email)) INTO v_auth_email
            FROM auth.users
            WHERE id = NEW.id;

            IF NEW.email IS NOT NULL AND (v_auth_email IS NULL OR lower(trim(NEW.email)) <> v_auth_email) THEN
                RAISE EXCEPTION 'Access Denied: Profile email must match your verified login email.';
            END IF;

            NEW.email := v_auth_email;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_protect_user_role ON public.profiles;
CREATE TRIGGER trg_protect_user_role
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.protect_user_role();
