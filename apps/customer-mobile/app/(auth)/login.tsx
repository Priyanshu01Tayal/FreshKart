import React, { useState, useEffect } from 'react';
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
import { Mail, Shield, ArrowRight, RotateCw, AlertCircle } from 'lucide-react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { colors } from '../../src/theme/colors';
import { useAuthStore, isValidEmail, normalizeEmail } from '../../src/store/useAuthStore';

export default function LoginModal() {
  const router = useRouter();
  const params = useLocalSearchParams<{ returnTo?: string }>();
  const returnTo = params.returnTo || '/(tabs)/profile';

  const sendEmailOtp = useAuthStore((state) => state.sendEmailOtp);
  const verifyEmailOtp = useAuthStore((state) => state.verifyEmailOtp);
  const isLoading = useAuthStore((state) => state.isLoading);
  const authError = useAuthStore((state) => state.error);
  const clearError = useAuthStore((state) => state.clearError);

  const [email, setEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [step, setStep] = useState<'email' | 'otp'>('email');
  const [localError, setLocalError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [sentNotice, setSentNotice] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    if (cooldown > 0) {
      timer = setTimeout(() => setCooldown((prev) => prev - 1), 1000);
    }
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [cooldown]);

  const handleSendOtp = async () => {
    setLocalError(null);
    setSentNotice(null);
    clearError();

    const normalized = normalizeEmail(email);
    if (!isValidEmail(normalized)) {
      setLocalError('Please enter a valid email address (e.g. name@example.com).');
      return;
    }

    const res = await sendEmailOtp(normalized);
    if (res.success) {
      setEmail(normalized);
      setStep('otp');
      setCooldown(60);
      setOtpCode('');
      setSentNotice(`A 6-digit verification code has been sent to ${normalized}.`);
    } else {
      setLocalError(res.message || 'Failed to send verification code.');
    }
  };

  const handleVerifyOtp = async () => {
    setLocalError(null);
    clearError();

    const cleanToken = otpCode.trim().replace(/\D/g, '');
    if (cleanToken.length !== 6) {
      setLocalError('Please enter the full 6-digit OTP code.');
      return;
    }

    const res = await verifyEmailOtp(email, cleanToken);
    if (res.success) {
      if (res.needsProfileCompletion) {
        router.replace({
          pathname: '/complete-profile',
          params: { returnTo },
        });
      } else {
        router.replace(returnTo as any);
      }
    } else {
      setLocalError(res.message || 'Verification failed.');
    }
  };

  const handleResendOtp = async () => {
    if (cooldown > 0 || isLoading) return;
    await handleSendOtp();
  };

  const errorMessage = localError || authError;

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <KeyboardAvoidingView
        style={styles.keyboardContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.iconCircle}>
            <Mail color={colors.primary} size={32} />
          </View>

          <View style={styles.header}>
            <Text style={styles.title}>
              {step === 'email' ? 'Verify Email Address' : 'Enter 6-Digit OTP'}
            </Text>
            <Text style={styles.subtitle}>
              {step === 'email'
                ? 'We will send a 6-digit verification code to your email address to sign in or create your account.'
                : `Enter the 6-digit verification code sent to ${normalizeEmail(email)}.`}
            </Text>
          </View>

          {sentNotice && !errorMessage && step === 'otp' && (
            <View style={styles.successBox}>
              <Text style={styles.successText}>{sentNotice}</Text>
            </View>
          )}

          {errorMessage && (
            <View style={styles.errorBox}>
              <AlertCircle color={colors.danger} size={16} />
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          )}

          {step === 'email' ? (
            <View style={styles.inputContainer}>
              <TextInput
                style={styles.input}
                placeholder="you@example.com"
                placeholderTextColor={colors.textMuted}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                value={email}
                onChangeText={(text) => {
                  setEmail(text);
                  if (errorMessage) {
                    setLocalError(null);
                    clearError();
                  }
                }}
                autoFocus
              />
            </View>
          ) : (
            <View style={styles.otpSection}>
              <View style={styles.inputContainer}>
                <TextInput
                  style={[styles.input, styles.otpInput]}
                  placeholder="000000"
                  placeholderTextColor={colors.textMuted}
                  keyboardType="number-pad"
                  maxLength={6}
                  value={otpCode}
                  onChangeText={(text) => {
                    setOtpCode(text.replace(/\D/g, ''));
                    if (errorMessage) {
                      setLocalError(null);
                      clearError();
                    }
                  }}
                  autoFocus
                />
              </View>

              <View style={styles.resendRow}>
                <TouchableOpacity
                  onPress={handleResendOtp}
                  disabled={cooldown > 0 || isLoading}
                  style={styles.resendBtn}
                >
                  <RotateCw
                    color={cooldown > 0 ? colors.textMuted : colors.primary}
                    size={14}
                  />
                  <Text
                    style={[
                      styles.resendText,
                      cooldown > 0 && styles.resendTextDisabled,
                    ]}
                  >
                    {cooldown > 0 ? `Resend OTP in ${cooldown}s` : 'Resend OTP'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => {
                    setStep('email');
                    setOtpCode('');
                    setSentNotice(null);
                    setLocalError(null);
                    clearError();
                  }}
                >
                  <Text style={styles.changeEmailText}>Change Email</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          <TouchableOpacity
            style={[
              styles.submitBtn,
              (isLoading ||
                (step === 'email' && !isValidEmail(email)) ||
                (step === 'otp' && otpCode.replace(/\D/g, '').length < 6)) &&
                styles.disabledBtn,
            ]}
            onPress={step === 'email' ? handleSendOtp : handleVerifyOtp}
            disabled={
              isLoading ||
              (step === 'email' && !isValidEmail(email)) ||
              (step === 'otp' && otpCode.replace(/\D/g, '').length < 6)
            }
            activeOpacity={0.8}
          >
            {isLoading ? (
              <ActivityIndicator color={colors.textInverse} size="small" />
            ) : (
              <>
                <Text style={styles.submitBtnText}>
                  {step === 'email' ? 'Send OTP' : 'Verify & Continue'}
                </Text>
                <ArrowRight color={colors.textInverse} size={16} />
              </>
            )}
          </TouchableOpacity>

          <View style={styles.securityNote}>
            <Shield color={colors.primary} size={14} />
            <Text style={styles.securityText}>
              Secured by Supabase Email OTP. Public registration always creates a customer account.
            </Text>
          </View>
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
    gap: 16,
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginTop: 8,
    marginBottom: 4,
  },
  header: {
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
    maxWidth: 300,
  },
  successBox: {
    backgroundColor: colors.primaryLight,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#C4E3CC',
  },
  successText: {
    fontSize: 12,
    color: colors.primaryDark,
    fontWeight: '600',
    textAlign: 'center',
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
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  input: {
    flex: 1,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 15,
    color: colors.text,
    fontWeight: '600',
  },
  otpSection: {
    gap: 12,
  },
  otpInput: {
    textAlign: 'center',
    letterSpacing: 10,
    fontSize: 24,
    fontWeight: '800',
  },
  resendRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  resendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  resendText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  resendTextDisabled: {
    color: colors.textMuted,
  },
  changeEmailText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  submitBtn: {
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 14,
    gap: 8,
    marginTop: 10,
  },
  disabledBtn: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  submitBtnText: {
    color: colors.textInverse,
    fontSize: 15,
    fontWeight: '800',
  },
  securityNote: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 16,
    paddingHorizontal: 8,
  },
  securityText: {
    fontSize: 11,
    color: colors.textMuted,
    textAlign: 'center',
    flex: 1,
  },
});
