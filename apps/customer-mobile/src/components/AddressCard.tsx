import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { MapPin, Home, Briefcase, Tag, Check, Trash2, Edit3, ShieldCheck, AlertCircle, Clock, XCircle } from 'lucide-react-native';
import { colors } from '../theme/colors';
import type { Address } from '../hooks/useAddresses';

interface AddressCardProps {
  address: Address;
  isSelected?: boolean;
  onSelect?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onSetDefault?: () => void;
  onVerify?: () => void;
  isVerifying?: boolean;
  selectable?: boolean;
}

export function AddressCard({
  address,
  isSelected,
  onSelect,
  onEdit,
  onDelete,
  onSetDefault,
  onVerify,
  isVerifying = false,
  selectable = false,
}: AddressCardProps) {
  const getIcon = () => {
    switch (address.label.toLowerCase()) {
      case 'work':
        return <Briefcase color={colors.primary} size={16} />;
      case 'home':
        return <Home color={colors.primary} size={16} />;
      default:
        return <Tag color={colors.primary} size={16} />;
    }
  };

  const isInteractive = selectable || Boolean(onSelect);

  return (
    <TouchableOpacity
      style={[
        styles.card,
        isSelected && styles.cardSelected,
      ]}
      onPress={isInteractive ? onSelect : undefined}
      activeOpacity={isInteractive ? 0.75 : 1}
      accessibilityRole={isInteractive ? 'radio' : undefined}
      accessibilityState={isInteractive ? { selected: Boolean(isSelected) } : undefined}
    >
      {/* Top Header Row */}
      <View style={styles.topRow}>
        <View style={styles.labelGroup}>
          <View style={styles.iconCircle}>{getIcon()}</View>
          <Text style={styles.labelText}>{address.label}</Text>
          {address.is_default && (
            <View style={styles.defaultBadge}>
              <Text style={styles.defaultBadgeText}>DEFAULT</Text>
            </View>
          )}
        </View>

        {isInteractive && (
          <View style={[styles.radioOuter, isSelected && styles.radioOuterSelected]}>
            {isSelected && <View style={styles.radioInner} />}
          </View>
        )}
      </View>

      {/* Recipient Details */}
      <View style={styles.recipientRow}>
        <Text style={styles.recipientName}>{address.recipient_name}</Text>
        <Text style={styles.recipientPhone}>• {address.phone}</Text>
      </View>

      {/* Address Details */}
      <View style={styles.addressBlock}>
        <Text style={styles.addressLine}>
          {address.address_line1}
          {address.address_line2 ? `, ${address.address_line2}` : ''}
        </Text>
        {address.landmark && (
          <Text style={styles.landmarkText}>Landmark: {address.landmark}</Text>
        )}
        <Text style={styles.cityText}>
          {address.city}, {address.state} - {address.pincode}
        </Text>
      </View>

      {/* GPS Location Status Pill */}
      <View style={styles.verificationRow}>
        {address.latitude !== null && address.longitude !== null ? (
          <View style={styles.verifiedBadge}>
            <ShieldCheck color={colors.primary} size={13} />
            <Text style={styles.verifiedText}>
              GPS Captured ({Number(address.latitude).toFixed(4)}, {Number(address.longitude).toFixed(4)})
              {address.gps_accuracy ? ` • ±${Math.round(Number(address.gps_accuracy))}m` : ''}
            </Text>
          </View>
        ) : (
          <View style={styles.unverifiedBadge}>
            <Clock color="#92400E" size={13} />
            <Text style={styles.unverifiedText}>GPS Required — Tap Edit to capture location</Text>
          </View>
        )}
      </View>

      {/* Action Footer */}
      {(onEdit || onDelete || onSetDefault) && (
        <View style={styles.actionFooter}>
          {!address.is_default && onSetDefault && (
            <TouchableOpacity onPress={onSetDefault} style={styles.actionBtn}>
              <Text style={styles.actionBtnText}>Set as Default</Text>
            </TouchableOpacity>
          )}

          <View style={styles.rightActions}>
            {onEdit && (
              <TouchableOpacity onPress={onEdit} style={styles.iconAction} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Edit3 color={colors.primaryDark} size={16} />
              </TouchableOpacity>
            )}
            {onDelete && (
              <TouchableOpacity onPress={onDelete} style={styles.iconAction} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Trash2 color={colors.danger} size={16} />
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    marginVertical: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  cardSelected: {
    borderColor: colors.primary,
    borderWidth: 2,
    backgroundColor: colors.primaryLight,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  labelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  labelText: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  defaultBadge: {
    backgroundColor: colors.primaryLight,
    borderWidth: 1,
    borderColor: colors.primary,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  defaultBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: colors.primary,
    letterSpacing: 0.5,
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#CBD5E1',
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterSelected: {
    borderColor: colors.primary,
  },
  radioInner: {
    width: 11,
    height: 11,
    borderRadius: 5.5,
    backgroundColor: colors.primary,
  },
  recipientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  recipientName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  recipientPhone: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  addressBlock: {
    marginTop: 6,
    gap: 2,
  },
  addressLine: {
    fontSize: 13,
    color: colors.text,
    lineHeight: 18,
  },
  landmarkText: {
    fontSize: 12,
    color: colors.textSecondary,
    fontStyle: 'italic',
  },
  cityText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
    marginTop: 2,
  },
  verificationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  verifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  verifiedText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  unverifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  unverifiedText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#92400E',
  },
  rejectedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FDECEC',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  rejectedText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.danger,
  },
  verifyBtn: {
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 6,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  verifyBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  actionFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  actionBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: colors.background,
  },
  actionBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  rightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginLeft: 'auto',
  },
  iconAction: {
    padding: 4,
  },
});

