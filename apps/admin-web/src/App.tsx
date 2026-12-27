import React, { useState, useEffect, useCallback } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AdminLayout } from './components/layout/AdminLayout';
import { NavTab } from './components/layout/Sidebar';
import { Login } from './pages/Login';
import { DashboardOverview } from './pages/DashboardOverview';
import { LiveOrders } from './pages/LiveOrders';
import { Products } from './pages/Products';
import { Categories } from './pages/Categories';
import { Inventory } from './pages/Inventory';
import { StoreControls } from './pages/StoreControls';
import { DeliveryPartners } from './pages/DeliveryPartners';
import { CashReconciliation } from './pages/CashReconciliation';
import { AddressVerifications } from './pages/AddressVerifications';
import { Customers } from './pages/Customers';
import { SimpleCodManagement } from './pages/SimpleCodManagement';
import { SalesReports } from './pages/SalesReports';
import { supabase, isSupabaseConfigured } from './lib/supabase';
import { orderChime } from './utils/audio';
import type { Database, OrderStatus } from '@freshkart/shared';

type Order = Database['public']['Tables']['orders']['Row'];
type Product = Database['public']['Tables']['products']['Row'];
type Category = Database['public']['Tables']['categories']['Row'];
type StoreSettings = Database['public']['Tables']['store_settings']['Row'];
type Profile = Database['public']['Tables']['profiles']['Row'];
type OrderItem = Database['public']['Tables']['order_items']['Row'];
type CashSettlement = Database['public']['Tables']['cash_settlements']['Row'];
type Address = Database['public']['Tables']['addresses']['Row'];

const DashboardContent: React.FC = () => {
  const { isAdmin, isLoading: isAuthLoading } = useAuth();
  const [activeTab, setActiveTab] = useState<NavTab>('orders');

  // Genuine Database States (no mock data fallback in production)
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [storeSettings, setStoreSettings] = useState<StoreSettings | null>(null);
  const [deliveryPartners, setDeliveryPartners] = useState<Profile[]>([]);
  const [customers, setCustomers] = useState<Profile[]>([]);
  const [orderItems, setOrderItems] = useState<Record<string, OrderItem[]>>({});
  const [settlements, setSettlements] = useState<CashSettlement[]>([]);
  const [addresses, setAddresses] = useState<Address[]>([]);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isStoreLoading, setIsStoreLoading] = useState<boolean>(false);

  // Fetch Database Data from real Supabase instance
  const fetchData = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      const [
        ordersRes,
        productsRes,
        categoriesRes,
        settingsRes,
        profilesRes,
        settlementsRes,
        itemsRes,
        addressesRes,
      ] = await Promise.all([
        supabase.from('orders').select('*').order('placed_at', { ascending: false }),
        supabase.from('products').select('*').order('created_at', { ascending: false }),
        supabase.from('categories').select('*').order('sort_order', { ascending: true }),
        supabase.from('store_settings').select('*').limit(1).maybeSingle(),
        supabase.from('profiles').select('*').order('created_at', { ascending: false }),
        supabase.from('cash_settlements').select('*').order('settled_at', { ascending: false }),
        supabase.from('order_items').select('*'),
        supabase.from('addresses').select('*').order('created_at', { ascending: false }),
      ]);

      if (ordersRes.data) setOrders(ordersRes.data as unknown as Order[]);
      if (productsRes.data) setProducts(productsRes.data as unknown as Product[]);
      if (categoriesRes.data) setCategories(categoriesRes.data as unknown as Category[]);
      if (settingsRes.data) setStoreSettings(settingsRes.data as unknown as StoreSettings);
      if (profilesRes.data) {
        const allProfiles = profilesRes.data as unknown as Profile[];
        setDeliveryPartners(allProfiles.filter((p) => p.role === 'delivery_partner'));
        setCustomers(allProfiles.filter((p) => p.role === 'customer'));
      }
      if (settlementsRes.data) setSettlements(settlementsRes.data as unknown as CashSettlement[]);
      if (addressesRes.data) setAddresses(addressesRes.data as unknown as Address[]);

      if (itemsRes.data) {
        const itemMap: Record<string, OrderItem[]> = {};
        (itemsRes.data as unknown as OrderItem[]).forEach((it) => {
          if (!itemMap[it.order_id]) itemMap[it.order_id] = [];
          itemMap[it.order_id].push(it);
        });
        setOrderItems(itemMap);
      }
    } catch (err) {
      console.error('Error fetching dashboard data from Supabase:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;

    fetchData();

    if (!isSupabaseConfigured) return;

    // Realtime channel for live incoming orders
    const ordersChannel = supabase
      .channel('admin_realtime_orders')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'orders' },
        async (payload) => {
          const newOrder = payload.new as Order;
          setOrders((prev) => [newOrder, ...prev.filter((o) => o.id !== newOrder.id)]);
          orderChime.playNewOrderChime();
          const { data: newItems } = await supabase
            .from('order_items')
            .select('*')
            .eq('order_id', newOrder.id);
          if (newItems) {
            setOrderItems((prev) => ({
              ...prev,
              [newOrder.id]: newItems as unknown as OrderItem[],
            }));
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'orders' },
        (payload) => {
          const updated = payload.new as Order;
          setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
        }
      )
      .subscribe();

    // Realtime channel for product stock changes
    const productChannel = supabase
      .channel('admin_realtime_products')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'products' },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            setProducts((prev) => [payload.new as Product, ...prev]);
          } else if (payload.eventType === 'UPDATE') {
            const updated = payload.new as Product;
            setProducts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
          } else if (payload.eventType === 'DELETE') {
            setProducts((prev) => prev.filter((p) => p.id !== (payload.old as { id: string }).id));
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(ordersChannel);
      supabase.removeChannel(productChannel);
    };
  }, [isAdmin, fetchData]);

  // Master Store Status Toggle (uses authoritative admin RPC)
  const handleToggleStoreOpen = async () => {
    if (!storeSettings) return;
    setIsStoreLoading(true);
    const newStatus = !storeSettings.is_store_open;
    try {
      await handleUpdateSettings({ is_store_open: newStatus });
    } catch (err) {
      console.error('Failed to toggle store status in database:', err);
      window.alert(err instanceof Error ? err.message : 'Failed to update store open/closed status.');
    } finally {
      setIsStoreLoading(false);
    }
  };

  // Order Status Handler (via admin_update_order_status RPC for manual dispatch)
  const handleUpdateStatus = async (
    orderId: string,
    newStatus: OrderStatus,
    deliveryPartnerId?: string,
    cancelReason?: string,
    dispatchDetails?: { personName?: string; personPhone?: string; notes?: string }
  ) => {
    if (isSupabaseConfigured) {
      if (deliveryPartnerId !== undefined && !dispatchDetails) {
        // Legacy partner-assignment path preserved for backward compatibility
        const updates: Partial<Order> = { status: newStatus, delivery_partner_id: deliveryPartnerId };
        if (cancelReason) {
          updates.cancellation_reason = cancelReason;
          updates.cancelled_by = 'admin';
        }
        const { error } = await (supabase.from('orders') as any).update(updates).eq('id', orderId);
        if (error) throw error;
        setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, ...updates } : o)));
        return;
      }

      const { data, error } = await supabase.rpc('admin_update_order_status', {
        p_order_id: orderId,
        p_new_status: newStatus,
        p_reason: cancelReason || null,
        p_dispatch_person_name: dispatchDetails?.personName || null,
        p_dispatch_person_phone: dispatchDetails?.personPhone || null,
        p_dispatch_notes: dispatchDetails?.notes || null,
      });
      if (error) throw new Error(error.message || 'Failed to update order status.');

      if (data?.order) {
        setOrders((prev) => prev.map((o) => (o.id === orderId ? (data.order as Order) : o)));
      } else {
        await fetchData();
      }
      return;
    }

    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, status: newStatus } : o))
    );
  };

  // Explicit COD Cash Payment Confirmation Handler
  const handleConfirmCodPayment = async (orderId: string, amount?: number, notes?: string) => {
    if (isSupabaseConfigured) {
      const { data, error } = await supabase.rpc('confirm_order_cod_payment', {
        p_order_id: orderId,
        p_amount: amount ?? null,
        p_notes: notes ?? null,
      });
      if (error) throw new Error(error.message || 'Failed to confirm COD payment.');
      if (data?.order) {
        setOrders((prev) => prev.map((o) => (o.id === orderId ? (data.order as Order) : o)));
      } else {
        await fetchData();
      }
    }
  };

  // Product CRUD Handlers
  const handleCreateProduct = async (productData: Omit<Product, 'id' | 'created_at' | 'updated_at'>) => {
    if (isSupabaseConfigured) {
      const { data, error } = await (supabase.from('products') as any).insert([productData]).select().single();
      if (error) throw error;
      if (data) setProducts((prev) => [data as unknown as Product, ...prev]);
    }
  };

  const handleUpdateProduct = async (productId: string, updates: Partial<Product>) => {
    if (isSupabaseConfigured) {
      const { error } = await (supabase.from('products') as any).update(updates).eq('id', productId);
      if (error) throw error;
    }
    setProducts((prev) => prev.map((p) => (p.id === productId ? { ...p, ...updates } : p)));
  };

  const handleDeleteProduct = async (productId: string) => {
    if (isSupabaseConfigured) {
      const { error } = await (supabase.from('products') as any).delete().eq('id', productId);
      if (error) throw error;
    }
    setProducts((prev) => prev.filter((p) => p.id !== productId));
  };

  // Category CRUD Handlers
  const handleCreateCategory = async (catData: Omit<Category, 'id' | 'created_at' | 'updated_at'>) => {
    if (isSupabaseConfigured) {
      const { data, error } = await (supabase.from('categories') as any).insert([catData]).select().single();
      if (error) throw error;
      if (data) setCategories((prev) => [...prev, data as unknown as Category]);
    }
  };

  const handleUpdateCategory = async (id: string, updates: Partial<Category>) => {
    if (isSupabaseConfigured) {
      const { error } = await (supabase.from('categories') as any).update(updates).eq('id', id);
      if (error) throw error;
    }
    setCategories((prev) => prev.map((c) => (c.id === id ? { ...c, ...updates } : c)));
  };

  const handleDeleteCategory = async (id: string, reassignToCategoryId?: string) => {
    if (isSupabaseConfigured) {
      const { data, error } = await supabase.rpc('delete_or_reassign_category', {
        p_category_id: id,
        p_reassign_to_category_id: reassignToCategoryId || null,
      });
      if (error) {
        if (error.code === '23503' || error.message?.includes('products reference this category')) {
          throw new Error(error.message || 'Cannot delete category: Products still reference it. Please reassign them first.');
        }
        throw error;
      }
      await fetchData();
      return;
    }
    setCategories((prev) => prev.filter((c) => c.id !== id));
  };

  // Stock Quick-Update Handler
  const handleUpdateStock = async (productId: string, newStock: number) => {
    await handleUpdateProduct(productId, { stock_quantity: newStock });
  };

  // Store Controls Update Handler (authoritative admin RPC)
  const handleUpdateSettings = async (updates: Partial<StoreSettings>) => {
    if (isSupabaseConfigured) {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        throw new Error('Authentication required: Admin session is expired or not authenticated. Please log in again.');
      }

      const { data: rpcData, error: rpcError } = await supabase.rpc('update_store_settings', {
        p_settings: updates,
      });

      if (rpcError) {
        console.error('Failed to save store settings via RPC:', rpcError);
        if (rpcError.code === '42501' || rpcError.message?.includes('Access Denied')) {
          throw new Error('Access Denied (403): Only active administrators are authorized to update store settings.');
        }
        throw new Error(rpcError.message || 'Database error occurred while saving store settings.');
      }

      if (rpcData?.settings) {
        setStoreSettings(rpcData.settings as StoreSettings);
      }

      // Re-fetch from database to confirm persistence and keep Navbar/StoreControls synced
      const { data: verifiedData, error: verifyError } = await supabase
        .from('store_settings')
        .select('*')
        .eq('singleton_guard', true)
        .maybeSingle();

      if (!verifyError && verifiedData) {
        setStoreSettings(verifiedData as unknown as StoreSettings);
      }
      return;
    }
    setStoreSettings((prev) => (prev ? { ...prev, ...updates } : (updates as StoreSettings)));
  };

  // Delivery Partner Management Handlers (secure admin RPCs)
  const handleTogglePartnerActive = async (partnerId: string, isActive: boolean) => {
    if (isSupabaseConfigured) {
      const { error } = await supabase.rpc('update_delivery_partner', {
        p_partner_id: partnerId,
        p_is_active: isActive,
      });
      if (error) throw new Error(error.message || 'Failed to update partner status.');
    }
    setDeliveryPartners((prev) =>
      prev.map((dp) => (dp.id === partnerId ? { ...dp, is_active: isActive } : dp))
    );
  };

  const handleAddPartner = async (
    fullName: string,
    phone: string,
    password?: string,
    email?: string
  ) => {
    if (isSupabaseConfigured) {
      const { data, error } = await supabase.rpc('register_delivery_partner', {
        p_full_name: fullName,
        p_phone: phone,
        p_password: password || 'FreshKart@123',
        p_email: email || null,
      });
      if (error) {
        throw new Error(error.message || 'Failed to register delivery partner');
      }
      if (data?.partner) {
        setDeliveryPartners((prev) => [...prev, data.partner as unknown as Profile]);
      }
      await fetchData();
    }
  };

  const handleUpdatePartner = async (
    partnerId: string,
    updates: {
      fullName?: string;
      phone?: string;
      email?: string;
      isActive?: boolean;
      newPassword?: string;
    }
  ) => {
    if (isSupabaseConfigured) {
      const { error } = await supabase.rpc('update_delivery_partner', {
        p_partner_id: partnerId,
        p_full_name: updates.fullName ?? null,
        p_phone: updates.phone ?? null,
        p_email: updates.email !== undefined ? updates.email : null,
        p_is_active: updates.isActive ?? null,
        p_new_password: updates.newPassword ?? null,
      });
      if (error) {
        throw new Error(error.message || 'Failed to update delivery partner.');
      }
      await fetchData();
    }
  };

  const handleAssignOrderToPartner = async (
    orderId: string,
    partnerId: string,
    notes?: string
  ) => {
    if (isSupabaseConfigured) {
      const { data, error } = await supabase.rpc('admin_assign_order_to_partner', {
        p_order_id: orderId,
        p_delivery_partner_id: partnerId,
        p_notes: notes || null,
      });
      if (error) throw new Error(error.message || 'Failed to assign order to delivery partner.');
      if (data?.order) {
        setOrders((prev) => prev.map((o) => (o.id === orderId ? (data.order as Order) : o)));
      } else {
        await fetchData();
      }
    }
  };

  // Cash Reconciliation Handler
  const handleExecuteSettlement = async (partnerId: string, actualCash: number, notes?: string) => {
    if (isSupabaseConfigured) {
      const { error } = await (supabase.rpc as any)('settle_delivery_partner_cash', {
        p_delivery_partner_id: partnerId,
        p_actual_cash_received: actualCash,
        p_notes: notes || null,
      });
      if (error) throw error;
      await fetchData();
    }
  };

  // Address Verification Review Handler
  const handleReviewAddress = async (
    addressId: string,
    action: 'APPROVE' | 'REJECT',
    rejectionReason?: string,
    notes?: string
  ) => {
    if (isSupabaseConfigured) {
      const { data, error } = await (supabase.rpc as any)('review_address_verification', {
        p_address_id: addressId,
        p_action: action,
        p_rejection_reason: rejectionReason || null,
        p_notes: notes || null,
      });
      if (error) throw error;
      await fetchData();
      return (data as { success: boolean; message?: string }) || { success: true };
    }
    return { success: true };
  };

  if (isAuthLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5FAF5]">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-[#168447] border-t-transparent" />
      </div>
    );
  }

  if (!isAdmin) {
    return <Login />;
  }

  const pendingOrdersCount = orders.filter(
    (o) => o.status === 'PLACED' || o.status === 'CONFIRMED'
  ).length;

  const lowStockCount = products.filter(
    (p) => p.is_active && p.stock_quantity <= p.low_stock_threshold
  ).length;

  const pendingVerificationsCount = addresses.filter(
    (a) => (a.verification_status || 'PENDING') === 'PENDING'
  ).length;

  const pendingCodCount = orders.filter(
    (o) => o.status === 'DELIVERED' && o.cod_status !== 'SETTLED_WITH_ADMIN'
  ).length;

  return (
    <AdminLayout
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      pendingOrdersCount={pendingOrdersCount}
      lowStockCount={lowStockCount}
      pendingCodCount={pendingCodCount}
      pendingVerificationsCount={pendingVerificationsCount}
      isStoreOpen={storeSettings?.is_store_open ?? true}
      onToggleStoreOpen={handleToggleStoreOpen}
      isStoreLoading={isStoreLoading}
      storeName={storeSettings?.store_name || 'FreshKart'}
      storeAddress={storeSettings?.store_address || 'In front of Satyam Jewellers, Chowk Bazar, Thana Bhawan, Shamli, Uttar Pradesh – 247777.'}
    >
      {activeTab === 'dashboard' && (
        <DashboardOverview
          orders={orders}
          products={products}
          isLoading={isLoading}
          onNavigateToOrders={() => setActiveTab('orders')}
          onNavigateToInventory={() => setActiveTab('inventory')}
        />
      )}

      {activeTab === 'orders' && (
        <LiveOrders
          orders={orders}
          deliveryPartners={deliveryPartners}
          orderItems={orderItems}
          onUpdateStatus={handleUpdateStatus}
          onAssignPartner={handleAssignOrderToPartner}
          onConfirmCodPayment={handleConfirmCodPayment}
          isLoading={isLoading}
        />
      )}

      {activeTab === 'products' && (
        <Products
          products={products}
          categories={categories}
          onCreateProduct={handleCreateProduct}
          onUpdateProduct={handleUpdateProduct}
          onDeleteProduct={handleDeleteProduct}
          isLoading={isLoading}
        />
      )}

      {activeTab === 'categories' && (
        <Categories
          categories={categories}
          products={products}
          onCreateCategory={handleCreateCategory}
          onUpdateCategory={handleUpdateCategory}
          onDeleteCategory={handleDeleteCategory}
          isLoading={isLoading}
        />
      )}

      {activeTab === 'inventory' && (
        <Inventory
          products={products}
          categories={categories}
          onUpdateStock={handleUpdateStock}
          isLoading={isLoading}
        />
      )}

      {activeTab === 'customers' && (
        <Customers
          customers={customers}
          orders={orders}
          isLoading={isLoading}
        />
      )}

      {activeTab === 'cod' && (
        <SimpleCodManagement
          orders={orders}
          onConfirmCodPayment={handleConfirmCodPayment}
          isLoading={isLoading}
        />
      )}

      {activeTab === 'store-settings' && (
        <StoreControls
          settings={storeSettings}
          onUpdateSettings={handleUpdateSettings}
          isLoading={isLoading}
        />
      )}

      {activeTab === 'delivery' && (
        <DeliveryPartners
          deliveryPartners={deliveryPartners}
          orders={orders}
          onToggleActive={handleTogglePartnerActive}
          onAddPartner={handleAddPartner}
          onUpdatePartner={handleUpdatePartner}
          isLoading={isLoading}
        />
      )}

      {activeTab === 'reconciliation' && (
        <CashReconciliation
          deliveryPartners={deliveryPartners}
          orders={orders}
          settlements={settlements}
          onExecuteSettlement={handleExecuteSettlement}
          isLoading={isLoading}
        />
      )}

      {activeTab === 'verifications' && (
        <AddressVerifications
          addresses={addresses}
          storeSettings={storeSettings}
          onReviewAddress={handleReviewAddress}
          isLoading={isLoading}
        />
      )}

      {activeTab === 'reports' && (
        <SalesReports
          orders={orders}
          products={products}
          orderItems={orderItems}
          isLoading={isLoading}
        />
      )}
    </AdminLayout>
  );
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <DashboardContent />
    </AuthProvider>
  );
};

export default App;
