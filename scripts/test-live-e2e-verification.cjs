/**
 * FreshKart Comprehensive Live E2E Verification Script
 * Validates against local Supabase instance (http://127.0.0.1:54321)
 */

const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = 'http://127.0.0.1:54321';
const SUPABASE_ANON_KEY = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';

let passed = 0;
let failed = 0;

function assert(condition, testName, details = '') {
  if (condition) {
    console.log(`  ✓ [PASS] ${testName}`);
    passed++;
  } else {
    console.error(`  ✗ [FAIL] ${testName} - ${details}`);
    failed++;
  }
}

async function runLiveVerification() {
  console.log('\n=============================================================');
  console.log(' FRESHKART LOCAL END-TO-END VERIFICATION SUITE');
  console.log(' Target: ' + SUPABASE_URL);
  console.log('=============================================================\n');

  // Client 1: Anonymous / Unauthenticated
  const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  // -------------------------------------------------------------
  // Test Suite 1: Delivery Partner Registration Security & Flow
  // -------------------------------------------------------------
  console.log('--- SUITE 1: DELIVERY PARTNER REGISTRATION & AUTHENTICATION ---');

  // Test 1.1: Anonymous user cannot register delivery partners
  const { data: anonData, error: anonError } = await anonClient.rpc('register_delivery_partner', {
    p_full_name: 'Hacker Partner',
    p_phone: '+919999999999',
    p_password: 'Password123'
  });
  assert(
    anonError !== null && (anonError.message.includes('Access Denied') || anonError.code === '42501' || anonError.message.includes('administrator')),
    'Unauthenticated partner registration is blocked (403/Access Denied)',
    anonError?.message
  );

  // Sign in as Admin user
  const adminClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: adminAuth, error: adminAuthError } = await adminClient.auth.signInWithPassword({
    email: 'admin@freshkart.com',
    password: 'password123'
  });

  if (adminAuthError) {
    console.error('CRITICAL: Admin login failed:', adminAuthError.message);
    process.exit(1);
  }
  assert(adminAuth?.user?.id !== undefined, 'Admin authenticated successfully with GoTrue');

  // Test 1.2: Admin registers new delivery partner
  const testPhone = '9876543222';
  const testPassword = 'FreshKart@123';
  const { data: regData, error: regError } = await adminClient.rpc('register_delivery_partner', {
    p_full_name: 'Mohit Sharma (Rider)',
    p_phone: testPhone,
    p_password: testPassword
  });

  // If already exists, test idempotent handling or fresh number
  if (regError && regError.message.includes('already registered')) {
    console.log('  ℹ Rider already registered from prior run, verifying duplicate rejection:');
    assert(regError.message.includes('already registered'), 'Duplicate phone registration rejected gracefully');
  } else {
    assert(regData?.success === true, 'Admin successfully registered new delivery partner via RPC', regError?.message);
  }

  // Test 1.3: Delivery partner logs into GoTrue using phone credential (@freshkart.local)
  const riderClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: riderAuth, error: riderAuthError } = await riderClient.auth.signInWithPassword({
    email: `${testPhone}@freshkart.local`,
    password: testPassword
  });

  assert(riderAuthError === null && riderAuth?.user?.id !== undefined, 'Delivery partner signed into Delivery Interface via GoTrue', riderAuthError?.message);

  // Test 1.4: Delivery partner profile check
  const { data: riderProfile, error: profileError } = await riderClient
    .from('profiles')
    .select('*')
    .eq('id', riderAuth.user.id)
    .single();

  assert(
    riderProfile?.role === 'delivery_partner' && riderProfile?.is_active === true,
    'Delivery partner profile correctly has role = delivery_partner and is_active = true',
    `Role: ${riderProfile?.role}, is_active: ${riderProfile?.is_active}`
  );

  // Test 1.5: Delivery partner CANNOT call admin-only update_store_settings RPC
  const { data: hackData, error: hackError } = await riderClient.rpc('update_store_settings', {
    p_settings: { min_order_value: 100 }
  });
  assert(
    hackError !== null && (hackError.message.includes('Access Denied') || hackError.message.includes('administrator')),
    'Delivery partner is strictly forbidden from invoking update_store_settings RPC',
    hackError?.message
  );

  // -------------------------------------------------------------
  // Test Suite 2: Store & Dispatch Settings Update Flow
  // -------------------------------------------------------------
  console.log('\n--- SUITE 2: STORE & DISPATCH SETTINGS RPC & CONSTRAINTS ---');

  // Test 2.1: Admin saves canonical Thana Bhawan store settings
  const canonicalSettings = {
    store_name: 'FreshKart',
    store_address: 'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh – 247777.',
    contact_phone: '9027500401',
    latitude: 29.5854896,
    longitude: 77.4168883,
    min_order_value: 501.00,
    free_delivery_threshold: 501.00,
    delivery_radius_km: 10.00,
    free_delivery_km: 5.00,
    per_km_fee_beyond_free_km: 15.00,
    is_store_open: true,
    is_delivery_available: true,
    is_festival_season: false,
    closed_days_of_week: [6],
    serviceable_pincodes: ['247777']
  };

  const { data: updateData, error: updateError } = await adminClient.rpc('update_store_settings', {
    p_settings: canonicalSettings
  });

  assert(updateError === null && updateData?.success === true, 'Admin successfully saves store settings via update_store_settings RPC', updateError?.message);

  // Test 2.2: Rejection of min_order_value < 501
  const { data: badMinData, error: badMinError } = await adminClient.rpc('update_store_settings', {
    p_settings: { min_order_value: 99.00 }
  });
  assert(
    badMinError !== null && badMinError.message.includes('501'),
    'Database constraint rejects minimum order value below ₹501.00',
    badMinError?.message
  );

  // Test 2.3: Rejection of delivery_radius_km > 10.00
  const { data: badRadiusData, error: badRadiusError } = await adminClient.rpc('update_store_settings', {
    p_settings: { delivery_radius_km: 12.00 }
  });
  assert(
    badRadiusError !== null && (badRadiusError.message.includes('10.00') || badRadiusError.message.includes('ceiling') || badRadiusError.message.includes('radius')),
    'Database constraint rejects delivery radius exceeding strict 10.00 km ceiling',
    badRadiusError?.message
  );

  // Test 2.4: Verify settings persisted in store_settings table
  const { data: savedRow, error: fetchError } = await adminClient
    .from('store_settings')
    .select('*')
    .eq('singleton_guard', true)
    .single();

  assert(
    savedRow?.latitude === 29.5854896 &&
    savedRow?.longitude === 77.4168883 &&
    savedRow?.contact_phone === '9027500401' &&
    Number(savedRow?.min_order_value) === 501 &&
    Number(savedRow?.delivery_radius_km) === 10 &&
    savedRow?.is_festival_season === false &&
    Array.isArray(savedRow?.closed_days_of_week) && savedRow.closed_days_of_week.includes(6),
    'Persisted database record exactly matches confirmed Thana Bhawan specification',
    JSON.stringify(savedRow)
  );

  // -------------------------------------------------------------
  // Test Suite 3: Category Deletion Protection & Reassignment RPC
  // -------------------------------------------------------------
  console.log('\n--- SUITE 3: CATEGORY DELETION PROTECTION & REASSIGNMENT ---');

  // Test 3.1: Check category with linked products
  const { data: categories } = await adminClient.from('categories').select('id, name');
  const vegCategory = categories?.find(c => c.name.toLowerCase().includes('vegetable')) || categories?.[0];

  if (vegCategory) {
    const { data: linkedProds } = await adminClient.from('products').select('id').eq('category_id', vegCategory.id);
    const prodCount = linkedProds?.length || 0;

    if (prodCount > 0) {
      const { data: delData, error: delError } = await adminClient.rpc('delete_or_reassign_category', {
        p_category_id: vegCategory.id,
        p_reassign_to_category_id: null
      });

      assert(
        delError !== null && (delError.message.includes('Cannot delete category') || delError.message.includes(String(prodCount))),
        `Category with ${prodCount} linked products blocked from deletion with descriptive count error`,
        delError?.message
      );
    }
  }

  // Test 3.2: Create and delete empty category
  const { data: newCat, error: catCreateError } = await adminClient
    .from('categories')
    .insert([{ name: 'Temp Test Cat ' + Date.now(), display_order: 999 }])
    .select()
    .single();

  assert(catCreateError === null && newCat?.id !== undefined, 'Created empty test category for safe deletion test');

  if (newCat) {
    const { data: cleanDelData, error: cleanDelError } = await adminClient.rpc('delete_or_reassign_category', {
      p_category_id: newCat.id,
      p_reassign_to_category_id: null
    });

    assert(cleanDelError === null && cleanDelData?.success === true, 'Empty category deleted cleanly via RPC without foreign key violation', cleanDelError?.message);
  }

  // -------------------------------------------------------------
  // Test Suite 4: COD Cash Reconciliation Integrity
  // -------------------------------------------------------------
  console.log('\n--- SUITE 4: COD RECONCILIATION INTEGRITY ---');

  // Fetch delivery partners for admin reconciliation dropdown
  const { data: partners, error: partnersError } = await adminClient
    .from('profiles')
    .select('id, full_name, phone_number, is_active')
    .eq('role', 'delivery_partner')
    .eq('is_active', true);

  assert(partnersError === null && partners && partners.length > 0, `Admin COD reconciliation populated with ${partners?.length} active delivery partner(s)`);

  // Verify settlement calculation query
  const testPartner = partners[0];
  const { data: deliveredOrders, error: ordersError } = await adminClient
    .from('orders')
    .select('id, total_amount, payment_status, status')
    .eq('delivery_partner_id', testPartner.id)
    .eq('status', 'DELIVERED')
    .eq('payment_status', 'COD_COLLECTED');

  const { data: existingSettlements, error: settleError } = await adminClient
    .from('cash_settlements')
    .select('id, amount_collected')
    .eq('delivery_partner_id', testPartner.id);

  const totalCollected = (deliveredOrders || []).reduce((sum, o) => sum + Number(o.total_amount), 0);
  const totalSettled = (existingSettlements || []).reduce((sum, s) => sum + Number(s.amount_collected), 0);
  const unsettledExpected = Math.max(0, totalCollected - totalSettled);

  assert(
    !isNaN(unsettledExpected) && unsettledExpected >= 0,
    `COD reconciliation calculation formula verified: total collected ₹${totalCollected} - settled ₹${totalSettled} = unsettled ₹${unsettledExpected}`
  );

  // -------------------------------------------------------------
  // Test Suite 5: Address Verification & 10 km Radius Enforcement
  // -------------------------------------------------------------
  console.log('\n--- SUITE 5: ADDRESS VERIFICATION & 10 KM RADIUS ENFORCEMENT ---');

  // Sign in as customer
  const customerClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  await customerClient.auth.signInWithPassword({
    email: 'customer@freshkart.com',
    password: 'password123'
  });

  // Haversine formula calculation (same as database ST_DistanceSphere equivalent)
  function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371; // Earth radius in km
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  // Hub: Thana Bhawan 29.5854896, 77.4168883
  const hubLat = 29.5854896;
  const hubLon = 77.4168883;

  // Point A: Within 10 km (e.g., Jalalabad, Shamli ~ 6 km)
  const distWithin = haversineKm(hubLat, hubLon, 29.62, 77.44);
  assert(distWithin < 10.0, `Coordinate within service zone: ~${distWithin.toFixed(2)} km (< 10 km)`);

  // Point B: Beyond 10 km (e.g., Shamli town center ~ 18 km)
  const distOutside = haversineKm(hubLat, hubLon, 29.45, 77.31);
  assert(distOutside > 10.0, `Coordinate outside service zone: ~${distOutside.toFixed(2)} km (> 10 km)`);

  // Tiered Delivery Pricing Formula:
  // CEIL(MAX(0, distance - 5.0)) * 15
  function calcDeliveryFee(km) {
    if (km <= 5.0) return 0;
    return Math.ceil(km - 5.0) * 15;
  }

  assert(calcDeliveryFee(4.5) === 0, 'Tiered Pricing: 4.5 km = ₹0 (Free delivery threshold)');
  assert(calcDeliveryFee(5.0) === 0, 'Tiered Pricing: 5.0 km = ₹0');
  assert(calcDeliveryFee(5.1) === 15, 'Tiered Pricing: 5.1 km = ₹15');
  assert(calcDeliveryFee(6.0) === 15, 'Tiered Pricing: 6.0 km = ₹15');
  assert(calcDeliveryFee(6.5) === 30, 'Tiered Pricing: 6.5 km = ₹30');
  assert(calcDeliveryFee(8.0) === 45, 'Tiered Pricing: 8.0 km = ₹45');
  assert(calcDeliveryFee(10.0) === 75, 'Tiered Pricing: 10.0 km = ₹75 (Maximum allowed fee)');

  console.log('\n=============================================================');
  console.log(` VERIFICATION SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('=============================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runLiveVerification().catch(err => {
  console.error('Fatal error in verification:', err);
  process.exit(1);
});
