import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Package,
  Truck,
  MapPin,
  Phone,
  User,
  Coins,
  Search,
  ExternalLink,
  Copy,
  Check,
  MessageCircle,
  Eye,
  X,
  AlertCircle,
} from 'lucide-react';
import type { Database, OrderStatus } from '@freshkart/shared';
import { ORDER_STATUS_LABELS } from '@freshkart/shared';

type Order = Database['public']['Tables']['orders']['Row'];
type Profile = Database['public']['Tables']['profiles']['Row'];
type OrderItem = Database['public']['Tables']['order_items']['Row'];

interface DispatchDetails {
  personName?: string;
  personPhone?: string;
  notes?: string;
}

interface LiveOrdersProps {
  orders: Order[];
  deliveryPartners: Profile[];
  orderItems: Record<string, OrderItem[]>;
  onUpdateStatus: (
    orderId: string,
    newStatus: OrderStatus,
    deliveryPartnerId?: string,
    cancelReason?: string,
    dispatchDetails?: DispatchDetails
  ) => Promise<void>;
  onAssignPartner: (orderId: string, partnerId: string, notes?: string) => Promise<void>;
  onConfirmCodPayment: (orderId: string, amount?: number, notes?: string) => Promise<void>;
  isLoading: boolean;
}

function parseAddressSnapshot(raw: unknown) {
  const addr = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const lat = addr.latitude !== undefined && addr.latitude !== null ? Number(addr.latitude) : null;
  const lon = addr.longitude !== undefined && addr.longitude !== null ? Number(addr.longitude) : null;
  const hasCoords = lat !== null && lon !== null && !isNaN(lat) && !isNaN(lon);
  const accuracy =
    addr.gps_accuracy !== undefined && addr.gps_accuracy !== null ? Number(addr.gps_accuracy) : null;
  const distanceKm =
    addr.distance_km !== undefined && addr.distance_km !== null
      ? Number(addr.distance_km)
      : addr.verified_distance_km !== undefined && addr.verified_distance_km !== null
      ? Number(addr.verified_distance_km)
      : null;

  const line1 = String(addr.address_line1 || '');
  const line2 = addr.address_line2 ? String(addr.address_line2) : '';
  const landmark = addr.landmark ? String(addr.landmark) : '';
  const city = addr.city ? String(addr.city) : '';
  const state = addr.state ? String(addr.state) : '';
  const pincode = addr.pincode ? String(addr.pincode) : '';
  const recipientName = String(addr.recipient_name || 'Customer');
  const phone = addr.phone ? String(addr.phone) : '';

  const fullAddress = [
    line1,
    line2,
    landmark ? `Landmark: ${landmark}` : '',
    [city, state].filter(Boolean).join(', ') + (pincode ? ` - ${pincode}` : ''),
  ]
    .filter((s) => s.trim().length > 0)
    .join(', ');

  return {
    recipientName,
    phone,
    line1,
    line2,
    landmark,
    city,
    state,
    pincode,
    fullAddress,
    lat: hasCoords ? lat : null,
    lon: hasCoords ? lon : null,
    accuracy,
    distanceKm,
  };
}

function getGoogleMapsUrl(lat: number, lon: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`;
}

function buildWhatsAppShareUrl(order: Order, addr: ReturnType<typeof parseAddressSnapshot>): string {
  const mapsLine =
    addr.lat !== null && addr.lon !== null
      ? getGoogleMapsUrl(addr.lat, addr.lon)
      : 'GPS coordinates unavailable';
  const msg = [
    `FreshKart Delivery Details`,
    `Order ID: ${order.order_number}`,
    `Customer: ${addr.recipientName}`,
    `Phone: ${addr.phone || 'N/A'}`,
    `Address: ${addr.fullAddress || 'N/A'}`,
    `Landmark: ${addr.landmark || 'N/A'}`,
    `Google Maps: ${mapsLine}`,
    `COD Amount to Collect: ₹${Number(order.total_amount).toFixed(2)}`,
  ].join('\n');

  return `https://wa.me/?text=${encodeURIComponent(msg)}`;
}

export const LiveOrders: React.FC<LiveOrdersProps> = ({
  orders,
  deliveryPartners,
  orderItems,
  onUpdateStatus,
  onAssignPartner,
  onConfirmCodPayment,
  isLoading,
}) => {
  const activePartners = useMemo(
    () => deliveryPartners.filter((dp) => dp.is_active),
    [deliveryPartners]
  );

  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [detailOrderId, setDetailOrderId] = useState<string | null>(null);
  const [dispatchModalOrder, setDispatchModalOrder] = useState<Order | null>(null);
  const [dispatchMode, setDispatchMode] = useState<'PARTNER' | 'MANUAL'>('PARTNER');
  const [selectedPartnerId, setSelectedPartnerId] = useState<string>('');
  const [dispatchName, setDispatchName] = useState<string>('');
  const [dispatchPhone, setDispatchPhone] = useState<string>('');
  const [dispatchNotes, setDispatchNotes] = useState<string>('');
  const [cancelModalOrder, setCancelModalOrder] = useState<Order | null>(null);
  const [cancelReason, setCancelReason] = useState<string>('');
  const [isActionLoading, setIsActionLoading] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const statusTabs: { id: string; label: string }[] = [
    { id: 'ALL', label: 'All Orders' },
    { id: 'PLACED', label: 'Pending' },
    { id: 'CONFIRMED', label: 'Confirmed' },
    { id: 'PACKED', label: 'Packing' },
    { id: 'OUT_FOR_DELIVERY', label: 'Out for Delivery' },
    { id: 'DELIVERED', label: 'Delivered' },
    { id: 'CANCELLED', label: 'Cancelled' },
  ];

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((o) => {
      if (selectedStatus !== 'ALL' && o.status !== selectedStatus) return false;
      if (!q) return true;
      const addr = parseAddressSnapshot(o.delivery_address);
      return (
        o.order_number.toLowerCase().includes(q) ||
        addr.recipientName.toLowerCase().includes(q) ||
        addr.phone.toLowerCase().includes(q)
      );
    });
  }, [orders, selectedStatus, searchQuery]);

  const detailOrder = detailOrderId ? orders.find((o) => o.id === detailOrderId) || null : null;

  const copyToClipboard = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setActionError('Could not copy to clipboard.');
    }
  };

  const runAction = async (fn: () => Promise<void>) => {
    setActionError(null);
    setIsActionLoading(true);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Order action failed.');
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleOpenDispatchModal = (order: Order) => {
    setDispatchModalOrder(order);
    const defaultPartner = order.delivery_partner_id || activePartners[0]?.id || '';
    setSelectedPartnerId(defaultPartner);
    setDispatchMode(activePartners.length > 0 ? 'PARTNER' : 'MANUAL');
    setDispatchName(order.dispatch_person_name || '');
    setDispatchPhone(order.dispatch_person_phone || '');
    setDispatchNotes(order.dispatch_notes || '');
    setActionError(null);
  };

  const handleExecuteDispatch = async () => {
    if (!dispatchModalOrder) return;
    await runAction(async () => {
      if (dispatchMode === 'PARTNER') {
        if (!selectedPartnerId) {
          throw new Error('Please select an active delivery partner.');
        }
        await onAssignPartner(
          dispatchModalOrder.id,
          selectedPartnerId,
          dispatchNotes.trim() || undefined
        );
      } else {
        await onUpdateStatus(dispatchModalOrder.id, 'OUT_FOR_DELIVERY', undefined, undefined, {
          personName: dispatchName.trim() || undefined,
          personPhone: dispatchPhone.trim() || undefined,
          notes: dispatchNotes.trim() || undefined,
        });
      }
      setDispatchModalOrder(null);
    });
  };

  const handleOpenCancelModal = (order: Order) => {
    setCancelModalOrder(order);
    setCancelReason('Customer requested cancellation');
    setActionError(null);
  };

  const handleExecuteCancel = async () => {
    if (!cancelModalOrder || !cancelReason.trim()) return;
    await runAction(async () => {
      await onUpdateStatus(cancelModalOrder.id, 'CANCELLED', undefined, cancelReason.trim());
      setCancelModalOrder(null);
    });
  };

  const getStatusBadgeClasses = (status: OrderStatus) => {
    switch (status) {
      case 'PLACED':
        return 'bg-amber-100 text-amber-800 animate-pulse';
      case 'CONFIRMED':
        return 'bg-blue-100 text-blue-800';
      case 'PACKED':
        return 'bg-purple-100 text-purple-800';
      case 'OUT_FOR_DELIVERY':
        return 'bg-indigo-100 text-indigo-800';
      case 'DELIVERED':
        return 'bg-emerald-100 text-emerald-800';
      default:
        return 'bg-red-100 text-red-800';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#17251C]">Orders</h1>
          <p className="text-sm text-gray-500">
            Live incoming orders with GPS location, Google Maps, WhatsApp dispatch sharing, and manual status updates.
          </p>
        </div>

        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search order ID, name, or phone..."
            className="w-full rounded-xl border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-xs text-[#17251C] outline-none focus:border-[#168447]"
          />
        </div>
      </div>

      {actionError && (
        <div className="flex items-start space-x-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
          <AlertCircle className="h-5 w-5 text-red-500 shrink-0 mt-0.5" />
          <span className="flex-1">{actionError}</span>
          <button onClick={() => setActionError(null)} className="text-red-500 hover:text-red-700">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Status Filter Tabs */}
      <div className="flex space-x-1 border-b border-gray-200 overflow-x-auto pb-1">
        {statusTabs.map((tab) => {
          const count =
            tab.id === 'ALL' ? orders.length : orders.filter((o) => o.status === tab.id).length;
          const isActive = selectedStatus === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setSelectedStatus(tab.id)}
              className={`flex items-center space-x-2 whitespace-nowrap px-4 py-2 text-xs font-semibold rounded-t-xl transition-colors ${
                isActive
                  ? 'border-b-2 border-[#168447] text-[#168447] bg-[#EAF7EE]/50'
                  : 'text-gray-500 hover:text-[#17251C] hover:bg-gray-50'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  isActive ? 'bg-[#168447] text-white' : 'bg-gray-100 text-gray-600'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Orders Grid */}
      {isLoading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-[#168447] border-t-transparent" />
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-gray-200 bg-white p-12 text-center text-sm text-gray-400">
          No orders match your current filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filteredOrders.map((order) => {
            const items = orderItems[order.id] || [];
            const addr = parseAddressSnapshot(order.delivery_address);
            const distanceKm =
              order.distance_km !== null && order.distance_km !== undefined
                ? Number(order.distance_km)
                : addr.distanceKm;
            const isCodReceived = order.cod_status === 'SETTLED_WITH_ADMIN';
            const isCodHeldByPartner = order.cod_status === 'HELD_BY_PARTNER';
            const assignedPartner = order.delivery_partner_id
              ? deliveryPartners.find((p) => p.id === order.delivery_partner_id)
              : null;

            return (
              <div
                key={order.id}
                className="flex flex-col justify-between rounded-2xl border border-[#E0EFE4] bg-white p-5 shadow-xs transition hover:shadow-sm"
              >
                <div>
                  {/* Top Bar */}
                  <div className="flex items-start justify-between border-b border-gray-100 pb-3">
                    <div>
                      <span className="text-sm font-black text-[#17251C]">{order.order_number}</span>
                      <p className="text-[11px] text-gray-400">
                        {new Date(order.placed_at).toLocaleString('en-IN', {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </p>
                    </div>
                    <div className="flex items-center space-x-2">
                      <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${getStatusBadgeClasses(order.status)}`}>
                        {ORDER_STATUS_LABELS[order.status] || order.status}
                      </span>
                      <button
                        onClick={() => setDetailOrderId(order.id)}
                        className="rounded-lg border border-gray-200 p-1.5 text-gray-500 hover:bg-[#EAF7EE] hover:text-[#168447] transition"
                        title="View Full Order Details"
                      >
                        <Eye className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Customer & Address */}
                  <div className="mt-3 space-y-1.5 text-xs text-gray-600">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <User className="h-3.5 w-3.5 text-gray-400 shrink-0" />
                      <span className="font-semibold text-[#17251C]">{addr.recipientName}</span>
                      {addr.phone && (
                        <>
                          <span className="text-gray-300">|</span>
                          <a href={`tel:${addr.phone}`} className="inline-flex items-center space-x-1 text-[#168447] font-medium hover:underline">
                            <Phone className="h-3 w-3" />
                            <span>{addr.phone}</span>
                          </a>
                        </>
                      )}
                    </div>

                    <div className="flex items-start space-x-2">
                      <MapPin className="h-3.5 w-3.5 text-gray-400 shrink-0 mt-0.5" />
                      <span className="line-clamp-2">
                        {addr.fullAddress || 'Address snapshot unavailable'}
                        {distanceKm !== null ? ` • ${distanceKm.toFixed(2)} km away` : ''}
                      </span>
                    </div>

                    {order.customer_notes && (
                      <div className="rounded-lg bg-amber-50/80 p-2 text-amber-800 text-[11px]">
                        <strong>Customer Note:</strong> {order.customer_notes}
                      </div>
                    )}
                  </div>

                  {/* Items & Totals Summary */}
                  <div className="mt-3 rounded-xl bg-[#F5FAF5] p-3 text-xs">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-gray-500 mb-1.5">
                      <span>Ordered Items ({items.length})</span>
                      <span className={isCodReceived ? 'text-emerald-700' : isCodHeldByPartner ? 'text-blue-700' : 'text-amber-700'}>
                        COD • {isCodReceived ? 'Cash Received' : isCodHeldByPartner ? 'Held by Rider' : 'Payment Pending'}
                      </span>
                    </div>
                    {items.length === 0 ? (
                      <p className="text-gray-400 italic text-[11px]">Fetching items...</p>
                    ) : (
                      <ul className="space-y-0.5">
                        {items.slice(0, 3).map((it) => (
                          <li key={it.id} className="flex justify-between text-gray-700">
                            <span className="truncate pr-2">
                              {it.quantity}× {it.product_name} ({it.unit})
                            </span>
                            <span className="font-medium shrink-0">₹{Number(it.total_price).toFixed(2)}</span>
                          </li>
                        ))}
                        {items.length > 3 && (
                          <li className="text-[11px] text-[#168447] font-semibold">
                            +{items.length - 3} more item(s)
                          </li>
                        )}
                      </ul>
                    )}

                    <div className="mt-2 border-t border-gray-200 pt-2 flex justify-between text-xs text-gray-600">
                      <span>Subtotal: ₹{Number(order.subtotal).toFixed(2)} • Delivery: ₹{Number(order.delivery_fee).toFixed(2)}</span>
                      <span className="font-extrabold text-[#168447]">₹{Number(order.total_amount).toFixed(2)}</span>
                    </div>
                  </div>

                  {/* Assigned Rider / Manual Dispatch Info */}
                  {(assignedPartner || order.dispatch_person_name || order.dispatch_person_phone || order.dispatch_notes) && (
                    <div className="mt-3 rounded-xl border border-indigo-100 bg-indigo-50/60 p-2.5 text-xs text-indigo-900">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center space-x-2">
                          <Truck className="h-4 w-4 text-indigo-600 shrink-0" />
                          <div>
                            <p className="font-bold">
                              {assignedPartner ? `Rider: ${assignedPartner.full_name}` : (order.dispatch_person_name || 'Manual Delivery')}
                              {(assignedPartner?.phone_number || order.dispatch_person_phone)
                                ? ` (${assignedPartner?.phone_number || order.dispatch_person_phone})`
                                : ''}
                            </p>
                            {order.dispatch_notes && (
                              <p className="text-[11px] text-indigo-700">{order.dispatch_notes}</p>
                            )}
                          </div>
                        </div>
                        {assignedPartner && (
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            order.partner_accepted_at
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}>
                            {order.partner_accepted_at ? 'Accepted' : 'Assigned'}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {order.cancellation_reason && (
                    <div className="mt-2 text-xs text-red-600 font-medium">
                      Reason: {order.cancellation_reason}
                    </div>
                  )}
                </div>

                {/* Quick Share / Details Row */}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    onClick={() => setDetailOrderId(order.id)}
                    className="inline-flex items-center space-x-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#17251C] hover:bg-gray-50"
                  >
                    <Eye className="h-3.5 w-3.5 text-gray-500" />
                    <span>Details</span>
                  </button>
                  {addr.lat !== null && addr.lon !== null && (
                    <a
                      href={getGoogleMapsUrl(addr.lat, addr.lon)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center space-x-1 rounded-lg border border-emerald-200 bg-[#EAF7EE] px-2.5 py-1.5 text-[11px] font-semibold text-[#105C35] hover:bg-emerald-100"
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      <span>Open Maps</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  <a
                    href={buildWhatsAppShareUrl(order, addr)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center space-x-1 rounded-lg border border-green-200 bg-green-50 px-2.5 py-1.5 text-[11px] font-semibold text-green-800 hover:bg-green-100"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>WhatsApp</span>
                  </a>
                </div>

                {/* Lifecycle Actions */}
                <div className="mt-3 flex flex-wrap gap-2 pt-3 border-t border-gray-100">
                  {order.status === 'PLACED' && (
                    <>
                      <button
                        onClick={() => runAction(() => onUpdateStatus(order.id, 'CONFIRMED'))}
                        disabled={isActionLoading}
                        className="flex-1 inline-flex items-center justify-center space-x-1.5 rounded-xl bg-[#168447] py-2 text-xs font-semibold text-white hover:bg-[#105C35] disabled:opacity-50 transition"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>Accept &amp; Confirm</span>
                      </button>
                      <button
                        onClick={() => handleOpenCancelModal(order)}
                        disabled={isActionLoading}
                        className="rounded-xl border border-red-200 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 transition"
                      >
                        Reject / Cancel
                      </button>
                    </>
                  )}

                  {order.status === 'CONFIRMED' && (
                    <>
                      <button
                        onClick={() => runAction(() => onUpdateStatus(order.id, 'PACKED'))}
                        disabled={isActionLoading}
                        className="flex-1 inline-flex items-center justify-center space-x-1.5 rounded-xl bg-purple-700 py-2 text-xs font-semibold text-white hover:bg-purple-800 disabled:opacity-50 transition"
                      >
                        <Package className="h-4 w-4" />
                        <span>Mark as Packing</span>
                      </button>
                      <button
                        onClick={() => handleOpenCancelModal(order)}
                        disabled={isActionLoading}
                        className="rounded-xl border border-red-200 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 transition"
                      >
                        Cancel
                      </button>
                    </>
                  )}

                  {order.status === 'PACKED' && (
                    <>
                      <button
                        onClick={() => handleOpenDispatchModal(order)}
                        disabled={isActionLoading}
                        className="flex-1 inline-flex items-center justify-center space-x-1.5 rounded-xl bg-indigo-700 py-2 text-xs font-semibold text-white hover:bg-indigo-800 disabled:opacity-50 transition"
                      >
                        <Truck className="h-4 w-4" />
                        <span>{assignedPartner ? 'Reassign / Dispatch' : 'Assign / Dispatch'}</span>
                      </button>
                      <button
                        onClick={() => handleOpenCancelModal(order)}
                        disabled={isActionLoading}
                        className="rounded-xl border border-red-200 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 transition"
                      >
                        Cancel
                      </button>
                    </>
                  )}

                  {order.status === 'OUT_FOR_DELIVERY' && (
                    <>
                      <button
                        onClick={() => runAction(() => onUpdateStatus(order.id, 'DELIVERED'))}
                        disabled={isActionLoading}
                        className="flex-1 inline-flex items-center justify-center space-x-1.5 rounded-xl bg-[#168447] py-2 text-xs font-semibold text-white hover:bg-[#105C35] disabled:opacity-50 transition"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>Mark as Delivered</span>
                      </button>
                      <button
                        onClick={() => handleOpenCancelModal(order)}
                        disabled={isActionLoading}
                        className="rounded-xl border border-red-200 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 transition"
                      >
                        Cancel
                      </button>
                    </>
                  )}

                  {order.status === 'DELIVERED' && (
                    <div className="flex-1 flex items-center justify-between gap-2">
                      {isCodReceived ? (
                        <span className="inline-flex items-center space-x-1 text-xs font-bold text-emerald-700">
                          <CheckCircle2 className="h-4 w-4" />
                          <span>Cash Received (₹{Number(order.cod_collected_amount ?? order.total_amount).toFixed(2)})</span>
                        </span>
                      ) : (
                        <>
                          <span className="text-xs font-semibold text-amber-700">Payment Pending</span>
                          <button
                            onClick={() =>
                              runAction(() =>
                                onConfirmCodPayment(order.id, Number(order.total_amount), 'Confirmed from order card')
                              )
                            }
                            disabled={isActionLoading}
                            className="inline-flex items-center space-x-1 rounded-xl bg-[#168447] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#105C35] disabled:opacity-50"
                          >
                            <Coins className="h-3.5 w-3.5" />
                            <span>Confirm Cash Received</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Order Details & Location / WhatsApp Sharing */}
      {detailOrder && (() => {
        const addr = parseAddressSnapshot(detailOrder.delivery_address);
        const items = orderItems[detailOrder.id] || [];
        const distanceKm =
          detailOrder.distance_km !== null && detailOrder.distance_km !== undefined
            ? Number(detailOrder.distance_km)
            : addr.distanceKm;
        const mapsUrl = addr.lat !== null && addr.lon !== null ? getGoogleMapsUrl(addr.lat, addr.lon) : null;
        const coordsText = addr.lat !== null && addr.lon !== null ? `${addr.lat}, ${addr.lon}` : '';
        const isCodReceived = detailOrder.cod_status === 'SETTLED_WITH_ADMIN';

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
            <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl bg-white p-6 shadow-xl space-y-5">
              <div className="flex items-start justify-between border-b border-gray-100 pb-4">
                <div>
                  <h2 className="text-xl font-black text-[#17251C]">{detailOrder.order_number}</h2>
                  <p className="text-xs text-gray-500">
                    Placed on {new Date(detailOrder.placed_at).toLocaleString('en-IN', {
                      dateStyle: 'full',
                      timeStyle: 'short',
                    })}
                  </p>
                </div>
                <div className="flex items-center space-x-2">
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${getStatusBadgeClasses(detailOrder.status)}`}>
                    {ORDER_STATUS_LABELS[detailOrder.status] || detailOrder.status}
                  </span>
                  <button
                    onClick={() => setDetailOrderId(null)}
                    className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>

              {/* Customer & Delivery Location Snapshot */}
              <div className="rounded-2xl border border-[#E0EFE4] bg-[#F5FAF5] p-4 space-y-2 text-xs">
                <p className="font-bold uppercase tracking-wider text-gray-500 text-[10px]">
                  Customer &amp; Delivery Location (Immutable Snapshot)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[#17251C]">
                  <div>
                    <span className="text-gray-500">Name:</span>{' '}
                    <span className="font-bold">{addr.recipientName}</span>
                  </div>
                  <div>
                    <span className="text-gray-500">Phone:</span>{' '}
                    <span className="font-bold">{addr.phone || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-gray-500">House / Flat:</span>{' '}
                    <span className="font-semibold">{addr.line1 || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-gray-500">PIN Code:</span>{' '}
                    <span className="font-semibold">{addr.pincode || 'N/A'}</span>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="text-gray-500">Complete Address:</span>{' '}
                    <span className="font-semibold">{addr.fullAddress || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-gray-500">Landmark:</span>{' '}
                    <span className="font-semibold">{addr.landmark || 'None'}</span>
                  </div>
                  <div>
                    <span className="text-gray-500">Distance from Store:</span>{' '}
                    <span className="font-bold text-[#168447]">
                      {distanceKm !== null ? `${distanceKm.toFixed(2)} km` : 'N/A'}
                    </span>
                  </div>
                  <div className="sm:col-span-2 font-mono text-[11px]">
                    <span className="text-gray-500 font-sans">GPS Coordinates:</span>{' '}
                    {coordsText ? (
                      <>
                        {coordsText}
                        {addr.accuracy !== null ? ` (±${addr.accuracy}m)` : ''}
                      </>
                    ) : (
                      'Not captured'
                    )}
                  </div>
                </div>

                {/* Required Quick Actions */}
                <div className="pt-3 flex flex-wrap gap-2">
                  {mapsUrl && (
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center space-x-1.5 rounded-xl bg-[#168447] px-3 py-2 text-xs font-bold text-white hover:bg-[#105C35]"
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      <span>Open in Google Maps</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  <button
                    onClick={() => copyToClipboard(addr.fullAddress, 'address')}
                    className="inline-flex items-center space-x-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-[#17251C] hover:bg-gray-50"
                  >
                    {copiedKey === 'address' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5 text-gray-500" />}
                    <span>{copiedKey === 'address' ? 'Copied Address' : 'Copy Address'}</span>
                  </button>
                  {coordsText && (
                    <button
                      onClick={() => copyToClipboard(coordsText, 'coords')}
                      className="inline-flex items-center space-x-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-[#17251C] hover:bg-gray-50"
                    >
                      {copiedKey === 'coords' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5 text-gray-500" />}
                      <span>{copiedKey === 'coords' ? 'Copied Coordinates' : 'Copy Coordinates'}</span>
                    </button>
                  )}
                  {addr.phone && (
                    <a
                      href={`tel:${addr.phone}`}
                      className="inline-flex items-center space-x-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                    >
                      <Phone className="h-3.5 w-3.5" />
                      <span>Call Customer</span>
                    </a>
                  )}
                  <a
                    href={buildWhatsAppShareUrl(detailOrder, addr)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center space-x-1.5 rounded-xl bg-green-600 px-3 py-2 text-xs font-bold text-white hover:bg-green-700"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>Share Delivery Details on WhatsApp</span>
                  </a>
                </div>
              </div>

              {/* Ordered Products Table */}
              <div className="rounded-2xl border border-gray-200 p-4 space-y-3 text-xs">
                <p className="font-bold uppercase tracking-wider text-gray-500 text-[10px]">
                  Ordered Products ({items.length})
                </p>
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-gray-100 text-gray-400">
                      <th className="pb-2">Product</th>
                      <th className="pb-2 text-center">Qty</th>
                      <th className="pb-2 text-right">Price</th>
                      <th className="pb-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {items.map((it) => (
                      <tr key={it.id}>
                        <td className="py-2 font-medium text-[#17251C]">
                          {it.product_name} <span className="text-gray-400">({it.unit})</span>
                        </td>
                        <td className="py-2 text-center">{it.quantity}</td>
                        <td className="py-2 text-right">₹{Number(it.unit_price).toFixed(2)}</td>
                        <td className="py-2 text-right font-semibold">₹{Number(it.total_price).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="border-t border-gray-200 pt-3 space-y-1">
                  <div className="flex justify-between text-gray-600">
                    <span>Subtotal</span>
                    <span>₹{Number(detailOrder.subtotal).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-gray-600">
                    <span>Delivery Charges {distanceKm !== null ? `(${distanceKm.toFixed(2)} km)` : ''}</span>
                    <span>{Number(detailOrder.delivery_fee) === 0 ? 'FREE' : `₹${Number(detailOrder.delivery_fee).toFixed(2)}`}</span>
                  </div>
                  <div className="flex justify-between text-sm font-black text-[#17251C] pt-1">
                    <span>Total Payable (COD)</span>
                    <span className="text-[#168447]">₹{Number(detailOrder.total_amount).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-xs pt-1">
                    <span className="text-gray-500">Payment Method / Status</span>
                    <span className={`font-bold ${isCodReceived ? 'text-emerald-700' : 'text-amber-700'}`}>
                      COD • {isCodReceived ? 'Cash Received' : 'Payment Pending'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Manual Dispatch Details if recorded */}
              {(detailOrder.dispatch_person_name || detailOrder.dispatch_person_phone || detailOrder.dispatch_notes) && (
                <div className="rounded-2xl border border-indigo-100 bg-indigo-50/70 p-4 text-xs text-indigo-900 space-y-1">
                  <p className="font-bold uppercase tracking-wider text-indigo-700 text-[10px]">Manual Dispatch Info</p>
                  {detailOrder.dispatch_person_name && <p><strong>Delivery Person:</strong> {detailOrder.dispatch_person_name}</p>}
                  {detailOrder.dispatch_person_phone && <p><strong>Phone:</strong> {detailOrder.dispatch_person_phone}</p>}
                  {detailOrder.dispatch_notes && <p><strong>Notes:</strong> {detailOrder.dispatch_notes}</p>}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  onClick={() => setDetailOrderId(null)}
                  className="rounded-xl border border-gray-200 px-5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal: Assign Delivery Partner OR Manual Dispatch Mode */}
      {dispatchModalOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-xl space-y-4">
            <div>
              <h3 className="text-lg font-bold text-[#17251C]">Assign / Dispatch Order</h3>
              <p className="mt-1 text-xs text-gray-500">
                Choose a registered Delivery Partner or use Manual Dispatch Mode for{' '}
                <span className="font-bold text-[#17251C]">{dispatchModalOrder.order_number}</span>.
              </p>
            </div>

            {/* Mode Switcher */}
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-gray-100 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setDispatchMode('PARTNER')}
                className={`rounded-lg py-2 transition ${
                  dispatchMode === 'PARTNER'
                    ? 'bg-white text-[#168447] shadow-xs'
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                Registered Rider
              </button>
              <button
                type="button"
                onClick={() => setDispatchMode('MANUAL')}
                className={`rounded-lg py-2 transition ${
                  dispatchMode === 'MANUAL'
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                Manual Dispatch
              </button>
            </div>

            {dispatchMode === 'PARTNER' ? (
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">
                    Select Active Delivery Partner
                  </label>
                  {activePartners.length === 0 ? (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-amber-800">
                      No active delivery partners available. Add or activate a partner in the Delivery Partners tab, or switch to Manual Dispatch Mode.
                    </div>
                  ) : (
                    <select
                      value={selectedPartnerId}
                      onChange={(e) => setSelectedPartnerId(e.target.value)}
                      className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447]"
                    >
                      {activePartners.map((dp) => (
                        <option key={dp.id} value={dp.id}>
                          {dp.full_name} ({dp.phone_number || dp.email || 'Active Rider'})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Dispatch Notes (Optional)</label>
                  <textarea
                    rows={2}
                    value={dispatchNotes}
                    onChange={(e) => setDispatchNotes(e.target.value)}
                    placeholder="e.g. Handle eggs carefully, call at gate"
                    className="w-full rounded-xl border border-gray-200 p-2.5 text-xs outline-none focus:border-[#168447]"
                  />
                </div>
                <p className="text-[11px] text-gray-500">
                  Order stays in <strong>Packing</strong> until the assigned rider accepts and confirms pickup on port 3001.
                </p>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Delivery Person Name (Optional)</label>
                  <input
                    type="text"
                    value={dispatchName}
                    onChange={(e) => setDispatchName(e.target.value)}
                    placeholder="e.g. Suresh / Self delivery"
                    className="w-full rounded-xl border border-gray-200 p-2.5 text-xs outline-none focus:border-[#168447]"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Delivery Person Phone (Optional)</label>
                  <input
                    type="tel"
                    value={dispatchPhone}
                    onChange={(e) => setDispatchPhone(e.target.value)}
                    placeholder="10-digit mobile number"
                    className="w-full rounded-xl border border-gray-200 p-2.5 text-xs outline-none focus:border-[#168447]"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Dispatch Notes (Optional)</label>
                  <textarea
                    rows={2}
                    value={dispatchNotes}
                    onChange={(e) => setDispatchNotes(e.target.value)}
                    placeholder="e.g. Sent on bicycle, call before reaching gate"
                    className="w-full rounded-xl border border-gray-200 p-2.5 text-xs outline-none focus:border-[#168447]"
                  />
                </div>
                <p className="text-[11px] text-gray-500">
                  Immediately marks order as <strong>Out for Delivery</strong> without requiring a rider portal account.
                </p>
              </div>
            )}

            <div className="flex justify-end space-x-2 pt-2">
              <button
                onClick={() => setDispatchModalOrder(null)}
                className="rounded-xl border border-gray-200 px-4 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                onClick={handleExecuteDispatch}
                disabled={isActionLoading || (dispatchMode === 'PARTNER' && !selectedPartnerId)}
                className={`rounded-xl px-4 py-2 text-xs font-bold text-white disabled:opacity-50 ${
                  dispatchMode === 'PARTNER'
                    ? 'bg-[#168447] hover:bg-[#105C35]'
                    : 'bg-indigo-700 hover:bg-indigo-800'
                }`}
              >
                {isActionLoading
                  ? 'Processing...'
                  : dispatchMode === 'PARTNER'
                  ? 'Assign to Rider'
                  : 'Dispatch Manually'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Cancel Order */}
      {cancelModalOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-red-600">Reject / Cancel Order</h3>
            <p className="mt-1 text-xs text-gray-500">
              Cancel order <span className="font-bold text-[#17251C]">{cancelModalOrder.order_number}</span>?
              Inventory stock will be restored automatically by the database trigger.
            </p>

            <div className="mt-4">
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Cancellation Reason (Required)
              </label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Out of stock, Customer requested, Address unreachable"
                className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-red-500"
              />
            </div>

            <div className="mt-6 flex justify-end space-x-2">
              <button
                onClick={() => setCancelModalOrder(null)}
                className="rounded-xl border border-gray-200 px-4 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-50"
              >
                Go Back
              </button>
              <button
                onClick={handleExecuteCancel}
                disabled={isActionLoading || !cancelReason.trim()}
                className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {isActionLoading ? 'Cancelling...' : 'Confirm Cancellation'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
