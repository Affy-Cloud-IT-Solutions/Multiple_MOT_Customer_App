import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  StyleSheet,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Text,
  ActivityIndicator,
  RefreshControl,
  Image,
  FlatList,
  Animated,
} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../context/ThemeContext';
import { useAppValues, BASE_URL, resolveGarageServicePrice, buildGarageServicesFromApi } from '../context/DataContext';
import { fonts } from '../theme/theme';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  requestUserLiveLocation,
  isWithinUKBoundary,
  Coordinates,
  calculateDistanceInMiles,
  UK_PRESET_LOCATIONS,
  formatPreciseLocation,
} from '../utils/mapUtils';
import CustomerHeader from '../components/CustomerHeader';
import SelectAreaBottomSheet from '../components/SelectAreaBottomSheet';

const getUserInitials = (name?: string, email?: string) => {
  if (name && name.trim()) {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return parts[0].slice(0, 2).toUpperCase();
  }
  if (email && email.trim()) {
    return email.trim().slice(0, 2).toUpperCase();
  }
  return 'G';
};

const mapBackendVehicleToFrontend = (v: any) => {
  const isPass = v.motStatus === 'Valid' || v.status === 'PASS' || v.status === 'Active';
  
  const formatDate = (dateStr?: string) => {
    if (!dateStr) return 'N/A';
    const clean = String(dateStr).trim();
    if (!clean || clean === 'N/A') return 'N/A';

    let normalized = clean.replace(/\./g, '-');
    if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(normalized)) {
      normalized = normalized.replace(/\s+/, 'T');
    }

    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const date = new Date(normalized);
    if (!isNaN(date.getTime())) {
      return `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()}`;
    }

    const isoMatch = clean.match(/^(\d{4})[.-](\d{1,2})[.-](\d{1,2})/);
    if (isoMatch) {
      const yr = isoMatch[1];
      const mIdx = parseInt(isoMatch[2], 10) - 1;
      const day = parseInt(isoMatch[3], 10);
      if (mIdx >= 0 && mIdx < 12) {
        return `${day} ${months[mIdx]} ${yr}`;
      }
    }
    return clean;
  };

  const formatMileage = (val: any) => {
    if (!val || val === 'N/A' || val === '0') return 'Unrecorded';
    const str = String(val).trim();
    const num = parseInt(str.replace(/[^0-9]/g, ''), 10);
    if (isNaN(num)) return str;
    const isKm = str.toLowerCase().includes('km');
    return `${num.toLocaleString()} ${isKm ? 'km' : 'miles'}`;
  };

  const regUpper = (v.registrationNumber || v.registration || '').toUpperCase().trim();
  // Under-3-year-old vehicles: no tests yet, DVSA gives the first MOT due date instead
  const isNotYetDue = v.motStatus === 'Not Yet Due' || v.status === 'NOT DUE';
  const latestTest = Array.isArray(v.motTests) ? v.motTests[0] : null;

  // Only real DVSA values - unknown fields stay empty rather than being guessed
  return {
    registration: regUpper,
    registrationNumber: regUpper,
    make: v.make || '',
    model: v.model || '',
    year: v.year ? String(v.year) : '',
    color: v.color || '',
    fuelType: v.fuelType || '',
    engineSize: v.engineSize || '',
    engineCapacity: v.engineCapacity ? Number(v.engineCapacity) : (v.engineSize ? (parseInt(String(v.engineSize).replace(/\D/g, ''), 10) || undefined) : undefined),
    registrationDate: v.registrationDate || '',
    motTestDueDate: v.motTestDueDate || '',
    status: isNotYetDue ? 'NOT DUE' : (isPass ? 'PASS' : 'FAIL'),
    motStatus: v.motStatus || (isNotYetDue ? 'Not Yet Due' : (isPass ? 'Valid' : 'Expired')),
    motExpiryDate: v.motExpiryDate || v.expiryDate || '',
    expiryDate: formatDate(v.motExpiryDate || v.expiryDate),
    lastServiceDate: v.lastServiceDate || v.testDate || '',
    testDate: formatDate(v.lastServiceDate || v.testDate),
    testNumber: v.testNumber || '',
    mileage: formatMileage(v.mileage || (latestTest?.odometerValue ? `${latestTest.odometerValue} ${latestTest.odometerUnit || 'mi'}` : '')),
    advisories: v.advisories || [],
    failures: v.failures || [],
    motTests: v.motTests || null
  };
};

interface BookableServiceItem {
  id: string;
  title: string;
  name: string;
  category: string;
  icon: string;
  iconBg: string;
  iconColor: string;
  searchQuery: string;
  price: number;
  duration: number;
  description?: string;
  garageCount?: number;
}

const resolveServiceIcon = (name: string = '', category: string = '') => {
  const s = `${name} ${category}`.toLowerCase();
  if (/\bmot\b/i.test(s)) return { icon: 'shield-check', iconColor: '#10B981', iconBg: '#10B98115' };
  if (s.includes('full')) return { icon: 'car-cog', iconColor: '#1677FF', iconBg: '#1677FF15' };
  if (s.includes('interim') || /\boil\b/i.test(s)) return { icon: 'oil', iconColor: '#8B5CF6', iconBg: '#8B5CF615' };
  if (s.includes('major')) return { icon: 'car-wrench', iconColor: '#D97706', iconBg: '#F59E0B15' };
  if (s.includes('clutch') || s.includes('gear') || s.includes('flywheel') || s.includes('transmiss')) return { icon: 'cog-sync', iconColor: '#9333EA', iconBg: '#9333EA15' };
  if (s.includes('brake') || s.includes('pad') || s.includes('disc')) return { icon: 'car-brake-alert', iconColor: '#EF4444', iconBg: '#EF444415' };
  if (s.includes('battery') || s.includes('electric') || s.includes('alternator')) return { icon: 'car-battery', iconColor: '#EAB308', iconBg: '#EAB30815' };
  if (s.includes('suspension') || s.includes('spring') || s.includes('shock') || s.includes('strut')) return { icon: 'car-traction-control', iconColor: '#4F46E5', iconBg: '#4F46E515' };
  if (s.includes('tyre') || s.includes('tire') || s.includes('track') || (s.includes('wheel') && !s.includes('flywheel')) || s.includes('align')) return { icon: 'tire', iconColor: '#F59E0B', iconBg: '#F59E0B15' };
  if (s.includes('diag') || s.includes('scan') || s.includes('fault') || s.includes('ecu')) return { icon: 'engine', iconColor: '#06B6D4', iconBg: '#06B6D415' };
  if (/\b(air\s*con|aircon|air\s*conditioning|regas|ac)\b/i.test(s) || s.includes('condit')) return { icon: 'snowflake', iconColor: '#3B82F6', iconBg: '#3B82F615' };
  if (s.includes('exhaust') || s.includes('dpf') || s.includes('emission') || s.includes('pipe') || s.includes('silencer') || s.includes('muffler')) return { icon: 'pipe', iconColor: '#6366F1', iconBg: '#6366F115' };
  return { icon: 'wrench', iconColor: '#EC4899', iconBg: '#EC489915' };
};

const resolveCategoryDetails = (category: string = '', name: string = '') => {
  const c = (category || '').toLowerCase().trim();
  const n = (name || '').toLowerCase().trim();
  const combined = `${c} ${n}`;

  if (/\bmot\b/i.test(combined)) {
    return { category: category || 'MOT', icon: 'shield-check', iconColor: '#10B981', iconBg: '#10B98118' };
  }
  if (combined.includes('service') || combined.includes('oil') || combined.includes('interim') || combined.includes('major')) {
    return { category: category || 'Servicing', icon: 'car-cog', iconColor: '#1677FF', iconBg: '#1677FF18' };
  }
  if (combined.includes('brake') || combined.includes('pad') || combined.includes('disc')) {
    return { category: category || 'Brakes', icon: 'car-brake-alert', iconColor: '#EF4444', iconBg: '#EF444418' };
  }
  if (combined.includes('tyre') || combined.includes('tire') || combined.includes('wheel') || combined.includes('track') || combined.includes('align')) {
    return { category: category || 'Tyres', icon: 'tire', iconColor: '#F59E0B', iconBg: '#F59E0B18' };
  }
  if (combined.includes('diag') || combined.includes('scan') || combined.includes('ecu') || combined.includes('fault')) {
    return { category: category || 'Diagnostics', icon: 'engine', iconColor: '#06B6D4', iconBg: '#06B6D418' };
  }
  if (/\b(air\s*con|aircon|air\s*conditioning|regas|ac)\b/i.test(combined) || combined.includes('condit')) {
    return { category: category || 'Air Conditioning', icon: 'snowflake', iconColor: '#3B82F6', iconBg: '#3B82F618' };
  }
  if (combined.includes('battery') || combined.includes('electric') || combined.includes('alternator')) {
    return { category: category || 'Battery & Electrical', icon: 'car-battery', iconColor: '#EAB308', iconBg: '#EAB30818' };
  }
  if (combined.includes('exhaust') || combined.includes('dpf') || combined.includes('emission')) {
    return { category: category || 'Exhaust', icon: 'pipe', iconColor: '#6366F1', iconBg: '#6366F118' };
  }
  if (combined.includes('clutch') || combined.includes('gear') || combined.includes('flywheel')) {
    return { category: category || 'Clutch & Transmission', icon: 'cog-sync', iconColor: '#9333EA', iconBg: '#9333EA18' };
  }
  if (combined.includes('suspension') || combined.includes('spring') || combined.includes('shock') || combined.includes('strut')) {
    return { category: category || 'Suspension', icon: 'car-traction-control', iconColor: '#4F46E5', iconBg: '#4F46E518' };
  }
  return { category: category || 'Others', icon: 'dots-horizontal-circle-outline', iconColor: '#8B5CF6', iconBg: '#8B5CF618' };
};

const ServicesSkeletonCarousel = ({ isDarkMode }: { isDarkMode: boolean }) => {
  const pulseAnim = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 0.85,
          duration: 750,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0.35,
          duration: 750,
          useNativeDriver: true,
        }),
      ])
    );
    pulse.start();
    return () => pulse.stop();
  }, [pulseAnim]);

  const skeletonBg = isDarkMode ? '#1E354A' : '#E2E8F0';
  const skeletonSubBg = isDarkMode ? '#284666' : '#CBD5E1';
  const titleWidths = [66, 76, 56, 72, 62, 68];

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.servicesHorizontalScroll}
    >
      {[0, 1, 2, 3, 4, 5].map((idx) => (
        <Animated.View key={idx} style={[styles.horizontalServiceItem, { opacity: pulseAnim }]}>
          <View style={[styles.enlargedIconCircle, { backgroundColor: skeletonBg, borderColor: skeletonSubBg }]}>
            <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: skeletonSubBg }} />
            <View
              style={[
                styles.iconActionBadge,
                { backgroundColor: skeletonSubBg, borderColor: isDarkMode ? '#0B1F33' : '#F7F9FC' },
              ]}
            />
          </View>

          <View
            style={[
              styles.skeletonTextBar,
              { width: titleWidths[idx % titleWidths.length], backgroundColor: skeletonBg },
            ]}
          />

          <View style={[styles.skeletonSelectPill, { backgroundColor: skeletonBg, borderColor: skeletonSubBg }]}>
            <View style={{ width: 24, height: 8, borderRadius: 4, backgroundColor: skeletonSubBg }} />
          </View>
        </Animated.View>
      ))}
    </ScrollView>
  );
};

export default function HomeScreen({ navigation }: any) {
  const { theme, isDarkMode } = useAppTheme();
  const {
    token,
    vehicles,
    refreshData,
    lookupVehicle,
    user,
    userLocation,
    setUserLocation,
    isOutsideUK,
    refreshLocation,
    services,
    fetchServices,
    serviceCategories,
    fetchServiceCategories, authFetch } = useAppValues();
  const [regNumber, setRegNumber] = useState('');
  const [garageSearchText, setGarageSearchText] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [searchHistory, setSearchHistory] = useState<any[]>([]);
  const [nearbyGarages, setNearbyGarages] = useState<any[]>([]);
  const [loadingGarages, setLoadingGarages] = useState(false);
  const [loadingServices, setLoadingServices] = useState(services.length === 0 && serviceCategories.length === 0);
  const [areaModalVisible, setAreaModalVisible] = useState(false);
  const [selectedHomeCategory, setSelectedHomeCategory] = useState<string>('All');

  const fetchDynamicServices = async (showMinLoader = false) => {
    const startTime = Date.now();
    try {
      if ((services.length === 0 && serviceCategories.length === 0) || showMinLoader) {
        setLoadingServices(true);
      }
      await Promise.all([
        fetchServices(),
        fetchServiceCategories(),
      ]);
      if (showMinLoader) {
        const elapsed = Date.now() - startTime;
        if (elapsed < 400) {
          await new Promise((resolve) => setTimeout(() => resolve(true), 400 - elapsed));
        }
      }
    } catch (e) {
      console.error('Failed to fetch services in Home:', e);
    } finally {
      setLoadingServices(false);
    }
  };

  const fetchNearbyGarages = async () => {
    try {
      setLoadingGarages(true);
      const response = await authFetch(`${BASE_URL}/garages`, {
        headers: {},
      });
      if (response.ok) {
        const data = await response.json();
        const approvedOnly = Array.isArray(data) ? data.filter((g: any) => g.status !== 'Rejected' && g.status !== 'Blacklisted') : [];
        setNearbyGarages(approvedOnly);
      }
    } catch (e) {
      console.error('Failed to fetch nearby garages:', e);
    } finally {
      setLoadingGarages(false);
    }
  };

  // Active customer vehicle CC (first saved vehicle if available; falls back to standard 1501-2000cc bracket)
  const primaryVehicleCc = useMemo(() => {
    const rawCc = vehicles?.[0]?.engineCapacity;
    const parsed = Number(rawCc);
    return !isNaN(parsed) && parsed > 0 ? parsed : null;
  }, [vehicles]);

  // API-driven catalog services (Super Admin catalog + Approved Custom services under 'Custom')
  const allCurrentFlowServices = useMemo<BookableServiceItem[]>(() => {
    const active = Array.isArray(services)
      ? services.filter((s: any) => s && s.isActive !== false && s.status !== 'Pending' && s.status !== 'Rejected')
      : [];

    return active.map((s: any) => {
      const cat = s.isCustom && (!s.category || s.category === 'Other' || s.category === 'Others') ? 'Custom' : (s.category || 'Servicing');
      const iconMeta = resolveServiceIcon(s.name, cat);
      const cc1500 = s.ccPricing?.enabled ? Number(s.ccPricing?.['1501_to_2000']) : NaN;
      const resolvedBasePrice = !isNaN(cc1500) && cc1500 > 0 ? cc1500 : (Number(s.price) || 0);
      return {
        id: String(s.id || s._id || s.name),
        title: s.name,
        name: s.name,
        category: cat,
        icon: iconMeta.icon,
        iconBg: iconMeta.iconBg,
        iconColor: iconMeta.iconColor,
        searchQuery: s.name,
        price: resolvedBasePrice,
        duration: Number(s.duration) || 60,
        description: s.description || `${cat} service`,
      };
    });
  }, [services]);

  // Dynamic category tabs driven by Super Admin categories + Custom category when approved custom services exist
  const homeCategoryTabs = useMemo(() => {
    const tabs: Array<{ id: string; label: string; icon: string }> = [
      { id: 'All', label: 'All Services', icon: 'view-grid-outline' },
    ];
    const seen = new Set<string>(['all']);

    const sortedCategories = Array.isArray(serviceCategories)
      ? [...serviceCategories].filter((c: any) => c && c.isActive !== false).sort((a: any, b: any) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99))
      : [];

    sortedCategories.forEach((c: any) => {
      const name = String(c.name || '').trim();
      if (!name) return;
      const key = name.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const catMeta = resolveCategoryDetails(name, name);
      tabs.push({ id: name, label: name, icon: catMeta.icon });
    });

    allCurrentFlowServices.forEach((s) => {
      const cat = String(s.category || '').trim();
      if (!cat) return;
      const key = cat.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const catMeta = resolveCategoryDetails(cat, cat);
      tabs.push({
        id: cat,
        label: cat,
        icon: key === 'custom' ? 'star-circle-outline' : catMeta.icon,
      });
    });

    return tabs;
  }, [serviceCategories, allCurrentFlowServices]);

  // Filter dynamic services by selected Home Category
  const dynamicBookableServices = useMemo(() => {
    if (selectedHomeCategory === 'All') return allCurrentFlowServices;
    return allCurrentFlowServices.filter(s => s.category.toLowerCase() === selectedHomeCategory.toLowerCase());
  }, [allCurrentFlowServices, selectedHomeCategory]);

  const getGarageServices = (garage: any) => {
    const apiServices = buildGarageServicesFromApi(garage);
    return apiServices.map((svc: any) => {
      const cat = svc.isCustom && (!svc.category || svc.category === 'Other' || svc.category === 'Others') ? 'Custom' : (svc.category || 'Servicing');
      const catMeta = resolveCategoryDetails(cat, svc.name);
      const iconMeta = resolveServiceIcon(svc.name, cat);
      const resolvedPrice = resolveGarageServicePrice(svc, garage?.pricing, primaryVehicleCc);
      return {
        ...svc,
        category: cat,
        categoryIcon: catMeta.icon,
        categoryColor: catMeta.iconColor,
        categoryBg: catMeta.iconBg,
        price: resolvedPrice,
        duration: Number(svc.duration) || 60,
        icon: iconMeta.icon,
        iconColor: iconMeta.iconColor,
        iconBg: iconMeta.iconBg,
      };
    });
  };

  const handleRefreshAndReset = async () => {
    setRefreshing(true);
    // Reset all search inputs on pull to reload
    setRegNumber('');
    setGarageSearchText('');
    try {
      if (token) {
        await refreshData();
      }
      await Promise.all([
        loadSearchHistory(),
        fetchNearbyGarages(),
        refreshLocation(),
        fetchDynamicServices(true),
      ]);
    } catch (e) {
      console.error('Home refresh error:', e);
    } finally {
      setRefreshing(false);
      setLoadingServices(false);
    }
  };

  const loadSearchHistory = async () => {
    try {
      const historyKey = user?.id ? `@search_history_${user.id}` : '@search_history_guest';
      const historyStr = await AsyncStorage.getItem(historyKey);
      if (historyStr) {
        setSearchHistory(JSON.parse(historyStr));
      } else {
        setSearchHistory([]);
      }
    } catch (e) {
      console.error('Failed to load search history:', e);
    }
  };

  const saveVehicleToHistory = async (mappedVehicle: any) => {
    try {
      const historyKey = user?.id ? `@search_history_${user.id}` : '@search_history_guest';
      const historyStr = await AsyncStorage.getItem(historyKey);
      let history = historyStr ? JSON.parse(historyStr) : [];
      
      // Remove duplicates
      history = history.filter((h: any) => h.registration.toUpperCase() !== mappedVehicle.registration.toUpperCase());
      
      // Prepend
      history.unshift(mappedVehicle);
      
      // Limit to 20 items
      if (history.length > 20) {
        history = history.slice(0, 20);
      }
      
      await AsyncStorage.setItem(historyKey, JSON.stringify(history));
      setSearchHistory(history);
    } catch (e) {
      console.error('Failed to save search history:', e);
    }
  };

  useEffect(() => {
    fetchNearbyGarages();
    fetchDynamicServices();
  }, [token]);

  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => {
      if (token) {
        refreshData();
      }
      loadSearchHistory();
      fetchNearbyGarages();
      fetchDynamicServices();
    });
    loadSearchHistory();
    fetchDynamicServices();
    return unsubscribe;
  }, [navigation, token, user]);

  const sortedGarages = useMemo(() => {
    if (!nearbyGarages || nearbyGarages.length === 0) return [];
    // Condition: If location is out of UK, don't show any garage!
    if (isOutsideUK) return [];

    const mapped = nearbyGarages.map((g: any) => {
      const gLat = Number(g.latitude !== undefined && g.latitude !== null ? g.latitude : (g.location && g.location.coordinates ? g.location.coordinates[1] : null));
      const gLng = Number(g.longitude !== undefined && g.longitude !== null ? g.longitude : (g.location && g.location.coordinates ? g.location.coordinates[0] : null));

      const hasValidCoords = !isNaN(gLat) && !isNaN(gLng) && (gLat !== 0 || gLng !== 0);
      const hasValidAddress = Boolean(
        g.address &&
        typeof g.address === 'string' &&
        g.address.trim().length > 0 &&
        !g.address.toLowerCase().includes('pending location')
      );

      const isLocationPending = !hasValidAddress || !hasValidCoords;

      let calculatedDistance: number | null = null;
      if (hasValidCoords && hasValidAddress && userLocation) {
        calculatedDistance = calculateDistanceInMiles(
          userLocation.latitude,
          userLocation.longitude,
          gLat,
          gLng
        );
      }
      return {
        ...g,
        calculatedDistance,
        isLocationPending,
      };
    });

    if (userLocation) {
      mapped.sort((a, b) => ((a.calculatedDistance ?? 99999) - (b.calculatedDistance ?? 99999)));
    }

    return mapped;
  }, [nearbyGarages, userLocation, isOutsideUK]);

  const handleCheckMOT = async (overrideReg?: string) => {
    const targetReg = (overrideReg || regNumber).trim().toUpperCase();
    if (!targetReg) {
      Alert.alert('Registration Required', 'Please enter a valid UK vehicle registration mark (e.g. AB18 CDE).');
      return;
    }

    Keyboard.dismiss();
    setLoading(true);

    try {
      const res = await lookupVehicle(targetReg);
      setLoading(false);
      if (res && res.found && res.vehicle) {
        const mappedVehicle = mapBackendVehicleToFrontend(res.vehicle);
        await saveVehicleToHistory(mappedVehicle);
        navigation.navigate('MotHistory', { vehicleData: mappedVehicle, registration: mappedVehicle.registration });
      } else {
        Alert.alert('Vehicle Not Found', `Vehicle details not found for "${targetReg}". Please check the registration plate and try again.`);
      }
    } catch (err: any) {
      setLoading(false);
      console.error('[HomeScreen] lookup error:', err);
      const isBusy = err.isBusy || (err.message && (
        err.message.toLowerCase().includes('busy') ||
        err.message.toLowerCase().includes('taking too long')
      ));
      if (isBusy) {
        Alert.alert('Government API Busy', 'Government DVSA API is busy, please check again.');
      } else {
        Alert.alert('Vehicle Not Found', err.message || 'Vehicle details not found. Please check the registration plate and try again.');
      }
    }
  };

  const handleRecentCheckPress = (item: any) => {
    navigation.navigate('MotHistory', { vehicleData: item, registration: item.registration || item.registrationNumber });
  };

  const handleSearchGarages = () => {
    Keyboard.dismiss();
    const query = garageSearchText.trim();
    navigation.navigate('Garages', { searchQuery: query });
  };

  const handleSelectService = (service: any) => {
    navigation.navigate('Garages', {
      serviceFilter: service.searchQuery || service.title || service.name,
      searchQuery: '',
      serviceTitle: service.title || service.name,
    });
  };

  const userVehicles = token ? (vehicles || []) : [];

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      {/* Customer Header with Location on Left and Initials on Right */}
      <CustomerHeader
        title=""
        customLeft={
          <TouchableOpacity
            onPress={() => setAreaModalVisible(true)}
            style={[
              styles.headerLocationCol,
              {
                backgroundColor: isOutsideUK ? '#EF444415' : theme.colors.secondary + '12',
                borderColor: isOutsideUK ? '#EF444440' : theme.colors.secondary + '30',
              },
            ]}
            activeOpacity={0.75}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={[styles.headerLocationLabel, { color: isOutsideUK ? '#DC2626' : theme.colors.placeholder }]}>
              Your location
            </Text>
            <View style={styles.headerLocationRow}>
              <MaterialCommunityIcons
                name={isOutsideUK ? 'map-marker-remove' : 'map-marker'}
                size={14}
                color={isOutsideUK ? '#DC2626' : theme.colors.secondary}
                style={{ marginRight: 4, marginTop: 1 }}
              />
              <Text
                style={[
                  styles.headerLocationCity,
                  { color: isOutsideUK ? '#DC2626' : theme.colors.text },
                ]}
              >
                {formatPreciseLocation(userLocation)}
              </Text>
              <MaterialCommunityIcons
                name="chevron-down"
                size={13}
                color={isOutsideUK ? '#DC2626' : theme.colors.placeholder}
                style={{ marginLeft: 3 }}
              />
            </View>
          </TouchableOpacity>
        }
        rightAction={
          <TouchableOpacity
            onPress={() => navigation.navigate(token ? 'Profile' : 'Login')}
            style={[styles.headerInitialsWrap, { backgroundColor: theme.colors.secondary + '18', borderColor: theme.colors.secondary }]}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={[styles.topProfileInitialsText, { color: theme.colors.secondary }]}>
              {getUserInitials(user?.name, user?.email)}
            </Text>
          </TouchableOpacity>
        }
      />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView 
          contentContainerStyle={styles.scrollContent} 
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefreshAndReset}
              colors={[theme.colors.secondary, theme.colors.primary]}
              tintColor={theme.colors.secondary}
            />
          }
        >

        {/* 2. Check MOT History Card */}
        <View style={[styles.heroSearchCard, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}>
          <View style={styles.cardHeaderRow}>
            <View style={[styles.cardHeaderIconWrap, { backgroundColor: theme.colors.secondary + '15' }]}>
              <MaterialCommunityIcons name="card-search-outline" size={22} color={theme.colors.secondary} />
            </View>
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={[styles.cardHeaderTitle, { color: theme.colors.text }]}>
                Check Vehicle & MOT History
              </Text>
            </View>
          </View>

          {/* Unified UK Registration Plate Input with Attached Check Button */}
          <View style={styles.plateMergedContainer}>
            <View style={styles.ukPlateStrip}>
              <Text style={styles.ukFlagSymbol}>🇬🇧</Text>
              <Text style={styles.ukPlateStripText}>UK</Text>
            </View>
            <View style={styles.plateInputSection}>
              <TextInput
                value={regNumber}
                onChangeText={(txt) => setRegNumber(txt.toUpperCase())}
                placeholder="eg AB19 CDE"
                placeholderTextColor="#6B7280"
                style={styles.plateInput}
                autoCapitalize="characters"
                maxLength={8}
                autoCorrect={false}
                returnKeyType="search"
                onSubmitEditing={() => handleCheckMOT()}
              />
              {regNumber.length > 0 && (
                <TouchableOpacity onPress={() => setRegNumber('')} style={styles.plateClearBtn}>
                  <MaterialCommunityIcons name="close-circle" size={18} color="#374151" />
                </TouchableOpacity>
              )}
            </View>

            <TouchableOpacity
              onPress={() => handleCheckMOT()}
              disabled={loading}
              activeOpacity={0.85}
              style={[
                styles.attachedCheckBtn,
                { backgroundColor: theme.colors.secondary, opacity: loading ? 0.75 : 1 },
              ]}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <MaterialCommunityIcons name="magnify" size={17} color="#FFFFFF" style={{ marginRight: 3 }} />
                  <Text style={styles.attachedCheckBtnText}>Check</Text>
                </View>
              )}
            </TouchableOpacity>
          </View>

          {/* What details you can see section (2x2 Grid) */}
          <View style={[styles.detailsIncludedSection, { borderTopColor: theme.colors.border }]}>
            <View style={styles.detailsSectionHeader}>
              <MaterialCommunityIcons name="clipboard-check-outline" size={15} color={theme.colors.secondary} style={{ marginRight: 6 }} />
              <Text style={[styles.detailsSectionTitle, { color: theme.colors.text }]}>
                What details you can see:
              </Text>
            </View>

            <View style={styles.detailsNormalGrid}>
              <View style={styles.normalDetailItem}>
                <MaterialCommunityIcons name="calendar-clock" size={17} color="#10B981" style={{ marginRight: 7 }} />
                <Text style={[styles.normalDetailText, { color: theme.colors.text }]}>
                  MOT Expiry Date & Status
                </Text>
              </View>

              <View style={styles.normalDetailItem}>
                <MaterialCommunityIcons name="alert-circle-outline" size={17} color="#F59E0B" style={{ marginRight: 7 }} />
                <Text style={[styles.normalDetailText, { color: theme.colors.text }]}>
                  Defects & Advisories
                </Text>
              </View>

              <View style={styles.normalDetailItem}>
                <MaterialCommunityIcons name="speedometer" size={17} color="#8B5CF6" style={{ marginRight: 7 }} />
                <Text style={[styles.normalDetailText, { color: theme.colors.text }]}>
                  Mileage History
                </Text>
              </View>

              <View style={styles.normalDetailItem}>
                <MaterialCommunityIcons name="car-info" size={17} color="#3B82F6" style={{ marginRight: 7 }} />
                <Text style={[styles.normalDetailText, { color: theme.colors.text }]}>
                  Vehicle Specifications
                </Text>
              </View>
            </View>
          </View>
        </View>

        {/* 3. Book a Service Catalog */}
        <View style={styles.servicesSectionWrap}>
          <View style={styles.servicesSectionHeader}>
            <View style={styles.servicesHeaderTitleRow}>
              <Text style={[styles.servicesSectionTitle, { color: theme.colors.text }]}>
                Select a Service
              </Text>
              <View style={[styles.tapHintBadge, { backgroundColor: theme.colors.primary + '12' }]}>
                <MaterialCommunityIcons name="cursor-default-click-outline" size={12} color={theme.colors.primary} style={{ marginRight: 4 }} />
                <Text style={[styles.tapHintText, { color: theme.colors.primary }]}>Tap to Book</Text>
              </View>
            </View>
          </View>

          {/* API-Driven Category Tabs */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.categoryTabsScroll}
          >
            {homeCategoryTabs.map((cat) => {
              const isSelected = selectedHomeCategory === cat.id;
              return (
                <TouchableOpacity
                  key={cat.id}
                  activeOpacity={0.7}
                  onPress={() => setSelectedHomeCategory(cat.id)}
                  style={[
                    styles.categoryTabPill,
                    {
                      backgroundColor: isSelected ? theme.colors.primary : (isDarkMode ? '#1E293B' : '#F1F5F9'),
                      borderColor: isSelected ? theme.colors.primary : (isDarkMode ? '#334155' : '#E2E8F0'),
                    },
                  ]}
                >
                  <MaterialCommunityIcons
                    name={cat.icon as any}
                    size={13}
                    color={isSelected ? '#FFFFFF' : (isDarkMode ? '#94A3B8' : '#64748B')}
                    style={{ marginRight: 5 }}
                  />
                  <Text
                    style={[
                      styles.categoryTabPillText,
                      {
                        color: isSelected ? '#FFFFFF' : theme.colors.text,
                        fontFamily: isSelected ? fonts.bold : fonts.medium,
                      },
                    ]}
                  >
                    {cat.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {loadingServices ? (
            <ServicesSkeletonCarousel isDarkMode={isDarkMode} />
          ) : dynamicBookableServices.length === 0 ? (
            <View style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
              <Text style={{ color: theme.colors.placeholder, fontSize: 13, fontFamily: fonts.medium }}>
                No services available in this category yet.
              </Text>
            </View>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.servicesHorizontalScroll}
            >
              {dynamicBookableServices.map((item) => (
                <TouchableOpacity
                  key={item.id}
                  style={styles.horizontalServiceItem}
                  activeOpacity={0.65}
                  onPress={() => handleSelectService(item)}
                >
                  <View style={[styles.enlargedIconCircle, { backgroundColor: item.iconBg, borderColor: item.iconColor + '35' }]}>
                    <MaterialCommunityIcons name={item.icon} size={26} color={item.iconColor} />
                    <View style={[styles.iconActionBadge, { backgroundColor: item.iconColor, borderColor: theme.colors.background }]}>
                      <MaterialCommunityIcons name="arrow-right" size={9} color="#FFFFFF" />
                    </View>
                  </View>

                  <Text style={[styles.horizontalServiceTitle, { color: theme.colors.text }]} numberOfLines={1}>
                    {item.title}
                  </Text>

                  <View style={[styles.selectPill, { backgroundColor: item.iconBg, borderColor: item.iconColor + '30' }]}>
                    <Text style={[styles.selectPillText, { color: item.iconColor }]}>Select</Text>
                    <MaterialCommunityIcons name="chevron-right" size={11} color={item.iconColor} />
                  </View>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}
        </View>

        {/* 4. Local Garages (Vertical Garages with Horizontal Services Below Each) */}
        <View style={styles.nearbyGaragesSectionWrap}>
          <View style={styles.nearbyGaragesHeader}>
            <View style={styles.nearbyGaragesTitleRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <MaterialCommunityIcons name="storefront-outline" size={20} color={theme.colors.secondary} style={{ marginRight: 6 }} />
                <Text style={[styles.nearbyGaragesTitle, { color: theme.colors.text }]}>
                  Garages Near You
                </Text>
              </View>
              {!isOutsideUK && (
                <TouchableOpacity
                  onPress={() => navigation.navigate('Garages', { nearMe: true })}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={[styles.viewAllText, { color: theme.colors.secondary }]}>
                    View All ({sortedGarages.length})
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          {isOutsideUK ? (
            /* Condition: if location is out of UK don't show any garage, but message 'Service not available in selected area!' */
            <View style={[styles.unavailableHomeCard, { backgroundColor: theme.colors.card, borderColor: '#EF444450' }]}>
              <View style={[styles.unavailableHomeIconCircle, { backgroundColor: '#EF444415' }]}>
                <MaterialCommunityIcons name="map-marker-off-outline" size={38} color="#DC2626" />
              </View>

              <View style={[styles.unavailableDetectedPill, { backgroundColor: '#EF444415', borderColor: '#EF444430' }]}>
                <MaterialCommunityIcons name="crosshairs-gps" size={13} color="#DC2626" style={{ marginRight: 4 }} />
                <Text style={[styles.unavailableDetectedText, { color: '#DC2626' }]} numberOfLines={1}>
                  {userLocation?.address || userLocation?.label || 'Outside UK Service Area'}
                </Text>
              </View>

              <Text style={[styles.unavailableHomeTitle, { color: '#DC2626' }]}>
                Service not available in selected area!
              </Text>

              <Text style={[styles.unavailableHomeDesc, { color: theme.colors.placeholder }]}>
                Our registered garages and vehicle service centres operate exclusively across the United Kingdom. Please select a UK city or area to find local garages.
              </Text>

              <TouchableOpacity
                style={[styles.unavailableChangeBtn, { backgroundColor: theme.colors.primary }]}
                onPress={() => setAreaModalVisible(true)}
                activeOpacity={0.8}
              >
                <MaterialCommunityIcons name="map-marker-radius" size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                <Text style={styles.unavailableChangeBtnText}>Select a UK Area</Text>
              </TouchableOpacity>

              <View style={styles.presetQuickRow}>
                <Text style={[styles.presetQuickLabel, { color: theme.colors.placeholder }]}>Quick Select UK:</Text>
                {['London', 'Manchester', 'Birmingham'].map((city) => (
                  <TouchableOpacity
                    key={city}
                    style={[styles.presetQuickChip, { backgroundColor: theme.colors.secondary + '15', borderColor: theme.colors.secondary + '30' }]}
                    onPress={() => {
                      const found = UK_PRESET_LOCATIONS[city] || Object.entries(UK_PRESET_LOCATIONS).find(([k]) => k.toLowerCase().includes(city.toLowerCase()))?.[1];
                      if (found) setUserLocation(found);
                    }}
                  >
                    <Text style={[styles.presetQuickChipText, { color: theme.colors.secondary }]}>
                      {city}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ) : loadingGarages ? (
            <View style={[styles.garagesLoadingWrap, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}>
              <ActivityIndicator color={theme.colors.secondary} size="small" style={{ marginRight: 8 }} />
              <Text style={{ color: theme.colors.placeholder, fontSize: 13, fontFamily: fonts.medium }}>Finding garages near your location...</Text>
            </View>
          ) : sortedGarages.length === 0 ? (
            <View style={[styles.emptyGaragesCard, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}>
              <MaterialCommunityIcons name="store-alert-outline" size={28} color={theme.colors.placeholder} style={{ marginBottom: 4 }} />
              <Text style={{ color: theme.colors.placeholder, fontSize: 13, fontFamily: fonts.medium }}>No local garages found nearby.</Text>
            </View>
          ) : (
            <View style={styles.garagesVerticalList}>
              {sortedGarages.slice(0, 6).map((garage: any) => {
                const isVerified = Boolean(
                  garage.isFullyVerified ??
                  (garage.profileCompletion?.percent === 100 &&
                    (garage.verificationStatus === 'Verified' ||
                      (Array.isArray(garage.verificationDocuments) &&
                        garage.verificationDocuments.length > 0 &&
                        garage.verificationDocuments.every((d: any) => d.status === 'Verified'))))
                );
                const garageLogo = garage.logoUrl || (garage.images && garage.images.length > 0 ? garage.images[0] : null);
                const distanceText = !garage.isLocationPending && garage.calculatedDistance !== undefined && garage.calculatedDistance !== null
                  ? `${garage.calculatedDistance.toFixed(1)} mi`
                  : null;
                const servicesList = getGarageServices(garage);

                return (
                  <View
                    key={garage._id || garage.id}
                    style={[
                      styles.garageVerticalCard,
                      { backgroundColor: theme.colors.card, borderColor: theme.colors.border },
                    ]}
                  >
                    {/* 1. Garage Top Info Row */}
                    <TouchableOpacity
                      activeOpacity={0.85}
                      onPress={() => navigation.navigate('GarageDetail', {
                        garageId: garage._id || garage.id,
                        garage,
                      })}
                      style={styles.garageVerticalTopRow}
                    >
                      <View style={styles.garageVerticalLogoWrap}>
                        {garageLogo ? (
                          <Image source={{ uri: garageLogo }} style={styles.garageVerticalLogo} />
                        ) : (
                          <View style={[styles.garageVerticalLogoPlaceholder, { backgroundColor: theme.colors.secondary + '15' }]}>
                            <Text style={{ fontFamily: fonts.bold, fontSize: 18, color: theme.colors.secondary }}>
                              {getUserInitials(garage.name)}
                            </Text>
                          </View>
                        )}
                      </View>

                      <View style={styles.garageVerticalInfo}>
                        <View style={styles.garageNameAndRatingRow}>
                          <Text style={[styles.garageVerticalName, { color: theme.colors.text }]} numberOfLines={1}>
                            {garage.name}
                          </Text>
                          {isVerified ? (
                            <View style={styles.verifiedBadge}>
                              <MaterialCommunityIcons name="check-decagram" size={11} color="#FFFFFF" style={{ marginRight: 3 }} />
                              <Text style={styles.verifiedBadgeText}>Verified</Text>
                            </View>
                          ) : null}
                        </View>

                        <View style={styles.garageMetaRow}>
                          <MaterialCommunityIcons name="map-marker-outline" size={13} color={theme.colors.placeholder} style={{ marginRight: 3 }} />
                          <Text style={[styles.garageVerticalAddress, { color: theme.colors.placeholder }]} numberOfLines={1}>
                            {[garage.address, garage.city, garage.postcode].filter(Boolean).join(', ') || 'UK Certified Garage'}
                          </Text>
                        </View>

                        <View style={styles.garageBadgeRow}>
                          {!garage.isLocationPending && garage.calculatedDistance !== undefined && garage.calculatedDistance !== null && (
                            <View style={[styles.distancePill, { backgroundColor: theme.colors.primary + '12' }]}>
                              <MaterialCommunityIcons name="map-marker-distance" size={11} color={theme.colors.primary} style={{ marginRight: 2 }} />
                              <Text style={[styles.distancePillText, { color: theme.colors.primary }]}>
                                {distanceText}
                              </Text>
                            </View>
                          )}
                        </View>
                      </View>

                      <MaterialCommunityIcons name="chevron-right" size={20} color={theme.colors.placeholder} style={{ alignSelf: 'center', marginLeft: 4 }} />
                    </TouchableOpacity>

                    {/* 2. Below in horizontal flatlist show services */}
                    <View style={styles.garageServicesContainer}>
                      <FlatList
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        data={servicesList}
                        keyExtractor={(item: any, index: number) => `${garage._id || garage.id}-svc-${item.name}-${index}`}
                        contentContainerStyle={styles.garageServicesFlatList}
                        renderItem={({ item: svc }: { item: any }) => (
                          <TouchableOpacity
                            activeOpacity={0.75}
                            onPress={() => navigation.navigate('GarageDetail', {
                              garageId: garage._id || garage.id,
                              garage,
                              serviceName: svc.name,
                              autoOpenBooking: true,
                            })}
                            style={[
                              styles.garageServiceChipCard,
                              { backgroundColor: theme.colors.background, borderColor: theme.colors.border },
                            ]}
                          >
                            <View style={[styles.serviceChipIconWrap, { backgroundColor: svc.categoryBg || (svc.categoryColor + '18') }]}>
                              <MaterialCommunityIcons name={svc.categoryIcon || svc.icon} size={15} color={svc.categoryColor || svc.iconColor} />
                            </View>
                            <View style={styles.serviceChipTextCol}>
                              <View style={styles.serviceChipCategoryRow}>
                                <MaterialCommunityIcons
                                  name={svc.categoryIcon || svc.icon}
                                  size={10}
                                  color={svc.categoryColor || theme.colors.secondary}
                                  style={{ marginRight: 3 }}
                                />
                                <Text
                                  style={[styles.serviceChipCategoryText, { color: svc.categoryColor || theme.colors.secondary }]}
                                  numberOfLines={1}
                                >
                                  {svc.category}
                                </Text>
                              </View>
                              <Text style={[styles.serviceChipTitle, { color: theme.colors.text }]} numberOfLines={1}>
                                {svc.name}
                              </Text>
                              <Text style={[styles.serviceChipPrice, { color: theme.colors.secondary }]}>
                                £{svc.price}
                              </Text>
                            </View>
                            <View style={[styles.serviceChipBookBtn, { backgroundColor: theme.colors.secondary }]}>
                              <Text style={styles.serviceChipBookBtnText}>Book</Text>
                            </View>
                          </TouchableOpacity>
                        )}
                      />
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* 5. Core Navigation Hub Grid (4 Action Boxes) */}
        <View style={styles.quickGrid}>
          {/* Card 1: Book Service */}
          <TouchableOpacity
            style={[styles.quickHubCard, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}
            activeOpacity={0.8}
            onPress={() => {
              navigation.navigate('Garages', {
                serviceFilter: 'All',
                serviceTitle: 'All Services',
                searchQuery: '',
              });
            }}
          >
            <View style={[styles.quickHubIconCircle, { backgroundColor: '#1677FF18' }]}>
              <MaterialCommunityIcons name="calendar-plus" size={22} color="#1677FF" />
            </View>
            <View style={styles.quickHubTextContainer}>
              <View style={styles.badgeInlineRow}>
                <Text style={[styles.quickHubTitle, { color: theme.colors.text }]}>Book Service</Text>
                <View style={[styles.miniPill, { backgroundColor: '#1677FF18' }]}>
                  <Text style={[styles.miniPillText, { color: '#1677FF' }]}>MOT & Care</Text>
                </View>
              </View>
              <Text style={[styles.quickHubDesc, { color: theme.colors.placeholder }]}>
                Full service, MOT & repairs
              </Text>
            </View>
          </TouchableOpacity>

          {/* Card 2: My Vehicles */}
          <TouchableOpacity
            style={[styles.quickHubCard, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}
            activeOpacity={0.8}
            onPress={() => {
              if (token) {
                navigation.navigate('My Portal');
              } else {
                Alert.alert('Sign In Required', 'Please sign in to access your vehicle portal.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Sign In', onPress: () => navigation.navigate('Login') }
                ]);
              }
            }}
          >
            <View style={[styles.quickHubIconCircle, { backgroundColor: '#8B5CF618' }]}>
              <MaterialCommunityIcons name="car-multiple" size={22} color="#8B5CF6" />
            </View>
            <View style={styles.quickHubTextContainer}>
              <View style={styles.badgeInlineRow}>
                <Text style={[styles.quickHubTitle, { color: theme.colors.text }]}>My Vehicles</Text>
                {token && userVehicles.length > 0 && (
                  <View style={[styles.miniPill, { backgroundColor: '#8B5CF618' }]}>
                    <Text style={[styles.miniPillText, { color: '#8B5CF6' }]}>{userVehicles.length}</Text>
                  </View>
                )}
              </View>
              <Text style={[styles.quickHubDesc, { color: theme.colors.placeholder }]}>
                Track service & MOT status
              </Text>
            </View>
          </TouchableOpacity>
        </View>

        <View style={styles.quickGrid}>
          {/* Card 3: Find Garages */}
          <TouchableOpacity
            style={[styles.quickHubCard, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}
            activeOpacity={0.8}
            onPress={() => navigation.navigate('Garages')}
          >
            <View style={[styles.quickHubIconCircle, { backgroundColor: '#10B98118' }]}>
              <MaterialCommunityIcons name="store-search" size={22} color="#10B981" />
            </View>
            <View style={styles.quickHubTextContainer}>
              <View style={styles.badgeInlineRow}>
                <Text style={[styles.quickHubTitle, { color: theme.colors.text }]}>Garages</Text>
                <View style={[styles.miniPill, { backgroundColor: '#10B98118' }]}>
                  <Text style={[styles.miniPillText, { color: '#10B981' }]}>Verified</Text>
                </View>
              </View>
              <Text style={[styles.quickHubDesc, { color: theme.colors.placeholder }]}>
                Compare prices & ratings
              </Text>
            </View>
          </TouchableOpacity>

          {/* Card 4: My Bookings */}
          <TouchableOpacity
            style={[styles.quickHubCard, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}
            activeOpacity={0.8}
            onPress={() => {
              if (token) {
                navigation.navigate('Bookings');
              } else {
                Alert.alert('Sign In Required', 'Please sign in to view and manage your booked service slots.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Sign In', onPress: () => navigation.navigate('Login') }
                ]);
              }
            }}
          >
            <View style={[styles.quickHubIconCircle, { backgroundColor: '#F59E0B18' }]}>
              <MaterialCommunityIcons name="calendar-check" size={22} color="#F59E0B" />
            </View>
            <View style={styles.quickHubTextContainer}>
              <View style={styles.badgeInlineRow}>
                <Text style={[styles.quickHubTitle, { color: theme.colors.text }]}>My Bookings</Text>
                <View style={[styles.miniPill, { backgroundColor: '#F59E0B18' }]}>
                  <Text style={[styles.miniPillText, { color: '#F59E0B' }]}>History</Text>
                </View>
              </View>
              <Text style={[styles.quickHubDesc, { color: theme.colors.placeholder }]}>
                Vehicle bookings history
              </Text>
            </View>
          </TouchableOpacity>
        </View>

        {/* 8. Recent Search History */}
        {token && (
          <View style={styles.recentSectionWrap}>
            <View style={styles.recentHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <MaterialCommunityIcons name="history" size={18} color={theme.colors.secondary} style={{ marginRight: 6 }} />
                <Text style={[styles.recentSectionTitle, { color: theme.colors.text }]}>
                  Recent Checks
                </Text>
              </View>
              {searchHistory.length > 0 && (
                <TouchableOpacity onPress={() => navigation.navigate('Bookings')}>
                  <Text style={[styles.viewAllText, { color: theme.colors.secondary }]}>View All ({searchHistory.length})</Text>
                </TouchableOpacity>
              )}
            </View>

            {searchHistory.length === 0 ? (
              <View style={[styles.emptyHistoryCard, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}>
                <MaterialCommunityIcons name="car-search-outline" size={32} color={theme.colors.placeholder} style={{ marginBottom: 6 }} />
                <Text style={{ color: theme.colors.placeholder, fontSize: 13, fontFamily: fonts.medium }}>No recent vehicle checks recorded.</Text>
                <Text style={{ color: theme.colors.placeholder, fontSize: 11, marginTop: 2, fontFamily: fonts.regular }}>Searched registrations will appear here for quick access.</Text>
              </View>
            ) : (
              searchHistory.slice(0, 5).map((item) => {
                const isPass = item.status === 'PASS';
                const isNotDue = item.status === 'NOT DUE';
                const badgeColor = isNotDue ? '#3B82F6' : isPass ? '#10B981' : '#EF4444';
                const daysDiff = (() => {
                  if (!item.expiryDate || item.expiryDate === 'N/A') return null;
                  const d = new Date(item.expiryDate);
                  if (isNaN(d.getTime())) return null;
                  const today = new Date();
                  today.setHours(0, 0, 0, 0);
                  return Math.ceil((d.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
                })();

                return (
                  <TouchableOpacity
                    key={item.registration}
                    onPress={() => handleRecentCheckPress(item)}
                    activeOpacity={0.8}
                    style={[
                      styles.recentCard,
                      { backgroundColor: theme.colors.card, borderColor: theme.colors.border },
                    ]}
                  >
                    <View style={styles.recentCardLayout}>
                      {/* Left: Mini UK Plate */}
                      <View style={styles.recentPlateWrapper}>
                        <View style={styles.recentPlateGbStrip}>
                          <Text style={styles.recentPlateGbText}>UK</Text>
                        </View>
                        <Text style={styles.recentPlateRegText}>{item.registration}</Text>
                      </View>

                      {/* Middle: Vehicle details */}
                      <View style={styles.recentVehicleDetails}>
                        <Text style={[styles.recentVehicleTitle, { color: theme.colors.text }]} numberOfLines={1}>
                          {item.make} {item.model}
                        </Text>
                        
                        {item.expiryDate && (
                          <View style={styles.recentExpiryRow}>
                            <MaterialCommunityIcons name="calendar-clock" size={13} color={theme.colors.placeholder} style={{ marginRight: 4 }} />
                            <Text style={[styles.recentExpiryText, { color: theme.colors.placeholder }]} numberOfLines={1}>
                              {isNotDue ? 'First MOT' : 'MOT'}: {item.expiryDate}{' '}
                              {daysDiff !== null && (
                                <Text style={{ color: daysDiff <= 30 ? (daysDiff <= 7 ? '#EF4444' : '#F59E0B') : '#10B981', fontFamily: fonts.bold }}>
                                  ({daysDiff >= 0 ? `${daysDiff} days left` : `${Math.abs(daysDiff)} days ago`})
                                </Text>
                              )}
                            </Text>
                          </View>
                        )}
                      </View>

                      {/* Right: Status badge & arrow */}
                      <View style={styles.recentStatusWrapper}>
                        <View
                          style={[
                            styles.statusBadge,
                            { 
                              backgroundColor: badgeColor + '18',
                              borderColor: badgeColor + '40',
                            },
                          ]}
                        >
                          <MaterialCommunityIcons 
                            name={isNotDue ? 'calendar-clock' : isPass ? 'check-circle' : 'alert-circle'} 
                            size={12} 
                            color={badgeColor} 
                            style={{ marginRight: 3 }} 
                          />
                          <Text
                            style={[
                              styles.statusText,
                              { color: badgeColor },
                            ]}
                          >
                            {item.status}
                          </Text>
                        </View>
                        <MaterialCommunityIcons name="chevron-right" size={18} color={theme.colors.placeholder} style={{ marginTop: 4 }} />
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })
            )}
          </View>
        )}

        <View style={{ height: 24 }} />
      </ScrollView>
    </KeyboardAvoidingView>

    <SelectAreaBottomSheet
      visible={areaModalVisible}
      onClose={() => setAreaModalVisible(false)}
      currentLocation={userLocation}
      onSelectLocation={(coords) => setUserLocation(coords)}
    />
  </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 24,
  },
  topDashboardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  dvsaNetworkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 4,
  },
  dvsaNetworkPillText: {
    fontFamily: fonts.bold,
    fontSize: 9,
    letterSpacing: 0.6,
  },
  dashboardGreeting: {
    fontFamily: fonts.bold,
    fontSize: 20,
    letterSpacing: -0.3,
  },
  topProfileBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
  },
  topProfileInitialsText: {
    fontFamily: fonts.bold,
    fontSize: 14,
    letterSpacing: 0.5,
  },
  locationStatusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 14,
  },
  pulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 8,
  },
  locationStatusText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    flex: 1,
  },
  locationBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    marginLeft: 6,
  },
  locationBadgeText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    marginRight: 2,
  },
  motSummaryCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    marginBottom: 14,
    elevation: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
  },
  motSummaryHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  motSummaryTitle: {
    fontFamily: fonts.bold,
    fontSize: 13,
  },
  fleetCountBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  fleetCountText: {
    fontFamily: fonts.bold,
    fontSize: 11,
  },
  motMetricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  metricCol: {
    alignItems: 'center',
    flex: 1,
  },
  metricNumber: {
    fontFamily: fonts.extraBold,
    fontSize: 18,
  },
  metricLabel: {
    fontFamily: fonts.semiBold,
    fontSize: 10,
    marginTop: 2,
  },
  metricDivider: {
    width: 1,
    height: 24,
  },
  quickGrid: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  quickHubCard: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    padding: 13,
    elevation: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
  },
  quickHubIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
  },
  quickHubTextContainer: {
    flex: 1,
  },
  badgeInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 3,
  },
  quickHubTitle: {
    fontFamily: fonts.bold,
    fontSize: 13,
  },
  miniPill: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
  },
  miniPillText: {
    fontFamily: fonts.bold,
    fontSize: 9,
  },
  quickHubDesc: {
    fontFamily: fonts.regular,
    fontSize: 11,
    lineHeight: 14,
  },
  heroSearchCard: {
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    marginTop: 6,
    marginBottom: 14,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  cardHeaderIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
  },
  cardHeaderTitle: {
    fontFamily: fonts.bold,
    fontSize: 15,
  },
  cardHeaderSub: {
    fontFamily: fonts.regular,
    fontSize: 11,
    marginTop: 1,
  },
  plateMergedContainer: {
    flexDirection: 'row',
    height: 50,
    backgroundColor: '#FFD200', // UK Reflective Yellow
    borderWidth: 2,
    borderColor: '#111827',
    borderRadius: 12,
    overflow: 'hidden',
    alignItems: 'center',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 3,
    marginBottom: 4,
  },
  ukPlateStrip: {
    width: 36,
    height: '100%',
    backgroundColor: '#003399', // European / UK Blue
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 2,
  },
  ukFlagSymbol: {
    fontFamily: fonts.regular,
    fontSize: 11,
    lineHeight: 13,
  },
  ukPlateStripText: {
    fontFamily: fonts.extraBold,
    color: '#FFFFFF',
    fontSize: 9,
    letterSpacing: 0.5,
  },
  plateInputSection: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: '100%',
    paddingHorizontal: 4,
  },
  plateInput: {
    fontFamily: fonts.extraBold,
    flex: 1,
    fontSize: 16,
    color: '#111827',
    textAlign: 'center',
    letterSpacing: 2,
    height: '100%',
    paddingVertical: 0,
  },
  plateClearBtn: {
    paddingHorizontal: 6,
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  attachedCheckBtn: {
    height: '100%',
    paddingHorizontal: 20,
    justifyContent: 'center',
    alignItems: 'center',
    borderLeftWidth: 1.5,
    borderLeftColor: '#111827',
  },
  attachedCheckBtnText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 14,
    letterSpacing: 0.3,
  },
  nearbyGaragesSectionWrap: {
    marginBottom: 16,
  },
  nearbyGaragesHeader: {
    marginBottom: 12,
  },
  nearbyGaragesTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  nearbyGaragesTitle: {
    fontFamily: fonts.bold,
    fontSize: 16,
    letterSpacing: -0.2,
  },
  nearbyGaragesSub: {
    fontFamily: fonts.regular,
    fontSize: 12,
    marginTop: 2,
  },
  garagesLoadingWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    borderRadius: 14,
    borderWidth: 1,
  },
  emptyGaragesCard: {
    padding: 24,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerInitialsWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 6,
  },
  headerLocationCol: {
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 1,
    flex: 1,
  },
  headerLocationLabel: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    marginBottom: 1,
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  headerLocationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  headerLocationCity: {
    fontFamily: fonts.bold,
    fontSize: 12,
    lineHeight: 16,
    flex: 1,
    flexShrink: 1,
  },
  garagesVerticalList: {
    gap: 12,
  },
  garageVerticalCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  garageVerticalTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  garageVerticalLogoWrap: {
    width: 54,
    height: 54,
    borderRadius: 12,
    overflow: 'hidden',
    marginRight: 10,
    borderWidth: 1,
    borderColor: '#00000010',
  },
  garageVerticalLogo: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  garageVerticalLogoPlaceholder: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  garageVerticalInfo: {
    flex: 1,
  },
  garageNameAndRatingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  garageVerticalName: {
    fontFamily: fonts.bold,
    fontSize: 14,
    flex: 1,
    marginRight: 6,
  },
  verifiedBadge: {
    backgroundColor: '#10B981',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
    marginLeft: 6,
    flexShrink: 0,
  },
  verifiedBadgeText: {
    color: '#FFFFFF',
    fontFamily: fonts.bold,
    fontSize: 10.5,
    letterSpacing: 0.2,
  },
  garageRatingChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F59E0B18',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  garageRatingText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: '#D97706',
  },
  garageMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 5,
  },
  garageVerticalAddress: {
    fontFamily: fonts.regular,
    fontSize: 11,
    flex: 1,
  },
  garageBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dvsaApprovedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  dvsaApprovedPillText: {
    fontFamily: fonts.semiBold,
    fontSize: 9.5,
  },
  distancePill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  distancePillText: {
    fontFamily: fonts.semiBold,
    fontSize: 9.5,
  },
  garageServicesContainer: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#0000000D',
  },
  garageServicesFlatList: {
    paddingVertical: 2,
    paddingRight: 6,
  },
  garageServiceChipCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 11,
    borderWidth: 1,
    marginRight: 9,
  },
  serviceChipIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
  },
  serviceChipTextCol: {
    marginRight: 8,
    justifyContent: 'center',
  },
  serviceChipCategoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
  },
  serviceChipCategoryText: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  serviceChipTitle: {
    fontFamily: fonts.bold,
    fontSize: 12,
    maxWidth: 140,
  },
  serviceChipPrice: {
    fontFamily: fonts.bold,
    fontSize: 12,
    marginTop: 1,
  },
  serviceChipBookBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    marginLeft: 4,
  },
  serviceChipBookBtnText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 10,
  },
  servicesSectionWrap: {
    marginBottom: 16,
  },
  servicesSectionHeader: {
    marginBottom: 12,
  },
  servicesHeaderTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  servicesSectionTitle: {
    fontFamily: fonts.bold,
    fontSize: 16,
    letterSpacing: -0.2,
  },
  tapHintBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  tapHintText: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
  },
  servicesSectionSub: {
    fontFamily: fonts.regular,
    fontSize: 12,
    marginTop: 2,
  },
  categoryTabsScroll: {
    paddingVertical: 6,
    gap: 8,
    marginBottom: 8,
  },
  categoryTabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
  },
  categoryTabPillText: {
    fontSize: 12,
  },
  servicesHorizontalScroll: {
    paddingRight: 8,
    gap: 6,
    paddingVertical: 4,
  },
  horizontalServiceItem: {
    width: 76,
    alignItems: 'center',
  },
  enlargedIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 6,
    borderWidth: 1.5,
    position: 'relative',
  },
  iconActionBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 17,
    height: 17,
    borderRadius: 8.5,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
  },
  horizontalServiceTitle: {
    fontFamily: fonts.bold,
    fontSize: 12,
    textAlign: 'center',
    marginBottom: 2,
  },
  horizontalServiceSubtitle: {
    fontFamily: fonts.regular,
    fontSize: 10,
    textAlign: 'center',
  },
  selectPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 5,
  },
  selectPillText: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    marginRight: 1,
  },
  skeletonTextBar: {
    height: 12,
    borderRadius: 6,
    marginBottom: 4,
  },
  skeletonSelectPill: {
    width: 52,
    height: 18,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  recentSectionWrap: {
    marginBottom: 10,
  },
  recentHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  recentSectionTitle: {
    fontFamily: fonts.bold,
    fontSize: 15,
  },
  viewAllText: {
    fontFamily: fonts.bold,
    fontSize: 12,
  },
  emptyHistoryCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 20,
    alignItems: 'center',
  },
  recentCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    marginBottom: 10,
    elevation: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 3,
  },
  recentCardLayout: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  recentPlateWrapper: {
    flexDirection: 'row',
    backgroundColor: '#FFD200',
    borderWidth: 1.2,
    borderColor: '#111827',
    borderRadius: 5,
    overflow: 'hidden',
    height: 30,
    alignItems: 'center',
    marginRight: 10,
  },
  recentPlateGbStrip: {
    width: 14,
    height: '100%',
    backgroundColor: '#003399',
    justifyContent: 'center',
    alignItems: 'center',
  },
  recentPlateGbText: {
    fontFamily: fonts.extraBold,
    color: '#FFFFFF',
    fontSize: 6,
  },
  recentPlateRegText: {
    fontFamily: fonts.extraBold,
    color: '#111827',
    fontSize: 11,
    letterSpacing: 0.8,
    paddingHorizontal: 6,
  },
  recentVehicleDetails: {
    flex: 1,
    marginRight: 6,
  },
  recentVehicleTitle: {
    fontFamily: fonts.semiBold,
    fontSize: 13,
  },
  recentExpiryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  recentExpiryText: {
    fontFamily: fonts.regular,
    fontSize: 11,
  },
  recentStatusWrapper: {
    alignItems: 'flex-end',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
  },
  statusText: {
    fontFamily: fonts.bold,
    fontSize: 10,
  },
  detailsIncludedSection: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
  },
  detailsSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  detailsSectionTitle: {
    fontFamily: fonts.bold,
    fontSize: 12,
  },
  detailsNormalGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
    marginTop: 2,
  },
  normalDetailItem: {
    width: '48.5%',
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 3,
  },
  normalDetailText: {
    fontFamily: fonts.semiBold,
    fontSize: 12,
    flex: 1,
  },
  unavailableHomeCard: {
    padding: 22,
    borderRadius: 16,
    borderWidth: 1.5,
    alignItems: 'center',
    marginTop: 6,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  unavailableHomeIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
  },
  unavailableDetectedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 8,
  },
  unavailableDetectedText: {
    fontFamily: fonts.bold,
    fontSize: 12,
  },
  unavailableHomeTitle: {
    fontFamily: fonts.bold,
    fontSize: 17,
    textAlign: 'center',
    marginBottom: 6,
  },
  unavailableHomeDesc: {
    fontFamily: fonts.regular,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 14,
    paddingHorizontal: 8,
  },
  unavailableChangeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
    marginBottom: 14,
  },
  unavailableChangeBtnText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 13,
  },
  presetQuickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  presetQuickLabel: {
    fontFamily: fonts.semiBold,
    fontSize: 11,
    marginRight: 6,
  },
  presetQuickChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    marginHorizontal: 3,
    marginVertical: 2,
  },
  presetQuickChipText: {
    fontFamily: fonts.bold,
    fontSize: 11,
  },
});
