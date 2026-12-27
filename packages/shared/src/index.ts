export * from './types/database';

export const ORDER_STATUS_LABELS: Record<string, string> = {
  PLACED: 'Pending',
  CONFIRMED: 'Confirmed',
  PACKED: 'Packing',
  OUT_FOR_DELIVERY: 'Out for Delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

export const COD_STATUS_LABELS: Record<string, string> = {
  PENDING_COLLECTION: 'Payment Pending',
  HELD_BY_PARTNER: 'Collected (Pending Confirmation)',
  SETTLED_WITH_ADMIN: 'Cash Received',
};

export const STORAGE_LIMITS = {
  PRODUCT_IMAGE_MAX_SIZE_BYTES: 2097152, // 2MB
  ALLOWED_IMAGE_MIME_TYPES: ['image/jpeg', 'image/png', 'image/webp'] as const,
};

