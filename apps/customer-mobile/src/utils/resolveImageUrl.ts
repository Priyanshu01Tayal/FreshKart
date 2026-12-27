/**
 * Reusable image URL resolver for FreshKart Customer Mobile App.
 *
 * Handles:
 * 1. Null / empty values -> returns null so UI renders fallback.
 * 2. Localhost / 127.0.0.1 / [::1] / 0.0.0.0 Supabase Storage URLs -> replaces origin
 *    with configured EXPO_PUBLIC_SUPABASE_URL while preserving path, query params, and hash.
 * 3. Storage object paths (e.g. "products/123.webp" or "product-images/products/123.webp"
 *    or "/storage/v1/object/public/product-images/products/123.webp") -> resolves against
 *    configured EXPO_PUBLIC_SUPABASE_URL.
 * 4. Valid external URLs (e.g. Unsplash) and production Supabase URLs -> returned unchanged.
 */

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);
const DEFAULT_BUCKET = 'product-images';
const STORAGE_PATH_PREFIX = '/storage/v1/';

function getConfiguredSupabaseOrigin(overrideUrl?: string): string | null {
  const raw = (overrideUrl !== undefined ? overrideUrl : process.env.EXPO_PUBLIC_SUPABASE_URL || '').trim();
  if (!raw || raw.includes('your-project') || raw.includes('placeholder.supabase.co')) {
    return null;
  }

  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function resolveImageUrl(
  rawUrl: string | null | undefined,
  supabaseUrlOverride?: string
): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return null;
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  const configuredOrigin = getConfiguredSupabaseOrigin(supabaseUrlOverride);

  // Case 1: Absolute HTTP(S) URL
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const isLocalHost = LOCAL_HOSTNAMES.has(parsed.hostname.toLowerCase());
      const isSupabaseStorage = parsed.pathname.startsWith(STORAGE_PATH_PREFIX);

      if (isLocalHost && isSupabaseStorage && configuredOrigin) {
        return `${configuredOrigin}${parsed.pathname}${parsed.search}${parsed.hash}`;
      }

      // Preserve valid external URLs and production Supabase URLs as-is
      return trimmed;
    } catch {
      return null;
    }
  }

  // Case 2: Unsupported non-HTTP schemes (avoid passing garbage URIs)
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return null;
  }

  // Case 3: Relative Supabase storage path
  if (!configuredOrigin) {
    return null;
  }

  const cleanPath = trimmed.replace(/^\/+/, '');
  if (!cleanPath) {
    return null;
  }

  if (cleanPath.startsWith('storage/v1/')) {
    return `${configuredOrigin}/${cleanPath}`;
  }

  if (cleanPath.startsWith(`${DEFAULT_BUCKET}/`)) {
    return `${configuredOrigin}/storage/v1/object/public/${cleanPath}`;
  }

  return `${configuredOrigin}/storage/v1/object/public/${DEFAULT_BUCKET}/${cleanPath}`;
}
