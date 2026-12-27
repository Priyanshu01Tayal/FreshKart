import React, { useState, useEffect } from 'react';
import {
  Store,
  Bike,
  Compass,
  DollarSign,
  Phone,
  MapPin,
  CheckCircle,
  AlertCircle,
  Save,
  Calendar,
  Sparkles,
  ShieldCheck,
  User,
  KeyRound
} from 'lucide-react';
import type { Database } from '@freshkart/shared';

type StoreSettings = Database['public']['Tables']['store_settings']['Row'];

interface StoreControlsProps {
  settings: StoreSettings | null;
  onUpdateSettings: (updates: Partial<StoreSettings>) => Promise<void>;
  isLoading: boolean;
}

export const StoreControls: React.FC<StoreControlsProps> = ({
  settings,
  onUpdateSettings,
  isLoading,
}) => {
  const [formData, setFormData] = useState({
    store_name: 'FreshKart',
    owner_name: 'Anil Kumar',
    store_address: 'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh – 247777.',
    latitude: '29.5854896',
    longitude: '77.4168883',
    delivery_radius_km: '10.00',
    is_store_open: true,
    is_delivery_available: true,
    min_order_value: '501.00',
    standard_delivery_fee: '0.00',
    free_delivery_threshold: '501.00',
    free_delivery_km: '5.00',
    per_km_fee_beyond_free_km: '15.00',
    contact_phone: '9027500401',
    serviceable_pincodes: '247777',
    closed_days_of_week: [6] as number[],
    is_festival_season: false,
  });

  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (settings) {
      setFormData({
        store_name: settings.store_name || 'FreshKart',
        owner_name: 'Anil Kumar',
        store_address: settings.store_address || 'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh – 247777.',
        latitude: settings.latitude !== null && settings.latitude !== undefined ? String(settings.latitude) : '29.5854896',
        longitude: settings.longitude !== null && settings.longitude !== undefined ? String(settings.longitude) : '77.4168883',
        delivery_radius_km: String(settings.delivery_radius_km ?? '10.00'),
        is_store_open: settings.is_store_open ?? true,
        is_delivery_available: settings.is_delivery_available ?? true,
        min_order_value: String(settings.min_order_value ?? '501.00'),
        standard_delivery_fee: String(settings.standard_delivery_fee ?? '0.00'),
        free_delivery_threshold: String(settings.free_delivery_threshold ?? '501.00'),
        free_delivery_km: String(settings.free_delivery_km ?? '5.00'),
        per_km_fee_beyond_free_km: String(settings.per_km_fee_beyond_free_km ?? '15.00'),
        contact_phone: settings.contact_phone || '9027500401',
        serviceable_pincodes: settings.serviceable_pincodes && settings.serviceable_pincodes.length > 0
          ? settings.serviceable_pincodes.join(', ')
          : '247777',
        closed_days_of_week: Array.isArray(settings.closed_days_of_week) ? settings.closed_days_of_week : [6],
        is_festival_season: settings.is_festival_season ?? false,
      });
    }
  }, [settings]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setError(null);
    setSaveSuccess(false);

    const radius = parseFloat(formData.delivery_radius_km);
    const minOrder = parseFloat(formData.min_order_value);
    const fee = parseFloat(formData.standard_delivery_fee);
    const freeThresh = parseFloat(formData.free_delivery_threshold);
    const freeKm = parseFloat(formData.free_delivery_km);
    const perKmFee = parseFloat(formData.per_km_fee_beyond_free_km);
    const pincodeArray = formData.serviceable_pincodes
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p.length > 0);

    if (isNaN(radius) || radius <= 0) {
      setError('Delivery radius must be a positive number in kilometers.');
      return;
    }
    if (isNaN(freeKm) || freeKm < 0) {
      setError('Free delivery radius must be zero or a positive number.');
      return;
    }
    if (radius < freeKm) {
      setError('Maximum delivery radius cannot be less than the free delivery radius (5 km).');
      return;
    }
    if (radius > 10.0) {
      setError('Maximum delivery radius cannot exceed 10.00 km (strictly enforced by store policy).');
      return;
    }
    if (isNaN(perKmFee) || perKmFee < 0) {
      setError('Per-km delivery fee must be zero or a positive amount.');
      return;
    }
    if (isNaN(minOrder) || minOrder < 0) {
      setError('Minimum order value must be zero or a positive amount.');
      return;
    }
    if (minOrder < 501.0) {
      setError('Minimum order value cannot be less than ₹501 (confirmed FreshKart business policy).');
      return;
    }

    if (pincodeArray.length === 0) {
      setError('At least one serviceable PIN code must be specified (e.g. 247777).');
      return;
    }
    const pinRegex = /^\d{6}$/;
    for (const pin of pincodeArray) {
      if (!pinRegex.test(pin)) {
        setError(`Invalid postal PIN code: "${pin}". All serviceable PIN codes must be 6-digit numbers (e.g. 247777).`);
        return;
      }
    }

    // Latitude & Longitude validation
    let parsedLat: number | null = null;
    let parsedLon: number | null = null;
    if (formData.latitude.trim() !== '') {
      parsedLat = parseFloat(formData.latitude);
      if (isNaN(parsedLat) || parsedLat < -90 || parsedLat > 90) {
        setError('Latitude must be a valid coordinate between -90 and 90.');
        return;
      }
    }
    if (formData.longitude.trim() !== '') {
      parsedLon = parseFloat(formData.longitude);
      if (isNaN(parsedLon) || parsedLon < -180 || parsedLon > 180) {
        setError('Longitude must be a valid coordinate between -180 and 180.');
        return;
      }
    }

    // Validate Indian mobile number format if phone is provided
    const trimmedPhone = formData.contact_phone.trim();
    let sanitizedPhone: string | null = null;
    if (trimmedPhone !== '') {
      const cleanedDigits = trimmedPhone.replace(/[\s-]/g, '');
      const indianMobileRegex = /^(\+91|0)?[6-9]\d{9}$/;
      if (!indianMobileRegex.test(cleanedDigits)) {
        setError('Store dispatch phone must be a valid 10-digit Indian mobile number (e.g. 9027500401 or +919027500401).');
        return;
      }
      sanitizedPhone = cleanedDigits;
    }

    // Safety checks: Prevent enabling live ordering while mandatory configuration is incomplete
    if (formData.is_store_open) {
      if (parsedLat === null || parsedLon === null) {
        setError('Safety Check: Physical store coordinates (Latitude & Longitude) must be provided before opening the store for live orders.');
        return;
      }
      if (!sanitizedPhone) {
        setError('Safety Check: Store dispatch contact phone must be configured before opening the store for live orders.');
        return;
      }
    }

    setIsSaving(true);
    try {
      await onUpdateSettings({
        store_name: formData.store_name.trim(),
        store_address: formData.store_address.trim(),
        latitude: parsedLat,
        longitude: parsedLon,
        delivery_radius_km: radius,
        is_store_open: formData.is_store_open,
        is_delivery_available: formData.is_delivery_available,
        min_order_value: minOrder,
        standard_delivery_fee: fee,
        free_delivery_threshold: freeThresh,
        free_delivery_km: freeKm,
        per_km_fee_beyond_free_km: perKmFee,
        contact_phone: sanitizedPhone,
        serviceable_pincodes: pincodeArray,
        closed_days_of_week: formData.closed_days_of_week,
        is_festival_season: formData.is_festival_season,
      });
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 4000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update store settings';
      setError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading && !settings) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-[#168447] border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#17251C]">Store & Dispatch Settings</h1>
        <p className="text-sm text-gray-500">
          Configure operating hours, weekly schedule, delivery fee tiers, and serviceable PIN codes.
        </p>
      </div>

      {saveSuccess && (
        <div className="flex items-center space-x-2 rounded-2xl bg-emerald-50 p-4 text-xs font-semibold text-emerald-800 border border-emerald-200">
          <CheckCircle className="h-5 w-5 text-emerald-600 shrink-0" />
          <span>Store dispatch configuration successfully saved and updated across all clients!</span>
        </div>
      )}

      {error && (
        <div className="flex items-start space-x-2 rounded-2xl bg-red-50 p-4 text-xs text-red-700 border border-red-200">
          <AlertCircle className="h-5 w-5 text-red-500 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Store & Owner Details Card */}
        <div className="rounded-2xl border border-[#E0EFE4] bg-white p-6 shadow-xs space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-wider text-gray-500 flex items-center space-x-2">
            <Store className="h-4 w-4 text-[#168447]" />
            <span>Store & Owner Details</span>
          </h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Store Name</label>
              <input
                type="text"
                value={formData.store_name}
                onChange={(e) => setFormData({ ...formData, store_name: e.target.value })}
                required
                disabled={isSaving}
                className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447] disabled:bg-gray-100 disabled:cursor-not-allowed"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Store Owner / Proprietor</label>
              <div className="flex items-center space-x-2 rounded-xl border border-gray-200 bg-gray-50/70 p-2.5 text-xs text-[#17251C]">
                <User className="h-4 w-4 text-gray-400" />
                <span className="font-semibold">{formData.owner_name}</span>
                <span className="text-[11px] text-gray-400 ml-auto">(Confirmed)</span>
              </div>
            </div>
          </div>
        </div>

        {/* Master Toggles: Store Status & Delivery Availability */}
        <div className="rounded-2xl border border-[#E0EFE4] bg-white p-6 shadow-xs space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-wider text-gray-500">
            Realtime Operational Switches
          </h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Store Open / Closed Toggle */}
            <div
              className={`flex items-center justify-between rounded-xl border p-4 transition ${
                formData.is_store_open
                  ? 'border-emerald-200 bg-[#EAF7EE]/50'
                  : 'border-red-200 bg-red-50/50'
              }`}
            >
              <div className="flex items-center space-x-3">
                <Store
                  className={`h-5 w-5 ${
                    formData.is_store_open ? 'text-[#168447]' : 'text-red-600'
                  }`}
                />
                <div>
                  <p className="text-xs font-bold text-[#17251C]">Store Status</p>
                  <p className="text-[11px] text-gray-500">
                    {formData.is_store_open
                      ? 'Accepting live customer orders'
                      : 'Store closed; customer ordering paused'}
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={formData.is_store_open}
                onChange={(e) => setFormData({ ...formData, is_store_open: e.target.checked })}
                disabled={isSaving}
                className="h-5 w-5 rounded text-[#168447] focus:ring-[#168447] disabled:opacity-50"
              />
            </div>

            {/* Delivery Availability Toggle */}
            <div
              className={`flex items-center justify-between rounded-xl border p-4 transition ${
                formData.is_delivery_available
                  ? 'border-blue-200 bg-blue-50/50'
                  : 'border-amber-200 bg-amber-50/50'
              }`}
            >
              <div className="flex items-center space-x-3">
                <Bike
                  className={`h-5 w-5 ${
                    formData.is_delivery_available ? 'text-blue-600' : 'text-amber-600'
                  }`}
                />
                <div>
                  <p className="text-xs font-bold text-[#17251C]">Delivery Service</p>
                  <p className="text-[11px] text-gray-500">
                    {formData.is_delivery_available
                      ? 'Accepting delivery orders'
                      : 'Delivery temporarily paused'}
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={formData.is_delivery_available}
                onChange={(e) => setFormData({ ...formData, is_delivery_available: e.target.checked })}
                disabled={isSaving}
                className="h-5 w-5 rounded text-blue-600 focus:ring-blue-600 disabled:opacity-50"
              />
            </div>
          </div>
        </div>

        {/* Weekly Schedule & Festival Season Override Card */}
        <div className="rounded-2xl border border-[#E0EFE4] bg-white p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wider text-gray-500 flex items-center space-x-2">
              <Calendar className="h-4 w-4 text-[#168447]" />
              <span>Weekly Schedule & Festival Season Mode</span>
            </h2>
            <span className="text-[11px] px-2.5 py-1 rounded-full font-medium bg-[#EAF7EE] text-[#168447]">
              Timezone: Asia/Kolkata (IST)
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Configurable Weekly Holidays */}
            <div className="rounded-xl border border-gray-200 bg-gray-50/60 p-4">
              <p className="text-xs font-bold text-[#17251C] mb-2">Weekly Closed Days (Holiday)</p>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { iso: 7, label: 'Sun' },
                  { iso: 1, label: 'Mon' },
                  { iso: 2, label: 'Tue' },
                  { iso: 3, label: 'Wed' },
                  { iso: 4, label: 'Thu' },
                  { iso: 5, label: 'Fri' },
                  { iso: 6, label: 'Sat' },
                ].map((d) => {
                  const isClosed = formData.closed_days_of_week.includes(d.iso);
                  return (
                    <button
                      key={d.iso}
                      type="button"
                      disabled={isSaving}
                      onClick={() => {
                        setFormData((prev) => ({
                          ...prev,
                          closed_days_of_week: isClosed
                            ? prev.closed_days_of_week.filter((x) => x !== d.iso)
                            : [...prev.closed_days_of_week, d.iso].sort((a, b) => a - b),
                        }));
                      }}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                        isClosed
                          ? 'border-red-300 bg-red-100 text-red-700'
                          : 'border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50'
                      }`}
                    >
                      {d.label} {isClosed ? '(Off)' : '(Open)'}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[10px] text-gray-500">
                Default: Saturday closed normally, Sunday–Friday open. Festival Mode overrides weekly holidays.
              </p>
            </div>

            {/* Festival Season Mode Override Switch */}
            <div
              className={`flex items-center justify-between rounded-xl border p-4 transition ${
                formData.is_festival_season
                  ? 'border-amber-300 bg-amber-50/70'
                  : 'border-gray-200 bg-white'
              }`}
            >
              <div className="flex items-center space-x-3">
                <Sparkles
                  className={`h-5 w-5 ${
                    formData.is_festival_season ? 'text-amber-600' : 'text-gray-400'
                  }`}
                />
                <div>
                  <p className="text-xs font-bold text-[#17251C]">Festival Season Mode</p>
                  <p className="text-[11px] text-gray-500">
                    {formData.is_festival_season
                      ? 'ACTIVE: Open all 7 days (Saturday closure bypassed)'
                      : 'Inactive: Standard Saturday closure in effect'}
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={formData.is_festival_season}
                onChange={(e) => setFormData({ ...formData, is_festival_season: e.target.checked })}
                disabled={isSaving}
                className="h-5 w-5 rounded text-amber-600 focus:ring-amber-500 disabled:opacity-50"
              />
            </div>
          </div>
        </div>

        {/* Pricing, Checkout Rules & Distance-Based Delivery Fee */}
        <div className="rounded-2xl border border-[#E0EFE4] bg-white p-6 shadow-xs space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-wider text-gray-500">
            Checkout Limits & Tiered Delivery Pricing
          </h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Minimum Order Amount (₹)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                value={formData.min_order_value}
                onChange={(e) => setFormData({ ...formData, min_order_value: e.target.value })}
                required
                disabled={isSaving}
                className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447] disabled:bg-gray-100 disabled:cursor-not-allowed"
              />
              <p className="mt-1 text-[11px] text-gray-400">Cart subtotal must be at least ₹501 to place order.</p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Free Delivery Distance (km)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={formData.free_delivery_km}
                onChange={(e) => setFormData({ ...formData, free_delivery_km: e.target.value })}
                required
                disabled={isSaving}
                className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447] disabled:bg-gray-100 disabled:cursor-not-allowed"
              />
              <p className="mt-1 text-[11px] text-gray-400">Orders within this distance receive free delivery.</p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Fee Beyond Free Distance (₹ / started km)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                value={formData.per_km_fee_beyond_free_km}
                onChange={(e) => setFormData({ ...formData, per_km_fee_beyond_free_km: e.target.value })}
                required
                disabled={isSaving}
                className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447] disabled:bg-gray-100 disabled:cursor-not-allowed"
              />
              <p className="mt-1 text-[11px] text-gray-400">Calculated as CEIL(distance - 5.0) × ₹15 (Max ₹75 at 10.0 km).</p>
            </div>
          </div>

          <div className="border-t border-gray-100 pt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Maximum Delivery Radius (Kilometers)
              </label>
              <input
                type="number"
                step="0.5"
                min="5"
                max="10"
                value={formData.delivery_radius_km}
                onChange={(e) => setFormData({ ...formData, delivery_radius_km: e.target.value })}
                required
                disabled={isSaving}
                className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447] disabled:bg-gray-100 disabled:cursor-not-allowed"
              />
              <p className="mt-1 text-[11px] text-gray-400">
                Outer boundary (Strict ceiling: 10.00 km). Orders beyond this radius are rejected. Must be between 5.0 km and 10.0 km.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Store Dispatch Phone Number
              </label>
              <input
                type="tel"
                placeholder="e.g. 9027500401"
                value={formData.contact_phone}
                onChange={(e) => setFormData({ ...formData, contact_phone: e.target.value })}
                disabled={isSaving}
                className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447] disabled:bg-gray-100 disabled:cursor-not-allowed"
              />
              <p className="mt-1 text-[11px] text-gray-400">Official store contact for dispatch and rider coordination.</p>
            </div>
          </div>

          <div className="border-t border-gray-100 pt-4">
            <label className="block text-xs font-semibold text-gray-700 mb-1">
              Serviceable Delivery PIN Codes (Comma Separated)
            </label>
            <input
              type="text"
              value={formData.serviceable_pincodes}
              onChange={(e) => setFormData({ ...formData, serviceable_pincodes: e.target.value })}
              placeholder="e.g. 247777"
              disabled={isSaving}
              className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447] disabled:bg-gray-100 disabled:cursor-not-allowed"
            />
            <p className="mt-1 text-[11px] text-gray-400">
              Only addresses within these postal codes are serviceable (Thana Bhawan: 247777).
            </p>
          </div>
        </div>

        {/* Hub Location Coordinates */}
        <div className="rounded-2xl border border-[#E0EFE4] bg-white p-6 shadow-xs space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-wider text-gray-500">
            Dark Store Physical Location (Hub Coordinates)
          </h2>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">Store Address</label>
            <input
              type="text"
              value={formData.store_address}
              onChange={(e) => setFormData({ ...formData, store_address: e.target.value })}
              required
              disabled={isSaving}
              className="w-full rounded-xl border border-gray-200 p-2.5 text-xs text-[#17251C] outline-none focus:border-[#168447] disabled:bg-gray-100 disabled:cursor-not-allowed"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Hub Latitude</label>
              <input
                type="text"
                placeholder="Leave blank until verified (e.g. 29.5854896)"
                value={formData.latitude}
                onChange={(e) => setFormData({ ...formData, latitude: e.target.value })}
                disabled={isSaving}
                className="w-full rounded-xl border border-gray-200 p-2.5 text-xs font-mono text-[#17251C] outline-none focus:border-[#168447] disabled:bg-gray-100 disabled:cursor-not-allowed"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Hub Longitude</label>
              <input
                type="text"
                placeholder="Leave blank until verified (e.g. 77.4168883)"
                value={formData.longitude}
                onChange={(e) => setFormData({ ...formData, longitude: e.target.value })}
                disabled={isSaving}
                className="w-full rounded-xl border border-gray-200 p-2.5 text-xs font-mono text-[#17251C] outline-none focus:border-[#168447] disabled:bg-gray-100 disabled:cursor-not-allowed"
              />
            </div>
          </div>
          <p className="text-[11px] text-amber-700 bg-amber-50 p-3 rounded-xl border border-amber-200">
            Note: Store ordering remains safely paused until verified physical coordinates are saved. Do not enter guessed coordinates.
          </p>
        </div>

        {/* GPS Distance & Serviceability Policy Card */}
        <div className="rounded-2xl border border-[#E0EFE4] bg-white p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wider text-gray-500 flex items-center space-x-2">
              <ShieldCheck className="h-4 w-4 text-[#168447]" />
              <span>Automatic GPS Checkout &amp; Distance Pricing Policy</span>
            </h2>
            <span className="text-[11px] px-2.5 py-1 rounded-full font-semibold bg-emerald-100 text-emerald-800">
              Zero Paid Geocoding APIs
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-gray-200 bg-gray-50/60 p-4 space-y-1.5">
              <p className="text-xs font-bold text-[#17251C]">Customer GPS Capture</p>
              <p className="text-[11px] text-gray-500">
                During checkout, the mobile app automatically captures foreground GPS coordinates (lat/lon + accuracy). An immutable address snapshot is saved with every order for Google Maps &amp; WhatsApp dispatch.
              </p>
            </div>

            <div className="rounded-xl border border-gray-200 bg-gray-50/60 p-4 space-y-1.5">
              <p className="text-xs font-bold text-[#17251C] flex items-center space-x-1.5">
                <CheckCircle className="h-3.5 w-3.5 text-emerald-600" />
                <span>Server-Authoritative Distance &amp; Fee</span>
              </p>
              <p className="text-[11px] text-gray-500">
                Orders are validated server-side via Haversine distance from Thana Bhawan: free up to {formData.free_delivery_km} km, ₹{formData.per_km_fee_beyond_free_km} per started km beyond, max {formData.delivery_radius_km} km radius. No manual pre-approval blocks checkout.
              </p>
            </div>
          </div>
        </div>

        {/* Submit */}
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex items-center space-x-2 rounded-xl bg-[#168447] px-6 py-3 text-xs font-bold text-white shadow-sm hover:bg-[#105C35] disabled:opacity-50 disabled:cursor-not-allowed transition"
          >
            {isSaving ? (
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            <span>{isSaving ? 'Saving Configuration...' : 'Save Store Controls'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
