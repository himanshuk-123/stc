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
import CustomButton from '../component/button';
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
  const [reference, setReference] = useState<string>('');
  const [selectedQuickAmount, setSelectedQuickAmount] = useState<number | null>(null);
  const [error, setError] = useState<string>('');
  const [referenceError, setReferenceError] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmittingReference, setIsSubmittingReference] = useState(false);
  const [bankList, setBankList] = useState<BankItem[]>([]);
  const [selectedBank, setSelectedBank] = useState<BankItem | null>(null);
  const [bankListLoading, setBankListLoading] = useState(true);
  const viewShotRef = useRef<any>(null);

  const smsSubscription = useRef<any>(null);

  const isFocused = useIsFocused();
  const navigation = useNavigation<any>();
  const userData = useAppSelector((state: any) => state.user);

  // ── SMS Listener — silently forwards every bank SMS to backend API ────────
  const stopSmsListener = useCallback(() => {
    if (smsSubscription.current) {
      smsSubscription.current.remove();
      smsSubscription.current = null;
    }
  }, []);

  const startSmsListener = useCallback(async () => {
    if (!SmsListener || Platform.OS !== 'android') return;
    const granted = await requestSmsPermission();
    if (!granted) return;

    smsSubscription.current = SmsListener.addListener((message: any) => {
      const { body } = message;
      if (!body) return;
      // Forward SMS body to backend — no UI update needed
      const encoded = encodeURIComponent(body);
      fetch(`https://onlinerechargeservice.in/App/webservice/WalletAutoMessage2?Response=${encoded}`)
        .catch(err => console.warn('WalletAutoMessage2 error:', err));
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
  // ─────────────────────────────────────────────────────────────────────────

  const handleShare = async () => {
    if (!viewShotRef.current) {
      Alert.alert('Error', 'QR preview is not available yet.');
      return;
    }

    try {
      const uri = await viewShotRef.current.capture();

      await Share.open({
        url: uri,
        type: 'image/png',
        failOnCancel: false,
      });
    } catch (shareError) {
      console.error('QR share error:', shareError);
      Alert.alert('Error', 'Unable to share QR code. Please try again.');
    }
  };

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

        console.log('Bank List Response:', response.data);

        if (response.data.STATUSCODE === '1' && response.data.MESSAGE === 'SUCCESS') {
          const activeUpibanks = (response.data.BANKLIST as BankItem[]).filter((bank: BankItem) => {
            const hasImage = typeof bank.images === 'string' && bank.images.trim().length > 0;
            return bank.IsUpiActive === 1 && hasImage;
          });
          setBankList(activeUpibanks);

          if (activeUpibanks.length > 0) {
            setSelectedBank(activeUpibanks[0]);
          } else {
            setSelectedBank(null);
          }
        } else {
          Alert.alert('Error', 'Failed to load bank list');
        }
      } catch (fetchError) {
        console.error('Bank List Error:', fetchError);
      } finally {
        setBankListLoading(false);
      }
    };

    if (isFocused) {
      loadBankList();
    }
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

    // Check against selected bank limits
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

  const validateReference = (value: string): boolean => {
    if (!value || value.trim() === '') {
      setReferenceError('Please enter UTR / reference number');
      return false;
    }

    if (value.trim().length < 6) {
      setReferenceError('Please enter a valid UTR / reference number');
      return false;
    }

    setReferenceError('');
    return true;
  };

  const handleAmountChange = (value: string) => {
    // Allow only numbers and decimal point
    const sanitized = value.replace(/[^0-9.]/g, '');
    
    // Prevent multiple decimal points
    const parts = sanitized.split('.');
    const formatted = parts.length > 2 ? parts[0] + '.' + parts.slice(1).join('') : sanitized;
    
    setAmount(formatted);
    setSelectedQuickAmount(null); // Reset quick selection
    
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

  const handleReferenceChange = (value: string) => {
    const formatted = value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    setReference(formatted);

    if (formatted) {
      validateReference(formatted);
    } else {
      setReferenceError('');
    }
  };

  const handlePayment = async () => {
    if (!validateAmount(amount)) {
      return;
    }

    if (!selectedBank) {
      Alert.alert('Error', 'Please select a payment method');
      return;
    }

    // Check if amount is within bank limits
    const rawMin = selectedBank.MinAmount;
    const rawMax = selectedBank.MaxAmount;
    const minAmount = typeof rawMin === 'number' ? rawMin : rawMin ? parseFloat(rawMin) : 10;
    const maxAmount = typeof rawMax === 'number' ? rawMax : rawMax ? parseFloat(rawMax) : null;

    if (parseFloat(amount) < minAmount) {
      Alert.alert(
        'Error',
        `Minimum amount is ₹${minAmount}`
      );
      return;
    }

    if (maxAmount !== null && parseFloat(amount) > maxAmount) {
      Alert.alert(
        'Error',
        `Maximum amount for ${selectedBank.Bank_name} is ₹${maxAmount}`
      );
      return;
    }
    setIsLoading(true);
    await handleShare();
    setIsLoading(false);
  };

  const handleSubmitReference = async () => {
    if (!validateAmount(amount)) {
      return;
    }

    if (!selectedBank) {
      Alert.alert('Error', 'Please select a payment method');
      return;
    }

    if (!validateReference(reference)) {
      return;
    }

    const payload = {
      Tokenid: userData.tokenid,
      RequestTo: 'Admin',
      Amount: amount,
      SecAmt: null,
      Mode: 4,
      Bankid: selectedBank.Bankid,
      WalletType: 1,
      RefrenceNo: reference.trim(),
      Remark: 'PayU UPI Payment',
      Response: null,
      Version: Platform.OS === 'android' ? Platform.Version.toString() : '1',
      Location: userData.Location || userData.location || null,
    };

    try {
      setIsSubmittingReference(true);
      const response = await BankService.PaymentRequest(payload);
      navigation.navigate('ProgressScreen', { Time: response.data.Time });
    } catch (submitError) {
      console.error('Payment Request Error:', submitError);
      Alert.alert('Error', 'Unable to submit UTR number. Please try again.');
    } finally {
      setIsSubmittingReference(false);
    }
  };

  const isPaymentDisabled = !amount || !!error || parseFloat(amount) < 10 || isLoading || !selectedBank;
  const isSubmitDisabled = !amount || !!error || !selectedBank || !reference || !!referenceError || isSubmittingReference || isLoading;

  return (
    <GradientLayout>
      <SafeAreaView style={styles.container}>
        <Header headingTitle="Pay Via UPI" />
        
        <ScrollView 
          showsVerticalScrollIndicator={true}
          persistentScrollbar={true}
          indicatorStyle="black"
          contentContainerStyle={styles.scrollContent}
        >
          <View style={styles.content}>
            {/* Title */}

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

            <View style={styles.inputContainer}>
              <Text style={styles.inputLabel}>Enter Reference Number</Text>
              <View style={[styles.referenceInputWrapper, referenceError && styles.inputWrapperError]}>
                <TextInput
                  style={styles.referenceInput}
                  placeholder="Enter Reference Number"
                  placeholderTextColor="#999"
                  value={reference}
                  onChangeText={handleReferenceChange}
                  autoCapitalize="characters"
                  maxLength={30}
                />
              </View>
              {referenceError ? <Text style={styles.errorText}>{referenceError}</Text> : null}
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
                    <Text
                      style={[
                        styles.quickAmountText,
                        selectedQuickAmount === quickAmount && styles.quickAmountTextActive,
                      ]}
                    >
                      ₹{quickAmount}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {/* Bank List Loading */}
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
                {/* Select Payment Method */}
                <Text style={styles.bankSelectionLabel}>Select Payment Method</Text>

                {/* Bank Cards */}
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
                      onPress={() => setSelectedBank(bank)}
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

                {/* Hidden ViewShot for capturing selected bank QR */}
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

            {/* Payment Button */}
            <TouchableOpacity
              style={[
                styles.paymentButton,
                isPaymentDisabled && styles.paymentButtonDisabled,
              ]}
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
                  <Text style={styles.paymentButtonSubtext}>
                    via UPI
                  </Text>
                </>
              )}
            </TouchableOpacity>

            <View style={styles.submitButtonContainer}>
              <CustomButton
                title={isSubmittingReference ? 'Submitting...' : 'Submit UTR'}
                onPress={handleSubmitReference}
                disabled={isSubmitDisabled}
              />
            </View>

            {/* Info Text */}
            <View style={styles.infoContainer}>
              <Text style={styles.infoText}>
                • Amount limits vary by payment method
              </Text>
              <Text style={styles.infoText}>
                • Money will be added to your wallet instantly
              </Text>
              <Text style={styles.infoText}>
                • Secure UPI payment gateway
              </Text>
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
  title: {
    fontSize: moderateScale(24),
    fontWeight: 'bold',
    color: '#1a1a1a',
    marginTop: verticalScale(8),
    marginBottom: verticalScale(20),
    textAlign: 'center',
  },
  
  // Input Styles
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
  referenceInputWrapper: {
    backgroundColor: '#fff',
    borderRadius: moderateScale(12),
    borderWidth: 2,
    borderColor: '#e0e0e0',
    paddingHorizontal: horizontalScale(16),
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  referenceInput: {
    fontSize: moderateScale(16),
    fontWeight: '600',
    color: '#1a1a1a',
    paddingVertical: verticalScale(14),
  },
  errorText: {
    color: '#ff3b30',
    fontSize: moderateScale(12),
    marginTop: verticalScale(4),
    marginLeft: horizontalScale(8),
  },
  referenceHintText: {
    color: '#666',
    fontSize: moderateScale(11),
    marginTop: verticalScale(6),
    marginLeft: horizontalScale(8),
    lineHeight: moderateScale(16),
  },
  limitText: {
    color: '#0066cc',
    fontSize: moderateScale(11),
    marginTop: verticalScale(6),
    marginLeft: horizontalScale(8),
    fontWeight: '500',
  },
  
  // Quick Amount Styles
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
  
  // Payment Button Styles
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
  submitButtonContainer: {
    marginBottom: verticalScale(20),
  },

  // Loading & Error Styles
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

  // Bank Selection Styles
  bankSelectionLabel: {
    fontSize: moderateScale(15),
    fontWeight: '600',
    color: '#333',
    marginBottom: verticalScale(12),
    // marginTop: verticalScale(20),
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
  bankHolder: {
    fontSize: moderateScale(11),
    color: '#666',
    textAlign: 'center',
    marginBottom: verticalScale(6),
  },

  // Selected Bank Info Styles
  selectedBankInfo: {
    backgroundColor: '#f0f7ff',
    borderRadius: moderateScale(10),
    padding: horizontalScale(12),
    marginBottom: verticalScale(20),
    borderLeftWidth: 4,
    borderLeftColor: '#5856D6',
  },
  selectedBankLabel: {
    fontSize: moderateScale(12),
    color: '#999',
    marginBottom: verticalScale(4),
  },
  selectedBankName: {
    fontSize: moderateScale(14),
    fontWeight: '600',
    color: '#333',
  },
  selectedBankHolder: {
    fontSize: moderateScale(12),
    color: '#666',
    marginTop: verticalScale(4),
  },
  
  // Info Styles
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