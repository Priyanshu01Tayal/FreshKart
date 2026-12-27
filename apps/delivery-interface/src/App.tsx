import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Bike,
  Package,
  Phone,
  MapPin,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Coins,
  LogOut,
  RefreshCw,
  Power,
  Navigation,
  ChevronRight,
  ShieldCheck,
  User,
  Clock
} from 'lucide-react';
import { supabase, isSupabaseConfigured } from './lib/supabase';
import type { Database } from '@freshkart/shared';

type Order = Database['public']['Tables']['orders']['Row'];
type Profile = Database['public']['Tables']['profiles']['Row'];

export default function App() {
  const [session, setSession] = useState<any>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  // Login form state
  const [emailOrPhone, setEmailOrPhone] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Partner order state
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [activeTab, setActiveTab] = useState<'ACTIVE' | 'CASH_HISTORY'>('ACTIVE');
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Check auth session on startup
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session: currentSession } }) => {
      setSession(currentSession);
      if (currentSession?.user) {
        fetchProfile(currentSession.user.id);
      } else {
        setIsAuthLoading(false);
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, currentSession) => {
      setSession(currentSession);
      if (currentSession?.user) {
        fetchProfile(currentSession.user.id);
      } else {
        setProfile(null);
        setOrders([]);
        setIsAuthLoading(false);
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  const fetchProfile = async (userId: string) => {
    try {
      setIsAuthLoading(true);
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single();

      if (error) {
        throw new Error(error.message);
      }

      // Authorization guard: strictly enforce active delivery_partner role
      if (data.role !== 'delivery_partner') {
        await supabase.auth.signOut();
        setLoginError('Access Denied: This portal is exclusively for authorized FreshKart delivery fleet partners.');
        setProfile(null);
        return;
      }

      if (!data.is_active) {
        await supabase.auth.signOut();
        setLoginError('Your delivery partner account is currently inactive. Please contact the store administrator.');
        setProfile(null);
        return;
      }

      setProfile(data);
    } catch (err: any) {
      setLoginError(err.message || 'Failed to verify partner profile');
      setProfile(null);
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setIsLoggingIn(true);

    try {
      // Normalize mobile (+91, 91, 0, spaces, hyphens) or email
      const trimmedInput = emailOrPhone.trim();
      const isEmail = trimmedInput.includes('@');
      let authCredential: string;

      if (isEmail) {
        authCredential = trimmedInput.toLowerCase();
      } else {
        const digits = trimmedInput.replace(/\D/g, '');
        let tenDigits = digits;
        if (digits.length === 12 && digits.startsWith('91')) {
          tenDigits = digits.slice(2);
        } else if (digits.length === 11 && digits.startsWith('0')) {
          tenDigits = digits.slice(1);
        }
        if (!/^[6-9]\d{9}$/.test(tenDigits)) {
          throw new Error('Enter a valid 10-digit Indian mobile number or registered email address.');
        }
        authCredential = `${tenDigits}@freshkart.local`;
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email: authCredential,
        password: password,
      });

      if (error) {
        throw new Error(error.message);
      }

      if (data.user) {
        await fetchProfile(data.user.id);
      }
    } catch (err: any) {
      setLoginError(err.message || 'Login failed. Please verify your credentials.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
  };

  // Fetch orders assigned to this partner
  const fetchOrders = useCallback(async () => {
    if (!profile) return;
    try {
      setIsLoadingOrders(true);
      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .eq('delivery_partner_id', profile.id)
        .order('placed_at', { ascending: false });

      if (error) {
        throw new Error(error.message);
      }

      setOrders(data || []);
    } catch (err: any) {
      setFeedbackMessage({ type: 'error', text: err.message || 'Failed to fetch assigned orders' });
    } finally {
      setIsLoadingOrders(false);
    }
  }, [profile]);

  useEffect(() => {
    if (profile) {
      fetchOrders();

      // Realtime subscription for assigned orders
      const channel = supabase
        .channel(`partner-orders-${profile.id}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'orders',
            filter: `delivery_partner_id=eq.${profile.id}`,
          },
          () => {
            fetchOrders();
          }
        )
        .subscribe();

      return () => {
        supabase.removeChannel(channel);
      };
    }
  }, [profile, fetchOrders]);

  // Order step 1: Rider accepts assigned PACKED order
  const handleAcceptOrder = async (orderId: string) => {
    try {
      setActionLoadingId(orderId);
      setFeedbackMessage(null);

      const { error } = await supabase.rpc('partner_accept_order', {
        p_order_id: orderId,
      });

      if (error) {
        throw new Error(error.message);
      }

      setFeedbackMessage({ type: 'success', text: 'Order accepted! Confirm pickup when you leave the store.' });
      await fetchOrders();
    } catch (err: any) {
      setFeedbackMessage({ type: 'error', text: err.message || 'Failed to accept order' });
    } finally {
      setActionLoadingId(null);
    }
  };

  // Order step 2: Confirm pickup & start delivery (PACKED -> OUT_FOR_DELIVERY)
  const handleStartDelivery = async (orderId: string) => {
    try {
      setActionLoadingId(orderId);
      setFeedbackMessage(null);

      const { error } = await supabase
        .from('orders')
        .update({
          status: 'OUT_FOR_DELIVERY',
          updated_at: new Date().toISOString(),
        })
        .eq('id', orderId);

      if (error) {
        throw new Error(error.message);
      }

      setFeedbackMessage({ type: 'success', text: 'Order marked as Out for Delivery!' });
      await fetchOrders();
    } catch (err: any) {
      setFeedbackMessage({ type: 'error', text: err.message || 'Failed to update order status' });
    } finally {
      setActionLoadingId(null);
    }
  };

  // Order transition: Complete delivery & Collect cash (OUT_FOR_DELIVERY -> DELIVERED)
  const handleCompleteDelivery = async (orderId: string, orderTotal: number) => {
    const confirmed = window.confirm(
      `Confirm Delivery Completion:\n\nDid you collect ₹${orderTotal.toFixed(2)} in physical cash from the customer?`
    );
    if (!confirmed) return;

    try {
      setActionLoadingId(orderId);
      setFeedbackMessage(null);

      const { error } = await supabase
        .from('orders')
        .update({
          status: 'DELIVERED',
          delivered_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', orderId);

      if (error) {
        throw new Error(error.message);
      }

      setFeedbackMessage({
        type: 'success',
        text: `Delivery completed! ₹${orderTotal.toFixed(2)} cash recorded in your custody.`,
      });
      await fetchOrders();
    } catch (err: any) {
      setFeedbackMessage({ type: 'error', text: err.message || 'Failed to complete delivery' });
    } finally {
      setActionLoadingId(null);
    }
  };

  // Filtered lists
  const activeOrders = useMemo(() => {
    return orders.filter((o) => o.status === 'PACKED' || o.status === 'OUT_FOR_DELIVERY');
  }, [orders]);

  const deliveredOrders = useMemo(() => {
    return orders.filter((o) => o.status === 'DELIVERED');
  }, [orders]);

  // Total cash currently in partner's custody
  const totalHeldCash = useMemo(() => {
    return deliveredOrders
      .filter((o) => o.cod_status === 'HELD_BY_PARTNER')
      .reduce((sum, o) => sum + (o.cod_collected_amount || o.total_amount), 0);
  }, [deliveredOrders]);

  if (isAuthLoading) {
    return (
      <div className="min-h-screen bg-[#F5FAF5] flex items-center justify-center p-4">
        <div className="flex flex-col items-center space-y-3">
          <div className="h-10 w-10 border-4 border-[#168447] border-t-transparent rounded-full animate-spin"></div>
          <p className="text-sm font-medium text-gray-600">Verifying Fleet Credentials...</p>
        </div>
      </div>
    );
  }

  // Not logged in or not a delivery partner
  if (!session || !profile) {
    return (
      <div className="min-h-screen bg-[#F5FAF5] flex flex-col justify-center items-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-gray-100 p-6 space-y-6">
          <div className="text-center space-y-2">
            <div className="inline-flex items-center justify-center h-14 w-14 rounded-2xl bg-[#EAF7EE] text-[#168447]">
              <Bike className="h-8 w-8" />
            </div>
            <h1 className="text-2xl font-bold text-[#17251C]">FreshKart Fleet</h1>
            <p className="text-xs text-gray-500">Delivery Partner Dispatch Portal · Thana Bhawan</p>
          </div>

          {loginError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl flex items-start space-x-2 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{loginError}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1">
                Partner Mobile or Email
              </label>
              <input
                type="text"
                value={emailOrPhone}
                onChange={(e) => setEmailOrPhone(e.target.value)}
                placeholder="e.g. 9876543210 or partner@freshkart.in"
                required
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#168447]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1">
                Password
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#168447]"
              />
            </div>

            <button
              type="submit"
              disabled={isLoggingIn}
              className="w-full py-3 px-4 rounded-xl bg-[#168447] text-white font-semibold text-sm hover:bg-[#105C35] transition flex items-center justify-center space-x-2 disabled:opacity-50"
            >
              {isLoggingIn ? (
                <>
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  <span>Signing In...</span>
                </>
              ) : (
                <>
                  <Bike className="h-4 w-4" />
                  <span>Sign In as Rider</span>
                </>
              )}
            </button>
          </form>

          <div className="pt-2 text-center text-xs text-gray-400">
            FreshKart Grocery Delivery · Authorized Personnel Only
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F5FAF5] flex flex-col">
      {/* Top Header */}
      <header className="bg-white border-b border-gray-100 sticky top-0 z-20">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="h-10 w-10 rounded-xl bg-[#EAF7EE] text-[#168447] flex items-center justify-center">
              <Bike className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center space-x-1.5">
                <h1 className="text-sm font-bold text-[#17251C]">{profile.full_name || 'Delivery Partner'}</h1>
                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-[#EAF7EE] text-[#168447]">
                  Active Rider
                </span>
              </div>
              <p className="text-[11px] text-gray-500">{profile.phone_number || 'Thana Bhawan Fleet'}</p>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <button
              onClick={fetchOrders}
              disabled={isLoadingOrders}
              className="p-2 rounded-xl text-gray-500 hover:bg-gray-100 transition"
              title="Refresh Orders"
            >
              <RefreshCw className={`h-4 w-4 ${isLoadingOrders ? 'animate-spin text-[#168447]' : ''}`} />
            </button>
            <button
              onClick={handleLogout}
              className="p-2 rounded-xl text-red-500 hover:bg-red-50 transition"
              title="Sign Out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="max-w-2xl mx-auto px-4 flex border-t border-gray-100">
          <button
            onClick={() => setActiveTab('ACTIVE')}
            className={`flex-1 py-3 text-xs font-semibold border-b-2 transition flex items-center justify-center space-x-2 ${
              activeTab === 'ACTIVE'
                ? 'border-[#168447] text-[#168447]'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            <Package className="h-4 w-4" />
            <span>Active Runs ({activeOrders.length})</span>
          </button>
          <button
            onClick={() => setActiveTab('CASH_HISTORY')}
            className={`flex-1 py-3 text-xs font-semibold border-b-2 transition flex items-center justify-center space-x-2 ${
              activeTab === 'CASH_HISTORY'
                ? 'border-[#168447] text-[#168447]'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            <Coins className="h-4 w-4" />
            <span>Cash Held (₹{totalHeldCash.toFixed(2)})</span>
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-2xl w-full mx-auto p-4 space-y-4">
        {feedbackMessage && (
          <div
            className={`p-3 rounded-xl border text-xs flex items-center justify-between ${
              feedbackMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <span>{feedbackMessage.text}</span>
            <button onClick={() => setFeedbackMessage(null)} className="ml-2 font-bold text-gray-400 hover:text-gray-600">
              ×
            </button>
          </div>
        )}

        {/* Tab 1: Active Orders */}
        {activeTab === 'ACTIVE' && (
          <div className="space-y-4">
            {activeOrders.length === 0 ? (
              <div className="bg-white rounded-2xl border border-gray-100 p-8 text-center space-y-3">
                <div className="h-12 w-12 rounded-full bg-[#EAF7EE] text-[#168447] mx-auto flex items-center justify-center">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <h3 className="text-base font-bold text-[#17251C]">All Caught Up!</h3>
                <p className="text-xs text-gray-500 max-w-xs mx-auto">
                  You have no pending deliveries right now. New dispatch assignments will appear here automatically.
                </p>
                <button
                  onClick={fetchOrders}
                  className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-gray-100 text-gray-700 text-xs font-semibold hover:bg-gray-200"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Check for New Runs</span>
                </button>
              </div>
            ) : (
              activeOrders.map((order) => {
                const snapshot = (order.delivery_address as any) || {};
                const recipientName = snapshot.recipient_name || 'Customer';
                const recipientPhone = snapshot.phone || '';
                const addressLine = `${snapshot.address_line1 || ''} ${snapshot.address_line2 || ''}`.trim();
                const landmark = snapshot.landmark || '';
                const pincode = snapshot.pincode || '';
                const lat = snapshot.latitude !== undefined && snapshot.latitude !== null ? Number(snapshot.latitude) : null;
                const lon = snapshot.longitude !== undefined && snapshot.longitude !== null ? Number(snapshot.longitude) : null;
                const mapsUrl = lat !== null && lon !== null && !isNaN(lat) && !isNaN(lon)
                  ? `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`
                  : null;
                const distanceKm = order.distance_km ?? snapshot.distance_km ?? snapshot.verified_distance_km;
                const isAccepted = Boolean(order.partner_accepted_at);

                const isPacked = order.status === 'PACKED';
                const isOutForDelivery = order.status === 'OUT_FOR_DELIVERY';
                const isProcessing = actionLoadingId === order.id;

                return (
                  <div key={order.id} className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 space-y-4">
                    {/* Order Top Bar */}
                    <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                      <div>
                        <span className="text-xs font-mono font-bold text-[#17251C]">{order.order_number}</span>
                        <div className="flex items-center space-x-2 text-[11px] text-gray-500 mt-0.5">
                          <Clock className="h-3 w-3" />
                          <span>Placed: {new Date(order.placed_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                      </div>

                      <span
                        className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-bold ${
                          isPacked
                            ? isAccepted
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800 animate-pulse'
                        }`}
                      >
                        {isPacked
                          ? isAccepted
                            ? 'ACCEPTED · READY FOR PICKUP'
                            : 'ASSIGNED · ACCEPT ORDER'
                          : 'OUT FOR DELIVERY'}
                      </span>
                    </div>

                    {/* Customer & Address Details */}
                    <div className="bg-[#F5FAF5] rounded-xl p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2">
                          <User className="h-4 w-4 text-[#168447]" />
                          <span className="text-xs font-bold text-[#17251C]">{recipientName}</span>
                        </div>
                        {recipientPhone && (
                          <a
                            href={`tel:${recipientPhone}`}
                            className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 shadow-sm"
                          >
                            <Phone className="h-3 w-3" />
                            <span>Call {recipientPhone}</span>
                          </a>
                        )}
                      </div>

                      <div className="text-xs text-gray-700 space-y-0.5 pt-1">
                        <div className="flex items-start space-x-1.5">
                          <MapPin className="h-3.5 w-3.5 text-[#168447] shrink-0 mt-0.5" />
                          <div>
                            <p className="font-medium text-[#17251C]">{addressLine || 'Address details in order'}</p>
                            {landmark && <p className="text-gray-500 text-[11px]">Landmark: {landmark}</p>}
                            <p className="text-gray-500 text-[11px]">PIN: {pincode} {distanceKm ? `· ${distanceKm} km from store` : ''}</p>
                          </div>
                        </div>
                      </div>

                      {mapsUrl && (
                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2 inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200 text-[#105C35] text-xs font-semibold hover:bg-emerald-50"
                        >
                          <Navigation className="h-3.5 w-3.5" />
                          <span>Open Customer Pin in Google Maps</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}

                      {order.customer_notes && (
                        <div className="mt-2 p-2 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-800">
                          <span className="font-bold">Customer Note:</span> {order.customer_notes}
                        </div>
                      )}
                    </div>

                    {/* COD Payment Highlight */}
                    <div className="bg-[#EAF7EE] border border-emerald-200 rounded-xl p-3 flex items-center justify-between">
                      <div className="flex items-center space-x-2">
                        <Coins className="h-5 w-5 text-[#168447]" />
                        <div>
                          <p className="text-[11px] font-semibold text-emerald-800 uppercase tracking-wider">
                            Cash to Collect (COD)
                          </p>
                          <p className="text-xs text-emerald-700">Subtotal ₹{order.subtotal} + Delivery ₹{order.delivery_fee}</p>
                        </div>
                      </div>
                      <span className="text-xl font-extrabold text-[#168447]">₹{order.total_amount.toFixed(2)}</span>
                    </div>

                    {/* Action Dispatch Buttons */}
                    <div className="space-y-2">
                      {isPacked && !isAccepted && (
                        <button
                          onClick={() => handleAcceptOrder(order.id)}
                          disabled={isProcessing}
                          className="w-full py-3 px-4 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 transition shadow flex items-center justify-center space-x-2 disabled:opacity-50"
                        >
                          {isProcessing ? (
                            <RefreshCw className="h-4 w-4 animate-spin" />
                          ) : (
                            <>
                              <CheckCircle2 className="h-4 w-4" />
                              <span>Accept Assigned Order</span>
                            </>
                          )}
                        </button>
                      )}

                      {isPacked && isAccepted && (
                        <button
                          onClick={() => handleStartDelivery(order.id)}
                          disabled={isProcessing}
                          className="w-full py-3 px-4 rounded-xl bg-[#168447] text-white text-xs font-bold hover:bg-[#105C35] transition shadow flex items-center justify-center space-x-2 disabled:opacity-50"
                        >
                          {isProcessing ? (
                            <RefreshCw className="h-4 w-4 animate-spin" />
                          ) : (
                            <>
                              <Bike className="h-4 w-4" />
                              <span>Confirm Pickup &amp; Start Delivery</span>
                            </>
                          )}
                        </button>
                      )}

                      {isOutForDelivery && (
                        <button
                          onClick={() => handleCompleteDelivery(order.id, order.total_amount)}
                          disabled={isProcessing}
                          className="w-full py-3.5 px-4 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 transition shadow flex items-center justify-center space-x-2 disabled:opacity-50"
                        >
                          {isProcessing ? (
                            <RefreshCw className="h-4 w-4 animate-spin" />
                          ) : (
                            <>
                              <CheckCircle2 className="h-4 w-4" />
                              <span>Confirm Delivery & Collected ₹{order.total_amount.toFixed(2)} Cash</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Tab 2: Cash Custody & Settlement */}
        {activeTab === 'CASH_HISTORY' && (
          <div className="space-y-4">
            {/* Custody Summary Card */}
            <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Current Physical Cash in Custody</p>
                  <h2 className="text-3xl font-extrabold text-[#168447]">₹{totalHeldCash.toFixed(2)}</h2>
                </div>
                <div className="h-12 w-12 rounded-2xl bg-[#EAF7EE] text-[#168447] flex items-center justify-center">
                  <Coins className="h-6 w-6" />
                </div>
              </div>

              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 space-y-1">
                <div className="font-bold flex items-center space-x-1.5">
                  <ShieldCheck className="h-4 w-4 text-amber-700" />
                  <span>Store Cash Reconciliation Policy</span>
                </div>
                <p>
                  At end-of-shift, hand over exact cash (₹{totalHeldCash.toFixed(2)}) to store owner Anil Kumar at Satyam Jewellers, Chowk Bazar, Thana Bhawan. Admin will record settlement via dashboard.
                </p>
              </div>
            </div>

            {/* Delivered Orders History */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-gray-700 uppercase tracking-wider px-1">Delivered Runs History</h3>
              {deliveredOrders.length === 0 ? (
                <div className="bg-white rounded-2xl border border-gray-100 p-6 text-center text-xs text-gray-400">
                  No completed deliveries recorded yet.
                </div>
              ) : (
                deliveredOrders.map((order) => {
                  const isSettled = order.cod_status === 'SETTLED_WITH_ADMIN';
                  return (
                    <div key={order.id} className="bg-white rounded-xl border border-gray-100 p-3.5 flex items-center justify-between">
                      <div>
                        <div className="flex items-center space-x-2">
                          <span className="text-xs font-mono font-bold text-[#17251C]">{order.order_number}</span>
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              isSettled ? 'bg-gray-100 text-gray-700' : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {isSettled ? 'SETTLED WITH STORE' : 'CASH IN CUSTODY'}
                          </span>
                        </div>
                        <p className="text-[11px] text-gray-400 mt-0.5">
                          Delivered: {order.delivered_at ? new Date(order.delivered_at).toLocaleDateString() : 'Completed'}
                        </p>
                      </div>

                      <div className="text-right">
                        <span className="text-sm font-bold text-[#17251C]">₹{order.total_amount.toFixed(2)}</span>
                        <p className="text-[10px] text-gray-400 uppercase">COD</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
