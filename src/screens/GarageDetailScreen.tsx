import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Image,
  Dimensions,
  Modal,
  TextInput,
  Alert,
  Platform,
  KeyboardAvoidingView,
  Linking,
} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import Toast from 'react-native-toast-message';
import { useAppTheme } from '../context/ThemeContext';
import { useAppValues, BASE_URL, resolveEngineBracket, CC_BRACKET_NAMES, resolveGarageServicePrice, buildGarageServicesFromApi } from '../context/DataContext';
import { fonts } from '../theme/theme';
import { SafeAreaView } from 'react-native-safe-area-context';
import { openGarageDirections } from '../utils/mapUtils';
import { isServiceMatch } from '../components/FilterServiceBottomSheet';
import { validateNewVehicleForm } from '../utils/validationUtils';
import { buildGarageImageList, excludeBrokenImages, getGalleryViewState } from '../utils/galleryUtils';
import LoginRequiredModal from '../components/LoginRequiredModal';
import AsyncStorage from '@react-native-async-storage/async-storage';

const ENGINE_CC_BANDS: Array<{
  key: 'up_to_1200' | '1201_to_1500' | '1501_to_2000' | '2001_to_2400' | '2401_to_3500' | '3501_plus';
  label: string;
  subtitle: string;
}> = [
  { key: 'up_to_1200', label: '0 - 1200cc', subtitle: 'Small & City Cars' },
  { key: '1201_to_1500', label: '1201 - 1500cc', subtitle: 'Compact Hatchbacks' },
  { key: '1501_to_2000', label: '1501 - 2000cc', subtitle: 'Standard Family Cars & SUVs' },
  { key: '2001_to_2400', label: '2001 - 2400cc', subtitle: 'Executive & Larger SUVs' },
  { key: '2401_to_3500', label: '2401 - 3500cc', subtitle: 'Large V6, 4x4 & Vans' },
  { key: '3501_plus', label: '3501cc+', subtitle: 'Performance & Heavy Vehicles' },
];

const GarageLogo = ({ uri, name, style, theme }: any) => {
  const [error, setError] = useState(false);

  if (error || !uri) {
    return (
      <View style={[styles.avatarPlaceholder, { backgroundColor: theme.colors.secondary + '20' }]}>
        <Text style={[styles.avatarText, { color: theme.colors.secondary }]}>
          {name ? name[0].toUpperCase() : 'G'}
        </Text>
      </View>
    );
  }

  return (
    <Image 
      source={{ uri }} 
      style={style} 
      onError={() => setError(true)} 
    />
  );
};

const GarageCarouselImage = ({ uri, style, width }: any) => {
  const [error, setError] = useState(false);

  if (error || !uri) {
    return (
      <View style={[style, { width, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F3F4F6' }]}>
        <MaterialCommunityIcons name="image-off-outline" size={32} color="#9CA3AF" />
      </View>
    );
  }

  return (
    <Image 
      source={{ uri }} 
      style={style} 
      onError={() => setError(true)} 
    />
  );
};

// Global tracking of recent calls to prevent duplicate leads even across tab switches / remounts (15s window)
const recentLeadCallsByGarage: Record<string, number> = {};

export default function GarageDetailScreen({ route, navigation }: any) {
  const { theme, isDarkMode } = useAppTheme();
  const {
    token,
    user,
    customers,
    vehicles,
    alerts = [],
    serviceCategories = [],
    fetchServiceCategories,
    addAlert,
    addAudit,
    addVehicle,
    refreshData,
    lookupVehicle,
    authFetch,
    fetchGaragePricing,
    calculateGarageQuote,
  } = useAppValues();
  const { garageId } = route.params;
  const { width: screenWidth } = Dimensions.get('window');

  const [garage, setGarage] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Booking Flow States
  const [isBookingModalVisible, setIsBookingModalVisible] = useState(false);
  const [isLoginModalVisible, setIsLoginModalVisible] = useState(false);
  const [ccModalService, setCcModalService] = useState<any | null>(null);
  const [selectedServices, setSelectedServices] = useState<any[]>([]);
  const selectedMotService = selectedServices[0] || null;
  const setSelectedMotService = (svc: any) => {
    if (!svc) setSelectedServices([]);
    else setSelectedServices([svc]);
  };
  const [selectedVehicle, setSelectedVehicle] = useState<any>(route?.params?.vehicle || route?.params?.selectedVehicle || null);
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [currentViewDate, setCurrentViewDate] = useState<Date>(() => new Date());
  const [selectedTime, setSelectedTime] = useState<string>('');
  const [selectedSlot, setSelectedSlot] = useState<any>(null);
  const [garageSlots, setGarageSlots] = useState<any[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [submittingBooking, setSubmittingBooking] = useState(false);
  const [bookingSuccess, setBookingSuccess] = useState(false);

  // Active customer & vehicles resolution
  const customerId = user?.customerId || user?.id || 'c1';
  const customer: any = customers.find((c) =>
    String(c.id).toLowerCase() === String(customerId).toLowerCase() ||
    String(c._id).toLowerCase() === String(customerId).toLowerCase()
  ) || {
    id: customerId,
    _id: customerId,
    firstName: user?.name?.split(' ')[0] || 'Customer',
    lastName: user?.name?.split(' ').slice(1).join(' ') || '',
    email: user?.email || '',
    mobile: '',
  };

  const activeCustomerVehicles = useMemo(() => {
    return vehicles.filter((v) =>
      (
        (v.customerId && (
          String(v.customerId).toLowerCase() === String(customer.id).toLowerCase() ||
          String(v.customerId).toLowerCase() === String(customer._id || '').toLowerCase() ||
          String(v.customerId).toLowerCase() === String(user?.id || '').toLowerCase()
        )) ||
        (!v.customerId && user?.role === 'customer')
      ) && v.status !== 'Sold' && v.status !== 'Scrapped'
    );
  }, [vehicles, customer, user]);

  // Multi-Service Select Helpers
  const hasMot = useMemo(() => {
    return selectedServices.some((s: any) => {
      const c = (s?.category || '').toLowerCase();
      const n = (s?.name || '').toLowerCase();
      return c.includes('mot') || n.includes('mot');
    });
  }, [selectedServices]);

  const isDateOnly = !hasMot;

  // CC Tier Bracket for vehicle
  const vehicleCc = useMemo(() => {
    if (!selectedVehicle) return null;
    return selectedVehicle.engineCapacity || selectedVehicle.engineSize || null;
  }, [selectedVehicle]);

  const activeCcBracket = useMemo(() => {
    return resolveEngineBracket(vehicleCc);
  }, [vehicleCc]);

  const getRoutineServiceKey = useCallback((serviceName: string = ''): 'interim' | 'full' | 'major' | 'oilChange' | null => {
    const n = serviceName.trim().toLowerCase();
    if (n.includes('interim')) return 'interim';
    if (n.includes('major')) return 'major';
    if (n.includes('full')) return 'full';
    if (n.includes('oil')) return 'oilChange';
    return null;
  }, []);

  const hasFullOrMajorSelected = useMemo(() => {
    return selectedServices.some(s => {
      const k = getRoutineServiceKey(s?.name);
      return k === 'full' || k === 'major';
    });
  }, [selectedServices, getRoutineServiceKey]);

  // Dynamic Effective Price calculation for any service (Routine CC-tiers & Catalog/Custom CC-tiers)
  const getServiceEffectivePrice = useCallback((service: any) => {
    return resolveGarageServicePrice(service, garage?.pricing, activeCcBracket, selectedServices);
  }, [garage?.pricing, activeCcBracket, selectedServices]);

  const hasServiceCcPricing = useCallback((service: any) => {
    if (!service) return false;
    if (service?.ccPricing?.enabled) return true;
    const routineKey = getRoutineServiceKey(service?.name);
    return Boolean(routineKey && (garage?.pricing?.servicingTiers || garage?.pricing?.servicing));
  }, [garage?.pricing, getRoutineServiceKey]);

  // Mobility / Delivery option state: 'dropOff' | 'collectAndDeliver' | 'courtesyCar'
  const [selectedMobilityOption, setSelectedMobilityOption] = useState<'dropOff' | 'collectAndDeliver' | 'courtesyCar'>('dropOff');

  const deliveryFee = useMemo(() => {
    const del = garage?.pricing?.delivery;
    if (!del) return 0;
    if (selectedMobilityOption === 'collectAndDeliver' && del.collectAndDeliver?.enabled) {
      return Number(del.collectAndDeliver.price ?? 15);
    }
    if (selectedMobilityOption === 'courtesyCar' && del.courtesyCar?.enabled) {
      return Number(del.courtesyCar.price ?? 20);
    }
    return 0;
  }, [garage?.pricing, selectedMobilityOption]);

  const totalSelectedPrice = useMemo(() => {
    const servicesSum = selectedServices.reduce((sum, s) => {
      return sum + getServiceEffectivePrice(s);
    }, 0);
    return servicesSum + deliveryFee;
  }, [selectedServices, getServiceEffectivePrice, deliveryFee]);

  const totalSelectedDuration = useMemo(() => {
    return selectedServices.reduce((sum, s) => sum + (Number(s?.duration) || 45), 0);
  }, [selectedServices]);

  const selectedServiceNames = useMemo(() => {
    return selectedServices.map(s => s?.name).filter(Boolean).join(', ');
  }, [selectedServices]);

  const otherServices = useMemo(() => {
    return selectedServices.filter((s: any) => {
      const c = (s?.category || '').toLowerCase();
      const n = (s?.name || '').toLowerCase();
      return !c.includes('mot') && !n.includes('mot');
    });
  }, [selectedServices]);

  const otherServicesNames = useMemo(() => {
    return otherServices.map((s: any) => s?.name).filter(Boolean).join(', ');
  }, [otherServices]);

  const isServiceSelected = useCallback((service: any) => {
    if (!service) return false;
    const targetId = service._id || service.id;
    const targetName = (service.name || '').trim().toLowerCase();
    return selectedServices.some(s => (targetId && (s._id === targetId || s.id === targetId)) || (s.name && s.name.trim().toLowerCase() === targetName));
  }, [selectedServices]);

  const toggleSelectService = useCallback((service: any) => {
    if (!service) return;
    const targetId = service._id || service.id;
    const targetName = (service.name || '').trim().toLowerCase();
    const effectivePrice = getServiceEffectivePrice(service);

    setSelectedServices(prev => {
      const exists = prev.some(s => (targetId && (s._id === targetId || s.id === targetId)) || (s.name && s.name.trim().toLowerCase() === targetName));
      if (exists) {
        return prev.filter(s => !((targetId && (s._id === targetId || s.id === targetId)) || (s.name && s.name.trim().toLowerCase() === targetName)));
      } else {
        return [...prev, { ...service, price: effectivePrice }];
      }
    });
  }, [getServiceEffectivePrice]);

  const removeServiceFromSelection = useCallback((service: any) => {
    if (!service) return;
    const targetId = service._id || service.id;
    const targetName = (service.name || '').trim().toLowerCase();
    setSelectedServices(prev => prev.filter(s => !((targetId && (s._id === targetId || s.id === targetId)) || (s.name && s.name.trim().toLowerCase() === targetName))));
  }, []);

  const [isInfoModalVisible, setIsInfoModalVisible] = useState(false);
  const [isGalleryModalVisible, setIsGalleryModalVisible] = useState(false);
  const [selectedGalleryIndex, setSelectedGalleryIndex] = useState(0);

  // Inline Add Vehicle in Booking Modal states
  const [showAddCarForm, setShowAddCarForm] = useState(false);
  const [newRegNo, setNewRegNo] = useState('');
  const [newMake, setNewMake] = useState('');
  const [newModel, setNewModel] = useState('');
  const [newYear, setNewYear] = useState('');
  const [newExpiry, setNewExpiry] = useState('');
  const [newEngineCapacity, setNewEngineCapacity] = useState<number | undefined>(undefined);
  const [newEngineSize, setNewEngineSize] = useState<string>('');
  // Per-field errors from the last Save attempt - drives the red borders on the add-vehicle form
  const [newCarErrors, setNewCarErrors] = useState<Record<string, string>>({});
  const clearNewCarError = (field: string) =>
    setNewCarErrors(prev => (prev[field] ? { ...prev, [field]: '' } : prev));
  useEffect(() => {
    if (!showAddCarForm) setNewCarErrors({});
  }, [showAddCarForm]);
  const [isSearchingNewPlate, setIsSearchingNewPlate] = useState(false);
  const [newLookupInfo, setNewLookupInfo] = useState<string | null>(null);
  const [isAddingCar, setIsAddingCar] = useState(false);
  const [hasAutoOpened, setHasAutoOpened] = useState(false);

  // Marketplace Strategy & Concierge Helpline
  // When Concierge Mode is ON: all garages route to Call to Book.
  // When Concierge Mode is OFF: full normal booking process with live slots for all garages.
  const isConciergeBooking = Boolean(
    garage?.isConciergeMode !== undefined
      ? garage.isConciergeMode
      : garage?.bookingMode === 'CONCIERGE_CALL'
  );
  const conciergePhone = garage?.conciergePhoneNumber || garage?.phone || '9999999999';

  // Active target vehicle for this screen
  const currentTargetVehicle =
    selectedVehicle ||
    route?.params?.vehicle ||
    route?.params?.selectedVehicle ||
    (activeCustomerVehicles && activeCustomerVehicles.length > 0 ? activeCustomerVehicles[0] : null);

  const currentTargetReg = (currentTargetVehicle?.registrationNumber || '').toUpperCase().trim();

  // Booking & Call state for this specific vehicle
  const isVehicleAlreadyBooked = Boolean(
    currentTargetReg && alerts.some(a => 
      a.type === 'BOOKED' && 
      a.registrationNumber?.toUpperCase() === currentTargetReg && 
      (a.status === 'Approved' || a.status === 'In Progress' || a.status === 'InProgress')
    )
  );

  const isVehicleBookingPending = Boolean(
    currentTargetReg && alerts.some(a => 
      a.type === 'BOOKED' && 
      a.registrationNumber?.toUpperCase() === currentTargetReg && 
      a.status === 'Pending'
    )
  );

  // Persistent tracking of which vehicles have had a call inquiry initiated for this garage
  const [calledVehiclesMap, setCalledVehiclesMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const gId = String(garageId || garage?._id || garage?.id || '');
    if (gId) {
      AsyncStorage.getItem(`@called_leads_${gId}`).then((stored) => {
        if (stored) {
          try {
            setCalledVehiclesMap(JSON.parse(stored));
          } catch {}
        }
      }).catch(() => {});
    }
  }, [garageId, garage]);

  const hasVehicleBeenCalled = Boolean(currentTargetReg && calledVehiclesMap[currentTargetReg]);

  // Track which specific button initiated the call to book
  // e.g. 'concierge_banner' | 'bottom_bar' | 'info_modal' | string (serviceKey) | null
  const [callingButtonKey, setCallingButtonKey] = useState<string | null>(null);
  const isCallingToBook = Boolean(callingButtonKey);

  const getCallToBookMeta = (targetKey?: string) => {
    const isThisButtonCalling = Boolean(targetKey && callingButtonKey === targetKey);
    if (isThisButtonCalling) {
      return {
        text: 'Calling...',
        icon: null,
        loading: true,
        bg: '#10B981',
        textColor: '#FFFFFF',
        disabled: true,
      };
    }
    if (isVehicleAlreadyBooked) {
      return {
        text: 'Already Booked',
        icon: 'check-circle',
        loading: false,
        bg: isDarkMode ? '#1E293B' : '#E2E8F0',
        textColor: theme.colors.placeholder,
        disabled: true,
      };
    }
    if (isVehicleBookingPending) {
      return {
        text: 'Booking Pending',
        icon: 'clock-outline',
        loading: false,
        bg: '#F59E0B18',
        borderColor: '#F59E0B50',
        textColor: '#D97706',
        disabled: true,
      };
    }
    if (hasVehicleBeenCalled) {
      return {
        text: 'Inquiry Sent ✓',
        icon: 'phone-check',
        loading: false,
        bg: isDarkMode ? '#064E3B40' : '#ECFDF5',
        borderColor: '#10B98160',
        textColor: '#059669',
        disabled: true,
      };
    }
    return {
      text: 'Call to Book',
      icon: 'phone',
      loading: false,
      bg: '#10B981',
      textColor: '#FFFFFF',
      disabled: isCallingToBook,
    };
  };

  const handleCallToBook = async (service?: any, buttonKey: string = 'general') => {
    if (callingButtonKey) return; // Prevent spamming / multiple concurrent clicks
    setCallingButtonKey(buttonKey);

    const sName = service?.name || selectedServiceNames || 'MOT / Car Service';

    // Resolve vehicle registration & make/model reliably:
    const targetVeh = currentTargetVehicle;
    const reg = currentTargetReg;
    const makeModel = targetVeh ? `${targetVeh.make || ''} ${targetVeh.model || ''}`.trim() : '';

    const currentCustomer = customers.find(c => c.id === user?.customerId || c._id === user?.customerId);
    const custPhone = currentCustomer?.mobile || (user as any)?.mobile || (user as any)?.phone || 'Unknown';
    const custName = user?.name || (currentCustomer ? `${currentCustomer.firstName} ${currentCustomer.lastName}`.trim() : 'Customer');

    const gId = String(garage?._id || garage?.id || 'default');
    const now = Date.now();
    const lastCallTime = recentLeadCallsByGarage[gId] || 0;
    const isRecentLeadSent = (now - lastCallTime) < 15000;
    recentLeadCallsByGarage[gId] = now;

    // Save called state for this specific vehicle persistently
    if (reg) {
      setCalledVehiclesMap(prev => {
        const next = { ...prev, [reg]: true };
        const gKey = String(garageId || garage?._id || garage?.id || 'default');
        AsyncStorage.setItem(`@called_leads_${gKey}`, JSON.stringify(next)).catch(() => {});
        return next;
      });
    }

    // Asynchronously log lead to backend only if a lead was not already sent in the last 15 seconds
    if (!isRecentLeadSent) {
      try {
        await authFetch(`${BASE_URL}/leads`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customerName: custName,
            customerPhone: custPhone,
            customerEmail: user?.email || currentCustomer?.email || '',
            registrationNumber: reg,
            vehicleRegistration: reg,
            makeModel: makeModel,
            vehicleMakeModel: makeModel,
            garageId: garage?._id || garage?.id,
            garageName: garage?.name || 'Workshop',
            serviceName: sName,
            leadType: 'PHONE_CALL',
            source: 'CUSTOMER_APP',
          }),
        }).catch(() => {});
      } catch {}
    }

    const dialUrl = `tel:${conciergePhone}`;
    Linking.openURL(dialUrl).catch(() => {
      Alert.alert('Booking Helpline', `Please call our booking helpline directly: ${conciergePhone}`);
    });

    // 2.5-second lockout debounce before button can be pressed again
    setTimeout(() => {
      setCallingButtonKey(null);
    }, 2500);
  };

  // All candidate photo URLs for the garage (loadable URIs, deduped, /uploads paths resolved) - see buildGarageImageList
  const displayGarageImages = useMemo(
    () => buildGarageImageList(garage, { baseOrigin: BASE_URL.replace(/\/api\/?$/, '') }),
    [garage]
  );

  // URLs that have failed to actually load (reported by Image onError below)
  const [brokenImageUrls, setBrokenImageUrls] = useState<Set<string>>(new Set());

  // Reset known-broken URLs whenever we load a different garage
  useEffect(() => {
    setBrokenImageUrls(new Set());
  }, [garageId]);

  const handleGarageImageLoadError = useCallback((uri: string) => {
    setBrokenImageUrls(prev => (prev.has(uri) ? prev : new Set(prev).add(uri)));
  }, []);

  // Photos that are both syntactically valid and have successfully loaded - this is what gets rendered
  const validGarageImages = useMemo(
    () => excludeBrokenImages(displayGarageImages, brokenImageUrls),
    [displayGarageImages, brokenImageUrls]
  );

  // Probe remote photos up front so unavailable ones are dropped (and the photo count is right)
  // before the user ever sees their thumbnail or slide, not only once an <Image> happens to render them
  useEffect(() => {
    let cancelled = false;
    displayGarageImages
      .filter(uri => /^https?:\/\//i.test(uri))
      .forEach(uri => {
        Image.prefetch(uri)
          .then(ok => {
            if (!ok && !cancelled) handleGarageImageLoadError(uri);
          })
          .catch(() => {
            if (!cancelled) handleGarageImageLoadError(uri);
          });
      });
    return () => {
      cancelled = true;
    };
  }, [displayGarageImages, handleGarageImageLoadError]);

  // Index/counter/arrows for the full-screen gallery, clamped at render time so removing a photo never leaves a blank slide
  const gallery = getGalleryViewState(validGarageImages, selectedGalleryIndex);

  // Keep the stored index in sync as the valid image list shrinks (e.g. an image fails to load)
  useEffect(() => {
    if (gallery.index !== selectedGalleryIndex) setSelectedGalleryIndex(gallery.index);
  }, [gallery.index, selectedGalleryIndex]);

  const isVerified = Boolean(
    garage?.isFullyVerified ??
    (garage?.profileCompletion?.percent === 100 &&
      (garage?.verificationStatus === 'Verified' ||
        (Array.isArray(garage?.verificationDocuments) &&
          garage.verificationDocuments.length > 0 &&
          garage.verificationDocuments.every((d: any) => d.status === 'Verified'))))
  );

  const fetchGarageDetails = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await authFetch(`${BASE_URL}/garages/${garageId}`, {
        headers: {},
      });
      if (!response.ok) {
        throw new Error('Failed to load garage details.');
      }
      const data = await response.json();
      let services = Array.isArray(data.services) && data.services.length > 0 ? data.services : [];
      if (services.length === 0) {
        try {
          const sRes = await authFetch(`${BASE_URL}/garages/${garageId}/services`, {
            headers: {},
          });
          if (sRes.ok) {
            const sData = await sRes.json();
            if (Array.isArray(sData.services) && sData.services.length > 0) {
              services = sData.services;
            }
          }
        } catch (e) {
          console.warn('Fallback garage services fetch failed:', e);
        }
      }
      let pricing = data.pricing;
      if (!pricing) {
        try {
          pricing = await fetchGaragePricing(garageId);
        } catch (pe) {
          // ignore
        }
      }
      setGarage({ ...data, services, pricing });
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Could not connect to server.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchGarageDetails();
  }, [garageId, token]);

  const getDaysUntilExpiry = (expiryDateStr?: string) => {
    if (!expiryDateStr) return -1;
    const expiryDate = new Date(expiryDateStr);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diffTime = expiryDate.getTime() - today.getTime();
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  };

  useEffect(() => {
    if (!selectedVehicle) {
      if (route?.params?.vehicle) {
        setSelectedVehicle(route.params.vehicle);
      } else if (activeCustomerVehicles.length > 0) {
        // Automatically pre-select the first vehicle that is fully eligible
        const eligibleVeh = activeCustomerVehicles.find(v => {
          const days = getDaysUntilExpiry(v.motExpiryDate);
          const isPending = v.status === 'Pending' || v.status === 'Rejected';
          const hasBooking = alerts.some(a => 
            a.type === 'BOOKED' && 
            a.registrationNumber?.toUpperCase() === v.registrationNumber?.toUpperCase() && 
            (a.status === 'Pending' || a.status === 'Approved' || a.status === 'In Progress' || a.status === 'InProgress')
          );
          return days <= 30 && !isPending && !hasBooking;
        });
        setSelectedVehicle(eligibleVeh || activeCustomerVehicles[0]);
      }
    }
  }, [route?.params?.vehicle, activeCustomerVehicles, selectedVehicle, alerts]);

  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  const formatLocalDate = (d: Date) => {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  };

  const getDaysInMonth = (year: number, month: number) => {
    const date = new Date(year, month, 1);
    const days: (Date | null)[] = [];
    const firstDayIndex = date.getDay(); // 0 = Sun, 6 = Sat
    
    // Empty slots before 1st of month
    for (let i = 0; i < firstDayIndex; i++) {
      days.push(null);
    }
    
    const lastDay = new Date(year, month + 1, 0).getDate();
    for (let d = 1; d <= lastDay; d++) {
      days.push(new Date(year, month, d));
    }
    
    return days;
  };

  const isDateSelectable = useCallback((date: Date | null) => {
    if (!date) return false;
    const currentToday = new Date();
    currentToday.setHours(0, 0, 0, 0);

    const d = new Date(date);
    d.setHours(0, 0, 0, 0);

    // Never allow past days
    if (d < currentToday) return false;

    // Working days check according to garage workingDays
    const workingDays = garage?.workingDays || ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const daysMap = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const dayName = daysMap[d.getDay()];
    const isWorkingDay = workingDays.some((w: string) => w.toLowerCase() === dayName.toLowerCase());
    if (!isWorkingDay) return false;

    // DVSA 30-day pre-booking rule check
    if (selectedVehicle?.motExpiryDate) {
      const expDate = new Date(selectedVehicle.motExpiryDate);
      expDate.setHours(0, 0, 0, 0);
      const daysLeft = Math.ceil((expDate.getTime() - currentToday.getTime()) / (1000 * 60 * 60 * 24));

      if (daysLeft > 30) {
        // Only allow dates within the 30-day window leading up to expiry
        const windowStart = new Date(expDate);
        windowStart.setDate(windowStart.getDate() - 30);
        windowStart.setHours(0, 0, 0, 0);

        if (d < windowStart || d > expDate) {
          return false;
        }
      }
    }

    return true;
  }, [garage?.workingDays, selectedVehicle]);

  const getFirstSelectableDate = useCallback((forVehicle?: any) => {
    const veh = forVehicle !== undefined ? forVehicle : selectedVehicle;
    const currentToday = new Date();
    currentToday.setHours(0, 0, 0, 0);

    const workingDays = garage?.workingDays || ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const daysMap = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    let start = new Date(currentToday);
    if (veh?.motExpiryDate) {
      const expDate = new Date(veh.motExpiryDate);
      expDate.setHours(0, 0, 0, 0);
      const daysLeft = Math.ceil((expDate.getTime() - currentToday.getTime()) / (1000 * 60 * 60 * 24));
      if (daysLeft > 30) {
        const windowStart = new Date(expDate);
        windowStart.setDate(windowStart.getDate() - 30);
        windowStart.setHours(0, 0, 0, 0);
        if (windowStart > start) {
          start = windowStart;
        }
      }
    }

    // Scan up to 90 days ahead for the first valid working day
    for (let i = 0; i < 90; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const dayName = daysMap[d.getDay()];
      const isWorkingDay = workingDays.some((w: string) => w.toLowerCase() === dayName.toLowerCase());
      if (isWorkingDay) {
        return d;
      }
    }
    return currentToday;
  }, [garage?.workingDays, selectedVehicle]);

  const handlePrevMonth = () => {
    const prev = new Date(currentViewDate.getFullYear(), currentViewDate.getMonth() - 1, 1);
    const now = new Date();
    const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    if (prev < currentMonthStart) {
      return;
    }
    setCurrentViewDate(prev);
  };

  const handleNextMonth = () => {
    const next = new Date(currentViewDate.getFullYear(), currentViewDate.getMonth() + 1, 1);
    setCurrentViewDate(next);
  };

  const isPrevMonthDisabled = useMemo(() => {
    const now = new Date();
    return currentViewDate.getFullYear() === now.getFullYear() && currentViewDate.getMonth() <= now.getMonth();
  }, [currentViewDate]);

  const calendarDays = useMemo(() => {
    return getDaysInMonth(currentViewDate.getFullYear(), currentViewDate.getMonth());
  }, [currentViewDate]);

  // Fetch live 45-min slots for selected date
  const fetchSlotsForDate = useCallback(async (dateStr: string) => {
    const targetId = garage?.id || garage?._id || garageId;
    if (!targetId || !dateStr) return;
    setLoadingSlots(true);
    try {
      const res = await authFetch(`${BASE_URL}/garages/${targetId}/slots?date=${dateStr}`, {
        headers: {}
      });
      if (res.ok) {
        const data = await res.json();
        setGarageSlots(data.slots || []);
      } else {
        setGarageSlots([]);
      }
    } catch (e) {
      console.error('Error fetching garage slots:', e);
      setGarageSlots([]);
    } finally {
      setLoadingSlots(false);
    }
  }, [garage, garageId, token]);

  // Sync selectedDate and currentViewDate if selectedVehicle changes or date becomes invalid
  useEffect(() => {
    if (selectedVehicle) {
      const firstValid = getFirstSelectableDate(selectedVehicle);
      const firstValidStr = formatLocalDate(firstValid);
      if (selectedDate) {
        const parts = selectedDate.split('-').map(Number);
        if (parts.length === 3) {
          const curDate = new Date(parts[0], parts[1] - 1, parts[2]);
          if (!isDateSelectable(curDate)) {
            setSelectedDate(firstValidStr);
            setCurrentViewDate(new Date(firstValid.getFullYear(), firstValid.getMonth(), 1));
          }
        } else {
          setSelectedDate(firstValidStr);
          setCurrentViewDate(new Date(firstValid.getFullYear(), firstValid.getMonth(), 1));
        }
      } else {
        setSelectedDate(firstValidStr);
        setCurrentViewDate(new Date(firstValid.getFullYear(), firstValid.getMonth(), 1));
      }
    }
  }, [selectedVehicle, isDateSelectable, getFirstSelectableDate, selectedDate]);

  useEffect(() => {
    if (selectedDate && isBookingModalVisible) {
      fetchSlotsForDate(selectedDate);
    }
  }, [selectedDate, isBookingModalVisible, fetchSlotsForDate]);

  const isTimeSlotPassed = (slotTimeStr: string, dateStr: string) => {
    const today = new Date();
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, '0');
    const d = String(today.getDate()).padStart(2, '0');
    const todayISO = `${y}-${m}-${d}`;
    if (dateStr !== todayISO) return false;

    const currentHour = today.getHours();
    const currentMin = today.getMinutes();

    const match24 = slotTimeStr.match(/^(\d{1,2}):(\d{2})/);
    if (match24) {
      const hour = parseInt(match24[1], 10);
      const min = parseInt(match24[2], 10);
      return currentHour > hour || (currentHour === hour && currentMin >= min);
    }
    return false;
  };

  const freeSlots = useMemo(() => {
    return garageSlots.filter((s: any) => {
      if (s.isBlocked) return false;
      if (s.status === 'Full' || (s.availableCount !== undefined && s.availableCount <= 0)) return false;
      if (isTimeSlotPassed(s.time, selectedDate)) return false;
      return true;
    });
  }, [garageSlots, selectedDate]);

  useEffect(() => {
    if (freeSlots.length > 0) {
      if (!selectedSlot || !freeSlots.some((s: any) => s.time === selectedSlot.time)) {
        setSelectedSlot(freeSlots[0]);
        setSelectedTime(freeSlots[0].time);
      }
    } else {
      setSelectedSlot(null);
      setSelectedTime('');
    }
  }, [freeSlots]);

  const formatDateInput = (text: string) => {
    const cleaned = text.replace(/[^0-9]/g, '');
    let formatted = cleaned;
    if (cleaned.length > 4 && cleaned.length <= 6) {
      formatted = `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
    } else if (cleaned.length > 6) {
      formatted = `${cleaned.slice(0, 4)}-${cleaned.slice(4, 6)}-${cleaned.slice(6, 8)}`;
    }
    return formatted;
  };

  const handleLookupNewPlate = async () => {
    const vrnClean = newRegNo.trim().toUpperCase().replace(/\s+/g, '');
    if (!vrnClean) {
      Alert.alert('Registration Required', 'Please enter a vehicle registration number to look up.');
      return;
    }

    setIsSearchingNewPlate(true);
    setNewLookupInfo(null);

    try {
      const res = await lookupVehicle(vrnClean);
      if (res && res.found && res.vehicle) {
        const v = res.vehicle;
        setNewMake(v.make || '');
        setNewModel(v.model || '');
        setNewYear(v.year ? String(v.year) : '');
        setNewExpiry(v.motExpiryDate || '');
        const cap = v.engineCapacity ? Number(v.engineCapacity) : (v.engineSize ? (parseInt(String(v.engineSize).replace(/\D/g, ''), 10) || undefined) : undefined);
        setNewEngineCapacity(cap);
        setNewEngineSize(v.engineSize || (cap ? `${cap}cc` : ''));
        const infoStr = `${v.make} ${v.model}${v.year ? ` (${v.year})` : ''}`;
        setNewLookupInfo(infoStr);
        setNewCarErrors({});

        Toast.show({
          type: 'success',
          text1: 'Vehicle Found on DVSA',
          text2: `${v.make} ${v.model} details autofilled!`,
        });
      } else {
        Alert.alert(
          'Vehicle Not Found',
          `No vehicle details found for "${newRegNo.trim().toUpperCase()}" in DVSA records.\n\nPlease enter the vehicle details manually.`
        );
      }
    } catch (err: any) {
      console.error('[GarageDetailScreen] lookup error:', err);
      const isBusy = err.isBusy || (err.message && (
        err.message.toLowerCase().includes('busy') ||
        err.message.toLowerCase().includes('taking too long')
      ));
      if (isBusy) {
        Alert.alert(
          'Government API Busy',
          'Government DVSA API is busy, please check again.'
        );
      } else {
        Alert.alert(
          'Vehicle Not Found',
          'Vehicle details not found. Please check the registration plate and try again.'
        );
      }
    } finally {
      setIsSearchingNewPlate(false);
    }
  };

  const handleSaveNewCar = async () => {
    // Field-by-field validation: names only the fields that are actually missing or invalid
    const vehicleCheck = validateNewVehicleForm({
      registration: newRegNo,
      make: newMake,
      model: newModel,
      year: newYear,
      motExpiry: newExpiry,
    });
    if (!vehicleCheck.isValid) {
      setNewCarErrors(vehicleCheck.errors);
      Alert.alert(vehicleCheck.title, vehicleCheck.message);
      return;
    }

    setNewCarErrors({});

    const {
      registration: regClean,
      make: makeClean,
      model: modelClean,
      year: yearClean,
      motExpiry: expiryClean,
    } = vehicleCheck.values;

    if (!token || !token.trim()) {
      Alert.alert(
        'Sign In Required',
        'Please sign in to your account to add this vehicle.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Sign In', onPress: () => navigation.navigate('Login') },
        ]
      );
      return;
    }

    setIsAddingCar(true);
    try {
      const targetCustId = customer.id || customer._id || user?.customerId || user?.id;
      const createdVeh = await addVehicle({
        customerId: targetCustId,
        registrationNumber: regClean,
        make: makeClean,
        model: modelClean,
        year: yearClean,
        motExpiryDate: expiryClean,
        engineCapacity: newEngineCapacity,
        engineSize: newEngineSize,
        status: 'Active',
      });

      await addAudit(
        'New Vehicle Registered',
        `${customer.firstName} ${customer.lastName} registered ${makeClean} ${modelClean} (${regClean}) during booking`
      );

      const targetObj = createdVeh || {
        id: `veh_${Date.now()}`,
        _id: `veh_${Date.now()}`,
        customerId: targetCustId,
        registrationNumber: regClean,
        make: makeClean,
        model: modelClean,
        year: yearClean,
        motExpiryDate: expiryClean,
        engineCapacity: newEngineCapacity,
        engineSize: newEngineSize,
        status: 'Active',
      };

      setSelectedVehicle(targetObj);
      setShowAddCarForm(false);
      setNewRegNo('');
      setNewMake('');
      setNewModel('');
      setNewYear('');
      setNewExpiry('');
      setNewEngineCapacity(undefined);
      setNewEngineSize('');
      setNewLookupInfo(null);

      Toast.show({
        type: 'success',
        text1: 'Vehicle Added & Selected!',
        text2: `${regClean} is now selected for this booking.`,
      });
    } catch (err: any) {
      console.error('Failed to add vehicle in booking flow:', err);
      const isAuthError = !token || (err?.message && (
        err.message.toLowerCase().includes('token') ||
        err.message.toLowerCase().includes('sign in') ||
        err.message.toLowerCase().includes('unauthorized') ||
        err.message.toLowerCase().includes('auth')
      ));
      if (isAuthError) {
        Alert.alert(
          'Sign In Required',
          'Please sign in to your account to add this vehicle.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Sign In', onPress: () => navigation.navigate('Login') },
          ]
        );
      } else {
        Alert.alert('Registration Failed', err.message || 'Could not add vehicle. Please check the details and try again.');
      }
    } finally {
      setIsAddingCar(false);
    }
  };

  const handleOpenBookingModal = (service?: any, explicitServices?: any[]) => {
    if (isConciergeBooking) {
      return; // In Concierge mode, phone calls must only be initiated by explicit user tap
    }

    const isUserLoggedIn = Boolean(token && String(token).trim().length > 0 && user);
    if (!isUserLoggedIn) {
      setIsLoginModalVisible(true);
      return;
    }

    if (explicitServices && Array.isArray(explicitServices) && explicitServices.length > 0) {
      // Deduplicate explicit services by id/name to avoid double entries
      const seen = new Set<string>();
      const uniqueExplicit = explicitServices.filter((s: any) => {
        if (!s) return false;
        const key = (s._id || s.id || (s.name || '').trim().toLowerCase()).toString();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      setSelectedServices(uniqueExplicit);
    } else if (service) {
      const targetId = service._id || service.id;
      const targetName = (service.name || '').trim().toLowerCase();
      setSelectedServices(prev => {
        const exists = prev.some(s =>
          (targetId && (s._id === targetId || s.id === targetId)) ||
          (targetName && s.name && s.name.trim().toLowerCase() === targetName)
        );
        if (exists) {
          return prev;
        }
        return [...prev, service];
      });
    } else if (allActiveServices.length > 0) {
      setSelectedServices(prev => {
        if (prev.length > 0) return prev;
        return [allActiveServices[0]];
      });
    }

    setBookingSuccess(false);
    setIsBookingModalVisible(true);

    let targetVehicle = selectedVehicle;
    if (activeCustomerVehicles.length === 0) {
      setShowAddCarForm(true);
    } else if (!selectedVehicle) {
      const eligibleVeh = activeCustomerVehicles.find(v => {
        const days = getDaysUntilExpiry(v.motExpiryDate);
        const isPending = v.status === 'Pending' || v.status === 'Rejected';
        const hasBooking = alerts.some(a => 
          a.type === 'BOOKED' && 
          a.registrationNumber?.toUpperCase() === v.registrationNumber?.toUpperCase() && 
          (a.status === 'Pending' || a.status === 'Approved' || a.status === 'In Progress' || a.status === 'InProgress')
        );
        return days <= 30 && !isPending && !hasBooking;
      });
      targetVehicle = eligibleVeh || activeCustomerVehicles[0];
      setSelectedVehicle(targetVehicle);
    }

    const firstValid = getFirstSelectableDate(targetVehicle);
    const firstDate = formatLocalDate(firstValid);
    if (firstDate) {
      setSelectedDate(firstDate);
      setCurrentViewDate(new Date(firstValid.getFullYear(), firstValid.getMonth(), 1));
      fetchSlotsForDate(firstDate);
    }
  };

  const handleConfirmBooking = async () => {
    const isUserLoggedIn = Boolean(token && String(token).trim().length > 0 && user);
    if (!isUserLoggedIn) {
      setIsBookingModalVisible(false);
      setIsLoginModalVisible(true);
      return;
    }

    if (selectedServices.length === 0) {
      Alert.alert('No Services Selected', 'Please select at least one service to book.');
      return;
    }

    if (!selectedVehicle) {
      Alert.alert('Error', 'Please select a vehicle to book.');
      return;
    }

    if (selectedVehicle.status === 'Pending') {
      Alert.alert(
        'Registration Pending Approval',
        `The registration for ${selectedVehicle.registrationNumber} is currently pending approval by garage staff. You can book once it is verified.`
      );
      return;
    }

    if (selectedVehicle.status === 'Rejected') {
      Alert.alert(
        'Vehicle Registration Rejected',
        `The registration for ${selectedVehicle.registrationNumber} was rejected by garage staff.`
      );
      return;
    }

    const pendingBooking = alerts.find(a => 
      a.type === 'BOOKED' && 
      a.registrationNumber?.toUpperCase() === selectedVehicle.registrationNumber?.toUpperCase() &&
      a.status === 'Pending'
    );
    if (pendingBooking) {
      Alert.alert(
        'Booking Pending Approval',
        `An appointment request for ${selectedVehicle.registrationNumber} is already awaiting confirmation by garage staff.`
      );
      return;
    }

    const activeBooking = alerts.find(a => 
      a.type === 'BOOKED' && 
      a.registrationNumber?.toUpperCase() === selectedVehicle.registrationNumber?.toUpperCase() &&
      (a.status === 'Approved' || a.status === 'In Progress' || a.status === 'InProgress')
    );
    if (activeBooking) {
      Alert.alert(
        'Vehicle Already Booked',
        `${selectedVehicle.registrationNumber} already has an active booking.`
      );
      return;
    }

    const daysLeft = getDaysUntilExpiry(selectedVehicle.motExpiryDate);
    // If vehicle is in pre-booking mode (>30 days away) and booking contains MOT, ensure booking date is within the 30-day window before expiry
    if (hasMot && daysLeft > 30) {
      const expDate = new Date(selectedVehicle.motExpiryDate);
      const minDate = new Date(expDate);
      minDate.setDate(minDate.getDate() - 30);
      minDate.setHours(0, 0, 0, 0);
      const selD = new Date(selectedDate);
      selD.setHours(0, 0, 0, 0);
      if (selD < minDate) {
        Alert.alert(
          'Pre-Booking Window',
          `Under DVSA rules, MOT pre-booking slots must be within 30 days of your expiry date (${formatDisplayDate(selectedVehicle.motExpiryDate)}).\nPlease select an appointment date on or after ${formatDisplayDate(minDate.toISOString())}.`
        );
        return;
      }
    }

    if (!selectedDate) {
      Alert.alert('Error', 'Please select an appointment date.');
      return;
    }

    if (hasMot && !selectedTime) {
      Alert.alert('Error', 'Please select an available test slot.');
      return;
    }

    setSubmittingBooking(true);
    try {
      const targetGarageId = garage.id || garage._id || garageId;
      const targetPrice = isNaN(totalSelectedPrice) || totalSelectedPrice < 0 ? 0 : totalSelectedPrice;
      const targetDuration = isNaN(totalSelectedDuration) || totalSelectedDuration <= 0 ? 45 : totalSelectedDuration;
      const targetSlotTime = hasMot ? (selectedSlot?.time || selectedTime) : 'Full Day Drop-off';

      const targetCustId = customer.id || customer._id || user?.customerId || user?.id;

      await addAlert({
        type: 'BOOKED',
        customerName: `${customer.firstName} ${customer.lastName}`.trim() || user?.name || 'Customer',
        customerId: targetCustId,
        customerEmail: customer.email || user?.email || '',
        customerMobile: customer.mobile || '',
        garageId: targetGarageId,
        serviceName: selectedServiceNames,
        services: selectedServices.map((s: any) => {
          const eff = getServiceEffectivePrice(s);
          return {
            name: s.name,
            category: s.category || 'Servicing',
            price: isNaN(eff) || eff < 0 ? 0 : eff,
            duration: Number(s.duration) || 45,
          };
        }),
        hasMot,
        isDateOnly: !hasMot,
        price: targetPrice,
        duration: targetDuration,
        slotTime: targetSlotTime,
        slotNumber: hasMot ? selectedSlot?.slotNumber : undefined,
        registrationNumber: selectedVehicle.registrationNumber,
        makeModel: `${selectedVehicle.make} ${selectedVehicle.model}${activeCcBracket ? ` [${activeCcBracket}]` : ''} - ${hasMot ? `Slot: ${targetSlotTime}` : 'Workshop Drop-off'}${otherServicesNames ? ` & Service: ${otherServicesNames}` : ''} | Mobility: ${selectedMobilityOption === 'collectAndDeliver' ? `Collect & Deliver (+£${deliveryFee})` : selectedMobilityOption === 'courtesyCar' ? `Courtesy Car (+£${deliveryFee})` : 'Drop-off (Free)'}`,
        mobilityOption: selectedMobilityOption,
        deliveryFee,
        engineBracket: activeCcBracket,
        engineCapacity: vehicleCc,
        status: 'Pending',
        date: selectedDate,
      });

      await addAudit(
        hasMot ? 'MOT & Service Booking Requested' : 'Workshop Service Booking Requested',
        `${customer.firstName} ${customer.lastName} requested ${selectedServiceNames} for ${selectedVehicle.make} ${selectedVehicle.model} (${selectedVehicle.registrationNumber}) at ${garage.name} on ${selectedDate} (${hasMot ? `Slot: ${targetSlotTime}` : 'Workshop Drop-off'})`
      );

      setSubmittingBooking(false);
      setBookingSuccess(true);
      refreshData();

      Toast.show({
        type: 'success',
        text1: 'Booking Requested!',
        text2: hasMot 
          ? `Appointment slot requested for ${selectedDate} at ${targetSlotTime}`
          : `Workshop drop-off requested for ${selectedDate}`,
      });
    } catch (err: any) {
      setSubmittingBooking(false);
      console.error('Booking confirmation failed:', err);
      Alert.alert('Booking Error', err.message || 'Could not confirm booking. Please try again.');
    }
  };

  const formatDisplayDate = (dateStr: string) => {
    if (!dateStr) return '';
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      return `${parseInt(parts[2], 10)} ${months[parseInt(parts[1], 10) - 1]} ${parts[0]}`;
    }
    return dateStr;
  };

  useEffect(() => {
    if ((!serviceCategories || serviceCategories.length === 0) && fetchServiceCategories) {
      fetchServiceCategories().catch(() => {});
    }
  }, [serviceCategories, fetchServiceCategories]);

  // Helper for category badge icons and colors linked to Super Admin custom categories
  const getCategoryMeta = useCallback((category: string = '', name: string = '') => {
    const catClean = (category || '').trim().toLowerCase();
    const nameClean = (name || '').trim().toLowerCase();

    // 1. Match with Super Admin configured category
    const matched = (serviceCategories || []).find((c: any) => {
      const cName = (c.name || '').trim().toLowerCase();
      return (cName && catClean === cName) || (cName && nameClean === cName);
    });

    if (matched) {
      const icon = matched.icon || 'wrench';
      const color = matched.iconColor || theme.colors.primary;
      const bg = matched.iconBg || (color ? color + '18' : '#1677FF18');
      return {
        icon,
        theme: { bg, text: color, border: color + '40' },
      };
    }

    // 2. Intelligent keyword fallback for custom or unlinked services
    const c = (category + ' ' + name).toLowerCase();
    let icon = 'car-wrench';
    let themeObj = { bg: theme.colors.secondary + '15', text: theme.colors.secondary, border: theme.colors.secondary + '40' };

    if (c.includes('mot')) {
      icon = 'shield-check';
      themeObj = { bg: '#10B98115', text: '#10B981', border: '#10B98140' };
    } else if (c.includes('brake') || c.includes('pad') || c.includes('disc')) {
      icon = 'car-brake-alert';
      themeObj = { bg: '#EF444415', text: '#EF4444', border: '#EF444440' };
    } else if (c.includes('diag') || c.includes('scan') || c.includes('code') || c.includes('engine management')) {
      icon = 'engine';
      themeObj = { bg: '#8B5CF615', text: '#8B5CF6', border: '#8B5CF640' };
    } else if (c.includes('air con') || c.includes('ac ') || c.includes('regas') || c.includes('climate')) {
      icon = 'snowflake';
      themeObj = { bg: '#06B6D415', text: '#06B6D4', border: '#06B6D440' };
    } else if (c.includes('oil') || c.includes('filter') || c.includes('fluid')) {
      icon = 'oil';
      themeObj = { bg: '#F59E0B15', text: '#F59E0B', border: '#F59E0B40' };
    } else if (c.includes('tyre') || c.includes('wheel') || c.includes('tracking')) {
      icon = 'tire';
      themeObj = { bg: '#F59E0B15', text: '#F59E0B', border: '#F59E0B40' };
    } else if (c.includes('exhaust') || c.includes('dpf') || c.includes('emission')) {
      icon = 'pipe';
      themeObj = { bg: '#6366F115', text: '#6366F1', border: '#6366F140' };
    } else if (c.includes('battery') || c.includes('electric')) {
      icon = 'car-battery';
      themeObj = { bg: '#EAB30815', text: '#EAB308', border: '#EAB30840' };
    } else if (c.includes('repair') || c.includes('clutch') || c.includes('suspension')) {
      icon = 'wrench';
      themeObj = { bg: '#EC489915', text: '#EC4899', border: '#EC489940' };
    }

    return { icon, theme: themeObj };
  }, [serviceCategories, theme]);

  const getCategoryIcon = (category: string = '', name: string = '') => {
    return getCategoryMeta(category, name).icon;
  };

  const getCategoryTheme = (category: string = '', name: string = '') => {
    return getCategoryMeta(category, name).theme;
  };

  // Target service selected from Home / GarageList
  const targetServiceQuery = route?.params?.serviceName || route?.params?.serviceFilter || route?.params?.serviceTitle || '';

  // Build active garage services exclusively from live garage API data (services + pricing)
  const allActiveServices = useMemo(() => {
    return buildGarageServicesFromApi(garage);
  }, [garage]);

  const unselectedServices = useMemo(() => {
    return allActiveServices.filter((s: any) => !isServiceSelected(s));
  }, [allActiveServices, isServiceSelected]);

  // Display services, placing targeted service from navigation on top
  const displayServices = useMemo(() => {
    let list = [...allActiveServices];
    if (targetServiceQuery) {
      list.sort((a: any, b: any) => {
        const aMatch = isServiceMatch(a, targetServiceQuery) ? 1 : 0;
        const bMatch = isServiceMatch(b, targetServiceQuery) ? 1 : 0;
        return bMatch - aMatch;
      });
    }
    return list;
  }, [allActiveServices, targetServiceQuery]);

  // Flow B Support: Auto-open booking modal if arriving with autoOpenBooking param
  useEffect(() => {
    if (isConciergeBooking) return; // In Concierge mode, viewing a garage must never auto-dial or auto-create leads
    if (garage && route?.params?.autoOpenBooking && !hasAutoOpened && allActiveServices.length > 0) {
      setHasAutoOpened(true);
      const targetQuery = route?.params?.serviceName || route?.params?.serviceFilter || '';
      const targetFilters: string[] = (route?.params?.serviceFilters && Array.isArray(route?.params?.serviceFilters))
        ? route.params.serviceFilters
        : targetQuery ? [targetQuery] : [];

      let matchedServices: any[] = [];
      if (targetFilters.length > 0) {
        // Pick AT MOST ONE best matching service per filter category (prevents selecting Class 4 + Class 7 MOT together)
        matchedServices = targetFilters
          .map((tf: string) => allActiveServices.find((s: any) => isServiceMatch(s, tf)))
          .filter(Boolean);
      }
      if (matchedServices.length === 0 && targetQuery) {
        const single = allActiveServices.find((s: any) => isServiceMatch(s, targetQuery));
        if (single) matchedServices = [single];
      }
      if (matchedServices.length === 0) {
        matchedServices = [allActiveServices[0]];
      }

      // Deduplicate matched services by id/name
      const seen = new Set<string>();
      matchedServices = matchedServices.filter((s: any) => {
        if (!s) return false;
        const key = (s._id || s.id || (s.name || '').trim().toLowerCase()).toString();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      setSelectedServices(matchedServices);
      handleOpenBookingModal(undefined, matchedServices);
    }
  }, [garage, route?.params?.autoOpenBooking, route?.params?.serviceName, route?.params?.serviceFilter, route?.params?.serviceFilters, hasAutoOpened, allActiveServices]);

  // Pre-select matching services if arriving with service filters without autoOpen
  useEffect(() => {
    if (garage && allActiveServices.length > 0 && selectedServices.length === 0 && !route?.params?.autoOpenBooking) {
      const targetFilters: string[] = (route?.params?.serviceFilters && Array.isArray(route?.params?.serviceFilters))
        ? route.params.serviceFilters
        : (route?.params?.serviceFilter ? [route.params.serviceFilter] : []);
      if (targetFilters.length > 0) {
        let matched = targetFilters
          .map((tf: string) => allActiveServices.find((s: any) => isServiceMatch(s, tf)))
          .filter(Boolean);
        
        // Deduplicate
        const seen = new Set<string>();
        matched = matched.filter((s: any) => {
          if (!s) return false;
          const key = (s._id || s.id || (s.name || '').trim().toLowerCase()).toString();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });

        if (matched.length > 0) {
          setSelectedServices(matched);
        }
      }
    }
  }, [garage, allActiveServices, route?.params?.serviceFilters, route?.params?.serviceFilter, route?.params?.autoOpenBooking]);

  if (loading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: theme.colors.background }]}>
        <View style={[styles.topHeaderBar, { backgroundColor: theme.colors.card, borderBottomColor: theme.colors.border }]}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.headerBackBtn} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <MaterialCommunityIcons name="arrow-left" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={[styles.topHeaderTitle, { color: theme.colors.text }]} numberOfLines={1}>Loading Garage...</Text>
          <View style={{ width: 36 }} />
        </View>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <ActivityIndicator size="large" color={theme.colors.primary} />
          <Text style={{ marginTop: 12, color: theme.colors.text, fontFamily: fonts.medium }}>Loading garage details...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (error || !garage) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: theme.colors.background }]}>
        <View style={[styles.topHeaderBar, { backgroundColor: theme.colors.card, borderBottomColor: theme.colors.border }]}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.headerBackBtn} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <MaterialCommunityIcons name="arrow-left" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={[styles.topHeaderTitle, { color: theme.colors.text }]} numberOfLines={1}>Garage Details</Text>
          <View style={{ width: 36 }} />
        </View>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
          <MaterialCommunityIcons name="alert-circle-outline" size={48} color={theme.colors.error} />
          <Text style={{ marginTop: 12, fontSize: 16, color: theme.colors.text, textAlign: 'center', fontFamily: fonts.semiBold }}>
            {error || 'Garage details not found.'}
          </Text>
          <TouchableOpacity style={[styles.retryButton, { backgroundColor: theme.colors.primary }]} onPress={fetchGarageDetails}>
            <Text style={{ color: '#FFFFFF', fontFamily: fonts.bold }}>Retry</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      {/* 1. Top Header Bar: Garage Name as title & Info Icon */}
      <SafeAreaView edges={['top']} style={{ backgroundColor: theme.colors.card }}>
        <View style={[styles.topHeaderBar, { backgroundColor: theme.colors.card, borderBottomColor: theme.colors.border }]}>
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            style={styles.headerBackBtn}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <MaterialCommunityIcons name="arrow-left" size={24} color={theme.colors.text} />
          </TouchableOpacity>

          <Text style={[styles.topHeaderTitle, { color: theme.colors.text }]} numberOfLines={1}>
            {garage?.name || 'Garage Profile'}
          </Text>

          <TouchableOpacity
            onPress={() => setIsInfoModalVisible(true)}
            style={styles.headerInfoBtn}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <MaterialCommunityIcons name="information-outline" size={24} color={theme.colors.primary} />
          </TouchableOpacity>
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Horizontal Padded Content Container */}
        <View style={styles.contentContainer}>
          {/* Central Concierge Booking Helpline Banner */}
          {isConciergeBooking && (
            <View style={[styles.conciergeBanner, { backgroundColor: '#10B98115', borderColor: '#10B98150' }]}>
              <MaterialCommunityIcons name="phone-in-talk" size={24} color="#10B981" style={{ marginRight: 10 }} />
              <View style={{ flex: 1, paddingRight: 6 }}>
                <Text style={[styles.conciergeBannerTitle, { color: '#065F46' }]}>
                  Central Phone Booking Active
                </Text>
                <Text style={[styles.conciergeBannerSubtitle, { color: '#047857' }]}>
                  Call our manager helpline at <Text style={{ fontFamily: fonts.bold }}>{conciergePhone}</Text> to secure your appointment at this workshop.
                </Text>
              </View>
              <TouchableOpacity
                style={[
                  styles.conciergeCallPill,
                  {
                    backgroundColor: hasVehicleBeenCalled ? (isDarkMode ? '#064E3B40' : '#ECFDF5') : '#10B981',
                    borderColor: hasVehicleBeenCalled ? '#10B98160' : undefined,
                    borderWidth: hasVehicleBeenCalled ? 1 : 0,
                    opacity: isCallingToBook ? 0.7 : 1,
                  },
                ]}
                onPress={() => {
                  if (hasVehicleBeenCalled) {
                    const dialUrl = `tel:${conciergePhone}`;
                    Linking.openURL(dialUrl).catch(() => {
                      Alert.alert('Booking Helpline', `Please call our booking helpline directly: ${conciergePhone}`);
                    });
                  } else {
                    handleCallToBook(undefined, 'concierge_banner');
                  }
                }}
                disabled={isCallingToBook}
                activeOpacity={0.85}
              >
                {callingButtonKey === 'concierge_banner' ? (
                  <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: 4 }} />
                ) : (
                  <MaterialCommunityIcons
                    name={hasVehicleBeenCalled ? 'phone-check' : 'phone'}
                    size={13}
                    color={hasVehicleBeenCalled ? '#059669' : '#FFFFFF'}
                    style={{ marginRight: 4 }}
                  />
                )}
                <Text style={[styles.conciergeCallPillText, hasVehicleBeenCalled && { color: '#059669' }]}>
                  {callingButtonKey === 'concierge_banner' ? 'Calling...' : hasVehicleBeenCalled ? 'Called ✓' : 'Call'}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Garage Services & Pricing Catalog - Starts directly with Services & Pricing */}
          <View style={styles.servicesSection}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <View>
                <Text style={[styles.sectionTitle, { color: theme.colors.text, marginBottom: 2 }]}>
                  Services & Pricing
                </Text>
                <Text style={{ fontSize: 12, color: theme.colors.placeholder, fontFamily: fonts.regular }}>
                  {allActiveServices.length} {allActiveServices.length === 1 ? 'service' : 'services'} available to book
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: theme.colors.primary + '15', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }}>
                <MaterialCommunityIcons name="shield-check" size={14} color={theme.colors.primary} style={{ marginRight: 4 }} />
                <Text style={{ fontSize: 11, fontFamily: fonts.bold, color: theme.colors.primary }}>DVSA Certified</Text>
              </View>
            </View>

            {/* Vehicle CC Engine Tier Banner */}
            <View style={[styles.vehicleTierBanner, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                <View style={[styles.tierIconBadge, { backgroundColor: theme.colors.primary + '18' }]}>
                  <MaterialCommunityIcons name="engine" size={18} color={theme.colors.primary} />
                </View>
                <View style={{ flex: 1, marginLeft: 8 }}>
                  <Text style={[styles.tierBannerVehicleName, { color: theme.colors.text }]} numberOfLines={1}>
                    {selectedVehicle
                      ? `${selectedVehicle.registrationNumber} • ${selectedVehicle.make} ${selectedVehicle.model}`
                      : 'Standard 1.6L Vehicle Rates'}
                  </Text>
                  <Text style={[styles.tierBannerSub, { color: theme.colors.placeholder }]}>
                    Engine Band: <Text style={{ fontFamily: fonts.bold, color: theme.colors.primary }}>{CC_BRACKET_NAMES[activeCcBracket] || '1501 - 2000cc'}</Text>
                    {selectedVehicle?.engineSize ? ` (${selectedVehicle.engineSize})` : ''} • Exact CC quote active
                  </Text>
                </View>
                {activeCustomerVehicles.length > 1 && (
                  <TouchableOpacity
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 5,
                      borderRadius: 6,
                      backgroundColor: theme.colors.primary + '15',
                      marginLeft: 8,
                      flexDirection: 'row',
                      alignItems: 'center',
                    }}
                    onPress={() => {
                      const currIdx = activeCustomerVehicles.findIndex(v => (v.id || v._id) === (selectedVehicle?.id || selectedVehicle?._id));
                      const nextIdx = (currIdx + 1) % activeCustomerVehicles.length;
                      setSelectedVehicle(activeCustomerVehicles[nextIdx]);
                    }}
                  >
                    <MaterialCommunityIcons name="swap-horizontal" size={14} color={theme.colors.primary} style={{ marginRight: 3 }} />
                    <Text style={{ fontFamily: fonts.bold, fontSize: 11, color: theme.colors.primary }}>
                      Switch
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>

            {/* Services Cards List */}
            {displayServices.length === 0 ? (
              <View style={[styles.serviceEmptyBox, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}>
                <MaterialCommunityIcons name="wrench-outline" size={28} color={theme.colors.placeholder} />
                <Text style={[styles.serviceEmptyText, { color: theme.colors.text, fontFamily: fonts.bold, marginBottom: 4 }]}>
                  Services Not Added Yet
                </Text>
                <Text style={[styles.serviceEmptyText, { color: theme.colors.placeholder }]}>
                  This garage has not added any services or pricing rates yet.
                </Text>
              </View>
            ) : (
              displayServices.map((service: any) => {
                const catTheme = getCategoryTheme(service.category, service.name);
                const catIcon = getCategoryIcon(service.category, service.name);
                const isMot = (service.category || '').toLowerCase().includes('mot') || (service.name || '').toLowerCase().includes('mot');
                const isSelected = isServiceSelected(service);
                const hasCcRates = hasServiceCcPricing(service);

                return (
                  <View 
                    key={service._id || service.id || service.name} 
                    style={[
                      styles.serviceCard, 
                      { 
                        backgroundColor: isSelected 
                          ? (theme.dark ? theme.colors.primary + '14' : theme.colors.primary + '08') 
                          : theme.colors.card, 
                        borderColor: isSelected ? theme.colors.primary : theme.colors.border,
                        borderWidth: isSelected ? 1.5 : 1,
                        elevation: isSelected ? 0 : 1,
                        shadowOpacity: isSelected ? 0 : 0.02,
                        shadowRadius: isSelected ? 0 : 2,
                        shadowOffset: isSelected ? { width: 0, height: 0 } : { width: 0, height: 1 },
                      }
                    ]}
                  >
                    {/* Selected Service Badge Indicator */}
                    {isSelected && (
                      <View style={{ marginBottom: 8, flexDirection: 'row', alignItems: 'center' }}>
                        <View style={{ backgroundColor: theme.colors.primary + '18', borderColor: theme.colors.primary + '50', borderWidth: 1, paddingHorizontal: 8, paddingVertical: 2.5, borderRadius: 6, flexDirection: 'row', alignItems: 'center' }}>
                          <MaterialCommunityIcons name="check-circle" size={13} color={theme.colors.primary} style={{ marginRight: 4 }} />
                          <Text style={{ fontSize: 11, fontFamily: fonts.bold, color: theme.colors.primary }}>Selected for Booking</Text>
                        </View>
                      </View>
                    )}

                    {/* Top Row: Tap Card to Inspect Service & Engine CC Pricing */}
                    <TouchableOpacity 
                      activeOpacity={0.8}
                      onPress={() => setCcModalService(service)}
                      style={{ flexDirection: 'row', alignItems: 'flex-start' }}
                    >
                      <View style={[styles.serviceIconCircle, { backgroundColor: catTheme.bg }]}>
                        <MaterialCommunityIcons name={catIcon} size={22} color={catTheme.text} />
                      </View>
                      
                      <View style={styles.serviceInfo}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                          <Text style={[styles.serviceName, { color: theme.colors.text }]}>
                            {service.name}
                          </Text>
                          <View style={[styles.categoryBadge, { backgroundColor: catTheme.bg, borderColor: catTheme.border }]}>
                            <Text style={[styles.categoryBadgeText, { color: catTheme.text }]}>
                              {service.category || (isMot ? 'MOT' : 'Servicing')}
                            </Text>
                          </View>
                          {service.popular && (
                            <View style={{ backgroundColor: '#F59E0B18', borderColor: '#F59E0B50', borderWidth: 1, paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 4 }}>
                              <Text style={{ color: '#D97706', fontSize: 10, fontFamily: fonts.bold }}>⭐ POPULAR</Text>
                            </View>
                          )}
                        </View>

                        {/* Timing / Duration */}
                        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4, flexWrap: 'wrap', gap: 10 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                            <MaterialCommunityIcons name="clock-time-four-outline" size={13} color={theme.colors.placeholder} style={{ marginRight: 4 }} />
                            <Text style={[styles.serviceMeta, { color: theme.colors.placeholder }]}>
                              {service.duration || 45} mins
                            </Text>
                          </View>

                          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                            <MaterialCommunityIcons name={isMot ? "clock-check-outline" : "calendar-today"} size={13} color={theme.colors.placeholder} style={{ marginRight: 4 }} />
                            <Text style={[styles.serviceMeta, { color: theme.colors.placeholder }]}>
                              {isMot ? '45-Min Slot' : 'Drop-off'}
                            </Text>
                          </View>

                          {service.availability && Array.isArray(service.availability) && service.availability.length > 0 && (
                            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                              <MaterialCommunityIcons name="calendar-check-outline" size={13} color={theme.colors.placeholder} style={{ marginRight: 4 }} />
                              <Text style={[styles.serviceMeta, { color: theme.colors.placeholder }]}>
                                {service.availability.length === 7 
                                  ? 'All Week' 
                                  : `${service.availability.length} Days/wk`}
                              </Text>
                            </View>
                          )}
                        </View>

                        {/* Description */}
                        {service.description && service.description.trim() ? (
                          <Text style={[styles.serviceDescText, { color: theme.colors.placeholder }]} numberOfLines={3}>
                            {service.description}
                          </Text>
                        ) : null}

                        {/* See pricing by Engine CC trigger button */}
                        <View style={{ marginTop: 8, flexDirection: 'row', alignItems: 'center' }}>
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              paddingHorizontal: 9,
                              paddingVertical: 4.5,
                              borderRadius: 7,
                              backgroundColor: hasCcRates ? theme.colors.primary + '12' : theme.colors.background,
                              borderWidth: 1,
                              borderColor: hasCcRates ? theme.colors.primary + '38' : theme.colors.border,
                            }}
                          >
                            <MaterialCommunityIcons
                              name={hasCcRates ? "engine-outline" : "information-outline"}
                              size={13}
                              color={hasCcRates ? theme.colors.primary : theme.colors.placeholder}
                              style={{ marginRight: 5 }}
                            />
                            <Text
                              style={{
                                fontSize: 11,
                                fontFamily: fonts.bold,
                                color: hasCcRates ? theme.colors.primary : theme.colors.placeholder,
                              }}
                            >
                              {hasCcRates ? 'See pricing acc to CC' : 'View rate details'}
                            </Text>
                            <MaterialCommunityIcons
                              name="chevron-right"
                              size={14}
                              color={hasCcRates ? theme.colors.primary : theme.colors.placeholder}
                              style={{ marginLeft: 2 }}
                            />
                          </View>
                        </View>
                      </View>
                    </TouchableOpacity>

                    {/* Bottom Action Row: Pricing, Multi-Select Checkbox & Book Button */}
                    <View style={[styles.serviceCardBottomRow, { borderTopColor: theme.colors.border + '50' }]}>
                      {(() => {
                        const effectivePrice = getServiceEffectivePrice(service);

                        return (
                          <TouchableOpacity
                            onPress={() => setCcModalService(service)}
                            activeOpacity={0.75}
                          >
                            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                              <Text style={{ fontSize: 9.5, color: theme.colors.placeholder, fontFamily: fonts.bold, textTransform: 'uppercase' }}>
                                {hasCcRates
                                  ? `${CC_BRACKET_NAMES[activeCcBracket] || 'Standard'} Rate`
                                  : 'Fixed Rate'}
                              </Text>
                            </View>
                            <Text style={[styles.servicePriceText, { color: theme.colors.text }]}>
                              £{effectivePrice.toFixed(2)}
                            </Text>
                          </TouchableOpacity>
                        );
                      })()}

                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <TouchableOpacity
                          style={[
                            styles.serviceSelectToggleBtn,
                            {
                              backgroundColor: isSelected ? theme.colors.primary : theme.colors.card,
                              borderColor: isSelected ? theme.colors.primary : theme.colors.border,
                            }
                          ]}
                          onPress={() => toggleSelectService(service)}
                          activeOpacity={0.7}
                        >
                          <MaterialCommunityIcons
                            name={isSelected ? "check" : "plus"}
                            size={16}
                            color={isSelected ? "#FFFFFF" : theme.colors.primary}
                            style={{ marginRight: 4 }}
                          />
                          <Text style={[
                            styles.serviceSelectToggleText,
                            { color: isSelected ? "#FFFFFF" : theme.colors.text, fontWeight: isSelected ? '700' : '600' }
                          ]}>
                            {isSelected ? 'Selected' : 'Select'}
                          </Text>
                        </TouchableOpacity>

                        {(() => {
                          const serviceKey = String(service._id || service.id || service.name);
                          const isThisServiceCalling = callingButtonKey === serviceKey;
                          const callMeta = getCallToBookMeta(serviceKey);
                          const isBtnDisabled = isConciergeBooking ? callMeta.disabled : false;
                          return (
                            <TouchableOpacity
                              style={[
                                styles.bookBtn,
                                {
                                  backgroundColor: isConciergeBooking ? callMeta.bg : theme.colors.primary,
                                  borderColor: isConciergeBooking && callMeta.borderColor ? callMeta.borderColor : undefined,
                                  borderWidth: isConciergeBooking && callMeta.borderColor ? 1 : 0,
                                  opacity: isThisServiceCalling ? 0.7 : (isCallingToBook && isConciergeBooking ? 0.75 : 1),
                                },
                              ]}
                              onPress={() => isConciergeBooking ? handleCallToBook(service, serviceKey) : handleOpenBookingModal(service)}
                              disabled={isBtnDisabled}
                              activeOpacity={0.8}
                            >
                              {isThisServiceCalling && isConciergeBooking ? (
                                <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: 4 }} />
                              ) : (
                                <MaterialCommunityIcons
                                  name={isConciergeBooking ? ((callMeta.icon || 'phone') as any) : "calendar-plus"}
                                  size={15}
                                  color={isConciergeBooking ? callMeta.textColor : "#FFFFFF"}
                                  style={{ marginRight: 4 }}
                                />
                              )}
                              <Text style={[styles.bookBtnText, isConciergeBooking && { color: callMeta.textColor }]}>
                                {isConciergeBooking ? callMeta.text : 'Book Now'}
                              </Text>
                            </TouchableOpacity>
                          );
                        })()}
                      </View>
                    </View>
                  </View>
                );
              })
            )}
          </View>
        </View>
      </ScrollView>

      {/* Floating Bottom Bar when services are selected - Large amount display & Selected Services Breakdown */}
      {selectedServices.length > 0 && !isBookingModalVisible && (
        <View style={[styles.floatingBottomBar, { backgroundColor: theme.colors.card, borderTopColor: theme.colors.border }]}>
          {/* 0.5. Mobility & Delivery Selector */}
          {(garage?.pricing?.delivery?.collectAndDeliver?.enabled || garage?.pricing?.delivery?.courtesyCar?.enabled) && (
            <View style={styles.mobilitySelectorRow}>
              <TouchableOpacity
                style={[
                  styles.mobilityPill,
                  selectedMobilityOption === 'dropOff'
                    ? { backgroundColor: theme.colors.primary + '18', borderColor: theme.colors.primary }
                    : { backgroundColor: theme.colors.card, borderColor: theme.colors.border },
                ]}
                onPress={() => setSelectedMobilityOption('dropOff')}
              >
                <Text style={[styles.mobilityPillText, { color: selectedMobilityOption === 'dropOff' ? theme.colors.primary : theme.colors.placeholder }]}>
                  Drop-off (Free)
                </Text>
              </TouchableOpacity>

              {garage?.pricing?.delivery?.collectAndDeliver?.enabled && (
                <TouchableOpacity
                  style={[
                    styles.mobilityPill,
                    {
                      backgroundColor: theme.colors.card,
                      borderColor: theme.colors.border,
                      opacity: 0.48,
                    },
                  ]}
                  activeOpacity={0.85}
                  onPress={() => {
                    Toast.show({
                      type: 'info',
                      text1: 'Collection & Delivery',
                      text2: 'This feature coming soon.',
                    });
                  }}
                >
                  <Text style={[styles.mobilityPillText, { color: theme.colors.placeholder }]}>
                    Collect & Deliver (Coming Soon)
                  </Text>
                </TouchableOpacity>
              )}

              {garage?.pricing?.delivery?.courtesyCar?.enabled && (
                <TouchableOpacity
                  style={[
                    styles.mobilityPill,
                    selectedMobilityOption === 'courtesyCar'
                      ? { backgroundColor: theme.colors.primary + '18', borderColor: theme.colors.primary }
                      : { backgroundColor: theme.colors.card, borderColor: theme.colors.border },
                  ]}
                  onPress={() => setSelectedMobilityOption('courtesyCar')}
                >
                  <Text style={[styles.mobilityPillText, { color: selectedMobilityOption === 'courtesyCar' ? theme.colors.primary : theme.colors.placeholder }]}>
                    Courtesy Car (+£{Number(garage.pricing.delivery.courtesyCar.price ?? 20)})
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* 1. Selected Services with Price Chips / Pills */}
          <View style={styles.floatingBarServicesListWrap}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
              <View style={[styles.floatingSelectedBadge, { backgroundColor: theme.colors.primary + '18' }]}>
                <MaterialCommunityIcons name="check-circle" size={11} color={theme.colors.primary} style={{ marginRight: 3 }} />
                <Text style={[styles.floatingSelectedBadgeText, { color: theme.colors.primary }]}>
                  {selectedServices.length} {selectedServices.length === 1 ? 'SERVICE SELECTED' : 'SERVICES SELECTED'}
                </Text>
              </View>
              <Text style={[styles.floatingBarModeText, { color: theme.colors.placeholder, flexShrink: 1 }]} numberOfLines={1}>
                {hasMot ? '• 45-Min MOT Slot' : '• Workshop Drop-off'}
              </Text>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 6, paddingVertical: 2 }}
            >
              {selectedServices.map((srv: any, idx: number) => {
                const srvPrice = getServiceEffectivePrice(srv);
                return (
                  <View
                    key={srv.id || srv._id || srv.name || idx}
                    style={[
                      styles.selectedServiceItemPill,
                      {
                        backgroundColor: theme.colors.background,
                        borderColor: theme.colors.primary + '40',
                      },
                    ]}
                  >
                    <Text
                      style={[styles.selectedServiceItemName, { color: theme.colors.text }]}
                      numberOfLines={1}
                    >
                      {srv.name || srv.title}
                    </Text>
                    <View style={[styles.selectedServicePillPriceBadge, { backgroundColor: theme.colors.primary + '15' }]}>
                      <Text style={[styles.selectedServiceItemPrice, { color: theme.colors.primary }]}>
                        £{srvPrice.toFixed(2)}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          </View>

          {/* 2. Total Price & Action Button Row */}
          <View style={styles.floatingBottomMainRow}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={[styles.floatingBarTotalLabel, { color: theme.colors.placeholder }]}>
                Total Payable:
              </Text>
              <View style={styles.floatingBarPriceRow}>
                <Text style={[styles.floatingBarCurrency, { color: theme.colors.primary }]}>£</Text>
                <Text style={[styles.floatingBarLargeAmount, { color: theme.colors.text }]}>
                  {totalSelectedPrice.toFixed(2)}
                </Text>
              </View>
            </View>

            {(() => {
              const isBottomBarCalling = callingButtonKey === 'bottom_bar';
              const callMeta = getCallToBookMeta('bottom_bar');
              const isBtnDisabled = isConciergeBooking ? callMeta.disabled : false;
              return (
                <TouchableOpacity
                  style={[
                    styles.floatingBarActionBtn,
                    {
                      backgroundColor: isConciergeBooking ? callMeta.bg : theme.colors.primary,
                      borderColor: isConciergeBooking && callMeta.borderColor ? callMeta.borderColor : undefined,
                      borderWidth: isConciergeBooking && callMeta.borderColor ? 1 : 0,
                      opacity: isBottomBarCalling ? 0.7 : (isCallingToBook && isConciergeBooking ? 0.75 : 1),
                    },
                  ]}
                  onPress={() => isConciergeBooking ? handleCallToBook(undefined, 'bottom_bar') : handleOpenBookingModal()}
                  disabled={isBtnDisabled}
                  activeOpacity={0.85}
                >
                  {isBottomBarCalling && isConciergeBooking ? (
                    <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: 6 }} />
                  ) : (
                    <MaterialCommunityIcons
                      name={isConciergeBooking ? ((callMeta.icon || 'phone') as any) : "arrow-right"}
                      size={17}
                      color={isConciergeBooking ? callMeta.textColor : "#FFFFFF"}
                      style={{ marginRight: isConciergeBooking ? 6 : 0, marginLeft: isConciergeBooking ? 0 : 5 }}
                    />
                  )}
                  <Text style={[styles.floatingBarActionText, isConciergeBooking && { color: callMeta.textColor }]}>
                    {isConciergeBooking ? callMeta.text : 'Book Now'}
                  </Text>
                </TouchableOpacity>
              );
            })()}
          </View>
        </View>
      )}

      {/* Garage Info Modal */}
      <Modal
        visible={isInfoModalVisible}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setIsInfoModalVisible(false)}
      >
        <View style={styles.infoModalOverlay}>
          <View style={[styles.infoModalContainer, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}>
            {/* Modal Header */}
            <View style={[styles.infoModalHeader, { borderBottomColor: theme.colors.border }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                <MaterialCommunityIcons name="information" size={22} color={theme.colors.primary} style={{ marginRight: 8 }} />
                <Text style={[styles.infoModalTitle, { color: theme.colors.text }]} numberOfLines={1}>
                  Garage Information
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setIsInfoModalVisible(false)}
                style={[styles.infoModalCloseBtn, { backgroundColor: theme.colors.background }]}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <MaterialCommunityIcons name="close" size={20} color={theme.colors.text} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.infoModalBody}>
              {/* Garage Quick Summary - Click image to view all photos */}
              <View style={styles.infoModalSummaryRow}>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    setSelectedGalleryIndex(0);
                    setIsGalleryModalVisible(true);
                  }}
                  style={styles.infoModalLogoTouch}
                >
                  <GarageLogo
                    uri={garage.logoUrl || (garage.images && garage.images.length > 0 ? garage.images[0] : null)}
                    name={garage.name}
                    style={styles.infoModalLogo}
                    theme={theme}
                  />
                  <View style={styles.photoCountBadge}>
                    <MaterialCommunityIcons name="camera" size={11} color="#FFFFFF" />
                    <Text style={styles.photoCountBadgeText}>
                      {validGarageImages.length}
                    </Text>
                  </View>
                </TouchableOpacity>

                <View style={{ flex: 1, marginLeft: 12 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <Text style={[styles.infoModalGarageName, { color: theme.colors.text }]}>
                      {garage.name}
                    </Text>
                    {isVerified ? (
                      <View style={styles.verifiedBadge}>
                        <MaterialCommunityIcons name="check-decagram" size={11} color="#FFFFFF" style={{ marginRight: 3 }} />
                        <Text style={styles.verifiedBadgeText}>Verified</Text>
                      </View>
                    ) : null}
                  </View>
                  <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={() => {
                      setSelectedGalleryIndex(0);
                      setIsGalleryModalVisible(true);
                    }}
                    style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3 }}
                  >
                    <MaterialCommunityIcons name="image-multiple-outline" size={13} color={theme.colors.primary} />
                    <Text style={{ fontSize: 11, fontFamily: fonts.bold, color: theme.colors.primary, marginLeft: 3 }}>
                      {validGarageImages.length > 1
                        ? `View all ${validGarageImages.length} photos`
                        : validGarageImages.length === 1
                        ? 'View photo'
                        : 'No photos available'}
                    </Text>
                  </TouchableOpacity>
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
                    <MaterialCommunityIcons name="star" size={16} color="#F59E0B" />
                    <Text style={[styles.ratingText, { color: theme.colors.text, marginLeft: 4 }]}>
                      {garage.rating ? garage.rating.toFixed(1) : '4.5'}
                    </Text>
                    {garage.city ? (
                      <Text style={{ color: theme.colors.placeholder, marginLeft: 8, fontSize: 12, fontFamily: fonts.regular }}>
                        • {garage.city}
                      </Text>
                    ) : null}
                  </View>
                  {garage.vtsNumber ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
                      <MaterialCommunityIcons name="shield-check" size={13} color="#10B981" style={{ marginRight: 4 }} />
                      <Text style={{ fontSize: 11, fontFamily: fonts.bold, color: '#10B981' }}>
                        DVLA VTS: {garage.vtsNumber}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              {/* Photos Preview strip in Info Modal - only valid, successfully-loaded photos are shown */}
              {validGarageImages.length > 0 && (
                <View style={[styles.infoModalBlock, { backgroundColor: theme.colors.background, borderColor: theme.colors.border }]}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <Text style={[styles.infoModalBlockTitle, { color: theme.colors.placeholder }]}>
                      GARAGE PHOTOS ({validGarageImages.length})
                    </Text>
                    <TouchableOpacity
                      onPress={() => {
                        setSelectedGalleryIndex(0);
                        setIsGalleryModalVisible(true);
                      }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Text style={{ fontSize: 11, fontFamily: fonts.bold, color: theme.colors.primary }}>
                        See All
                      </Text>
                    </TouchableOpacity>
                  </View>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                    {validGarageImages.map((imgUri, idx) => (
                      <TouchableOpacity
                        key={`thumb-preview-${imgUri}`}
                        activeOpacity={0.8}
                        onPress={() => {
                          setSelectedGalleryIndex(idx);
                          setIsGalleryModalVisible(true);
                        }}
                        style={styles.infoThumbWrap}
                      >
                        <Image
                          source={{ uri: imgUri }}
                          style={styles.infoThumbImg}
                          resizeMode="cover"
                          onError={() => handleGarageImageLoadError(imgUri)}
                        />
                        <View style={styles.infoThumbOverlay}>
                          <Text style={styles.infoThumbOverlayText}>{idx + 1}</Text>
                        </View>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </View>
              )}

              {/* Description */}
              {garage.description ? (
                <View style={[styles.infoModalBlock, { backgroundColor: theme.colors.background, borderColor: theme.colors.border }]}>
                  <Text style={[styles.infoModalBlockTitle, { color: theme.colors.placeholder }]}>ABOUT</Text>
                  <Text style={[styles.infoModalDesc, { color: theme.colors.text }]}>
                    {garage.description}
                  </Text>
                </View>
              ) : null}

              {/* Address / Location */}
              <View style={[styles.infoModalBlock, { backgroundColor: theme.colors.background, borderColor: theme.colors.border }]}>
                <Text style={[styles.infoModalBlockTitle, { color: theme.colors.placeholder }]}>ADDRESS</Text>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: 4 }}>
                  <MaterialCommunityIcons name="map-marker" size={18} color={theme.colors.secondary} style={{ marginRight: 8, marginTop: 2 }} />
                  <Text style={[styles.infoModalText, { color: theme.colors.text, flex: 1 }]}>
                    {garage.address}{garage.city ? `, ${garage.city}` : ''} {garage.postcode || ''}
                  </Text>
                </View>

                {/* Get Directions Button */}
                <TouchableOpacity
                  style={[styles.infoDirectionsBtn, { backgroundColor: theme.colors.primary }]}
                  onPress={() => {
                    openGarageDirections({
                      name: garage.name,
                      address: garage.address,
                      city: garage.city,
                      postcode: garage.postcode,
                      latitude: garage.latitude || (garage.location?.coordinates ? garage.location.coordinates[1] : null),
                      longitude: garage.longitude || (garage.location?.coordinates ? garage.location.coordinates[0] : null),
                    });
                  }}
                  activeOpacity={0.8}
                >
                  <MaterialCommunityIcons name="directions" size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                  <Text style={styles.infoDirectionsBtnText}>Get Directions</Text>
                </TouchableOpacity>
              </View>

              {/* Contact Telephone */}
              {garage.phone ? (
                <View style={[styles.infoModalBlock, { backgroundColor: theme.colors.background, borderColor: theme.colors.border }]}>
                  <Text style={[styles.infoModalBlockTitle, { color: theme.colors.placeholder }]}>
                    {isConciergeBooking ? 'CENTRAL BOOKING HELPLINE' : 'CONTACT TELEPHONE'}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                      <MaterialCommunityIcons name="phone-outline" size={18} color={theme.colors.secondary} style={{ marginRight: 8 }} />
                      <Text style={[styles.infoModalText, { color: theme.colors.text }]}>
                        {garage.phone}
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => handleCallToBook(undefined, 'info_modal')}
                      disabled={isCallingToBook}
                      style={[
                        styles.callBtn,
                        {
                          backgroundColor: '#10B98120',
                          borderColor: '#10B98160',
                          opacity: isCallingToBook ? 0.6 : 1,
                        },
                      ]}
                    >
                      {callingButtonKey === 'info_modal' ? (
                        <ActivityIndicator size="small" color="#10B981" style={{ marginRight: 4 }} />
                      ) : (
                        <MaterialCommunityIcons name="phone" size={14} color="#10B981" style={{ marginRight: 4 }} />
                      )}
                      <Text style={[styles.callBtnText, { color: '#10B981' }]}>{callingButtonKey === 'info_modal' ? 'Calling...' : 'Call'}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : null}

              {/* Opening Hours & Working Days */}
              <View style={[styles.infoModalBlock, { backgroundColor: theme.colors.background, borderColor: theme.colors.border }]}>
                <Text style={[styles.infoModalBlockTitle, { color: theme.colors.placeholder }]}>OPERATING HOURS</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
                  <MaterialCommunityIcons name="clock-outline" size={18} color={theme.colors.secondary} style={{ marginRight: 8 }} />
                  <Text style={[styles.infoModalText, { color: theme.colors.text }]}>
                    {garage.openingTime || '08:00'} - {garage.closingTime || '18:00'}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
                  <MaterialCommunityIcons name="calendar-range" size={18} color={theme.colors.secondary} style={{ marginRight: 8 }} />
                  <Text style={[styles.infoModalText, { color: theme.colors.text }]}>
                    {garage.workingDays ? garage.workingDays.join(', ') : 'Monday - Friday'}
                  </Text>
                </View>
              </View>
            </ScrollView>

            <TouchableOpacity
              onPress={() => setIsInfoModalVisible(false)}
              style={[styles.infoModalDoneBtn, { backgroundColor: theme.colors.primary }]}
              activeOpacity={0.85}
            >
              <Text style={styles.infoModalDoneBtnText}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Full-Screen All Images Gallery Modal */}
      <Modal
        visible={isGalleryModalVisible}
        animationType="fade"
        transparent={false}
        onRequestClose={() => setIsGalleryModalVisible(false)}
      >
        <SafeAreaView style={{ flex: 1, backgroundColor: '#0B0F19' }}>
          {/* Top Bar with title, index counter, and close button */}
          <View style={styles.galleryTopBar}>
            <TouchableOpacity
              onPress={() => setIsGalleryModalVisible(false)}
              style={styles.galleryCloseBtn}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <MaterialCommunityIcons name="close" size={24} color="#FFFFFF" />
            </TouchableOpacity>

            <View style={styles.galleryCounterPill}>
              <MaterialCommunityIcons name="camera" size={13} color="#FFFFFF" style={{ marginRight: 6 }} />
              <Text style={styles.galleryCounterText}>
                {gallery.counterLabel}
              </Text>
            </View>

            <View style={{ width: 40 }} />
          </View>

          {/* Main Large Image Display with Left / Right Navigation */}
          <View style={styles.galleryMainImageContainer}>
            {gallery.currentUri ? (
              <>
                <Image
                  key={gallery.currentUri}
                  source={{ uri: gallery.currentUri }}
                  style={styles.galleryMainImage}
                  resizeMode="contain"
                  onError={() => handleGarageImageLoadError(gallery.currentUri as string)}
                />

                {/* Left Nav Arrow */}
                {gallery.hasPrev && (
                  <TouchableOpacity
                    onPress={() => setSelectedGalleryIndex(Math.max(0, gallery.index - 1))}
                    style={[styles.galleryNavArrow, styles.galleryNavArrowLeft]}
                    hitSlop={{ top: 15, bottom: 15, left: 15, right: 15 }}
                    activeOpacity={0.8}
                  >
                    <MaterialCommunityIcons name="chevron-left" size={32} color="#FFFFFF" />
                  </TouchableOpacity>
                )}

                {/* Right Nav Arrow */}
                {gallery.hasNext && (
                  <TouchableOpacity
                    onPress={() => setSelectedGalleryIndex(Math.min(gallery.total - 1, gallery.index + 1))}
                    style={[styles.galleryNavArrow, styles.galleryNavArrowRight]}
                    hitSlop={{ top: 15, bottom: 15, left: 15, right: 15 }}
                    activeOpacity={0.8}
                  >
                    <MaterialCommunityIcons name="chevron-right" size={32} color="#FFFFFF" />
                  </TouchableOpacity>
                )}
              </>
            ) : (
              <View style={styles.galleryEmptyState}>
                <MaterialCommunityIcons name="image-off-outline" size={48} color="#64748B" />
                <Text style={styles.galleryEmptyStateText}>
                  No photos are currently available for this garage.
                </Text>
              </View>
            )}
          </View>

          {/* Garage Name Caption */}
          <View style={styles.galleryCaptionBar}>
            <Text style={styles.galleryGarageTitle} numberOfLines={1}>
              {garage?.name || 'Garage Photos'}
            </Text>
            <Text style={styles.galleryGarageSubtitle} numberOfLines={1}>
              {garage?.address ? `${garage.address}${garage.city ? `, ${garage.city}` : ''}` : 'Workshop & Facilities'}
            </Text>
          </View>

          {/* Bottom Thumbnails Strip */}
          {validGarageImages.length > 1 && (
            <View style={styles.galleryThumbnailContainer}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.galleryThumbnailScroll}
              >
                {validGarageImages.map((thumbUri, idx) => {
                  const isActive = idx === gallery.index;
                  return (
                    <TouchableOpacity
                      key={`gallery-strip-${thumbUri}`}
                      onPress={() => setSelectedGalleryIndex(idx)}
                      activeOpacity={0.8}
                      style={[
                        styles.galleryStripThumbTouch,
                        isActive && styles.galleryStripThumbActive,
                      ]}
                    >
                      <Image
                        source={{ uri: thumbUri }}
                        style={styles.galleryStripThumbImg}
                        resizeMode="cover"
                        onError={() => handleGarageImageLoadError(thumbUri)}
                      />
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          )}
        </SafeAreaView>
      </Modal>

      {/* Complete MOT Booking Flow Modal */}
      <Modal
        visible={isBookingModalVisible}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setIsBookingModalVisible(false)}
      >
        <SafeAreaView style={[styles.modalSafeArea, { backgroundColor: theme.colors.background }]}>
          <KeyboardAvoidingView 
            behavior={Platform.OS === 'ios' ? 'padding' : undefined} 
            style={{ flex: 1 }}
          >
            {/* Modal Header */}
            <View style={[styles.modalHeader, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalHeaderTitle, { color: theme.colors.text }]}>
                  Book Appointment
                </Text>
                <Text style={[styles.modalHeaderSubtitle, { color: theme.colors.placeholder }]} numberOfLines={1}>
                  {garage.name} • {selectedServices.length > 1 ? `${selectedServices.length} Services Selected` : (selectedMotService?.name || 'Automotive Service')}
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.modalCloseBtn, { backgroundColor: theme.colors.background }]}
                onPress={() => setIsBookingModalVisible(false)}
              >
                <MaterialCommunityIcons name="close" size={20} color={theme.colors.text} />
              </TouchableOpacity>
            </View>

            {bookingSuccess ? (
              /* Booking Success Celebration Screen */
              <ScrollView contentContainerStyle={styles.successContainer}>
                <View style={styles.successIconCircle}>
                  <MaterialCommunityIcons name="check-bold" size={40} color="#FFFFFF" />
                </View>
                <Text style={[styles.successTitle, { color: theme.colors.text }]}>
                  Booking Request Sent!
                </Text>
                <Text style={[styles.successSubtitle, { color: theme.colors.placeholder }]}>
                  Your appointment request for {selectedServiceNames || selectedMotService?.name || 'services'} has been submitted to {garage.name}. Garage staff will review and confirm your request.
                </Text>

                <View style={[styles.summaryCard, { backgroundColor: theme.colors.card, borderColor: theme.colors.border, width: '100%', marginVertical: 20 }]}>
                  <View style={styles.summaryRow}>
                    <Text style={[styles.summaryLabel, { color: theme.colors.placeholder }]}>Vehicle:</Text>
                    <Text style={[styles.summaryValue, { color: theme.colors.text, fontWeight: 'bold' }]}>
                      {selectedVehicle?.registrationNumber} ({selectedVehicle?.make} {selectedVehicle?.model})
                    </Text>
                  </View>
                  <View style={styles.summaryRow}>
                    <Text style={[styles.summaryLabel, { color: theme.colors.placeholder }]}>Garage:</Text>
                    <Text style={[styles.summaryValue, { color: theme.colors.text }]}>{garage.name}</Text>
                  </View>
                  <View style={styles.summaryRow}>
                    <Text style={[styles.summaryLabel, { color: theme.colors.placeholder }]}>Services:</Text>
                    <Text style={[styles.summaryValue, { color: theme.colors.text, fontWeight: 'bold' }]}>
                      {selectedServiceNames || selectedMotService?.name || 'Services'}
                    </Text>
                  </View>
                  <View style={styles.summaryRow}>
                    <Text style={[styles.summaryLabel, { color: theme.colors.placeholder }]}>Appointment:</Text>
                    <Text style={[styles.summaryValue, { color: theme.colors.primary, fontWeight: 'bold' }]}>
                      {hasMot ? `${formatDisplayDate(selectedDate)} at ${selectedTime}` : `${formatDisplayDate(selectedDate)} (Full-Day Drop-off)`}
                    </Text>
                  </View>
                  <View style={[styles.summaryRow, { borderBottomWidth: 0 }]}>
                    <Text style={[styles.summaryLabel, { color: theme.colors.placeholder }]}>Total Fee:</Text>
                    <Text style={[styles.summaryValue, { color: theme.colors.primary, fontWeight: 'bold' }]}>
                      £{totalSelectedPrice.toFixed(2)}
                    </Text>
                  </View>
                </View>

                <TouchableOpacity
                  style={[styles.primaryActionBtn, { backgroundColor: theme.colors.primary, width: '100%', marginBottom: 10 }]}
                  onPress={() => {
                    setIsBookingModalVisible(false);
                    navigation.navigate('Main', { screen: 'My Portal' });
                  }}
                >
                  <Text style={styles.primaryActionBtnText}>View in My Portal</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.secondaryActionBtn, { borderColor: theme.colors.border, width: '100%' }]}
                  onPress={() => setIsBookingModalVisible(false)}
                >
                  <Text style={[styles.secondaryActionBtnText, { color: theme.colors.text }]}>Done</Text>
                </TouchableOpacity>
              </ScrollView>
            ) : (
              /* Booking Flow Form */
              <ScrollView 
                contentContainerStyle={styles.modalScrollContent} 
                keyboardShouldPersistTaps="handled"
              >
                {/* 0. Selected Services & Multi-Service Selection */}
                <View style={styles.flowSection}>
                  <View style={styles.flowSectionHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <MaterialCommunityIcons name="wrench-clock" size={18} color={theme.colors.primary} style={{ marginRight: 6 }} />
                      <Text style={[styles.flowSectionTitle, { color: theme.colors.text }]}>
                        Selected Services ({selectedServices.length})
                      </Text>
                    </View>
                    <View style={[styles.bookingModeBadge, { backgroundColor: hasMot ? '#3B82F618' : '#10B98118', borderColor: hasMot ? '#3B82F640' : '#10B98140' }]}>
                      <MaterialCommunityIcons name={hasMot ? "clock-check-outline" : "store-clock-outline"} size={12} color={hasMot ? "#3B82F6" : "#10B981"} style={{ marginRight: 3 }} />
                      <Text style={[styles.bookingModeBadgeText, { color: hasMot ? "#3B82F6" : "#10B981" }]}>
                        {hasMot ? "45-Min MOT Slot" : "Workshop Drop-off"}
                      </Text>
                    </View>
                  </View>

                  {/* List of Selected Service Cards */}
                  {selectedServices.map((svc: any) => {
                    const svcCatTheme = getCategoryTheme(svc.category, svc.name);
                    const isMotSvc = (svc.category || '').toLowerCase().includes('mot') || (svc.name || '').toLowerCase().includes('mot');

                    return (
                      <View 
                        key={svc._id || svc.id || svc.name}
                        style={[
                          styles.selectedServiceBanner,
                          { 
                            backgroundColor: theme.colors.card, 
                            borderColor: theme.colors.primary + '50',
                            borderWidth: 1.5,
                            marginBottom: 8,
                          }
                        ]}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                          <View style={{ flex: 1, paddingRight: 8 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                              <Text style={[styles.serviceName, { color: theme.colors.text, fontSize: 14 }]}>
                                {svc.name}
                              </Text>
                              <View style={[
                                styles.categoryBadge, 
                                { 
                                  backgroundColor: svcCatTheme.bg,
                                  borderColor: svcCatTheme.border
                                }
                              ]}>
                                <Text style={[
                                  styles.categoryBadgeText, 
                                  { color: svcCatTheme.text }
                                ]}>
                                  {svc.category || (isMotSvc ? 'MOT' : 'Servicing')}
                                </Text>
                              </View>
                            </View>

                            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4, gap: 10 }}>
                              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                <MaterialCommunityIcons name="clock-time-four-outline" size={12} color={theme.colors.placeholder} style={{ marginRight: 3 }} />
                                <Text style={{ fontSize: 11, color: theme.colors.placeholder, fontFamily: fonts.semiBold }}>
                                  {svc.duration || 45} mins
                                </Text>
                              </View>
                              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                <MaterialCommunityIcons name={isMotSvc ? "clock-check" : "calendar-today"} size={12} color={theme.colors.placeholder} style={{ marginRight: 3 }} />
                                <Text style={{ fontSize: 11, color: theme.colors.placeholder, fontFamily: fonts.regular }}>
                                  {isMotSvc ? '45-Min Bay Slot' : 'Workshop Drop-off'}
                                </Text>
                              </View>
                            </View>
                          </View>

                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <View style={{ alignItems: 'flex-end' }}>
                              <Text style={[styles.servicePriceText, { color: theme.colors.primary, fontSize: 16 }]}>
                                £{svc.price ? Number(svc.price).toFixed(2) : '0.00'}
                              </Text>
                            </View>
                            {selectedServices.length > 1 && (
                              <TouchableOpacity
                                onPress={() => removeServiceFromSelection(svc)}
                                style={[styles.removeServicePillBtn, { backgroundColor: theme.colors.error + '14', borderColor: theme.colors.error + '30' }]}
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                              >
                                <MaterialCommunityIcons name="close" size={14} color={theme.colors.error} />
                              </TouchableOpacity>
                            )}
                          </View>
                        </View>
                      </View>
                    );
                  })}

                  {/* Quick Totals Strip */}
                  <View style={[styles.multiServiceTotalStrip, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}>
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <MaterialCommunityIcons 
                        name={hasMot ? "clock-alert-outline" : "calendar-check-outline"} 
                        size={15} 
                        color={hasMot ? "#3B82F6" : "#10B981"} 
                        style={{ marginRight: 6 }} 
                      />
                      <Text style={{ fontSize: 12, color: theme.colors.text, fontFamily: fonts.semiBold }}>
                        {hasMot ? 'Includes 45-Min MOT Test Slot' : 'Date-Only Workshop Drop-off'}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 13, fontFamily: fonts.extraBold, color: theme.colors.primary }}>
                      £{totalSelectedPrice.toFixed(2)}
                    </Text>
                  </View>

                  {/* Add More Services to This Booking */}
                  {unselectedServices.length > 0 ? (
                    <View style={[styles.addMoreSectionCard, { backgroundColor: theme.dark ? theme.colors.card : '#F8FAFC', borderColor: theme.colors.primary + '30' }]}>
                      <View style={styles.addMoreHeaderRow}>
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                          <View style={[styles.addMoreIconBadge, { backgroundColor: theme.colors.primary }]}>
                            <MaterialCommunityIcons name="plus" size={13} color="#FFFFFF" />
                          </View>
                          <Text style={[styles.addMoreHeaderTitle, { color: theme.colors.text }]}>
                            Add More Services to This Booking
                          </Text>
                        </View>
                        <View style={[styles.addMoreCountBadge, { backgroundColor: theme.colors.primary + '18' }]}>
                          <Text style={[styles.addMoreCountBadgeText, { color: theme.colors.primary }]}>
                            {unselectedServices.length} Available
                          </Text>
                        </View>
                      </View>

                      <Text style={[styles.addMoreSubtitleText, { color: theme.colors.placeholder }]}>
                        Combine multiple services into a single visit with {garage.name}:
                      </Text>

                      <View style={styles.addMoreCardsList}>
                        {unselectedServices.map((svc: any) => {
                          const svcCatTheme = getCategoryTheme(svc.category, svc.name);
                          const svcIcon = getCategoryIcon(svc.category, svc.name);
                          const isMot = (svc.category || '').toLowerCase().includes('mot') || (svc.name || '').toLowerCase().includes('mot');

                          return (
                            <View
                              key={svc._id || svc.id || svc.name}
                              style={[
                                styles.addMoreItemRow,
                                {
                                  backgroundColor: theme.colors.card,
                                  borderColor: theme.colors.border,
                                }
                              ]}
                            >
                              <View style={[styles.addMoreIconCircle, { backgroundColor: svcCatTheme.bg }]}>
                                <MaterialCommunityIcons name={svcIcon} size={18} color={svcCatTheme.text} />
                              </View>

                              <View style={styles.addMoreDetailsCol}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                                  <Text style={[styles.addMoreItemName, { color: theme.colors.text }]} numberOfLines={1}>
                                    {svc.name}
                                  </Text>
                                  <View style={[styles.addMoreCatBadge, { backgroundColor: svcCatTheme.bg, borderColor: svcCatTheme.border }]}>
                                    <Text style={[styles.addMoreCatBadgeText, { color: svcCatTheme.text }]}>
                                      {svc.category || (isMot ? 'MOT' : 'Servicing')}
                                    </Text>
                                  </View>
                                </View>

                                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3 }}>
                                  <MaterialCommunityIcons name="clock-time-four-outline" size={11} color={theme.colors.placeholder} style={{ marginRight: 3 }} />
                                  <Text style={{ fontSize: 11, color: theme.colors.placeholder, fontFamily: fonts.regular }}>
                                    {svc.duration || 45} mins • {isMot ? '45-Min Bay Slot' : 'Workshop Drop-off'}
                                  </Text>
                                </View>
                              </View>

                              <View style={styles.addMoreActionsCol}>
                                <Text style={[styles.addMoreItemPrice, { color: theme.colors.text }]}>
                                  +£{getServiceEffectivePrice(svc).toFixed(2)}
                                </Text>
                                <TouchableOpacity
                                  style={[styles.addMoreAddBtn, { backgroundColor: theme.colors.primary }]}
                                  onPress={() => toggleSelectService(svc)}
                                  activeOpacity={0.8}
                                >
                                  <MaterialCommunityIcons name="plus" size={13} color="#FFFFFF" style={{ marginRight: 2 }} />
                                  <Text style={styles.addMoreAddBtnText}>Add</Text>
                                </TouchableOpacity>
                              </View>
                            </View>
                          );
                        })}
                      </View>
                    </View>
                  ) : allActiveServices.length > 1 ? (
                    <View style={[styles.allIncludedCard, { backgroundColor: theme.colors.success + '12', borderColor: theme.colors.success + '35' }]}>
                      <MaterialCommunityIcons name="check-all" size={16} color={theme.colors.success} style={{ marginRight: 6 }} />
                      <Text style={[styles.allIncludedText, { color: theme.colors.success }]}>
                        All {allActiveServices.length} garage services are included in this booking!
                      </Text>
                    </View>
                  ) : null}
                </View>

                {/* 1. Vehicle Selection Section */}
                <View style={styles.flowSection}>
                  <View style={styles.flowSectionHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                      <MaterialCommunityIcons name="car-cog" size={18} color={theme.colors.primary} style={{ marginRight: 6 }} />
                      <Text style={[styles.flowSectionTitle, { color: theme.colors.text }]}>
                        1. Select or Add Vehicle
                      </Text>
                    </View>
                    {activeCustomerVehicles.length > 0 && (
                      <TouchableOpacity
                        onPress={() => setShowAddCarForm(!showAddCarForm)}
                        style={[
                          styles.addCarToggleBtn,
                          {
                            backgroundColor: showAddCarForm ? theme.colors.border : theme.colors.primary + '15',
                            borderColor: showAddCarForm ? theme.colors.border : theme.colors.primary + '35',
                          }
                        ]}
                      >
                        <MaterialCommunityIcons
                          name={showAddCarForm ? 'close' : 'plus'}
                          size={14}
                          color={showAddCarForm ? theme.colors.text : theme.colors.primary}
                          style={{ marginRight: 3 }}
                        />
                        <Text style={[
                          styles.addCarToggleText,
                          { color: showAddCarForm ? theme.colors.text : theme.colors.primary }
                        ]}>
                          {showAddCarForm ? 'Cancel' : 'Add Car'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                  <Text style={[styles.flowSectionSubtitle, { color: theme.colors.placeholder }]}>
                    Choose an active vehicle or register a new car for this appointment
                  </Text>

                  {/* Inline Add Vehicle Card */}
                  {(showAddCarForm || activeCustomerVehicles.length === 0) && (
                    <View style={[styles.inlineAddCarCard, { backgroundColor: theme.colors.card, borderColor: theme.colors.primary + '40' }]}>
                      <View style={styles.inlineAddCarHeader}>
                        <MaterialCommunityIcons name="car-plus" size={18} color={theme.colors.primary} style={{ marginRight: 6 }} />
                        <Text style={[styles.inlineAddCarTitle, { color: theme.colors.text }]}>
                          Register & Add Vehicle for this Booking
                        </Text>
                      </View>

                      {/* UK Number Plate Input with Attached Lookup */}
                      <Text style={[styles.formLabel, { color: theme.colors.text }]}>UK Registration Plate</Text>
                      <View style={[styles.plateInputContainer, newCarErrors.registration ? { borderColor: theme.colors.error, borderWidth: 2 } : null]}>
                        <View style={styles.ukPlateStrip}>
                          <Text style={styles.ukFlagEmoji}>🇬🇧</Text>
                          <Text style={styles.ukStripLabel}>UK</Text>
                        </View>
                        <TextInput
                          value={newRegNo}
                          onChangeText={(txt) => { setNewRegNo(txt.toUpperCase()); clearNewCarError('registration'); }}
                          placeholder="eg AB19 CDE"
                          placeholderTextColor="#6B7280"
                          style={styles.plateInputField}
                          autoCapitalize="characters"
                          maxLength={8}
                          autoCorrect={false}
                        />
                        <TouchableOpacity
                          style={[styles.plateLookupBtn, { backgroundColor: theme.colors.primary }]}
                          onPress={handleLookupNewPlate}
                          disabled={isSearchingNewPlate}
                          activeOpacity={0.8}
                        >
                          {isSearchingNewPlate ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <>
                              <MaterialCommunityIcons name="magnify" size={15} color="#FFFFFF" style={{ marginRight: 3 }} />
                              <Text style={styles.plateLookupBtnText}>LOOKUP</Text>
                            </>
                          )}
                        </TouchableOpacity>
                      </View>
                      {newCarErrors.registration ? (
                        <Text style={[styles.fieldErrorText, { color: theme.colors.error }]}>{newCarErrors.registration}</Text>
                      ) : null}

                      {/* Lookup Info Banner */}
                      {newLookupInfo && (
                        <View style={styles.lookupSuccessBanner}>
                          <MaterialCommunityIcons name="check-decagram" size={16} color="#10B981" style={{ marginRight: 6 }} />
                          <Text style={styles.lookupSuccessText}>
                            DVSA Verified: Autofilled details for {newLookupInfo}
                          </Text>
                        </View>
                      )}

                      {/* Make & Model Row */}
                      <View style={styles.formRow}>
                        <View style={styles.formCol}>
                          <Text style={[styles.formLabel, { color: theme.colors.text }]}>Make</Text>
                          <TextInput
                            value={newMake}
                            onChangeText={(t) => { setNewMake(t); clearNewCarError('make'); }}
                            placeholder="e.g. FORD"
                            placeholderTextColor={theme.colors.placeholder}
                            autoCapitalize="characters"
                            style={[styles.formInputField, { color: theme.colors.text, borderColor: newCarErrors.make ? theme.colors.error : theme.colors.border, backgroundColor: theme.colors.background }]}
                          />
                          {newCarErrors.make ? (
                            <Text style={[styles.fieldErrorText, { color: theme.colors.error }]}>{newCarErrors.make}</Text>
                          ) : null}
                        </View>
                        <View style={styles.formCol}>
                          <Text style={[styles.formLabel, { color: theme.colors.text }]}>Model</Text>
                          <TextInput
                            value={newModel}
                            onChangeText={(t) => { setNewModel(t); clearNewCarError('model'); }}
                            placeholder="e.g. FOCUS"
                            placeholderTextColor={theme.colors.placeholder}
                            autoCapitalize="characters"
                            style={[styles.formInputField, { color: theme.colors.text, borderColor: newCarErrors.model ? theme.colors.error : theme.colors.border, backgroundColor: theme.colors.background }]}
                          />
                          {newCarErrors.model ? (
                            <Text style={[styles.fieldErrorText, { color: theme.colors.error }]}>{newCarErrors.model}</Text>
                          ) : null}
                        </View>
                      </View>

                      {/* Year & MOT Expiry Row */}
                      <View style={styles.formRow}>
                        <View style={styles.formCol}>
                          <Text style={[styles.formLabel, { color: theme.colors.text }]}>Year</Text>
                          <TextInput
                            value={newYear}
                            onChangeText={(t) => { setNewYear(t); clearNewCarError('year'); }}
                            placeholder="e.g. 2019"
                            placeholderTextColor={theme.colors.placeholder}
                            keyboardType="numeric"
                            maxLength={4}
                            style={[styles.formInputField, { color: theme.colors.text, borderColor: newCarErrors.year ? theme.colors.error : theme.colors.border, backgroundColor: theme.colors.background }]}
                          />
                          {newCarErrors.year ? (
                            <Text style={[styles.fieldErrorText, { color: theme.colors.error }]}>{newCarErrors.year}</Text>
                          ) : null}
                        </View>
                        <View style={styles.formCol}>
                          <Text style={[styles.formLabel, { color: theme.colors.text }]}>MOT Expiry (YYYY-MM-DD)</Text>
                          <TextInput
                            value={newExpiry}
                            onChangeText={(t) => { setNewExpiry(formatDateInput(t)); clearNewCarError('motExpiry'); }}
                            placeholder="YYYY-MM-DD"
                            placeholderTextColor={theme.colors.placeholder}
                            keyboardType="numeric"
                            maxLength={10}
                            style={[styles.formInputField, { color: theme.colors.text, borderColor: newCarErrors.motExpiry ? theme.colors.error : theme.colors.border, backgroundColor: theme.colors.background }]}
                          />
                          {newCarErrors.motExpiry ? (
                            <Text style={[styles.fieldErrorText, { color: theme.colors.error }]}>{newCarErrors.motExpiry}</Text>
                          ) : null}
                        </View>
                      </View>

                      <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                        {activeCustomerVehicles.length > 0 && (
                          <TouchableOpacity
                            style={[styles.cancelCarFormBtn, { borderColor: theme.colors.border }]}
                            onPress={() => setShowAddCarForm(false)}
                          >
                            <Text style={[styles.cancelCarFormText, { color: theme.colors.text }]}>Cancel</Text>
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity
                          style={[styles.saveCarSubmitBtn, { backgroundColor: theme.colors.primary, flex: 1 }]}
                          onPress={handleSaveNewCar}
                          disabled={isAddingCar}
                        >
                          {isAddingCar ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <>
                              <MaterialCommunityIcons name="check" size={16} color="#FFFFFF" style={{ marginRight: 4 }} />
                              <Text style={styles.saveCarSubmitBtnText}>Save & Select Car</Text>
                            </>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  {/* Registered Customer Vehicles List */}
                  {activeCustomerVehicles.length > 0 && (
                    <View style={{ marginTop: 8 }}>
                      {activeCustomerVehicles.map((veh) => {
                        const isSelected = selectedVehicle?.registrationNumber?.toUpperCase() === veh.registrationNumber?.toUpperCase();
                        const daysLeft = getDaysUntilExpiry(veh.motExpiryDate);
                        const isPendingApproval = veh.status === 'Pending';
                        const isRejected = veh.status === 'Rejected';
                        const pendingBookingAlert = alerts.find(a => 
                          a.type === 'BOOKED' && 
                          a.registrationNumber?.toUpperCase() === veh.registrationNumber?.toUpperCase() && 
                          a.status === 'Pending'
                        );
                        const activeBookingAlert = alerts.find(a => 
                          a.type === 'BOOKED' && 
                          a.registrationNumber?.toUpperCase() === veh.registrationNumber?.toUpperCase() && 
                          (a.status === 'Approved' || a.status === 'In Progress' || a.status === 'InProgress')
                        );

                        const isEligible = !isPendingApproval && !isRejected && !pendingBookingAlert && !activeBookingAlert;

                        // Resolve badge appearance
                        let badgeText = '';
                        let badgeBg = theme.colors.placeholder + '20';
                        let badgeColor = theme.colors.placeholder;
                        let statusIconName = isEligible ? 'calendar-clock' : 'clock-alert-outline';

                        if (isPendingApproval) {
                          badgeText = 'Pending Approval';
                          badgeBg = theme.colors.warning + '18';
                          badgeColor = theme.colors.warning;
                          statusIconName = 'clock-outline';
                        } else if (isRejected) {
                          badgeText = 'Rejected';
                          badgeBg = theme.colors.error + '18';
                          badgeColor = theme.colors.error;
                          statusIconName = 'close-circle-outline';
                        } else if (pendingBookingAlert) {
                          badgeText = 'Booking Pending';
                          badgeBg = theme.colors.warning + '18';
                          badgeColor = theme.colors.warning;
                          statusIconName = 'calendar-clock';
                        } else if (activeBookingAlert) {
                          badgeText = 'Already Booked';
                          badgeBg = theme.colors.primary + '18';
                          badgeColor = theme.colors.primary;
                          statusIconName = 'calendar-check';
                        } else if (daysLeft <= 0) {
                          badgeText = 'Expired (Book ASAP)';
                          badgeBg = theme.colors.error + '18';
                          badgeColor = theme.colors.error;
                          statusIconName = 'alert-circle';
                        } else if (daysLeft <= 30) {
                          badgeText = `${daysLeft}d left (Book Now)`;
                          badgeBg = theme.colors.success + '18';
                          badgeColor = theme.colors.success;
                          statusIconName = 'check-circle-outline';
                        } else {
                          badgeText = `Pre-Book (${daysLeft}d left)`;
                          badgeBg = theme.colors.primary + '18';
                          badgeColor = theme.colors.primary;
                          statusIconName = 'calendar-clock';
                        }

                        let rightIcon = 'radiobox-blank';
                        let rightIconColor = theme.colors.placeholder;
                        if (isPendingApproval) {
                          rightIcon = 'clock-outline';
                          rightIconColor = theme.colors.warning;
                        } else if (pendingBookingAlert) {
                          rightIcon = 'calendar-clock';
                          rightIconColor = theme.colors.warning;
                        } else if (activeBookingAlert) {
                          rightIcon = 'check-circle';
                          rightIconColor = theme.colors.primary;
                        } else if (isRejected) {
                          rightIcon = 'close-circle-outline';
                          rightIconColor = theme.colors.error;
                        } else if (isSelected) {
                          rightIcon = 'radiobox-marked';
                          rightIconColor = theme.colors.primary;
                        }

                        return (
                          <TouchableOpacity
                            key={veh.id || veh.registrationNumber}
                            style={[
                              styles.vehicleSelectItem,
                              { 
                                backgroundColor: isSelected 
                                  ? (theme.dark ? theme.colors.primary + '18' : theme.colors.primary + '0A') 
                                  : theme.colors.card, 
                                borderColor: isSelected 
                                  ? theme.colors.primary 
                                  : (isEligible ? theme.colors.border : theme.colors.placeholder + '30'),
                                borderWidth: isSelected ? 2 : 1,
                                opacity: isEligible ? 1 : 0.7,
                                elevation: 0,
                                shadowOpacity: 0,
                              }
                            ]}
                            onPress={() => {
                              if (isPendingApproval) {
                                Alert.alert(
                                  'Registration Pending Approval',
                                  `The registration for ${veh.registrationNumber} is currently pending approval by garage staff. You can book an appointment once it is verified.`
                                );
                                return;
                              }
                              if (isRejected) {
                                Alert.alert(
                                  'Vehicle Registration Rejected',
                                  `The registration for ${veh.registrationNumber} was rejected by garage staff. You cannot book for this vehicle.`
                                );
                                return;
                              }
                              if (pendingBookingAlert) {
                                Alert.alert(
                                  'Booking Pending Approval',
                                  `An appointment request for ${veh.registrationNumber} on ${formatDisplayDate(pendingBookingAlert.date) || pendingBookingAlert.date} is already awaiting confirmation by garage staff.`
                                );
                                return;
                              }
                              if (activeBookingAlert) {
                                Alert.alert(
                                  'Vehicle Already Booked',
                                  `${veh.registrationNumber} already has an active booking on ${formatDisplayDate(activeBookingAlert.date) || activeBookingAlert.date}.`
                                );
                                return;
                              }
                              setSelectedVehicle(veh);
                            }}
                          >
                            <View style={styles.plateContainerSmall}>
                              <View style={styles.ukStripSmall}>
                                <Text style={styles.ukStripTextSmall}>UK</Text>
                              </View>
                              <Text style={styles.plateTextSmall}>{veh.registrationNumber}</Text>
                            </View>

                            <View style={styles.vehicleSelectInfo}>
                              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                <Text style={[styles.vehicleSelectMake, { color: theme.colors.text }]}>
                                  {veh.make} {veh.model}
                                </Text>
                                <View style={[
                                  styles.eligibilityBadge, 
                                  { backgroundColor: badgeBg }
                                ]}>
                                  <Text style={[
                                    styles.eligibilityBadgeText, 
                                    { color: badgeColor }
                                  ]}>
                                    {badgeText}
                                  </Text>
                                </View>
                              </View>
                              <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
                                <MaterialCommunityIcons 
                                  name={statusIconName} 
                                  size={12} 
                                  color={badgeColor} 
                                  style={{ marginRight: 4 }} 
                                />
                                <Text style={[styles.vehicleSelectExpiry, { color: theme.colors.placeholder }]}>
                                  MOT Expiry: {formatDisplayDate(veh.motExpiryDate) || 'N/A'} {veh.motExpiryDate ? `(${daysLeft >= 0 ? `${daysLeft} days left` : `${Math.abs(daysLeft)} days ago`})` : ''}
                                </Text>
                              </View>
                            </View>

                            <MaterialCommunityIcons
                              name={rightIcon}
                              size={22}
                              color={rightIconColor}
                            />
                          </TouchableOpacity>
                        );
                      })}

                      {/* Add Another Vehicle dashed button under list */}
                      {!showAddCarForm && (
                        <TouchableOpacity
                          style={[styles.addAnotherCarDashedBtn, { borderColor: theme.colors.primary + '50', backgroundColor: theme.colors.primary + '08' }]}
                          onPress={() => setShowAddCarForm(true)}
                          activeOpacity={0.7}
                        >
                          <MaterialCommunityIcons name="plus-circle-outline" size={17} color={theme.colors.primary} />
                          <Text style={[styles.addAnotherCarText, { color: theme.colors.primary }]}>
                            + Add Another Vehicle
                          </Text>
                        </TouchableOpacity>
                      )}

                      {/* Selected Vehicle Inline Status Warning */}
                      {selectedVehicle && (
                        selectedVehicle.status === 'Pending' ? (
                          <View style={[styles.inlineNotice, { backgroundColor: theme.colors.warning + '15', borderColor: theme.colors.warning + '40' }]}>
                            <MaterialCommunityIcons name="clock-outline" size={18} color={theme.colors.warning} style={{ marginRight: 8 }} />
                            <Text style={[styles.inlineNoticeText, { color: theme.colors.text }]}>
                              <Text style={{ fontFamily: fonts.bold }}>Registration Pending:</Text> {selectedVehicle.registrationNumber} is awaiting verification by garage staff before an appointment can be booked.
                            </Text>
                          </View>
                        ) : alerts.some(a => a.type === 'BOOKED' && a.registrationNumber?.toUpperCase() === selectedVehicle.registrationNumber?.toUpperCase() && a.status === 'Pending') ? (
                          <View style={[styles.inlineNotice, { backgroundColor: theme.colors.warning + '15', borderColor: theme.colors.warning + '40' }]}>
                            <MaterialCommunityIcons name="calendar-clock" size={18} color={theme.colors.warning} style={{ marginRight: 8 }} />
                            <Text style={[styles.inlineNoticeText, { color: theme.colors.text }]}>
                              <Text style={{ fontFamily: fonts.bold }}>Booking Pending:</Text> A booking request for {selectedVehicle.registrationNumber} is already awaiting garage staff approval.
                            </Text>
                          </View>
                        ) : alerts.some(a => a.type === 'BOOKED' && a.registrationNumber?.toUpperCase() === selectedVehicle.registrationNumber?.toUpperCase() && (a.status === 'Approved' || a.status === 'In Progress' || a.status === 'InProgress')) ? (
                          <View style={[styles.inlineNotice, { backgroundColor: theme.colors.primary + '15', borderColor: theme.colors.primary + '40' }]}>
                            <MaterialCommunityIcons name="calendar-check" size={18} color={theme.colors.primary} style={{ marginRight: 8 }} />
                            <Text style={[styles.inlineNoticeText, { color: theme.colors.text }]}>
                              <Text style={{ fontFamily: fonts.bold }}>Already Booked:</Text> {selectedVehicle.registrationNumber} already has an active confirmed booking.
                            </Text>
                          </View>
                        ) : getDaysUntilExpiry(selectedVehicle.motExpiryDate) > 30 ? (
                          <View style={[styles.inlineNotice, { backgroundColor: theme.colors.primary + '15', borderColor: theme.colors.primary + '30' }]}>
                            <MaterialCommunityIcons name="calendar-clock" size={18} color={theme.colors.primary} style={{ marginRight: 8 }} />
                            <Text style={[styles.inlineNoticeText, { color: theme.colors.text }]}>
                              <Text style={{ fontFamily: fonts.bold }}>Pre-Booking Active:</Text> Showing slots within the 30-day renewal window ({selectedVehicle.registrationNumber} expires {formatDisplayDate(selectedVehicle.motExpiryDate)}).
                            </Text>
                          </View>
                        ) : getDaysUntilExpiry(selectedVehicle.motExpiryDate) <= 0 ? (
                          <View style={[styles.inlineNotice, { backgroundColor: theme.colors.error + '15', borderColor: theme.colors.error + '30' }]}>
                            <MaterialCommunityIcons name="alert-circle" size={18} color={theme.colors.error} style={{ marginRight: 8 }} />
                            <Text style={[styles.inlineNoticeText, { color: theme.colors.text }]}>
                              <Text style={{ fontFamily: fonts.bold }}>MOT Expired:</Text> {selectedVehicle.registrationNumber} certificate has expired. Book the earliest available slot as soon as possible.
                            </Text>
                          </View>
                        ) : null
                      )}

                    </View>
                  )}
                </View>

                {/* 2. Date Selection Section */}
                <View style={styles.flowSection}>
                  <View style={styles.flowSectionHeader}>
                    <MaterialCommunityIcons name="calendar-month" size={18} color={theme.colors.primary} style={{ marginRight: 6 }} />
                    <Text style={[styles.flowSectionTitle, { color: theme.colors.text }]}>
                      {hasMot ? '2. Choose MOT & Service Appointment Date' : '2. Choose Workshop Drop-off Date'}
                    </Text>
                  </View>
                  <Text style={[styles.flowSectionSubtitle, { color: theme.colors.placeholder }]}>
                    {hasMot 
                      ? `Select from verified operating days for ${garage.name}`
                      : `Select what date you will bring your car to ${garage.name} (Workshop Intake)`}
                  </Text>

                  {/* Whole Calendar Card */}
                  <View style={[styles.calendarCard, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}>
                    {/* Header: Month / Year + Prev/Next buttons */}
                    <View style={styles.calendarHeader}>
                      <TouchableOpacity 
                        onPress={handlePrevMonth} 
                        style={[styles.calNavBtn, { opacity: isPrevMonthDisabled ? 0.3 : 1 }]}
                        disabled={isPrevMonthDisabled}
                        activeOpacity={0.7}
                      >
                        <MaterialCommunityIcons 
                          name="chevron-left" 
                          size={24} 
                          color={isPrevMonthDisabled ? theme.colors.placeholder : theme.colors.text} 
                        />
                      </TouchableOpacity>
                      <Text style={[styles.calendarTitle, { color: theme.colors.text }]}>
                        {monthNames[currentViewDate.getMonth()]} {currentViewDate.getFullYear()}
                      </Text>
                      <TouchableOpacity 
                        onPress={handleNextMonth} 
                        style={styles.calNavBtn}
                        activeOpacity={0.7}
                      >
                        <MaterialCommunityIcons 
                          name="chevron-right" 
                          size={24} 
                          color={theme.colors.text} 
                        />
                      </TouchableOpacity>
                    </View>

                    {/* Weekday Row */}
                    <View style={styles.weekdayRow}>
                      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => {
                        const workingDays = garage?.workingDays || ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
                        const isWorkingDay = workingDays.some((w: string) => w.toLowerCase().startsWith(d.toLowerCase()));
                        return (
                          <Text 
                            key={d} 
                            style={[
                              styles.weekdayText, 
                              { color: !isWorkingDay ? theme.colors.error : theme.colors.placeholder }
                            ]}
                          >
                            {d}
                          </Text>
                        );
                      })}
                    </View>

                    {/* Days Grid */}
                    <View style={styles.daysGrid}>
                      {calendarDays.map((day, idx) => {
                        if (!day) {
                          return <View key={`empty-${idx}`} style={styles.dayCell} />;
                        }

                        const isoString = formatLocalDate(day);
                        const isSelected = selectedDate === isoString;
                        const selectable = isDateSelectable(day);
                        
                        const todayObj = new Date();
                        const isToday = day.getDate() === todayObj.getDate() && 
                                        day.getMonth() === todayObj.getMonth() && 
                                        day.getFullYear() === todayObj.getFullYear();

                        return (
                          <TouchableOpacity
                            key={isoString}
                            disabled={!selectable}
                            onPress={() => setSelectedDate(isoString)}
                            activeOpacity={0.7}
                            style={[
                              styles.dayCell,
                              isSelected && { backgroundColor: theme.colors.primary, borderRadius: 18 },
                              isToday && !isSelected && { borderWidth: 1.5, borderColor: theme.colors.primary, borderRadius: 18 }
                            ]}
                          >
                            <Text
                              style={[
                                styles.dayCellText,
                                { color: theme.colors.text },
                                isSelected && { color: '#FFFFFF', fontWeight: 'bold' },
                                !selectable && { color: theme.colors.placeholder + '35' }
                              ]}
                            >
                              {day.getDate()}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    {/* Selected Date Indicator Banner */}
                    {selectedDate ? (
                      <View style={[styles.calendarSelectedBanner, { borderTopColor: theme.colors.border + '60' }]}>
                        <MaterialCommunityIcons name="calendar-check" size={16} color={theme.colors.primary} style={{ marginRight: 6 }} />
                        <Text style={[styles.calendarSelectedText, { color: theme.colors.text }]}>
                          Selected Date:{' '}
                          <Text style={{ fontFamily: fonts.bold, color: theme.colors.primary }}>
                            {formatDisplayDate(selectedDate)}
                          </Text>
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>

                {/* 3. Slot Selection (MOT has 45-min slots; Non-MOT is Date-Only Workshop Drop-off) */}
                {hasMot ? (
                  <View style={styles.flowSection}>
                    <View style={styles.flowSectionHeader}>
                      <MaterialCommunityIcons name="clock-outline" size={18} color={theme.colors.primary} style={{ marginRight: 6 }} />
                      <Text style={[styles.flowSectionTitle, { color: theme.colors.text }]}>
                        3. Select 45-Min Test Slot
                      </Text>
                    </View>
                    <Text style={[styles.flowSectionSubtitle, { color: theme.colors.placeholder }]}>
                      Live test slots for {formatDisplayDate(selectedDate)}
                    </Text>

                    {otherServices.length > 0 && (
                      <View style={[styles.inlineNotice, { backgroundColor: theme.colors.primary + '15', borderColor: theme.colors.primary + '40', marginBottom: 12 }]}>
                        <MaterialCommunityIcons name="information" size={18} color={theme.colors.primary} style={{ marginRight: 8 }} />
                        <Text style={[styles.inlineNoticeText, { color: theme.colors.text }]}>
                          <Text style={{ fontFamily: fonts.bold }}>Same Date for All Services:</Text> Select the 45-min MOT lane slot below for {formatDisplayDate(selectedDate)}. Your other service ({otherServicesNames}) will be completed on this same day.
                        </Text>
                      </View>
                    )}

                    {loadingSlots ? (
                      <View style={[styles.slotsLoadingContainer, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}>
                        <ActivityIndicator size="small" color={theme.colors.primary} />
                        <Text style={[styles.slotsLoadingText, { color: theme.colors.placeholder }]}>
                          Checking live slot availability...
                        </Text>
                      </View>
                    ) : freeSlots.length === 0 ? (
                      <View style={[styles.slotsEmptyContainer, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}>
                        <MaterialCommunityIcons name="clock-alert-outline" size={28} color={theme.colors.placeholder} />
                        <Text style={[styles.slotsEmptyText, { color: theme.colors.placeholder }]}>
                          No open test slots available on this date. Please choose another date above.
                        </Text>
                      </View>
                    ) : (
                      <View style={styles.slotsGrid}>
                        {freeSlots.map((slot) => {
                          const isSlotSelected = selectedTime === slot.time;
                          return (
                            <TouchableOpacity
                              key={slot.time}
                              style={[
                                styles.slotChip,
                                {
                                  backgroundColor: isSlotSelected ? theme.colors.primary : theme.colors.card,
                                  borderColor: isSlotSelected ? theme.colors.primary : theme.colors.border,
                                }
                              ]}
                              onPress={() => {
                                setSelectedTime(slot.time);
                                setSelectedSlot(slot);
                              }}
                            >
                              <MaterialCommunityIcons
                                name="clock-time-four-outline"
                                size={14}
                                color={isSlotSelected ? '#FFFFFF' : theme.colors.secondary}
                                style={{ marginRight: 4 }}
                              />
                              <Text style={[styles.slotChipText, { color: isSlotSelected ? '#FFFFFF' : theme.colors.text }]}>
                                {slot.time}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    )}
                  </View>
                ) : (
                  <View style={styles.flowSection}>
                    <View style={styles.flowSectionHeader}>
                      <MaterialCommunityIcons name="store-clock-outline" size={18} color={theme.colors.primary} style={{ marginRight: 6 }} />
                      <Text style={[styles.flowSectionTitle, { color: theme.colors.text }]}>
                        3. Workshop Drop-Off Intake
                      </Text>
                    </View>
                    <Text style={[styles.flowSectionSubtitle, { color: theme.colors.placeholder }]}>
                      No fixed 45-min time slot needed for non-MOT services
                    </Text>

                    <View style={[styles.dateOnlyNoticeCard, { backgroundColor: theme.colors.card, borderColor: theme.colors.primary + '30' }]}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
                        <View style={[styles.dateOnlyIconCircle, { backgroundColor: theme.colors.primary + '15' }]}>
                          <MaterialCommunityIcons name="car-wrench" size={22} color={theme.colors.primary} />
                        </View>
                        <View style={{ marginLeft: 12, flex: 1 }}>
                          <Text style={[styles.dateOnlyCardTitle, { color: theme.colors.text }]}>
                            Full-Day Workshop Drop-Off
                          </Text>
                          <Text style={{ fontSize: 12, color: theme.colors.primary, fontFamily: fonts.bold, marginTop: 2 }}>
                            Operating Hours: 08:00 – 18:00
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.dateOnlyCardBody, { color: theme.colors.placeholder }]}>
                        Bring your car to {garage.name} on {formatDisplayDate(selectedDate)}. Garage staff will receive notification of your request to accept or reject as before, and will work on your vehicle during workshop hours.
                      </Text>
                    </View>
                  </View>
                )}

                {/* 4. Booking Summary Card */}
                <View style={[styles.summaryCard, { backgroundColor: theme.colors.card, borderColor: theme.colors.border }]}>
                  <Text style={[styles.summaryCardTitle, { color: theme.colors.text }]}>
                    Booking Appointment Summary
                  </Text>

                  <View style={styles.summaryRow}>
                    <Text style={[styles.summaryLabel, { color: theme.colors.placeholder }]}>Garage / Station:</Text>
                    <Text style={[styles.summaryValue, { color: theme.colors.text }]}>{garage.name}</Text>
                  </View>

                  <View style={styles.summaryRow}>
                    <Text style={[styles.summaryLabel, { color: theme.colors.placeholder }]}>Selected Services:</Text>
                    <Text style={[styles.summaryValue, { color: theme.colors.text, fontWeight: 'bold' }]}>
                      {selectedServiceNames || selectedMotService?.name || 'Services'}
                    </Text>
                  </View>

                  <View style={styles.summaryRow}>
                    <Text style={[styles.summaryLabel, { color: theme.colors.placeholder }]}>Estimated Duration:</Text>
                    <Text style={[styles.summaryValue, { color: theme.colors.text }]}>
                      ~{totalSelectedDuration} mins
                    </Text>
                  </View>

                  <View style={styles.summaryRow}>
                    <Text style={[styles.summaryLabel, { color: theme.colors.placeholder }]}>Vehicle:</Text>
                    <Text style={[styles.summaryValue, { color: theme.colors.text, fontWeight: 'bold' }]}>
                      {selectedVehicle ? `${selectedVehicle.registrationNumber} (${selectedVehicle.make} ${selectedVehicle.model})` : 'None Selected'}
                    </Text>
                  </View>

                  {activeCcBracket ? (
                    <View style={styles.summaryRow}>
                      <Text style={[styles.summaryLabel, { color: theme.colors.placeholder }]}>Engine CC Tier:</Text>
                      <Text style={[styles.summaryValue, { color: theme.colors.text }]}>
                        {activeCcBracket} ({CC_BRACKET_NAMES[activeCcBracket] || 'Standard'})
                      </Text>
                    </View>
                  ) : null}

                  <View style={styles.summaryRow}>
                    <Text style={[styles.summaryLabel, { color: theme.colors.placeholder }]}>Mobility / Delivery:</Text>
                    <Text style={[styles.summaryValue, { color: theme.colors.text }]}>
                      {selectedMobilityOption === 'collectAndDeliver' 
                        ? `Collect & Deliver (+£${deliveryFee.toFixed(2)})`
                        : selectedMobilityOption === 'courtesyCar'
                        ? `Courtesy Car (+£${deliveryFee.toFixed(2)})`
                        : 'Customer Drop-off (Free)'}
                    </Text>
                  </View>

                  <View style={styles.summaryRow}>
                    <Text style={[styles.summaryLabel, { color: theme.colors.placeholder }]}>Appointment:</Text>
                    <Text style={[styles.summaryValue, { color: theme.colors.primary, fontWeight: 'bold' }]}>
                      {hasMot 
                        ? (selectedDate && selectedTime ? `${formatDisplayDate(selectedDate)} at ${selectedTime}` : 'Select date & slot')
                        : (selectedDate ? `${formatDisplayDate(selectedDate)} (Full-Day Drop-off)` : 'Select date')}
                    </Text>
                  </View>

                  <View style={[styles.summaryRow, { borderBottomWidth: 0, paddingTop: 10 }]}>
                    <Text style={[styles.summaryTotalLabel, { color: theme.colors.text }]}>Total Fee:</Text>
                    <Text style={[styles.summaryTotalPrice, { color: theme.colors.primary }]}>
                      £{totalSelectedPrice.toFixed(2)}
                    </Text>
                  </View>
                </View>

                {/* 5. Submit Booking Button */}
                {(() => {
                  const daysLeft = selectedVehicle ? getDaysUntilExpiry(selectedVehicle.motExpiryDate) : -1;
                  const isPendingApproval = selectedVehicle?.status === 'Pending';
                  const isRejected = selectedVehicle?.status === 'Rejected';
                  const hasPendingBooking = selectedVehicle && alerts.some(a => 
                    a.type === 'BOOKED' && 
                    a.registrationNumber?.toUpperCase() === selectedVehicle.registrationNumber?.toUpperCase() && 
                    a.status === 'Pending'
                  );
                  const hasApprovedBooking = selectedVehicle && alerts.some(a => 
                    a.type === 'BOOKED' && 
                    a.registrationNumber?.toUpperCase() === selectedVehicle.registrationNumber?.toUpperCase() && 
                    (a.status === 'Approved' || a.status === 'In Progress' || a.status === 'InProgress')
                  );
                  const isVehicleEligible = selectedVehicle && !isPendingApproval && !isRejected && !hasPendingBooking && !hasApprovedBooking;

                  let buttonLabel = `Confirm Booking • £${totalSelectedPrice.toFixed(2)}`;
                  if (!selectedVehicle) buttonLabel = 'Select a Vehicle';
                  else if (isPendingApproval) buttonLabel = 'Registration Pending Approval';
                  else if (isRejected) buttonLabel = 'Registration Rejected';
                  else if (hasPendingBooking) buttonLabel = 'Booking Already Pending';
                  else if (hasApprovedBooking) buttonLabel = 'Vehicle Already Booked';
                  else if (!selectedDate) buttonLabel = 'Select an Appointment Date';
                  else if (hasMot && !selectedTime) buttonLabel = 'Select an Available Slot';

                  const canSubmit = isVehicleEligible && selectedDate && (hasMot ? Boolean(selectedTime) : true) && !submittingBooking;

                  return (
                    <TouchableOpacity
                      style={[
                        styles.primaryActionBtn,
                        { 
                          backgroundColor: canSubmit ? theme.colors.primary : (theme.colors.placeholder + '30'),
                          elevation: canSubmit ? 1 : 0,
                          marginBottom: 28,
                        }
                      ]}
                      disabled={!canSubmit}
                      onPress={handleConfirmBooking}
                    >
                      {submittingBooking ? (
                        <ActivityIndicator color="#FFFFFF" size="small" />
                      ) : (
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                          <MaterialCommunityIcons 
                            name={canSubmit ? "calendar-check" : "alert-circle-outline"} 
                            size={18} 
                            color={canSubmit ? "#FFFFFF" : theme.colors.placeholder} 
                            style={{ marginRight: 8 }} 
                          />
                          <Text style={[styles.primaryActionBtnText, { color: canSubmit ? "#FFFFFF" : theme.colors.placeholder }]}>
                            {buttonLabel}
                          </Text>
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                })()}
              </ScrollView>
            )}
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      {/* Service Engine CC Pricing Breakdown Modal */}
      <Modal
        visible={Boolean(ccModalService)}
        transparent
        animationType="slide"
        onRequestClose={() => setCcModalService(null)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' }}>
          <View
            style={{
              backgroundColor: theme.colors.card,
              borderTopLeftRadius: 20,
              borderTopRightRadius: 20,
              maxHeight: '85%',
              paddingBottom: Platform.OS === 'ios' ? 24 : 16,
            }}
          >
            {ccModalService ? (() => {
              const modalCcRates = hasServiceCcPricing(ccModalService);
              const modalSelected = isServiceSelected(ccModalService);
              const modalCurrentPrice = getServiceEffectivePrice(ccModalService);
              const svcKey = String(ccModalService._id || ccModalService.id || ccModalService.name);
              const callMeta = getCallToBookMeta(svcKey);

              return (
                <>
                  {/* Modal Header */}
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingHorizontal: 18,
                      paddingVertical: 14,
                      borderBottomWidth: 1,
                      borderBottomColor: theme.colors.border,
                    }}
                  >
                    <View style={{ flex: 1, marginRight: 10 }}>
                      <Text style={{ fontSize: 16.5, fontFamily: fonts.bold, color: theme.colors.text }}>
                        {ccModalService.name}
                      </Text>
                      <Text style={{ fontSize: 11.5, fontFamily: fonts.medium, color: theme.colors.placeholder, marginTop: 2 }}>
                        {ccModalService.category || 'Workshop Service'} • {ccModalService.duration || 45} mins • {garage?.name}
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => setCcModalService(null)}
                      style={{
                        width: 32,
                        height: 32,
                        borderRadius: 16,
                        backgroundColor: theme.colors.background,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <MaterialCommunityIcons name="close" size={18} color={theme.colors.text} />
                    </TouchableOpacity>
                  </View>

                  <ScrollView style={{ paddingHorizontal: 18, paddingTop: 14 }} showsVerticalScrollIndicator={false}>
                    {ccModalService.description && ccModalService.description.trim() ? (
                      <Text style={{ fontSize: 12.5, fontFamily: fonts.regular, color: theme.colors.placeholder, lineHeight: 18, marginBottom: 12 }}>
                        {ccModalService.description.trim()}
                      </Text>
                    ) : null}

                    {/* Active Vehicle Context Pill */}
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: 10,
                        borderRadius: 10,
                        backgroundColor: theme.colors.primary + '10',
                        borderWidth: 1,
                        borderColor: theme.colors.primary + '30',
                        marginBottom: 14,
                      }}
                    >
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <Text style={{ fontSize: 10.5, fontFamily: fonts.bold, color: theme.colors.primary, textTransform: 'uppercase' }}>
                          {selectedVehicle ? 'Your Selected Vehicle' : 'Default Estimate Band'}
                        </Text>
                        <Text style={{ fontSize: 12.5, fontFamily: fonts.semiBold, color: theme.colors.text, marginTop: 2 }}>
                          {selectedVehicle
                            ? `${selectedVehicle.registrationNumber || selectedVehicle.registration || ''} ${selectedVehicle.make || ''} ${selectedVehicle.model || ''} (${CC_BRACKET_NAMES[activeCcBracket]})`.trim()
                            : `Standard ${CC_BRACKET_NAMES[activeCcBracket]} Band`}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 16, fontFamily: fonts.extraBold, color: theme.colors.primary }}>
                        £{modalCurrentPrice.toFixed(2)}
                      </Text>
                    </View>

                    {modalCcRates ? (
                      <>
                        <Text style={{ fontSize: 12.5, fontFamily: fonts.bold, color: theme.colors.text, marginBottom: 8 }}>
                          Rates According to Engine Size (CC)
                        </Text>
                        <View style={{ gap: 8, marginBottom: 16 }}>
                          {ENGINE_CC_BANDS.map((band) => {
                            const tierPrice = resolveGarageServicePrice(ccModalService, garage?.pricing, band.key, []);
                            const isActiveBand = activeCcBracket === band.key;
                            return (
                              <View
                                key={band.key}
                                style={{
                                  flexDirection: 'row',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  paddingVertical: 10,
                                  paddingHorizontal: 12,
                                  borderRadius: 10,
                                  borderWidth: isActiveBand ? 1.5 : 1,
                                  borderColor: isActiveBand ? theme.colors.primary : theme.colors.border,
                                  backgroundColor: isActiveBand ? theme.colors.primary + '12' : theme.colors.background,
                                }}
                              >
                                <View style={{ flex: 1, marginRight: 10 }}>
                                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                    <Text style={{ fontSize: 13.5, fontFamily: fonts.bold, color: theme.colors.text }}>
                                      {band.label}
                                    </Text>
                                    {isActiveBand && (
                                      <View style={{ backgroundColor: theme.colors.primary, paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 4 }}>
                                        <Text style={{ fontSize: 9.5, fontFamily: fonts.bold, color: '#FFFFFF' }}>
                                          {selectedVehicle ? 'Your Car' : 'Default'}
                                        </Text>
                                      </View>
                                    )}
                                  </View>
                                  <Text style={{ fontSize: 11, fontFamily: fonts.regular, color: theme.colors.placeholder, marginTop: 1 }}>
                                    {band.subtitle}
                                  </Text>
                                </View>
                                <Text style={{ fontSize: 15, fontFamily: fonts.extraBold, color: isActiveBand ? theme.colors.primary : theme.colors.text }}>
                                  £{tierPrice.toFixed(2)}
                                </Text>
                              </View>
                            );
                          })}
                        </View>
                      </>
                    ) : (
                      <View
                        style={{
                          padding: 14,
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: theme.colors.border,
                          backgroundColor: theme.colors.background,
                          marginBottom: 16,
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                        }}
                      >
                        <View style={{ flex: 1, marginRight: 10 }}>
                          <Text style={{ fontSize: 13, fontFamily: fonts.bold, color: theme.colors.text }}>
                            Fixed Price (All Engine Sizes)
                          </Text>
                          <Text style={{ fontSize: 11.5, fontFamily: fonts.regular, color: theme.colors.placeholder, marginTop: 2 }}>
                            Same rate applies regardless of engine CC.
                          </Text>
                        </View>
                        <Text style={{ fontSize: 16, fontFamily: fonts.extraBold, color: theme.colors.primary }}>
                          £{modalCurrentPrice.toFixed(2)}
                        </Text>
                      </View>
                    )}
                  </ScrollView>

                  {/* Modal Bottom Actions */}
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      paddingHorizontal: 18,
                      paddingTop: 10,
                      borderTopWidth: 1,
                      borderTopColor: theme.colors.border,
                    }}
                  >
                    <TouchableOpacity
                      style={{
                        flex: 1,
                        paddingVertical: 11,
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: modalSelected ? '#EF4444' : theme.colors.primary,
                        backgroundColor: modalSelected ? '#EF444410' : theme.colors.primary + '12',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                      onPress={() => {
                        toggleSelectService(ccModalService);
                        setCcModalService(null);
                      }}
                    >
                      <Text style={{ fontSize: 13, fontFamily: fonts.bold, color: modalSelected ? '#EF4444' : theme.colors.primary }}>
                        {modalSelected ? 'Remove Selection' : 'Select Service'}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={{
                        flex: 1.2,
                        paddingVertical: 11,
                        borderRadius: 10,
                        backgroundColor: isConciergeBooking ? callMeta.bg : theme.colors.primary,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                      disabled={isConciergeBooking ? callMeta.disabled : false}
                      onPress={() => {
                        const targetSvc = ccModalService;
                        setCcModalService(null);
                        if (isConciergeBooking) {
                          handleCallToBook(targetSvc, svcKey);
                        } else {
                          handleOpenBookingModal(targetSvc);
                        }
                      }}
                    >
                      <Text style={{ fontSize: 13, fontFamily: fonts.bold, color: isConciergeBooking ? callMeta.textColor : '#FFFFFF' }}>
                        {isConciergeBooking ? callMeta.text : 'Book This Service'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </>
              );
            })() : null}
          </View>
        </View>
      </Modal>

      {/* Login Required Modal */}
      <LoginRequiredModal
        visible={isLoginModalVisible}
        onClose={() => setIsLoginModalVisible(false)}
        onLogin={() => navigation.navigate('Login')}
        title="Please Login First"
        message={`You need to be logged in to book an appointment with ${garage?.name || 'this garage'}. Please sign in to your customer account to continue.`}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 130,
  },
  contentContainer: {
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  headerCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    marginBottom: 12,
    elevation: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  logo: {
    width: 56,
    height: 56,
    borderRadius: 8,
  },
  avatarPlaceholder: {
    width: 56,
    height: 56,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: {
    fontFamily: fonts.bold,
    fontSize: 22,
  },
  headerInfo: {
    marginLeft: 12,
    flex: 1,
  },
  garageName: {
    fontFamily: fonts.bold,
    fontSize: 16,
    marginBottom: 2,
  },
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  ratingText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    marginLeft: 4,
  },
  distanceText: {
    fontFamily: fonts.regular,
    fontSize: 12,
  },
  description: {
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 16,
  },
  sectionCard: {
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 12,
    elevation: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.02,
    shadowRadius: 2,
  },
  sectionTitle: {
    fontFamily: fonts.bold,
    fontSize: 14,
    marginBottom: 8,
  },
  infoItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  infoIcon: {
    marginRight: 8,
  },
  infoText: {
    fontFamily: fonts.regular,
    fontSize: 12,
    flex: 1,
    lineHeight: 16,
  },
  servicesSection: {
    marginTop: 4,
  },
  categoryPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    marginRight: 6,
  },
  categoryPillText: {
    fontFamily: fonts.medium,
    fontSize: 12,
  },
  serviceSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 4,
    marginBottom: 12,
  },
  serviceSearchInput: {
    fontFamily: fonts.regular,
    flex: 1,
    fontSize: 12,
    padding: 0,
  },
  serviceEmptyBox: {
    padding: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 12,
  },
  serviceEmptyText: {
    fontFamily: fonts.regular,
    fontSize: 12,
    marginTop: 8,
    textAlign: 'center',
  },
  serviceCard: {
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 12,
    elevation: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.02,
    shadowRadius: 2,
  },
  serviceIconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
  },
  serviceInfo: {
    flex: 1,
    paddingRight: 4,
  },
  serviceName: {
    fontFamily: fonts.bold,
    fontSize: 14,
  },
  categoryBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 4,
    borderWidth: 1,
  },
  categoryBadgeText: {
    fontFamily: fonts.bold,
    fontSize: 9,
  },
  serviceMeta: {
    fontFamily: fonts.medium,
    fontSize: 11,
  },
  serviceDescText: {
    fontFamily: fonts.regular,
    fontSize: 11,
    lineHeight: 15,
    marginTop: 4,
  },
  serviceCardBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 0.5,
  },
  servicePriceText: {
    fontFamily: fonts.extraBold,
    fontSize: 16,
  },
  bookBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 6,
    justifyContent: 'center',
  },
  bookBtnText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 12,
  },
  selectedServiceBanner: {
    padding: 12,
    borderRadius: 10,
    marginTop: 6,
  },
  serviceSwitchChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
  },
  serviceSwitchChipText: {
    fontFamily: fonts.medium,
    fontSize: 11,
  },
  retryButton: {
    marginTop: 12,
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderRadius: 6,
  },
  imagesCarousel: {
    height: 160,
    width: '100%',
  },
  carouselContainer: {
    position: 'relative',
    height: 160,
    width: '100%',
  },
  carouselBadge: {
    position: 'absolute',
    bottom: 10,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
  },
  carouselBadgeText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 11,
  },
  galleryThumbContainer: {
    width: 104,
    height: 74,
    borderRadius: 8,
    borderWidth: 1.5,
    overflow: 'hidden',
    backgroundColor: '#F3F4F6',
  },
  galleryThumb: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  galleryThumbLabel: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    paddingVertical: 2,
    paddingHorizontal: 4,
    alignItems: 'center',
  },
  galleryThumbText: {
    fontFamily: fonts.semiBold,
    color: '#FFFFFF',
    fontSize: 9,
  },
  carouselImage: {
    height: 160,
    resizeMode: 'cover',
  },
  heroImage: {
    height: 160,
    resizeMode: 'cover',
  },

  // Modal Flow Styles
  modalSafeArea: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  modalHeaderTitle: {
    fontFamily: fonts.bold,
    fontSize: 16,
  },
  modalHeaderSubtitle: {
    fontFamily: fonts.regular,
    fontSize: 11,
    marginTop: 2,
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalScrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  flowSection: {
    marginBottom: 20,
  },
  flowSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
  },
  flowSectionTitle: {
    fontFamily: fonts.bold,
    fontSize: 14,
  },
  flowSectionSubtitle: {
    fontFamily: fonts.regular,
    fontSize: 11,
    marginBottom: 10,
    lineHeight: 15,
  },
  emptyVehicleNotice: {
    padding: 16,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    marginTop: 6,
  },
  emptyVehicleText: {
    fontFamily: fonts.regular,
    fontSize: 12,
    marginTop: 8,
    textAlign: 'center',
  },
  enterVrnBtn: {
    marginTop: 10,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 6,
  },
  enterVrnBtnText: {
    fontFamily: fonts.bold,
    fontSize: 12,
  },
  vehicleSelectItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 10,
    marginBottom: 8,
    borderWidth: 1,
    elevation: 0,
    shadowColor: 'transparent',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0,
    shadowRadius: 0,
  },
  plateContainerSmall: {
    flexDirection: 'row',
    height: 30,
    backgroundColor: '#FFD300',
    borderRadius: 4,
    overflow: 'hidden',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#000',
    marginRight: 12,
  },
  ukStripSmall: {
    width: 18,
    height: '100%',
    backgroundColor: '#0A4E9B',
    justifyContent: 'center',
    alignItems: 'center',
  },
  ukStripTextSmall: {
    fontFamily: fonts.extraBold,
    color: '#FFF',
    fontSize: 7,
  },
  plateTextSmall: {
    fontFamily: fonts.extraBold,
    paddingHorizontal: 8,
    fontSize: 12,
    color: '#000',
    letterSpacing: 0.5,
  },
  vehicleSelectInfo: {
    flex: 1,
  },
  vehicleSelectMake: {
    fontFamily: fonts.bold,
    fontSize: 13,
  },
  vehicleSelectExpiry: {
    fontFamily: fonts.regular,
    fontSize: 11,
  },

  calendarCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginTop: 6,
  },
  calendarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  calNavBtn: {
    padding: 6,
    borderRadius: 8,
  },
  calendarTitle: {
    fontFamily: fonts.bold,
    fontSize: 14,
  },
  weekdayRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0, 0, 0, 0.06)',
    paddingBottom: 6,
    marginBottom: 8,
  },
  weekdayText: {
    fontFamily: fonts.bold,
    width: '14.2%',
    textAlign: 'center',
    fontSize: 11,
  },
  daysGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 6,
  },
  dayCell: {
    width: '14.2%',
    height: 36,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dayCellText: {
    fontFamily: fonts.medium,
    fontSize: 13,
  },
  calendarSelectedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
  },
  calendarSelectedText: {
    fontFamily: fonts.medium,
    fontSize: 12,
  },
  slotsLoadingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: 'center',
  },
  slotsLoadingText: {
    fontFamily: fonts.medium,
    fontSize: 12,
    marginLeft: 8,
  },
  slotsEmptyContainer: {
    padding: 16,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  slotsEmptyText: {
    fontFamily: fonts.regular,
    fontSize: 12,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 16,
  },
  slotsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  slotChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
  },
  slotChipText: {
    fontFamily: fonts.bold,
    fontSize: 13,
  },
  summaryCard: {
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 16,
  },
  summaryCardTitle: {
    fontFamily: fonts.bold,
    fontSize: 13,
    marginBottom: 10,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 0.5,
    borderBottomColor: 'rgba(150, 150, 150, 0.2)',
  },
  summaryLabel: {
    fontFamily: fonts.regular,
    fontSize: 12,
  },
  summaryValue: {
    fontFamily: fonts.semiBold,
    fontSize: 12,
    maxWidth: '65%',
    textAlign: 'right',
  },
  summaryTotalLabel: {
    fontFamily: fonts.bold,
    fontSize: 14,
  },
  summaryTotalPrice: {
    fontFamily: fonts.extraBold,
    fontSize: 16,
  },
  primaryActionBtn: {
    height: 46,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
  },
  primaryActionBtnText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 14,
  },
  secondaryActionBtn: {
    height: 42,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  secondaryActionBtnText: {
    fontFamily: fonts.bold,
    fontSize: 13,
  },
  successContainer: {
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    flexGrow: 1,
  },
  successIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#10B981',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  successTitle: {
    fontFamily: fonts.bold,
    fontSize: 20,
    marginBottom: 8,
    textAlign: 'center',
  },
  successSubtitle: {
    fontFamily: fonts.regular,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
    paddingHorizontal: 12,
  },
  dvsaNoticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 6,
    marginBottom: 8,
  },
  dvsaNoticeText: {
    fontFamily: fonts.regular,
    fontSize: 11,
    flex: 1,
    lineHeight: 15,
  },
  eligibilityBadge: {
    marginLeft: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  eligibilityBadgeText: {
    fontFamily: fonts.bold,
    fontSize: 9,
  },
  inlineNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 8,
  },
  inlineNoticeText: {
    fontFamily: fonts.regular,
    fontSize: 11,
    flex: 1,
    lineHeight: 15,
  },
  smallDirectionsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  smallDirectionsBtnText: {
    fontFamily: fonts.bold,
    fontSize: 11,
  },
  fullDirectionsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    borderRadius: 8,
    marginTop: 12,
  },
  fullDirectionsBtnText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 13,
  },
  topHeaderBar: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    borderBottomWidth: 1,
  },
  headerBackBtn: {
    padding: 6,
    width: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topHeaderTitle: {
    fontFamily: fonts.bold,
    flex: 1,
    fontSize: 17,
    textAlign: 'center',
    marginHorizontal: 8,
  },
  headerInfoBtn: {
    padding: 6,
    width: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewInfoPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 12,
  },
  viewInfoPillText: {
    fontFamily: fonts.bold,
    flex: 1,
    fontSize: 12,
  },
  infoModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  infoModalContainer: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '85%',
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingBottom: Platform.OS === 'ios' ? 24 : 16,
  },
  infoModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  infoModalTitle: {
    fontFamily: fonts.bold,
    fontSize: 16,
  },
  infoModalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoModalBody: {
    padding: 16,
    gap: 12,
  },
  infoModalSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  infoModalLogo: {
    width: 52,
    height: 52,
    borderRadius: 10,
  },
  infoModalGarageName: {
    fontFamily: fonts.bold,
    fontSize: 16,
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
  infoModalBlock: {
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  infoModalBlockTitle: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  infoModalText: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 18,
  },
  infoModalDesc: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 18,
  },
  infoDirectionsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 8,
    marginTop: 10,
  },
  infoDirectionsBtnText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 13,
  },
  callBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
  },
  callBtnText: {
    fontFamily: fonts.bold,
    fontSize: 12,
  },
  infoModalDoneBtn: {
    marginHorizontal: 16,
    marginTop: 8,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  infoModalDoneBtnText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 14,
  },
  infoModalLogoTouch: {
    position: 'relative',
  },
  photoCountBadge: {
    position: 'absolute',
    bottom: -4,
    right: -4,
    backgroundColor: '#0F172A',
    borderRadius: 10,
    paddingHorizontal: 5,
    paddingVertical: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    borderWidth: 1,
    borderColor: '#334155',
  },
  photoCountBadgeText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 9,
  },
  infoThumbWrap: {
    width: 64,
    height: 64,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  infoThumbImg: {
    width: '100%',
    height: '100%',
  },
  infoThumbOverlay: {
    position: 'absolute',
    bottom: 2,
    right: 2,
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  infoThumbOverlayText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 9,
  },
  galleryTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  galleryCloseBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.12)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  galleryCounterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
  },
  galleryCounterText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 13,
  },
  galleryMainImageContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  galleryMainImage: {
    width: '100%',
    height: '100%',
  },
  galleryNavArrow: {
    position: 'absolute',
    top: '50%',
    marginTop: -22,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  galleryNavArrowLeft: {
    left: 12,
  },
  galleryNavArrowRight: {
    right: 12,
  },
  galleryCaptionBar: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  galleryGarageTitle: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 15,
  },
  galleryGarageSubtitle: {
    fontFamily: fonts.regular,
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 2,
  },
  galleryThumbnailContainer: {
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#1E293B',
  },
  galleryThumbnailScroll: {
    paddingHorizontal: 16,
    gap: 8,
  },
  galleryStripThumbTouch: {
    width: 54,
    height: 54,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  galleryStripThumbActive: {
    borderColor: '#3B82F6',
  },
  galleryStripThumbImg: {
    width: '100%',
    height: '100%',
  },
  galleryEmptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  galleryEmptyStateText: {
    fontFamily: fonts.semiBold,
    color: '#94A3B8',
    fontSize: 14,
    marginTop: 10,
    textAlign: 'center',
  },
  addCarToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
  },
  addCarToggleText: {
    fontFamily: fonts.bold,
    fontSize: 12,
  },
  inlineAddCarCard: {
    padding: 14,
    borderRadius: 12,
    borderWidth: 1.5,
    marginVertical: 10,
  },
  inlineAddCarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  inlineAddCarTitle: {
    fontFamily: fonts.bold,
    fontSize: 14,
  },
  plateInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 42,
    backgroundColor: '#FFD300',
    borderWidth: 1.5,
    borderColor: '#000000',
    borderRadius: 8,
    overflow: 'hidden',
    marginBottom: 10,
  },
  ukPlateStrip: {
    width: 32,
    height: '100%',
    backgroundColor: '#0A4E9B',
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 2,
  },
  ukFlagEmoji: {
    fontFamily: fonts.regular,
    fontSize: 10,
  },
  ukStripLabel: {
    fontFamily: fonts.extraBold,
    color: '#FFFFFF',
    fontSize: 8,
  },
  plateInputField: {
    fontFamily: fonts.extraBold,
    flex: 1,
    fontSize: 15,
    color: '#000000',
    textAlign: 'center',
    height: '100%',
    padding: 0,
    letterSpacing: 1,
  },
  plateLookupBtn: {
    height: '100%',
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
    flexDirection: 'row',
  },
  plateLookupBtnText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 11,
  },
  lookupSuccessBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#10B98115',
    borderColor: '#10B98140',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 10,
  },
  lookupSuccessText: {
    fontFamily: fonts.semiBold,
    fontSize: 11,
    color: '#10B981',
    flex: 1,
  },
  formRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  formCol: {
    flex: 1,
  },
  formLabel: {
    fontFamily: fonts.semiBold,
    fontSize: 11,
    marginBottom: 4,
  },
  fieldErrorText: {
    fontFamily: fonts.medium,
    fontSize: 11,
    marginTop: 4,
  },
  formInputField: {
    fontFamily: fonts.regular,
    height: 40,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 13,
  },
  cancelCarFormBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelCarFormText: {
    fontFamily: fonts.semiBold,
    fontSize: 12,
  },
  saveCarSubmitBtn: {
    paddingVertical: 10,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    flexDirection: 'row',
  },
  saveCarSubmitBtnText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 13,
  },
  addAnotherCarDashedBtn: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    marginTop: 10,
  },
  addAnotherCarText: {
    fontFamily: fonts.bold,
    fontSize: 13,
    marginLeft: 6,
  },
  serviceSelectToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  serviceSelectToggleText: {
    fontFamily: fonts.medium,
    fontSize: 12,
  },
  floatingBottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 24 : 12,
    elevation: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
  },
  floatingBarServicesListWrap: {
    marginBottom: 8,
    width: '100%',
  },
  floatingBottomMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
  selectedServiceItemPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 8,
    paddingRight: 4,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    marginRight: 6,
  },
  selectedServiceItemName: {
    fontFamily: fonts.bold,
    fontSize: 12,
    marginRight: 6,
    maxWidth: 160,
  },
  selectedServicePillPriceBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  selectedServiceItemPrice: {
    fontFamily: fonts.extraBold,
    fontSize: 12,
  },
  floatingBarTotalLabel: {
    fontFamily: fonts.semiBold,
    fontSize: 11,
    marginBottom: 2,
  },
  floatingBarPriceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  floatingBarCurrency: {
    fontFamily: fonts.extraBold,
    fontSize: 18,
    marginRight: 2,
  },
  floatingBarLargeAmount: {
    fontFamily: fonts.extraBold,
    fontSize: 26,
    letterSpacing: -0.5,
  },
  floatingSelectedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    marginRight: 4,
  },
  floatingSelectedBadgeText: {
    fontFamily: fonts.extraBold,
    fontSize: 9.5,
    letterSpacing: 0.3,
  },
  floatingBarModeText: {
    fontFamily: fonts.semiBold,
    fontSize: 11,
    flex: 1,
  },
  floatingBarActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 12,
    elevation: 3,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 3,
  },
  floatingBarActionText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 15,
    letterSpacing: 0.2,
  },
  multiServiceTotalStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 2,
    marginBottom: 8,
  },
  dateOnlyNoticeCard: {
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 6,
  },
  dateOnlyIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dateOnlyCardTitle: {
    fontFamily: fonts.bold,
    fontSize: 14,
  },
  dateOnlyCardBody: {
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 18,
  },
  bookingModeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  bookingModeBadgeText: {
    fontFamily: fonts.bold,
    fontSize: 11,
  },
  removeServicePillBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  addMoreSectionCard: {
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 10,
  },
  addMoreHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  addMoreIconBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 6,
  },
  addMoreHeaderTitle: {
    fontFamily: fonts.bold,
    fontSize: 13,
  },
  addMoreCountBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
  },
  addMoreCountBadgeText: {
    fontFamily: fonts.bold,
    fontSize: 10,
  },
  addMoreSubtitleText: {
    fontFamily: fonts.regular,
    fontSize: 11,
    marginBottom: 10,
  },
  addMoreCardsList: {
    gap: 8,
  },
  addMoreItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  addMoreIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
  },
  addMoreDetailsCol: {
    flex: 1,
    marginRight: 8,
  },
  addMoreItemName: {
    fontFamily: fonts.bold,
    fontSize: 13,
  },
  addMoreCatBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 0.5,
  },
  addMoreCatBadgeText: {
    fontFamily: fonts.bold,
    fontSize: 9,
  },
  addMoreActionsCol: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  addMoreItemPrice: {
    fontFamily: fonts.extraBold,
    fontSize: 13,
    marginBottom: 4,
  },
  addMoreAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  addMoreAddBtnText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 11,
  },
  allIncludedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 8,
  },
  allIncludedText: {
    fontFamily: fonts.semiBold,
    fontSize: 12,
  },
  conciergeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  conciergeBannerTitle: {
    fontFamily: fonts.extraBold,
    fontSize: 13,
  },
  conciergeBannerSubtitle: {
    fontFamily: fonts.regular,
    fontSize: 11.5,
    marginTop: 2,
    lineHeight: 16,
  },
  conciergeCallPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    marginLeft: 4,
  },
  conciergeCallPillText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: '#FFFFFF',
  },
  vehicleTierBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 8,
  },
  tierIconBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tierBannerVehicleName: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
  },
  tierBannerSub: {
    fontFamily: fonts.regular,
    fontSize: 11,
    marginTop: 1,
  },
  motComboBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 8,
  },
  mobilitySelectorRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 8,
  },
  mobilityPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderRadius: 6,
    borderWidth: 1,
  },
  mobilityPillText: {
    fontSize: 10.5,
    fontFamily: fonts.semiBold,
  },
});
