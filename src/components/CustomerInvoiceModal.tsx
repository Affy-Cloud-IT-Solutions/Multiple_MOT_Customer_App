import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Dimensions,
  Platform,
} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../context/ThemeContext';
import { fonts } from '../theme/theme';
import { useAppValues, Invoice, BASE_URL } from '../context/DataContext';
import { downloadReceiptFile } from '../utils/fileDownloader';

const { width, height } = Dimensions.get('window');

interface Props {
  visible: boolean;
  booking: any;
  onClose: () => void;
}

export default function CustomerInvoiceModal({ visible, booking, onClose }: Props) {
  const { theme } = useAppTheme();
  const { fetchBookingInvoice, user } = useAppValues();

  const [loading, setLoading] = useState(false);
  const [invoice, setInvoice] = useState<Invoice | null>(null);

  const bookingId = booking?.id || booking?._id;

  const loadInvoice = useCallback(async () => {
    if (!bookingId) return;
    setLoading(true);
    try {
      const inv = await fetchBookingInvoice(bookingId);
      setInvoice(inv);
    } catch (err) {
      console.error('[CustomerInvoiceModal] loadInvoice error:', err);
      setInvoice(null);
    } finally {
      setLoading(false);
    }
  }, [bookingId, fetchBookingInvoice]);

  useEffect(() => {
    if (visible && bookingId) {
      loadInvoice();
    }
  }, [visible, bookingId, loadInvoice]);

  const handleDownloadReceipt = async () => {
    const targetId = invoice?._id || booking?.invoiceId;
    let downloadUrl = '';
    if (targetId) {
      downloadUrl = `${BASE_URL}/invoices/${targetId}/download`;
    } else if (bookingId) {
      downloadUrl = `${BASE_URL}/invoices/booking/${bookingId}/download`;
    }
    if (downloadUrl) {
      const invoiceNum = invoice?.invoiceNumber || booking?.invoiceNumber || bookingId || 'invoice';
      const safeName = `Tax_Invoice_${String(invoiceNum).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
      await downloadReceiptFile({
        url: downloadUrl,
        fileName: safeName,
        title: `Tax Invoice ${invoiceNum}`,
        mimeType: 'application/pdf',
      });
    }
  };

  const regText = invoice?.registrationNumber || booking?.registrationNumber || booking?.vrn || 'Vehicle';
  const makeModelText = invoice?.makeModel || booking?.makeModel || '';

  // Extract CC tier and clean make/model
  let engineBracketStr = (invoice as any)?.engineBracket || booking?.engineBracket || '';
  if (!engineBracketStr && makeModelText.includes('[')) {
    const match = makeModelText.match(/\[(.*?)\]/);
    if (match) engineBracketStr = match[1];
  }
  const CC_NAMES: Record<string, string> = {
    'up_to_1200': '0 - 1200cc Bracket',
    '1201_to_1500': '1201 - 1500cc Bracket',
    '1501_to_2000': '1501 - 2000cc Bracket',
    '2001_to_2400': '2001 - 2400cc Bracket',
    '2401_to_3500': '2401 - 3500cc Bracket',
    '3501_plus': '3501cc+ Bracket',
  };
  const formattedEngineTier = CC_NAMES[engineBracketStr] || (engineBracketStr ? `${engineBracketStr.replace(/_/g, ' ')} Bracket` : 'Standard CC Tier');

  const cleanMakeModel = makeModelText
    .replace(/\[.*?\]/g, '')
    .replace(/- Slot:.*$/i, '')
    .replace(/\| Mobility:.*$/i, '')
    .replace(/& Service:.*$/i, '')
    .trim();

  // Garage details fallback
  const garageData = invoice?.garageId || booking?.garage || booking?.garageId || {};
  const garageName = garageData?.name || garageData?.garageName || booking?.garageName || booking?.stationName || 'MOT SERVICE CENTRE';
  const garageAddress = [
    garageData?.address || booking?.garageAddress,
    garageData?.city || booking?.garageCity,
    garageData?.postcode || booking?.garagePostcode,
  ].filter(Boolean).join(', ');
  const garagePhone = garageData?.phone || booking?.garagePhone;
  const garageEmail = garageData?.email || booking?.garageEmail;
  const vtsNumber = garageData?.vtsNumber || garageData?.motStationNumber;

  // Customer details
  const customerName = invoice?.customerName || booking?.customerName || user?.name || 'Customer';
  const displayEmail = invoice?.customerEmail || booking?.customerEmail || user?.email || '';
  const displayMobile = invoice?.customerMobile || booking?.customerMobile || booking?.customerPhone || (user as any)?.phone || (user as any)?.mobile || '';

  // Dates
  const receiptDate = invoice?.createdAt
    ? new Date(invoice.createdAt).toLocaleDateString('en-GB')
    : (booking?.date ? new Date(booking.date).toLocaleDateString('en-GB') : new Date().toLocaleDateString('en-GB'));
  const receiptTime = invoice?.createdAt
    ? new Date(invoice.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : (booking?.slotTime || new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));

  const bookingRef = `REF-${String(bookingId || invoice?._id || '000000').slice(-6).toUpperCase()}`;

  // Financials (compute VAT on post-discount taxable base, matching backend Invoice schema)
  const subtotal = Number(invoice?.subtotal ?? booking?.price ?? 0);
  const vatRate = Number(invoice?.vatRate ?? 20);
  const discountAmount = Number(invoice?.discountAmount ?? 0);
  const taxableBase = Math.max(0, subtotal - discountAmount);
  const vatAmount = Number(invoice?.vatAmount ?? (Math.round(taxableBase * (vatRate / 100) * 100) / 100));
  const discountLabel = invoice?.discountType === 'PERCENT' && invoice?.discountValue
    ? `Discount (${invoice.discountValue}% OFF):`
    : 'Discount:';
  const grandTotal = Number(invoice?.grandTotal ?? (Math.round((taxableBase + vatAmount) * 100) / 100));
  const paymentStatus = invoice?.paymentStatus || booking?.paymentStatus || 'Pending';
  const isPaid = paymentStatus === 'Paid';
  const invoiceNumber = invoice?.invoiceNumber || booking?.invoiceNumber || '';
  const notes = invoice?.notes || booking?.serviceNotes || booking?.notes || '';

  const items = invoice?.items && invoice.items.length > 0 ? invoice.items : [
    {
      description: booking?.serviceName || 'Vehicle MOT & Service',
      unitPrice: subtotal,
      quantity: 1,
      totalPrice: subtotal,
      partNumber: undefined,
      category: 'Servicing',
    }
  ];

  return (
    <Modal
      animationType="slide"
      transparent={true}
      visible={visible}
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <View style={[styles.sheetContainer, { backgroundColor: theme.colors.card }]}>
          {/* Top Modal Navigation Bar */}
          <View style={[styles.headerRow, { borderBottomColor: theme.colors.border }]}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <MaterialCommunityIcons name="file-document-outline" size={20} color="#012652" style={{ marginRight: 6 }} />
                <Text style={[styles.headerTitle, { color: theme.colors.text }]}>Official UK Tax Invoice</Text>
              </View>
              <Text style={[styles.subText, { color: theme.colors.placeholder }]}>
                {invoiceNumber ? `Invoice #${invoiceNumber} • Standard A4 Printable Format` : 'Standard A4 Tax Invoice Preview'}
              </Text>
            </View>

            <TouchableOpacity
              onPress={onClose}
              style={[styles.closeBtn, { backgroundColor: theme.colors.background }]}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <MaterialCommunityIcons name="close" size={20} color={theme.colors.text} />
            </TouchableOpacity>
          </View>

          {loading ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="large" color="#012652" />
              <Text style={[styles.loadingText, { color: theme.colors.placeholder }]}>
                Loading official VAT Tax Invoice...
              </Text>
            </View>
          ) : (
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={styles.invoiceScrollContent}
              showsVerticalScrollIndicator={false}
            >
              {/* Professional A4 Document Canvas */}
              <View style={styles.invoiceA4Card}>
                
                {/* 1. OnDoorCarService Blue Header Band */}
                <View style={styles.brandHeaderBand}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={styles.brandTitleText}>ONDOORCARSERVICE</Text>
                    <Text style={styles.brandSubTitleText}>OFFICIAL UK AUTOMOTIVE SERVICE & MOT NETWORK</Text>
                    <Text style={styles.brandBadgeText}>CERTIFIED WORKSHOP PARTNER</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.invoiceHeadingText}>VAT TAX INVOICE</Text>
                    <Text style={styles.vatRateSubText}>Standard UK Rate @ 20%</Text>
                    <Text style={styles.invoiceNumberHighlight}>
                      #{invoiceNumber || 'INV-PENDING'}
                    </Text>
                  </View>
                </View>
                <View style={styles.brandAccentLine} />

                {/* 2. Metadata Ribbon Bar */}
                <View style={styles.metadataRibbon}>
                  <View style={styles.metaRibbonItem}>
                    <Text style={styles.metaRibbonLabel}>TAX DATE</Text>
                    <Text style={styles.metaRibbonValue}>{receiptDate}</Text>
                  </View>
                  <View style={styles.metaRibbonDivider} />
                  <View style={styles.metaRibbonItem}>
                    <Text style={styles.metaRibbonLabel}>BOOKING REF</Text>
                    <Text style={styles.metaRibbonValue}>{bookingRef}</Text>
                  </View>
                  <View style={styles.metaRibbonDivider} />
                  <View style={styles.metaRibbonItem}>
                    <Text style={styles.metaRibbonLabel}>SETTLEMENT</Text>
                    <Text style={styles.metaRibbonValue}>Cash / Card</Text>
                  </View>
                  <View style={styles.metaRibbonDivider} />
                  <View style={[styles.statusPill, isPaid ? styles.statusPillPaid : styles.statusPillDue]}>
                    <Text style={[styles.statusPillText, isPaid ? styles.statusPillTextPaid : styles.statusPillTextDue]}>
                      {isPaid ? 'PAID ✓' : 'PAYMENT DUE'}
                    </Text>
                  </View>
                </View>

                {/* 3. Entity Information Cards */}
                <View style={styles.entityContainer}>
                  {/* Service Provider / Workshop */}
                  <View style={styles.entityCard}>
                    <View style={styles.entityCardHeader}>
                      <Text style={styles.entityCardHeaderText}>SERVICE PROVIDER / WORKSHOP</Text>
                    </View>
                    <View style={styles.entityCardBody}>
                      <Text style={styles.garageNameText}>{garageName.toUpperCase()}</Text>
                      {garageAddress ? <Text style={styles.entityBodyText}>{garageAddress}</Text> : null}
                      {garagePhone ? <Text style={styles.entityBodyMuted}>Tel: {garagePhone}</Text> : null}
                      {garageEmail ? <Text style={styles.entityBodyMuted}>Email: {garageEmail}</Text> : null}
                      {vtsNumber ? (
                        <Text style={styles.entityVtsBadge}>MOT Station VTS: {vtsNumber}</Text>
                      ) : null}
                    </View>
                  </View>

                  {/* Customer / Vehicle Specification */}
                  <View style={styles.entityCard}>
                    <View style={styles.entityCardHeader}>
                      <Text style={styles.entityCardHeaderText}>BILLED TO / VEHICLE SPECIFICATION</Text>
                    </View>
                    <View style={styles.entityCardBody}>
                      <Text style={styles.customerNameText}>{customerName}</Text>
                      {displayMobile ? <Text style={styles.entityBodyMuted}>Tel: {displayMobile}</Text> : null}
                      {displayEmail ? <Text style={styles.entityBodyMuted}>Email: {displayEmail}</Text> : null}

                      {/* DVLA Yellow Plate & CC Spec */}
                      <View style={styles.vehicleSpecRow}>
                        <View style={styles.ukVrnPlateBox}>
                          <Text style={styles.ukVrnPlateText}>{regText}</Text>
                        </View>
                        <View style={{ flex: 1, marginLeft: 8 }}>
                          <Text style={styles.vehicleModelText} numberOfLines={1}>
                            {cleanMakeModel || 'Customer Vehicle'}
                          </Text>
                          <Text style={styles.engineTierText} numberOfLines={1}>
                            {formattedEngineTier}
                          </Text>
                        </View>
                      </View>
                    </View>
                  </View>
                </View>

                {/* 4. Tabular Line Items */}
                <View style={styles.tableCard}>
                  {/* Table Header */}
                  <View style={styles.tableHeaderRow}>
                    <Text style={[styles.tableColHeader, { width: 22, textAlign: 'center' }]}>#</Text>
                    <Text style={[styles.tableColHeader, { flex: 1, paddingLeft: 4 }]}>ITEM / SERVICE</Text>
                    <Text style={[styles.tableColHeader, { width: 68, textAlign: 'center' }]}>TIER</Text>
                    <Text style={[styles.tableColHeader, { width: 34, textAlign: 'center' }]}>QTY</Text>
                    <Text style={[styles.tableColHeader, { width: 62, textAlign: 'right' }]}>UNIT (EX)</Text>
                    <Text style={[styles.tableColHeader, { width: 64, textAlign: 'right' }]}>TOTAL</Text>
                  </View>

                  {/* Rows */}
                  {items.map((it: any, idx: number) => {
                    const catLabel = it.category || (it.description?.toLowerCase().includes('mot') ? 'MOT' : 'Servicing');
                    const isEven = idx % 2 === 0;
                    return (
                      <View key={idx} style={[styles.tableRow, isEven ? styles.tableRowEven : styles.tableRowOdd]}>
                        <Text style={[styles.tableCellIndex, { width: 22 }]}>{idx + 1}</Text>
                        <View style={{ flex: 1, paddingHorizontal: 4 }}>
                          <Text style={styles.tableCellDesc}>{it.description}</Text>
                          {it.partNumber ? (
                            <Text style={styles.tableCellPartNum}>Part: {it.partNumber}</Text>
                          ) : null}
                        </View>
                        <View style={{ width: 68, alignItems: 'center' }}>
                          <View style={styles.catBadge}>
                            <Text style={styles.catBadgeText} numberOfLines={1}>{catLabel}</Text>
                          </View>
                        </View>
                        <Text style={[styles.tableCellQty, { width: 34 }]}>{it.quantity || 1}</Text>
                        <Text style={[styles.tableCellPrice, { width: 62 }]}>£{Number(it.unitPrice || 0).toFixed(2)}</Text>
                        <Text style={[styles.tableCellTotal, { width: 64 }]}>£{Number(it.totalPrice || 0).toFixed(2)}</Text>
                      </View>
                    );
                  })}
                </View>

                {/* 5. Financial Summary & Notes */}
                <View style={styles.financialSection}>
                  {/* Left: Terms & Notes */}
                  <View style={styles.termsCol}>
                    <Text style={styles.termsHeading}>PAYMENT & SETTLEMENT TERMS</Text>
                    <Text style={styles.termsBody}>
                      Settlement via Cash or Card on vehicle collection. Vehicle inspected under OnDoorCarService UK partner standards.
                    </Text>
                    {notes ? (
                      <View style={styles.technicianNotesBox}>
                        <Text style={styles.technicianNotesTitle}>Technician Notes:</Text>
                        <Text style={styles.technicianNotesContent}>{notes}</Text>
                      </View>
                    ) : null}
                    <View style={styles.signatureBox}>
                      <View style={styles.signatureLine} />
                      <Text style={styles.signatureLabel}>Authorized Workshop Stamp / Signature</Text>
                    </View>
                  </View>

                  {/* Right: Totals Calculation */}
                  <View style={styles.totalsCol}>
                    <View style={styles.totalsLine}>
                      <Text style={styles.totalsLineKey}>Net Subtotal:</Text>
                      <Text style={styles.totalsLineVal}>£{subtotal.toFixed(2)}</Text>
                    </View>
                    {discountAmount > 0 ? (
                      <View style={styles.totalsLine}>
                        <Text style={[styles.totalsLineKey, { color: '#DC2626' }]}>{discountLabel}</Text>
                        <Text style={[styles.totalsLineVal, { color: '#DC2626' }]}>-£{discountAmount.toFixed(2)}</Text>
                      </View>
                    ) : null}
                    <View style={styles.totalsLine}>
                      <Text style={styles.totalsLineKey}>UK VAT ({vatRate}%):</Text>
                      <Text style={styles.totalsLineVal}>£{vatAmount.toFixed(2)}</Text>
                    </View>

                    {/* Solid Grand Total Box */}
                    <View style={styles.grandTotalBanner}>
                      <View>
                        <Text style={styles.grandTotalLabel}>TOTAL PAYABLE</Text>
                        <Text style={styles.grandTotalSub}>Inc. UK 20% VAT</Text>
                      </View>
                      <Text style={styles.grandTotalAmount}>£{grandTotal.toFixed(2)}</Text>
                    </View>
                  </View>
                </View>

                {/* 6. OnDoorCarService Watermark & Legal Footer */}
                <View style={styles.bluemarkFooter}>
                  <View style={styles.footerBlueDivider} />
                  <Text style={styles.footerWatermarkTitle}>
                    ★ ONDOORCARSERVICE UK • OFFICIAL AUTOMOTIVE TAX INVOICE ★
                  </Text>
                  <Text style={styles.footerSecurityText}>
                    🔒 Digital Security Seal: ODCS-{String(invoiceNumber || bookingRef).replace(/[^a-zA-Z0-9]/g, '')} • HMRC UK VAT Compliant
                  </Text>
                  <Text style={styles.footerLegalText}>
                    Standard A4 printable tax invoice format. Meets statutory UK VAT criteria for automotive servicing and DVSA vehicle records.
                  </Text>
                </View>

              </View>
            </ScrollView>
          )}

          {/* Footer Action Buttons */}
          <View style={[styles.footerBar, { borderTopColor: theme.colors.border }]}>
            <TouchableOpacity
              onPress={handleDownloadReceipt}
              style={[styles.downloadBtn, { backgroundColor: '#012652' }]}
              activeOpacity={0.8}
            >
              <MaterialCommunityIcons name="file-pdf-box" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
              <Text style={styles.downloadBtnText}>📥 Download Official A4 Invoice (PDF)</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={onClose}
              style={[styles.closeModalBtn, { borderColor: theme.colors.border, backgroundColor: theme.colors.background }]}
              activeOpacity={0.8}
            >
              <Text style={[styles.closeModalBtnText, { color: theme.colors.text }]}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    width: '100%',
    height: '94%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  headerTitle: {
    fontSize: 16,
    fontFamily: fonts.bold,
  },
  subText: {
    fontSize: 11,
    fontFamily: fonts.regular,
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  loadingText: {
    marginTop: 10,
    fontSize: 13,
    fontFamily: fonts.regular,
  },
  invoiceScrollContent: {
    paddingHorizontal: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  // Corporate A4 Card Styling
  invoiceA4Card: {
    width: '100%',
    maxWidth: 480,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 4,
    paddingBottom: 14,
  },
  brandHeaderBand: {
    backgroundColor: '#012652',
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brandAccentLine: {
    height: 3,
    backgroundColor: '#1677FF',
    width: '100%',
  },
  brandTitleText: {
    fontSize: 15,
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    letterSpacing: 0.8,
  },
  brandSubTitleText: {
    fontSize: 8,
    fontFamily: fonts.semiBold,
    color: '#93C5FD',
    marginTop: 2,
    letterSpacing: 0.3,
  },
  brandBadgeText: {
    fontSize: 7.5,
    fontFamily: fonts.bold,
    color: '#60A5FA',
    marginTop: 2,
  },
  invoiceHeadingText: {
    fontSize: 13,
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  vatRateSubText: {
    fontSize: 8,
    fontFamily: fonts.regular,
    color: '#93C5FD',
    marginTop: 1,
  },
  invoiceNumberHighlight: {
    fontSize: 10.5,
    fontFamily: fonts.bold,
    color: '#FDE047',
    marginTop: 3,
  },
  metadataRibbon: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  metaRibbonItem: {
    flex: 1,
  },
  metaRibbonLabel: {
    fontSize: 7.5,
    fontFamily: fonts.bold,
    color: '#64748B',
    letterSpacing: 0.4,
  },
  metaRibbonValue: {
    fontSize: 9.5,
    fontFamily: fonts.bold,
    color: '#0F172A',
    marginTop: 1,
  },
  metaRibbonDivider: {
    width: 1,
    height: 20,
    backgroundColor: '#CBD5E1',
    marginHorizontal: 8,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    borderWidth: 1,
  },
  statusPillPaid: {
    backgroundColor: '#ECFDF5',
    borderColor: '#10B981',
  },
  statusPillDue: {
    backgroundColor: '#FFFBEB',
    borderColor: '#F59E0B',
  },
  statusPillText: {
    fontSize: 8.5,
    fontFamily: fonts.bold,
  },
  statusPillTextPaid: {
    color: '#065F46',
  },
  statusPillTextDue: {
    color: '#B45309',
  },
  entityContainer: {
    flexDirection: 'row',
    paddingHorizontal: 10,
    paddingTop: 10,
    gap: 8,
  },
  entityCard: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
  },
  entityCardHeader: {
    backgroundColor: '#012652',
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  entityCardHeaderText: {
    fontSize: 7,
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  entityCardBody: {
    padding: 8,
  },
  garageNameText: {
    fontSize: 10.5,
    fontFamily: fonts.bold,
    color: '#012652',
    marginBottom: 2,
  },
  customerNameText: {
    fontSize: 10.5,
    fontFamily: fonts.bold,
    color: '#0F172A',
    marginBottom: 2,
  },
  entityBodyText: {
    fontSize: 8.5,
    fontFamily: fonts.regular,
    color: '#334155',
    lineHeight: 12,
  },
  entityBodyMuted: {
    fontSize: 8,
    fontFamily: fonts.regular,
    color: '#64748B',
    marginTop: 1,
  },
  entityVtsBadge: {
    fontSize: 7.5,
    fontFamily: fonts.bold,
    color: '#0284C7',
    marginTop: 3,
  },
  vehicleSpecRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
    paddingTop: 5,
    borderTopWidth: 0.5,
    borderTopColor: '#E2E8F0',
  },
  ukVrnPlateBox: {
    backgroundColor: '#FFD200',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 3,
    borderWidth: 1,
    borderColor: '#000000',
  },
  ukVrnPlateText: {
    fontSize: 9.5,
    fontFamily: fonts.bold,
    color: '#000000',
    letterSpacing: 0.8,
  },
  vehicleModelText: {
    fontSize: 8.5,
    fontFamily: fonts.bold,
    color: '#0F172A',
  },
  engineTierText: {
    fontSize: 7.5,
    fontFamily: fonts.bold,
    color: '#1677FF',
    marginTop: 1,
  },
  tableCard: {
    marginHorizontal: 10,
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 6,
    overflow: 'hidden',
  },
  tableHeaderRow: {
    backgroundColor: '#012652',
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 6,
  },
  tableColHeader: {
    fontSize: 7.5,
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderBottomWidth: 0.5,
    borderBottomColor: '#E2E8F0',
  },
  tableRowEven: {
    backgroundColor: '#FFFFFF',
  },
  tableRowOdd: {
    backgroundColor: '#F8FAFC',
  },
  tableCellIndex: {
    fontSize: 8,
    fontFamily: fonts.regular,
    color: '#64748B',
    textAlign: 'center',
  },
  tableCellDesc: {
    fontSize: 9.5,
    fontFamily: fonts.bold,
    color: '#0F172A',
  },
  tableCellPartNum: {
    fontSize: 7.5,
    fontFamily: fonts.regular,
    color: '#64748B',
    marginTop: 1,
  },
  catBadge: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 3,
  },
  catBadgeText: {
    fontSize: 7,
    fontFamily: fonts.bold,
    color: '#1E40AF',
  },
  tableCellQty: {
    fontSize: 9,
    fontFamily: fonts.semiBold,
    color: '#0F172A',
    textAlign: 'center',
  },
  tableCellPrice: {
    fontSize: 9,
    fontFamily: fonts.regular,
    color: '#334155',
    textAlign: 'right',
  },
  tableCellTotal: {
    fontSize: 9.5,
    fontFamily: fonts.bold,
    color: '#0F172A',
    textAlign: 'right',
  },
  financialSection: {
    flexDirection: 'row',
    paddingHorizontal: 10,
    marginTop: 10,
    gap: 8,
  },
  termsCol: {
    flex: 1.1,
  },
  termsHeading: {
    fontSize: 7.5,
    fontFamily: fonts.bold,
    color: '#012652',
    letterSpacing: 0.3,
  },
  termsBody: {
    fontSize: 7.5,
    fontFamily: fonts.regular,
    color: '#475569',
    marginTop: 2,
    lineHeight: 11,
  },
  technicianNotesBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 4,
    padding: 5,
    marginTop: 6,
  },
  technicianNotesTitle: {
    fontSize: 7,
    fontFamily: fonts.bold,
    color: '#012652',
  },
  technicianNotesContent: {
    fontSize: 7.5,
    fontFamily: fonts.regular,
    color: '#334155',
    marginTop: 1,
  },
  signatureBox: {
    marginTop: 12,
  },
  signatureLine: {
    height: 1,
    backgroundColor: '#94A3B8',
    width: '85%',
  },
  signatureLabel: {
    fontSize: 6.5,
    fontFamily: fonts.regular,
    color: '#94A3B8',
    marginTop: 2,
  },
  totalsCol: {
    flex: 0.9,
    justifyContent: 'flex-start',
  },
  totalsLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  totalsLineKey: {
    fontSize: 8.5,
    fontFamily: fonts.regular,
    color: '#475569',
  },
  totalsLineVal: {
    fontSize: 9,
    fontFamily: fonts.bold,
    color: '#0F172A',
  },
  grandTotalBanner: {
    backgroundColor: '#012652',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 7,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 6,
  },
  grandTotalLabel: {
    fontSize: 7.5,
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  grandTotalSub: {
    fontSize: 6.5,
    fontFamily: fonts.regular,
    color: '#93C5FD',
  },
  grandTotalAmount: {
    fontSize: 13,
    fontFamily: fonts.bold,
    color: '#FDE047',
  },
  bluemarkFooter: {
    marginHorizontal: 10,
    marginTop: 12,
    paddingTop: 8,
    alignItems: 'center',
  },
  footerBlueDivider: {
    height: 1.5,
    backgroundColor: '#012652',
    width: '100%',
    marginBottom: 6,
  },
  footerWatermarkTitle: {
    fontSize: 7.5,
    fontFamily: fonts.bold,
    color: '#012652',
    letterSpacing: 0.5,
    textAlign: 'center',
  },
  footerSecurityText: {
    fontSize: 7,
    fontFamily: fonts.regular,
    color: '#475569',
    marginTop: 3,
    textAlign: 'center',
  },
  footerLegalText: {
    fontSize: 6.5,
    fontFamily: fonts.regular,
    color: '#94A3B8',
    marginTop: 2,
    textAlign: 'center',
    lineHeight: 9,
  },
  footerBar: {
    padding: 12,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: 10,
  },
  downloadBtn: {
    flex: 2,
    flexDirection: 'row',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#012652',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3,
  },
  downloadBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontFamily: fonts.bold,
  },
  closeModalBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeModalBtnText: {
    fontSize: 12.5,
    fontFamily: fonts.bold,
  },
});
