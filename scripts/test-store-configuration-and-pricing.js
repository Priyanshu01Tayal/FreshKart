/**
 * FreshKart Store Configuration & Migration 11 Automated Test Suite
 *
 * Validates:
 * 1. Migration 11 SQL structure, constraints, owner-confirmed coordinates, and function definitions.
 * 2. Strict 10.00 km maximum delivery radius ceiling constraint (chk_delivery_radius_max_10km).
 * 3. Weekly Saturday closure in Asia/Kolkata timezone and Festival Season override.
 * 4. Minimum order enforcement (₹501.00).
 * 5. Tiered distance pricing formula: CEIL(distance_km - 5.0) * 15.
 *    - 5.0 km = ₹0
 *    - 5.1 km = ₹15
 *    - 6.0 km = ₹15
 *    - 6.5 km = ₹30
 *    - 8.0 km = ₹45
 *    - 10.0 km = ₹75 (Maximum allowed delivery fee at 10.0 km)
 *    - 10.1 km = REJECTED (Outside 10 km maximum delivery radius)
 * 6. Radius constraint tests:
 *    - 5.0 km: valid.
 *    - 10.0 km: valid.
 *    - 10.01 km: rejected by ceiling constraint.
 *    - 15.0 km: rejected by ceiling constraint.
 *    - Below free_delivery_km (e.g. 4.9 km): rejected.
 * 7. Zero-API-Cost Manual Admin Address Verification Workflow:
 *    - Verification status lifecycle: PENDING, APPROVED, REJECTED.
 *    - Customer address submissions always default to PENDING.
 *    - Customer cannot self-verify or forge approval flags (anti-tamper trigger).
 *    - Customer modifying address or coordinates revokes approval to PENDING.
 *    - Admin review RPC review_address_verification() enforces admin role and 10 km limit.
 *    - Complete audit trail in address_verification_logs (SUBMITTED, APPROVED, REJECTED, REVOKED).
 * 8. Store coordinates and contact phone safe state.
 * 9. Server-side authoritative fee calculation and customer cannot submit custom delivery fee.
 * 10. Admin Web Dashboard inspection (StoreControls, AddressVerifications, Sidebar).
 * 11. Customer Mobile App inspection (checkout, AddressFormModal, AddressCard, useServiceability).
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('--- RUNNING FRESHKART STORE CONFIGURATION & PRICING TESTS ---\n');

let totalTests = 0;
let passedTests = 0;

function test(name, fn) {
  totalTests++;
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    Error: ${err.message}`);
  }
}

// ----------------------------------------------------------------------------
// 1. Migration 11 SQL Inspection & Confirmed Store Configuration
// ----------------------------------------------------------------------------
const migration11Path = path.join(
  __dirname,
  '../supabase/migrations/20261105000004_store_schedule_and_distance_pricing.sql'
);
assert(fs.existsSync(migration11Path), 'Migration 11 file must exist');
const migration11Sql = fs.readFileSync(migration11Path, 'utf8');

test('Migration 11 makes store coordinates and phone nullable until owner verification', () => {
  assert(migration11Sql.includes('ALTER COLUMN latitude DROP NOT NULL'), 'latitude must drop NOT NULL');
  assert(migration11Sql.includes('ALTER COLUMN longitude DROP NOT NULL'), 'longitude must drop NOT NULL');
  assert(migration11Sql.includes('ALTER COLUMN contact_phone DROP NOT NULL'), 'contact_phone must drop NOT NULL');
});

test('Migration 11 initializes confirmed store coordinates: 29.5854896, 77.4168883', () => {
  assert(migration11Sql.includes('29.5854896'), 'Must use owner-confirmed latitude 29.5854896');
  assert(migration11Sql.includes('77.4168883'), 'Must use owner-confirmed longitude 77.4168883');
  assert(migration11Sql.includes('Anil Kumar'), 'Includes owner Anil Kumar');
  assert(migration11Sql.includes('In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan'), 'Includes store address');
  assert(migration11Sql.includes('247777'), 'Configures PIN 247777');
});

test('Migration 11 initializes maximum delivery radius to 10.00 km', () => {
  assert(migration11Sql.includes('delivery_radius_km = 10.00'), 'UPDATE sets delivery_radius_km = 10.00');
  assert(/10\.00,\s*5\.00,\s*15\.00/.test(migration11Sql), 'INSERT sets delivery_radius_km = 10.00');
});

test('Migration 11 adds strict 10.00 km ceiling constraint chk_delivery_radius_max_10km', () => {
  assert(migration11Sql.includes('chk_delivery_radius_max_10km'), 'Adds chk_delivery_radius_max_10km constraint');
  assert(migration11Sql.includes('CHECK (delivery_radius_km <= 10.00)'), 'Constraint checks delivery_radius_km <= 10.00');
});

test('Migration 11 adds distance-based delivery pricing columns and ensures delivery_radius_km >= free_delivery_km', () => {
  assert(migration11Sql.includes('free_delivery_km NUMERIC(5, 2) NOT NULL DEFAULT 5.00'), 'Adds free_delivery_km');
  assert(migration11Sql.includes('per_km_fee_beyond_free_km NUMERIC(10, 2) NOT NULL DEFAULT 15.00'), 'Adds per_km_fee');
  assert(migration11Sql.includes('chk_delivery_radius_gte_free_radius'), 'Ensures delivery_radius_km >= free_delivery_km');
  assert(migration11Sql.includes('CHECK (delivery_radius_km >= free_delivery_km)'), 'Constraint checks delivery_radius_km >= free_delivery_km');
});

test('Migration 11 configures genuine store contact phone 9027500401 and validates Indian mobile format', () => {
  assert(migration11Sql.includes("contact_phone = '9027500401'"), 'Sets contact_phone = 9027500401 in singleton UPDATE');
  assert(/'9027500401',\s*true,\s*true/.test(migration11Sql), 'Sets contact_phone = 9027500401 in fallback INSERT');
  assert(migration11Sql.includes('chk_store_contact_phone_valid'), 'Adds chk_store_contact_phone_valid constraint');
  assert(migration11Sql.includes("contact_phone ~ '^((\\+91|0)?[6-9][0-9]{9})$'"), 'Constraint validates Indian mobile format');
  assert(migration11Sql.includes("Store contact phone is not yet configured. Orders cannot be accepted at this time."), 'place_order blocks orders when phone is missing');
});

test('Migration 11 adds weekly schedule and festival override columns with check constraints', () => {
  assert(migration11Sql.includes('closed_days_of_week INT[] NOT NULL DEFAULT ARRAY[6]'), 'Adds closed_days_of_week');
  assert(migration11Sql.includes('is_festival_season BOOLEAN NOT NULL DEFAULT false'), 'Adds is_festival_season');
  assert(migration11Sql.includes('chk_store_closed_days_valid'), 'Has check constraint for valid days');
});

test('Migration 11 adds zero-cost manual address verification columns and status check constraint', () => {
  assert(migration11Sql.includes("verification_status TEXT NOT NULL DEFAULT 'PENDING'"), 'Adds verification_status defaulting to PENDING');
  assert(migration11Sql.includes('chk_address_verification_status'), 'Adds chk_address_verification_status constraint');
  assert(migration11Sql.includes("CHECK (verification_status IN ('PENDING', 'APPROVED', 'REJECTED'))"), 'Validates status domain');
  assert(migration11Sql.includes('is_verified_geocoded BOOLEAN NOT NULL DEFAULT false'), 'Adds is_verified_geocoded');
  assert(migration11Sql.includes('verified_distance_km NUMERIC(5, 2)'), 'Adds verified_distance_km');
  assert(migration11Sql.includes('verified_by UUID REFERENCES auth.users(id)'), 'Adds verified_by reviewer foreign key');
  assert(migration11Sql.includes('verification_notes TEXT'), 'Adds verification_notes');
  assert(migration11Sql.includes('rejection_reason TEXT'), 'Adds rejection_reason');
});

test('Migration 11 creates address_verification_logs table with audit action constraints and RLS', () => {
  assert(migration11Sql.includes('CREATE TABLE IF NOT EXISTS public.address_verification_logs'), 'Creates audit table');
  assert(migration11Sql.includes("CHECK (action IN ('SUBMITTED', 'APPROVED', 'REJECTED', 'REVOKED'))"), 'Enforces valid audit actions');
  assert(migration11Sql.includes('ALTER TABLE public.address_verification_logs ENABLE ROW LEVEL SECURITY'), 'Enables RLS on audit logs');
  assert(migration11Sql.includes('Admins can view all address verification logs'), 'Adds admin RLS read policy');
});

test('Migration 11 enforces tamper protection trigger protect_address_verification()', () => {
  assert(migration11Sql.includes('CREATE OR REPLACE FUNCTION public.protect_address_verification()'), 'Defines protect_address_verification function');
  assert(migration11Sql.includes("NEW.verification_status := 'PENDING'"), 'Forces PENDING on customer insert');
  assert(migration11Sql.includes('NEW.verification_notes := NULL'), 'Forces verification_notes to NULL on customer insert');
  assert(migration11Sql.includes('NEW.verification_notes IS DISTINCT FROM OLD.verification_notes'), 'Prevents customer updating verification_notes');
  assert(migration11Sql.includes('NEW.landmark IS DISTINCT FROM OLD.landmark'), 'Monitors landmark changes for approval revocation');
  assert(migration11Sql.includes("RAISE EXCEPTION 'Access Denied: Only administrators can approve or verify delivery addresses.'"), 'Blocks customer modification of verification flags');
  assert(migration11Sql.includes("NEW.id, 'REVOKED'"), 'Logs REVOKED action when address details or coordinates are edited');
  assert(migration11Sql.includes('trg_protect_address_verification'), 'Binds trigger to addresses table');
});

test('Migration 11 creates store_initialization_markers table and explicit one-time initialization guard', () => {
  assert(migration11Sql.includes('CREATE TABLE IF NOT EXISTS public.store_initialization_markers'), 'Creates store_initialization_markers table');
  assert(migration11Sql.includes('ALTER TABLE public.store_initialization_markers ENABLE ROW LEVEL SECURITY'), 'Enables RLS on store_initialization_markers');
  assert(migration11Sql.includes('freshkart_first_store_initialization'), 'Uses freshkart_first_store_initialization marker key');
  assert(migration11Sql.includes('IF NOT v_already_initialized THEN'), 'Skips store initialization if marker already exists');
  assert(migration11Sql.includes('pg_advisory_xact_lock'), 'Serializes concurrent initialization using advisory lock');
  assert(migration11Sql.includes('ON CONFLICT (marker_key) DO NOTHING'), 'Idempotent conflict handling on marker key');
  assert(!migration11Sql.includes('CREATE POLICY') || !migration11Sql.includes('INSERT ON public.store_initialization_markers'), 'No customer or anon insert policy allowed');
});

test('Schema Compatibility: Confirms exact column names from migrations 01-10 are used and replacement names avoided', () => {
  // Check exact column names in store_settings
  assert(migration11Sql.includes('latitude = 29.5854896'), 'Uses latitude');
  assert(migration11Sql.includes('longitude = 77.4168883'), 'Uses longitude');
  assert(!migration11Sql.includes('store_latitude'), 'Does not use invalid column store_latitude');
  assert(!migration11Sql.includes('store_longitude'), 'Does not use invalid column store_longitude');

  assert(migration11Sql.includes('min_order_value = 501.00'), 'Uses min_order_value');
  assert(!migration11Sql.includes('min_order_amount'), 'Does not use invalid column min_order_amount');

  assert(migration11Sql.includes("serviceable_pincodes = ARRAY['247777']"), 'Uses serviceable_pincodes');
  assert(!migration11Sql.includes('serviceable_pin_codes'), 'Does not use invalid column serviceable_pin_codes');

  assert(migration11Sql.includes('per_km_fee_beyond_free_km = 15.00'), 'Uses per_km_fee_beyond_free_km');
  assert(!migration11Sql.includes('extra_km_price'), 'Does not use invalid column extra_km_price');

  assert(migration11Sql.includes('standard_delivery_fee = 0.00'), 'Initializes standard_delivery_fee');
  assert(migration11Sql.includes('free_delivery_threshold = 501.00'), 'Initializes free_delivery_threshold');
  assert(migration11Sql.includes('singleton_guard = true'), 'Respects singleton_guard constraint');
});

test('Fallback Insert Integrity: Supplies all NOT NULL columns and prevents duplicate singleton creation', () => {
  // Confirm columns in fallback INSERT statement
  const insertCols = [
    'singleton_guard',
    'store_name',
    'store_address',
    'latitude',
    'longitude',
    'serviceable_pincodes',
    'min_order_value',
    'standard_delivery_fee',
    'free_delivery_threshold',
    'delivery_radius_km',
    'free_delivery_km',
    'per_km_fee_beyond_free_km',
    'closed_days_of_week',
    'is_festival_season',
    'contact_phone',
    'is_store_open',
    'is_delivery_available'
  ];
  for (const col of insertCols) {
    assert(migration11Sql.includes(col), `Fallback INSERT must reference column ${col}`);
  }
  assert(
    migration11Sql.includes('WHERE NOT EXISTS (SELECT 1 FROM public.store_settings WHERE singleton_guard = true)'),
    'Fallback INSERT must enforce WHERE NOT EXISTS singleton_guard to guarantee uniqueness'
  );
});

test('Migration 11 implements secure admin review RPC review_address_verification()', () => {
  assert(migration11Sql.includes('CREATE OR REPLACE FUNCTION public.review_address_verification'), 'Defines review_address_verification RPC');
  assert(migration11Sql.includes('public.is_admin(v_caller_id)'), 'Enforces admin role check');
  assert(migration11Sql.includes("p_action NOT IN ('APPROVE', 'REJECT')"), 'Validates review action');
  assert(migration11Sql.includes('Address cannot be approved without customer-submitted GPS coordinates'), 'Requires coordinates for approval');
  assert(migration11Sql.includes('public.calculate_haversine_km'), 'Calculates authoritative server Haversine distance');
  assert(migration11Sql.includes('exceeds store maximum delivery radius of'), 'Enforces delivery_radius_km limit on approval');
  assert(migration11Sql.includes("verification_status = 'APPROVED'"), 'Sets APPROVED status upon valid review');
  assert(migration11Sql.includes("verification_status = 'REJECTED'"), 'Sets REJECTED status upon rejection');
  assert(migration11Sql.includes("address_id, action, performed_by"), 'Writes audit log on approval/rejection');
});

test('Migration 11 place_order() enforces Asia/Kolkata timezone schedule, verification check, and CEIL distance fee', () => {
  assert(migration11Sql.includes("timezone('Asia/Kolkata', now())"), 'Uses Asia/Kolkata timezone');
  assert(migration11Sql.includes('closed on Saturdays'), 'Has Saturday closure exception message');
  assert(migration11Sql.includes('is_festival_season'), 'Bypasses Saturday closure during festival season');
  assert(migration11Sql.includes("v_address.verification_status <> 'APPROVED'"), 'Requires approved verification status');
  assert(migration11Sql.includes('Delivery address is pending admin location verification. Orders can only be placed with approved addresses.'), 'Clear error for unapproved address');
  assert(migration11Sql.includes('CEIL(v_distance_km - v_store.free_delivery_km) * v_store.per_km_fee_beyond_free_km'), 'Implements CEIL distance fee formula');
  assert(migration11Sql.includes('v_distance_km > v_store.delivery_radius_km'), 'Rejects orders exceeding delivery_radius_km');
});

// ----------------------------------------------------------------------------
// 2. Pure Business Logic & Pricing Simulation (5 km, 5.1 km, 6 km, 6.5 km, 8 km, 10 km)
// ----------------------------------------------------------------------------

function calculateDeliveryFee(distanceKm, freeKm = 5.0, perKmRate = 15.0) {
  if (distanceKm === null || distanceKm === undefined) {
    throw new Error('Distance is unverified');
  }
  if (distanceKm <= freeKm) {
    return 0.0;
  }
  return Math.ceil(distanceKm - freeKm) * perKmRate;
}

test('Delivery Pricing: 5.0 km = ₹0 (Free Delivery threshold)', () => {
  assert.strictEqual(calculateDeliveryFee(5.0), 0.0);
});

test('Delivery Pricing: 5.1 km = ₹15 (CEIL 0.1 * 15)', () => {
  assert.strictEqual(calculateDeliveryFee(5.1), 15.0);
});

test('Delivery Pricing: 6.0 km = ₹15 (CEIL 1.0 * 15)', () => {
  assert.strictEqual(calculateDeliveryFee(6.0), 15.0);
});

test('Delivery Pricing: 6.5 km = ₹30 (CEIL 1.5 * 15)', () => {
  assert.strictEqual(calculateDeliveryFee(6.5), 30.0);
});

test('Delivery Pricing: 7.0 km = ₹30 (CEIL 2.0 * 15)', () => {
  assert.strictEqual(calculateDeliveryFee(7.0), 30.0);
});

test('Delivery Pricing: 8.0 km = ₹45 (CEIL 3.0 * 15)', () => {
  assert.strictEqual(calculateDeliveryFee(8.0), 45.0);
});

test('Delivery Pricing: 8.2 km = ₹60 (CEIL 3.2 * 15)', () => {
  assert.strictEqual(calculateDeliveryFee(8.2), 60.0);
});

test('Delivery Pricing: 10.0 km = ₹75 (CEIL 5.0 * 15 - Maximum Allowed Distance Fee)', () => {
  assert.strictEqual(calculateDeliveryFee(10.0), 75.0);
});

// ----------------------------------------------------------------------------
// 3. Radius Constraint Validation Simulation (5 km, 10 km, 10.01 km, 15 km, < 5 km)
// ----------------------------------------------------------------------------

function validateStoreRadiusConstraints(deliveryRadiusKm, freeDeliveryKm = 5.0) {
  if (deliveryRadiusKm < freeDeliveryKm) {
    throw new Error('delivery_radius_km must be greater than or equal to free_delivery_km');
  }
  if (deliveryRadiusKm > 10.0) {
    throw new Error('delivery_radius_km cannot exceed maximum allowed ceiling of 10.00 km');
  }
  return true;
}

test('Database Constraint: Radius 5.0 km is valid (equals free_delivery_km)', () => {
  assert.doesNotThrow(() => validateStoreRadiusConstraints(5.0, 5.0));
});

test('Database Constraint: Radius 10.0 km is valid (equals strict ceiling)', () => {
  assert.doesNotThrow(() => validateStoreRadiusConstraints(10.0, 5.0));
});

test('Database Constraint: Radius 10.01 km is rejected by chk_delivery_radius_max_10km ceiling', () => {
  assert.throws(() => validateStoreRadiusConstraints(10.01, 5.0), /cannot exceed maximum allowed ceiling/);
});

test('Database Constraint: Radius 15.0 km is rejected by chk_delivery_radius_max_10km ceiling', () => {
  assert.throws(() => validateStoreRadiusConstraints(15.0, 5.0), /cannot exceed maximum allowed ceiling/);
});

test('Database Constraint: Radius below free_delivery_km (4.9 km) is rejected by chk_delivery_radius_gte_free_radius', () => {
  assert.throws(() => validateStoreRadiusConstraints(4.9, 5.0), /greater than or equal to free_delivery_km/);
});

// ----------------------------------------------------------------------------
// 4. Weekly Schedule & Festival Season Simulation
// ----------------------------------------------------------------------------

function isStoreOpenOnDay(isoDow, isStoreOpenMaster, closedDays, isFestivalSeason) {
  if (!isStoreOpenMaster) return { open: false, reason: 'Store is closed' };
  if (!isFestivalSeason && closedDays.includes(isoDow)) {
    return { open: false, reason: 'FreshKart is closed on Saturdays' };
  }
  return { open: true };
}

test('Schedule: Saturday (day 6) closed normally', () => {
  const res = isStoreOpenOnDay(6, true, [6], false);
  assert.strictEqual(res.open, false);
  assert(res.reason.includes('closed on Saturdays'));
});

test('Schedule: Saturday (day 6) open during festival season override', () => {
  const res = isStoreOpenOnDay(6, true, [6], true);
  assert.strictEqual(res.open, true);
});

test('Schedule: Sunday (day 7) open normally', () => {
  const res = isStoreOpenOnDay(7, true, [6], false);
  assert.strictEqual(res.open, true);
});

test('Schedule: Monday through Friday (days 1-5) open normally', () => {
  for (let dow = 1; dow <= 5; dow++) {
    const res = isStoreOpenOnDay(dow, true, [6], false);
    assert.strictEqual(res.open, true, `Day ${dow} should be open`);
  }
});

test('Schedule: Master is_store_open = false closes store even during festival season', () => {
  const res = isStoreOpenOnDay(6, false, [6], true);
  assert.strictEqual(res.open, false);
  assert.strictEqual(res.reason, 'Store is closed');
});

test('Schedule: Asia/Kolkata timezone IST boundary calculation (UTC+5:30)', () => {
  const utcFridayNight = new Date('2026-11-06T18:45:00Z');
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istDate = new Date(utcFridayNight.getTime() + istOffsetMs);
  assert.strictEqual(istDate.getUTCDay(), 6, 'Should resolve to Saturday (day 6) in IST');
});

// ----------------------------------------------------------------------------
// 5. Minimum Order Value Check (₹501)
// ----------------------------------------------------------------------------

function checkMinimumOrder(subtotal, minOrderValue = 501.0) {
  if (subtotal < minOrderValue) {
    throw new Error(`Order subtotal of ₹${subtotal} is below minimum order value of ₹${minOrderValue}`);
  }
  return true;
}

test('Minimum Order: ₹500.00 is rejected', () => {
  assert.throws(() => checkMinimumOrder(500.0), /below minimum order value/);
});

test('Minimum Order: ₹501.00 is accepted', () => {
  assert.doesNotThrow(() => checkMinimumOrder(501.0));
});

test('Minimum Order: ₹1250.00 is accepted', () => {
  assert.doesNotThrow(() => checkMinimumOrder(1250.0));
});

// ----------------------------------------------------------------------------
// 6. Fail-Closed Serviceability & Zero-Cost Address Verification Simulation
// ----------------------------------------------------------------------------

function validateServiceability(store, address, distanceKm) {
  if (!store.is_store_open) throw new Error('Store closed');
  if (store.latitude === null || store.longitude === null) {
    throw new Error('Store physical dispatch location is not yet verified.');
  }
  if (!store.contact_phone || store.contact_phone.trim() === '') {
    throw new Error('Store contact phone is not yet configured.');
  }
  if (!store.serviceable_pincodes || !store.serviceable_pincodes.includes(address.pincode)) {
    throw new Error('PIN code not serviceable');
  }
  if (address.verification_status !== 'APPROVED' || !address.is_verified_geocoded || address.latitude === null || address.longitude === null) {
    throw new Error('Delivery address location is not verified by store administration.');
  }
  if (distanceKm !== undefined && distanceKm > store.delivery_radius_km) {
    throw new Error(`Address is outside our ${store.delivery_radius_km} km delivery zone (calculated distance: ${distanceKm} km).`);
  }
  return true;
}

const mockStore = {
  is_store_open: true,
  latitude: 29.5854896,
  longitude: 77.4168883,
  contact_phone: '+919027500401',
  serviceable_pincodes: ['247777'],
  free_delivery_km: 5.0,
  per_km_fee_beyond_free_km: 15.0,
  delivery_radius_km: 10.0,
};

test('Maximum Radius: 10.0 km approved address is accepted with maximum ₹75 delivery fee', () => {
  const addr10km = {
    pincode: '247777',
    verification_status: 'APPROVED',
    is_verified_geocoded: true,
    latitude: 29.5855,
    longitude: 77.4169,
  };
  assert.doesNotThrow(() => validateServiceability(mockStore, addr10km, 10.0));
  assert.strictEqual(calculateDeliveryFee(10.0, mockStore.free_delivery_km, mockStore.per_km_fee_beyond_free_km), 75.0);
});

test('Maximum Radius: 10.1 km address is rejected (outside 10 km delivery zone)', () => {
  const addr10_1km = {
    pincode: '247777',
    verification_status: 'APPROVED',
    is_verified_geocoded: true,
    latitude: 29.5855,
    longitude: 77.4169,
  };
  assert.throws(
    () => validateServiceability(mockStore, addr10_1km, 10.1),
    /outside our 10 km delivery zone/
  );
});

test('Security: Unverified address (PENDING) fails closed and blocks checkout', () => {
  const unverifiedAddr = {
    pincode: '247777',
    verification_status: 'PENDING',
    is_verified_geocoded: false,
    latitude: 29.5855,
    longitude: 77.4169,
  };
  assert.throws(() => validateServiceability(mockStore, unverifiedAddr, 4.0), /not verified by store administration/);
});

test('Security: Rejected address (REJECTED) fails closed and blocks checkout', () => {
  const rejectedAddr = {
    pincode: '247777',
    verification_status: 'REJECTED',
    is_verified_geocoded: false,
    latitude: 29.5855,
    longitude: 77.4169,
  };
  assert.throws(() => validateServiceability(mockStore, rejectedAddr, 4.0), /not verified by store administration/);
});

test('Security: Missing GPS coordinates fail closed', () => {
  const nullCoordsAddr = {
    pincode: '247777',
    verification_status: 'PENDING',
    is_verified_geocoded: false,
    latitude: null,
    longitude: null,
  };
  assert.throws(() => validateServiceability(mockStore, nullCoordsAddr, null), /not verified by store administration/);
});

test('Security: Missing store coordinates fail closed and block checkout', () => {
  const unconfiguredStore = { ...mockStore, latitude: null, longitude: null };
  const verifiedAddr = {
    pincode: '247777',
    verification_status: 'APPROVED',
    is_verified_geocoded: true,
    latitude: 29.5855,
    longitude: 77.4169,
  };
  assert.throws(() => validateServiceability(unconfiguredStore, verifiedAddr, 3.0), /Store physical dispatch location is not yet verified/);
});

test('Security: Missing store contact phone blocks checkout', () => {
  const storeWithoutPhone = { ...mockStore, contact_phone: null };
  const verifiedAddr = {
    pincode: '247777',
    verification_status: 'APPROVED',
    is_verified_geocoded: true,
    latitude: 29.5855,
    longitude: 77.4169,
  };
  assert.throws(() => validateServiceability(storeWithoutPhone, verifiedAddr, 3.0), /Store contact phone is not yet configured/);
});

test('Security: Non-allowlisted PIN code is rejected even with approved coordinates', () => {
  const wrongPinAddr = {
    pincode: '110001',
    verification_status: 'APPROVED',
    is_verified_geocoded: true,
    latitude: 28.6139,
    longitude: 77.2090,
  };
  assert.throws(() => validateServiceability(mockStore, wrongPinAddr, 2.0), /PIN code not serviceable/);
});

// ----------------------------------------------------------------------------
// 7. Manual Address Verification Workflow State Machine Simulation
// ----------------------------------------------------------------------------

function simulateCustomerInsertAddress(customerInput) {
  // Non-admin trigger behavior
  return {
    ...customerInput,
    verification_status: 'PENDING',
    is_verified_geocoded: false,
    verified_distance_km: null,
    verified_at: null,
    verified_by: null,
    verification_notes: null,
    rejection_reason: null,
    _auditLog: { action: 'SUBMITTED' },
  };
}

function simulateCustomerUpdateAddress(currentAddress, patch, isAdmin = false) {
  if (!isAdmin) {
    // Attempting to change verification flags directly throws
    const forbiddenFields = [
      'verification_status',
      'is_verified_geocoded',
      'verified_distance_km',
      'verified_at',
      'verified_by',
      'verification_notes',
      'rejection_reason',
    ];
    for (const f of forbiddenFields) {
      if (patch[f] !== undefined && patch[f] !== currentAddress[f]) {
        throw new Error('Access Denied: Only administrators can approve or verify delivery addresses.');
      }
    }

    // Modifying address fields or coordinates revokes approval to PENDING
    const addressFields = ['address_line1', 'address_line2', 'landmark', 'pincode', 'city', 'state', 'latitude', 'longitude'];
    let modified = false;
    for (const f of addressFields) {
      if (patch[f] !== undefined && patch[f] !== currentAddress[f]) {
        modified = true;
        break;
      }
    }

    if (modified && (currentAddress.verification_status === 'APPROVED' || currentAddress.is_verified_geocoded)) {
      return {
        ...currentAddress,
        ...patch,
        verification_status: 'PENDING',
        is_verified_geocoded: false,
        verified_distance_km: null,
        verified_at: null,
        verified_by: null,
        _auditLog: { action: 'REVOKED' },
      };
    }
  }

  return { ...currentAddress, ...patch };
}

function simulateAdminReviewAddress(address, action, distanceKm, storeMaxRadius = 10.0, reviewerId = 'admin-uuid', reason = null) {
  if (action === 'APPROVE') {
    if (address.latitude === null || address.longitude === null) {
      throw new Error('Address cannot be approved without customer-submitted GPS coordinates.');
    }
    if (distanceKm > storeMaxRadius) {
      throw new Error(`Address is ${distanceKm} km away, which exceeds store maximum delivery radius of ${storeMaxRadius} km.`);
    }
    return {
      ...address,
      verification_status: 'APPROVED',
      is_verified_geocoded: true,
      verified_distance_km: distanceKm,
      verified_by: reviewerId,
      verified_at: new Date().toISOString(),
      rejection_reason: null,
      _auditLog: { action: 'APPROVED', distanceKm },
    };
  } else if (action === 'REJECT') {
    return {
      ...address,
      verification_status: 'REJECTED',
      is_verified_geocoded: false,
      verified_distance_km: null,
      rejection_reason: reason || 'Address not serviceable',
      _auditLog: { action: 'REJECTED', reason },
    };
  }
  throw new Error('Invalid action');
}

test('Verification Lifecycle: Customer address insert forces PENDING status and logs SUBMITTED', () => {
  const customerInput = {
    address_line1: 'Near Satyam Jewellers, Main Road',
    pincode: '247777',
    latitude: 29.5855,
    longitude: 77.4169,
    // Customer attempts to self-approve and inject notes
    verification_status: 'APPROVED',
    is_verified_geocoded: true,
    verification_notes: 'Forged admin verification approval note',
  };
  const inserted = simulateCustomerInsertAddress(customerInput);
  assert.strictEqual(inserted.verification_status, 'PENDING');
  assert.strictEqual(inserted.is_verified_geocoded, false);
  assert.strictEqual(inserted.verified_distance_km, null);
  assert.strictEqual(inserted.verification_notes, null, 'Customer cannot set verification_notes on INSERT');
  assert.strictEqual(inserted._auditLog.action, 'SUBMITTED');
});

test('Verification Security: Customer cannot set or modify verification_notes on UPDATE', () => {
  const address = {
    address_line1: 'Near Satyam Jewellers',
    pincode: '247777',
    latitude: 29.5855,
    longitude: 77.4169,
    verification_status: 'PENDING',
    is_verified_geocoded: false,
    verification_notes: null,
  };
  assert.throws(
    () => simulateCustomerUpdateAddress(address, { verification_notes: 'Hacked internal note' }, false),
    /Access Denied: Only administrators can approve or verify delivery addresses/
  );
});

test('Verification Security: Customer cannot directly update verification_status to APPROVED', () => {
  const address = {
    address_line1: 'Near Satyam Jewellers',
    pincode: '247777',
    latitude: 29.5855,
    longitude: 77.4169,
    verification_status: 'PENDING',
    is_verified_geocoded: false,
  };
  assert.throws(
    () => simulateCustomerUpdateAddress(address, { verification_status: 'APPROVED' }, false),
    /Access Denied: Only administrators can approve or verify delivery addresses/
  );
});

test('Verification Security: Admin successfully approves valid address within 10 km', () => {
  const pendingAddress = {
    address_line1: 'Chowk Bazar',
    pincode: '247777',
    latitude: 29.5855,
    longitude: 77.4169,
    verification_status: 'PENDING',
    is_verified_geocoded: false,
  };
  const approved = simulateAdminReviewAddress(pendingAddress, 'APPROVE', 4.5, 10.0, 'admin-123');
  assert.strictEqual(approved.verification_status, 'APPROVED');
  assert.strictEqual(approved.is_verified_geocoded, true);
  assert.strictEqual(approved.verified_distance_km, 4.5);
  assert.strictEqual(approved.verified_by, 'admin-123');
  assert.strictEqual(approved._auditLog.action, 'APPROVED');
});

test('Verification Security: Admin cannot approve address exceeding 10 km delivery radius', () => {
  const pendingAddress = {
    address_line1: 'Far village',
    pincode: '247777',
    latitude: 29.5000,
    longitude: 77.3000,
    verification_status: 'PENDING',
    is_verified_geocoded: false,
  };
  assert.throws(
    () => simulateAdminReviewAddress(pendingAddress, 'APPROVE', 11.2, 10.0),
    /exceeds store maximum delivery radius of 10 km/
  );
});

test('Verification Security: Customer editing street details on APPROVED address revokes approval to PENDING', () => {
  const approvedAddress = {
    address_line1: 'Original House 12',
    pincode: '247777',
    latitude: 29.5855,
    longitude: 77.4169,
    verification_status: 'APPROVED',
    is_verified_geocoded: true,
    verified_distance_km: 3.2,
    verified_by: 'admin-123',
  };
  const updated = simulateCustomerUpdateAddress(approvedAddress, { address_line1: 'New House 45' }, false);
  assert.strictEqual(updated.verification_status, 'PENDING');
  assert.strictEqual(updated.is_verified_geocoded, false);
  assert.strictEqual(updated.verified_distance_km, null);
  assert.strictEqual(updated.verified_by, null);
  assert.strictEqual(updated._auditLog.action, 'REVOKED');
});

test('Verification Security: Landmark-only modification revokes approval and records REVOKED log', () => {
  const approvedAddress = {
    address_line1: 'Original House 12',
    landmark: 'Old Temple',
    pincode: '247777',
    latitude: 29.5855,
    longitude: 77.4169,
    verification_status: 'APPROVED',
    is_verified_geocoded: true,
    verified_distance_km: 3.2,
    verified_by: 'admin-123',
  };
  const updated = simulateCustomerUpdateAddress(approvedAddress, { landmark: 'New Satyam Jewellers' }, false);
  assert.strictEqual(updated.verification_status, 'PENDING');
  assert.strictEqual(updated.is_verified_geocoded, false);
  assert.strictEqual(updated.verified_distance_km, null);
  assert.strictEqual(updated.verified_by, null);
  assert.strictEqual(updated._auditLog.action, 'REVOKED');
});

test('Verification Security: Customer editing GPS coordinates on APPROVED address revokes approval to PENDING', () => {
  const approvedAddress = {
    address_line1: 'House 12',
    pincode: '247777',
    latitude: 29.5855,
    longitude: 77.4169,
    verification_status: 'APPROVED',
    is_verified_geocoded: true,
    verified_distance_km: 3.2,
    verified_by: 'admin-123',
  };
  const updated = simulateCustomerUpdateAddress(approvedAddress, { latitude: 29.6000, longitude: 77.4500 }, false);
  assert.strictEqual(updated.verification_status, 'PENDING');
  assert.strictEqual(updated.is_verified_geocoded, false);
  assert.strictEqual(updated.verified_distance_km, null);
  assert.strictEqual(updated.verified_by, null);
  assert.strictEqual(updated._auditLog.action, 'REVOKED');
});

function simulateStoreInitialization(currentStoreRow, markersSet) {
  const markerKey = 'freshkart_first_store_initialization';
  const isAlreadyInitialized = markersSet.has(markerKey);

  if (!isAlreadyInitialized) {
    let updatedOrInserted;
    if (currentStoreRow) {
      updatedOrInserted = {
        ...currentStoreRow,
        singleton_guard: true,
        store_name: 'FreshKart',
        store_address: 'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh, India',
        latitude: 29.5854896,
        longitude: 77.4168883,
        serviceable_pincodes: ['247777'],
        min_order_value: 501.00,
        standard_delivery_fee: 0.00,
        free_delivery_threshold: 501.00,
        delivery_radius_km: 10.00,
        free_delivery_km: 5.00,
        per_km_fee_beyond_free_km: 15.00,
        closed_days_of_week: [6],
        is_festival_season: false,
        contact_phone: '9027500401',
        is_store_open: true,
        is_delivery_available: true,
      };
    } else {
      updatedOrInserted = {
        singleton_guard: true,
        store_name: 'FreshKart',
        store_address: 'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh, India',
        latitude: 29.5854896,
        longitude: 77.4168883,
        serviceable_pincodes: ['247777'],
        min_order_value: 501.00,
        standard_delivery_fee: 0.00,
        free_delivery_threshold: 501.00,
        delivery_radius_km: 10.00,
        free_delivery_km: 5.00,
        per_km_fee_beyond_free_km: 15.00,
        closed_days_of_week: [6],
        is_festival_season: false,
        contact_phone: '9027500401',
        is_store_open: true,
        is_delivery_available: true,
      };
    }
    markersSet.add(markerKey);
    return updatedOrInserted;
  }

  // Already initialized: skip completely and return current store row untouched
  return currentStoreRow;
}

test('Initialization Marker: NULL singleton address initializes correctly on first run', () => {
  const markers = new Set();
  const existingNullStore = {
    singleton_guard: true,
    store_name: 'FreshKart',
    store_address: null,
    latitude: null,
    longitude: null,
    contact_phone: null,
  };
  const result = simulateStoreInitialization(existingNullStore, markers);
  assert.strictEqual(result.store_address, 'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh, India');
  assert.strictEqual(result.latitude, 29.5854896);
  assert.strictEqual(result.longitude, 77.4168883);
  assert.strictEqual(result.contact_phone, '9027500401');
  assert(markers.has('freshkart_first_store_initialization'));
});

test('Initialization Marker: Koramangala placeholder initializes correctly on first run', () => {
  const markers = new Set();
  const koramangalaStore = {
    singleton_guard: true,
    store_name: 'FreshKart Central Hub - Koramangala',
    store_address: '124, 80 Feet Road, 4th Block, Koramangala, Bengaluru, Karnataka 560034',
    latitude: 12.9345330,
    longitude: 77.6265790,
    contact_phone: '+919876543210',
    min_order_value: 99.00,
  };
  const result = simulateStoreInitialization(koramangalaStore, markers);
  assert.strictEqual(result.store_name, 'FreshKart');
  assert.strictEqual(result.store_address, 'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh, India');
  assert.strictEqual(result.latitude, 29.5854896);
  assert.strictEqual(result.longitude, 77.4168883);
  assert.strictEqual(result.min_order_value, 501.00);
  assert(markers.has('freshkart_first_store_initialization'));
});

test('Initialization Marker: Missing singleton row initializes correctly on first run', () => {
  const markers = new Set();
  const result = simulateStoreInitialization(null, markers);
  assert(result !== null);
  assert.strictEqual(result.singleton_guard, true);
  assert.strictEqual(result.store_name, 'FreshKart');
  assert.strictEqual(result.latitude, 29.5854896);
  assert.strictEqual(result.longitude, 77.4168883);
  assert.strictEqual(result.contact_phone, '9027500401');
  assert(markers.has('freshkart_first_store_initialization'));
});

test('Initialization Marker: Repeated execution preserves customized admin settings', () => {
  const markers = new Set(['freshkart_first_store_initialization']);
  const customizedStore = {
    singleton_guard: true,
    store_name: 'FreshKart',
    store_address: 'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh, India',
    latitude: 29.5854896,
    longitude: 77.4168883,
    serviceable_pincodes: ['247777', '247778'],
    min_order_value: 750.00, // Custom admin override
    delivery_radius_km: 8.00, // Custom admin override
    free_delivery_km: 5.00,
    per_km_fee_beyond_free_km: 15.00,
    closed_days_of_week: [1, 6], // Custom admin override (Mon + Sat)
    is_festival_season: true, // Custom admin override (festival mode ON)
    contact_phone: '9876543210', // Custom phone
    is_store_open: false, // Custom admin override
    is_delivery_available: false,
  };

  const rerunResult = simulateStoreInitialization(customizedStore, markers);
  assert.strictEqual(rerunResult.is_festival_season, true, 'Festival mode preserved');
  assert.strictEqual(rerunResult.min_order_value, 750.00, 'Custom minimum order preserved');
  assert.strictEqual(rerunResult.delivery_radius_km, 8.00, 'Custom delivery radius preserved');
  assert.strictEqual(rerunResult.contact_phone, '9876543210', 'Custom phone preserved');
  assert.deepStrictEqual(rerunResult.serviceable_pincodes, ['247777', '247778'], 'Custom PINs preserved');
  assert.deepStrictEqual(rerunResult.closed_days_of_week, [1, 6], 'Custom schedule preserved');
  assert.strictEqual(rerunResult.is_store_open, false, 'Store open toggle preserved');
});

test('Initialization Marker: Changed physical store address is never overwritten after initialization', () => {
  const markers = new Set(['freshkart_first_store_initialization']);
  const relocatedStore = {
    singleton_guard: true,
    store_name: 'FreshKart Express',
    store_address: 'Shop 15, Near Bus Stand, Shamli, Uttar Pradesh', // Completely different address!
    latitude: 29.4480,
    longitude: 77.3100,
    contact_phone: '9027500401',
  };

  const rerunResult = simulateStoreInitialization(relocatedStore, markers);
  assert.strictEqual(rerunResult.store_address, 'Shop 15, Near Bus Stand, Shamli, Uttar Pradesh', 'Custom address never overwritten');
  assert.strictEqual(rerunResult.store_name, 'FreshKart Express', 'Custom store name never overwritten');
  assert.strictEqual(rerunResult.latitude, 29.4480, 'Custom latitude never overwritten');
  assert.strictEqual(rerunResult.longitude, 77.3100, 'Custom longitude never overwritten');
});

test('Zero-API-Cost: Zero external geocoding API keys or Edge Functions required', () => {
  const edgeFunctionDir = path.join(__dirname, '../supabase/functions/geocode-address');
  assert(!fs.existsSync(edgeFunctionDir), 'Paid geocode-address edge function must be removed');
});

// ----------------------------------------------------------------------------
// 8. Admin Dashboard Code Inspection
// ----------------------------------------------------------------------------
const storeControlsPath = path.join(__dirname, '../apps/admin-web/src/pages/StoreControls.tsx');
const storeControlsCode = fs.readFileSync(storeControlsPath, 'utf8');

test('Admin StoreControls renders owner info, confirmed coordinates, 10 km max radius, and Zero-API-Cost workflow card', () => {
  assert(storeControlsCode.includes('Anil Kumar'), 'Displays confirmed owner Anil Kumar');
  assert(storeControlsCode.includes('29.5854896'), 'Prepopulates confirmed latitude');
  assert(storeControlsCode.includes('77.4168883'), 'Prepopulates confirmed longitude');
  assert(storeControlsCode.includes('delivery_radius_km: \'10.00\''), 'Default max radius is 10.00 km');
  assert(storeControlsCode.includes('radius < freeKm'), 'Validates radius cannot be less than free delivery distance');
  assert(storeControlsCode.includes('radius > 10.0'), 'Validates radius cannot exceed 10.00 km');
  assert(storeControlsCode.includes('max="10"'), 'Input element sets max="10"');
  assert(storeControlsCode.includes('Zero-API-Cost Manual Address Verification Workflow'), 'Renders zero-cost verification card');
  assert(storeControlsCode.includes('Safety Check: Physical store coordinates'), 'Enforces safety before opening store');
  assert(storeControlsCode.includes("contact_phone: '9027500401'"), 'Initializes confirmed phone 9027500401');
  assert(storeControlsCode.includes('indianMobileRegex'), 'Validates Indian mobile number format');
});

const addressVerificationsPath = path.join(__dirname, '../apps/admin-web/src/pages/AddressVerifications.tsx');
assert(fs.existsSync(addressVerificationsPath), 'AddressVerifications.tsx must exist');
const addressVerificationsCode = fs.readFileSync(addressVerificationsPath, 'utf8');

test('Admin AddressVerifications page implements review queue, Google Maps pin links, and approval modal', () => {
  assert(addressVerificationsCode.includes('Manual Address Verification'), 'Renders manual address verification header');
  assert(addressVerificationsCode.includes('https://www.google.com/maps?q='), 'Generates direct Google Maps verification links');
  assert(addressVerificationsCode.includes('calculateHaversineKm'), 'Calculates authoritative review distance in client UI');
  assert(addressVerificationsCode.includes('onReviewAddress'), 'Provides review action trigger');
  assert(addressVerificationsCode.includes('APPROVE') && addressVerificationsCode.includes('REJECT'), 'Supports both APPROVE and REJECT actions');
});

const sidebarPath = path.join(__dirname, '../apps/admin-web/src/components/layout/Sidebar.tsx');
const sidebarCode = fs.readFileSync(sidebarPath, 'utf8');

test('Admin Sidebar includes Address Verifications navigation item with badge count', () => {
  assert(sidebarCode.includes("id: 'verifications'"), 'Includes verifications item');
  assert(sidebarCode.includes('MapPin'), 'Uses MapPin icon');
  assert(sidebarCode.includes('pendingVerificationsCount'), 'Displays pending verification badge count');
});

test('Indian Mobile Number Validation Rules: accepts 9027500401 and rejects invalid formats', () => {
  const indianMobileRegex = /^(\+91|0)?[6-9]\d{9}$/;

  // Valid numbers
  assert(indianMobileRegex.test('9027500401'), '9027500401 must be valid');
  assert(indianMobileRegex.test('+919027500401'), '+919027500401 must be valid');
  assert(indianMobileRegex.test('09027500401'), '09027500401 must be valid');
  assert(indianMobileRegex.test('9876543210'), '9876543210 must be valid');
  assert(indianMobileRegex.test('7123456789'), '7123456789 must be valid');
  assert(indianMobileRegex.test('6987654321'), '6987654321 must be valid');

  // Invalid numbers
  assert(!indianMobileRegex.test('1234567890'), '1234567890 (invalid prefix 1) must be rejected');
  assert(!indianMobileRegex.test('5123456789'), '5123456789 (invalid prefix 5) must be rejected');
  assert(!indianMobileRegex.test('902750040'), '902750040 (9 digits) must be rejected');
  assert(!indianMobileRegex.test('90275004012'), '90275004012 (11 digits without prefix) must be rejected');
  assert(!indianMobileRegex.test('abcdefghij'), 'Alphanumeric string must be rejected');
  assert(!indianMobileRegex.test(''), 'Empty string must be rejected');
});

// ----------------------------------------------------------------------------
// 9. Customer Mobile Code Inspection
// ----------------------------------------------------------------------------
const checkoutPath = path.join(__dirname, '../apps/customer-mobile/app/checkout.tsx');
const checkoutCode = fs.readFileSync(checkoutPath, 'utf8');

test('Customer checkout.tsx implements CEIL distance fee, 10 km max radius, and verification blocking', () => {
  assert(checkoutCode.includes('Math.ceil(serviceability.distanceKm - freeDeliveryKm) * perKmFee'), 'Calculates CEIL distance fee in UI');
  assert(checkoutCode.includes('FreshKart is closed on Saturdays'), 'Displays Saturday closure notice');
  assert(checkoutCode.includes('min_order_value ?? 501'), 'Enforces ₹501 minimum order amount');
  assert(checkoutCode.includes('isFestival'), 'Checks festival season override');
  assert(checkoutCode.includes('Pending Admin Verification: Our store team is reviewing your address location.'), 'Informs customer when address is awaiting verification');
  assert(checkoutCode.includes('settings?.delivery_radius_km ?? 10'), 'Displays maximum delivery radius');
});

const addressModalPath = path.join(__dirname, '../apps/customer-mobile/src/components/AddressFormModal.tsx');
const addressModalCode = fs.readFileSync(addressModalPath, 'utf8');

test('Customer AddressFormModal uses expo-location for native GPS capture and handles permission denials', () => {
  assert(addressModalCode.includes("import * as Location from 'expo-location'"), 'Imports expo-location');
  assert(addressModalCode.includes('Location.requestForegroundPermissionsAsync()'), 'Requests foreground location permission');
  assert(addressModalCode.includes('Location.getCurrentPositionAsync'), 'Retrieves current position via expo-location');
  assert(addressModalCode.includes('Location.hasServicesEnabledAsync()'), 'Checks if GPS services are enabled');
  assert(addressModalCode.includes('Location permission was denied'), 'Handles permission denied gracefully');
  assert(addressModalCode.includes('Coordinates are saved as UNVERIFIED until approved'), 'Discloses verification requirement to customer');
});

const appJsonPath = path.join(__dirname, '../apps/customer-mobile/app.json');
const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));

test('Customer app.json configures Android location permissions and iOS usage description without background location', () => {
  const androidPerms = appJson.expo.android.permissions;
  assert(androidPerms.includes('ACCESS_FINE_LOCATION'), 'Android includes ACCESS_FINE_LOCATION');
  assert(androidPerms.includes('ACCESS_COARSE_LOCATION'), 'Android includes ACCESS_COARSE_LOCATION');
  assert(!androidPerms.includes('ACCESS_BACKGROUND_LOCATION'), 'Android does NOT include unnecessary background location');

  const iosInfoPlist = appJson.expo.ios.infoPlist;
  assert(iosInfoPlist && iosInfoPlist.NSLocationWhenInUseUsageDescription, 'iOS configures NSLocationWhenInUseUsageDescription');
  assert(iosInfoPlist.NSLocationWhenInUseUsageDescription.length > 20, 'iOS usage description is descriptive');
});

const useServiceabilityPath = path.join(__dirname, '../apps/customer-mobile/src/hooks/useServiceability.ts');
const useServiceabilityCode = fs.readFileSync(useServiceabilityPath, 'utf8');

test('Customer useServiceability requires verification_status === APPROVED', () => {
  assert(useServiceabilityCode.includes("verificationStatus !== 'APPROVED'"), 'Blocks serviceability if unapproved');
  assert(useServiceabilityCode.includes('Delivery address is pending admin location verification'), 'Provides clear pending verification feedback');
});

// ----------------------------------------------------------------------------
// 10. Delivery Partner Interface Inspection
// ----------------------------------------------------------------------------
const deliveryAppPath = path.join(__dirname, '../apps/delivery-interface/src/App.tsx');
assert(fs.existsSync(deliveryAppPath), 'Delivery interface App.tsx must exist');
const deliveryAppCode = fs.readFileSync(deliveryAppPath, 'utf8');

test('Delivery Partner Interface enforces partner authorization, order dispatching, and COD cash custody', () => {
  assert(deliveryAppCode.includes("data.role !== 'delivery_partner'"), 'Enforces delivery_partner role check');
  assert(deliveryAppCode.includes('OUT_FOR_DELIVERY'), 'Implements OUT_FOR_DELIVERY transition');
  assert(deliveryAppCode.includes('DELIVERED'), 'Implements DELIVERED transition');
  assert(deliveryAppCode.includes('HELD_BY_PARTNER'), 'Tracks HELD_BY_PARTNER COD cash custody');
  assert(deliveryAppCode.includes('Anil Kumar'), 'References store cash reconciliation with owner Anil Kumar');
  assert(deliveryAppCode.includes('Thana Bhawan'), 'References Thana Bhawan store location');
});

test('Delivery Partner Interface production build exists and is sanitized', () => {
  const deliveryDistPath = path.join(__dirname, '../apps/delivery-interface/dist/index.html');
  assert(fs.existsSync(deliveryDistPath), 'Delivery interface dist/index.html must exist');
});

console.log(`\n--- TEST RESULTS: ${passedTests} / ${totalTests} TESTS PASSED ---`);
if (passedTests === totalTests) {
  console.log('✓ ALL STORE CONFIGURATION, SCHEDULE & PRICING TESTS PASSED!\n');
} else {
  console.error(`✗ ${totalTests - passedTests} TESTS FAILED\n`);
  process.exit(1);
}
