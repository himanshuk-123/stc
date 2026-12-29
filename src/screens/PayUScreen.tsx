import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  SafeAreaView,
  Alert,
  ScrollView,
  ActivityIndicator,
  Platform,
  Image,
  PermissionsAndroid,
} from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import Header from '../component/Header';
import GradientLayout from '../component/GradientLayout';
import { horizontalScale, moderateScale, verticalScale } from '../utils/responsive';
import { useAppSelector } from '../redux/hooks';
import BankService from '../services/BankService';
import ViewShot from 'react-native-view-shot';
import Share from 'react-native-share';

// SMS Listener — Android only
let SmsListener: any = null;
try {
  SmsListener = require('react-native-android-sms-listener').default;
} catch (e) {
  console.warn('react-native-android-sms-listener not available');
}

async function requestSmsPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const granted = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.READ_SMS,
      PermissionsAndroid.PERMISSIONS.RECEIVE_SMS,
    ]);
    return (
      granted[PermissionsAndroid.PERMISSIONS.READ_SMS] === PermissionsAndroid.RESULTS.GRANTED &&
      granted[PermissionsAndroid.PERMISSIONS.RECEIVE_SMS] === PermissionsAndroid.RESULTS.GRANTED
    );
  } catch {
    return false;
  }
}

const IMAGE_BASE_URL = 'https://onlinerechargeservice.in';

type BankItem = {
  Bankid: number | string;
  Bank_name?: string;
  HolderName?: string;
  MinAmount?: number | string;
  MaxAmount?: number | string | null;
  IsUpiActive?: number;
  images?: string | null;
};

const PayUScreen = () => {
  const [amount, setAmount] = useState<string>('');
  const [selectedQuickAmount, setSelectedQuickAmount] = useState<number | null>(null);
  const [error, setError] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [bankList, setBankList] = useState<BankItem[]>([]);
  const [selectedBank, setSelectedBank] = useState<BankItem | null>(null);
  const [bankListLoading, setBankListLoading] = useState(true);
  const viewShotRef = useRef<any>(null);
  const smsSubscription = useRef<any>(null);

  const isFocused = useIsFocused();
  const navigation = useNavigation<any>();
  const userData = useAppSelector((state: any) => state.user);

  // Refs to avoid stale closures inside the SMS listener callback
  const navigationRef = useRef(navigation);
  const userDataRef   = useRef(userData);
  const selectedBankRef = useRef<BankItem | null>(null);

  useEffect(() => { navigationRef.current = navigation; }, [navigation]);
  useEffect(() => { userDataRef.current = userData; },   [userData]);

  // ── SMS Listener ──────────────────────────────────────────────────────────
  const stopSmsListener = useCallback(() => {
    if (smsSubscription.current) {
      smsSubscription.current.remove();
      smsSubscription.current = null;
    }
  }, []);

  const startSmsListener = useCallback(async () => {
    if (!SmsListener || Platform.OS !== 'android') return;
    if (smsSubscription.current) return;

    const granted = await requestSmsPermission();
    if (!granted) return;

    smsSubscription.current = SmsListener.addListener(async (message: any) => {
      const { body } = message;
      if (!body) return;

      try {
        // Step 1: Send SMS to WalletAutoMessage2 and get response
        const encoded  = encodeURIComponent(body);
        const res      = await fetch(
          `https://onlinerechargeservice.in/App/webservice/WalletAutoMessage2?Response=${encoded}`
        );
        const text = await res.text();

        // Response format: "Success,<amount>,<refNo>"
        const parts = text.trim().split(',');
        if (parts[0]?.toLowerCase() !== 'success' || !parts[2]) return;

        const refNo     = parts[2].trim();
        const rawAmount = parts[1]?.trim() || '0';
        // Only integer part — ignore decimals
        const amount    = String(Math.floor(parseFloat(rawAmount)));

        // Step 2: Call WalletRequest with the real reference number and amount
        const ud = userDataRef.current;
        const payload = {
          Tokenid:    ud.tokenid,
          RequestTo:  'Admin',
          Amount:     amount,
          SecAmt:     null,
          Mode:       4,
          Bankid:     selectedBankRef.current?.Bankid,
          WalletType: 1,
          RefrenceNo: refNo,
          Remark:     'PayU UPI Payment',
          Response:   null,
          Version:    Platform.OS === 'android' ? Platform.Version.toString() : '1',
          Location:   ud.Location || ud.location || null,
        };

        const walletRes  = await BankService.PaymentRequest(payload);
        const walletTime = walletRes.data.Time;

        // Step 3: Navigate to ProgressScreen
        navigationRef.current.navigate('ProgressScreen', { Time: walletTime });

      } catch (err) {
        console.warn('[SMS] Processing error:', err);
      }
    });
  }, []);

  useEffect(() => {
    if (isFocused) {
      startSmsListener();
    } else {
      stopSmsListener();
    }
    return () => stopSmsListener();
  }, [isFocused]);
  // ──────────────────────────────────────────────────────────────────────────

  // Fetch bank list on screen focus
  useEffect(() => {
    const loadBankList = async () => {
      setBankListLoading(true);
      try {
        const response = await BankService.BankList(
          userData.tokenid,
          Platform.OS === 'android' ? Platform.Version.toString() : '1',
          userData.location || null
        );

        if (response.data.STATUSCODE === '1' && response.data.MESSAGE === 'SUCCESS') {
          const activeUpibanks = (response.data.BANKLIST as BankItem[]).filter((bank: BankItem) => {
            const hasImage = typeof bank.images === 'string' && bank.images.trim().length > 0;
            return bank.IsUpiActive === 1 && hasImage;
          });
          setBankList(activeUpibanks);
          const firstBank = activeUpibanks.length > 0 ? activeUpibanks[0] : null;
          setSelectedBank(firstBank);
          selectedBankRef.current = firstBank;
        } else {
          Alert.alert('Error', 'Failed to load bank list');
        }
      } catch (fetchError) {
        console.error('Bank List Error:', fetchError);
      } finally {
        setBankListLoading(false);
      }
    };

    if (isFocused) loadBankList();
  }, [isFocused, userData.location, userData.tokenid]);

  const validateAmount = (value: string): boolean => {
    const numValue = parseFloat(value);

    if (!value || value.trim() === '') {
      setError('Please enter an amount');
      return false;
    }
    if (isNaN(numValue)) {
      setError('Please enter a valid number');
      return false;
    }
    if (selectedBank) {
      const rawMin = selectedBank.MinAmount;
      const rawMax = selectedBank.MaxAmount;
      const minAmount = typeof rawMin === 'number' ? rawMin : rawMin ? parseFloat(rawMin) : 10;
      const maxAmount = typeof rawMax === 'number' ? rawMax : rawMax ? parseFloat(rawMax) : null;

      if (numValue < minAmount) {
        setError(`Minimum amount is ₹${minAmount}`);
        return false;
      }
      if (maxAmount !== null && numValue > maxAmount) {
        setError(`Maximum amount for ${selectedBank.Bank_name} is ₹${maxAmount}`);
        return false;
      }
    }
    setError('');
    return true;
  };

  const handleAmountChange = (value: string) => {
    const sanitized = value.replace(/[^0-9.]/g, '');
    const parts = sanitized.split('.');
    const formatted = parts.length > 2 ? parts[0] + '.' + parts.slice(1).join('') : sanitized;
    setAmount(formatted);
    setSelectedQuickAmount(null);
    if (formatted) {
      validateAmount(formatted);
    } else {
      setError('');
    }
  };

  const handleQuickAmountSelect = (quickAmount: number) => {
    setAmount(quickAmount.toString());
    setSelectedQuickAmount(quickAmount);
    validateAmount(quickAmount.toString());
  };

  const handlePayment = async () => {
    if (!validateAmount(amount)) return;
    if (!selectedBank) {
      Alert.alert('Error', 'Please select a payment method');
      return;
    }

    setIsLoading(true);
    try {
      // Step 1: Call StcPay API silently — registers the payment request
      await BankService.StcPay(userData.tokenid, parseFloat(amount));

      // Step 2: Share QR so user can pay via GPay / PhonePe etc.
      if (viewShotRef.current) {
        const uri = await viewShotRef.current.capture();
        await Share.open({ url: uri, type: 'image/png', failOnCancel: false });
      }

      // Navigation to ProgressScreen happens automatically after SMS is
      // received, WalletAutoMessage2 returns Success, and WalletRequest is called.

    } catch (err) {
      console.error('Payment Error:', err);
      Alert.alert('Error', 'Unable to process payment. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const isPaymentDisabled = !amount || !!error || parseFloat(amount) < 10 || isLoading || !selectedBank;

  return (
    <GradientLayout>
      <SafeAreaView style={styles.container}>
        <Header headingTitle="Pay Via UPI" />

        <ScrollView
          showsVerticalScrollIndicator={true}
          persistentScrollbar={true}
          contentContainerStyle={styles.scrollContent}
        >
          <View style={styles.content}>

            {/* Amount Input */}
            <View style={styles.inputContainer}>
              <Text style={styles.inputLabel}>Enter Amount</Text>
              <View style={[styles.inputWrapper, error && styles.inputWrapperError]}>
                <Text style={styles.currencySymbol}>₹</Text>
                <TextInput
                  style={styles.input}
                  placeholder="0"
                  placeholderTextColor="#999"
                  keyboardType="decimal-pad"
                  value={amount}
                  onChangeText={handleAmountChange}
                  maxLength={7}
                />
              </View>
              {error ? <Text style={styles.errorText}>{error}</Text> : null}
              {selectedBank && (
                <Text style={styles.limitText}>
                  {selectedBank.MaxAmount
                    ? `Amount range: ₹${selectedBank.MinAmount || 10} - ₹${selectedBank.MaxAmount}`
                    : `Minimum amount: ₹${selectedBank.MinAmount || 10}`}
                </Text>
              )}
            </View>

            {/* Quick Amount Buttons */}
            <View style={styles.quickAmountContainer}>
              <Text style={styles.quickAmountLabel}>Quick Select</Text>
              <View style={styles.quickAmountGrid}>
                {[500, 1000, 2000, 4000, 5000].map((quickAmount) => (
                  <TouchableOpacity
                    key={quickAmount}
                    style={[
                      styles.quickAmountButton,
                      selectedQuickAmount === quickAmount && styles.quickAmountButtonActive,
                    ]}
                    onPress={() => handleQuickAmountSelect(quickAmount)}
                    activeOpacity={0.7}
                  >
                    <Text style={[
                      styles.quickAmountText,
                      selectedQuickAmount === quickAmount && styles.quickAmountTextActive,
                    ]}>
                      ₹{quickAmount}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {/* Bank List */}
            {bankListLoading ? (
              <View style={styles.loadingContainer}>
                <ActivityIndicator size="large" color="#5856D6" />
                <Text style={styles.loadingText}>Loading payment methods...</Text>
              </View>
            ) : bankList.length === 0 ? (
              <View style={styles.noDataContainer}>
                <Text style={styles.noDataText}>No payment methods available</Text>
              </View>
            ) : (
              <>
                <Text style={styles.bankSelectionLabel}>Select Payment Method</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.bankCardsContainer}
                  contentContainerStyle={styles.bankCardsContent}
                >
                  {bankList.map((bank) => (
                    <TouchableOpacity
                      key={bank.Bankid}
                      style={[
                        styles.bankCard,
                        selectedBank?.Bankid === bank.Bankid && styles.bankCardActive,
                      ]}
                      onPress={() => { setSelectedBank(bank); selectedBankRef.current = bank; }}
                      activeOpacity={0.8}
                    >
                      {bank.images && (
                        <Image
                          source={{ uri: IMAGE_BASE_URL + bank.images }}
                          style={styles.bankImage}
                          resizeMode="contain"
                        />
                      )}
                      <Text style={styles.bankName}>{bank.HolderName}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>

                {/* Hidden ViewShot for QR sharing */}
                {selectedBank?.images && (
                  <ViewShot ref={viewShotRef} options={{ format: 'png', quality: 1 }}>
                    <View style={styles.qrPreviewContainer}>
                      <Image
                        source={{ uri: IMAGE_BASE_URL + selectedBank.images }}
                        style={styles.qrPreviewImage}
                        resizeMode="contain"
                      />
                    </View>
                  </ViewShot>
                )}
              </>
            )}

            {/* Pay Button */}
            <TouchableOpacity
              style={[styles.paymentButton, isPaymentDisabled && styles.paymentButtonDisabled]}
              onPress={handlePayment}
              disabled={isPaymentDisabled}
              activeOpacity={0.8}
            >
              {isLoading ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <>
                  <Text style={styles.paymentButtonText}>
                    {amount ? `Pay ₹${amount}` : 'Enter Amount to Continue'}
                  </Text>
                  <Text style={styles.paymentButtonSubtext}>via UPI</Text>
                </>
              )}
            </TouchableOpacity>

            {/* Info */}
            <View style={styles.infoContainer}>
              <Text style={styles.infoText}>• Amount limits vary by payment method</Text>
              <Text style={styles.infoText}>• Money will be added to your wallet after approval</Text>
              <Text style={styles.infoText}>• Secure UPI payment gateway</Text>
            </View>

          </View>
        </ScrollView>
      </SafeAreaView>
    </GradientLayout>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: horizontalScale(16),
    paddingTop: verticalScale(8),
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: verticalScale(24),
  },
  content: {
    flex: 1,
  },
  inputContainer: {
    marginBottom: verticalScale(20),
  },
  inputLabel: {
    fontSize: moderateScale(15),
    fontWeight: '600',
    color: '#333',
    marginBottom: verticalScale(6),
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: moderateScale(12),
    borderWidth: 2,
    borderColor: '#e0e0e0',
    paddingHorizontal: horizontalScale(16),
    paddingVertical: verticalScale(2),
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  inputWrapperError: {
    borderColor: '#ff3b30',
  },
  currencySymbol: {
    fontSize: moderateScale(24),
    fontWeight: 'bold',
    color: '#333',
    marginRight: horizontalScale(8),
  },
  input: {
    flex: 1,
    fontSize: moderateScale(28),
    fontWeight: 'bold',
    color: '#1a1a1a',
    padding: 0,
    paddingVertical: verticalScale(10),
  },
  errorText: {
    color: '#ff3b30',
    fontSize: moderateScale(12),
    marginTop: verticalScale(4),
    marginLeft: horizontalScale(8),
  },
  limitText: {
    color: '#0066cc',
    fontSize: moderateScale(11),
    marginTop: verticalScale(6),
    marginLeft: horizontalScale(8),
    fontWeight: '500',
  },
  quickAmountContainer: {
    marginBottom: verticalScale(10),
  },
  quickAmountLabel: {
    fontSize: moderateScale(15),
    fontWeight: '600',
    color: '#333',
    marginBottom: verticalScale(10),
  },
  quickAmountGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  quickAmountButton: {
    width: '18%',
    backgroundColor: '#fff',
    borderRadius: moderateScale(10),
    paddingVertical: verticalScale(10),
    paddingHorizontal: horizontalScale(4),
    marginBottom: verticalScale(8),
    borderWidth: 2,
    borderColor: '#e0e0e0',
    alignItems: 'center',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
  },
  quickAmountButtonActive: {
    backgroundColor: '#5856D6',
    borderColor: '#5856D6',
  },
  quickAmountText: {
    fontSize: moderateScale(13),
    fontWeight: '600',
    color: '#333',
  },
  quickAmountTextActive: {
    color: '#fff',
  },
  paymentButton: {
    backgroundColor: '#5856D6',
    borderRadius: moderateScale(12),
    paddingVertical: verticalScale(16),
    paddingHorizontal: horizontalScale(24),
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: verticalScale(24),
    elevation: 4,
    shadowColor: '#5856D6',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  paymentButtonDisabled: {
    backgroundColor: '#ccc',
    elevation: 0,
    shadowOpacity: 0,
  },
  paymentButtonText: {
    fontSize: moderateScale(18),
    fontWeight: 'bold',
    color: '#fff',
    marginBottom: verticalScale(4),
  },
  paymentButtonSubtext: {
    fontSize: moderateScale(12),
    color: '#fff',
    opacity: 0.9,
  },
  loadingContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: verticalScale(40),
  },
  loadingText: {
    marginTop: verticalScale(12),
    fontSize: moderateScale(14),
    color: '#666',
  },
  noDataContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: verticalScale(40),
    backgroundColor: '#f5f5f5',
    borderRadius: moderateScale(10),
  },
  noDataText: {
    fontSize: moderateScale(14),
    color: '#999',
  },
  bankSelectionLabel: {
    fontSize: moderateScale(15),
    fontWeight: '600',
    color: '#333',
    marginBottom: verticalScale(12),
  },
  bankCardsContainer: {
    marginBottom: verticalScale(16),
  },
  bankCardsContent: {
    paddingRight: horizontalScale(16),
  },
  bankCard: {
    width: horizontalScale(140),
    marginRight: horizontalScale(12),
    padding: horizontalScale(12),
    backgroundColor: '#fff',
    borderRadius: moderateScale(12),
    borderWidth: 2,
    borderColor: '#e0e0e0',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  bankCardActive: {
    borderColor: '#5856D6',
    backgroundColor: '#f3f0ff',
  },
  bankImage: {
    width: horizontalScale(80),
    height: verticalScale(50),
    marginBottom: verticalScale(8),
  },
  bankName: {
    fontSize: moderateScale(12),
    fontWeight: '600',
    color: '#333',
    textAlign: 'center',
    marginBottom: verticalScale(4),
  },
  infoContainer: {
    backgroundColor: '#f8f9fa',
    borderRadius: moderateScale(10),
    padding: moderateScale(14),
    borderLeftWidth: 4,
    borderLeftColor: '#5856D6',
    marginTop: verticalScale(8),
  },
  infoText: {
    fontSize: moderateScale(12),
    color: '#666',
    marginBottom: verticalScale(4),
    lineHeight: moderateScale(18),
  },
  qrPreviewContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
    borderRadius: moderateScale(12),
    paddingVertical: verticalScale(12),
    marginBottom: verticalScale(16),
  },
  qrPreviewImage: {
    width: horizontalScale(180),
    height: verticalScale(180),
    backgroundColor: '#f0f0f0',
    borderRadius: moderateScale(8),
  },
});

export default PayUScreen;
