// The browser and the Gmail worker use the same rules. Never return the source
// message, full account number, or raw text as a fallback transaction name.
const currencies = ['AED', 'INR', 'USD', 'GBP', 'EUR']
const codes = { DHS: 'AED', DH: 'AED', RS: 'INR', '\u20b9': 'INR', '\u20ac': 'EUR', '\u00a3': 'GBP', '$': 'USD', 'US$': 'USD' }
const unit = '(?:AED|INR|USD|GBP|EUR|Dhs?\\.?|Rs\\.?|US\\$|[\u20b9\u00a3\u20ac$])'
const number = '(?:\\d{1,3}(?:,\\d{3})+|\\d{1,2}(?:,\\d{2})+,\\d{3}|\\d{1,13})(?:\\.\\d{1,2})?'
const money = new RegExp('(?<![a-z0-9])(' + unit + ')\\s*[:=]?\\s*(' + number + ')(?![a-z0-9]|[.,]\\d| +\\d)|(?<![a-z0-9.,*]|\\d )(' + number + ')\\s*(' + unit + ')(?![a-z]| *\\d)', 'gi')
const unparsedMoney = new RegExp('(?<![a-z0-9])' + unit + '(?![a-z])|\\b(?:SAR|QAR|OMR|KWD|BHD|AUD|CAD|CHF|PKR|LKR|PHP|JPY|CNY|SGD)\\s*\\d', 'i')
const balancePattern = new RegExp(
  '\\b((?:(?:available|avail\\.?|avl\\.?|avbl\\.?|closing|current|remaining|new|net|updated|outstanding|statement)\\s*(?:account\\s+|a/c\\s+|credit\\s+|card\\s+)?(?:bal(?:ance)?|limit|credit|amount)|bal(?:ance)?|(?:available\\s+)?credit limit|(?:(?:available|avail\\.?|avl\\.?|avbl\\.?)\\s+)?cr\\.?\\s+limit|(?:minimum |total )?amount due))\\b\\.?\\s*(?:as of now\\s+)?(?:is\\b|of\\b)?\\s*[:=]?\\s*(' + unit + ')?\\s*(-?' + number + ')(?!\\d|[.,]\\d)(?:\\s*(' + unit + ')(?![a-z]|\\s*\\d))?', 'gi')
const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
const monthPattern = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
const datePattern = new RegExp('\\b(?:(\\d{4})[-/.](\\d\\d?)[-/.](\\d\\d?)|(\\d\\d?)[-/. ]?(' + monthPattern + ')[-/. ,]*(\\d{4}|\\d{2})|(\\d\\d?)[-/.](\\d\\d?)[-/.](\\d{4}|\\d{2})|(' + monthPattern + ') +(\\d\\d?),? +(\\d{4}))\\b', 'gi')
const iso = value => value.toISOString().slice(0, 10)

function dateFromMatch(m) {
  const month = m[5] || m[10]
  const mm = month ? months.indexOf(month.toLowerCase().slice(0, 3)) + 1 : +(m[2] || m[8])
  const dd = +(m[3] || m[4] || m[7] || m[11])
  const year = m[1] || m[6] || m[9] || m[12]
  if (year.length === 4 && +year < 1900) return null
  const date = new Date(Date.UTC(year.length === 2 ? +year + 2000 : +year, mm - 1, dd))
  if (date.getUTCDate() !== dd || date.getUTCMonth() !== mm - 1) return null
  return iso(date)
}

function currencyCode(raw) {
  const code = raw?.replace('.', '').toUpperCase()
  return codes[code] || (currencies.includes(code) ? code : null)
}

function readAmount(raw) {
  const value = Number(raw?.replace(/,/g, ''))
  return Number.isFinite(value) && Math.abs(value) < 1e13 ? value : null
}

function receiptTotal(raw) {
  // Normalize receipt labels without consuming item prices or change.
  const lines = raw
    .replace(/\bsub\s+total\b/gi, 'subtotal')
    .replace(/\(?\s*incl(?:uding)?\.?\s*(?:vat|gst|tax)\s*\)?/gi, ' ')
    .replace(/[()[\]]/g, ' ')
  for (const label of ['grand total|total paid|amount paid|net total', 'total amount|total due|amount due|total']) {
    const match = lines.match(new RegExp('\\b(?:' + label + ')\\b\\s*[:=]?\\s*(' + unit + ')?\\s*[:=]?\\s*(' + number + ')(?!\\d|[.,]\\d)[ \\t]*(' + unit + ')?', 'i'))
    if (match) return { amount: readAmount(match[2]), currency: currencyCode(match[1] || match[3]) }
  }
}

function nameFrom(text, type, receipt) {
  // Limit merchant names to short phrases. Omit account data and contact details.
  const prefixes = type === 'income' ? /(?:\bfrom\b|\bpayer\s*[:=])\s*/gi
    : /(?:\bat\b|\b(?:paid|sent|payment)\s+to\b|\b(?:merchant(?: name)?|payee|location)\s*[:=]|\bto payee\b|\btowards\b|\bto vpa [^\s@]+@[^\s]+\s+|\bvia upi to\b)\s*/gi
  const candidates = [...text.matchAll(prefixes)].map(m => text.slice(m.index + m[0].length, m.index + m[0].length + 60))
  if (type === 'expense') {
    for (const m of text.matchAll(/\bto\s+(?!vpa\b|payee\b|your\b|a\/c\b|account\b)/gi))
      candidates.push(text.slice(m.index + m[0].length, m.index + m[0].length + 60))
  }
  if (receipt) candidates.push(text.split('\n')[0])
  for (const line of candidates) {
    if (/^[^\s]+@/.test(line)) continue
    const name = line.split(/[\n|,;<>@]|\s+(?:on|at|using|for|via|from|with|by|in|ref(?:erence)?|txn|card|avl|available|bal(?:ance)?|if|to|date|time|upi|id|aed|inr|usd|eur|gbp|rs|was|has|is)\b|[.?!](?:\s|$)/i)[0].trim()
    if (/^[\p{L}][\p{L}\d .'&_-]{1,47}$/u.test(name) && !/\d{4}|x{3}|\b(?:your|our|account|card|a\/c|bank|http|www|dear|receipt|invoice|password|credited|debited|vpa|upi|payee|call|report|stop|block|helpline|contact)\b/i.test(name)) return name
  }
  return ''
}

const categories = [
  ['Groceries', /grocery|groceries|hypermarket|supermarket|carrefour|lulu|spinneys|waitrose|bigbasket|blinkit/],
  ['Dining', /restaur|cafe|coffee|burger|pizza|talabat|zomato|swiggy|deliveroo|starbucks|mcdonald|\bkfc\b/],
  ['Transport', /taxi|uber|careem|metro|(?:^|\W)(?:rta|enoc|adnoc|eppco)(?:\W|$)|fuel|petrol|salik|parking/],
  ['Shopping', /amazon|noon|flipkart|mall|store|myntra/],
  ['Bills', /electric|water bill|internet|dewa|etisalat|utility|telecom|broadband/],
  ['Housing', /\brent\b|mortgage/], ['Health', /pharmacy|clinic|hospital|medical/],
  ['Travel', /hotel|airlines|airways|airbnb|flydubai/], ['Education', /school|tuition|university|college/]
]

// A card repayment is a balance transfer, not a new purchase or income.
// Identify only settlement-specific language; an ordinary card purchase,
// merchant refund, fee or charge is not a repayment. The distinction guides
// review only: the user's confirmed bank/card accounts determine both sides.
const cardReference = '(?:credit\\s+cards?|visa\\s+card|mastercard(?:\\s+card)?|amex\\s+card|card\\s+(?:bill|payment|repayment|settlement|ending|number|no\\.?))'
const repaymentTarget = new RegExp('\\b(?:to|towards?|against|into|for)\\s+(?:[\\w&.-]+\\s+){0,5}'+cardReference+'\\b','i')
const cardBillPayment = /\b(?:credit\s+card|visa\s+card|mastercard(?:\s+card)?|amex\s+card|card)(?:\s+(?:bill|statement))?\s+(?:payment|repayment|settlement|bill settlement)\b|\b(?:payment|settlement|repayment)\s+(?:of|for)\s+(?:your\s+)?(?:credit\s+card|card\s+bill)\b/i
const settledCardBill=/\b(?:credit\s+card|card)\s+(?:bill|statement balance)\b.{0,80}\b(?:paid|settled|received|debited)\b|\b(?:paid|settled|paying)\b.{0,80}\b(?:credit\s+card|card)\s+bill\b/i
const cardRef = new RegExp('\\b'+cardReference+'\\b','i')
function referenceLast4(text,pattern) {
  const refs=[...text.matchAll(pattern)].map(m=>m[1]).filter(Boolean)
  return new Set(refs).size===1?refs[0]:null
}
const bankRefPattern=/\b(?:a\/?c|acct|account)(?:\s+number|\s+no\.?|\s+ending|\s+in|\s+with){0,3}[\d\s:x*-]{0,24}(\d{4})(?![\d*-]|\s+[\d*x])/gi
const creditCardRefPattern=/\b(?:credit\s+card|visa\s+card|mastercard(?:\s+card)?|amex\s+card)(?:\s+account|\s+number|\s+no\.?|\s+ending|\s+in|\s+with){0,4}[\d\s:x*-]{0,24}(\d{4})(?![\d*-]|\s+[\d*x])/gi
const cardRefPattern=/\bcard(?:\s+number|\s+no\.?|\s+ending|\s+in|\s+with){0,3}[\d\s:x*-]{0,24}(\d{4})(?![\d*-]|\s+[\d*x])/gi

export function cardPaymentHint(text) {
  const flat=String(text??'').slice(0,16000).replace(/\s+/g,' ')
  if(!cardRef.test(flat)&&!cardBillPayment.test(flat)&&!(/\bcard\b/i.test(flat)&&/\b(?:payment|credited)\b/i.test(flat)))return null
  if(/\b(?:refund(?:ed)?|cashback|chargeback|reversal|reversed|purchase(?:d)?|spent|merchant refund|(?:annual|late|interest|finance|processing|overlimit|over-limit|membership)\s+(?:fee|charge))\b/i.test(flat)||
    /\b(?:debit|prepaid|gift|travel|cash)\s+card\b/i.test(flat)&&!/\bcredit\s+card\b/i.test(flat))return null
  if(/\bcharged\b.{0,80}\b(?:to|on|from)\s+(?:[\w&.-]+\s+){0,5}card\b/i.test(flat)&&!/\b(?:repayment|settlement|bill payment)\b/i.test(flat))return null
  if(/\b(?:payment|paid|charged|used)\b.{0,70}\b(?:at|to)\s+[^.]+/i.test(flat)&&!repaymentTarget.test(flat)&&!/\b(?:repayment|settlement|bill payment|received|credited)\b/i.test(flat))return null
  const credit=/\b(?:received|credited|posted to|applied to)\b/i.test(flat)
  const debit=/\b(?:debited|deducted|withdrawn)\b/i.test(flat)||/\b(?:paid|payment|sent|transferred)\b.{0,80}\bfrom\s+(?:[\w&.-]+\s+){0,5}(?:a\/?c|account|acct)\b/i.test(flat)
  const settled=/\b(?:payment|paid|paying|repayment|settled|settlement|transferred|transfer|debited|deducted|credited|received)\b/i.test(flat)
  const receivedPayment=credit&&/\bpayment\b/i.test(flat)
  const creditedCard=/\bcredited\b/i.test(flat)&&repaymentTarget.test(flat)
  const genericReceipt=receivedPayment&&/\b(?:on|for|towards?|against|to|into)\s+(?:[\w&.-]+\s+){0,5}card\b/i.test(flat)
  if(!settled||!(cardBillPayment.test(flat)||settledCardBill.test(flat)||repaymentTarget.test(flat)||creditedCard||genericReceipt||receivedPayment&&cardRef.test(flat)))return null
  const side=debit===credit?'unknown':debit?'bank':'card'
  // A bank alert may mention both payer and destination with different last4.
  // Keep the two identifiers separate, never copy the wrong one to the alert
  // account and never store any part of the identifier except its last 4.
  const digits=flat.replace(datePattern,' ').replace(/\b\d{1,2}:\d\d(?::\d\d)?\b/g,' ')
  const cardLast4=referenceLast4(digits,creditCardRefPattern)||referenceLast4(digits,cardRefPattern)
  const bankContext=digits.replace(/\bcredit\s+card\s+account\b/gi,'credit card')
  const bankLast4=side==='bank'||/\bfrom\s+(?:[\w&.-]+\s+){0,5}(?:a\/?c|account|acct)\b/i.test(bankContext)?referenceLast4(bankContext,bankRefPattern):null
  return {cardPaymentSide:side,...(cardLast4?{cardPaymentCardLast4:cardLast4}:{}),...(bankLast4?{cardPaymentBankLast4:bankLast4}:{})}
}

export function parseAlert(text, { today = iso(new Date()), currency = 'AED', source = 'sms' } = {}) {
  const raw = String(text ?? '').slice(0, 16000).normalize('NFKC')
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, '').replace(/\r/g, '\n')
    .replace(/\s+/g, gap => gap.includes('\n') ? '\n' : gap.length > 1 ? '  ' : ' ').trim()
  const body = raw.replace(/\s+/g, ' ')
  const ignore = reason => ({
    type: null, amount: null, currency: null, date: null, title: '', category: '',
    confidence: 'ignore', warnings: [reason], balance: null, last4: null
  })
  if (!body) return ignore('No transaction text found.')
  const total = source === 'image' && receiptTotal(raw)
  // Some banks append this exact safety reminder to every alert. Check for
  // verification code language everywhere else, including before the reminder.
  const details = body.replace(/\b(?:never|do not) share (?:your )?otp with anyone\b[.!]?/gi, ' ')
  if (/\b(?:otp|one[- ]?time[- ]?(?:password|code|pin|passcode)|verification code|security code|passcode|authentication code|cvv|login code|access code|confirmation code|authori[sz]ation code)\b/i.test(details))
    return ignore('This looks like a security message. Use a completed transaction alert.')
  if (/\b(?:failed|failure|declined|denied|rejected|unsuccessful|cancelled|canceled|pending|on hold|scheduled|upcoming|attempted|payment reminder|payment due|due date|pre-approved|promo code|limited time offer|apply now|win up to|cashback offer|off on|spend (?:at least|more than))\b/i.test(body)
    || /\b(?:will|may|to|would|shall|could|might|should|cannot) (?:not )?be (?:debited|charged|credited|paid|refunded|deducted|withdrawn|received)\b/i.test(body)
    || /\b(?:not|never|wasn['\u2019]t|hasn['\u2019]t) (?:yet |been |successfully |actually ){0,3}(?:debited|credited|charged|processed|successful|paid|refunded|received|deducted|withdrawn|spent)\b/i.test(body)
    || (!total && /\bdiscount\b/i.test(body)))
    return ignore('No completed transaction detected.')

  const warnings = []
  const balances = []
  const entry = raw.replace(balancePattern, (_, label, prefix, digits, suffix) => {
    if (/bal/i.test(label) && !/credit|outstanding|statement|card/i.test(label))
      balances.push({ amount: readAmount(digits), currency: currencyCode(prefix || suffix) })
    return '\n'
  })
  const flat = entry.replace(/\s+/g, ' ')
  // Dates, times and masked account references can sit immediately before or
  // after an amount. They cannot be the number in a suffix-currency amount.
  const withoutDates = flat.replace(datePattern, ' ').replace(/\b\d{1,2}:\d\d(?::\d\d)?\b/g, ' ')
  const amountText = withoutDates
    .replace(/\b(?:card|ending|account|a\/?c|acct) (?:ending (?:in |with )?)?(?:number |no\.? )?[\dx*-]{4,24}\b/gi, ' ')
  const amounts = [...amountText.matchAll(money)].map(m => ({
    currency: currencyCode(m[1] || m[4]), amount: readAmount(m[2] || m[3]), unit: m[1] || m[4]
  }))
  const selected = total || (amounts.length === 1 && amounts[0])
  const amount = selected?.amount > 0 ? selected.amount : null
  const code = selected?.currency || currencyCode(currency)
  if (!amount) warnings.push(amounts.length > 1 ? 'Multiple amounts found. Choose the transaction amount.' : 'Enter the transaction amount.')
  if (!total && amount && unparsedMoney.test(amountText.replace(money, ' ')))
    warnings.push('Check for an additional amount or another currency.')
  if (!selected?.currency || selected.unit === '$') warnings.push('Check the currency.')
  if (/\b(?:balance|bal|limit|outstanding|amount due|available credit)\b/i.test(flat))
    warnings.push('Confirm the transaction amount separately from the balance or limit.')
  const balance = balances.length === 1 && (!balances[0].currency || balances[0].currency === code) ? balances[0].amount : null
  const dates = new Set([...flat.matchAll(datePattern)].map(dateFromMatch))
  const date = dates.size === 1 ? [...dates][0] : dates.size === 0 ? today : null
  if (!dates.size) warnings.push('No date found. Confirm the suggested date.')
  else if (!date || date > today) warnings.push('Check the transaction date.')
  const credit = /\b(?:credited|refunded|(?:payment|salary|credit) (?:of .{1,60} )?(?:has been )?received|received (?:a payment|AED|INR|USD|GBP|EUR|Rs|(?:in|into) (?:your )?(?:account|a\/?c)))\b/i.test(flat)
  const initiated = /\bpurchase transaction has been initiated on\b/i.test(flat)
  if (initiated) warnings.push('This purchase was initiated. Confirm it went through before saving.')
  const debit = initiated || /\b(?:debited|spent|paid|charged|withdrawn|deducted|purchased|you (?:have )?used your (?:\w+ ){0,3}card|(?:card|ending(?: with| in)?|x+|\*+) ?[\d*x -]{0,24}(?:(?:was|has been) )?used|purchase (?:of .{1,36} )?(?:(?:was|has been) )?(?:made|successful|completed)|purchase of .{1,36} (?:with|using|on) (?:your )?(?:\w+ ){0,3}card)\b/i.test(flat)
    || /\bsent .{1,32} from (?:your )?(?:hdfc (?:bank )?)?(?:a\/?c|account)\b/i.test(flat)
  const paymentHint=source==='image'?null:cardPaymentHint(flat)
  const type = paymentHint?.cardPaymentSide==='bank'?'expense':paymentHint?.cardPaymentSide==='card'?'income':
    credit !== debit ? (credit ? 'income' : 'expense') : total && !credit ? 'expense' : null
  if(paymentHint) warnings.push('Possible credit card repayment. Review as a bank-to-card payment, not income or spending.')
  if (!type) warnings.push('Choose income or expense.')
  const atm=type==='expense'&&/\b(?:withdrawn|withdrawal)\b/i.test(flat)&&/\b(?:ATM|cash)\b/i.test(flat)&&!/\b(?:fee|fees|charges?)\b/i.test(flat)
  if(atm)warnings.push('Cash withdrawal. Choose Transfer to move funds into your cash account.')
  if(type==='income'&&/\b(?:refund(?:ed)?|reversal|reversed|chargeback)\b/i.test(flat))warnings.push('Choose Refund to original purchase to reduce spending.')
  if (/\b(?:transfers?|transferred|neft|imps|rtgs|remittance|repayment|withdrawn|withdrawal|atm|loan|cash advance|reversal|reversed|cashback|card (?:bill|payment)|(?:to|towards|into) (?:\w+ ){0,4}card|payment towards|wallet top[- ]?up|fixed deposit|term deposit|mutual fund|investment|own account|self|recurring deposit|emi|sent .{1,32} from)\b/i.test(flat)
    || (credit && /\bcredit card\b/i.test(flat) && !/\brefund/i.test(flat)))
    warnings.push('Check for a transfer or repayment before counting this as income or spending.')
  if (/\b(?:summary|statement|offer|promo|eligible|reward points|year to date|month to date|monthly limit|so far|this month|total spent|total spending|last month|this year|this week|cumulative)\b/i.test(flat)
    || /\b(?:requested|authori[sz]ation|if (?:you )?(?:have )?paid|already paid|previously paid|blocked|temporarily held|disputed|disregard|foreign exchange|conversion rate|overdue|minimum payment|will be|may be|expected|possible|if (?:debited|credited)|to be paid|unpaid|not used|pre[- ]?authori[sz]ed)\b/i.test(flat)
    || flat.length > 1600 || (text?.length ?? 0) > 16000)
    warnings.push('Check that this is a single completed transaction.')
  if (source === 'image') warnings.push('Confirm the details read from the image.')
  if (source === 'gmail' && !total && !credit && !debit && !amounts.length) return ignore('No financial transaction detected.')

  let last4 = withoutDates.match(/\b(?:card|a\/?c|acct|account|ending)(?: number| no\.?| ending| in| with){0,3}[\d\s:x*-]{0,24}(\d{4})(?![\d*-]|\s+[\d*x])/i)?.[1]
    || withoutDates.match(/(?:x{2,}|\*{2,})\s*(\d{4})(?![\d*-]|\s+[\d*x])/i)?.[1] || null
  if(paymentHint) last4=paymentHint.cardPaymentSide==='bank'?paymentHint.cardPaymentBankLast4||null:
    paymentHint.cardPaymentSide==='card'?paymentHint.cardPaymentCardLast4||null:null
  const purchaseAt = initiated && body.match(/\bcard amount\s+(?:AED|INR|USD|EUR|GBP)\s*[\d.,]+\s+to\s+(.{2,48}?)\s+available (?:cash|credit) limit\b/i)
  const name = nameFrom(purchaseAt ? 'Merchant: ' + purchaseAt[1] : entry, type, total)
  let category = 'Other expense'
  if (type === 'income') category = /\bsalary|payroll\b/i.test(flat) ? 'Salary' : /\brefund/i.test(flat) ? 'Refund'
    : /\binterest\b/i.test(flat) ? 'Interest' : /\bbusiness\b/i.test(flat) ? 'Business' : 'Other income'
  else if (type === 'expense') category = categories.find(([, regex]) => regex.test((name || flat).toLowerCase()))?.[0] || category
  const title = paymentHint?'Credit card payment':category === 'Salary' ? 'Salary' : name || (type ? category : 'Transaction')
  const reference=flat.match(/\b(?:transaction id|txn id|utr|ref(?:erence)?(?: no\.?)?)\s*[:#-]?\s*([A-Z0-9_-]{5,40})\b/i)?.[1]
  return { ...(atm?{atm:true}:{}), ...(reference&&/\d/.test(reference)?{reference}:{}), type, amount, currency: code, date, title, category, confidence: warnings.length ? 'review' : 'high', warnings, balance, last4, ...(paymentHint||{}) }
}

// Read only labelled card statement fields. No raw email text or attachments
// enter the ledger. A statement is always reviewed, never posted as spending.
export function parseCardStatement(text,today){
  const raw=String(text||'').slice(0,16000).replace(/\s+/g,' ')
  if(!/\bcredit\s+card\b/i.test(raw)||!/\b(?:statement|bill)\b/i.test(raw)||
      /\b(?:otp|one[- ]time|passcode|verification code|security code|cvv|declined|rejected|failed)\b/i.test(raw))return null
  function readDate(label){
    const m=raw.match(label)
    const part=m&&raw.slice(m.index+m[0].length).trimStart().slice(0,28)
    const hit=part&&new RegExp(datePattern.source,'i').exec(part)
    return hit?.index===0?dateFromMatch(hit):null
  }
  const date=readDate(/\b(?:statement (?:issue )?date|billing date|bill date|statement dated|statement generated on)\b[\s:=-]*/i)
  const due=readDate(/\b(?:(?:payment )?due date|payment due on|pay by|due on)\b[\s:=-]*/i)
  const billed=raw.match(new RegExp('\\b(?:total (?:amount )?(?:due|payable)|statement (?:balance|amount)|total payment due|total outstanding)\\b\\s*(?:is\\s*)?[:=]?\\s*('+unit+')\\s*('+number+')(?![.,]\\d|\\d)','i'))
  const min=raw.match(new RegExp('\\bminimum (?:amount |payment )?due\\b\\s*(?:is\\s*)?[:=]?\\s*('+unit+')\\s*('+number+')(?![.,]\\d|\\d)','i'))
  const amount=billed&&readAmount(billed[2]),currency=billed&&currencyCode(billed[1])
  if(!date||date>today||!due||due<date||!currency||amount==null)return null
  const minimum=min&&currencyCode(min[1])===currency?readAmount(min[2]):null
  const last4=referenceLast4(raw,creditCardRefPattern)||referenceLast4(raw,cardRefPattern)
  return {title:'Credit card statement',cardBill:true,confidence:'review',date,due,amount,currency,last4,
    minimum:minimum<=amount?minimum:null,warnings:['Verify the statement amount and due date against your bank.']}
}
