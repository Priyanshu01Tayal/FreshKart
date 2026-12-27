export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type UserRole = 'customer' | 'delivery_partner' | 'admin';

export type OrderStatus =
  | 'PLACED'
  | 'CONFIRMED'
  | 'PACKED'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export type CodStatus =
  | 'PENDING_COLLECTION'
  | 'HELD_BY_PARTNER'
  | 'SETTLED_WITH_ADMIN';

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          email: string | null;
          phone_number: string | null;
          phone_verified: boolean;
          full_name: string;
          role: UserRole;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email?: string | null;
          phone_number?: string | null;
          phone_verified?: boolean;
          full_name?: string;
          role?: UserRole;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          email?: string | null;
          phone_number?: string | null;
          phone_verified?: boolean;
          full_name?: string;
          role?: UserRole;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      store_settings: {
        Row: {
          id: string;
          singleton_guard: boolean;
          store_name: string;
          store_address: string;
          latitude: number | null;
          longitude: number | null;
          delivery_radius_km: number;
          is_store_open: boolean;
          is_delivery_available: boolean;
          min_order_value: number;
          standard_delivery_fee: number;
          free_delivery_threshold: number;
          contact_phone: string | null;
          serviceable_pincodes: string[];
          closed_days_of_week: number[];
          is_festival_season: boolean;
          free_delivery_km: number;
          per_km_fee_beyond_free_km: number;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          id?: string;
          singleton_guard?: boolean;
          store_name?: string;
          store_address: string;
          latitude?: number | null;
          longitude?: number | null;
          delivery_radius_km?: number;
          is_store_open?: boolean;
          is_delivery_available?: boolean;
          min_order_value?: number;
          standard_delivery_fee?: number;
          free_delivery_threshold?: number;
          contact_phone?: string | null;
          serviceable_pincodes?: string[];
          closed_days_of_week?: number[];
          is_festival_season?: boolean;
          free_delivery_km?: number;
          per_km_fee_beyond_free_km?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          id?: string;
          singleton_guard?: boolean;
          store_name?: string;
          store_address?: string;
          latitude?: number | null;
          longitude?: number | null;
          delivery_radius_km?: number;
          is_store_open?: boolean;
          is_delivery_available?: boolean;
          min_order_value?: number;
          standard_delivery_fee?: number;
          free_delivery_threshold?: number;
          contact_phone?: string | null;
          serviceable_pincodes?: string[];
          closed_days_of_week?: number[];
          is_festival_season?: boolean;
          free_delivery_km?: number;
          per_km_fee_beyond_free_km?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      store_initialization_markers: {
        Row: {
          marker_key: string;
          initialized_at: string;
          metadata: Json | null;
        };
        Insert: {
          marker_key: string;
          initialized_at?: string;
          metadata?: Json | null;
        };
        Update: {
          marker_key?: string;
          initialized_at?: string;
          metadata?: Json | null;
        };
        Relationships: [];
      };
      categories: {
        Row: {
          id: string;
          name: string;
          slug: string;
          image_url: string | null;
          sort_order: number;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          slug: string;
          image_url?: string | null;
          sort_order?: number;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          slug?: string;
          image_url?: string | null;
          sort_order?: number;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      products: {
        Row: {
          id: string;
          category_id: string;
          name: string;
          description: string | null;
          unit: string;
          price: number;
          discount_price: number | null;
          image_url: string | null;
          stock_quantity: number;
          low_stock_threshold: number;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          category_id: string;
          name: string;
          description?: string | null;
          unit?: string;
          price: number;
          discount_price?: number | null;
          image_url?: string | null;
          stock_quantity?: number;
          low_stock_threshold?: number;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          category_id?: string;
          name?: string;
          description?: string | null;
          unit?: string;
          price?: number;
          discount_price?: number | null;
          image_url?: string | null;
          stock_quantity?: number;
          low_stock_threshold?: number;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      addresses: {
        Row: {
          id: string;
          user_id: string;
          label: string;
          recipient_name: string;
          phone: string;
          address_line1: string;
          address_line2: string | null;
          landmark: string | null;
          city: string;
          state: string;
          pincode: string;
          latitude: number | null;
          longitude: number | null;
          gps_accuracy: number | null;
          is_default: boolean;
          verification_status: 'PENDING' | 'APPROVED' | 'REJECTED';
          is_verified_geocoded: boolean;
          verified_distance_km: number | null;
          verified_at: string | null;
          verified_by: string | null;
          verification_notes: string | null;
          rejection_reason: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          label?: string;
          recipient_name: string;
          phone: string;
          address_line1: string;
          address_line2?: string | null;
          landmark?: string | null;
          city?: string;
          state?: string;
          pincode?: string;
          latitude?: number | null;
          longitude?: number | null;
          gps_accuracy?: number | null;
          is_default?: boolean;
          verification_status?: 'PENDING' | 'APPROVED' | 'REJECTED';
          is_verified_geocoded?: boolean;
          verified_distance_km?: number | null;
          verified_at?: string | null;
          verified_by?: string | null;
          verification_notes?: string | null;
          rejection_reason?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          label?: string;
          recipient_name?: string;
          phone?: string;
          address_line1?: string;
          address_line2?: string | null;
          landmark?: string | null;
          city?: string;
          state?: string;
          pincode?: string;
          latitude?: number | null;
          longitude?: number | null;
          gps_accuracy?: number | null;
          is_default?: boolean;
          verification_status?: 'PENDING' | 'APPROVED' | 'REJECTED';
          is_verified_geocoded?: boolean;
          verified_distance_km?: number | null;
          verified_at?: string | null;
          verified_by?: string | null;
          verification_notes?: string | null;
          rejection_reason?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      address_verification_logs: {
        Row: {
          id: string;
          address_id: string;
          action: 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'REVOKED';
          performed_by: string | null;
          distance_km: number | null;
          latitude: number | null;
          longitude: number | null;
          notes: string | null;
          rejection_reason: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          address_id: string;
          action: 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'REVOKED';
          performed_by?: string | null;
          distance_km?: number | null;
          latitude?: number | null;
          longitude?: number | null;
          notes?: string | null;
          rejection_reason?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          address_id?: string;
          action?: 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'REVOKED';
          performed_by?: string | null;
          distance_km?: number | null;
          latitude?: number | null;
          longitude?: number | null;
          notes?: string | null;
          rejection_reason?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      orders: {
        Row: {
          id: string;
          order_number: string;
          customer_id: string;
          delivery_partner_id: string | null;
          partner_accepted_at: string | null;
          dispatch_person_name: string | null;
          dispatch_person_phone: string | null;
          dispatch_notes: string | null;
          distance_km: number | null;
          status: OrderStatus;
          payment_method: 'COD';
          cod_status: CodStatus;
          subtotal: number;
          delivery_fee: number;
          total_amount: number;
          cod_collected_amount: number | null;
          cod_collected_at: string | null;
          cash_settlement_id: string | null;
          delivery_address: Json;
          customer_notes: string | null;
          idempotency_key: string | null;
          cancellation_reason: string | null;
          cancelled_by: UserRole | null;
          placed_at: string;
          confirmed_at: string | null;
          packed_at: string | null;
          dispatched_at: string | null;
          delivered_at: string | null;
          cancelled_at: string | null;
          updated_at: string;
        };
        Insert: {
          id?: string;
          order_number: string;
          customer_id: string;
          delivery_partner_id?: string | null;
          partner_accepted_at?: string | null;
          dispatch_person_name?: string | null;
          dispatch_person_phone?: string | null;
          dispatch_notes?: string | null;
          distance_km?: number | null;
          status?: OrderStatus;
          payment_method?: 'COD';
          cod_status?: CodStatus;
          subtotal: number;
          delivery_fee?: number;
          total_amount: number;
          cod_collected_amount?: number | null;
          cod_collected_at?: string | null;
          cash_settlement_id?: string | null;
          delivery_address: Json;
          customer_notes?: string | null;
          idempotency_key?: string | null;
          cancellation_reason?: string | null;
          cancelled_by?: UserRole | null;
          placed_at?: string;
          confirmed_at?: string | null;
          packed_at?: string | null;
          dispatched_at?: string | null;
          delivered_at?: string | null;
          cancelled_at?: string | null;
          updated_at?: string;
        };
        Update: {
          id?: string;
          order_number?: string;
          customer_id?: string;
          delivery_partner_id?: string | null;
          partner_accepted_at?: string | null;
          dispatch_person_name?: string | null;
          dispatch_person_phone?: string | null;
          dispatch_notes?: string | null;
          distance_km?: number | null;
          status?: OrderStatus;
          payment_method?: 'COD';
          cod_status?: CodStatus;
          subtotal?: number;
          delivery_fee?: number;
          total_amount?: number;
          cod_collected_amount?: number | null;
          cod_collected_at?: string | null;
          cash_settlement_id?: string | null;
          delivery_address?: Json;
          customer_notes?: string | null;
          idempotency_key?: string | null;
          cancellation_reason?: string | null;
          cancelled_by?: UserRole | null;
          placed_at?: string;
          confirmed_at?: string | null;
          packed_at?: string | null;
          dispatched_at?: string | null;
          delivered_at?: string | null;
          cancelled_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      order_items: {
        Row: {
          id: string;
          order_id: string;
          product_id: string;
          product_name: string;
          unit: string;
          unit_price: number;
          quantity: number;
          total_price: number;
        };
        Insert: {
          id?: string;
          order_id: string;
          product_id: string;
          product_name: string;
          unit: string;
          unit_price: number;
          quantity: number;
          total_price: number;
        };
        Update: {
          id?: string;
          order_id?: string;
          product_id?: string;
          product_name?: string;
          unit?: string;
          unit_price?: number;
          quantity?: number;
          total_price?: number;
        };
        Relationships: [];
      };
      order_status_logs: {
        Row: {
          id: string;
          order_id: string;
          previous_status: OrderStatus | null;
          new_status: OrderStatus;
          changed_by: string | null;
          remarks: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          order_id: string;
          previous_status?: OrderStatus | null;
          new_status: OrderStatus;
          changed_by?: string | null;
          remarks?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          order_id?: string;
          previous_status?: OrderStatus | null;
          new_status?: OrderStatus;
          changed_by?: string | null;
          remarks?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      cash_settlements: {
        Row: {
          id: string;
          settlement_reference: string;
          delivery_partner_id: string;
          admin_id: string;
          total_orders_settled: number;
          expected_cash_amount: number;
          actual_cash_received: number;
          discrepancy_amount: number;
          discrepancy_notes: string | null;
          settled_at: string;
        };
        Insert: {
          id?: string;
          settlement_reference: string;
          delivery_partner_id: string;
          admin_id: string;
          total_orders_settled: number;
          expected_cash_amount: number;
          actual_cash_received: number;
          discrepancy_amount?: number;
          discrepancy_notes?: string | null;
          settled_at?: string;
        };
        Update: {
          id?: string;
          settlement_reference?: string;
          delivery_partner_id?: string;
          admin_id?: string;
          total_orders_settled?: number;
          expected_cash_amount?: number;
          actual_cash_received?: number;
          discrepancy_amount?: number;
          discrepancy_notes?: string | null;
          settled_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      place_order: {
        Args: {
          p_address_id: string;
          p_items: Json;
          p_customer_notes?: string | null;
          p_idempotency_key?: string | null;
        };
        Returns: Json;
      };
      cancel_order: {
        Args: {
          p_order_id: string;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      admin_update_user_role: {
        Args: {
          p_target_user_id: string;
          p_new_role: UserRole;
        };
        Returns: undefined;
      };
      settle_delivery_partner_cash: {
        Args: {
          p_delivery_partner_id: string;
          p_actual_cash_received: number;
          p_notes?: string | null;
        };
        Returns: Json;
      };
      review_address_verification: {
        Args: {
          p_address_id: string;
          p_action: string;
          p_rejection_reason?: string | null;
          p_notes?: string | null;
        };
        Returns: Json;
      };
      is_admin: {
        Args: { user_id?: string };
        Returns: boolean;
      };
      is_delivery_partner: {
        Args: { user_id?: string };
        Returns: boolean;
      };
      register_delivery_partner: {
        Args: {
          p_full_name: string;
          p_phone: string;
          p_password?: string;
          p_email?: string | null;
        };
        Returns: {
          success: boolean;
          partner: Database['public']['Tables']['profiles']['Row'];
          login_email?: string;
          message: string;
        };
      };
      update_delivery_partner: {
        Args: {
          p_partner_id: string;
          p_full_name?: string | null;
          p_phone?: string | null;
          p_email?: string | null;
          p_is_active?: boolean | null;
          p_new_password?: string | null;
        };
        Returns: {
          success: boolean;
          partner: Database['public']['Tables']['profiles']['Row'];
          login_email?: string;
          message: string;
        };
      };
      admin_assign_order_to_partner: {
        Args: {
          p_order_id: string;
          p_delivery_partner_id: string;
          p_notes?: string | null;
        };
        Returns: {
          success: boolean;
          order: Database['public']['Tables']['orders']['Row'];
          message: string;
        };
      };
      partner_accept_order: {
        Args: {
          p_order_id: string;
        };
        Returns: {
          success: boolean;
          order: Database['public']['Tables']['orders']['Row'];
          message: string;
        };
      };
      update_store_settings: {
        Args: {
          p_settings: Json;
        };
        Returns: {
          success: boolean;
          settings: Database['public']['Tables']['store_settings']['Row'];
          message: string;
        };
      };
      delete_or_reassign_category: {
        Args: {
          p_category_id: string;
          p_reassign_to_category_id?: string | null;
        };
        Returns: {
          success: boolean;
          message: string;
          reassigned_products?: number;
        };
      };
      admin_update_order_status: {
        Args: {
          p_order_id: string;
          p_new_status: OrderStatus;
          p_reason?: string | null;
          p_dispatch_person_name?: string | null;
          p_dispatch_person_phone?: string | null;
          p_dispatch_notes?: string | null;
        };
        Returns: {
          success: boolean;
          order: Database['public']['Tables']['orders']['Row'];
          message: string;
        };
      };
      confirm_order_cod_payment: {
        Args: {
          p_order_id: string;
          p_amount?: number | null;
          p_notes?: string | null;
        };
        Returns: {
          success: boolean;
          order: Database['public']['Tables']['orders']['Row'];
          message: string;
        };
      };
    };
    Enums: {
      user_role: UserRole;
      order_status: OrderStatus;
      cod_status: CodStatus;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};
