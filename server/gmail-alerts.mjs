import {suggestCategory} from '../web/operations.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { parseHTML } from 'linkedom'
import { parseAlert, parseCardStatement, cardPaymentHint } from '../web/parse.mjs'
import { defaultMethodId, warningsFor, sipHint, sipChoices } from '../web/ledger.mjs'

// Strict address syntax also prevents additional search expressions in the query.
export function selectedSenders(values) {
  if (!Array.isArray(values) || !values.length || values.length > 10) return null
  const senders = values.map(s => typeof s === 'string' ? s.trim().toLowerCase() : '')
  if (!senders.every(s => s.length <= 254 && /^[a-z0-9][a-z0-9._%+-]{0,63}@(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$/.test(s))) return null
  return [...new Set(senders)]
}

// Gmail search may return aliases and substring matches. Verify the actual From,
// then require both Gmail's DMARC pass and a matching DKIM signature.
function verified(headers, senders) {
  const from = headers.filter(h => h.name.toLowerCase() === 'from')
  if (from.length !== 1) return false
  const value = from[0].value.trim().toLowerCase()
  const sender = value.match(/^[^<>@]*<([^<>]+)>$/)?.[1] || value
  if (!senders.includes(sender)) return false
  const result = headers.find(h => h.name.toLowerCase() === 'authentication-results')?.value.toLowerCase() || ''
  if (!/^\s*mx\.google\.com\s*;/.test(result)) return false
  const sections = result.split(';').slice(1)
  const domain = sender.split('@')[1]
  return sections.some(s => /^\s*dmarc=pass\b/.test(s) && s.match(/\bheader\.from=(\S+)/)?.[1] === domain)
    && sections.some(s => /^\s*dkim=pass\b/.test(s) &&
      (s.match(/\bheader\.d=(\S+)/)?.[1] || s.match(/\bheader\.i=[^\s@]*@(\S+)/)?.[1]) === domain)
}

function content(part, mime) {
  if (part.filename || part.body?.attachmentId || part.headers?.some(h =>
    /^content-disposition$/i.test(h.name) && /^\s*attachment\b/i.test(h.value))) return ''
  if (part.mimeType === mime && part.body?.data) {
    if (part.body.data.length > 700000) return ''
    return Buffer.from(part.body.data, 'base64url').toString('utf8')
  }
  return (part.parts || []).map(p => content(p, mime)).filter(Boolean).join('\n')
}

function messageText(payload) {
  const plain = content(payload, 'text/plain').trim()
  if (plain) return plain
  const html = content(payload, 'text/html')
  if (!html || html.length > 500000) return ''
  const { document } = parseHTML(html)
  for (const node of document.querySelectorAll('script,style,head,template,noscript')) node.remove()
  for (const node of document.querySelectorAll('td,th,tr,p,div,br')) node.append(' ')
  return document.documentElement?.textContent || ''
}

export const messageKey = (mailbox, id) =>
  createHash('sha256').update(mailbox.toLowerCase() + '\0' + id).digest('base64url')

const dateInDubai = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' })

// Mutate the private working copy only. The server saves processed keys, reviews
// and transactions together using a single revision-checked commit.
export function ingest(data, connection, mail) {
  const key = messageKey(connection.email, mail.id)
  if (data.processed.includes(key)) return 'skipped'
  data.processed.push(key)
  const timestamp = Number(mail.internalDate)
  if (!Number.isFinite(timestamp) || timestamp < Date.parse(connection.scan_from)
      || !mail.payload || !verified(mail.payload.headers || [], connection.senders)) return 'skipped'
  const text = messageText(mail.payload)
  if (!text.trim()) return 'skipped'
  const today = dateInDubai.format(new Date(timestamp))
  const subject = mail.payload.headers.find(h => h.name.toLowerCase() === 'subject')?.value
  const bill=parseCardStatement((subject||'')+' '+text,today)
  if(bill){
    const matches=data.assets.filter(a=>a.kind==='Credit card'&&a.currency===bill.currency&&bill.last4&&a.last4===bill.last4)
    const assetId=matches.length===1?matches[0].id:null
    if(assetId&&[...(matches[0].statements||[]),matches[0].statement,...data.reviews.filter(t=>t.cardBill&&t.assetId===assetId)]
        .some(t=>t?.date===bill.date&&t.amount===bill.amount&&t.due===bill.due&&t.minimum===bill.minimum))return 'skipped'
    data.reviews.unshift({...bill,id:randomUUID(),source:'gmail',assetId})
    return 'review'
  }
  // OTPs and unsuccessful purchases may only be marked in the subject. Do not
  // count repeated amounts there when extracting a completed purchase.
  if (subject && parseAlert(subject + '\n' + text, { source: 'gmail', today }).confidence === 'ignore')
    return 'skipped'
  const alert = parseAlert(text, { source: 'gmail', today })
  if (alert.confidence === 'ignore') return 'skipped'
  // Some banks describe the repayment only in the subject. Detect its purpose
  // using both subject and body, but extract the amount/date from the body
  // only so repeated subject values cannot create another transaction.
  const paymentHint = subject ? cardPaymentHint(subject + '\n' + text) : null
  if(paymentHint&&!alert.cardPaymentSide){
    Object.assign(alert,paymentHint,{title:'Credit card payment',confidence:'review'})
    alert.type=paymentHint.cardPaymentSide==='bank'?'expense':paymentHint.cardPaymentSide==='card'?'income':alert.type
    alert.last4=paymentHint.cardPaymentSide==='bank'?paymentHint.cardPaymentBankLast4||null:
      paymentHint.cardPaymentSide==='card'?paymentHint.cardPaymentCardLast4||null:null
    alert.warnings.push('Possible credit card repayment. Review as a bank-to-card payment, not income or spending.')
  }
  const suggestion=suggestCategory(data,alert)
  if(suggestion&&alert.category!=='Refund')alert.category=suggestion
  const { warnings, last4, currency, type, amount, title, category, date, balance, cardPaymentSide } = alert
  if (/\b(?:summary|statement|prior payment|reversal|reversed|promotional|reminder|credit card bill|offer|invoice|refund|chargeback|requested|dispute|disputed)\b/i.test(subject || ''))
    warnings.push('Check the alert before recording this transaction.')
  const eligibleSide = a => !cardPaymentSide || cardPaymentSide==='bank'&&a.kind==='Bank'||cardPaymentSide==='card'&&a.kind==='Credit card'
  const matches = last4 ? data.assets.filter(a => eligibleSide(a)&&['Bank', 'Credit card'].includes(a.kind)
    && (a.last4 === last4 || (a.kind === 'Bank' && a.debitLast4 === last4)) && a.currency === currency) : []
  const account = matches.length === 1 && !matches[0].inactive ? matches[0] : null
  const assetId = account?.id ?? null
  if(!matches.length)warnings.push('Account not identified. Confirm the account before saving.')
  if(category==='Refund'||/\b(?:refund(?:ed)?|reversal|reversed|chargeback)\b/i.test(text))warnings.push('Check the original purchase before posting a refund.')
  if (matches.length > 1) warnings.push('Multiple accounts match this alert. Choose the correct account.')
  if (matches.length === 1 && !account) warnings.push('This account is inactive. Choose an active account.')
  if (last4 && !assetId && data.assets.some(a => (a.last4 === last4 || (a.kind === 'Bank' && a.debitLast4 === last4)) && a.currency !== currency))
    warnings.push('Check the account currency.')
  if (date && Date.parse(today) - Date.parse(date) > 7 * 86400000)
    warnings.push('The transaction date is over a week before the alert.')
  const item = { id: randomUUID(), source: 'gmail', assetId, ...(alert.reference?{reference:alert.reference}:{}) }
  if ((type||cardPaymentSide) && amount > 0 && date) {
    warnings.push(...warningsFor(data, { ...alert, ...item }, balance))
    if (data.reviews.some(t => t.type === type && t.amount === amount && t.date === date && t.currency === currency))
      warnings.push('A similar alert is waiting for review. Check for a duplicate.')
  }
  if(!cardPaymentSide&&(sipHint({...alert,description:subject+' '+text})||sipChoices(data,alert).length)){
    alert.sipCandidate=true
    warnings.push('Possible SIP debit. Match the investment before saving.')
  }
  if (connection.auto && !cardPaymentSide && alert.confidence === 'high' && !warnings.length && type && amount > 0 && date) {
    const methodId = defaultMethodId(data, account)
    data.transactions.unshift({ ...item, type, title, category, amount, date, currency, ...(methodId ? {methodId} : {}) })
    return 'posted'
  }
  data.reviews.unshift({ ...alert, ...item, confidence: 'review' })
  return 'review'
}
