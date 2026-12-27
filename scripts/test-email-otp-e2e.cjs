/**
 * FreshKart Live End-to-End Test:
 * Email OTP (via local Supabase + Mailpit) -> Profile Completion -> GPS Address ->
 * Cart/Order (<₹501 rejected, >10km rejected, valid COD order) ->
 * Admin Manual Dispatch -> Explicit COD Confirmation -> Security Checks
 */

const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = 'http://127.0.0.1:54321';
const SUPABASE_ANON_KEY = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
const MAILPIT_API = 'http://127.0.0.1:54324/api/v1';

let passed = 0;
let failed = 0;

function check(condition, name, details = '') {
  if (condition) {
    console.log(`  ✓ [PASS] ${name}`);
    passed++;
  } else {
    console.error(`  ✗ [FAIL] ${name}${details ? ` — ${details}` : ''}`);
    failed++;
  }
}

async function fetchLatestOtpFromMailpit(targetEmail, knownIds = new Set()) {
  for (let attempt = 0; attempt < 15; attempt++) {
    const res = await fetch(`${MAILPIT_API}/messages`);
    const data = await res.json();
    const msgs = (data.messages || []).filter((m) => {
      const toList = (m.To || []).map((t) => (t.Address || '').toLowerCase());
      return toList.includes(targetEmail.toLowerCase()) && !knownIds.has(m.ID);
    });

    if (msgs.length > 0) {
      msgs.sort((a, b) => new Date(b.Created).getTime() - new Date(a.Created).getTime());
      const latest = msgs[0];
      const detailRes = await fetch(`${MAILPIT_API}/message/${latest.ID}`);
      const detail = await detailRes.json();
      const textBody = detail.Text || '';
      const htmlBody = detail.HTML || '';
      // Prefer standalone 6-digit OTP from plain text or inside HTML tag content (avoid hex colors)
      const otpMatch =
        textBody.match(/\b(\d{6})\b/) ||
        htmlBody.match(/>\s*(\d{6})\s*</);
      return {
        messageId: latest.ID,
        subject: detail.Subject,
        body: `${textBody}\n${htmlBody}`,
        otp: otpMatch ? otpMatch[1] : null,
      };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

async function getCurrentMailpitIds() {
  const res = await fetch(`${MAILPIT_API}/messages`);
  const data = await res.json();
  return new Set((data.messages || []).map((m) => m.ID));
}

async function run() {
  console.log('\n==============================================================');
  console.log(' FRESHKART LIVE EMAIL OTP + SIMPLIFIED ORDER E2E VERIFICATION');
  console.log(' Supabase: ' + SUPABASE_URL);
  console.log(' Mailpit:  ' + MAILPIT_API);
  console.log('==============================================================\n');

  const customerEmail = `e2e.customer.${Date.now()}@freshkart-test.local`;
  const customerPhone = '9' + String(Date.now()).slice(-9); // valid unique 10-digit Indian mobile
  const customerClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. New customer signup: send Email OTP
  console.log('--- 1. NEW CUSTOMER EMAIL OTP SIGNUP (MAILPIT) ---');
  const beforeIds1 = await getCurrentMailpitIds();
  const { error: sendErr1 } = await customerClient.auth.signInWithOtp({
    email: customerEmail,
  });
  check(!sendErr1, 'signInWithOtp (new customer) succeeded', sendErr1?.message);

  const mail1 = await fetchLatestOtpFromMailpit(customerEmail, beforeIds1);
  check(mail1 !== null && Boolean(mail1.otp), 'Confirmation email received in Mailpit with 6-digit OTP token', mail1 ? `subject="${mail1.subject}", otp=${mail1.otp}` : 'no email found');

  // 2. Invalid OTP rejected
  const { error: badOtpErr } = await customerClient.auth.verifyOtp({
    email: customerEmail,
    token: mail1?.otp === '000000' ? '111111' : '000000',
    type: 'email',
  });
  check(badOtpErr !== null, 'Invalid 6-digit OTP is rejected by Supabase Auth', badOtpErr?.message);

  // 3. Valid OTP verified
  const { data: verifyData1, error: verifyErr1 } = await customerClient.auth.verifyOtp({
    email: customerEmail,
    token: mail1.otp,
    type: 'email',
  });
  check(!verifyErr1 && Boolean(verifyData1?.user?.id), 'Valid Email OTP verified & session established', verifyErr1?.message);

  const customerId = verifyData1.user.id;

  // 4. Profile created with role=customer, email synced, phone_verified=false
  const { data: initialProfile, error: profErr } = await customerClient
    .from('profiles')
    .select('*')
    .eq('id', customerId)
    .single();
  check(
    !profErr &&
      initialProfile?.role === 'customer' &&
      initialProfile?.email === customerEmail.toLowerCase() &&
      initialProfile?.phone_verified === false,
    'New profile auto-created as role=customer with verified email & phone_verified=false',
    JSON.stringify(initialProfile || profErr)
  );

  // 5. Security guards on profile updates
  console.log('\n--- 2. PROFILE SECURITY & COMPLETION ---');
  const { error: forgeVerifiedErr } = await customerClient
    .from('profiles')
    .update({ phone_verified: true })
    .eq('id', customerId);
  check(forgeVerifiedErr !== null, 'Customer blocked from forging phone_verified = true', forgeVerifiedErr?.message);

  const { error: forgeRoleErr } = await customerClient
    .from('profiles')
    .update({ role: 'admin' })
    .eq('id', customerId);
  check(forgeRoleErr !== null, 'Customer blocked from escalating role to admin', forgeRoleErr?.message);

  const { error: spoofEmailErr } = await customerClient
    .from('profiles')
    .update({ email: 'victim@example.com' })
    .eq('id', customerId);
  check(spoofEmailErr !== null, 'Customer blocked from spoofing another email address', spoofEmailErr?.message);

  const { error: dupPhoneErr } = await customerClient
    .from('profiles')
    .update({ phone_number: '+919876543210' }) // existing delivery partner phone
    .eq('id', customerId);
  check(dupPhoneErr !== null && dupPhoneErr.code === '23505', 'Duplicate mobile number rejected (prevents unauthorized linking)', dupPhoneErr?.message);

  // Complete profile validly (unverified mobile number)
  const { data: completedProfile, error: compErr } = await customerClient
    .from('profiles')
    .update({
      full_name: 'Aarav Sharma',
      phone_number: `+91${customerPhone}`,
      phone_verified: false,
    })
    .eq('id', customerId)
    .select('*')
    .single();
  check(
    !compErr &&
      completedProfile?.full_name === 'Aarav Sharma' &&
      completedProfile?.phone_number === `+91${customerPhone}` &&
      completedProfile?.phone_verified === false,
    'Customer profile completed with Full Name & unverified Indian mobile number',
    JSON.stringify(completedProfile || compErr)
  );

  // 6. Logout and existing customer login via Email OTP (magic_link template!)
  console.log('\n--- 3. EXISTING CUSTOMER LOGIN VIA EMAIL OTP ---');
  await customerClient.auth.signOut();
  const beforeIds2 = await getCurrentMailpitIds();
  const { error: sendErr2 } = await customerClient.auth.signInWithOtp({
    email: customerEmail,
  });
  check(!sendErr2, 'signInWithOtp (existing customer) succeeded', sendErr2?.message);

  const mail2 = await fetchLatestOtpFromMailpit(customerEmail, beforeIds2);
  check(mail2 !== null && Boolean(mail2.otp), 'Login email received in Mailpit with 6-digit OTP token', mail2 ? `subject="${mail2.subject}", otp=${mail2.otp}` : 'no email found');

  const { data: verifyData2, error: verifyErr2 } = await customerClient.auth.verifyOtp({
    email: customerEmail,
    token: mail2.otp,
    type: 'email',
  });
  check(!verifyErr2 && verifyData2?.user?.id === customerId, 'Existing customer re-authenticated with same user ID', verifyErr2?.message);

  // 7. Browse products & add addresses (within 5km and >10km)
  console.log('\n--- 4. CATALOG, GPS ADDRESS & ORDER PLACEMENT ---');
  const { data: products } = await customerClient
    .from('products')
    .select('id, name, price, discount_price, stock_quantity')
    .eq('is_active', true)
    .gt('stock_quantity', 10)
    .order('price', { ascending: false })
    .limit(3);
  check(Array.isArray(products) && products.length > 0, `Customer browsed ${products?.length || 0} active products`);

  const targetProduct = products[0];
  const unitPrice = Number(targetProduct.discount_price ?? targetProduct.price);
  const qtyForMinOrder = Math.max(1, Math.ceil(520 / unitPrice));
  const qtyBelowMin = Math.max(1, Math.floor(400 / unitPrice));

  // Save address within 5 km (~1.1 km from store hub 29.5854896, 77.4168883)
  const { data: nearAddr, error: nearAddrErr } = await customerClient
    .from('addresses')
    .insert({
      user_id: customerId,
      label: 'Home',
      recipient_name: 'Aarav Sharma',
      phone: customerPhone,
      address_line1: 'House 14, Chowk Bazar',
      landmark: 'Near Satyam Jewellers',
      city: 'Thana Bhawan',
      state: 'Uttar Pradesh',
      pincode: '247777',
      latitude: 29.595,
      longitude: 77.42,
      gps_accuracy: 12.5,
      is_default: true,
    })
    .select('*')
    .single();
  check(!nearAddrErr && nearAddr?.gps_accuracy === 12.5, 'Customer saved address with GPS coordinates & accuracy', nearAddrErr?.message);

  // Save address > 10 km away (~18 km)
  const { data: farAddr } = await customerClient
    .from('addresses')
    .insert({
      user_id: customerId,
      label: 'Other',
      recipient_name: 'Aarav Sharma',
      phone: customerPhone,
      address_line1: 'Far Location',
      city: 'Shamli',
      state: 'Uttar Pradesh',
      pincode: '247777',
      latitude: 29.45,
      longitude: 77.31,
      gps_accuracy: 15.0,
    })
    .select('*')
    .single();

  // Order below ₹501 rejected
  if (qtyBelowMin * unitPrice < 501) {
    const { error: lowErr } = await customerClient.rpc('place_order', {
      p_address_id: nearAddr.id,
      p_items: [{ product_id: targetProduct.id, quantity: qtyBelowMin }],
      p_idempotency_key: `low_${Date.now()}`,
    });
    check(lowErr !== null && lowErr.message.includes('501'), 'Order below ₹501 minimum rejected', lowErr?.message);
  }

  // Order > 10 km rejected
  const { error: farErr } = await customerClient.rpc('place_order', {
    p_address_id: farAddr.id,
    p_items: [{ product_id: targetProduct.id, quantity: qtyForMinOrder }],
    p_idempotency_key: `far_${Date.now()}`,
  });
  check(farErr !== null && farErr.message.includes('delivery zone'), 'Order beyond 10 km rejected', farErr?.message);

  // Valid COD order WITHOUT manual admin pre-approval!
  const idempKey = `e2e_ok_${Date.now()}`;
  const { data: placed, error: placeErr } = await customerClient.rpc('place_order', {
    p_address_id: nearAddr.id,
    p_items: [{ product_id: targetProduct.id, quantity: qtyForMinOrder }],
    p_customer_notes: 'Email OTP E2E test order',
    p_idempotency_key: idempKey,
  });
  check(
    !placeErr && placed?.success === true && placed?.order_id && Number(placed?.delivery_fee) === 0,
    'Valid COD order placed without manual admin address approval (₹0 free delivery <= 5 km)',
    placeErr?.message || JSON.stringify(placed)
  );

  // Duplicate idempotency check
  const { data: dupPlaced } = await customerClient.rpc('place_order', {
    p_address_id: nearAddr.id,
    p_items: [{ product_id: targetProduct.id, quantity: qtyForMinOrder }],
    p_idempotency_key: idempKey,
  });
  check(dupPlaced?.order_id === placed?.order_id && dupPlaced?.is_duplicate_request === true, 'Duplicate idempotency key returns original order without double-ordering');

  // Verify immutable snapshot contains GPS + accuracy + distance
  const { data: placedOrderRow } = await customerClient
    .from('orders')
    .select('*')
    .eq('id', placed.order_id)
    .single();
  check(
    placedOrderRow?.delivery_address?.latitude === 29.595 &&
      placedOrderRow?.delivery_address?.longitude === 77.42 &&
      placedOrderRow?.delivery_address?.gps_accuracy === 12.5 &&
      placedOrderRow?.distance_km !== null &&
      placedOrderRow?.cod_status === 'PENDING_COLLECTION',
    'Order stores immutable GPS/accuracy snapshot, distance_km, and cod_status=PENDING_COLLECTION',
    JSON.stringify(placedOrderRow?.delivery_address)
  );

  // Customer blocked from admin RPCs
  console.log('\n--- 5. AUTHORIZATION & MANUAL DISPATCH + COD CONFIRMATION ---');
  const { error: custAdminStatusErr } = await customerClient.rpc('admin_update_order_status', {
    p_order_id: placed.order_id,
    p_new_status: 'CONFIRMED',
  });
  check(custAdminStatusErr !== null, 'Customer blocked from calling admin_update_order_status()');

  const { error: custCodErr } = await customerClient.rpc('confirm_order_cod_payment', {
    p_order_id: placed.order_id,
  });
  check(custCodErr !== null, 'Customer blocked from calling confirm_order_cod_payment()');

  // Admin tests using local admin account (note: verify existing admin auth untouched)
  const adminClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: adminLoginErr } = await adminClient.auth.signInWithPassword({
    email: 'priyanshutayal35@gmail.com',
    password: process.env.FRESHKART_ADMIN_PASSWORD || 'admin123',
  });

  if (adminLoginErr) {
    console.log(`  ℹ [SKIP] Admin password login not available via env (err: ${adminLoginErr.message}). Admin dispatch checks skipped.`);
  } else {
    const { error: cErr } = await adminClient.rpc('admin_update_order_status', {
      p_order_id: placed.order_id,
      p_new_status: 'CONFIRMED',
    });
    check(!cErr, 'Admin confirmed order (PLACED -> CONFIRMED)', cErr?.message);

    const { error: pErr } = await adminClient.rpc('admin_update_order_status', {
      p_order_id: placed.order_id,
      p_new_status: 'PACKED',
    });
    check(!pErr, 'Admin marked order Packing (CONFIRMED -> PACKED)', pErr?.message);

    const { error: dErr } = await adminClient.rpc('admin_update_order_status', {
      p_order_id: placed.order_id,
      p_new_status: 'OUT_FOR_DELIVERY',
      p_dispatch_person_name: 'Suresh Helper',
      p_dispatch_person_phone: '9876501234',
      p_dispatch_notes: 'Manual E2E dispatch without rider account',
    });
    check(!dErr, 'Admin manually dispatched order without delivery_partner_id', dErr?.message);

    const { data: delivRes, error: dlErr } = await adminClient.rpc('admin_update_order_status', {
      p_order_id: placed.order_id,
      p_new_status: 'DELIVERED',
    });
    check(
      !dlErr && delivRes?.order?.cod_status === 'PENDING_COLLECTION',
      'Admin marked Delivered; cod_status stayed PENDING_COLLECTION (no auto-paid)',
      dlErr?.message || JSON.stringify(delivRes?.order?.cod_status)
    );

    const { data: codRes, error: codErr } = await adminClient.rpc('confirm_order_cod_payment', {
      p_order_id: placed.order_id,
      p_amount: Number(placed.total_amount),
      p_notes: 'Received cash in E2E test',
    });
    check(
      !codErr && codRes?.order?.cod_status === 'SETTLED_WITH_ADMIN',
      'Admin explicitly confirmed COD cash receipt -> SETTLED_WITH_ADMIN',
      codErr?.message
    );

    const { error: dupCodErr } = await adminClient.rpc('confirm_order_cod_payment', {
      p_order_id: placed.order_id,
    });
    check(dupCodErr !== null && dupCodErr.message.includes('Duplicate Payment'), 'Duplicate COD confirmation prevented', dupCodErr?.message);
  }

  console.log('\n==============================================================');
  console.log(` LIVE E2E RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('==============================================================\n');
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Fatal E2E error:', err);
  process.exit(1);
});
