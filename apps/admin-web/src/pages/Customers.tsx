import React, { useMemo, useState } from 'react';
import { Users, Search, Phone, ShoppingBag, Calendar } from 'lucide-react';
import type { Database } from '@freshkart/shared';

type Profile = Database['public']['Tables']['profiles']['Row'];
type Order = Database['public']['Tables']['orders']['Row'];

interface CustomersProps {
  customers: Profile[];
  orders: Order[];
  isLoading: boolean;
}

export const Customers: React.FC<CustomersProps> = ({ customers, orders, isLoading }) => {
  const [searchQuery, setSearchQuery] = useState('');

  const customerStats = useMemo(() => {
    const map = new Map<string, { orderCount: number; totalSpent: number; lastOrderAt: string | null }>();
    for (const order of orders) {
      if (order.status === 'CANCELLED') continue;
      const cur = map.get(order.customer_id) || { orderCount: 0, totalSpent: 0, lastOrderAt: null };
      cur.orderCount += 1;
      cur.totalSpent += Number(order.total_amount);
      if (!cur.lastOrderAt || new Date(order.placed_at) > new Date(cur.lastOrderAt)) {
        cur.lastOrderAt = order.placed_at;
      }
      map.set(order.customer_id, cur);
    }
    return map;
  }, [orders]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => {
      return (
        c.full_name.toLowerCase().includes(q) ||
        (c.phone_number || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q)
      );
    });
  }, [customers, searchQuery]);

  if (isLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-[#168447] border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#17251C]">Customers</h1>
          <p className="text-sm text-gray-500">
            Registered FreshKart customers and their order history summary.
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name or phone..."
            className="w-full rounded-xl border border-gray-200 bg-white py-2 pl-9 pr-3 text-xs text-[#17251C] outline-none focus:border-[#168447]"
          />
        </div>
      </div>

      {/* Summary KPI */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#D5EEDB] bg-white p-5 shadow-xs">
          <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Total Customers</span>
          <p className="mt-2 text-2xl font-extrabold text-[#17251C]">{customers.length}</p>
        </div>
        <div className="rounded-2xl border border-[#E0EFE4] bg-white p-5 shadow-xs">
          <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Active Buyers</span>
          <p className="mt-2 text-2xl font-extrabold text-[#168447]">{customerStats.size}</p>
        </div>
        <div className="rounded-2xl border border-[#E0EFE4] bg-white p-5 shadow-xs">
          <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Total Valid Orders</span>
          <p className="mt-2 text-2xl font-extrabold text-[#17251C]">
            {orders.filter((o) => o.status !== 'CANCELLED').length}
          </p>
        </div>
      </div>

      <div className="rounded-2xl border border-[#E0EFE4] bg-white shadow-xs overflow-hidden">
        {filteredCustomers.length === 0 ? (
          <div className="p-12 text-center text-sm text-gray-400">
            <Users className="mx-auto mb-2 h-8 w-8 text-gray-300" />
            No customers found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F5FAF5] border-b border-[#E0EFE4] text-gray-500 font-semibold uppercase">
                <tr>
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-5 py-3">Phone</th>
                  <th className="px-5 py-3">Orders</th>
                  <th className="px-5 py-3">Total Spent</th>
                  <th className="px-5 py-3">Joined</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredCustomers.map((c) => {
                  const stats = customerStats.get(c.id) || { orderCount: 0, totalSpent: 0, lastOrderAt: null };
                  return (
                    <tr key={c.id} className="hover:bg-gray-50/70">
                      <td className="px-5 py-3.5">
                        <p className="font-bold text-[#17251C]">{c.full_name}</p>
                        {c.email && <p className="text-[11px] text-gray-500">{c.email}</p>}
                      </td>
                      <td className="px-5 py-3.5 text-gray-600">
                        {c.phone_number ? (
                          <a href={`tel:${c.phone_number}`} className="inline-flex items-center space-x-1 hover:text-[#168447]">
                            <Phone className="h-3.5 w-3.5 text-gray-400" />
                            <span>{c.phone_number}</span>
                          </a>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-gray-700">
                        <span className="inline-flex items-center space-x-1">
                          <ShoppingBag className="h-3.5 w-3.5 text-gray-400" />
                          <span>{stats.orderCount}</span>
                        </span>
                      </td>
                      <td className="px-5 py-3.5 font-bold text-[#168447]">
                        ₹{stats.totalSpent.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-5 py-3.5 text-gray-500">
                        <span className="inline-flex items-center space-x-1">
                          <Calendar className="h-3.5 w-3.5 text-gray-400" />
                          <span>{new Date(c.created_at).toLocaleDateString('en-IN')}</span>
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${c.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'
                            }`}
                        >
                          {c.is_active ? 'Active' : 'Inactive'}
                        </span>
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
