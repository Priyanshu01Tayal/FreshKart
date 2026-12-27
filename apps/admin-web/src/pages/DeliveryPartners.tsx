import React, { useState } from 'react';
import {
  Bike,
  UserPlus,
  Phone,
  Mail,
  Edit2,
  CheckCircle2,
  AlertCircle,
  Info,
  KeyRound,
} from 'lucide-react';
import type { Database } from '@freshkart/shared';

type Profile = Database['public']['Tables']['profiles']['Row'];
type Order = Database['public']['Tables']['orders']['Row'];

interface DeliveryPartnerUpdateInput {
  fullName?: string;
  phone?: string;
  email?: string;
  isActive?: boolean;
  newPassword?: string;
}

interface DeliveryPartnersProps {
  deliveryPartners: Profile[];
  orders: Order[];
  onToggleActive: (partnerId: string, isActive: boolean) => Promise<void>;
  onAddPartner: (fullName: string, phone: string, password?: string, email?: string) => Promise<void>;
  onUpdatePartner: (partnerId: string, updates: DeliveryPartnerUpdateInput) => Promise<void>;
  isLoading: boolean;
}

const INDIAN_MOBILE_REGEX = /^(\+91|91|0)?[6-9]\d{9}$/;

export const DeliveryPartners: React.FC<DeliveryPartnersProps> = ({
  deliveryPartners,
  orders,
  onToggleActive,
  onAddPartner,
  onUpdatePartner,
  isLoading,
}) => {
  // Add modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('FreshKart@123');
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Edit modal state
  const [editingPartner, setEditingPartner] = useState<Profile | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [editPassword, setEditPassword] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = fullName.trim();
    const cleanDigits = phone.trim().replace(/[\s-]/g, '');
    const trimmedEmail = email.trim().toLowerCase();

    if (!trimmedName || !cleanDigits) {
      setError('Please provide full name and mobile number.');
      return;
    }

    if (!INDIAN_MOBILE_REGEX.test(cleanDigits)) {
      setError('Please enter a valid 10-digit Indian mobile number (e.g. 9876543210 or +919876543210).');
      return;
    }

    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address or leave it blank.');
      return;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      await onAddPartner(trimmedName, cleanDigits, password, trimmedEmail || undefined);
      const loginHint = trimmedEmail ? `${cleanDigits} or ${trimmedEmail}` : cleanDigits;
      setSuccessMsg(
        `Delivery partner "${trimmedName}" registered! Rider can sign in at http://localhost:3001 using ${loginHint} and the assigned password.`
      );
      setFullName('');
      setPhone('');
      setEmail('');
      setPassword('FreshKart@123');
      setModalOpen(false);
      setTimeout(() => setSuccessMsg(null), 9000);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to register partner');
    } finally {
      setIsSubmitting(false);
    }
  };

  const openEditModal = (dp: Profile) => {
    setEditingPartner(dp);
    setEditName(dp.full_name || '');
    setEditPhone((dp.phone_number || '').replace(/^\+91/, ''));
    setEditEmail(dp.email || '');
    setEditActive(dp.is_active);
    setEditPassword('');
    setEditError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPartner) return;

    const trimmedName = editName.trim();
    const cleanDigits = editPhone.trim().replace(/[\s-]/g, '');
    const trimmedEmail = editEmail.trim().toLowerCase();

    if (!trimmedName) {
      setEditError('Full name is required.');
      return;
    }
    if (!INDIAN_MOBILE_REGEX.test(cleanDigits)) {
      setEditError('Please enter a valid 10-digit Indian mobile number.');
      return;
    }
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setEditError('Please enter a valid email address or leave blank.');
      return;
    }
    if (editPassword && editPassword.length < 6) {
      setEditError('New password must be at least 6 characters long.');
      return;
    }

    setEditError(null);
    setIsUpdating(true);
    try {
      await onUpdatePartner(editingPartner.id, {
        fullName: trimmedName,
        phone: cleanDigits,
        email: trimmedEmail,
        isActive: editActive,
        newPassword: editPassword || undefined,
      });
      setSuccessMsg(
        `Updated delivery partner "${trimmedName}"${editPassword ? ' (password reset completed)' : ''}.`
      );
      setEditingPartner(null);
      setTimeout(() => setSuccessMsg(null), 7000);
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : 'Failed to update delivery partner');
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#17251C]">Delivery Partners</h1>
          <p className="text-sm text-gray-500">
            Create, edit, activate/deactivate fleet riders and track assigned orders &amp; COD cash custody.
          </p>
        </div>
        <button
          onClick={() => {
            setModalOpen(true);
            setError(null);
          }}
          className="inline-flex items-center space-x-2 rounded-xl bg-[#168447] px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-[#105C35] transition"
        >
          <UserPlus className="h-4 w-4" />
          <span>Add Delivery Partner</span>
        </button>
      </div>

      {successMsg && (
        <div className="flex items-center space-x-2 rounded-2xl bg-emerald-50 p-4 text-xs font-semibold text-emerald-800 border border-emerald-200">
          <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {isLoading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-[#168447] border-t-transparent" />
        </div>
      ) : deliveryPartners.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-gray-200 bg-white p-12 text-center text-sm text-gray-400">
          No delivery partners registered yet. Add a delivery partner above to start assigning orders.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {deliveryPartners.map((dp) => {
            const activeDeliveries = orders.filter(
              (o) =>
                o.delivery_partner_id === dp.id &&
                (o.status === 'PACKED' || o.status === 'OUT_FOR_DELIVERY')
            ).length;

            const cashHeld = orders
              .filter(
                (o) =>
                  o.delivery_partner_id === dp.id &&
                  o.status === 'DELIVERED' &&
                  o.cod_status === 'HELD_BY_PARTNER'
              )
              .reduce((sum, o) => sum + Number(o.total_amount), 0);

            const loginDisplay = dp.email || (dp.phone_number || '').replace(/^\+91/, '');

            return (
              <div
                key={dp.id}
                className="flex flex-col justify-between rounded-2xl border border-[#E0EFE4] bg-white p-5 shadow-xs hover:shadow-sm transition"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center space-x-3 min-w-0">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EAF7EE] text-[#168447]">
                        <Bike className="h-6 w-6" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#17251C] truncate">{dp.full_name}</p>
                        <p className="text-xs text-gray-500 flex items-center space-x-1 mt-0.5">
                          <Phone className="h-3 w-3 shrink-0" />
                          <span className="truncate">{dp.phone_number || 'No phone recorded'}</span>
                        </p>
                        {dp.email && (
                          <p className="text-[11px] text-gray-500 flex items-center space-x-1 mt-0.5">
                            <Mail className="h-3 w-3 shrink-0" />
                            <span className="truncate">{dp.email}</span>
                          </p>
                        )}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        dp.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-500'
                      }`}
                    >
                      {dp.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </div>

                  <div className="mt-3 rounded-lg bg-gray-50 px-3 py-1.5 text-[11px] text-gray-600 flex items-center space-x-1.5">
                    <KeyRound className="h-3 w-3 text-gray-400 shrink-0" />
                    <span className="truncate">
                      Portal login: <strong className="font-mono text-[#17251C]">{loginDisplay || 'N/A'}</strong>
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-[#F5FAF5] p-3 text-xs">
                    <div>
                      <span className="text-gray-400 font-semibold uppercase text-[10px]">Active Orders</span>
                      <p className="text-base font-bold text-[#17251C] mt-0.5">
                        {activeDeliveries} {activeDeliveries === 1 ? 'order' : 'orders'}
                      </p>
                    </div>
                    <div>
                      <span className="text-gray-400 font-semibold uppercase text-[10px]">Cash Held</span>
                      <p className="text-base font-bold text-blue-700 mt-0.5">
                        ₹{cashHeld.toFixed(2)}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-gray-100 pt-3">
                  <button
                    onClick={() => openEditModal(dp)}
                    className="inline-flex items-center space-x-1 text-xs font-semibold text-[#168447] hover:underline"
                  >
                    <Edit2 className="h-3.5 w-3.5" />
                    <span>Edit / Reset Password</span>
                  </button>
                  <button
                    onClick={() => onToggleActive(dp.id, !dp.is_active)}
                    className={`text-xs font-semibold hover:underline ${
                      dp.is_active ? 'text-amber-600' : 'text-emerald-600'
                    }`}
                  >
                    {dp.is_active ? 'Deactivate' : 'Activate'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Add Delivery Partner */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-[#17251C]">Add Delivery Partner</h3>
            <p className="mt-1 text-xs text-gray-500">
              Creates a secure authentication account linked to a delivery partner profile.
            </p>

            {error && (
              <div className="mt-4 flex items-start space-x-2 rounded-xl bg-red-50 p-3 text-xs text-red-700 border border-red-200">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-500 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleAdd} className="mt-4 space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Rahul Sharma"
                  required
                  className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447]"
                />
              </div>

              <div>
                <label className="block font-semibold text-gray-700 mb-1">10-Digit Mobile Number *</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="e.g. 9876543210 or +919876543210"
                  required
                  className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447]"
                />
              </div>

              <div>
                <label className="block font-semibold text-gray-700 mb-1">Email Address (Optional)</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="e.g. rider@freshkart.in"
                  className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447]"
                />
                <p className="mt-1 text-[11px] text-gray-400">
                  If left blank, rider logs in using their 10-digit mobile number.
                </p>
              </div>

              <div>
                <label className="block font-semibold text-gray-700 mb-1">Temporary Password *</label>
                <input
                  type="text"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="FreshKart@123"
                  required
                  minLength={6}
                  className="w-full rounded-xl border border-gray-200 p-2.5 text-xs font-mono text-[#17251C] outline-none focus:border-[#168447]"
                />
                <p className="mt-1 flex items-center space-x-1 text-[11px] text-gray-400">
                  <Info className="h-3 w-3 shrink-0" />
                  <span>Rider signs in at http://localhost:3001 with mobile/email and this password.</span>
                </p>
              </div>

              <div className="mt-6 flex justify-end space-x-2 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-gray-200 px-4 py-2 font-semibold text-gray-600 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="rounded-xl bg-[#168447] px-5 py-2 font-semibold text-white hover:bg-[#105C35] disabled:opacity-50"
                >
                  {isSubmitting ? 'Registering...' : 'Register Partner'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Delivery Partner / Reset Password */}
      {editingPartner && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-[#17251C]">Edit Delivery Partner</h3>
            <p className="mt-1 text-xs text-gray-500">
              Update partner details, active status, or set a new portal password.
            </p>

            {editError && (
              <div className="mt-4 flex items-start space-x-2 rounded-xl bg-red-50 p-3 text-xs text-red-700 border border-red-200">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-500 mt-0.5" />
                <span>{editError}</span>
              </div>
            )}

            <form onSubmit={handleSaveEdit} className="mt-4 space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  required
                  className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447]"
                />
              </div>

              <div>
                <label className="block font-semibold text-gray-700 mb-1">10-Digit Mobile Number *</label>
                <input
                  type="tel"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  required
                  className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447]"
                />
              </div>

              <div>
                <label className="block font-semibold text-gray-700 mb-1">Email Address (Optional)</label>
                <input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  placeholder="Leave blank to use mobile login"
                  className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447]"
                />
              </div>

              <div>
                <label className="block font-semibold text-gray-700 mb-1">Reset Password (Optional)</label>
                <input
                  type="text"
                  value={editPassword}
                  onChange={(e) => setEditPassword(e.target.value)}
                  placeholder="Leave blank to keep existing password"
                  minLength={6}
                  className="w-full rounded-xl border border-gray-200 p-2.5 text-xs font-mono text-[#17251C] outline-none focus:border-[#168447]"
                />
              </div>

              <label className="flex items-center space-x-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editActive}
                  onChange={(e) => setEditActive(e.target.checked)}
                  className="h-4 w-4 rounded text-[#168447] focus:ring-[#168447]"
                />
                <span className="font-semibold text-[#17251C]">Active (allowed to log in &amp; receive orders)</span>
              </label>

              <div className="mt-6 flex justify-end space-x-2 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setEditingPartner(null)}
                  className="rounded-xl border border-gray-200 px-4 py-2 font-semibold text-gray-600 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUpdating}
                  className="rounded-xl bg-[#168447] px-5 py-2 font-semibold text-white hover:bg-[#105C35] disabled:opacity-50"
                >
                  {isUpdating ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
