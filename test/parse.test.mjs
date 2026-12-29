import test from 'node:test'
import assert from 'node:assert/strict'
import { parseAlert } from '../web/parse.mjs'

const read = (message, source = 'gmail') => parseAlert(message, { today: '2026-12-20', source })

test('salary alert separates the transaction and reported balance, omitting full identifiers', () => {
  const result = read('Salary amount of AED  12,000.00 credited to your A/C no. 000-100-0001***-02 on 24-NOV-2026. Available balance is  12,864.68', 'sms')
  assert.deepEqual(result, {
    type: 'income', amount: 12000, currency: 'AED', date: '2026-11-24',
    title: 'Salary', category: 'Salary', confidence: 'high', warnings: [], balance: 12864.68, last4: null
  })
})

test('DIB card and bank transactions have separate merchant, amount and balance', () => {
  const card = read('Your DIB card XXXX9876 has been used for AED 350.00 at PARKING LLC on 14/12/2026. Available Credit Limit: AED 12,000.00')
  assert.equal(card.title, 'PARKING LLC')
  assert.equal(card.type, 'expense')
  assert.equal(card.last4, '9876')
  assert.equal(card.amount, 350)
  assert.equal(card.category, 'Transport')
  assert.equal(card.balance, null)
  assert.equal(card.confidence, 'high')
  const bank = read('AED 198.57 has been debited from your account xx1234 at LULU HYPERMARKET on 25-11-2026 13:44. Avl Bal AED 3,192.24')
  assert.equal(bank.category, 'Groceries')
  assert.equal(bank.balance, 3192.24)
  assert.equal(bank.amount, 198.57)
  assert.equal(bank.confidence, 'high')
  assert.equal(read('A purchase of AED 5.00 has been made on DIB card ending 1234 on 12/12/26.').type, 'expense')
  assert.equal(read('Your card no. ending with 4321 has been used for AED 60 at XYZ on 11/12/26.').type, 'expense')
  assert.equal(read('Your card 1111 2222 3333 4444 was debited AED 30 on 12/12/26').last4, '4444')
})

test('Indian groupings, rupees, time and short dates', () => {
  const hdfc = read('Rs.1,23,456.50 debited from HDFC Bank A/C XX2345 on 24-Nov-26 via UPI to payee PIZZA HUT, Ref 1492621. Avl Bal: Rs. 1,24,512.80')
  assert.equal(hdfc.amount, 123456.50)
  assert.equal(hdfc.date, '2026-11-24')
  assert.equal(hdfc.currency, 'INR')
  assert.equal(hdfc.balance, 124512.80)
  assert.equal(hdfc.category, 'Dining')
  assert.equal(hdfc.confidence, 'high')
  const card = read('Spent \u20b9876.10 on HDFC Bank Credit Card ending 2345 at AMAZON on 19/12/26 12:43. Avl limit: INR 30,000')
  assert.equal(card.category, 'Shopping')
  assert.equal(card.currency, 'INR')
  assert.equal(card.amount, 876.1)
  assert.equal(card.confidence, 'high')
})

test('receipt totals take precedence over line items and always require review', () => {
  const receipt = read('CARREFOUR\nBiscuits AED 5.25\nSub Total AED 5.25\nVAT AED 0.26\nGrand Total AED 5.51\nCash AED 10.00\nChange AED 4.49', 'image')
  assert.equal(receipt.amount, 5.51)
  assert.equal(receipt.type, 'expense')
  assert.equal(receipt.title, 'CARREFOUR')
  assert.equal(receipt.confidence, 'review')
  assert.equal(read('Market\nTotal: 99.50', 'image').amount, 99.5)
  assert.equal(read('AED 320 spent at LULU on 12 Dec 2026', 'image').confidence, 'review')
})

test('do not count failed, pending, security or promotional messages', () => {
  for (const text of [
    'OTP 716225 to pay AED 230 on 12 Dec 2026', 'Your verification code for AED 230 is 716225',
    'AED 400 was not debited on 14 Nov 2026', 'Your card payment of INR 110 failed.',
    'Pending: USD 350 charged on 2026-12-18', 'AED 120 will be debited on 2026-12-20',
    'Payment due date 2026-12-19. Amount paid AED 300.', 'Limited time offer: AED 500 on 18-12-2026'
  ]) {
    const item = read(text)
    assert.equal(item.confidence, 'ignore', text)
    assert.equal(item.amount, null)
    assert(!JSON.stringify(item).includes('716225'))
  }
})

test('uncertain direction, currency, transfers, repayments and duplicate amounts require review', () => {
  for (const text of [
    'Paid AED 100 and USD 80 on 2026-12-14', 'Paid AED 100 on 2026-12-14; AED 100 debited',
    'If you paid AED 2,000 on 12/12/26, disregard this message.', 'Paid AED 170 to Visa card on 12/12/26',
    'Transferred AED 900 to savings on 12/12/26', 'AED 900 debited via IMPS on 12/12/26',
    'Credit card payment of INR 950 received on 2026-12-01', 'AED 950 credited to your credit card on 2026-12-01',
    'Your account was credited and debited AED 50 on 2026-12-01',
    'Cash withdrawn AED 150 on 2026-12-01', 'Paid $10 on 2026-12-01', 'Monthly statement: paid AED 250 on 2026-12-01'
  ]) assert.equal(read(text).confidence, 'review', text)
  assert.equal(read('Paid AED 25 and INR 1234 on 2026-12-01').amount, null)
})

test('malformed amounts, unrelated limits and invalid dates cannot be auto-posted', () => {
  for (const text of [
    'Paid AED 1,2,3 on 2026-12-01', 'Paid AED 10.204 on 2026-12-01',
    'Paid AED 120 000 on 12/12/26', 'Paid AED 2OO.00 at Market on 12/12/26',
    'Paid at Lulu on 2026-12-01, available balance AED 876', 'Spent AED 0.00 on 2026-12-01',
    'Debited AED 120 on 2026-02-29', 'Debited AED 120 on 2026-12-31', 'Paid USD 99.00',
    'Charged AED 100 on 2026-12-01 or 2026-12-02'
  ]) assert.equal(read(text).confidence, 'review', text)
  assert.equal(read('Paid at Lulu on 2026-12-01, available balance AED 876').amount, null)
  assert.equal(read('Debited AED 120 on 2026-02-29').date, null)
  assert.equal(read('Paid USD 99.00').date, '2026-12-20')
})

test('supports additional currency symbols, amount-first and month-first alerts', () => {
  const refund = read('\u00a350.00 refunded by restaurant on Dec 12, 2026')
  assert.equal(refund.category, 'Refund')
  assert.equal(refund.currency, 'GBP')
  assert.equal(refund.date, '2026-12-12')
  assert.equal(read('Paid 99.95 EUR at Coffee Club on 12 Dec 2026').amount, 99.95)
  assert.equal(read('Paid \u20ac29.99 at Coffee Club on 12 Dec 2026').currency, 'EUR')
  assert.equal(read('Paid 190.25 Dhs on 12 Dec 2026').currency, 'AED')
})

test('bank email footers and masked cards do not become amounts or titles', () => {
  const dib = read('Dear Customer, Your Card XXXX1234 has been used for AED 145.50 at CARREFOUR on 20-DEC-2026. Available limit is AED 1,000.00. If this transaction was not performed by you, please call us immediately.')
  assert.deepEqual(dib, {
    type: 'expense', amount: 145.5, currency: 'AED', date: '2026-12-20',
    title: 'CARREFOUR', category: 'Groceries', confidence: 'high', warnings: [], balance: null, last4: '1234'
  })
  const hdfc = read('Dear Customer, INR 1,500.00 debited from A/C **1234 on 20-12-26 to AMAZON. Avl Bal INR 10,000.55. Not you? Call our helpline. Never share your OTP with anyone.')
  assert.deepEqual(hdfc, {
    type: 'expense', amount: 1500, currency: 'INR', date: '2026-12-20',
    title: 'AMAZON', category: 'Shopping', confidence: 'high', warnings: [], balance: 10000.55, last4: '1234'
  })
  assert.equal(read('One-time-password 123456 for AED 100 spent on 20-12-26. Never share your OTP with anyone.').confidence, 'ignore')
})

test('UPI and card notifications protect payment handles and avoid categorizing transfers as spend', () => {
  const upi = read('Rs.150.00 has been debited from account **1234 to VPA sample@bank PIZZA HUT on 12-12-26. Your UPI transaction reference number is 123456789.')
  assert.equal(upi.title, 'PIZZA HUT')
  assert.equal(upi.category, 'Dining')
  assert(!JSON.stringify(upi).includes('sample'))
  const transfer = read('Sent Rs.50.00 From HDFC Bank A/C *5500 To privatehandle@upi On 19/12/26. Ref 010101.')
  assert.equal(transfer.confidence, 'review')
  assert(!JSON.stringify(transfer).includes('privatehandle'))
  assert.equal(read('INR 550 received in your A/C **5577 on 20/12/2026 via UPI from PAYEE').type, 'income')
  assert.equal(read('Purchase of AED 32.10 with your DIB debit card ending 5555 at ENOC on 18 Dec 2026').category, 'Transport')
})

test('dates, times and account suffixes adjacent to transaction amounts', () => {
  for (const text of [
    'Spent on 20/12/26 AED 88.50 at AMAZON',
    'Spent on 20-12-2026 14:22:07 AED 88.50 at AMAZON',
    'Spent AED 88.50 20-12-2026 at AMAZON',
    'Card ending 1234 AED 88.50 spent at AMAZON on 20-12-26',
    'Card ending 1234 20-12-26 spent 88.50 AED at AMAZON',
    'Card ending 1234 20-12-2026 spent 88.50 AED at AMAZON'
  ]) {
    const parsed = read(text)
    assert.equal(parsed.amount, 88.5, text)
    assert.equal(parsed.date, '2026-12-20', text)
    assert.equal(parsed.confidence, 'high', text)
    if (text.startsWith('Card')) assert.equal(parsed.last4, '1234', text)
  }
})

test('receipt discounts, tax labels and currency in parentheses', () => {
  const receipt = read('LULU HYPERMARKET\nApples 11.50\nSub Total AED 11.50\nDiscount AED 1.00\nTotal (Incl. VAT) (AED): 10.50\nCash 20.00\nChange 9.50', 'image')
  assert.equal(receipt.type, 'expense')
  assert.equal(receipt.amount, 10.50)
  assert.equal(receipt.currency, 'AED')
  assert.equal(receipt.title, 'LULU HYPERMARKET')
  assert.equal(receipt.confidence, 'review')
  assert.equal(read('Market Sub Total 34.00 GST 2.00 Grand Total (INR): 36.00', 'image').amount, 36)
})

test('do not post future or negated activity, residual balances or offers', () => {
  for (const text of [
    'AED 150 should be deducted on 18-12-2026.',
    'INR 250 has not yet been credited on 17 Dec 2026.',
    'You have never spent AED 55 on 14-12-2026.',
    'Payment of AED 140 may be received on 19 December 2026.',
    'The amount paid on 18-12-2026 will be refunded AED 35.',
    'Your account was not successfully debited AED 200 on 18-12-2026.',
    "Your card wasn't charged AED 150 on 18-12-2026.",
    'The total amount you have spent so far this month is AED 55 as on 12/12/26.',
    'Paid EUR 123.45 and AED 2 300 at LULU on 2026-12-16.',
    'Paid AED 10 or SAR 60 at LULU on 2026-12-16.',
    'Paid on 18-12-26. Available balance as of today AED 900.',
    'Payment of INR 2000 received towards your HDFC credit card on 18 December 2026.',
    'Paid AED 100 on 18 Market 2026.', 'Spent AED 100 on 0002-12-19.',
    'Paid AED 55 on 18-12-26. Your expected reward is pending.',
    'You paid INR 1000 for investment in a fixed deposit on 17 Dec 2026.'
  ]) assert.notEqual(read(text).confidence, 'high', text)
})

test('card authorization identifies the merchant and amount but never auto-posts', () => {
  const draft = read('Credit Card Transaction. Dear Customer, a Purchase transaction has been initiated on 19-DEC-2026 17:45 with the following details. From 123456XXXXXX2345 Credit Card Amount AED 65.40 To GARDEN RESTAURANT Available cash limit 2,000.00 Available credit limit 5,000.00')
  assert.equal(draft.confidence, 'review')
  assert.equal(draft.type, 'expense')
  assert.equal(draft.amount, 65.40)
  assert.equal(draft.title, 'GARDEN RESTAURANT')
  assert.equal(draft.last4, '2345')
  assert.equal(draft.category, 'Dining')
})
test('single bank credit with transaction details reads the date and masked digits', () => {
  const draft = read('Dear Customer, Rs.1000.00 has been successfully credited to your bank account ending in 1234. Transaction Details: a. Date: 19-12-26 b. Sender: SAMPLE. UPI Reference No.: 000000000001')
  assert.equal(draft.type, 'income')
  assert.equal(draft.amount, 1000)
  assert.equal(draft.currency, 'INR')
  assert.equal(draft.date, '2026-12-19')
  assert.equal(draft.last4, '1234')
})


test('abbreviated credit limits are excluded from purchase amounts, not treated as cash balances', () => {
  const message = 'Purchase of AED 42.50 with Credit Card ending 1234 at SAMPLE MARKET, DUBAI.'
  for (const label of ['Avl Cr. Limit', 'Avl Cr Limit', 'Avail. Cr. Limit', 'Available Cr. Limit', 'Cr. Limit']) {
    const parsed = read(message + ' ' + label + ' is AED 8,500.25', 'sms')
    assert.deepEqual(parsed, {
      type: 'expense', amount: 42.50, currency: 'AED', date: '2026-12-20',
      title: 'SAMPLE MARKET', category: 'Other expense', confidence: 'review',
      warnings: ['No date found. Confirm the suggested date.'], balance: null, last4: '1234'
    }, label)
  }
  const dated = read(message + ' On 19/12/2026. Avl Cr. Limit: AED 8,500.25', 'sms')
  assert.equal(dated.confidence, 'high')
  assert.equal(dated.amount, 42.50)
  assert.equal(dated.date, '2026-12-19')
  const missing = read('Purchase with Credit Card ending 1234 at SAMPLE MARKET. Avl Cr. Limit is AED 8,500.25', 'sms')
  assert.equal(missing.amount, null)
  assert.equal(missing.balance, null)
  const ambiguous = read('Paid AED 42.50 and USD 50 at SAMPLE MARKET on 19/12/2026. Avl Cr. Limit is AED 8,500.25', 'sms')
  assert.equal(ambiguous.amount, null)
  assert.equal(ambiguous.confidence, 'review')
})

test('credit card repayments identify the correct side and preserve only payer/card last4', () => {
  const bank = read('AED 500.00 debited from your account ending 1234 towards your credit card ending 9876 on 20-DEC-2026. Available balance AED 4,500.', 'sms')
  assert.equal(bank.confidence, 'review')
  assert.equal(bank.cardPaymentSide, 'bank')
  assert.equal(bank.type, 'expense')
  assert.equal(bank.amount, 500)
  assert.equal(bank.last4, '1234')
  assert.equal(bank.cardPaymentBankLast4, '1234')
  assert.equal(bank.cardPaymentCardLast4, '9876')
  assert.equal(bank.balance, 4500)
  assert.match(bank.warnings.join(' '), /bank-to-card payment/i)

  const card = read('Payment of AED 500 received towards your credit card ending 9876 on 20-DEC-2026.', 'gmail')
  assert.equal(card.cardPaymentSide, 'card')
  assert.equal(card.type, 'income')
  assert.equal(card.confidence, 'review')
  assert.equal(card.last4, '9876')
  assert.equal(card.cardPaymentCardLast4, '9876')
  assert.equal(card.cardPaymentBankLast4, undefined)
  assert.equal(card.amount, bank.amount)

  const unknown = read('Your credit card payment of AED 500 towards your credit card XXXXXX9876 was successful on 20-DEC-2026.', 'sms')
  assert.equal(unknown.cardPaymentSide, 'unknown')
  assert.equal(unknown.cardPaymentCardLast4, '9876')
  assert.equal(unknown.last4, null)
  assert.equal(unknown.confidence, 'review')
  assert.equal(read('Your credit card bill of AED 500 has been paid successfully on 20-DEC-2026.','sms').cardPaymentSide,'unknown')
  const masked = read('INR 1000 debited from a/c number 1111-2222-3333-4444 for credit card bill payment on 20-12-2026.', 'sms')
  assert.equal(masked.cardPaymentSide, 'bank')
  assert.equal(masked.last4, '4444')
  assert.doesNotMatch(JSON.stringify(masked),/1111|2222|3333/)
})

test('a card payment hint never converts purchases, merchant refunds, fees, or failed repayments', () => {
  for (const message of [
    'Purchase of AED 100 with Credit Card ending 1234 at LULU on 20/12/2026.',
    'Payment of AED 80 was made using your credit card ending 1234 on 20/12/2026.',
    'Credit card payment - AED 90 paid at supermarket on 20/12/2026.',
    'Payment of AED 100 charged to your credit card ending 1234 on 20/12/2026.',
    'AED 40 refunded to your credit card ending 1234 on 20/12/2026.',
    'Annual fee AED 200 charged to your credit card ending 1234 on 20/12/2026.',
    'Credit card payment reversal of AED 200 credited on 20/12/2026.',
    'Payment of AED 30 to your credit card ending 1234 has failed on 20/12/2026.',
    'Payment toward credit card ending 1234 will be debited on 20/12/2026.',
    'Payment of AED 65 for debit card payment received on 20/12/2026.'
  ]) assert.equal(read(message, 'sms').cardPaymentSide,undefined,message)
})
