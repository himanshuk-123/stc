/**
 * SMS Parser — extracts UTR / reference number and amount from Indian bank SMS.
 * Covers SBI, HDFC, ICICI, Axis, Kotak, BOI, PNB, GPay, PhonePe, Paytm, etc.
 */

const AMOUNT_PATTERNS = [
  /Rs\.?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)/i,
  /INR\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)/i,
  /debited for Rs\.?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)/i,
  /(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?) has been debited/i,
  /amount of Rs\.?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)/i,
];

const REF_PATTERNS = [
  /\(Ref No\.\s*(\d{8,})\)/i,
  /Ref\s*No\.?\s*(\d{8,})/i,
  /UPI\s*Ref\.?\s*No\.?\s*(\d{8,})/i,
  /UPI\s*Ref[:\s]+(\d{8,})/i,
  /transaction\s*Ref\.?\s*No\.?\s*(\d{8,})/i,
  /txn\s*(?:id|ref)[:\s]+([a-zA-Z0-9]{8,})/i,
  /reference\s*(?:no|number)[:\s]+([a-zA-Z0-9]{8,})/i,
  /Ref[:\s]+(\d{8,})/i,
  /UTR[:\s#]+([a-zA-Z0-9]{12,22})/i,
  /UTR\s*No\.?\s*[:\s]+([a-zA-Z0-9]{12,22})/i,
];

const DEBIT_KEYWORDS = [
  /debited/i,
  /spent/i,
  /paid/i,
  /payment.*(?:successful|done|completed)/i,
  /money.*(?:sent|transferred)/i,
  /transferred.*from/i,
];

const UPI_KEYWORDS = [
  /UPI/i,
  /GPay/i,
  /PhonePe/i,
  /Paytm/i,
  /BHIM/i,
];

/**
 * Parse a bank SMS and extract UTR/ref and amount.
 * @param {string} smsBody
 * @returns {{ amount: number|null, refNo: string|null, isPaymentSMS: boolean }}
 */
export function parseBankSMS(smsBody) {
  if (!smsBody || typeof smsBody !== 'string') {
    return { amount: null, refNo: null, isPaymentSMS: false };
  }

  const body = smsBody.trim();

  const isDebit = DEBIT_KEYWORDS.some(p => p.test(body));
  const isUPI   = UPI_KEYWORDS.some(p => p.test(body));
  const isPaymentSMS = isDebit && isUPI;

  if (!isPaymentSMS) {
    return { amount: null, refNo: null, isPaymentSMS: false };
  }

  let amount = null;
  for (const pattern of AMOUNT_PATTERNS) {
    const match = body.match(pattern);
    if (match) {
      const parsed = parseFloat(match[1].replace(/,/g, ''));
      if (!isNaN(parsed) && parsed > 0) { amount = parsed; break; }
    }
  }

  let refNo = null;
  for (const pattern of REF_PATTERNS) {
    const match = body.match(pattern);
    if (match) { refNo = match[1].trim(); break; }
  }

  return { amount, refNo, isPaymentSMS };
}

export function amountMatches(parsedAmount, requestedAmount) {
  if (parsedAmount === null || requestedAmount === null) return false;
  return Math.abs(parsedAmount - requestedAmount) < 1;
}
