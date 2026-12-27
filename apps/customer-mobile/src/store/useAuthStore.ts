import { create } from 'zustand';
import type { User } from '@supabase/supabase-js';
import type { Database } from '@freshkart/shared';
import { supabase, isSupabaseConfigured } from '../services/supabase';

export type Profile = Database['public']['Tables']['profiles']['Row'];

interface ProfileUpdateInput {
  fullName: string;
  phoneNumber?: string;
}

interface AuthState {
  user: User | null;
  profile: Profile | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;

  initAuth: () => Promise<void>;
  sendEmailOtp: (email: string) => Promise<{ success: boolean; message?: string }>;
  verifyEmailOtp: (
    email: string,
    token: string
  ) => Promise<{ success: boolean; message?: string; needsProfileCompletion?: boolean }>;
  updateProfile: (
    input: string | ProfileUpdateInput
  ) => Promise<{ success: boolean; message?: string }>;
  signOut: () => Promise<void>;
  clearError: () => void;
}

export function formatIndiaPhone(input: string): string {
  const digits = input.replace(/\D/g, '');
  const tenDigits = digits.length > 10 ? digits.slice(-10) : digits;
  return `+91${tenDigits}`;
}

export function isValidIndianPhone(input: string): boolean {
  const digits = input.replace(/\D/g, '');
  if (digits.length === 10) {
    return /^[6-9]\d{9}$/.test(digits);
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return /^[6-9]\d{9}$/.test(digits.slice(2));
  }
  return false;
}

export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase();
}

export function isValidEmail(input: string): boolean {
  const normalized = normalizeEmail(input);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized);
}

const PLACEHOLDER_NAMES = new Set(['', 'customer', 'freshkart customer']);

export function isProfileComplete(
  profile: Profile | null | undefined,
  user: User | null | undefined
): boolean {
  if (!profile) return false;
  const name = (profile.full_name || '').trim();
  const hasRealName = name.length >= 2 && !PLACEHOLDER_NAMES.has(name.toLowerCase());
  const hasValidPhone = Boolean(profile.phone_number && isValidIndianPhone(profile.phone_number));
  const resolvedEmail = profile.email || user?.email || '';
  // Legacy phone-only accounts (without real email) stay accessible if they already have name + phone.
  // Email-OTP accounts always have user.email populated.
  const hasValidEmail = !user?.email || isValidEmail(resolvedEmail);
  return hasRealName && hasValidPhone && hasValidEmail;
}

function mapAuthError(rawMessage: string, context: 'send' | 'verify'): string {
  const lower = rawMessage.toLowerCase();
  if (lower.includes('network') || lower.includes('failed to fetch') || lower.includes('fetch failed')) {
    return 'Network error. Please check your internet connection and try again.';
  }
  if (lower.includes('rate limit') || lower.includes('security purposes') || lower.includes('too many')) {
    return 'Too many requests. Please wait a moment before requesting another code.';
  }
  if (context === 'verify') {
    if (lower.includes('expired')) {
      return 'This verification code has expired. Please request a new OTP.';
    }
    if (lower.includes('invalid') || lower.includes('token')) {
      return 'Invalid verification code. Please check the 6-digit OTP and try again.';
    }
  } else {
    if (lower.includes('invalid email') || lower.includes('unable to validate email')) {
      return 'Please enter a valid email address.';
    }
    if (lower.includes('smtp') || lower.includes('email provider') || lower.includes('sending')) {
      return 'Unable to send verification email right now. Please try again shortly.';
    }
  }
  return rawMessage;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  profile: null,
  isAuthenticated: false,
  isLoading: true,
  error: null,

  clearError: () => set({ error: null }),

  initAuth: async () => {
    if (!isSupabaseConfigured) {
      set({ isLoading: false, isAuthenticated: false });
      return;
    }

    try {
      set({ isLoading: true, error: null });
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError) {
        throw sessionError;
      }

      if (session?.user) {
        const { data: profileData, error: profError } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', session.user.id)
          .maybeSingle();

        if (profError) {
          console.warn('Profile fetch error on init:', profError.message);
        }

        set({
          user: session.user,
          profile: profileData ?? null,
          isAuthenticated: true,
          isLoading: false,
        });
      } else {
        set({
          user: null,
          profile: null,
          isAuthenticated: false,
          isLoading: false,
        });
      }

      supabase.auth.onAuthStateChange(async (event, currentSession) => {
        if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && currentSession?.user) {
          const { data: profileData } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', currentSession.user.id)
            .maybeSingle();

          set({
            user: currentSession.user,
            profile: profileData ?? null,
            isAuthenticated: true,
            isLoading: false,
          });
        } else if (event === 'SIGNED_OUT') {
          // Guest cart in useCartStore is preserved on sign out
          set({
            user: null,
            profile: null,
            isAuthenticated: false,
            isLoading: false,
          });
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to initialize session';
      set({ error: msg, isLoading: false, isAuthenticated: false });
    }
  },

  sendEmailOtp: async (email: string) => {
    const normalized = normalizeEmail(email);
    if (!isValidEmail(normalized)) {
      return {
        success: false,
        message: 'Please enter a valid email address.',
      };
    }

    if (!isSupabaseConfigured) {
      return {
        success: false,
        message: 'Supabase is not configured. Please set EXPO_PUBLIC_SUPABASE_URL and ANON key.',
      };
    }

    try {
      set({ isLoading: true, error: null });

      const { error: otpError } = await supabase.auth.signInWithOtp({
        email: normalized,
      });

      if (otpError) {
        const friendlyMsg = mapAuthError(otpError.message, 'send');
        set({ error: friendlyMsg, isLoading: false });
        return { success: false, message: friendlyMsg };
      }

      set({ isLoading: false });
      return { success: true };
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Failed to send verification code';
      const friendlyMsg = mapAuthError(raw, 'send');
      set({ error: friendlyMsg, isLoading: false });
      return { success: false, message: friendlyMsg };
    }
  },

  verifyEmailOtp: async (email: string, token: string) => {
    const normalized = normalizeEmail(email);
    if (!isValidEmail(normalized)) {
      return {
        success: false,
        message: 'Please enter a valid email address.',
      };
    }

    const cleanToken = token.trim().replace(/\D/g, '');
    if (cleanToken.length !== 6) {
      return {
        success: false,
        message: 'Please enter the full 6-digit verification code.',
      };
    }

    if (!isSupabaseConfigured) {
      return {
        success: false,
        message: 'Supabase is not configured.',
      };
    }

    try {
      set({ isLoading: true, error: null });

      const { data, error: verifyError } = await supabase.auth.verifyOtp({
        email: normalized,
        token: cleanToken,
        type: 'email',
      });

      if (verifyError) {
        const friendlyMsg = mapAuthError(verifyError.message, 'verify');
        set({ error: friendlyMsg, isLoading: false });
        return { success: false, message: friendlyMsg };
      }

      if (!data.user) {
        set({ error: 'User session could not be established.', isLoading: false });
        return { success: false, message: 'Authentication failed. Please try again.' };
      }

      // Fetch profile row created by handle_new_user() trigger (role hardcoded to 'customer')
      let { data: profileData } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', data.user.id)
        .maybeSingle();

      // If missing for any reason, wait briefly and retry once (never send role escalation)
      if (!profileData) {
        const { data: retryProfile } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', data.user.id)
          .maybeSingle();
        profileData = retryProfile ?? null;
      }

      const needsProfileCompletion = !isProfileComplete(profileData, data.user);

      set({
        user: data.user,
        profile: profileData,
        isAuthenticated: true,
        isLoading: false,
        error: null,
      });

      return { success: true, needsProfileCompletion };
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Failed to verify OTP code';
      const friendlyMsg = mapAuthError(raw, 'verify');
      set({ error: friendlyMsg, isLoading: false });
      return { success: false, message: friendlyMsg };
    }
  },

  updateProfile: async (input: string | ProfileUpdateInput) => {
    const { user, profile } = get();
    if (!user || !profile) {
      return { success: false, message: 'Must be logged in to update profile.' };
    }

    const fullName = typeof input === 'string' ? input : input.fullName;
    const rawPhone = typeof input === 'string' ? undefined : input.phoneNumber;

    const trimmedName = fullName.trim();
    if (trimmedName.length < 2) {
      return { success: false, message: 'Please enter a valid full name (at least 2 characters).' };
    }

    const updates: Database['public']['Tables']['profiles']['Update'] = {
      full_name: trimmedName,
      updated_at: new Date().toISOString(),
    };

    if (rawPhone !== undefined) {
      if (!isValidIndianPhone(rawPhone)) {
        return {
          success: false,
          message: 'Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.',
        };
      }
      const formattedPhone = formatIndiaPhone(rawPhone);
      if (formattedPhone !== profile.phone_number) {
        updates.phone_number = formattedPhone;
        // Unverified contact number — NEVER mark as SMS-verified
        updates.phone_verified = false;
      }
    }

    // Keep profile email synced to verified auth email if missing
    if (!profile.email && user.email && isValidEmail(user.email)) {
      updates.email = normalizeEmail(user.email);
    }

    try {
      set({ isLoading: true });

      const { data, error: updateError } = await supabase
        .from('profiles')
        .update(updates)
        .eq('id', user.id)
        .select('*')
        .single();

      if (updateError) {
        if (updateError.code === '23505') {
          const msg = updateError.message?.toLowerCase().includes('phone')
            ? 'This mobile number is already associated with another account. Please use a different number.'
            : 'This email address is already associated with another account.';
          set({ isLoading: false });
          return { success: false, message: msg };
        }
        throw updateError;
      }

      set({ profile: data, isLoading: false });
      return { success: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update profile';
      set({ isLoading: false });
      return { success: false, message: msg };
    }
  },

  signOut: async () => {
    try {
      set({ isLoading: true });
      await supabase.auth.signOut();
      set({
        user: null,
        profile: null,
        isAuthenticated: false,
        isLoading: false,
        error: null,
      });
    } catch (err) {
      console.warn('Sign out error:', err);
      set({
        user: null,
        profile: null,
        isAuthenticated: false,
        isLoading: false,
      });
    }
  },
}));
