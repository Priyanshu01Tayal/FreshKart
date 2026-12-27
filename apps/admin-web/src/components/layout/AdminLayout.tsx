import React from 'react';
import { Navbar } from './Navbar';
import { Sidebar, NavTab } from './Sidebar';

interface AdminLayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  pendingOrdersCount: number;
  lowStockCount: number;
  pendingCodCount?: number;
  pendingVerificationsCount?: number;
  isStoreOpen: boolean;
  onToggleStoreOpen: () => void;
  isStoreLoading: boolean;
  storeName?: string;
  storeAddress?: string;
  children: React.ReactNode;
}

export const AdminLayout: React.FC<AdminLayoutProps> = ({
  activeTab,
  onSelectTab,
  pendingOrdersCount,
  lowStockCount,
  pendingCodCount = 0,
  pendingVerificationsCount = 0,
  isStoreOpen,
  onToggleStoreOpen,
  isStoreLoading,
  storeName,
  storeAddress,
  children,
}) => {
  return (
    <div className="min-h-screen bg-[#F5FAF5] text-[#17251C] flex flex-col font-sans">
      <Navbar
        isStoreOpen={isStoreOpen}
        onToggleStoreOpen={onToggleStoreOpen}
        isStoreLoading={isStoreLoading}
        storeName={storeName}
        storeAddress={storeAddress}
      />
      <div className="flex flex-1 overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={onSelectTab}
          pendingOrdersCount={pendingOrdersCount}
          lowStockCount={lowStockCount}
          pendingCodCount={pendingCodCount}
          pendingVerificationsCount={pendingVerificationsCount}
        />
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <div className="mx-auto max-w-7xl">{children}</div>
        </main>
      </div>
    </div>
  );
};

