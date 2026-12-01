import React, { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Coordinates, requestUserLiveLocation, isWithinUKBoundary } from '../utils/mapUtils';
import { resetToLogin, isOnLoginScreen } from '../navigation/NavigationService';
import { decodeToken, isTokenExpired, msUntilAccessTokenRefresh, requestTokenRefresh, RefreshOutcome } from '../utils/authSession';

// Re-exported for existing importers (e.g. LoginScreen)
export { decodeToken, isTokenExpired };

export interface Customer {
  id: string;
  _id?: string;
  firstName: string;
  lastName: string;
  email: string;
  mobile: string;
  preferredContact: 'SMS' | 'Email' | 'WhatsApp';
  address?: string;
  createdDate: string;
  garageId?: string;
  garageIds?: string[];
  garageConsent?: boolean;
  garageConsentDate?: string;
}

export interface Vehicle {
  id: string;
  _id?: string;
  customerId: string;
  registrationNumber: string;
  make: string;
  model: string;
  year: string;
  motExpiryDate: string;
  lastServiceDate?: string;
  engineCapacity?: number;
  engineSize?: string;
  status: 'Active' | 'Sold' | 'Scrapped' | 'Pending' | 'Rejected';
  rejectionReason?: string;
}

export interface ServicingTierPrice {
  interim: number;
  full: number;
  major: number;
  oilChange?: number;
}

export interface GaragePricing {
  pricingModel?: 'TIERED_CC' | 'FLAT';
  useOverride?: boolean;
  labourRates?: {
    mechanical: number;
    ev: number;
  };
  servicing?: any;
  servicingTiers: {
    up_to_1200: ServicingTierPrice;
    '1201_to_1500': ServicingTierPrice;
    '1501_to_2000': ServicingTierPrice;
    '2001_to_2400': ServicingTierPrice;
    '2401_to_3500': ServicingTierPrice;
    '3501_plus': ServicingTierPrice;
  };
  mot?: {
    enabled?: boolean;
    class4Standalone?: number;
    comboWithFullMajor?: number;
    comboWithInterim?: number;
  };
  delivery?: {
    dropOff?: { enabled: boolean; price: number; leadDays: number; maxMiles: number };
    collectAndDeliver?: { enabled: boolean; price: number; leadDays: number; maxMiles: number };
    courtesyCar?: { enabled: boolean; price: number; leadDays: number };
  };
  customProducts?: Array<{
    name: string;
    category?: string;
    price: number;
    description?: string;
    isActive?: boolean;
  }>;
}

/** Resolves any UK vehicle CC or engine size string (e.g. 1598, "1598cc", "1.6L") to its BookMyGarage 6-tier bracket */
export function resolveEngineBracket(cc?: number | string | null): 'up_to_1200' | '1201_to_1500' | '1501_to_2000' | '2001_to_2400' | '2401_to_3500' | '3501_plus' {
  if (!cc) return '1501_to_2000';
  let num = typeof cc === 'number' ? cc : parseInt(String(cc).replace(/[^\d]/g, ''), 10);
  if (isNaN(num) || num <= 0) return '1501_to_2000';
  if (num <= 1200) return 'up_to_1200';
  if (num <= 1500) return '1201_to_1500';
  if (num <= 2000) return '1501_to_2000';
  if (num <= 2400) return '2001_to_2400';
  if (num <= 3500) return '2401_to_3500';
  return '3501_plus';
}

export const CC_BRACKET_NAMES: Record<string, string> = {
  up_to_1200: '0 - 1200cc',
  '1201_to_1500': '1201 - 1500cc',
  '1501_to_2000': '1501 - 2000cc',
  '2001_to_2400': '2001 - 2400cc',
  '2401_to_3500': '2401 - 3500cc',
  '3501_plus': '3501cc+',
};

const CLIENT_TO_DB_BRACKET: Record<string, string> = {
  up_to_1200: 'bracket_0_1200',
  '1201_to_1500': 'bracket_1201_1500',
  '1501_to_2000': 'bracket_1501_2000',
  '2001_to_2400': 'bracket_2001_2400',
  '2401_to_3500': 'bracket_2401_3500',
  '3501_plus': 'bracket_3501_plus',
};

export function getRoutineServiceKey(serviceName: string = ''): 'interim' | 'full' | 'major' | 'oilChange' | null {
  const n = serviceName.trim().toLowerCase();
  if (n.includes('interim')) return 'interim';
  if (n.includes('major')) return 'major';
  if (n.includes('full')) return 'full';
  if (n.includes('oil')) return 'oilChange';
  return null;
}

/**
 * Resolves the effective GBP price for any garage service given the customer's vehicle CC (or bracket)
 * and the currently selected services (for MOT combo discounts).
 */
export function resolveGarageServicePrice(
  service: any,
  garagePricing: any,
  engineCapacityOrBracket?: number | string | null,
  selectedServices: any[] = []
): number {
  if (!service) return 0;

  const clientBracket =
    engineCapacityOrBracket && CLIENT_TO_DB_BRACKET[String(engineCapacityOrBracket)]
      ? (String(engineCapacityOrBracket) as keyof typeof CLIENT_TO_DB_BRACKET)
      : resolveEngineBracket(engineCapacityOrBracket);
  const dbBracket = CLIENT_TO_DB_BRACKET[clientBracket] || 'bracket_1501_2000';

  const sName = (service.name || '').toLowerCase();
  const sCat = (service.category || '').toLowerCase();

  // 1. MOT Standalone vs Combo Discount
  if (sCat === 'mot' || /\bmot\b/i.test(sName)) {
    if (garagePricing?.mot) {
      const standalone = Number(garagePricing.mot.standalonePrice ?? garagePricing.mot.class4Standalone ?? service.price ?? 0);
      const hasFullOrMajor = selectedServices.some((s) => {
        const k = getRoutineServiceKey(s?.name);
        return k === 'full' || k === 'major';
      });
      const hasInterim = selectedServices.some((s) => getRoutineServiceKey(s?.name) === 'interim');

      if (hasFullOrMajor) {
        const combo = garagePricing.mot.comboWithFullMajor ?? garagePricing.mot.comboPriceWithService;
        if (combo !== undefined) return Number(combo);
      }
      if (hasInterim && garagePricing.mot.comboWithInterim !== undefined) {
        return Number(garagePricing.mot.comboWithInterim);
      }
      if (!isNaN(standalone) && standalone >= 0) return standalone;
    }
  }

  // 2. Per-service CC Pricing Matrix (for Super Admin catalog services like Engine Cleaning & approved Custom services)
  if (service.ccPricing?.enabled) {
    const ccVal = service.ccPricing[clientBracket] ?? service.ccPricing[dbBracket];
    if (ccVal !== undefined && ccVal !== null && !isNaN(Number(ccVal))) {
      return Number(ccVal);
    }
  }

  // 3. Routine Servicing 6-tier CC Matrix
  const routineKey = getRoutineServiceKey(service.name);
  if (routineKey && garagePricing) {
    let tierObj: any = null;
    if (garagePricing.servicingTiers && typeof garagePricing.servicingTiers === 'object') {
      tierObj = garagePricing.servicingTiers[clientBracket] || garagePricing.servicingTiers['1501_to_2000'];
    }
    if (!tierObj && garagePricing.servicing) {
      if (Array.isArray(garagePricing.servicing)) {
        tierObj = garagePricing.servicing.find((s: any) => s.bracket === clientBracket || s.bracket === dbBracket);
      } else if (typeof garagePricing.servicing === 'object') {
        tierObj = garagePricing.servicing[dbBracket] || garagePricing.servicing[clientBracket] || garagePricing.servicing.bracket_1501_2000;
      }
    }
    if (tierObj) {
      if (routineKey === 'oilChange' && (tierObj.oilChange !== undefined || tierObj.oilFilter !== undefined)) {
        return Number(tierObj.oilChange ?? tierObj.oilFilter);
      }
      if (tierObj[routineKey] !== undefined) {
        return Number(tierObj[routineKey]);
      }
    }
  }

  return Number(service.price) || 0;
}

/**
 * Builds the active, approved list of services offered by a garage directly from API data
 * (garage.services + explicitly enabled routine pricing). Strictly excludes unapproved custom services.
 */
export function buildGarageServicesFromApi(garage: any): any[] {
  if (!garage) return [];
  const rawServices = Array.isArray(garage.services) ? garage.services : [];
  const activeApproved = rawServices
    .filter((s: any) => s && s.isActive !== false && (!s.isCustom || s.status === 'Approved'))
    .map((s: any, idx: number) => ({
      ...s,
      _id: s._id || s.id || `g_svc_${idx}`,
      id: s.id || s._id || `g_svc_${idx}`,
      name: s.name,
      category: s.isCustom ? (s.category && s.category !== 'Others' ? s.category : 'Custom') : (s.category || 'Servicing'),
      duration: Number(s.duration) || 45,
      price: Number(s.price) || 0,
      description: s.description || '',
    }));

  if (activeApproved.length > 0) {
    return activeApproved;
  }

  // Only synthesize routine items if the garage explicitly configured CC pricing and has no garage.services array yet
  const gp = garage.pricing;
  if (!gp || !gp.isConfigured) {
    return [];
  }

  const list: any[] = [];
  if (gp.mot?.enabled !== false && (gp.mot?.standalonePrice !== undefined || gp.mot?.class4Standalone !== undefined)) {
    list.push({
      _id: 'svc_mot_class4',
      id: 'svc_mot_class4',
      name: 'MOT Test (Class 4)',
      category: 'MOT',
      duration: 45,
      description: 'Official DVSA Class 4 MOT inspection.',
      price: Number(gp.mot.standalonePrice ?? gp.mot.class4Standalone ?? 54.85),
    });
  }
  const stdTier = gp.servicingTiers?.['1501_to_2000'] || gp.servicing?.bracket_1501_2000;
  if (stdTier) {
    if (stdTier.full) {
      list.push({ _id: 'svc_full', id: 'svc_full', name: 'Full Service', category: 'Servicing', duration: 180, popular: true, price: Number(stdTier.full), description: 'Comprehensive annual full service.' });
    }
    if (stdTier.interim) {
      list.push({ _id: 'svc_interim', id: 'svc_interim', name: 'Interim Service', category: 'Servicing', duration: 90, price: Number(stdTier.interim), description: 'Essential 6-month interim service.' });
    }
    if (stdTier.major) {
      list.push({ _id: 'svc_major', id: 'svc_major', name: 'Major Service', category: 'Servicing', duration: 240, price: Number(stdTier.major), description: 'Master 24-month major service.' });
    }
    if (stdTier.oilChange) {
      list.push({ _id: 'svc_oil', id: 'svc_oil', name: 'Oil & Filter Change', category: 'Servicing', duration: 45, price: Number(stdTier.oilChange), description: 'Engine oil & filter renewal.' });
    }
  }
  return list;
}

export interface AlertNotification {
  id: string;
  _id?: string;
  /** Set when the customer dismissed this notification (hides the banner; booking status is unchanged) */
  customerDismissedAt?: string | null;
  type: 'NEW_VEHICLE' | 'SOLD' | 'BOOKED';
  customerName: string;
  customerId: string;
  customerEmail?: string;
  customerMobile?: string;
  registrationNumber: string;
  makeModel: string;
  date: string;
  status: 'Pending' | 'Approved' | 'Acknowledged' | 'In Progress' | 'InProgress' | 'Rejected' | 'Completed' | 'Cancelled';
  serviceStartedAt?: string;
  serviceStartedBy?: string;
  serviceCompletedAt?: string;
  serviceCompletedBy?: string;
  serviceNotes?: string;
  rejectionReason?: string;
  garageId?: string;
  garageName?: string;
  garageAddress?: string;
  garageCity?: string;
  garagePostcode?: string;
  garagePhone?: string;
  garageEmail?: string;
  garageLatitude?: number | string;
  garageLongitude?: number | string;
  garage?: any;
  serviceName?: string;
  services?: { name: string; category?: string; price: number; duration?: number }[];
  hasMot?: boolean;
  isDateOnly?: boolean;
  price?: number;
  duration?: number;
  slotTime?: string;
  slotNumber?: number;
  stationId?: string;
  stationName?: string;
  rescheduled?: boolean;
  cancellationReason?: string;
  invoiceId?: string;
  hasInvoice?: boolean;
  mobilityOption?: 'dropOff' | 'collectAndDeliver' | 'courtesyCar';
  deliveryFee?: number;
  engineBracket?: string;
  engineCapacity?: number;
  invoiceTotal?: number;
  cancelledBy?: string;
  cancelledAt?: string;
}

export interface AuditLog {
  id: string;
  date: string;
  activity: string;
  details: string;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'garage_admin' | 'staff' | 'customer';
  customerId?: string;
  garageId?: string;
}

export interface InvoiceLineItem {
  _id?: string;
  itemType: 'SERVICE' | 'PART' | 'LABOUR' | 'OTHER';
  inventoryItemId?: string;
  partNumber?: string;
  description: string;
  quantity: number;
  unit?: string;
  unitPrice: number;
  totalPrice: number;
  stockDeducted?: boolean;
  deductedQuantity?: number;
}

export interface Invoice {
  _id: string;
  invoiceNumber: string;
  bookingId: string;
  garageId: any;
  customerId?: string;
  customerName: string;
  customerEmail?: string;
  customerMobile?: string;
  customerAddress?: string;
  registrationNumber: string;
  makeModel?: string;
  items: InvoiceLineItem[];
  subtotal: number;
  vatRate: number;
  vatAmount: number;
  discountType?: 'FLAT' | 'PERCENT';
  discountValue?: number;
  discountAmount?: number;
  grandTotal: number;
  status: 'Draft' | 'Issued' | 'Paid' | 'Cancelled';
  paymentStatus: 'Pending' | 'Paid' | 'Partially Paid';
  paymentMethod: 'Card' | 'Cash' | 'Bank Transfer' | 'Online' | 'Pending';
  notes?: string;
  issuedAt?: string;
  paidAt?: string;
  createdByName?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface DynamicService {
  id: string;
  _id?: string;
  name: string;
  title: string;
  category: string;
  price: number;
  minPrice?: number;
  maxPrice?: number;
  garageCount?: number;
  duration?: number;
  icon: string;
  iconBg: string;
  iconColor: string;
  searchQuery: string;
  description?: string;
  isActive?: boolean;
  isFromGarage?: boolean;
  isCustom?: boolean;
  status?: string;
}

export interface ServiceCategory {
  id?: string;
  _id?: string;
  name: string;
  description?: string;
  icon: string;
  iconBg: string;
  iconColor: string;
  sortOrder?: number;
  isActive?: boolean;
  isDefault?: boolean;
}

interface DataContextType {
  customers: Customer[];
  vehicles: Vehicle[];
  alerts: AlertNotification[];
  audits: AuditLog[];
  token: string | null;
  refreshToken: string | null;
  setToken: (token: string | null) => void;
  setRefreshToken: (token: string | null) => void;
  setTokens: (accessToken: string | null, refreshToken: string | null) => void;
  refreshAccessToken: () => Promise<string | null>;
  /** Refreshes the session; only an 'invalid' outcome means the user must log in again */
  refreshSession: () => Promise<RefreshOutcome>;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  logout: () => Promise<void>;
  isLoggingOut: boolean;
  user: UserProfile | null;
  setUser: (user: UserProfile | null) => void;
  refreshData: () => Promise<void>;
  addCustomer: (customer: Omit<Customer, 'id' | 'createdDate'>) => Promise<string>;
  addVehicle: (vehicle: Omit<Vehicle, 'id'>) => Promise<any>;
  updateVehicleStatus: (vehicleId: string, status: 'Active' | 'Sold' | 'Scrapped' | 'Pending') => Promise<void>;
  deleteVehicle: (vehicleId: string) => Promise<void>;
  addAlert: (alert: Omit<AlertNotification, 'id' | 'status' | 'date'> & { status?: 'Pending' | 'Approved' | 'Acknowledged' | 'Rejected' | 'Completed' | 'Cancelled', date?: string, registrationNumber?: string, makeModel?: string }) => Promise<void>;
  approveAlert: (alertId: string) => Promise<void>;
  acknowledgeAlert: (alertId: string) => Promise<void>;
  /** Alert ids the customer dismissed on this device (shown banners filter these out) */
  dismissedAlertIds: string[];
  dismissCustomerAlert: (alertId: string) => Promise<void>;
  rejectAlert: (alertId: string, reason: string) => Promise<void>;
  addAudit: (activity: string, details: string) => Promise<void>;
  createStaffAccount: (name: string, email: string, password: string) => Promise<void>;
  fetchStaffList: () => Promise<any[]>;
  deleteStaffAccount: (staffId: string) => Promise<void>;
  rescheduleBooking: (alertId: string, date: string, slot: string) => Promise<void>;
  cancelBooking: (alertId: string, reason?: string) => Promise<void>;
  lookupVehicle: (vrn: string) => Promise<any>;
  userLocation: Coordinates | null;
  setUserLocation: (coords: Coordinates | null) => Promise<void>;
  isOutsideUK: boolean;
  refreshLocation: () => Promise<Coordinates | null>;
  services: DynamicService[];
  fetchServices: () => Promise<DynamicService[]>;
  serviceCategories: ServiceCategory[];
  fetchServiceCategories: () => Promise<ServiceCategory[]>;
  fetchBookingInvoice: (bookingId: string) => Promise<Invoice | null>;
  fetchGaragePricing: (garageId: string) => Promise<GaragePricing | null>;
  calculateGarageQuote: (garageId: string, quoteParams: any) => Promise<any>;
}

const DataContext = createContext<DataContextType | undefined>(undefined);

export const LOCAL_IP = '192.168.1.15';
// export const BASE_URL = `http://${LOCAL_IP}:5000/api`;
// export const BASE_URL = 'http://10.0.2.2:5000/api'; // Android Emulator alias
export const BASE_URL = 'https://api.ondoorcarservice.com/api'; // Production server
// export const BASE_URL = 'http://localhost:5000/api';

const DISMISSED_ALERTS_KEY = '@dismissed_alert_ids';

export const DataProvider = ({ children }: { children: ReactNode }) => {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [alerts, setAlerts] = useState<AlertNotification[]>([]);
  const [audits, setAudits] = useState<AuditLog[]>([]);
  const [token, setTokenState] = useState<string | null>(null);
  const [refreshToken, setRefreshTokenState] = useState<string | null>(null);
  // Always hold the latest tokens. Callbacks read these instead of state captured in their closure, so a
  // stale callback can never send a refresh token that has already been rotated (which the server revokes).
  const tokenRef = useRef<string | null>(null);
  const refreshTokenRef = useRef<string | null>(null);
  const [user, setUserState] = useState<UserProfile | null>(null);
  const [userLocation, setUserLocationState] = useState<Coordinates | null>(null);
  const [services, setServices] = useState<DynamicService[]>([]);
  const [serviceCategories, setServiceCategories] = useState<ServiceCategory[]>([]);
  const [dismissedAlertIds, setDismissedAlertIds] = useState<string[]>([]);
  const [isLoggingOut, setIsLoggingOut] = useState<boolean>(false);

  // Notifications dismissed on this device, so a dismissed banner stays hidden even if the server call fails
  useEffect(() => {
    AsyncStorage.getItem(DISMISSED_ALERTS_KEY)
      .then(raw => {
        const ids = raw ? JSON.parse(raw) : [];
        if (Array.isArray(ids)) setDismissedAlertIds(ids);
      })
      .catch(() => {});
  }, []);

  const fetchServiceCategories = useCallback(async (): Promise<ServiceCategory[]> => {
    try {
      const res = await fetch(`${BASE_URL}/service-categories`);
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data.categories) ? data.categories : [];
        setServiceCategories(list);
        return list;
      }
    } catch (e) {
      console.log('[DATA CONTEXT] Error fetching service categories:', e);
    }
    return [];
  }, []);

  const fetchServices = useCallback(async (): Promise<DynamicService[]> => {
    try {
      const res = await fetch(`${BASE_URL}/services`);
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data) ? data : (data.services || []);
        const mapped: DynamicService[] = list.map((s: any) => ({
          id: (s._id || s.id || s.name).toString(),
          _id: s._id,
          name: s.name || s.title,
          title: s.title || s.name,
          category: s.isCustom ? (s.category && s.category !== 'Others' ? s.category : 'Custom') : (s.category || 'Servicing'),
          price: s.price !== undefined ? Number(s.price) : 45,
          minPrice: s.minPrice !== undefined ? Number(s.minPrice) : (s.price !== undefined ? Number(s.price) : 45),
          maxPrice: s.maxPrice !== undefined ? Number(s.maxPrice) : undefined,
          garageCount: s.garageCount !== undefined ? Number(s.garageCount) : undefined,
          duration: s.duration || 45,
          icon: s.icon || 'wrench',
          iconBg: s.iconBg || '#1677FF15',
          iconColor: s.iconColor || '#1677FF',
          searchQuery: s.searchQuery || s.title || s.name,
          description: s.description || '',
          isActive: s.isActive !== false,
          isFromGarage: s.isFromGarage,
          isCustom: Boolean(s.isCustom),
          status: s.status,
        }));
        setServices(mapped);
        return mapped;
      }
    } catch (e) {
      console.log('[DATA CONTEXT] Error fetching dynamic services:', e);
    }
    return [];
  }, []);

  const setUserLocation = async (coords: Coordinates | null) => {
    setUserLocationState(coords);
    try {
      if (coords) {
        await AsyncStorage.setItem('@user_selected_location', JSON.stringify(coords));
      } else {
        await AsyncStorage.removeItem('@user_selected_location');
      }
    } catch (e) {
      console.error('[DATA CONTEXT] Error saving user location:', e);
    }
  };

  const refreshLocation = async (): Promise<Coordinates | null> => {
    try {
      const coords = await requestUserLiveLocation();
      if (coords) {
        await setUserLocation(coords);
        return coords;
      }
    } catch (e) {
      console.error('[DATA CONTEXT] Error refreshing user live location:', e);
    }
    return null;
  };

  const isOutsideUK = userLocation ? !isWithinUKBoundary(userLocation) : false;

  const setUser = (newUser: UserProfile | null) => {
    setUserState(newUser);
    if (newUser) {
      AsyncStorage.setItem('user_profile', JSON.stringify(newUser)).catch(err => console.error(err));
    } else {
      AsyncStorage.removeItem('user_profile').catch(err => console.error(err));
    }
  };
  const setRefreshToken = useCallback((newRefreshToken: string | null) => {
    refreshTokenRef.current = newRefreshToken;
    setRefreshTokenState(newRefreshToken);
    if (newRefreshToken) {
      AsyncStorage.setItem('user_refresh_token', newRefreshToken).catch(err => console.error(err));
    } else {
      AsyncStorage.removeItem('user_refresh_token').catch(err => console.error(err));
    }
  }, []);

  const setToken = useCallback((newToken: string | null) => {
    tokenRef.current = newToken;
    if (!newToken) refreshTokenRef.current = null;
    setTokenState(newToken);
    if (newToken) {
      AsyncStorage.setItem('user_token', newToken).catch(err => console.error(err));
    } else {
      AsyncStorage.removeItem('user_token').catch(err => console.error(err));
      AsyncStorage.removeItem('user_refresh_token').catch(err => console.error(err));
      AsyncStorage.removeItem('user_profile').catch(err => console.error(err));
      AsyncStorage.removeItem('@cached_vehicles').catch(err => console.error(err));
      AsyncStorage.removeItem('@cached_alerts').catch(err => console.error(err));
      AsyncStorage.removeItem('@cached_customers').catch(err => console.error(err));
      setRefreshTokenState(null);
      setUserState(null);
      setCustomers([]);
      setVehicles([]);
      setAudits([]);
      setAlerts([]);
    }
  }, []);

  const setTokens = useCallback((newToken: string | null, newRefreshToken: string | null) => {
    tokenRef.current = newToken;
    refreshTokenRef.current = newRefreshToken;
    setTokenState(newToken);
    setRefreshTokenState(newRefreshToken);
    if (newToken) {
      AsyncStorage.setItem('user_token', newToken).catch(err => console.error(err));
    } else {
      AsyncStorage.removeItem('user_token').catch(err => console.error(err));
    }
    if (newRefreshToken) {
      AsyncStorage.setItem('user_refresh_token', newRefreshToken).catch(err => console.error(err));
    } else {
      AsyncStorage.removeItem('user_refresh_token').catch(err => console.error(err));
    }
    if (!newToken && !newRefreshToken) {
      AsyncStorage.removeItem('user_profile').catch(err => console.error(err));
      AsyncStorage.removeItem('@cached_vehicles').catch(err => console.error(err));
      AsyncStorage.removeItem('@cached_alerts').catch(err => console.error(err));
      AsyncStorage.removeItem('@cached_customers').catch(err => console.error(err));
      setUserState(null);
      setCustomers([]);
      setVehicles([]);
      setAudits([]);
      setAlerts([]);
    }
  }, []);

  // Mutex/singleton to prevent multiple concurrent refresh calls
  const refreshPromiseRef = useRef<Promise<RefreshOutcome> | null>(null);
  const sessionExpiredAlertShownRef = useRef(false);

  const handleSessionExpired = useCallback(() => {
    if (!tokenRef.current && !refreshTokenRef.current) {
      return;
    }
    if (sessionExpiredAlertShownRef.current) {
      return;
    }
    sessionExpiredAlertShownRef.current = true;
    console.warn('[AUTH] Refresh token expired or revoked. Clearing session and navigating to login.');
    setTokens(null, null);
    setUserState(null);
    // Already on Login (e.g. at launch): just clear the session, no popup
    if (isOnLoginScreen()) {
      sessionExpiredAlertShownRef.current = false;
      return;
    }
    resetToLogin();
    Alert.alert(
      'Session Expired',
      'Your session has expired. Please log in again to continue.',
      [
        {
          text: 'OK',
          onPress: () => {
            sessionExpiredAlertShownRef.current = false;
          }
        }
      ]
    );
  }, [setTokens]);

  /**
   * Exchanges the refresh token for a new access token (and rotated refresh token).
   * Only one refresh runs at a time; concurrent callers share its result. Tokens are stored on success.
   * The session is NOT cleared here - callers decide, and only an 'invalid' outcome should log the user out.
   */
  const refreshSession = useCallback(async (): Promise<RefreshOutcome> => {
    if (refreshPromiseRef.current) {
      return refreshPromiseRef.current;
    }

    const refreshTask = (async (): Promise<RefreshOutcome> => {
      try {
        const currentRefreshToken = refreshTokenRef.current || await AsyncStorage.getItem('user_refresh_token');
        console.log('[AUTH] Calling refresh token endpoint...');
        const outcome = await requestTokenRefresh(BASE_URL, currentRefreshToken);

        if (outcome.status === 'ok') {
          console.log('[AUTH] Access token refreshed successfully.');
          setTokens(outcome.accessToken, outcome.refreshToken);
          if (outcome.user) {
            setUserState(prev => ({ ...prev, ...outcome.user }));
            AsyncStorage.setItem('user_profile', JSON.stringify(outcome.user)).catch(e => console.error(e));
          }
        } else if (outcome.status === 'invalid') {
          console.warn('[AUTH] Refresh token rejected by server:', outcome.reason);
        } else {
          console.warn('[AUTH] Could not refresh token right now (keeping session):', outcome.reason);
        }
        return outcome;
      } finally {
        refreshPromiseRef.current = null;
      }
    })();

    refreshPromiseRef.current = refreshTask;
    return refreshTask;
  }, [setTokens]);

  const refreshAccessToken = useCallback(async (): Promise<string | null> => {
    const outcome = await refreshSession();
    return outcome.status === 'ok' ? outcome.accessToken : null;
  }, [refreshSession]);

  const authFetch = useCallback(async (url: string, options: RequestInit = {}): Promise<Response> => {
    const rawHeaders: Record<string, string> = {};
    if (options.headers) {
      if (options.headers instanceof Headers) {
        options.headers.forEach((value, key) => { rawHeaders[key] = value; });
      } else if (Array.isArray(options.headers)) {
        options.headers.forEach(([k, v]) => { rawHeaders[k] = v; });
      } else {
        Object.assign(rawHeaders, options.headers);
      }
    }

    let activeToken = tokenRef.current || await AsyncStorage.getItem('user_token');
    const hasRefreshToken = !!(refreshTokenRef.current || await AsyncStorage.getItem('user_refresh_token'));

    // Refresh up front when the access token is (about to be) expired, instead of waiting for a 401
    if (hasRefreshToken && (!activeToken || isTokenExpired(activeToken))) {
      const outcome = await refreshSession();
      if (outcome.status === 'ok') {
        activeToken = outcome.accessToken;
      } else if (outcome.status === 'invalid') {
        handleSessionExpired();
      }
    }

    if (activeToken && !rawHeaders['Authorization']) {
      rawHeaders['Authorization'] = `Bearer ${activeToken}`;
    }

    let response = await fetch(url, { ...options, headers: rawHeaders });

    if (response.status === 401 && hasRefreshToken) {
      console.log(`[AUTH] 401 Unauthorized for ${url}. Attempting access token refresh...`);
      const outcome = await refreshSession();
      if (outcome.status === 'ok') {
        rawHeaders['Authorization'] = `Bearer ${outcome.accessToken}`;
        response = await fetch(url, { ...options, headers: rawHeaders });
      } else if (outcome.status === 'invalid') {
        // Only the refresh token being rejected ends the session - not an expired access token
        console.warn(`[AUTH] Refresh token rejected while calling ${url}. Ending session.`);
        handleSessionExpired();
      }
      // 'transient': keep the session and return the 401 to the caller; the next request retries the refresh
    }

    return response;
  }, [refreshSession, handleSessionExpired]);

  // Proactively refresh shortly before the access token expires, so screens that read `token` directly
  // always have a valid one. Transient failures are retried; a rejected refresh token ends the session.
  useEffect(() => {
    if (!token) return;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const delay = msUntilAccessTokenRefresh(token);
    if (delay === null) return;

    const runRefresh = async () => {
      const outcome = await refreshSession();
      if (outcome.status === 'invalid') {
        handleSessionExpired();
      } else if (outcome.status === 'transient') {
        retryTimer = setTimeout(runRefresh, 30 * 1000);
      }
    };
    const timer = setTimeout(runRefresh, delay);
    return () => {
      clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [token, refreshSession, handleSessionExpired]);

  // Timers don't run while the app is in the background, so check again as soon as it comes back
  useEffect(() => {
    const subscription = AppState.addEventListener('change', async nextState => {
      if (nextState !== 'active' || !refreshTokenRef.current) return;
      if (!tokenRef.current || isTokenExpired(tokenRef.current)) {
        const outcome = await refreshSession();
        if (outcome.status === 'invalid') handleSessionExpired();
      }
    });
    return () => subscription.remove();
  }, [refreshSession, handleSessionExpired]);

  const logout = useCallback(async () => {
    setIsLoggingOut(true);
    try {
      const activeRefreshToken = refreshTokenRef.current || await AsyncStorage.getItem('user_refresh_token');
      if (activeRefreshToken) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        await fetch(`${BASE_URL}/auth/logout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: activeRefreshToken }),
          signal: controller.signal,
        }).catch(err => console.warn('Logout request warning:', err));
        clearTimeout(timer);
      }
    } catch (e) {
      console.warn('Logout error:', e);
    } finally {
      setTokens(null, null);
      setUserState(null);
      resetToLogin();
      setIsLoggingOut(false);
    }
  }, [setTokens]);

  const refreshData = async (activeToken?: string | null) => {
    let currentToken = activeToken !== undefined ? activeToken : token;
    if (!currentToken) {
      currentToken = await AsyncStorage.getItem('user_token');
    }
    const currentRefreshToken = refreshToken || await AsyncStorage.getItem('user_refresh_token');

    if (!currentToken && !currentRefreshToken) {
      console.log('[DATA CONTEXT] Skipping data fetch: No token or refresh token available.');
      return;
    }

    try {
      console.log(`[DATA CONTEXT] Fetching data from: ${BASE_URL}`);

      const decoded = currentToken ? decodeToken(currentToken) : null;
      const role = decoded?.role || user?.role || 'customer';
      let customerId = decoded?.customerId || user?.customerId;

      // Fallback: If customerId is not in token or user state, attempt to load from stored user
      if (!customerId && role === 'customer') {
        try {
          const storedUser = await AsyncStorage.getItem('user_profile');
          if (storedUser) {
            const parsed = JSON.parse(storedUser);
            if (parsed?.customerId) customerId = parsed.customerId;
          }
        } catch (_) {}
      }

      console.log(`[DATA CONTEXT] Fetching data for role: ${role}, customerId: ${customerId}`);

      if (role === 'admin' || role === 'staff') {
        const [customersRes, vehiclesRes, auditsRes, alertsRes] = await Promise.all([
          authFetch(`${BASE_URL}/customers`),
          authFetch(`${BASE_URL}/vehicles`),
          authFetch(`${BASE_URL}/audit`),
          authFetch(`${BASE_URL}/alerts`),
        ]);

        if (customersRes.ok) {
          const customersData = await customersRes.json();
          setCustomers(customersData);
          AsyncStorage.setItem('@cached_customers', JSON.stringify(customersData)).catch(() => {});
        }
        if (vehiclesRes.ok) {
          const vehiclesData = await vehiclesRes.json();
          setVehicles(vehiclesData);
          AsyncStorage.setItem('@cached_vehicles', JSON.stringify(vehiclesData)).catch(() => {});
        }
        if (auditsRes.ok) {
          const auditsData = await auditsRes.json();
          setAudits(auditsData);
        }
        if (alertsRes.ok) {
          const alertsData = await alertsRes.json();
          setAlerts(alertsData);
          AsyncStorage.setItem('@cached_alerts', JSON.stringify(alertsData)).catch(() => {});
        }
      } else {
        // Customer: fetch alerts and customer profile (which includes vehicles)
        const promises: Promise<Response>[] = [
          authFetch(`${BASE_URL}/alerts`)
        ];

        if (customerId) {
          promises.push(authFetch(`${BASE_URL}/customers/${customerId}`));
        } else {
          // If customerId is unknown, fetch all customers matching current token
          promises.push(authFetch(`${BASE_URL}/customers`));
        }

        const [alertsRes, customerRes] = await Promise.all(promises);

        if (alertsRes && alertsRes.ok) {
          const alertsData = await alertsRes.json();
          const list = Array.isArray(alertsData) ? alertsData : [];
          setAlerts(list);
          AsyncStorage.setItem('@cached_alerts', JSON.stringify(list)).catch(() => {});
        }

        if (customerRes) {
          if (customerRes.ok) {
            const customerData = await customerRes.json();
            if (Array.isArray(customerData)) {
              if (customerData.length > 0) {
                const singleCust = customerData[0];
                setCustomers([singleCust]);
                setVehicles(singleCust.vehicles || []);
                AsyncStorage.setItem('@cached_customers', JSON.stringify([singleCust])).catch(() => {});
                AsyncStorage.setItem('@cached_vehicles', JSON.stringify(singleCust.vehicles || [])).catch(() => {});
              }
            } else {
              setCustomers([customerData]);
              setVehicles(customerData.vehicles || []);
              AsyncStorage.setItem('@cached_customers', JSON.stringify([customerData])).catch(() => {});
              AsyncStorage.setItem('@cached_vehicles', JSON.stringify(customerData.vehicles || [])).catch(() => {});
            }
          } else if (customerRes.status === 404) {
            console.log('[DATA CONTEXT] Customer profile not found.');
          }
        }
        setAudits([]); // Clear audits for customer
      }

      // Fetch dynamic services
      await Promise.all([fetchServices(), fetchServiceCategories()]);
    fetchServiceCategories();
    } catch (error) {
      console.error('[DATA CONTEXT] Error fetching backend data:', error);
    }
  };

  useEffect(() => {
    const loadStoredAuth = async () => {
      try {
        const storedToken = await AsyncStorage.getItem('user_token');
        const storedRefreshToken = await AsyncStorage.getItem('user_refresh_token');
        const storedUserJson = await AsyncStorage.getItem('user_profile');
        const cachedVehiclesJson = await AsyncStorage.getItem('@cached_vehicles');
        const cachedAlertsJson = await AsyncStorage.getItem('@cached_alerts');
        const cachedCustomersJson = await AsyncStorage.getItem('@cached_customers');

        const hasSession = !!storedRefreshToken || (!!storedToken && !isTokenExpired(storedToken));

        // Only restore cached user data if a valid authenticated session exists
        if (hasSession) {
          if (cachedVehiclesJson) {
            try {
              const parsedVehs = JSON.parse(cachedVehiclesJson);
              if (Array.isArray(parsedVehs)) setVehicles(parsedVehs);
            } catch (_) {}
          }
          if (cachedAlertsJson) {
            try {
              const parsedAlerts = JSON.parse(cachedAlertsJson);
              if (Array.isArray(parsedAlerts)) setAlerts(parsedAlerts);
            } catch (_) {}
          }
          if (cachedCustomersJson) {
            try {
              const parsedCusts = JSON.parse(cachedCustomersJson);
              if (Array.isArray(parsedCusts)) setCustomers(parsedCusts);
            } catch (_) {}
          }
        } else {
          // Clear cached user data if unauthenticated
          AsyncStorage.removeItem('@cached_vehicles').catch(() => {});
          AsyncStorage.removeItem('@cached_alerts').catch(() => {});
          AsyncStorage.removeItem('@cached_customers').catch(() => {});
          setVehicles([]);
          setAlerts([]);
          setCustomers([]);
        }

        if (storedRefreshToken) {
          tokenRef.current = storedToken;
          refreshTokenRef.current = storedRefreshToken;
          if (storedToken && !isTokenExpired(storedToken)) {
            setTokenState(storedToken);
            setRefreshTokenState(storedRefreshToken);
            if (storedUserJson) {
              setUserState(JSON.parse(storedUserJson));
            }
            refreshData(storedToken);
          } else {
            console.log('[DATA CONTEXT] Stored access token expired/absent. Refreshing session...');
            // Shared, de-duplicated refresh - screens mounting at the same time reuse this same request
            const outcome = await refreshSession();
            if (outcome.status === 'ok') {
              refreshData(outcome.accessToken);
            } else if (outcome.status === 'invalid') {
              console.warn('[DATA CONTEXT] Stored refresh token is expired or invalid. Clearing session.');
              setTokens(null, null);
            } else {
              // Offline / server issue: keep the user signed in; the refresh is retried on the next request
              console.warn('[DATA CONTEXT] Could not refresh session on launch (keeping it):', outcome.reason);
              setRefreshTokenState(storedRefreshToken);
              if (storedUserJson) {
                setUserState(JSON.parse(storedUserJson));
              }
            }
          }
        } else if (storedToken && !isTokenExpired(storedToken)) {
          tokenRef.current = storedToken;
          setTokenState(storedToken);
          if (storedUserJson) {
            setUserState(JSON.parse(storedUserJson));
          }
          refreshData(storedToken);
        }
      } catch (err) {
        console.error('[DATA CONTEXT] Error loading stored auth details:', err);
      }
    };

    fetchServices();

    const loadStoredLocation = async () => {
      try {
        const savedLoc = await AsyncStorage.getItem('@user_selected_location');
        if (savedLoc) {
          const parsed = JSON.parse(savedLoc);
          if (parsed && typeof parsed.latitude === 'number') {
            setUserLocationState(parsed);
            return;
          }
        }
      } catch (err) {
        console.error('[DATA CONTEXT] Error loading stored location:', err);
      }

      // If no stored location, detect live location in background
      try {
        const live = await requestUserLiveLocation();
        if (live) {
          setUserLocationState(live);
        }
      } catch (err) {
        console.error('[DATA CONTEXT] Error detecting initial live location:', err);
      }
    };

    loadStoredAuth();
    loadStoredLocation();
  }, []);

  useEffect(() => {
    if (token) {
      refreshData();
    }
  }, [token]);

  const addCustomer = async (customerData: Omit<Customer, 'id' | 'createdDate'>): Promise<string> => {
    try {
      const response = await authFetch(`${BASE_URL}/customers`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(customerData)
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to create customer');
      }
      await refreshData();
      return data.customer?.id || data.customer?._id || data.id || data._id || `c_${Date.now()}`;
    } catch (error) {
      console.error('[DATA CONTEXT] addCustomer error:', error);
      throw error;
    }
  };

  const addVehicle = async (vehicleData: Omit<Vehicle, 'id'>): Promise<any> => {
    try {
      if (!token && !refreshToken) {
        throw new Error('Please sign in to your account to add a vehicle.');
      }
      const response = await authFetch(`${BASE_URL}/vehicles`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(vehicleData)
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 401 || (data.error && (data.error.toLowerCase().includes('token') || data.error.toLowerCase().includes('auth')))) {
          throw new Error('Please sign in to your account to add a vehicle.');
        }
        throw new Error(data.error || 'Failed to add vehicle');
      }
      await refreshData();
      return data.vehicle;
    } catch (error) {
      console.error('[DATA CONTEXT] addVehicle error:', error);
      throw error;
    }
  };

  const updateVehicleStatus = async (vehicleId: string, status: 'Active' | 'Sold' | 'Scrapped' | 'Pending'): Promise<void> => {
    try {
      const response = await authFetch(`${BASE_URL}/vehicles/${vehicleId}`, {
        method: 'PUT',
        headers: { 
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ status })
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to update vehicle status');
      }
      await refreshData();
    } catch (error) {
      console.error('[DATA CONTEXT] updateVehicleStatus error:', error);
      throw error;
    }
  };

  const deleteVehicle = async (vehicleId: string): Promise<void> => {
    try {
      const response = await authFetch(`${BASE_URL}/vehicles/${vehicleId}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
        },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Failed to delete vehicle');
      }
      setVehicles((prev) => prev.filter((v) => (v.id || v._id) !== vehicleId));
      await refreshData();
    } catch (error) {
      console.error('[DATA CONTEXT] deleteVehicle error:', error);
      throw error;
    }
  };

  const addAlert = async (alertData: Omit<AlertNotification, 'id' | 'status' | 'date'> & { status?: 'Pending' | 'Approved' | 'Acknowledged' | 'Rejected' | 'Completed' | 'Cancelled', date?: string, registrationNumber?: string, makeModel?: string }): Promise<void> => {
    try {
      const response = await authFetch(`${BASE_URL}/alerts`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(alertData)
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to submit notification');
      }
      await refreshData();
    } catch (error) {
      console.error('[DATA CONTEXT] addAlert error:', error);
      throw error;
    }
  };

  const approveAlert = async (alertId: string): Promise<void> => {
    try {
      const response = await authFetch(`${BASE_URL}/alerts/${alertId}/approve`, {
        method: 'PUT',
        headers: { 
          'Content-Type': 'application/json'
        }
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to approve notification');
      }
      await refreshData();
    } catch (error) {
      console.error('[DATA CONTEXT] approveAlert error:', error);
      throw error;
    }
  };

  const acknowledgeAlert = async (alertId: string): Promise<void> => {
    try {
      const response = await authFetch(`${BASE_URL}/alerts/${alertId}/acknowledge`, {
        method: 'PUT',
        headers: { 
          'Content-Type': 'application/json'
        }
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to acknowledge notification');
      }
      await refreshData();
    } catch (error) {
      console.error('[DATA CONTEXT] acknowledgeAlert error:', error);
      throw error;
    }
  };

  // Customer dismisses a notification banner (e.g. "Booking Rejected by Garage").
  // Hidden immediately and remembered on the device; the server records it so it stays hidden everywhere.
  // Unlike acknowledgeAlert (garage/admin only), this never changes the booking's status.
  const dismissCustomerAlert = async (alertId: string): Promise<void> => {
    if (!alertId) return;
    setDismissedAlertIds(prev => {
      if (prev.includes(alertId)) return prev;
      const next = [...prev, alertId];
      AsyncStorage.setItem(DISMISSED_ALERTS_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
    try {
      const response = await authFetch(`${BASE_URL}/alerts/${alertId}/dismiss`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' }
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${response.status}`);
      }
      const now = new Date().toISOString();
      setAlerts(prev => prev.map(a => ((a.id || a._id) === alertId ? { ...a, customerDismissedAt: a.customerDismissedAt || now } : a)));
    } catch (error) {
      // Still hidden on this device; the server copy is updated on a later dismiss/refresh
      console.warn('[DATA CONTEXT] dismissCustomerAlert: server update failed (kept hidden locally):', error);
    }
  };

  const addAudit = async (activity: string, details: string): Promise<void> => {
    try {
      const response = await authFetch(`${BASE_URL}/audit`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ activity, details })
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to log audit activity');
      }
      await refreshData();
    } catch (error) {
      // Audit logging is best-effort: never turn an action that already succeeded into an error for the user
      console.warn('[DATA CONTEXT] addAudit failed (action itself was not affected):', error);
    }
  };

  const createStaffAccount = async (name: string, email: string, password: string): Promise<void> => {
    try {
      const response = await authFetch(`${BASE_URL}/auth/create-staff`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ name, email, password })
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to create staff account');
      }
      await refreshData();
    } catch (error) {
      console.error('[DATA CONTEXT] createStaffAccount error:', error);
      throw error;
    }
  };

  const fetchStaffList = async (): Promise<any[]> => {
    const decoded = decodeToken(token);
    const role = decoded?.role || user?.role || 'customer';
    if (role !== 'admin') {
      console.log('[DATA CONTEXT] Skipping staff list fetch: Insufficient permissions (role is not admin).');
      return [];
    }

    try {
      const response = await authFetch(`${BASE_URL}/auth/staff`, {
        method: 'GET'
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to fetch staff list');
      }
      return data;
    } catch (error) {
      console.error('[DATA CONTEXT] fetchStaffList error:', error);
      throw error;
    }
  };

  const deleteStaffAccount = async (staffId: string): Promise<void> => {
    try {
      const response = await authFetch(`${BASE_URL}/auth/staff/${staffId}`, {
        method: 'DELETE'
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to delete staff account');
      }
    } catch (error) {
      console.error('[DATA CONTEXT] deleteStaffAccount error:', error);
      throw error;
    }
  };

  const rescheduleBooking = async (alertId: string, date: string, slot: string): Promise<void> => {
    try {
      const response = await authFetch(`${BASE_URL}/alerts/${alertId}/reschedule`, {
        method: 'PUT',
        headers: { 
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ date, slot })
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to reschedule booking');
      }
      await refreshData();
    } catch (error) {
      console.error('[DATA CONTEXT] rescheduleBooking error:', error);
      throw error;
    }
  };

  const cancelBooking = async (alertId: string, reason?: string): Promise<void> => {
    try {
      const response = await authFetch(`${BASE_URL}/alerts/${alertId}/cancel`, {
        method: 'PUT',
        headers: { 
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ reason: reason || '' })
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to cancel booking');
      }
      await refreshData();
    } catch (error) {
      console.error('[DATA CONTEXT] cancelBooking error:', error);
      throw error;
    }
  };

  const rejectAlert = async (alertId: string, reason: string): Promise<void> => {
    try {
      const response = await authFetch(`${BASE_URL}/alerts/${alertId}/reject`, {
        method: 'PUT',
        headers: { 
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ reason })
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to reject booking request');
      }
      await refreshData();
    } catch (error) {
      console.error('[DATA CONTEXT] rejectAlert error:', error);
      throw error;
    }
  };

  const lookupVehicle = async (vrn: string): Promise<any> => {
    let timeoutId: any = null;
    try {
      const headers: Record<string, string> = {};
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      const controller = new AbortController();
      timeoutId = setTimeout(() => controller.abort(), 12000);

      const response = await fetch(`${BASE_URL}/vehicles/dvla/${encodeURIComponent(vrn)}`, {
        method: 'GET',
        headers,
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      let data: any = {};
      try {
        data = await response.json();
      } catch (jsonErr) {
        // If server returned non-JSON (like 502/503/504 HTML error page)
        const busyErr: any = new Error('Government DVSA API is busy, please check again.');
        busyErr.isBusy = true;
        throw busyErr;
      }

      if (!response.ok) {
        // 404 Not Found or explicit VRN invalid -> Vehicle genuinely not found in DVSA registry
        if (
          response.status === 404 ||
          (response.status === 400 && data.error && (
            data.error.toLowerCase().includes('not found') ||
            data.error.toLowerCase().includes('invalid uk registration') ||
            data.error.toLowerCase().includes('invalid')
          ))
        ) {
          const notFoundErr: any = new Error('Vehicle details not found. Please check the registration plate and try again.');
          notFoundErr.isNotFound = true;
          throw notFoundErr;
        }

        // ANY 5xx status (500, 502, 503, 504) or DVSA/busy/unavailable error message -> DVSA is busy
        if (
          response.status >= 500 ||
          (data.error && (
            data.error.toLowerCase().includes('busy') ||
            data.error.toLowerCase().includes('dvsa') ||
            data.error.toLowerCase().includes('unavailable') ||
            data.error.toLowerCase().includes('timeout') ||
            data.error.toLowerCase().includes('temporarily')
          ))
        ) {
          const busyErr: any = new Error('Government DVSA API is busy, please check again.');
          busyErr.isBusy = true;
          throw busyErr;
        }

        const notFoundErr: any = new Error(data.error || 'Vehicle details not found. Please check the registration plate and try again.');
        notFoundErr.isNotFound = true;
        throw notFoundErr;
      }
      return data;
    } catch (error: any) {
      if (timeoutId) clearTimeout(timeoutId);
      console.error('[DATA CONTEXT] lookupVehicle error:', error);
      if (error.isNotFound || error.isBusy) {
        throw error;
      }

      const errMsg = (error?.message || '').toLowerCase();
      const errName = (error?.name || '').toLowerCase();
      const isNetworkFailure =
        errName === 'aborterror' ||
        errMsg.includes('network request failed') ||
        errMsg.includes('network') ||
        errMsg.includes('timeout') ||
        errMsg.includes('timed out') ||
        errMsg.includes('socket') ||
        errMsg.includes('connection') ||
        errMsg.includes('connect') ||
        errMsg.includes('fetch') ||
        errMsg.includes('offline') ||
        errMsg.includes('abort') ||
        errMsg.includes('failed to fetch') ||
        errMsg.includes('econnrefused') ||
        errMsg.includes('etimedout') ||
        errMsg.includes('json');

      if (isNetworkFailure) {
        const busyErr: any = new Error('Government DVSA API is busy, please check again.');
        busyErr.isBusy = true;
        throw busyErr;
      }

      // Default safe fallback for DVSA live lookup failures
      const busyErr: any = new Error('Government DVSA API is busy, please check again.');
      busyErr.isBusy = true;
      throw busyErr;
    }
  };

  const fetchBookingInvoice = useCallback(async (bookingId: string): Promise<Invoice | null> => {
    try {
      const res = await authFetch(`${BASE_URL}/invoices/booking/${bookingId}`);
      if (res.ok) {
        const data = await res.json();
        return data.invoice || null;
      }
      return null;
    } catch (err) {
      console.error('[CUSTOMER DATA CONTEXT] fetchBookingInvoice error:', err);
      return null;
    }
  }, [authFetch]);

  const fetchGaragePricing = useCallback(async (garageId: string): Promise<GaragePricing | null> => {
    try {
      const res = await fetch(`${BASE_URL}/garages/${garageId}/pricing`);
      if (res.ok) {
        const data = await res.json();
        return data.pricing || null;
      }
      return null;
    } catch (err) {
      console.error('[CUSTOMER DATA CONTEXT] fetchGaragePricing error:', err);
      return null;
    }
  }, []);

  const calculateGarageQuote = useCallback(async (garageId: string, quoteParams: any): Promise<any> => {
    try {
      const res = await fetch(`${BASE_URL}/garages/${garageId}/calculate-quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(quoteParams),
      });
      if (res.ok) {
        const data = await res.json();
        return data.quote || null;
      }
      return null;
    } catch (err) {
      console.error('[CUSTOMER DATA CONTEXT] calculateGarageQuote error:', err);
      return null;
    }
  }, []);

  return (
    <DataContext.Provider
      value={{
        customers,
        vehicles,
        alerts,
        audits,
        token,
        refreshToken,
        setToken,
        setRefreshToken,
        setTokens,
        refreshAccessToken,
        refreshSession,
        authFetch,
        logout,
        isLoggingOut,
        user,
        setUser,
        refreshData,
        addCustomer,
        addVehicle,
        updateVehicleStatus,
        deleteVehicle,
        addAlert,
        approveAlert,
        acknowledgeAlert,
        dismissedAlertIds,
        dismissCustomerAlert,
        rejectAlert,
        addAudit,
        createStaffAccount,
        fetchStaffList,
        deleteStaffAccount,
        rescheduleBooking,
        cancelBooking,
        lookupVehicle,
        userLocation,
        setUserLocation,
        isOutsideUK,
        refreshLocation,
        services,
        fetchServices,
        serviceCategories,
        fetchServiceCategories,
        fetchBookingInvoice,
        fetchGaragePricing,
        calculateGarageQuote,
      }}
    >
      {children}
    </DataContext.Provider>
  );
};

export const useAppValues = () => {
  const context = useContext(DataContext);
  if (!context) {
    throw new Error('useAppValues must be used within a DataProvider');
  }
  return context;
};
