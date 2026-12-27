import React, { useMemo, useState } from 'react';
import {
  Coins,
  CheckCircle2,
  Clock,
  TrendingUp,
  PackageCheck,
  AlertCircle,
} from 'lucide-react';
import type { Database } from '@freshkart/shared';

type Order = Database['public']['Tables']['orders']['Row'];

interface SimpleCodManagementProps {
  orders: Order[];
  onConfirmCodPayment: (orderId: string, amount?: number, notes?: string) => Promise<void>;
  isLoading: boolean;
}

function getIstDateKey(isoDate: string): string {
  try {
    return new Date(isoDate).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  } catch {
    return isoDate.slice(0, 10);
  }
}

export const SimpleCodManagement: React.FC<SimpleCodManagementProps> = ({
  orders,
  onConfirmCodPayment,
  isLoading,
}) => {
  const [filter, setFilter] = useState<'ALL' | 'PENDING' | 'RECEIVED'>('ALL');
  const [confirmingOrderId, setConfirmingOrderId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const deliveredOrders = useMemo(
    () => orders.filter((o) => o.status === 'DELIVERED'),
    [orders]
  );

  const totalCodExpected = useMemo(
    () => deliveredOrders.reduce((sum, o) => sum + Number(o.total_amount), 0),
    [deliveredOrders]
  );

  const totalCashReceived = useMemo(
    () =>
      deliveredOrders
        .filter((o) => o.cod_status === 'SETTLED_WITH_ADMIN')
        .reduce((sum, o) => sum + Number(o.cod_collected_amount ?? o.total_amount), 0),
    [deliveredOrders]
  );

  const pendingCashAmount = Math.max(0, totalCodExpected - totalCashReceived);

  const dailySales = useMemo(() => {
    const todayIst = getIstDateKey(new Date().toISOString());
    return orders
      .filter((o) => o.status !== 'CANCELLED' && getIstDateKey(o.placed_at) === todayIst)
      .reduce((sum, o) => sum + Number(o.total_amount), 0);
  }, [orders]);

  const filteredDelivered = useMemo(() => {
    if (filter === 'PENDING') {
      return deliveredOrders.filter((o) => o.cod_status !== 'SETTLED_WITH_ADMIN');
    }
    if (filter === 'RECEIVED') {
      return deliveredOrders.filter((o) => o.cod_status === 'SETTLED_WITH_ADMIN');
    }
    return deliveredOrders;
  }, [deliveredOrders, filter]);

  const handleConfirm = async (order: Order) => {
    if (confirmingOrderId) return;
    setError(null);
    setSuccess(null);
    setConfirmingOrderId(order.id);
    try {
      await onConfirmCodPayment(order.id, Number(order.total_amount), 'Confirmed in COD Management');
      setSuccess(`Cash payment of ₹${Number(order.total_amount).toFixed(2)} confirmed for ${order.order_number}.`);
      setTimeout(() => setSuccess(null), 5000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to confirm cash payment.');
    } finally {
      setConfirmingOrderId(null);
    }
  };

  if (isLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-[#168447] border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#17251C]">COD Management</h1>
        <p className="text-sm text-gray-500">
          Simple Cash on Delivery tracking. Delivered orders remain Payment Pending until an admin explicitly confirms cash receipt.
        </p>
      </div>

      {success && (
        <div className="flex items-center space-x-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-semibold text-emerald-800">
          <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {error && (
        <div className="flex items-start space-x-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
          <AlertCircle className="h-5 w-5 text-red-500 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-2xl border border-[#E0EFE4] bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Delivered Orders</span>
            <PackageCheck className="h-4 w-4 text-[#168447]" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-[#17251C]">{deliveredOrders.length}</p>
        </div>

        <div className="rounded-2xl border border-[#E0EFE4] bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">COD Expected</span>
            <Coins className="h-4 w-4 text-gray-500" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-[#17251C]">
            ₹{totalCodExpected.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </p>
        </div>

        <div className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Cash Received</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-[#168447]">
            ₹{totalCashReceived.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </p>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Pending Cash</span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-amber-700">
            ₹{pendingCashAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </p>
        </div>

        <div className="rounded-2xl border border-[#D5EEDB] bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Daily Sales (IST)</span>
            <TrendingUp className="h-4 w-4 text-[#168447]" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-[#17251C]">
            ₹{dailySales.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </p>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex space-x-2">
        {([
          { id: 'ALL', label: `All Delivered (${deliveredOrders.length})` },
          {
            id: 'PENDING',
            label: `Payment Pending (${deliveredOrders.filter((o) => o.cod_status !== 'SETTLED_WITH_ADMIN').length})`,
          },
          {
            id: 'RECEIVED',
            label: `Cash Received (${deliveredOrders.filter((o) => o.cod_status === 'SETTLED_WITH_ADMIN').length})`,
          },
        ] as const).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setFilter(tab.id)}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
              filter === tab.id
                ? 'bg-[#168447] text-white'
                : 'border border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Delivered Orders Cash Confirmation Table */}
      <div className="rounded-2xl border border-[#E0EFE4] bg-white shadow-xs overflow-hidden">
        {filteredDelivered.length === 0 ? (
          <div className="p-12 text-center text-sm text-gray-400">
            No delivered orders in this filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F5FAF5] border-b border-[#E0EFE4] text-gray-500 font-semibold uppercase">
                <tr>
                  <th className="px-5 py-3">Order ID</th>
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-5 py-3">Delivered At</th>
                  <th className="px-5 py-3">Delivery Person</th>
                  <th className="px-5 py-3 text-right">COD Amount</th>
                  <th className="px-5 py-3">Payment Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredDelivered.map((o) => {
                  const addr = (o.delivery_address as Record<string, unknown> | null) || {};
                  const isReceived = o.cod_status === 'SETTLED_WITH_ADMIN';
                  return (
                    <tr key={o.id} className="hover:bg-gray-50/70">
                      <td className="px-5 py-3.5 font-bold text-[#17251C]">{o.order_number}</td>
                      <td className="px-5 py-3.5">
                        <p className="font-semibold text-[#17251C]">{String(addr.recipient_name || 'Customer')}</p>
                        <p className="text-[11px] text-gray-500">{String(addr.phone || '')}</p>
                      </td>
                      <td className="px-5 py-3.5 text-gray-500">
                        {o.delivered_at
                          ? new Date(o.delivered_at).toLocaleString('en-IN', {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })
                          : '—'}
                      </td>
                      <td className="px-5 py-3.5 text-gray-600">
                        {o.dispatch_person_name ? (
                          <div>
                            <p className="font-medium text-[#17251C]">{o.dispatch_person_name}</p>
                            {o.dispatch_person_phone && (
                              <p className="text-[11px] text-gray-500">{o.dispatch_person_phone}</p>
                            )}
                          </div>
                        ) : (
                          <span className="text-gray-400">Manual / Store</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right font-extrabold text-[#168447]">
                        ₹{Number(o.total_amount).toFixed(2)}
                      </td>
                      <td className="px-5 py-3.5">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            isReceived
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {isReceived ? 'Cash Received' : 'Payment Pending'}
                        </span>
                        {isReceived && o.cod_collected_at && (
                          <p className="mt-0.5 text-[10px] text-gray-400">
                            {new Date(o.cod_collected_at).toLocaleString('en-IN', {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        {isReceived ? (
                          <span className="inline-flex items-center space-x-1 text-[11px] font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Confirmed</span>
                          </span>
                        ) : (
                          <button
                            onClick={() => handleConfirm(o)}
                            disabled={confirmingOrderId !== null}
                            className="rounded-xl bg-[#168447] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#105C35] disabled:opacity-50 transition"
                          >
                            {confirmingOrderId === o.id ? 'Confirming...' : 'Confirm Cash Received'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
