import React from 'react';
import {
  LayoutDashboard,
  Clock,
  Package,
  Layers,
  SlidersHorizontal,
  Coins,
  Users,
  Bike,
  Receipt,
  AlertTriangle,
  FileSpreadsheet,
} from 'lucide-react';

export type NavTab =
  | 'orders'
  | 'dashboard'
  | 'products'
  | 'inventory'
  | 'categories'
  | 'customers'
  | 'cod'
  | 'store-settings'
  | 'reports'
  // Temporarily hidden from active navigation for initial launch (preserved in codebase)
  | 'delivery'
  | 'reconciliation'
  | 'verifications';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  pendingOrdersCount: number;
  lowStockCount: number;
  pendingCodCount?: number;
  pendingVerificationsCount?: number;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  pendingOrdersCount,
  lowStockCount,
  pendingCodCount = 0,
}) => {
  const navItems = [
    {
      id: 'dashboard' as NavTab,
      label: 'Dashboard Overview',
      icon: LayoutDashboard,
      badge: null as number | null,
      badgeColor: '',
    },
    {
      id: 'orders' as NavTab,
      label: 'Orders',
      icon: Clock,
      badge: pendingOrdersCount > 0 ? pendingOrdersCount : null,
      badgeColor: 'bg-amber-500 text-white animate-pulse',
    },
    {
      id: 'products' as NavTab,
      label: 'Products',
      icon: Package,
      badge: null as number | null,
      badgeColor: '',
    },
    {
      id: 'categories' as NavTab,
      label: 'Categories',
      icon: Layers,
      badge: null as number | null,
      badgeColor: '',
    },
    {
      id: 'inventory' as NavTab,
      label: 'Inventory & Alerts',
      icon: AlertTriangle,
      badge: lowStockCount > 0 ? lowStockCount : null,
      badgeColor: 'bg-red-500 text-white',
    },
    {
      id: 'customers' as NavTab,
      label: 'Customers',
      icon: Users,
      badge: null as number | null,
      badgeColor: '',
    },
    {
      id: 'delivery' as NavTab,
      label: 'Delivery Partners',
      icon: Bike,
      badge: null as number | null,
      badgeColor: '',
    },
    {
      id: 'cod' as NavTab,
      label: 'COD Management',
      icon: Coins,
      badge: pendingCodCount > 0 ? pendingCodCount : null,
      badgeColor: 'bg-blue-600 text-white',
    },
    {
      id: 'reconciliation' as NavTab,
      label: 'COD Reconciliation',
      icon: Receipt,
      badge: null as number | null,
      badgeColor: '',
    },
    {
      id: 'store-settings' as NavTab,
      label: 'Store & Dispatch Settings',
      icon: SlidersHorizontal,
      badge: null as number | null,
      badgeColor: '',
    },
    {
      id: 'reports' as NavTab,
      label: 'Sales Reports',
      icon: FileSpreadsheet,
      badge: null as number | null,
      badgeColor: '',
    },
  ];

  return (
    <aside className="flex flex-col w-64 shrink-0 border-r border-[#E0EFE4] bg-white p-3 h-[calc(100vh-4rem)] overflow-y-auto">
      <div className="mb-2 px-3 pt-2 text-[11px] font-bold tracking-wider text-gray-400 uppercase">
        Store Operations
      </div>
      <nav className="space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectTab(item.id)}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-[#EAF7EE] text-[#168447] font-semibold shadow-xs'
                  : 'text-[#17251C] hover:bg-gray-50 hover:text-[#105C35]'
              }`}
            >
              <div className="flex items-center space-x-3">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-[#168447]' : 'text-gray-400'
                  }`}
                />
                <span className="text-left">{item.label}</span>
              </div>
              {item.badge !== null && (
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-bold leading-none ${item.badgeColor}`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Dispatch mode tip footer */}
      <div className="mt-auto rounded-xl border border-emerald-100 bg-[#EAF7EE]/60 p-3 text-xs text-[#105C35]">
        <p className="font-semibold">Flexible Dispatch Mode</p>
        <p className="mt-1 text-[11px] leading-relaxed text-gray-600">
          Assign packed orders to registered Delivery Partners (Portal: :3001) or dispatch via Manual Dispatch Mode with Google Maps &amp; WhatsApp sharing.
        </p>
      </div>
    </aside>
  );
};
