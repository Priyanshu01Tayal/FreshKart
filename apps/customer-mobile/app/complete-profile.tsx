import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { User, Phone, Mail, ShieldCheck, AlertCircle, ArrowRight } from 'lucide-react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { colors } from '../src/theme/colors';
import { useAuthStore, isValidIndianPhone } from '../src/store/useAuthStore';

export default function CompleteProfileScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ returnTo?: string }>();
  const returnTo = params.returnTo || '/(tabs)';

  const user = useAuthStore((state) => state.user);
  const profile = useAuthStore((state) => state.profile);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const updateProfile = useAuthStore((state) => state.updateProfile);

  const initialName =
    profile?.full_name &&
    !['customer', 'freshkart customer'].includes(profile.full_name.trim().toLowerCase())
      ? profile.full_name
      : '';
  const initialPhone = (profile?.phone_number || '').replace(/\D/g, '').slice(-10);

  const [fullName, setFullName] = useState(initialName);
  const [phoneNumber, setPhoneNumber] = useState(initialPhone);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) {
      router.replace({
        pathname: '/(auth)/login',
        params: { returnTo },
      });
    }
  }, [isAuthenticated, router, returnTo]);

  const verifiedEmail = profile?.email || user?.email || '';

  const handleSave = async () => {
    setErrorMessage(null);
    const trimmedName = fullName.trim();
    const cleanPhone = phoneNumber.replace(/\D/g, '');

    if (trimmedName.length < 2) {
      setErrorMessage('Please enter your full name (at least 2 characters).');
      return;
    }

    if (!isValidIndianPhone(cleanPhone)) {
      setErrorMessage('Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.');
      return;
    }

    setSaving(true);
    const res = await updateProfile({
      fullName: trimmedName,
      phoneNumber: cleanPhone,
    });
    setSaving(false);

    if (res.success) {
      router.replace(returnTo as any);
    } else {
      setErrorMessage(res.message || 'Could not save your profile details.');
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <KeyboardAvoidingView
        style={styles.keyboardContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <Text style={styles.title}>Complete Your Profile</Text>
            <Text style={styles.subtitle}>
              Add your name and contact mobile number so FreshKart can reach you about your grocery deliveries.
            </Text>
          </View>

          {errorMessage && (
            <View style={styles.errorBox}>
              <AlertCircle color={colors.danger} size={16} />
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          )}

          {/* Verified Email (read-only) */}
          <View style={styles.fieldGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Email Address</Text>
              <View style={styles.verifiedBadge}>
                <ShieldCheck color={colors.primaryDark} size={12} />
                <Text style={styles.verifiedBadgeText}>Verified</Text>
              </View>
            </View>
            <View style={[styles.inputRow, styles.readOnlyRow]}>
              <Mail color={colors.primary} size={18} />
              <Text style={styles.readOnlyText} numberOfLines={1}>
                {verifiedEmail || 'Not available'}
              </Text>
            </View>
          </View>

          {/* Full Name */}
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Full Name *</Text>
            <View style={styles.inputRow}>
              <User color={colors.textSecondary} size={18} />
              <TextInput
                style={styles.input}
                placeholder="Enter your full name"
                placeholderTextColor={colors.textMuted}
                value={fullName}
                onChangeText={setFullName}
                autoCapitalize="words"
                autoFocus
              />
            </View>
          </View>

          {/* Mandatory Unverified Mobile Number */}
          <View style={styles.fieldGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Mobile Number *</Text>
              <View style={styles.unverifiedBadge}>
                <Text style={styles.unverifiedBadgeText}>Not SMS-Verified</Text>
              </View>
            </View>
            <View style={styles.inputRow}>
              <Text style={styles.prefixText}>+91</Text>
              <Phone color={colors.textSecondary} size={16} />
              <TextInput
                style={styles.input}
                placeholder="10-digit mobile number"
                placeholderTextColor={colors.textMuted}
                keyboardType="phone-pad"
                maxLength={10}
                value={phoneNumber}
                onChangeText={(text) => setPhoneNumber(text.replace(/\D/g, ''))}
              />
            </View>
            <Text style={styles.helperText}>
              Required for delivery coordination only. SMS OTP verification is not required.
            </Text>
          </View>

          <TouchableOpacity
            style={[
              styles.saveBtn,
              (saving || fullName.trim().length < 2 || !isValidIndianPhone(phoneNumber)) &&
                styles.saveBtnDisabled,
            ]}
            onPress={handleSave}
            disabled={saving}
            activeOpacity={0.8}
          >
            {saving ? (
              <ActivityIndicator color={colors.textInverse} size="small" />
            ) : (
              <>
                <Text style={styles.saveBtnText}>Save & Continue</Text>
                <ArrowRight color={colors.textInverse} size={18} />
              </>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  keyboardContainer: {
    flex: 1,
  },
  content: {
    padding: 24,
    gap: 18,
  },
  header: {
    gap: 6,
    marginBottom: 4,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.text,
  },
  subtitle: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FDECEC',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#FACCCC',
  },
  errorText: {
    fontSize: 12,
    color: colors.danger,
    fontWeight: '600',
    flex: 1,
  },
  fieldGroup: {
    gap: 6,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  verifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  verifiedBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.primaryDark,
  },
  unverifiedBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  unverifiedBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#92400E',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  readOnlyRow: {
    backgroundColor: '#F2F7F3',
  },
  readOnlyText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  prefixText: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  input: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
    paddingVertical: 2,
  },
  helperText: {
    fontSize: 11,
    color: colors.textMuted,
    lineHeight: 16,
  },
  saveBtn: {
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 14,
    gap: 8,
    marginTop: 8,
  },
  saveBtnDisabled: {
    opacity: 0.6,
  },
  saveBtnText: {
    color: colors.textInverse,
    fontSize: 15,
    fontWeight: '800',
  },
});
