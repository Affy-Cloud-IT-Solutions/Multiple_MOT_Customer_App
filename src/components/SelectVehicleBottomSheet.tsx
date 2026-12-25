import React, { useMemo, useState, useEffect } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../context/ThemeContext';
import { CC_BRACKET_NAMES, resolveEngineBracket } from '../context/DataContext';
import { fonts } from '../theme/theme';

export interface SelectVehicleBottomSheetProps {
  visible: boolean;
  onClose: () => void;
  vehicles: any[];
  selectedVehicle: any | null;
  onSelectVehicle: (vehicle: any | null) => void;
  onAddVehiclePress?: () => void;
  allowClear?: boolean;
}

export default function SelectVehicleBottomSheet({
  visible,
  onClose,
  vehicles,
  selectedVehicle,
  onSelectVehicle,
  onAddVehiclePress,
  allowClear = false,
}: SelectVehicleBottomSheetProps) {
  const { theme } = useAppTheme();
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (!visible) {
      setSearchQuery('');
    }
  }, [visible]);

  const filteredVehicles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return vehicles || [];
    return (vehicles || []).filter((v) => {
      const reg = String(v?.registrationNumber || v?.registration || '').toLowerCase();
      const make = String(v?.make || '').toLowerCase();
      const model = String(v?.model || '').toLowerCase();
      return reg.includes(q) || make.includes(q) || model.includes(q);
    });
  }, [vehicles, searchQuery]);

  const selectedKey = selectedVehicle
    ? String(selectedVehicle.id || selectedVehicle._id || selectedVehicle.registrationNumber || '').toLowerCase()
    : '';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <TouchableWithoutFeedback onPress={onClose}>
          <View style={StyleSheet.absoluteFill} />
        </TouchableWithoutFeedback>

        <View
          style={[
            styles.sheetContainer,
            {
              backgroundColor: theme.colors.card,
              borderColor: theme.colors.border,
            },
          ]}
        >
          {/* Handle Bar */}
          <View style={styles.handleRow}>
            <View style={[styles.handleBar, { backgroundColor: theme.colors.border }]} />
          </View>

          {/* Header */}
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: theme.colors.text }]}>
                Select Vehicle
              </Text>
              <Text style={[styles.subtitle, { color: theme.colors.placeholder }]}>
                Pick your vehicle to calculate exact engine CC pricing
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={[styles.closeBtn, { backgroundColor: theme.colors.border + '60' }]}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <MaterialCommunityIcons name="close" size={18} color={theme.colors.text} />
            </TouchableOpacity>
          </View>

          {/* Search box if customer has more than 4 vehicles */}
          {(vehicles?.length || 0) > 4 && (
            <View
              style={[
                styles.searchBox,
                {
                  backgroundColor: theme.colors.background,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <MaterialCommunityIcons
                name="magnify"
                size={18}
                color={theme.colors.placeholder}
                style={{ marginRight: 8 }}
              />
              <TextInput
                style={[styles.searchInput, { color: theme.colors.text }]}
                placeholder="Search plate, make or model..."
                placeholderTextColor={theme.colors.placeholder}
                value={searchQuery}
                onChangeText={setSearchQuery}
                autoCapitalize="characters"
                autoCorrect={false}
              />
              {searchQuery.length > 0 && (
                <TouchableOpacity onPress={() => setSearchQuery('')}>
                  <MaterialCommunityIcons name="close-circle" size={16} color={theme.colors.placeholder} />
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* Vehicle List */}
          <ScrollView
            style={styles.listScroll}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {filteredVehicles.length === 0 ? (
              <View style={[styles.emptyBox, { backgroundColor: theme.colors.background, borderColor: theme.colors.border }]}>
                <MaterialCommunityIcons name="car-off" size={32} color={theme.colors.placeholder} />
                <Text style={[styles.emptyTitle, { color: theme.colors.text }]}>
                  {searchQuery.trim() ? 'No matching vehicles' : 'No vehicles found'}
                </Text>
                <Text style={[styles.emptyDesc, { color: theme.colors.placeholder }]}>
                  {searchQuery.trim()
                    ? 'Try a different registration number, make, or model.'
                    : 'Add your vehicle in My Portal to unlock exact CC pricing and MOT status.'}
                </Text>
                {onAddVehiclePress && !searchQuery.trim() ? (
                  <TouchableOpacity
                    style={[styles.addVehicleBtn, { backgroundColor: theme.colors.primary }]}
                    onPress={() => {
                      onClose();
                      onAddVehiclePress();
                    }}
                    activeOpacity={0.85}
                  >
                    <MaterialCommunityIcons name="plus-circle-outline" size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                    <Text style={styles.addVehicleBtnText}>Add Vehicle</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : (
              filteredVehicles.map((veh, idx) => {
                const vKey = String(veh?.id || veh?._id || veh?.registrationNumber || idx).toLowerCase();
                const isSelected = Boolean(selectedKey && vKey === selectedKey);
                const reg = (veh?.registrationNumber || veh?.registration || 'UNKNOWN').toUpperCase();
                const makeModel = [veh?.make, veh?.model].filter(Boolean).join(' ') || 'Vehicle';
                const rawCc = veh?.engineCapacity || veh?.engineSize;
                const bracket = resolveEngineBracket(rawCc);
                const bracketLabel = CC_BRACKET_NAMES[bracket] || '1501 - 2000cc';
                const isPending = veh?.status === 'Pending';
                const isRejected = veh?.status === 'Rejected';

                return (
                  <TouchableOpacity
                    key={vKey || idx}
                    activeOpacity={0.8}
                    onPress={() => {
                      onSelectVehicle(veh);
                      onClose();
                    }}
                    style={[
                      styles.vehicleRow,
                      {
                        backgroundColor: isSelected
                          ? (theme.dark ? theme.colors.primary + '18' : theme.colors.primary + '0C')
                          : theme.colors.background,
                        borderColor: isSelected ? theme.colors.primary : theme.colors.border,
                        borderWidth: isSelected ? 1.8 : 1,
                      },
                    ]}
                  >
                    {/* UK Plate Strip */}
                    <View style={styles.plateWrap}>
                      <View style={styles.plateUkBadge}>
                        <Text style={styles.plateUkText}>UK</Text>
                      </View>
                      <Text style={styles.plateRegText} numberOfLines={1}>
                        {reg}
                      </Text>
                    </View>

                    {/* Vehicle Details */}
                    <View style={styles.vehicleInfo}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={[styles.vehicleName, { color: theme.colors.text }]} numberOfLines={1}>
                          {makeModel}
                        </Text>
                        {veh?.year ? (
                          <Text style={[styles.vehicleYear, { color: theme.colors.placeholder }]}>
                            ({veh.year})
                          </Text>
                        ) : null}
                      </View>

                      <View style={styles.metaRow}>
                        <View style={[styles.ccPill, { backgroundColor: theme.colors.secondary + '15' }]}>
                          <MaterialCommunityIcons name="engine-outline" size={11} color={theme.colors.secondary} style={{ marginRight: 3 }} />
                          <Text style={[styles.ccPillText, { color: theme.colors.secondary }]}>
                            {veh?.engineCapacity ? `${veh.engineCapacity}cc • ` : ''}{bracketLabel}
                          </Text>
                        </View>

                        {(isPending || isRejected) && (
                          <View
                            style={[
                              styles.statusPill,
                              { backgroundColor: isRejected ? '#EF444418' : '#F59E0B18' },
                            ]}
                          >
                            <Text
                              style={[
                                styles.statusPillText,
                                { color: isRejected ? '#DC2626' : '#D97706' },
                              ]}
                            >
                              {veh.status}
                            </Text>
                          </View>
                        )}
                      </View>
                    </View>

                    {/* Radio Check */}
                    <MaterialCommunityIcons
                      name={isSelected ? 'radiobox-marked' : 'radiobox-blank'}
                      size={22}
                      color={isSelected ? theme.colors.primary : theme.colors.placeholder}
                      style={{ marginLeft: 8 }}
                    />
                  </TouchableOpacity>
                );
              })
            )}

            {allowClear && selectedVehicle ? (
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => {
                  onSelectVehicle(null);
                  onClose();
                }}
                style={[styles.clearSelectionRow, { borderColor: theme.colors.border }]}
              >
                <MaterialCommunityIcons name="car-cog" size={16} color={theme.colors.placeholder} style={{ marginRight: 8 }} />
                <Text style={[styles.clearSelectionText, { color: theme.colors.placeholder }]}>
                  Use Standard 1.6L Estimate (No specific vehicle)
                </Text>
              </TouchableOpacity>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    maxHeight: '78%',
    paddingBottom: Platform.OS === 'ios' ? 28 : 18,
  },
  handleRow: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 4,
  },
  handleBar: {
    width: 40,
    height: 4,
    borderRadius: 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 12,
  },
  title: {
    fontFamily: fonts.bold,
    fontSize: 17,
  },
  subtitle: {
    fontFamily: fonts.regular,
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 10,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 18,
    marginBottom: 10,
    paddingHorizontal: 12,
    paddingVertical: Platform.OS === 'ios' ? 10 : 6,
    borderRadius: 12,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 13.5,
    paddingVertical: 2,
  },
  listScroll: {
    flexGrow: 0,
  },
  listContent: {
    paddingHorizontal: 18,
    paddingBottom: 8,
    gap: 10,
  },
  vehicleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 14,
  },
  plateWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FACC15',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#0F172A',
    overflow: 'hidden',
    marginRight: 10,
  },
  plateUkBadge: {
    backgroundColor: '#1D4ED8',
    paddingHorizontal: 4,
    paddingVertical: 5,
    justifyContent: 'center',
    alignItems: 'center',
  },
  plateUkText: {
    fontFamily: fonts.extraBold,
    fontSize: 8.5,
    color: '#FFFFFF',
  },
  plateRegText: {
    fontFamily: fonts.extraBold,
    fontSize: 12,
    color: '#0F172A',
    paddingHorizontal: 7,
    letterSpacing: 0.5,
  },
  vehicleInfo: {
    flex: 1,
  },
  vehicleName: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    flexShrink: 1,
  },
  vehicleYear: {
    fontFamily: fonts.medium,
    fontSize: 11.5,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  ccPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
  },
  ccPillText: {
    fontFamily: fonts.semiBold,
    fontSize: 10.5,
  },
  statusPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  statusPillText: {
    fontFamily: fonts.bold,
    fontSize: 10,
  },
  emptyBox: {
    alignItems: 'center',
    padding: 24,
    borderRadius: 14,
    borderWidth: 1,
  },
  emptyTitle: {
    fontFamily: fonts.bold,
    fontSize: 14.5,
    marginTop: 8,
  },
  emptyDesc: {
    fontFamily: fonts.regular,
    fontSize: 12,
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 17,
  },
  addVehicleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 9,
    marginTop: 14,
  },
  addVehicleBtnText: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: '#FFFFFF',
  },
  clearSelectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: 'dashed',
    marginTop: 2,
  },
  clearSelectionText: {
    fontFamily: fonts.semiBold,
    fontSize: 12,
  },
});
