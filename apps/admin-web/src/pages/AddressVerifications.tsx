import React, { useState, useMemo } from 'react';
import {
  MapPin,
  CheckCircle2,
  XCircle,
  ExternalLink,
  Clock,
  Search,
  Filter,
  AlertTriangle,
  ShieldCheck,
  Check,
  X,
  Phone,
  User,
  ArrowRight,
  Info
} from 'lucide-react';
import type { Database } from '@freshkart/shared';

export type Address = Database['public']['Tables']['addresses']['Row'];
export type StoreSettings = Database['public']['Tables']['store_settings']['Row'];

interface AddressVerificationsProps {
  addresses: Address[];
  storeSettings: StoreSettings | null;
  onReviewAddress: (
    addressId: string,
    action: 'APPROVE' | 'REJECT',
    rejectionReason?: string,
    notes?: string
  ) => Promise<{ success: boolean; message?: string }>;
  isLoading: boolean;
}

/**
 * Calculates Haversine distance between two coordinates in km
 */
function calculateHaversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371.0;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(2));
}

export const AddressVerifications: React.FC<AddressVerificationsProps> = ({
  addresses,
  storeSettings,
  onReviewAddress,
  isLoading,
}) => {
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('PENDING');
  const [searchQuery, setSearchQuery] = useState('');
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Reject modal state
  const [rejectingAddress, setRejectingAddress] = useState<Address | null>(null);
  const [rejectionReason, setRejectionReason] = useState('Outside serviceable 10 km delivery area');
  const [reviewNotes, setReviewNotes] = useState('');

  const storeLat = storeSettings?.latitude ? Number(storeSettings.latitude) : 29.5854896;
  const storeLon = storeSettings?.longitude ? Number(storeSettings.longitude) : 77.4168883;
  const storeMaxRadius = storeSettings?.delivery_radius_km ? Number(storeSettings.delivery_radius_km) : 10.0;
  const storeFreeRadius = storeSettings?.free_delivery_km ? Number(storeSettings.free_delivery_km) : 5.0;

  const counts = useMemo(() => {
    return {
      all: addresses.length,
      pending: addresses.filter((a) => (a.verification_status || 'PENDING') === 'PENDING').length,
      approved: addresses.filter((a) => a.verification_status === 'APPROVED').length,
      rejected: addresses.filter((a) => a.verification_status === 'REJECTED').length,
    };
  }, [addresses]);

  const filteredAddresses = useMemo(() => {
    return addresses.filter((addr) => {
      const status = addr.verification_status || 'PENDING';
      if (filterStatus !== 'ALL' && status !== filterStatus) {
        return false;
      }
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const nameMatch = addr.recipient_name?.toLowerCase().includes(query);
        const phoneMatch = addr.phone?.includes(query);
        const streetMatch = addr.address_line1?.toLowerCase().includes(query);
        const pincodeMatch = addr.pincode?.includes(query);
        const cityMatch = addr.city?.toLowerCase().includes(query);
        return Boolean(nameMatch || phoneMatch || streetMatch || pincodeMatch || cityMatch);
      }
      return true;
    });
  }, [addresses, filterStatus, searchQuery]);

  const handleApprove = async (addr: Address) => {
    setActionError(null);
    setActionSuccess(null);

    if (addr.latitude === null || addr.longitude === null) {
      setActionError(`Address "${addr.address_line1}" has no customer-submitted GPS coordinates. Please request coordinates before approving.`);
      return;
    }

    const dist = calculateHaversineKm(storeLat, storeLon, Number(addr.latitude), Number(addr.longitude));
    if (dist > storeMaxRadius) {
      setActionError(`Cannot approve: Address is ${dist} km away, which exceeds store maximum delivery ceiling of ${storeMaxRadius} km.`);
      return;
    }

    try {
      setActionLoadingId(addr.id);
      const res = await onReviewAddress(addr.id, 'APPROVE', undefined, `Verified by admin via Google Maps inspection (${dist} km from store)`);
      if (res.success) {
        setActionSuccess(`Address for ${addr.recipient_name} successfully approved (${dist} km from store).`);
        setTimeout(() => setActionSuccess(null), 4000);
      } else {
        setActionError(res.message || 'Failed to approve address.');
      }
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Approval failed');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleOpenRejectModal = (addr: Address) => {
    setRejectingAddress(addr);
    setRejectionReason('Outside serviceable 10 km delivery area');
    setReviewNotes('');
    setActionError(null);
  };

  const handleConfirmReject = async () => {
    if (!rejectingAddress) return;
    try {
      setActionLoadingId(rejectingAddress.id);
      const res = await onReviewAddress(
        rejectingAddress.id,
        'REJECT',
        rejectionReason.trim() || 'Address location could not be verified.',
        reviewNotes.trim() || undefined
      );
      if (res.success) {
        setActionSuccess(`Address for ${rejectingAddress.recipient_name} marked as rejected.`);
        setRejectingAddress(null);
        setTimeout(() => setActionSuccess(null), 4000);
      } else {
        setActionError(res.message || 'Failed to reject address.');
      }
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Rejection failed');
    } finally {
      setActionLoadingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Overview */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-black text-[#17251C] flex items-center space-x-2">
            <ShieldCheck className="h-6 w-6 text-[#168447]" />
            <span>Manual Address Verification</span>
          </h1>
          <p className="text-xs text-gray-500">
            Zero-API-cost workflow: verify customer-submitted GPS coordinates on Google Maps before approving orders.
          </p>
        </div>

        {/* Store Dispatch Origin Card */}
        <div className="flex items-center space-x-3 rounded-xl border border-[#E0EFE4] bg-[#EAF7EE] p-3 text-xs">
          <MapPin className="h-4 w-4 text-[#168447]" />
          <div>
            <p className="font-bold text-[#105C35]">FreshKart Dispatch Hub</p>
            <p className="text-[11px] text-gray-600">
              Thana Bhawan ({storeLat.toFixed(4)}, {storeLon.toFixed(4)}) • Max: {storeMaxRadius} km
            </p>
          </div>
        </div>
      </div>

      {/* Notifications */}
      {actionError && (
        <div className="flex items-center space-x-2 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{actionError}</span>
        </div>
      )}

      {actionSuccess && (
        <div className="flex items-center space-x-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {/* Filter Tabs & Search Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center space-x-2 overflow-x-auto pb-1">
          <button
            onClick={() => setFilterStatus('PENDING')}
            className={`inline-flex items-center space-x-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              filterStatus === 'PENDING'
                ? 'bg-amber-500 text-white shadow-xs'
                : 'border border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            <span>Pending Review</span>
            <span
              className={`ml-1 rounded-full px-1.5 py-0.5 text-[10px] ${
                filterStatus === 'PENDING' ? 'bg-amber-600 text-white' : 'bg-gray-100 text-gray-700'
              }`}
            >
              {counts.pending}
            </span>
          </button>

          <button
            onClick={() => setFilterStatus('APPROVED')}
            className={`inline-flex items-center space-x-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              filterStatus === 'APPROVED'
                ? 'bg-[#168447] text-white shadow-xs'
                : 'border border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Approved</span>
            <span
              className={`ml-1 rounded-full px-1.5 py-0.5 text-[10px] ${
                filterStatus === 'APPROVED' ? 'bg-[#105C35] text-white' : 'bg-gray-100 text-gray-700'
              }`}
            >
              {counts.approved}
            </span>
          </button>

          <button
            onClick={() => setFilterStatus('REJECTED')}
            className={`inline-flex items-center space-x-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              filterStatus === 'REJECTED'
                ? 'bg-red-600 text-white shadow-xs'
                : 'border border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
            }`}
          >
            <XCircle className="h-3.5 w-3.5" />
            <span>Rejected</span>
            <span
              className={`ml-1 rounded-full px-1.5 py-0.5 text-[10px] ${
                filterStatus === 'REJECTED' ? 'bg-red-700 text-white' : 'bg-gray-100 text-gray-700'
              }`}
            >
              {counts.rejected}
            </span>
          </button>

          <button
            onClick={() => setFilterStatus('ALL')}
            className={`inline-flex items-center space-x-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              filterStatus === 'ALL'
                ? 'bg-[#17251C] text-white shadow-xs'
                : 'border border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
            }`}
          >
            <span>All ({counts.all})</span>
          </button>
        </div>

        {/* Search Input */}
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
          <input
            type="text"
            placeholder="Search name, phone, PIN, street..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full rounded-xl border border-gray-200 bg-white py-2 pl-9 pr-3 text-xs text-[#17251C] outline-none focus:border-[#168447]"
          />
        </div>
      </div>

      {/* Address Cards List */}
      {filteredAddresses.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-gray-300 bg-white p-12 text-center">
          <MapPin className="mx-auto h-10 w-10 text-gray-300" />
          <h3 className="mt-3 text-sm font-bold text-[#17251C]">No addresses found</h3>
          <p className="mt-1 text-xs text-gray-500">
            {filterStatus === 'PENDING'
              ? 'Great news! There are no pending address verification requests.'
              : 'No addresses match your active filter.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filteredAddresses.map((addr) => {
            const hasCoords = addr.latitude !== null && addr.longitude !== null;
            const lat = hasCoords ? Number(addr.latitude) : null;
            const lon = hasCoords ? Number(addr.longitude) : null;
            const dist = hasCoords && lat !== null && lon !== null
              ? calculateHaversineKm(storeLat, storeLon, lat, lon)
              : null;
            const isBeyondCeiling = dist !== null && dist > storeMaxRadius;
            const isFreeTier = dist !== null && dist <= storeFreeRadius;
            const googleMapsUrl = hasCoords ? `https://www.google.com/maps?q=${lat},${lon}` : null;
            const status = addr.verification_status || 'PENDING';
            const isProcessing = actionLoadingId === addr.id;

            return (
              <div
                key={addr.id}
                className="flex flex-col justify-between rounded-2xl border border-gray-200 bg-white p-5 shadow-xs hover:border-[#168447]/30 transition"
              >
                <div>
                  {/* Top Bar: Label & Status Badge */}
                  <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                    <div className="flex items-center space-x-2">
                      <span className="rounded-md bg-gray-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-gray-700">
                        {addr.label}
                      </span>
                      {addr.is_default && (
                        <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                          DEFAULT
                        </span>
                      )}
                    </div>

                    <div>
                      {status === 'APPROVED' ? (
                        <span className="inline-flex items-center space-x-1 rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                          <span>Approved ({addr.verified_distance_km ?? dist} km)</span>
                        </span>
                      ) : status === 'REJECTED' ? (
                        <span className="inline-flex items-center space-x-1 rounded-full bg-red-100 px-2.5 py-1 text-[11px] font-bold text-red-800">
                          <XCircle className="h-3.5 w-3.5 text-red-600" />
                          <span>Rejected</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center space-x-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-800 animate-pulse">
                          <Clock className="h-3.5 w-3.5 text-amber-600" />
                          <span>Pending Review</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Recipient Details */}
                  <div className="mt-3 flex items-center justify-between text-xs">
                    <p className="font-bold text-[#17251C] flex items-center space-x-1">
                      <User className="h-3.5 w-3.5 text-gray-400" />
                      <span>{addr.recipient_name}</span>
                    </p>
                    <p className="text-gray-500 font-mono flex items-center space-x-1">
                      <Phone className="h-3.5 w-3.5 text-gray-400" />
                      <span>{addr.phone}</span>
                    </p>
                  </div>

                  {/* Physical Address Text */}
                  <div className="mt-2 text-xs text-gray-700 leading-relaxed">
                    <p className="font-medium text-[#17251C]">{addr.address_line1}</p>
                    {addr.address_line2 && <p className="text-gray-600">{addr.address_line2}</p>}
                    {addr.landmark && (
                      <p className="text-gray-500 italic text-[11px]">Landmark: {addr.landmark}</p>
                    )}
                    <p className="text-gray-600 font-semibold mt-0.5">
                      {addr.city}, {addr.state} - <span className="font-mono text-[#105C35]">{addr.pincode}</span>
                    </p>
                  </div>

                  {/* Coordinates & Location Analysis Card */}
                  <div className="mt-4 rounded-xl border border-gray-100 bg-gray-50/70 p-3 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                        Customer GPS Location
                      </span>
                      {googleMapsUrl && (
                        <a
                          href={googleMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center space-x-1 text-xs font-bold text-[#168447] hover:underline"
                        >
                          <span>Open in Google Maps</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>

                    {hasCoords ? (
                      <div className="space-y-1">
                        <p className="font-mono text-[11px] text-gray-700">
                          Latitude: <span className="font-semibold">{lat}</span> | Longitude: <span className="font-semibold">{lon}</span>
                        </p>
                        {dist !== null && (
                          <div className="flex items-center space-x-2 pt-1">
                            <span
                              className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                                isBeyondCeiling
                                  ? 'bg-red-100 text-red-800'
                                  : isFreeTier
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-blue-100 text-blue-800'
                              }`}
                            >
                              Distance: {dist} km
                            </span>
                            <span className="text-[11px] text-gray-500">
                              {isBeyondCeiling
                                ? '⚠️ Exceeds 10 km maximum delivery radius!'
                                : isFreeTier
                                ? '✓ Free delivery tier (within 5 km)'
                                : `✓ Serviceable (₹${Math.ceil(dist - 5) * 15} distance delivery fee)`}
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-[11px] text-amber-700 flex items-center space-x-1">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <span>Customer has not submitted GPS coordinates yet.</span>
                      </p>
                    )}

                    {/* Rejection / Reviewer Notes */}
                    {status === 'REJECTED' && addr.rejection_reason && (
                      <div className="rounded-lg bg-red-50 p-2 text-[11px] text-red-700 border border-red-200">
                        <span className="font-bold">Rejection Reason:</span> {addr.rejection_reason}
                      </div>
                    )}
                    {addr.verification_notes && (
                      <p className="text-[11px] text-gray-500 italic">Notes: {addr.verification_notes}</p>
                    )}
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="mt-4 flex items-center justify-end space-x-2 border-t border-gray-100 pt-3">
                  {status !== 'REJECTED' && (
                    <button
                      onClick={() => handleOpenRejectModal(addr)}
                      disabled={isProcessing}
                      className="inline-flex items-center space-x-1 rounded-xl border border-red-200 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-50 transition disabled:opacity-50"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Reject</span>
                    </button>
                  )}

                  {status !== 'APPROVED' && (
                    <button
                      onClick={() => handleApprove(addr)}
                      disabled={isProcessing || !hasCoords || (dist !== null && dist > storeMaxRadius)}
                      className="inline-flex items-center space-x-1 rounded-xl bg-[#168447] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#105C35] transition disabled:opacity-50 shadow-xs"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>{isProcessing ? 'Verifying...' : 'Approve Location'}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Reject Modal */}
      {rejectingAddress && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="text-sm font-bold text-[#17251C] flex items-center space-x-2">
                <XCircle className="h-5 w-5 text-red-600" />
                <span>Reject Delivery Address</span>
              </h3>
              <button
                onClick={() => setRejectingAddress(null)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="text-xs text-gray-600">
              Rejecting address for <span className="font-bold">{rejectingAddress.recipient_name}</span> at{' '}
              <span className="font-semibold">{rejectingAddress.address_line1}, {rejectingAddress.pincode}</span>.
              The customer will be notified to update their address details.
            </p>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Reason for Rejection *
                </label>
                <select
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  className="w-full rounded-xl border border-gray-200 p-2 text-xs text-[#17251C] outline-none focus:border-red-500"
                >
                  <option value="Outside serviceable 10 km delivery area">
                    Outside serviceable 10 km delivery area
                  </option>
                  <option value="GPS coordinates do not match submitted address">
                    GPS coordinates do not match submitted address
                  </option>
                  <option value="PIN code not serviceable by store">
                    PIN code not serviceable by store
                  </option>
                  <option value="Incomplete or unverified street/landmark">
                    Incomplete or unverified street/landmark
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Internal Review Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  placeholder="e.g. Verified on satellite map; house is beyond canal bridge."
                  className="w-full rounded-xl border border-gray-200 p-2 text-xs text-[#17251C] outline-none focus:border-red-500"
                />
              </div>
            </div>

            <div className="flex justify-end space-x-2 pt-2">
              <button
                onClick={() => setRejectingAddress(null)}
                className="rounded-xl border border-gray-200 px-4 py-2 text-xs font-bold text-gray-600 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmReject}
                disabled={actionLoadingId !== null}
                className="rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700 transition disabled:opacity-50"
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

