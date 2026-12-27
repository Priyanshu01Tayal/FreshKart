import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TextInput,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Switch,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { X, Check, MapPin, Navigation, Info } from 'lucide-react-native';
import * as Location from 'expo-location';
import { colors } from '../theme/colors';
import type { Address, AddressInput } from '../hooks/useAddresses';

interface AddressFormModalProps {
  visible: boolean;
  onClose: () => void;
  onSave: (data: AddressInput) => Promise<{ success: boolean; message?: string }>;
  initialAddress?: Address | null;
  defaultPhone?: string;
  defaultName?: string;
}

export function AddressFormModal({
  visible,
  onClose,
  onSave,
  initialAddress,
  defaultPhone = '',
  defaultName = '',
}: AddressFormModalProps) {
  const [label, setLabel] = useState<'Home' | 'Work' | 'Other'>('Home');
  const [recipientName, setRecipientName] = useState('');
  const [phone, setPhone] = useState('');
  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [landmark, setLandmark] = useState('');
  const [city, setCity] = useState('Thana Bhawan');
  const [state, setState] = useState('Uttar Pradesh');
  const [pincode, setPincode] = useState('247777');
  const [latitude, setLatitude] = useState<string>('');
  const [longitude, setLongitude] = useState<string>('');
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [isDefault, setIsDefault] = useState(false);
  const [gpsDetecting, setGpsDetecting] = useState<boolean>(false);
  const [gpsStatusText, setGpsStatusText] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleShareGPS = async () => {
    setErrorMessage(null);
    setGpsDetecting(true);
    setGpsStatusText('Requesting location permission...');

    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setGpsStatusText(null);
        setErrorMessage('Location permission was denied. Please enable foreground location access to capture your delivery coordinates.');
        return;
      }

      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!servicesEnabled) {
        setGpsStatusText(null);
        setErrorMessage('GPS / Location services are turned off on your device. Please enable Location in Settings and tap "Use Current Location".');
        return;
      }

      setGpsStatusText('Capturing accurate GPS coordinates...');
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });

      if (position && position.coords) {
        setLatitude(position.coords.latitude.toFixed(7));
        setLongitude(position.coords.longitude.toFixed(7));
        const acc = typeof position.coords.accuracy === 'number'
          ? Math.round(position.coords.accuracy * 10) / 10
          : null;
        setGpsAccuracy(acc);
        setGpsStatusText(acc !== null ? `Location captured (±${acc}m accuracy)` : 'Location captured');
      } else {
        setGpsStatusText(null);
        setErrorMessage('Unable to retrieve your current GPS location. Please try again.');
      }
    } catch (err: unknown) {
      setGpsStatusText(null);
      const message = err instanceof Error ? err.message : 'GPS service unavailable';
      setErrorMessage(`GPS error: ${message}. Please try again.`);
    } finally {
      setGpsDetecting(false);
    }
  };

  useEffect(() => {
    if (!visible) return;
    if (initialAddress) {
      setLabel((initialAddress.label as 'Home' | 'Work' | 'Other') || 'Home');
      setRecipientName(initialAddress.recipient_name || '');
      setPhone(initialAddress.phone || '');
      setAddressLine1(initialAddress.address_line1 || '');
      setAddressLine2(initialAddress.address_line2 || '');
      setLandmark(initialAddress.landmark || '');
      setCity(initialAddress.city || 'Thana Bhawan');
      setState(initialAddress.state || 'Uttar Pradesh');
      setPincode(initialAddress.pincode || '247777');
      setLatitude(initialAddress.latitude !== null && initialAddress.latitude !== undefined ? String(initialAddress.latitude) : '');
      setLongitude(initialAddress.longitude !== null && initialAddress.longitude !== undefined ? String(initialAddress.longitude) : '');
      setGpsAccuracy(initialAddress.gps_accuracy ?? null);
      setGpsStatusText(
        initialAddress.latitude !== null && initialAddress.longitude !== null
          ? initialAddress.gps_accuracy
            ? `Saved GPS (±${initialAddress.gps_accuracy}m accuracy)`
            : 'Saved GPS coordinates'
          : null
      );
      setIsDefault(Boolean(initialAddress.is_default));
      if (initialAddress.latitude === null || initialAddress.longitude === null) {
        void handleShareGPS();
      }
    } else {
      setLabel('Home');
      setRecipientName(defaultName);
      setPhone(defaultPhone.replace(/\D/g, '').slice(-10));
      setAddressLine1('');
      setAddressLine2('');
      setLandmark('');
      setCity('Thana Bhawan');
      setState('Uttar Pradesh');
      setPincode('247777');
      setLatitude('');
      setLongitude('');
      setGpsAccuracy(null);
      setGpsStatusText(null);
      setIsDefault(false);
      // Automatically capture foreground GPS for new addresses
      void handleShareGPS();
    }
    setErrorMessage(null);
  }, [initialAddress, visible, defaultName, defaultPhone]);

  const handleSubmit = async () => {
    setErrorMessage(null);

    const cleanName = recipientName.trim();
    const cleanPhone = phone.trim().replace(/\D/g, '');
    const cleanLine1 = addressLine1.trim();
    const cleanPincode = pincode.trim().replace(/\D/g, '');

    if (!cleanName) {
      setErrorMessage('Please enter recipient name.');
      return;
    }
    if (cleanPhone.length < 10) {
      setErrorMessage('Please enter a valid 10-digit mobile number.');
      return;
    }
    if (!cleanLine1) {
      setErrorMessage('Please enter house, flat, or building details.');
      return;
    }
    const cleanCity = city.trim();
    const cleanState = state.trim();
    if (!cleanCity) {
      setErrorMessage('Please enter city / town.');
      return;
    }
    if (!cleanState) {
      setErrorMessage('Please enter state.');
      return;
    }
    if (cleanPincode.length !== 6) {
      setErrorMessage('Please enter a valid 6-digit PIN code.');
      return;
    }

    let parsedLat: number | null = null;
    let parsedLon: number | null = null;
    if (!latitude.trim() || !longitude.trim()) {
      setErrorMessage('GPS location is required for delivery. Please tap "Use Current Location" to capture your coordinates.');
      return;
    }
    const pLat = parseFloat(latitude.trim());
    if (isNaN(pLat) || pLat < -90 || pLat > 90) {
      setErrorMessage('Latitude must be a valid coordinate between -90 and 90.');
      return;
    }
    parsedLat = pLat;

    const pLon = parseFloat(longitude.trim());
    if (isNaN(pLon) || pLon < -180 || pLon > 180) {
      setErrorMessage('Longitude must be a valid coordinate between -180 and 180.');
      return;
    }
    parsedLon = pLon;

    setSaving(true);
    const result = await onSave({
      label,
      recipient_name: cleanName,
      phone: cleanPhone,
      address_line1: cleanLine1,
      address_line2: addressLine2.trim() || null,
      landmark: landmark.trim() || null,
      city: cleanCity,
      state: cleanState,
      pincode: cleanPincode,
      latitude: parsedLat,
      longitude: parsedLon,
      gps_accuracy: gpsAccuracy,
      is_default: isDefault,
    });
    setSaving(false);

    if (result.success) {
      onClose();
    } else {
      setErrorMessage(result.message || 'Failed to save address.');
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={styles.modalContainer} edges={['top', 'bottom']}>
        <KeyboardAvoidingView
          style={styles.keyboardView}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {/* Header */}
          <View style={styles.header}>
            <Text style={styles.title}>
              {initialAddress ? 'Edit Address' : 'Add New Address'}
            </Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <X color={colors.text} size={20} />
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.scrollArea} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
            {/* Label / Type Selector */}
            <Text style={styles.sectionLabel}>Save Address As</Text>
            <View style={styles.labelChips}>
              {(['Home', 'Work', 'Other'] as const).map((item) => (
                <TouchableOpacity
                  key={item}
                  style={[styles.chip, label === item && styles.chipActive]}
                  onPress={() => setLabel(item)}
                >
                  <Text style={[styles.chipText, label === item && styles.chipTextActive]}>
                    {item}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Error Banner */}
            {errorMessage && (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            )}

            {/* Recipient Info */}
            <Text style={styles.inputLabel}>Recipient Full Name *</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Ramesh Kumar"
              placeholderTextColor={colors.textMuted}
              value={recipientName}
              onChangeText={setRecipientName}
            />

            <Text style={styles.inputLabel}>Phone Number *</Text>
            <TextInput
              style={styles.input}
              placeholder="10-digit mobile number"
              placeholderTextColor={colors.textMuted}
              keyboardType="phone-pad"
              maxLength={10}
              value={phone}
              onChangeText={setPhone}
            />

            {/* House / Flat */}
            <Text style={styles.inputLabel}>House / Flat / Building No. *</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. House No. 12, Mohalla Chowk Bazar"
              placeholderTextColor={colors.textMuted}
              value={addressLine1}
              onChangeText={setAddressLine1}
            />

            {/* Street / Locality */}
            <Text style={styles.inputLabel}>Street / Area / Locality</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Main Bazar Road, Thana Bhawan"
              placeholderTextColor={colors.textMuted}
              value={addressLine2}
              onChangeText={setAddressLine2}
            />

            {/* Landmark */}
            <Text style={styles.inputLabel}>Landmark (Optional)</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Near Satyam Jewellers"
              placeholderTextColor={colors.textMuted}
              value={landmark}
              onChangeText={setLandmark}
            />

            {/* City, State, PIN */}
            <View style={styles.row}>
              <View style={styles.col}>
                <Text style={styles.inputLabel}>City *</Text>
                <TextInput
                  style={styles.input}
                  value={city}
                  onChangeText={setCity}
                  placeholder="City"
                  placeholderTextColor={colors.textMuted}
                />
              </View>
              <View style={styles.col}>
                <Text style={styles.inputLabel}>PIN Code *</Text>
                <TextInput
                  style={styles.input}
                  value={pincode}
                  onChangeText={setPincode}
                  placeholder="6 digits"
                  placeholderTextColor={colors.textMuted}
                  keyboardType="number-pad"
                  maxLength={6}
                />
              </View>
            </View>

            <Text style={styles.inputLabel}>State *</Text>
            <TextInput
              style={styles.input}
              value={state}
              onChangeText={setState}
              placeholder="State"
              placeholderTextColor={colors.textMuted}
            />

            {/* GPS Location Section */}
            <View style={styles.gpsSection}>
              <View style={styles.gpsHeaderRow}>
                <View style={styles.gpsTitleGroup}>
                  <MapPin color={colors.primary} size={16} />
                  <Text style={styles.gpsTitle}>Delivery GPS Location *</Text>
                </View>
                <TouchableOpacity
                  style={[styles.shareGpsBtn, gpsDetecting && styles.shareGpsBtnDisabled]}
                  onPress={handleShareGPS}
                  disabled={gpsDetecting}
                  activeOpacity={0.8}
                >
                  {gpsDetecting ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <>
                      <Navigation color={colors.primary} size={13} />
                      <Text style={styles.shareGpsBtnText}>Use Current Location</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>

              <Text style={styles.gpsHelperText}>
                We automatically capture your foreground GPS location to calculate exact delivery distance & charges from FreshKart.
              </Text>

              {gpsStatusText && (
                <Text style={[styles.gpsHelperText, { color: colors.primaryDark, fontWeight: '700', marginBottom: 6 }]}>
                  {gpsStatusText}
                </Text>
              )}

              <View style={styles.row}>
                <View style={styles.col}>
                  <Text style={styles.inputLabelSub}>Latitude</Text>
                  <TextInput
                    style={[styles.input, styles.monoInput]}
                    value={latitude}
                    onChangeText={(v) => {
                      setLatitude(v);
                      setGpsAccuracy(null);
                    }}
                    placeholder="Captured via GPS"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="numeric"
                  />
                </View>
                <View style={styles.col}>
                  <Text style={styles.inputLabelSub}>Longitude</Text>
                  <TextInput
                    style={[styles.input, styles.monoInput]}
                    value={longitude}
                    onChangeText={(v) => {
                      setLongitude(v);
                      setGpsAccuracy(null);
                    }}
                    placeholder="Captured via GPS"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="numeric"
                  />
                </View>
              </View>
            </View>

            {/* Default Address Switch */}
            <View style={styles.defaultSwitchRow}>
              <View style={styles.switchLabelContainer}>
                <Text style={styles.switchLabel}>Make default address</Text>
                <Text style={styles.switchSublabel}>Automatically select for quick deliveries</Text>
              </View>
              <Switch
                value={isDefault}
                onValueChange={setIsDefault}
                trackColor={{ false: colors.border, true: colors.primaryLight }}
                thumbColor={isDefault ? colors.primary : '#f4f3f4'}
              />
            </View>
          </ScrollView>

          {/* Save Button Footer */}
          <View style={styles.footer}>
            <TouchableOpacity
              style={[styles.saveBtn, saving && styles.saveBtnDisabled]}
              onPress={handleSubmit}
              disabled={saving}
              activeOpacity={0.8}
            >
              {saving ? (
                <ActivityIndicator color={colors.textInverse} size="small" />
              ) : (
                <>
                  <Check color={colors.textInverse} size={18} />
                  <Text style={styles.saveBtnText}>
                    {initialAddress ? 'Update Address' : 'Save Address'}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalContainer: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  keyboardView: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
  },
  closeBtn: {
    padding: 4,
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 24,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  labelChips: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 16,
  },
  chip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  chipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  chipTextActive: {
    color: colors.textInverse,
  },
  errorBox: {
    backgroundColor: '#FDECEC',
    borderRadius: 8,
    padding: 10,
    marginBottom: 14,
  },
  errorText: {
    fontSize: 12,
    color: colors.danger,
    fontWeight: '600',
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
    marginBottom: 4,
    marginTop: 10,
  },
  input: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.text,
  },
  row: {
    flexDirection: 'row',
    gap: 12,
  },
  col: {
    flex: 1,
  },
  gpsSection: {
    marginTop: 16,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#F7FAF7',
  },
  gpsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  gpsTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  gpsTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  shareGpsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  },
  shareGpsBtnDisabled: {
    opacity: 0.6,
  },
  shareGpsBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  gpsHelperText: {
    fontSize: 11,
    color: colors.textSecondary,
    marginBottom: 8,
    lineHeight: 15,
  },
  inputLabelSub: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
    marginBottom: 4,
    marginTop: 4,
  },
  monoInput: {
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    fontSize: 12,
  },
  defaultSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 20,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  switchLabelContainer: {
    flex: 1,
  },
  switchLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  switchSublabel: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 2,
  },
  footer: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  saveBtn: {
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 12,
    gap: 8,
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

