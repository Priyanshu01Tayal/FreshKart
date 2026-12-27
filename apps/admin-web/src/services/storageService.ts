import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { STORAGE_LIMITS } from '@freshkart/shared';

export interface ImageUploadResult {
  url: string | null;
  path: string | null;
  error: string | null;
}

const DEFAULT_BUCKET = 'product-images';
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);
const STORAGE_PATH_PREFIX = '/storage/v1/';

/**
 * Resolves a stored product/category image value (object path or full URL)
 * into a displayable URL for the Admin Web dashboard using VITE_SUPABASE_URL.
 */
export const resolveStorageImageUrl = (rawUrl: string | null | undefined): string | null => {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const envBase = (import.meta.env.VITE_SUPABASE_URL || '').trim();
  let origin: string | null = null;
  if (envBase && !envBase.includes('your-project') && !envBase.includes('placeholder.supabase.co')) {
    try {
      const parsedEnv = new URL(envBase);
      origin = parsedEnv.origin;
    } catch {
      origin = null;
    }
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (
        LOCAL_HOSTNAMES.has(parsed.hostname.toLowerCase()) &&
        parsed.pathname.startsWith(STORAGE_PATH_PREFIX) &&
        origin
      ) {
        return `${origin}${parsed.pathname}${parsed.search}${parsed.hash}`;
      }
      return trimmed;
    } catch {
      return null;
    }
  }

  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || !origin) return null;

  const cleanPath = trimmed.replace(/^\/+/, '');
  if (!cleanPath) return null;
  if (cleanPath.startsWith('storage/v1/')) {
    return `${origin}/${cleanPath}`;
  }
  if (cleanPath.startsWith(`${DEFAULT_BUCKET}/`)) {
    return `${origin}/storage/v1/object/public/${cleanPath}`;
  }
  return `${origin}/storage/v1/object/public/${DEFAULT_BUCKET}/${cleanPath}`;
};

export const validateProductImage = (file: File): string | null => {
  // 1. File size check (2MB)
  if (file.size > STORAGE_LIMITS.PRODUCT_IMAGE_MAX_SIZE_BYTES) {
    const sizeInMb = (file.size / (1024 * 1024)).toFixed(2);
    return `File size (${sizeInMb} MB) exceeds maximum allowed limit of 2 MB.`;
  }

  // 2. MIME type check
  const allowedMimes: readonly string[] = STORAGE_LIMITS.ALLOWED_IMAGE_MIME_TYPES;
  if (!allowedMimes.includes(file.type)) {
    return `Invalid image format (${file.type || 'unknown'}). Please upload a JPEG, PNG, or WebP image.`;
  }

  return null;
};

export const uploadProductImage = async (file: File): Promise<ImageUploadResult> => {
  // Validate first
  const validationError = validateProductImage(file);
  if (validationError) {
    return { url: null, path: null, error: validationError };
  }

  if (!isSupabaseConfigured) {
    return {
      url: null,
      path: null,
      error: 'Supabase storage is not configured. Please supply VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
    };
  }

  try {
    const fileExt = file.name.split('.').pop()?.toLowerCase() || 'webp';
    const cleanFileName = file.name
      .replace(/[^a-zA-Z0-9.-]/g, '_')
      .replace(/\.[^/.]+$/, '');
    const filePath = `products/${Date.now()}_${cleanFileName}.${fileExt}`;

    const { error: uploadError } = await supabase.storage
      .from(DEFAULT_BUCKET)
      .upload(filePath, file, {
        cacheControl: '3600',
        upsert: false,
        contentType: file.type,
      });

    if (uploadError) {
      console.error('Storage upload error:', uploadError);
      return { url: null, path: null, error: uploadError.message };
    }

    const { data } = supabase.storage
      .from(DEFAULT_BUCKET)
      .getPublicUrl(filePath);

    // Return both environment-independent storage object path and resolved public URL
    return { url: data.publicUrl, path: filePath, error: null };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unexpected image upload failure';
    return { url: null, path: null, error: message };
  }
};
