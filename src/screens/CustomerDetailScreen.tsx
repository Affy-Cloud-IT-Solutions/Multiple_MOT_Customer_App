import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  Text,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  RefreshControl,
  Modal,
  TextInput,
  LayoutAnimation,
  Platform,
  UIManager,
  Linking,
} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../context/ThemeContext';
import { useAppValues, BASE_URL } from '../context/DataContext';
import { usePaginatedList } from '../hooks/usePaginatedList';
import LoadMoreFooter from '../components/LoadMoreFooter';
import { SafeAreaView } from 'react-native-safe-area-context';
import { validateMotExpiryDate } from '../utils/validationUtils';
import { fonts } from '../theme/theme';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

export default function CustomerDetailScreen({ route, navigation }: any) {
  const { theme } = useAppTheme();
  const { user, customers, vehicles, alerts, rescheduleBooking, refreshData, deleteVehicle, token, authFetch } = useAppValues();

  const customerId = route.params?.customerId || route.params?.customer?.id || route.params?.customer?._id;
  const passedCustomer = route.params?.customer || null;

  const [activeTab, setActiveTab] = useState<'vehicles' | 'bookings' | 'history'>('vehicles');
  const [refreshing, setRefreshing] = useState(false);
  const [fetchedCustomer, setFetchedCustomer] = useState<any>(null);
  const [loadingCustomer, setLoadingCustomer] = useState(false);

  const localCustomer = customers.find((c) => 
    String(c.id).toLowerCase() === String(customerId || '').toLowerCase() ||
    String(c._id || '').toLowerCase() === String(customerId || '').toLowerCase()
  );

  const customer = passedCustomer || localCustomer || fetchedCustomer;

  const customerVehicles = vehicles.filter((v) => 
    v.customerId && String(v.customerId).toLowerCase() === String(customerId || '').toLowerCase()
  );
  const customerBookings = alerts.filter((a) => 
    a.type === 'BOOKED' && a.customerId && String(a.customerId).toLowerCase() === String(customerId || '').toLowerCase()
  );

  const auditMatchTerms = useMemo(() => {
    if (!customer) return '';
    const terms: string[] = [];
    const fullName = `${customer.firstName || ''} ${customer.lastName || ''}`.trim();
    if (fullName.length >= 2) terms.push(fullName);
    if (customer.email && String(customer.email).trim().length >= 2) terms.push(String(customer.email).trim());
    customerVehicles.forEach((v) => {
      if (v.registrationNumber && String(v.registrationNumber).trim().length >= 2) {
        terms.push(String(v.registrationNumber).trim());
      }
    });
    return Array.from(new Set(terms)).join(',');
  }, [customer, customerVehicles]);

  const auditsPagination = usePaginatedList<any>({
    endpoint: '/audit',
    authFetch,
    dataKey: 'audits',
    limit: 20,
    params: {
      terms: auditMatchTerms || undefined,
    },
    enabled: activeTab === 'history' && Boolean(auditMatchTerms) && user?.role !== 'staff' && user?.role !== 'customer',
  });
  const customerAudits = auditsPagination.items;

  useEffect(() => {
    let isMounted = true;
    if (!passedCustomer && !localCustomer && customerId) {
      setLoadingCustomer(true);
      authFetch(`${BASE_URL}/customers/${customerId}`, {
        headers: {}
      })
        .then(res => res.json())
        .then(data => {
          if (isMounted && data && !data.error) {
            setFetchedCustomer(data);
          }
        })
        .catch(err => console.error('Error fetching customer details:', err))
        .finally(() => {
          if (isMounted) setLoadingCustomer(false);
        });
    }
    return () => { isMounted = false; };
  }, [customerId, passedCustomer, localCustomer, token]);

  if (loadingCustomer && !customer) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: theme.colors.background, justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
        <Text style={{ marginTop: 10, color: theme.colors.text, fontFamily: fonts.medium }}>Loading customer details...</Text>
      </SafeAreaView>
    );
  }

  if (!customer) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: theme.colors.background, justifyContent: 'center', alignItems: 'center' }]}>
        <Text style={{ color: theme.colors.text, fontFamily: fonts.medium }}>Customer not found.</Text>
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ marginTop: 12 }}>
          <Text style={{ color: theme.colors.primary, fontFamily: fonts.bold }}>Go Back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const getBookingSlot = (makeModel?: string) => {
    if (!makeModel) return 'Morning';
    const parts = makeModel.split(' - Slot: ');
    return parts.length > 1 ? parts[1] : 'Morning';
  };

  const getBookingVehicle = (makeModel?: string) => {
    if (!makeModel) return 'Vehicle';
    return makeModel.split(' - Slot: ')[0];
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        refreshData(),
        activeTab === 'history' && auditMatchTerms && user?.role !== 'staff' && user?.role !== 'customer'
          ? auditsPagination.refresh()
          : Promise.resolve(),
      ]);
    } catch (error) {
      console.error(error);
    } finally {
      setRefreshing(false);
    }
  };

  const handleDeleteVehicle = (vehicleId: string, reg: string, makeModel: string) => {
    // Check if vehicle has an active booking
    const activeBooking = alerts.find((a) => {
      const matchReg = (a.registrationNumber || '').toUpperCase().trim() === (reg || '').toUpperCase().trim();
      const isActiveStatus = a.status === 'Pending' || a.status === 'Approved' || a.status === 'Acknowledged' || a.status === 'In Progress' || a.status === 'InProgress';
      return a.type === 'BOOKED' && matchReg && isActiveStatus;
    });

    if (activeBooking) {
      const serviceName = activeBooking.serviceName || (Array.isArray(activeBooking.services) && activeBooking.services[0]?.name) || 'MOT / Service';
      Alert.alert(
        'Cannot Delete Vehicle',
        `Vehicle ${reg} currently has a booked service appointment (${serviceName}). Whose vehicle service is already booked cannot be deleted.\n\nPlease cancel or complete the service first.`
      );
      return;
    }

    Alert.alert(
      'Delete Vehicle',
      `Are you sure you want to permanently delete ${makeModel} (${reg})? This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteVehicle(vehicleId);
              Alert.alert('Vehicle Deleted', `${makeModel} (${reg}) has been removed successfully.`);
            } catch (err: any) {
              Alert.alert(
                'Cannot Delete Vehicle',
                err.message || 'Whose vehicle service is already booked cannot be deleted.'
              );
            }
          },
        },
      ]
    );
  };



  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.colors.background }]}>
      {/* Navigation Header */}
      <View style={[styles.navbar, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <MaterialCommunityIcons name="arrow-left" size={22} color={theme.colors.text} />
        </TouchableOpacity>
        <Text style={[styles.navTitle, { color: theme.colors.text }]} numberOfLines={1}>
          Customer Full Profile
        </Text>
      </View>

      {/* Profile Header Block */}
      <View style={[styles.profileBlock, { backgroundColor: theme.colors.card, borderBottomColor: theme.colors.border, paddingBottom: 16 }]}>
        <View style={styles.profileMetaRow}>
          <View style={[styles.avatar, { backgroundColor: theme.colors.secondary }]}>
            <Text style={styles.avatarText}>
              {(customer.firstName?.[0] || customer.name?.[0] || 'C').toUpperCase()}
              {(customer.lastName?.[0] || '').toUpperCase()}
            </Text>
          </View>
          <View style={styles.profileMetaInfo}>
            <Text style={[styles.profileName, { color: theme.colors.text }]}>
              {customer.firstName || customer.name ? `${customer.firstName || ''} ${customer.lastName || ''}`.trim() : 'Customer'}
            </Text>
            <View style={styles.contactCol}>
              <TouchableOpacity
                onPress={() => customer.email && Linking.openURL(`mailto:${customer.email}`)}
                style={styles.contactItem}
                disabled={!customer.email}
              >
                <MaterialCommunityIcons name="email" size={13} color={theme.colors.secondary} />
                <Text style={[styles.contactText, { color: customer.email ? theme.colors.secondary : theme.colors.placeholder }]}>
                  {customer.email || 'No email provided'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => (customer.mobile || customer.phone) && Linking.openURL(`tel:${customer.mobile || customer.phone}`)}
                style={styles.contactItem}
                disabled={!customer.mobile && !customer.phone}
              >
                <MaterialCommunityIcons name="phone" size={13} color={theme.colors.secondary} />
                <Text style={[styles.contactText, { color: (customer.mobile || customer.phone) ? theme.colors.secondary : theme.colors.placeholder }]}>
                  {customer.mobile || customer.phone || 'No phone provided'}
                </Text>
              </TouchableOpacity>
              <View style={styles.contactItem}>
                <MaterialCommunityIcons name="calendar-account" size={13} color={theme.colors.placeholder} />
                <Text style={[styles.contactText, { color: theme.colors.placeholder }]}>
                  Since: {customer.createdDate ? new Date(customer.createdDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'N/A'}
                </Text>
              </View>
              {customer.address && (
                <View style={styles.contactItem}>
                  <MaterialCommunityIcons name="map-marker" size={13} color={theme.colors.placeholder} />
                  <Text style={[styles.contactText, { color: theme.colors.placeholder }]} numberOfLines={1}>{customer.address}</Text>
                </View>
              )}
            </View>
          </View>
        </View>
      </View>

      {/* Tabs Row */}
      <View style={[styles.tabsRow, { backgroundColor: theme.colors.card, borderBottomColor: theme.colors.border }]}>
        {(['vehicles', 'bookings', 'history'] as const).map((tab) => {
          const isActive = activeTab === tab;
          let label = 'Vehicles';
          let icon = 'car-multiple';
          if (tab === 'bookings') {
            label = "Booked Services";
            icon = 'calendar-clock';
          } else if (tab === 'history') {
            label = 'History Log';
            icon = 'history';
          }

          return (
            <TouchableOpacity
              key={tab}
              onPress={() => {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                setActiveTab(tab);
              }}
              style={[
                styles.tabItem,
                isActive && { borderBottomColor: theme.colors.secondary, borderBottomWidth: 3 },
              ]}
            >
              <MaterialCommunityIcons
                name={icon}
                size={16}
                color={isActive ? theme.colors.secondary : theme.colors.placeholder}
              />
              <Text
                style={[
                  styles.tabLabel,
                  { color: isActive ? theme.colors.secondary : theme.colors.placeholder },
                ]}
              >
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Tab Contents */}
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        onScroll={activeTab === 'history' ? auditsPagination.handleScrollNearEnd : undefined}
        scrollEventThrottle={300}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[theme.colors.secondary]} />
        }
      >
        {activeTab === 'vehicles' && (
          <View>
            <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>Registered Vehicles ({customerVehicles.length})</Text>
            {customerVehicles.length === 0 ? (
              <View style={styles.emptyState}>
                <MaterialCommunityIcons name="car-off" size={48} color={theme.colors.placeholder} />
                <Text style={[styles.emptyText, { color: theme.colors.placeholder }]}>No vehicles registered.</Text>
              </View>
            ) : (
              customerVehicles.map((v) => {
                const isActive = v.status === 'Active';
                const isPending = v.status === 'Pending';
                const isRejected = v.status === 'Rejected';

                let statusColor = theme.colors.placeholder;
                let statusBg = theme.colors.border + '30';
                if (isActive) {
                  statusColor = theme.colors.success;
                  statusBg = theme.colors.success + '15';
                } else if (isPending) {
                  statusColor = theme.colors.warning;
                  statusBg = theme.colors.warning + '15';
                } else if (isRejected) {
                  statusColor = theme.colors.error;
                  statusBg = theme.colors.error + '15';
                }

                return (
                  <View
                    key={v.id}
                    style={[styles.card, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}
                  >
                    <View style={styles.cardHeader}>
                      <View style={styles.plate}>
                        <Text style={styles.plateText}>{v.registrationNumber}</Text>
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <View style={[styles.statusBadge, { backgroundColor: statusBg, borderColor: statusColor + '40', marginRight: 8 }]}>
                          <Text style={[styles.statusText, { color: statusColor }]}>{v.status}</Text>
                        </View>
                        <TouchableOpacity
                          onPress={() => handleDeleteVehicle(v.id || v._id || '', v.registrationNumber, `${v.make} ${v.model}`)}
                          style={{ padding: 4, borderRadius: 4, backgroundColor: theme.colors.error + '12' }}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          <MaterialCommunityIcons name="trash-can-outline" size={16} color={theme.colors.error} />
                        </TouchableOpacity>
                      </View>
                    </View>

                    <View style={styles.cardBody}>
                      <Text style={[styles.makeModelText, { color: theme.colors.text }]}>
                        {v.year} • {v.make} {v.model}
                      </Text>
                      <Text style={{ fontSize: 12, color: theme.colors.placeholder, marginTop: 4, fontFamily: fonts.regular }}>
                        MOT Expiry: {new Date(v.motExpiryDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} {v.motExpiryDate ? (() => {
                          const d = new Date(v.motExpiryDate);
                          const today = new Date();
                          today.setHours(0, 0, 0, 0);
                          const diff = Math.ceil((d.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
                          return `(${diff >= 0 ? `${diff} days left` : `${Math.abs(diff)} days ago`})`;
                        })() : ''}
                      </Text>
                      {v.lastServiceDate && (
                        <Text style={{ fontSize: 12, color: theme.colors.placeholder, marginTop: 2, fontFamily: fonts.regular }}>
                          Last Serviced: {new Date(v.lastServiceDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                        </Text>
                      )}
                      
                      {isRejected && v.rejectionReason && (
                        <View style={[styles.rejectionReasonBox, { backgroundColor: theme.colors.error + '10', borderColor: theme.colors.error }]}>
                          <Text style={{ fontSize: 11, color: theme.colors.error, fontFamily: fonts.bold }}>Rejection Reason:</Text>
                          <Text style={{ fontSize: 12, color: theme.colors.text, marginTop: 2, fontFamily: fonts.regular }}>{v.rejectionReason}</Text>
                        </View>
                      )}
                    </View>
                  </View>
                );
              })
            )}
          </View>
        )}

        {activeTab === 'bookings' && (
          <View>
            <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>Service Bookings List ({customerBookings.length})</Text>
            {customerBookings.length === 0 ? (
              <View style={styles.emptyState}>
                <MaterialCommunityIcons name="calendar-blank" size={48} color={theme.colors.placeholder} />
                <Text style={[styles.emptyText, { color: theme.colors.placeholder }]}>No bookings found.</Text>
              </View>
            ) : (
              customerBookings.map((b) => {
                const isPending = b.status === 'Pending';
                const isApproved = b.status === 'Approved';
                const isInProgress = b.status === 'In Progress' || b.status === 'InProgress';
                const isCompleted = b.status === 'Completed';
                const isRejected = b.status === 'Rejected';
                const isCancelled = b.status === 'Cancelled';

                let statusText = 'Acknowledged';
                let statusColor = theme.colors.placeholder;
                let statusBg = theme.colors.border + '30';

                if (isPending) {
                  statusText = 'Pending';
                  statusColor = theme.colors.warning;
                  statusBg = theme.colors.warning + '15';
                } else if (isInProgress) {
                  statusText = 'In Progress';
                  statusColor = '#8B5CF6';
                  statusBg = '#8B5CF618';
                } else if (isApproved) {
                  statusText = 'Confirmed';
                  statusColor = theme.colors.success;
                  statusBg = theme.colors.success + '15';
                } else if (isCompleted) {
                  statusText = 'Completed';
                  statusColor = '#3B82F6';
                  statusBg = '#3B82F615';
                } else if (isRejected) {
                  statusText = 'Rejected';
                  statusColor = theme.colors.error;
                  statusBg = theme.colors.error + '15';
                } else if (isCancelled) {
                  statusText = 'Cancelled';
                  statusColor = theme.colors.error;
                  statusBg = theme.colors.error + '15';
                }

                return (
                  <View
                    key={b.id}
                    style={[styles.card, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}
                  >
                    <View style={styles.cardHeader}>
                      <View style={styles.smallPlate}>
                        <Text style={styles.smallPlateText}>{b.registrationNumber}</Text>
                      </View>
                      <View style={[styles.statusBadge, { backgroundColor: statusBg, borderColor: statusColor + '40' }]}>
                        <Text style={[styles.statusText, { color: statusColor }]}>{statusText}</Text>
                      </View>
                    </View>

                    <View style={styles.cardBody}>
                      <Text style={[styles.bookingVehicleTitle, { color: theme.colors.text }]}>
                        {getBookingVehicle(b.makeModel)}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
                        <MaterialCommunityIcons name="calendar-clock" size={14} color={theme.colors.placeholder} style={{ marginRight: 4 }} />
                        <Text style={{ fontSize: 13, color: theme.colors.text, fontFamily: fonts.medium }}>
                          {new Date(b.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} • Slot: {getBookingSlot(b.makeModel)}
                        </Text>
                      </View>

                      {isRejected && b.rejectionReason && (
                        <View style={[styles.rejectionReasonBox, { backgroundColor: theme.colors.error + '10', borderColor: theme.colors.error }]}>
                          <Text style={{ fontSize: 11, color: theme.colors.error, fontFamily: fonts.bold }}>Rejection Reason:</Text>
                          <Text style={{ fontSize: 12, color: theme.colors.text, marginTop: 2, fontFamily: fonts.regular }}>{b.rejectionReason}</Text>
                        </View>
                      )}

                      {isCancelled && (
                        <View style={[styles.rejectionReasonBox, { backgroundColor: theme.colors.error + '10', borderColor: theme.colors.error }]}>
                          <Text style={{ fontSize: 11, color: theme.colors.error, fontFamily: fonts.bold }}>Booking Cancelled:</Text>
                          <Text style={{ fontSize: 12, color: theme.colors.text, marginTop: 2, fontFamily: fonts.regular }}>{b.cancellationReason || 'Cancelled by customer.'}</Text>
                        </View>
                      )}

                      {b.rescheduled && (
                        <View style={[styles.rescheduledBadge, { backgroundColor: theme.colors.primary + '15', borderColor: theme.colors.primary + '40' }]}>
                          <MaterialCommunityIcons name="clock-alert-outline" size={12} color={theme.colors.primary} style={{ marginRight: 4 }} />
                          <Text style={{ fontSize: 10, fontFamily: fonts.bold, color: theme.colors.primary }}>Rescheduled</Text>
                        </View>
                      )}
                    </View>
                  </View>
                );
              })
            )}
          </View>
        )}

        {activeTab === 'history' && (
          <View>
            <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>
              Activity Logs ({auditsPagination.totalCount || customerAudits.length})
            </Text>
            {auditsPagination.loading && customerAudits.length === 0 ? (
              <View style={styles.emptyState}>
                <ActivityIndicator size="large" color={theme.colors.secondary} />
                <Text style={[styles.emptyText, { color: theme.colors.placeholder, marginTop: 10 }]}>Loading activity logs...</Text>
              </View>
            ) : customerAudits.length === 0 ? (
              <View style={styles.emptyState}>
                <MaterialCommunityIcons name="clipboard-text-off-outline" size={48} color={theme.colors.placeholder} />
                <Text style={[styles.emptyText, { color: theme.colors.placeholder }]}>No activity logged.</Text>
              </View>
            ) : (
              <>
                {customerAudits.map((a) => (
                  <View
                    key={a.id}
                    style={[styles.auditCard, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}
                  >
                    <View style={styles.auditHeader}>
                      <Text style={[styles.auditActivity, { color: theme.colors.text }]}>{a.activity}</Text>
                      <Text style={{ fontSize: 10, color: theme.colors.placeholder, fontFamily: fonts.regular }}>
                        {new Date(a.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 12, color: theme.colors.placeholder, marginTop: 4, fontFamily: fonts.regular }}>
                      {a.details}
                    </Text>
                  </View>
                ))}
                <LoadMoreFooter
                  itemCount={customerAudits.length}
                  totalCount={auditsPagination.totalCount}
                  hasMore={auditsPagination.hasMore}
                  loadingMore={auditsPagination.loadingMore}
                  onLoadMore={auditsPagination.loadMore}
                  label="Load More Logs"
                />
              </>
            )}
          </View>
        )}
      </ScrollView>


    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  navbar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 56,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
  },
  backBtn: {
    padding: 4,
    marginRight: 12,
  },
  navTitle: {
    fontFamily: fonts.bold,
    fontSize: 18,
    flex: 1,
  },
  profileBlock: {
    padding: 16,
    borderBottomWidth: 1,
  },
  profileMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatar: {
    width: 60,
    height: 60,
    borderRadius: 30,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
    elevation: 2,
  },
  avatarText: {
    fontFamily: fonts.bold,
    fontSize: 22,
    color: '#FFFFFF',
  },
  profileMetaInfo: {
    flex: 1,
  },
  profileName: {
    fontFamily: fonts.bold,
    fontSize: 18,
    marginBottom: 4,
  },
  contactCol: {
    gap: 3,
  },
  contactItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  contactText: {
    fontFamily: fonts.medium,
    fontSize: 12.5,
  },
  badgeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 14,
    paddingTop: 10,
    borderTopWidth: 0.5,
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 12,
  },
  tabsRow: {
    flexDirection: 'row',
    height: 44,
    borderBottomWidth: 1,
  },
  tabItem: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  tabLabel: {
    fontFamily: fonts.semiBold,
    fontSize: 12,
  },
  scrollContent: {
    padding: 16,
  },
  sectionTitle: {
    fontFamily: fonts.bold,
    fontSize: 15,
    marginBottom: 12,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    gap: 8,
  },
  emptyText: {
    fontFamily: fonts.medium,
    fontSize: 13.5,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    elevation: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.02,
    shadowRadius: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  plate: {
    backgroundColor: '#FFD300',
    borderWidth: 1,
    borderColor: '#000',
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  plateText: {
    fontFamily: fonts.bold,
    color: '#000',
    fontSize: 11,
    letterSpacing: 0.5,
  },
  smallPlate: {
    backgroundColor: '#FFD300',
    borderWidth: 0.7,
    borderColor: '#000',
    borderRadius: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  smallPlateText: {
    fontFamily: fonts.bold,
    color: '#000',
    fontSize: 9.5,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 0.5,
  },
  statusText: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
  },
  cardBody: {
    gap: 2,
  },
  makeModelText: {
    fontFamily: fonts.bold,
    fontSize: 14,
  },
  rejectionReasonBox: {
    marginTop: 8,
    padding: 8,
    borderRadius: 6,
    borderWidth: 0.5,
  },
  bookingVehicleTitle: {
    fontFamily: fonts.bold,
    fontSize: 14,
  },
  rescheduleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 32,
    borderWidth: 1,
    borderRadius: 6,
    marginTop: 12,
  },
  auditCard: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
  },
  auditHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  auditActivity: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContent: {
    width: '100%',
    maxWidth: 340,
    borderWidth: 1,
    borderRadius: 14,
    padding: 20,
    elevation: 5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.15,
    shadowRadius: 5,
  },
  modalTitle: {
    fontFamily: fonts.bold,
    fontSize: 16,
    marginBottom: 8,
  },
  modalSubtitle: {
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 14,
  },
  modalInput: {
    fontFamily: fonts.medium,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
    height: 40,
    marginBottom: 14,
  },
  slotGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 18,
  },
  slotOptionBtn: {
    width: '47%',
    height: 36,
    borderRadius: 6,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  modalBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 6,
    minWidth: 80,
    alignItems: 'center',
  },
  modalCancelBtn: {
    borderWidth: 1,
  },
  modalConfirmBtn: {
    elevation: 1,
  },
  modalBtnText: {
    fontFamily: fonts.bold,
    fontSize: 12,
  },
  rescheduledBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 0.5,
    marginTop: 10,
  },
});
