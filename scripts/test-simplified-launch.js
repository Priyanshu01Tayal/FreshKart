/**
 * FreshKart Simplified Launch Automated Verification Suite (Static + Logic Tests)
 *
 * Clearly distinguishes static/logic tests from live PostgreSQL/Supabase runtime tests.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('--- RUNNING FRESHKART SIMPLIFIED LAUNCH TESTS ---\n');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.message}`);
    failed++;
  }
}

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

const mig14 = read('supabase/migrations/20261222000001_simplified_launch_manual_dispatch.sql');
const sidebar = read('apps/admin-web/src/components/layout/Sidebar.tsx');
const liveOrders = read('apps/admin-web/src/pages/LiveOrders.tsx');
const simpleCod = read('apps/admin-web/src/pages/SimpleCodManagement.tsx');
const customersPage = read('apps/admin-web/src/pages/Customers.tsx');
const storeControls = read('apps/admin-web/src/pages/StoreControls.tsx');
const adminApp = read('apps/admin-web/src/App.tsx');
const checkout = read('apps/customer-mobile/app/checkout.tsx');
const addrModal = read('apps/customer-mobile/src/components/AddressFormModal.tsx');
const addrHook = read('apps/customer-mobile/src/hooks/useAddresses.ts');
const servHook = read('apps/customer-mobile/src/hooks/useServiceability.ts');
const orderDetail = read('apps/customer-mobile/app/order/[id].tsx');
const ordersTab = read('apps/customer-mobile/app/(tabs)/orders.tsx');
const ordersHook = read('apps/customer-mobile/src/hooks/useOrders.ts');
const sharedIndex = read('packages/shared/src/index.ts');

// Business rule formula helpers
function calcHaversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(Math.min(1, a)), Math.sqrt(Math.max(0, 1 - Math.min(1, a))));
  return Math.round(R * c * 100) / 100;
}

function calcDeliveryFee(distanceKm, freeKm = 5, perKm = 15, maxRadius = 10) {
  if (distanceKm > maxRadius) return { serviceable: false, fee: null };
  if (distanceKm <= freeKm) return { serviceable: true, fee: 0 };
  return { serviceable: true, fee: Math.ceil(distanceKm - freeKm) * perKm };
}

// 1. Delivery charge table from user spec
test('Delivery fee: 2 km = ₹0', () => assert.deepStrictEqual(calcDeliveryFee(2), { serviceable: true, fee: 0 }));
test('Delivery fee: 5 km = ₹0', () => assert.deepStrictEqual(calcDeliveryFee(5), { serviceable: true, fee: 0 }));
test('Delivery fee: 5.1 km = ₹15', () => assert.deepStrictEqual(calcDeliveryFee(5.1), { serviceable: true, fee: 15 }));
test('Delivery fee: 6 km = ₹15', () => assert.deepStrictEqual(calcDeliveryFee(6), { serviceable: true, fee: 15 }));
test('Delivery fee: 7.3 km = ₹45', () => assert.deepStrictEqual(calcDeliveryFee(7.3), { serviceable: true, fee: 45 }));
test('Delivery fee: 9.9 km = ₹75', () => assert.deepStrictEqual(calcDeliveryFee(9.9), { serviceable: true, fee: 75 }));
test('Delivery fee: 10 km = ₹75', () => assert.deepStrictEqual(calcDeliveryFee(10), { serviceable: true, fee: 75 }));
test('Delivery fee: 10.01 km rejected (> 10 km)', () => assert.strictEqual(calcDeliveryFee(10.01).serviceable, false));
test('Haversine from Thana Bhawan hub to itself is 0 km', () => {
  assert.strictEqual(calcHaversineKm(29.5854896, 77.4168883, 29.5854896, 77.4168883), 0);
});

// 2. Migration 14 verification
test('Migration 14 adds gps_accuracy to addresses & updates defaults to Thana Bhawan/247777', () => {
  assert.ok(mig14.includes('ADD COLUMN IF NOT EXISTS gps_accuracy'));
  assert.ok(mig14.includes("SET DEFAULT 'Thana Bhawan'"));
  assert.ok(mig14.includes("SET DEFAULT '247777'"));
});

test('Migration 14 adds optional manual dispatch columns & distance_km to orders', () => {
  assert.ok(mig14.includes('dispatch_person_name'));
  assert.ok(mig14.includes('dispatch_person_phone'));
  assert.ok(mig14.includes('dispatch_notes'));
  assert.ok(mig14.includes('distance_km'));
});

test('Migration 14 allows admin manual dispatch without delivery_partner_id', () => {
  assert.ok(mig14.includes("IF NOT (v_is_admin OR (NEW.delivery_partner_id IS NOT NULL AND auth.uid() = NEW.delivery_partner_id))"));
  assert.ok(!mig14.includes("Cannot dispatch without an assigned delivery partner"));
});

test('Migration 14 does not auto-mark COD received when admin marks order Delivered', () => {
  assert.ok(mig14.includes('IF NOT v_is_admin AND OLD.delivery_partner_id IS NOT NULL THEN'));
  assert.ok(mig14.includes('CREATE OR REPLACE FUNCTION public.confirm_order_cod_payment('));
  assert.ok(mig14.includes('Duplicate Payment Prevented'));
});

test('Migration 14 place_order removes mandatory admin approval blocker but enforces GPS, PIN, radius, min order', () => {
  assert.ok(!mig14.includes("pending admin location verification"));
  assert.ok(mig14.includes('IF v_address.latitude IS NULL OR v_address.longitude IS NULL THEN'));
  assert.ok(mig14.includes('IF v_distance_km > v_store.delivery_radius_km THEN'));
  assert.ok(mig14.includes('IF v_subtotal < v_store.min_order_value THEN'));
  assert.ok(mig14.includes('pg_advisory_xact_lock'));
  assert.ok(mig14.includes("'gps_accuracy', v_address.gps_accuracy"));
  assert.ok(mig14.includes("'latitude', v_address.latitude"));
  assert.ok(mig14.includes("'longitude', v_address.longitude"));
  assert.ok(mig14.includes('GROUP BY (x->>\'product_id\')::UUID'));
});

test('Migration 14 update_store_settings supports configurable closed_days_of_week', () => {
  assert.ok(mig14.includes("IF p_settings ? 'closed_days_of_week'"));
  assert.ok(mig14.includes('closed_days_of_week = v_closed_days'));
});

// 3. Customer App checks
test('Customer App captures GPS accuracy and exposes "Use Current Location"', () => {
  assert.ok(addrModal.includes('position.coords.accuracy'));
  assert.ok(addrModal.includes('Use Current Location'));
  assert.ok(addrHook.includes('gps_accuracy'));
  assert.ok(checkout.includes('Use Current Location'));
  assert.ok(checkout.includes('Location.requestForegroundPermissionsAsync()'));
});

test('Customer useServiceability removes mandatory admin approval blocker and requires GPS + PIN + radius', () => {
  assert.ok(!servHook.includes("verificationStatus !== 'APPROVED'"));
  assert.ok(servHook.includes('GPS location is required before placing an order'));
  assert.ok(servHook.includes('allowedPincodes.includes(cleanPincode)'));
  assert.ok(servHook.includes('distanceKm > Number(settings.delivery_radius_km)'));
});

test('Customer order screens support manual dispatch contact, COD pending/received, and Realtime refresh', () => {
  assert.ok(orderDetail.includes('order.dispatch_person_name'));
  assert.ok(orderDetail.includes('order.dispatch_person_phone'));
  assert.ok(orderDetail.includes('Payment Pending'));
  assert.ok(orderDetail.includes('Cash Received'));
  assert.ok(ordersTab.includes('Payment Pending'));
  assert.ok(ordersTab.includes('Cash Received'));
  assert.ok(ordersHook.includes('postgres_changes'));
  assert.ok(sharedIndex.includes("PLACED: 'Pending'"));
  assert.ok(sharedIndex.includes("PACKED: 'Packing'"));
});

// 4. Admin Dashboard checks
test('Admin Sidebar keeps launch modules and hides delivery/reconciliation/verifications', () => {
  for (const label of ['Dashboard Overview', 'Orders', 'Products', 'Categories', 'Customers', 'COD Management', 'Store & Dispatch Settings']) {
    assert.ok(sidebar.includes(label), `Missing sidebar item: ${label}`);
  }
  const navSection = sidebar.slice(sidebar.indexOf('const navItems'), sidebar.indexOf('return ('));
  assert.ok(!navSection.includes("label: 'Delivery Partners'"));
  assert.ok(!navSection.includes("label: 'COD Reconciliation'"));
  assert.ok(!navSection.includes("label: 'Address Verification'"));
});

test('Admin LiveOrders includes Google Maps link, WhatsApp share, copy buttons, search, and manual dispatch', () => {
  assert.ok(liveOrders.includes('https://www.google.com/maps/search/?api=1&query='));
  assert.ok(liveOrders.includes('https://wa.me/?text='));
  assert.ok(liveOrders.includes('Copy Address'));
  assert.ok(liveOrders.includes('Copy Coordinates'));
  assert.ok(liveOrders.includes('Call Customer'));
  assert.ok(liveOrders.includes('Share Delivery Details on WhatsApp'));
  assert.ok(liveOrders.includes('Mark as Packing'));
  assert.ok(liveOrders.includes('Mark Out for Delivery'));
  assert.ok(liveOrders.includes('Mark as Delivered'));
  assert.ok(liveOrders.includes('Confirm Cash Received'));
  assert.ok(liveOrders.includes('Search order ID, name, or phone'));
});

test('Admin SimpleCodManagement and Customers pages exist and are wired in App.tsx', () => {
  assert.ok(simpleCod.includes('COD Expected'));
  assert.ok(simpleCod.includes('Cash Received'));
  assert.ok(simpleCod.includes('Pending Cash'));
  assert.ok(simpleCod.includes('Daily Sales'));
  assert.ok(customersPage.includes('Search by name or phone'));
  assert.ok(adminApp.includes("admin_update_order_status"));
  assert.ok(adminApp.includes("confirm_order_cod_payment"));
  assert.ok(adminApp.includes("activeTab === 'customers'"));
  assert.ok(adminApp.includes("activeTab === 'cod'"));
});

test('Admin StoreControls supports configurable weekly holidays and Festival Mode', () => {
  assert.ok(storeControls.includes('Weekly Closed Days (Holiday)'));
  assert.ok(storeControls.includes('closed_days_of_week: formData.closed_days_of_week'));
  assert.ok(storeControls.includes('Festival Season Mode'));
  assert.ok(!storeControls.includes('Customers cannot place orders until their delivery address is reviewed'));
});

test('Admin App.tsx fetches order_items on Realtime INSERT and surfaces update_store_settings RPC errors', () => {
  assert.ok(adminApp.includes(".from('order_items')"));
  assert.ok(adminApp.includes("if (rpcError) {"));
});

console.log(`\n--- RESULTS: ${passed} / ${passed + failed} PASSED ---`);
if (failed > 0) process.exit(1);
