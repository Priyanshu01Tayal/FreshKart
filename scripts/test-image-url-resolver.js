/**
 * Unit & integration verification for FreshKart Image URL Resolver
 * Tests the actual compiled resolveImageUrl() implementation using TypeScript's transpileModule.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const resolverPath = path.join(__dirname, '../apps/customer-mobile/src/utils/resolveImageUrl.ts');
const tsSource = fs.readFileSync(resolverPath, 'utf8');
const transpiled = ts.transpileModule(tsSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

const mod = { exports: {} };
new Function('exports', 'require', 'module', 'process', transpiled)(
  mod.exports,
  require,
  mod,
  { env: { EXPO_PUBLIC_SUPABASE_URL: 'http://192.168.1.6:54321' } }
);
const { resolveImageUrl } = mod.exports;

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

console.log('--- RUNNING IMAGE URL RESOLVER TESTS ---\n');

const LAN_BASE = 'http://192.168.1.6:54321';
const PROD_BASE = 'https://abcdxyz.supabase.co';

// 1. Localhost / 127.0.0.1 rewriting
test('Rewrites http://127.0.0.1:54321 storage URL to EXPO_PUBLIC_SUPABASE_URL', () => {
  const input = 'http://127.0.0.1:54321/storage/v1/object/public/product-images/products/170000_apple.webp';
  assert.strictEqual(
    resolveImageUrl(input, LAN_BASE),
    'http://192.168.1.6:54321/storage/v1/object/public/product-images/products/170000_apple.webp'
  );
});

test('Rewrites http://localhost:54321 storage URL and preserves query params & hash', () => {
  const input = 'http://localhost:54321/storage/v1/object/public/product-images/products/milk.png?width=300&quality=80#v1';
  assert.strictEqual(
    resolveImageUrl(input, LAN_BASE),
    'http://192.168.1.6:54321/storage/v1/object/public/product-images/products/milk.png?width=300&quality=80#v1'
  );
});

test('Rewrites signed localhost URL and preserves token query parameter', () => {
  const input = 'http://127.0.0.1:54321/storage/v1/object/sign/product-images/products/item.jpg?token=abc123&exp=999';
  assert.strictEqual(
    resolveImageUrl(input, LAN_BASE),
    'http://192.168.1.6:54321/storage/v1/object/sign/product-images/products/item.jpg?token=abc123&exp=999'
  );
});

test('Rewrites [::1] and 0.0.0.0 localhost variants', () => {
  assert.strictEqual(
    resolveImageUrl('http://[::1]:54321/storage/v1/object/public/product-images/products/a.jpg', LAN_BASE),
    'http://192.168.1.6:54321/storage/v1/object/public/product-images/products/a.jpg'
  );
  assert.strictEqual(
    resolveImageUrl('http://0.0.0.0:54321/storage/v1/object/public/product-images/products/b.jpg', LAN_BASE),
    'http://192.168.1.6:54321/storage/v1/object/public/product-images/products/b.jpg'
  );
});

test('Handles trailing slash in EXPO_PUBLIC_SUPABASE_URL without double slash', () => {
  assert.strictEqual(
    resolveImageUrl('http://127.0.0.1:54321/storage/v1/object/public/product-images/products/x.png', 'http://192.168.1.6:54321/'),
    'http://192.168.1.6:54321/storage/v1/object/public/product-images/products/x.png'
  );
});

test('Uses process.env.EXPO_PUBLIC_SUPABASE_URL when override omitted', () => {
  assert.strictEqual(
    resolveImageUrl('http://127.0.0.1:54321/storage/v1/object/public/product-images/products/env.webp'),
    'http://192.168.1.6:54321/storage/v1/object/public/product-images/products/env.webp'
  );
});

// 2. Storage object paths (new uploads)
test('Resolves bare object path "products/123.webp" against configured Supabase URL', () => {
  assert.strictEqual(
    resolveImageUrl('products/123.webp', LAN_BASE),
    'http://192.168.1.6:54321/storage/v1/object/public/product-images/products/123.webp'
  );
});

test('Resolves bucket-prefixed path "product-images/products/123.webp"', () => {
  assert.strictEqual(
    resolveImageUrl('product-images/products/123.webp', PROD_BASE),
    'https://abcdxyz.supabase.co/storage/v1/object/public/product-images/products/123.webp'
  );
});

test('Resolves full storage path "/storage/v1/object/public/product-images/products/123.webp"', () => {
  assert.strictEqual(
    resolveImageUrl('/storage/v1/object/public/product-images/products/123.webp', PROD_BASE),
    'https://abcdxyz.supabase.co/storage/v1/object/public/product-images/products/123.webp'
  );
});

// 3. Preserve valid external & production URLs
test('Preserves external HTTPS URL (Unsplash) unchanged', () => {
  const url = 'https://images.unsplash.com/photo-1592924357228-91a4daadcfea?w=500';
  assert.strictEqual(resolveImageUrl(url, LAN_BASE), url);
});

test('Preserves production Supabase storage URL unchanged', () => {
  const url = 'https://myprodref.supabase.co/storage/v1/object/public/product-images/products/rice.webp?v=2';
  assert.strictEqual(resolveImageUrl(url, LAN_BASE), url);
});

test('Preserves non-storage localhost URLs unchanged', () => {
  const url = 'http://127.0.0.1:8080/assets/demo.png';
  assert.strictEqual(resolveImageUrl(url, LAN_BASE), url);
});

// 4. Null / empty / invalid values
test('Returns null for null, undefined, empty, and whitespace strings', () => {
  assert.strictEqual(resolveImageUrl(null, LAN_BASE), null);
  assert.strictEqual(resolveImageUrl(undefined, LAN_BASE), null);
  assert.strictEqual(resolveImageUrl('', LAN_BASE), null);
  assert.strictEqual(resolveImageUrl('   ', LAN_BASE), null);
});

test('Returns null for unsupported schemes like javascript: or data:', () => {
  assert.strictEqual(resolveImageUrl('javascript:alert(1)', LAN_BASE), null);
});

test('Returns null for bare object path when Supabase URL is placeholder/missing', () => {
  assert.strictEqual(resolveImageUrl('products/123.webp', 'https://your-project.supabase.co'), null);
});

test('Returns original localhost URL safely if EXPO_PUBLIC_SUPABASE_URL is missing', () => {
  const url = 'http://127.0.0.1:54321/storage/v1/object/public/product-images/products/x.png';
  assert.strictEqual(resolveImageUrl(url, ''), url);
});

// 5. Static check: no hardcoded laptop IP in source files
test('No hardcoded LAN IP (192.168.) in resolver or storageService source code', () => {
  assert.ok(!tsSource.includes('192.168.'), 'Found hardcoded IP in resolveImageUrl.ts');
  const storageSrc = fs.readFileSync(path.join(__dirname, '../apps/admin-web/src/services/storageService.ts'), 'utf8');
  assert.ok(!storageSrc.includes('192.168.'), 'Found hardcoded IP in storageService.ts');
});

// 6. Static check: resolver wired across customer-mobile screens & admin upload stores path
test('Resolver is imported and used in ProductCard, cart, and categories screens', () => {
  const card = fs.readFileSync(path.join(__dirname, '../apps/customer-mobile/src/components/ProductCard.tsx'), 'utf8');
  const cart = fs.readFileSync(path.join(__dirname, '../apps/customer-mobile/app/(tabs)/cart.tsx'), 'utf8');
  const cats = fs.readFileSync(path.join(__dirname, '../apps/customer-mobile/app/(tabs)/categories.tsx'), 'utf8');
  const adminProducts = fs.readFileSync(path.join(__dirname, '../apps/admin-web/src/pages/Products.tsx'), 'utf8');
  assert.ok(card.includes('resolveImageUrl(product.image_url)'));
  assert.ok(cart.includes('resolveImageUrl(item.image_url)'));
  assert.ok(cats.includes('resolveImageUrl(cat.image_url)'));
  assert.ok(adminProducts.includes('finalImageUrl = uploadResult.path'));
});

console.log(`\n--- RESULTS: ${passed} / ${passed + failed} PASSED ---`);
if (failed > 0) process.exit(1);
