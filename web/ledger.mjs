import {importTrades,tradeMatches,reverseCombined} from './trades.mjs'
import {routine,auditChange,billFor} from './operations.mjs'
import {refundChange,transferChange,reusePayment,linkedMoneyMatches} from './movements.mjs'
import {profileType,positionFields,stockTrade,corporateAction,tradeState,reverseTrade} from './positions.mjs'
// Domain rules shared by the browser and the server. All numeric values crossing
// the API are in major units. Only integer cents participate in arithmetic.
export const currencies = Object.freeze(['AED', 'INR', 'USD', 'EUR', 'GBP'])
export const kinds = Object.freeze(['Bank', 'Cash', 'Credit card', 'Loan', 'Stocks', 'Fund', 'Deposit', 'Property', 'Gold', 'Insurance', 'Car', 'Gratuity', 'Receivable', 'Other'])
const accounts = ['Bank', 'Cash', 'Credit card']
const liabilities = ['Credit card', 'Loan']

export function emptyState() {
  return { assets: [], transactions: [], reviews: [], processed: [] }
}

function check(valid, message) {
  if (!valid) throw Object.assign(new Error(message), { status: 400 })
}

function fields(obj, keys) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj)
    && [Object.prototype, null].includes(Object.getPrototypeOf(obj))
    && Object.keys(obj).every(key => keys.includes(key)), 'Unexpected fields in this update.')
}

function uuid(value) {
  check(typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value), 'Invalid record ID.')
  return value.toLowerCase()
}

function label(value, type, max = 120) {
  check(typeof value === 'string' && value.trim() && value.trim().length <= max
    && !/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value),
  'Enter a valid ' + type + ' of up to ' + max + ' characters.')
  return value.trim()
}

function currency(value) {
  check(currencies.includes(value), 'Select a supported currency.')
  return value
}

function validDate(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function cents(value) {
  check(Number.isFinite(value) && Math.abs(value) < 1e13 && Math.round(value * 100) / 100 === value,
    'Enter a valid amount below 10 trillion with no more than two decimal places.')
  return Math.round(value * 100)
}

function add(a, b) {
  const sum = a + b
  check(Number.isSafeInteger(sum) && Math.round((sum / 100) * 100) === sum,
    'This total is too large to represent accurately.')
  return sum
}

const delta = tx => ['income','borrow','collect','transferIn','redemption','refund'].includes(tx.type) ? cents(tx.amount) : -cents(tx.amount)
const opening = asset => liabilities.includes(asset.kind) ? -cents(asset.value) : cents(asset.value)

function accountCents(data, asset, replacement = null, asOf = dubaiToday()) {
  let value = opening(asset)
  if (!accounts.includes(asset.kind)) return value
  for (const tx of data.transactions) {
    if (tx.assetId !== asset.id || tx.currency !== asset.currency || (!replacement && tx.date>asOf)) continue
    // Compare an alert to the balance on that day. Editing replaces the old
    // entry, even when it moves to a different date or account.
    if (replacement && (tx.id === replacement.id || tx.date > replacement.date)) continue
    value = add(value, delta(tx))
  }
  return replacement ? add(value, delta(replacement)) : value
}

// Debt is displayed as a positive amount owed. A card purchase increases debt.
export function balance(data, asset, asOf=dubaiToday()) {
  const value = accountCents(data, asset,null,asOf)
  return (liabilities.includes(asset.kind) ? -value : value) / 100 || 0
}

// Principal movements keep their own reporting types; only interest is income or expense.
export function cashFlowType(tx) {
  // Writing off a receivable has no current cash movement.
  if(tx.type==='expense'&&tx.agreementId&&!tx.assetId&&tx.category==='Bad debt')return 'writeOff'
  return tx.type==='refund'?'expense':tx.type
}

export function totals(data, code, month) {
  currency(code)
  check(typeof month === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(month), 'Select a valid month.')
  const positions = new Map(), today = dubaiToday()
  let assets = 0, debt = 0
  const flow = { income: 0, expense: 0, lend: 0, collect: 0, borrow: 0, repay: 0 }
  for (const asset of data.assets) {
    if (asset.currency === code) positions.set(asset.id, { value: opening(asset), linked: accounts.includes(asset.kind) })
  }
  for (const tx of data.transactions) {
    if (tx.currency !== code || tx.date > today) continue
    const position = positions.get(tx.assetId)
    if (position?.linked) position.value = add(position.value, delta(tx))
    if (tx.date.slice(0, 7) !== month) continue
    const type = cashFlowType(tx)
    if (Object.hasOwn(flow, type)) flow[type] = add(flow[type], cents(tx.type==='refund'?-tx.amount:tx.amount))
  }
  // An overdrawn bank account is debt. A card credit is an asset.
  for (const { value } of positions.values()) {
    if (value < 0) debt = add(debt, -value)
    else assets = add(assets, value)
  }
  return { assets: assets / 100, liabilities: debt / 100, net: add(assets, -debt) / 100,
    ...Object.fromEntries(Object.entries(flow).map(([type, amount]) => [type, amount / 100])) }
}

// Remaining reconciles to the rounded figures shown in the selected currency.
// Investments, transfers, non-cash write-offs and opening balances remain separate.
export function remaining(t) {
  const minor = k => Math.round((t[k] ?? 0) * 100)
  return (minor('income') - minor('expense') - minor('lend') + minor('collect') + minor('borrow') - minor('repay')) / 100
}

export function matchAsset(data, alert) {
  if (typeof alert?.last4 !== 'string' || !/^\d{4}$/.test(alert.last4)) return null
  const matches = data.assets.filter(asset => !asset.inactive && ['Bank', 'Credit card'].includes(asset.kind)
    && asset.currency === alert.currency && (asset.last4 === alert.last4 || (asset.kind === 'Bank' && asset.debitLast4 === alert.last4)))
  return matches.length === 1 ? matches[0] : null
}

// Store method IDs, not display names. Renaming a method must not break its default.
export function defaultMethodId(data, account) {
  if (!account || account.inactive || !accounts.includes(account.kind)) return ''
  const methods = catalog(data, 'methods')
  const active = id => id && methods.some(m => m.id === id && !m.inactive)
  const configured = account.info?.defaultMethodId
  if (active(configured)) return configured
  const inferred = account.kind === 'Bank' ? (account.debitLast4 ? 'Debit card' : '') : account.kind
  return active(inferred) ? inferred : ''
}

export function warningsFor(data, item, reportedBalance = null) {
  const warnings = []
  if (data.transactions.some(t => t.id !== item.id && (!t.assetId||!item.assetId||item.assetId===t.assetId) && (t.date === item.date || item.reference&&t.reference===item.reference || item.source==='gmail'&&t.source!=='gmail'&&item.assetId&&item.assetId===t.assetId&&Math.abs(Date.parse(t.date)-Date.parse(item.date))<=3*86400000&&item.title?.trim().toLowerCase()===t.title?.trim().toLowerCase()) && (t.type===item.type||t.type==='investment'&&item.type==='expense'||t.type==='redemption'&&item.type==='income')
    && t.currency === item.currency && t.amount === item.amount)) {
    warnings.push('A similar transaction already exists. Check for a duplicate before saving.')
  }
  if(tradeMatches(data,item).length)warnings.push('This may be a share settlement already recorded. Match the alert or cancel if it is the same bank movement.')
  if (emiDuplicateMatches(data,item).length) {
    warnings.push('This may duplicate an already recorded EMI payment. Reuse or dismiss it unless this is a separate debit.')
  }
  if (cardPaymentDuplicateMatches(data,item).length) {
    warnings.push('This may duplicate an already recorded credit card payment. Reconcile it with the payment or confirm that it is a separate transaction.')
  }
  if(linkedMoneyMatches(data,item).some(t=>!t.transferId||!cardPaymentDuplicateMatches(data,item).length))warnings.push('This may match a transfer, refund or loan entry. Check the linked transaction before posting again.')
  if (reportedBalance != null) {
    const reported = cents(reportedBalance)
    const bank = data.assets.find(a => a.kind === 'Bank' && a.id === item.assetId && a.currency === item.currency)
    if (bank) {
      const expected = accountCents(data, bank, item)
      if (reported !== expected) {
        const money = value => item.currency + ' ' + (value / 100).toFixed(2)
        warnings.push('The reported balance of ' + money(reported) + ' differs from the expected ' + money(expected)
          + ' by ' + money(Math.abs(add(reported, -expected))) + '. Check for missing entries. Saving will only record this transaction.')
      }
    }
  }
  return warnings
}

// Monthly dates retain the original day even when a short month is clamped.
export function monthlyDate(date,day,offset=1){
  const [y,m]=date.split('-').map(Number)
  const month=m-1+offset
  return new Date(Date.UTC(y,month,Math.min(day,new Date(Date.UTC(y,month+1,0)).getUTCDate()))).toISOString().slice(0,10)
}
const dubaiToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date())
export const isSip=a=>a.kind==='Fund'&&(a.fundType==='sip'||a.sips?.length>0)
export function sipDue(plan,date=dubaiToday()){
  return plan.status==='Active'&&validDate(plan.due)&&plan.due<=date&&(!plan.end||plan.due<=plan.end)
}
export function sipNeedsSetup(plan,date=dubaiToday()){
  return plan.status==='Active'&&!Object.hasOwn(plan,'due')&&(!plan.end||date<=plan.end)
}
function sipSettings(input,prior,data,code){
  fields(input,['amount','due','end','account','status'])
  const end=input.end===undefined?prior?.end:input.end
  const account=input.account===undefined?prior?.account:input.account
  const status=input.status??prior?.status??'Active'
  check(['Active','Paused','Cancelled'].includes(status),'Select a SIP status.')
  check(!end||validDate(end),'Check the SIP end date.')
  check(!account||data.assets.some(a=>a.id===account&&['Bank','Cash'].includes(a.kind)&&!a.inactive&&a.currency===code),'Choose an active paying account in the fund currency.')
  check(cents(input.amount)>0,'Enter a SIP instalment amount greater than zero.')
  check(validDate(input.due),'Enter a valid next SIP instalment date.')
  check(!prior?.start||input.due>=prior.start,'Choose a date on or after the SIP start date.')
  check(!end||input.due<=end,'The next instalment must be on or before the SIP end date.')
  check(!(prior?.history||[]).some(h=>h.due>=input.due),'Choose a date after the last confirmed SIP instalment.')
  const originalDay=prior?.day||Number(prior?.start?.slice(-2))
  const day=originalDay&&monthlyDate(input.due,originalDay,0)===input.due?originalDay:Number(input.due.slice(-2))
  const result={...(prior||{start:input.due,history:[]}),status,amount:input.amount,due:input.due,day}
  if(end)result.end=end
  else delete result.end
  if(account)result.account=account
  else delete result.account
  if(status==='Cancelled')result.ceased=dubaiToday()
  else delete result.ceased
  return result
}
// Custom types use the ordinary positive-value asset rules. Only their stable
// IDs are attached to assets, so changing a name never rewrites the holdings.
const categoryKey = s => s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()
const reserved = new Set([...kinds,'Bank accounts','Deposits','Properties','Loans','Credit cards','Cars',
  'Other assets','SIP','SIP Fund','SIP Funds','Lump Sum Fund','Lump Sum Funds','Mutual funds','Shares'].map(categoryKey))
function saveCategory(data, item) {
  fields(item, ['id','name','includeInInvesting'])
  const id = uuid(item.id), name = label(item.name,'category name',48).replace(/\s+/g,' ')
  const categories = data.assetCategories ?? [], key = categoryKey(name)
  check(!reserved.has(key) && !categories.some(c=>c.id!==id && categoryKey(c.name)===key),
    'That category already exists. Choose a different name.')
  const includeInInvesting = item.includeInInvesting === undefined
    ? categories.find(c=>c.id===id)?.includeInInvesting ?? false : item.includeInInvesting
  check(typeof includeInInvesting === 'boolean','Choose whether to include this category in Investing.')
  return {...data, assetCategories:upsert(categories,{...categories.find(c=>c.id===id),id,name,includeInInvesting})}
}

// Deposits are the built-in type plus custom categories named as one, such as
// "Fixed deposit" or "NRE FD". Older records may lack either detail.
export const isDeposit = (data, a) => a?.kind === 'Deposit' || (a?.kind === 'Other' && !!a.categoryId
  && /\b(?:deposits?|fds?)\b/i.test(data.assetCategories?.find(c=>c.id===a.categoryId)?.name ?? ''))
function depositFields(data, input, old, kind, categoryId) {
  const given = key => input[key] === undefined ? old?.[key] : input[key]
  const depositDate = given('depositDate'), interestRate = given('interestRate')
  if (!isDeposit(data, {kind, categoryId})) {
    check(input.depositDate === undefined && input.interestRate === undefined,
      'Deposit date and interest rate apply only to deposits.')
    // Renaming a category must not erase details already saved under it.
    if (old?.kind !== kind || (old.categoryId ?? null) !== (categoryId ?? null)) return {}
    return { ...(depositDate !== undefined ? {depositDate} : {}), ...(interestRate !== undefined ? {interestRate} : {}) }
  }
  check(validDate(depositDate) && depositDate >= '1900-01-01', 'Enter a valid deposit date.')
  check(depositDate <= dubaiToday(), 'The deposit date cannot be in the future.')
  check(Number.isFinite(interestRate) && interestRate >= 0 && interestRate <= 100
    && Math.round(interestRate * 1e4) / 1e4 === interestRate,
  'Enter an annual interest rate from 0 to 100 with up to four decimal places.')
  return {depositDate, interestRate}
}

// Built-in choices by transaction type. The last entry is the default.
export const transactionGroups = Object.freeze({
  income: Object.freeze(['Salary','Interest','Business','Dividend','Refund','Rental income','Other income']),
  expense: Object.freeze(['Groceries','Dining','Transport','Bills','Housing','Shopping','Health','Travel','Education','Insurance','Other expense'])
})
export const categoriesFor = (data,type) => {
  const list=catalog(data,type)
  return list.filter(c=>!c.inactive&&!list.some(p=>p.id===c.parent&&p.inactive)).map(c=>c.name)
}
export const findCategory = (data, type, name) => categoriesFor(data,type).find(c=>categoryKey(c)===categoryKey(name))
function saveTransactionCategory(data, item) {
  fields(item, ['id','name','type'])
  const id = uuid(item.id), categories = data.transactionCategories ?? []
  check(['income','expense'].includes(item.type), 'Choose income or expense before adding a category.')
  check(typeof item.name === 'string' && item.name.trim(), 'Enter a category name.')
  const name = label(item.name,'category name',48).replace(/\s+/g,' ')
  const existing = catalog(data,item.type).find(c=>categoryKey(c.name)===categoryKey(name))?.name
  check(!existing, '"' + existing + '" already exists. Choose it from the list or enter a different name.')
  check(!categories.some(c=>c.id===id), 'This category was already saved.')
  return {...data, transactionCategories:[...categories,{id,name,type:item.type}]}
}

// An EMI balance can represent the unpaid contracted repayments (including
// profit), or a reducing principal balance. Old schedules only get an
// automatic estimate when the outstanding agrees with the repayment total
// within per-instalment rounding; other balances require a statement.
export function emiBalanceMode(loan) {
  const plan=loan?.emi
  if(!plan)return 'manual'
  if(['scheduled','principal','manual'].includes(plan.balanceMode))return plan.balanceMode
  const amount=Math.round(plan.amount*100),balance=Math.round(loan.value*100)
  if(Number.isSafeInteger(amount)&&amount>0&&Number.isSafeInteger(balance)&&balance>0&&
      Number.isInteger(plan.left)&&plan.left>0&&Number.isSafeInteger(amount*plan.left)&&
      Math.abs(balance-amount*plan.left)<=plan.left)return 'scheduled'
  return 'manual'
}

function emiInterestCents(loan){
  if(loan?.emi?.interestDue!=null)return cents(loan.emi.interestDue)
  const rate=loan?.emi?.interestRate
  if(!Number.isFinite(rate)||rate<0||rate>100)return null
  return Math.round(Math.round(loan.value*100)*rate/1200)
}

// null means the estimate cannot be made safely; require a statement balance.
// Estimated interest is one month of reducing-balance interest/profit, not a
// flat-rate profit calculation or a bank statement reconciliation.
export function emiOutstanding(loan,paid,purpose='regular'){
  if(purpose==='settlement')return 0
  if(purpose==='extra')return emiBalanceMode(loan)==='principal'&&Number.isFinite(paid)&&paid>0?
    Math.max(0,Math.round(loan.value*100)-Math.round(paid*100))/100:null
  const mode=emiBalanceMode(loan)
  if(mode==='manual'||!Number.isFinite(paid)||paid<=0||Math.round(paid*100)/100!==paid||
      !Number.isFinite(loan?.value)||loan.value<=0||Math.round(loan.value*100)/100!==loan.value)return null
  const interest=mode==='principal'?emiInterestCents(loan):0
  if(interest===null)return null
  const reduction=Math.round(paid*100)-interest
  const before=Math.round(loan.value*100)
  if(!Number.isSafeInteger(reduction)||!Number.isSafeInteger(before)||reduction<=0)return null
  return Math.max(0,before-reduction)/100
}

function emiSettings(data, input, prior, kind, code, value){
  fields(input,['amount','due','left','day','account','balanceMode','interestRate'])
  check(kind==='Loan','EMI settings are available for loans only.')
  check(cents(input.amount)>0,'Enter an EMI amount greater than zero.')
  const closed=value===0
  check(Number.isInteger(input.left)&&input.left>=(closed?0:1)&&input.left<=(closed?0:1200),
    closed?'A fully repaid loan must have zero remaining instalments.':'Enter 1 to 1200 remaining instalments.')
  check(closed?input.due===null:validDate(input.due),'Select a valid next EMI date.')
  check(!prior?.partDue||!closed&&input.due===prior.due&&input.amount===prior.amount,'Finish or reverse the partial payment before changing this instalment.')
  check(closed||!(prior?.history||[]).some(h=>!['partial','extra'].includes(h.purpose)&&h.due>=input.due),'Choose a date after the last confirmed EMI instalment.')
  const originalDay=prior?.day
  const day=input.day??(closed?originalDay??1:originalDay&&monthlyDate(input.due,originalDay,0)===input.due?originalDay:Number(input.due.slice(-2)))
  check(Number.isInteger(day)&&day>=1&&day<=31&&(closed||monthlyDate(input.due,day,0)===input.due),'The due date must match the monthly instalment day.')
  const account=input.account===undefined?prior?.account:input.account
  if(account){
    const accountId=uuid(account)
    check(data.assets.some(a=>a.id===accountId&&['Bank','Cash'].includes(a.kind)&&a.currency===code&&!a.inactive),
      'Select an active bank or cash account in the loan currency.')
  }else check(account==null||account==='','Select a valid paying account.')
  const balanceMode=input.balanceMode===undefined?
    emiBalanceMode({value,emi:{amount:input.amount,left:input.left,balanceMode:prior?.balanceMode}}):input.balanceMode
  check(['scheduled','principal','manual'].includes(balanceMode),'Choose a valid loan balance method.')
  const interestRate=input.interestRate===undefined?prior?.interestRate:input.interestRate
  if(balanceMode==='principal')check(Number.isFinite(interestRate)&&interestRate>=0&&interestRate<=100&&
    Math.round(interestRate*10000)/10000===interestRate,'Enter a valid annual reducing-balance interest/profit rate (0–100%).')
  const {account:oldAccount,balanceMode:oldMode,interestRate:oldRate,...existing}=prior||{}
  return {...existing,amount:input.amount,due:input.due,left:input.left,day,balanceMode,
    ...(account?{account:account.toLowerCase()}:{}),...(balanceMode==='principal'?{interestRate}:{})}
}

function assetRecord(data, input, details=false) {
  fields(input, ['id', 'name', 'kind', 'currency', 'value', 'last4', 'debitLast4','remarks','fundType','sipPlan','navHolding','categoryId','depositDate','interestRate','emi','position'])
  const id = uuid(input.id), code = currency(input.currency), kind = input.kind
  check(kinds.includes(kind), 'Select an asset type.')
  check(cents(input.value) >= 0 || (accounts.includes(kind) && data.assets.some(a=>a.id===id && a.value===input.value)), 'Enter a nonnegative value. Enter debts as positive amounts owed.')
  const last4 = input.last4 ?? ''
  check(typeof last4 === 'string' && /^(?:\d{4})?$/.test(last4), 'Enter the last four digits or leave them blank.')
  const old = data.assets.find(a => a.id === id)
  check(!old?.agreement,'Use Lending & Borrowing for this record.')
  const categoryId = input.categoryId === undefined && kind === 'Other' ? old?.categoryId : input.categoryId
  if (categoryId != null) {
    check(kind==='Other' && uuid(categoryId)===categoryId && data.assetCategories?.some(c=>c.id===categoryId),
      'Select a valid custom asset category.')
  }
  const deposit = depositFields(data, input, old, kind, categoryId)
  const debitLast4 = kind === 'Bank' ? input.debitLast4 ?? old?.debitLast4 ?? '' : ''
  check(typeof debitLast4 === 'string' && /^(?:\d{4})?$/.test(debitLast4), 'Enter the last four debit card digits or leave them blank.')
  if (old && (old.kind !== kind || old.currency !== code)) {
    check(!data.transactions.some(t => t.assetId === id || t.holdingId === id) && !data.reviews.some(t => t.assetId === id),
      'Unlink transactions and review pending alerts before changing this account type or currency.')
  }
  if(old?.statement)check(kind===old.kind&&code===old.currency,'Clear the card statement before changing its currency or type.')
  if(old?.emi)check(kind===old.kind&&code===old.currency,'Keep the scheduled loan type and currency.')
  const emi=input.emi===undefined?old?.emi:emiSettings(data,input.emi,old?.emi,kind,code,input.value)
  if(old?.sips)check(kind===old.kind&&code===old.currency,'Keep the scheduled fund type and currency.')
  let fundType=kind==='Fund'?old?.fundType:undefined,sips=old?.sips
  if(input.fundType!==undefined){
    check(kind==='Fund'&&['sip','lumpSum'].includes(input.fundType),'Choose SIP or Lump sum for the mutual fund.')
    check(!sips?.length||input.fundType==='sip','Keep the existing SIP plans. Manage each plan separately.')
    fundType=input.fundType
  }
  if(input.sipPlan!==undefined){
    check(kind==='Fund'&&fundType==='sip'&&!sips?.length,'Set up or edit the existing SIP separately.')
    sips=[sipSettings(input.sipPlan,null,data,code)]
  }
  if(!old&&kind==='Fund')check(fundType,'Choose SIP or Lump sum for the mutual fund.')
  if(fundType==='sip')check(sips?.length>0,'Enter the SIP instalment amount and next instalment date.')
  let navHolding=old?.navHolding
  if(input.navHolding!==undefined){
    fields(input.navHolding,['schemeCode','units'])
    check(kind==='Fund'&&code==='INR'&&(fundType||sips?.length),'NAV tracking is available for INR SIP and lump-sum funds.')
    const {schemeCode,units}=input.navHolding
    check(typeof schemeCode==='string'&&/^\d{5,8}$/.test(schemeCode),'Enter a valid AMFI scheme code.')
    check(Number.isFinite(units)&&units>=0&&units<1e9&&Math.round(units*1e6)/1e6===units,'Enter units with up to six decimal places.')
    navHolding={...(old?.navHolding?.schemeCode===schemeCode?old.navHolding:{}),schemeCode,units}
  }
  if(navHolding)check(kind==='Fund'&&code==='INR'&&(fundType||sips?.length),'Keep the tracked fund type and INR currency.')
  const remarks=input.remarks??old?.remarks
  if(!details&&old?.info?.number)check(old.info.number.endsWith(last4),'Update account number in Master Data first.')
  return { ...(old?.info&&old.kind===kind?{info:old.info,inactive:old.inactive}:{}), ...(categoryId?{categoryId}:{}), ...deposit, ...(navHolding?{navHolding}:{}), ...(remarks?{remarks:label(remarks,'remark',250)}:{}), ...(fundType?{fundType}:{}), ...(sips?{sips}:{}), ...(emi?{emi}:{}), ...(kind==='Credit card'&&old?.kind===kind&&old.currency===code?{...(old.statement?{statement:old.statement}:{}),...(old.statements?{statements:old.statements}:{}),...(old.reminderResolution?{reminderResolution:old.reminderResolution}:{}),...(old.payingAccount?{payingAccount:old.payingAccount}:{})}:{}), id, name: label(input.name, 'asset name'), kind, currency: code, value: old?.navHolding?old.value:input.value, ...positionFields(profileType(data,{kind,categoryId}),{...input,...deposit},old,dubaiToday()), last4, ...(debitLast4 ? {debitLast4} : {}) }
}

function transactionRecord(data, input) {
  fields(input, ['id', 'type', 'title', 'category', 'amount', 'date', 'currency', 'assetId', 'source','typeId','methodId','reference'])
  const id = uuid(input.id), code = currency(input.currency)
  const assetId = input.assetId == null ? null : uuid(input.assetId)
  check(['income', 'expense'].includes(input.type), 'Choose income or expense.')
  check(['gmail', 'manual', 'sms', 'image'].includes(input.source), 'Invalid transaction source.')
  check(validDate(input.date), 'Enter a valid calendar date.')
  check(cents(input.amount) > 0, 'Enter a transaction amount greater than zero.')
  const existing = data.transactions.find(t => t.id === id)
  const account = assetId && data.assets.find(a => a.id === assetId)
  if (assetId) {
    check(account && accounts.includes(account.kind), 'Select a bank, cash account or credit card.')
    check(!account.inactive || existing?.assetId === assetId, 'Select an active account.')
    check(account.currency === code, 'The transaction and account currencies must match.')
  }
  const refs={}
  if(input.reference) {
    check(typeof input.reference==='string'&&/^[A-Za-z0-9_-]{4,40}$/.test(input.reference),'Check the transaction reference.')
    refs.reference=input.reference
  }else if(existing?.reference)refs.reference=existing.reference
  if(input.typeId){
    const row=catalog(data,'types').find(m=>m.id===input.typeId)
    check(row&&row.basis===input.type,'Invalid transaction type or payment method.')
    refs.typeId=row.id
  }
  // Empty means intentionally unspecified. Older clients may omit the field.
  const methodId=input.methodId!==undefined ? input.methodId :
    existing ? existing.methodId : defaultMethodId(data,account)
  if(methodId){
    const row=catalog(data,'methods').find(m=>m.id===methodId)
    check(row&&(!row.inactive||existing?.methodId===methodId),'Invalid transaction type or payment method.')
    refs.methodId=row.id
  }
  return { ...refs,id, type: input.type, title: label(input.title, 'title'), category: label(input.category, 'category', 60),
    amount: input.amount, date: input.date, currency: code, assetId, source: input.source }
}

function upsert(records, item) {
  return records.some(t => t.id === item.id)
    ? records.map(t => t.id === item.id ? item : t)
    : [item, ...records]
}

function remove(records, id) {
  const rest = records.filter(t => t.id !== id)
  check(rest.length < records.length, 'This record no longer exists. Refresh and try again.')
  return rest
}

export function installment(a){
  if(a.emi.partDue)return Math.min(a.emi.partDue,(cents(a.value)+(emiInterestCents(a)||0))/100)
  if(emiBalanceMode(a)==='principal'){
    const interest=emiInterestCents(a)
    if(interest===null)return a.emi.amount
    const payoff=(Math.round(a.value*100)+interest)/100
    return a.emi.left===1?payoff:Math.min(payoff,a.emi.amount)
  }
  return a.emi.left===1?a.value:Math.min(a.value,a.emi.amount)
}
// EMI principal and its cash debit belong to a single confirmation. An existing
// debit may be linked once, including an older unlinked cash-flow expense.
export const emiEligible = t => t?.type==='expense' && !t.refundCount && !t.cardPaymentSide && !t.emiLoanId && !t.emiDue &&
  !t.agreementId && !t.transferId && !t.holdingId && !t.sipDue && !t.reclassified
const emiLinked = t => !!(t?.emiLoanId || t?.emiDue)
const emiAccountMatches = (t,account) => !account || !t.assetId || t.assetId===account
const emiNear = (t,date,amount,code,account) => t?.type==='expense' && t.currency===code &&
  t.amount===amount && amount>0 && validDate(t.date) && validDate(date) &&
  Math.abs(Date.parse(t.date)-Date.parse(date))<=7*86400000 && emiAccountMatches(t,account)

export function emiCandidates(data,loan,date,amount,account='') {
  const today=dubaiToday()
  const near=t=>t.date<=today&&emiNear(t,date,amount,loan?.currency,account)&&!billFor(data,t.id)
  const transactions=data.transactions.filter(t=>(emiEligible(t)||emiLinked(t))&&near(t))
  const reviews=data.reviews.filter(t=>emiEligible(t)&&near(t))
  return {transactions,reviews}
}

export function emiDuplicateMatches(data,item) {
  if(item?.type!=='expense')return []
  return data.transactions.filter(t=>emiLinked(t)&&t.id!==item.id&&
    emiNear(t,item.date,item.amount,item.currency,item.assetId))
}

function emiPayment(data,loan,due,payment,principal,settled=false) {
  fields(payment,['transactionId','account','date','amount','existing','reviewId','distinct'])
  const id=uuid(payment.transactionId), accountId=uuid(payment.account), {date,amount}=payment
  check(typeof payment.existing==='boolean','Choose to link an existing debit or record a new one.')
  check(validDate(date)&&date<=dubaiToday()&&cents(amount)>0,'Enter a valid payment date and amount.')
  check(principal>0&&(settled||principal<=cents(amount)),'The principal reduction cannot exceed the amount paid.')
  const account=data.assets.find(a=>a.id===accountId&&['Bank','Cash'].includes(a.kind)&&!a.inactive)
  check(account&&account.currency===loan.currency,'Select an active bank or cash account in the loan currency.')
  check(!data.transactions.some(t=>t.emiLoanId===loan.id&&t.emiDue===due&&!loan.emi.history?.some(h=>h.transactionId===t.id&&['partial','extra'].includes(h.purpose))),'This instalment already has a linked debit.')
  const old=data.transactions.find(t=>t.id===id)
  const exact=t=>emiEligible(t)&&t.currency===loan.currency&&t.date===date&&t.amount===amount&&emiAccountMatches(t,accountId)
  let item,reviews=data.reviews
  if(payment.existing){
    check(!payment.reviewId&&exact(old),'Select an unlinked expense with the same date, amount, currency and account.')
    if(!old.assetId)check(payment.distinct===true||!emiCandidates(data,loan,date,amount,accountId).transactions.some(t=>t.id!==old.id),
      'Another matching debit exists. Link that debit or explicitly confirm the separate account posting.')
    // The original posted debit retains all accounting fields. Adding an
    // account to an unlinked expense applies that cash movement exactly once.
    item={...old,assetId:accountId}
  }else{
    check(!old,'Payment already recorded.')
    const review=payment.reviewId?data.reviews.find(t=>t.id===uuid(payment.reviewId)):null
    check(!payment.reviewId||exact(review),'Select an eligible alert with the same date, amount, currency and account.')
    const candidates=emiCandidates(data,loan,date,amount,accountId)
    check(payment.distinct===true||(!candidates.transactions.length&&(review||!candidates.reviews.length)),
      'A matching debit or alert exists. Link it or explicitly confirm a separate payment.')
    check(!data.reviews.some(t=>t.id===id&&t!==review),'Choose a unique payment record.')
    const category=catalog(data,'expense').find(c=>categoryKey(c.name)===categoryKey('EMI'))?.name||'EMI'
    item=transactionRecord(data,{id,type:'expense',title:review?.title||('EMI · '+loan.name).slice(0,120),
      category:review?.category||category,amount,date,currency:loan.currency,assetId:accountId,
      source:review?.source||'manual',...(review?.methodId?{methodId:review.methodId}:{})})
    if(review)reviews=remove(reviews,review.id)
  }
  const transaction={...item,emiLoanId:loan.id,emiDue:due}
  return {transactions:upsert(data.transactions,transaction),reviews,
    link:{transactionId:id,date,amount,account:accountId}}
}

function confirmEmi(data,action) {
  const repairing=action.op==='emiExpense'
  fields(action,repairing?['op','id','due','payment']:['op','id','due','value','payment','purpose','early'])
  const loan=data.assets.find(a=>a.id===uuid(action.id)&&a.kind==='Loan')
  const plan=loan?.emi,today=dubaiToday()
  check(plan&&validDate(action.due)&&(action.due<=today||!repairing&&action.early===true),'Select a valid EMI instalment.')
  let value=loan.value,emi
  if(repairing){
    const history=plan.history||[]
    const index=history.findIndex(h=>h.due===action.due)
    const h=history[index]
    check(h&&!h.transactionId,'This historical EMI does not need a debit or is already linked.')
    const payment=emiPayment(data,loan,h.due,action.payment,cents(h.before)-cents(h.after))
    emi={...plan,history:history.map((entry,i)=>i===index?{...entry,...payment.link}:entry)}
    return {...data,transactions:payment.transactions,reviews:payment.reviews,
      assets:data.assets.map(a=>a===loan?{...a,emi}:a)}
  }
  check(plan.due===action.due&&loan.value>0&&!(plan.history||[]).some(h=>h.due===action.due&&!['partial','extra'].includes(h.purpose)),'This instalment is not due or was already confirmed.')
  const purpose=action.purpose??'regular'
  check(['regular','extra','settlement'].includes(purpose),'Choose how to apply the payment.')
  const automatic=action.value===undefined
  const after=automatic?emiOutstanding(loan,action.payment?.amount,purpose):action.value
  check(after!==null,'Enter the outstanding balance from your loan statement or set up automatic balance calculation in Edit loan.')
  const left=cents(after),before=cents(value),mode=emiBalanceMode(loan),paid=cents(action.payment?.amount)
  check(left>=0&&left<before,'Check the outstanding balance after payment.')
  check(purpose!=='settlement'||!left,'Check the loan closure balance.')
  check(purpose!=='extra'||left>0,'Choose full settlement to close this loan.')
  check(purpose==='settlement'||left||!automatic||paid<=before+(mode==='principal'?emiInterestCents(loan):0),'Use settlement to confirm fees or a different final amount.')
  const payment=emiPayment(data,loan,plan.due,action.payment,before-left,purpose==='settlement')
  const stillDue=cents(installment(loan))-paid
  const partial=left>0&&purpose==='regular'&&stillDue>0
  const keepDue=partial||purpose==='extra'
  const {partDue,interestDue,history=[],receipts={},...base}=plan
  const original=data.transactions.find(t=>t.id===payment.link.transactionId)
  const review=action.payment.reviewId?data.reviews.find(t=>t.id===action.payment.reviewId):null
  // Store only the schedule fields, not earlier history, for linear storage.
  const receipt={base:{...base,...(partDue?{partDue}:{}),...(interestDue!=null?{interestDue}:{})},
    ...(original?{original}:{}),...(review?{review}:{}),mode,automatic}
  const next=keepDue?plan.due:monthlyDate(plan.due,plan.day)
  const paidCharge=paid-(before-left)
  emi={...base,due:left?next:null,left:left?(keepDue?plan.left:Math.max(1,plan.left-1)):0,account:payment.link.account,
    balanceMode:mode,
    ...(partial?{partDue:stillDue/100,...(mode==='principal'?{interestDue:Math.max(0,emiInterestCents(loan)-paidCharge)/100}:{})}:{}),
    ...(purpose==='extra'&&partDue?{partDue,...(interestDue!=null?{interestDue}:{})}:{}),
    receipts:{...receipts,[payment.link.transactionId]:receipt},
    history:[...history,{due:plan.due,confirmed:today,before:value,after,...payment.link,
      ...(partial?{purpose:'partial'}:purpose!=='regular'?{purpose}: {})}]}
  receipt.after={due:emi.due,left:emi.left}
  return {...data,transactions:payment.transactions,reviews:payment.reviews,
    assets:data.assets.map(a=>a===loan?{...a,value:after,emi}:a)}
}

// Corrections unwind the most recent payment only. Earlier instalments affect
// subsequent interest and must never silently invalidate later statements.
export function emiBeforePayment(loan,id){
  const plan=loan?.emi,entry=plan?.history?.at(-1)
  check(entry?.transactionId===id&&!!id,'Correct more recent loan payments first.')
  check(entry.after===loan.value,'The outstanding balance changed after this payment. Reconcile the loan before reversing.')
  const receipt=plan.receipts?.[id]
  const {history,receipts={},...base}=plan
  if(receipt)check(receipt.after.due===plan.due&&receipt.after.left===plan.left&&
    ['amount','day','interestRate'].every(k=>receipt.base[k]===plan[k])&&receipt.mode===emiBalanceMode(loan),
    'The schedule changed after this payment. Restore its terms before reversing.')
  else check(!plan.due||monthlyDate(entry.due,plan.day)===plan.due,'The schedule changed after this payment. Check the due date before reversing.')
  const previous=receipt?.base||{...base,left:plan.left+1,due:entry.due}
  const rest={...receipts}
  delete rest[id]
  return {...loan,value:entry.before,emi:{...previous,history:history.slice(0,-1),receipts:rest}}
}
function correctEmi(data,action){
  fields(action,['op','id','transactionId','payment','value','purpose'])
  const id=uuid(action.transactionId)
  const loan=data.assets.find(a=>a.id===uuid(action.id)&&a.kind==='Loan')
  const prior=emiBeforePayment(loan,id)
  const old=data.transactions.find(t=>t.id===id&&t.emiLoanId===loan.id)
  check(old,'The linked EMI debit could not be found.')
  const receipt=loan.emi.receipts?.[id]
  const reverted={...data,assets:data.assets.map(a=>a===loan?prior:a),transactions:remove(data.transactions,id)}
  if(action.op==='reverseEmi'){
    if(receipt?.original)reverted.transactions=upsert(reverted.transactions,receipt.original)
    if(receipt?.review)reverted.reviews=upsert(reverted.reviews,receipt.review)
    return reverted
  }
  fields(action.payment,['date','amount','account','distinct'])
  const adjusted=confirmEmi(reverted,{op:'emi',id:loan.id,due:prior.emi.due,purpose:action.purpose,early:true,value:action.value,
    payment:{...action.payment,transactionId:id,existing:false}})
  // Preserve imported provenance on a correction, including any original
  // transaction that must be restored if this payment is later unlinked.
  const saved=adjusted.assets.find(a=>a.id===loan.id).emi.receipts[id]
  if(receipt?.original)saved.original=receipt.original
  if(receipt?.review)saved.review=receipt.review
  return {...adjusted,transactions:adjusted.transactions.map(t=>t.id===id?
    {...old,...t,title:old.title,category:old.category,source:old.source,...(old.assetId!==t.assetId?{methodId:t.methodId}: {})}:t)}
}

export function apply(data,action){
  const ctx={check,fields,uuid,label,cents,validDate,currency,today:dubaiToday(),standard,categoriesFor,monthlyDate,catalog,balance}
  return auditChange(data,routine(data,action,ctx),action,ctx)
}
function standard(data, action) {
  if(['editEmi','reverseEmi'].includes(action?.op))return correctEmi(data,action)
  if(['paydaySetup','budgetItem','budgetRemove','budgetPaid'].includes(action?.op))return budgetChange(data,action)
  if(action?.op==='renewDeposit'){
    fields(action,['op','id','depositDate','interestRate','maturity','value','frequency'])
    const a=data.assets.find(a=>a.id===uuid(action.id)),p=a?.position
    check(isDeposit(data,a)&&a.value>0&&validDate(action.depositDate)&&action.depositDate>a.depositDate&&
      (!p?.maturity||action.depositDate>=p.maturity)&&validDate(action.maturity)&&action.maturity>action.depositDate&&cents(action.value)>0,
      'Check renewal date, principal and maturity date.')
    const terms=depositFields(data,action,a,a.kind,a.categoryId)
    const details=positionFields('Deposit',{...a,...terms,position:{...p,maturity:action.maturity,frequency:action.frequency}},a,dubaiToday())
    const record={start:a.depositDate,maturity:p?.maturity,rate:a.interestRate,value:a.value,renewed:action.depositDate}
    const next={...a,...terms,...details,value:action.value,renewals:[...(a.renewals||[]),record]}
    return {...data,assets:data.assets.map(x=>x===a?next:x)}
  }
  if(action?.op==='importTrades')return importTrades(data,action,{fields,uuid,label,currency,validDate,today:dubaiToday(),assetRecord,invest})
  if(action?.op==='stockAction'){
    fields(action,['op','id','date','event','quantity'])
    return corporateAction(data,action,dubaiToday())
  }
  if(action?.op==='reverseInvestment'||action?.op==='editInvestment'){
    const edit=action.op==='editInvestment'
    fields(action,edit?['op','id','replacement']:['op','id'])
    const t=data.transactions.find(t=>t.id===uuid(action.id)&&t.holdingId&&['investment','redemption'].includes(t.type))
    check(!edit||!t?.trade?.alreadyHeld,'Reverse this payment and import the corrected trade.')
    if(t?.trade?.combined){
      check(!edit,'Reverse the combined settlement before changing a trade.')
      return reverseCombined(data,t)
    }
    const base=reverseTrade(data,t)
    if(!edit)return base
    const f=action.replacement
    check(f&&f.op==='invest'&&f.id===t.id&&f.holding===t.holdingId&&f.type===t.type&&!f.review&&
      (f.plan??null)===(t.plan??null)&&!!f.existing===!!t.correction.original,'Check the replacement transaction.')
    const next=invest(base,{...f,source:t.source})
    if(t.trade){
      const updated=next.transactions.find(x=>x.id===t.id)
      const gross=updated.amount+(updated.type==='redemption'?1:-1)*(updated.brokerage||0)
      updated.trade={...t.trade,date:t.date===updated.date?t.trade.date:updated.date,
        rate:Math.round(gross/updated.quantity*1e6)/1e6}
    }
    return next
  }
  if(action?.op==='invest')return invest(data,action)
  if(action?.op==='undoSip'){
    fields(action,['op','id'])
    const item=data.transactions.find(t=>t.id===uuid(action.id))
    check(item?.reclassified&&!item.holdingId,'Choose a historical SIP reclassification.')
    const {previousCategory,reclassified,...old}=item
    return {...data,transactions:upsert(data.transactions,{...old,type:'expense',category:previousCategory})}
  }
  if(action?.op==='moveSips')return reclassify(data,action)
  if(action?.op==='master')return master(data,action)
  if(action?.op==='account')return accountDetails(data,action)
  if(['transfer','removeTransfer','refund','removeRefund'].includes(action?.op)){
    const rules={fields,uuid,validDate,minor:cents,today:dubaiToday,card:saveCardPayment}
    return ['transfer','removeTransfer'].includes(action.op)?transferChange(data,action,rules):refundChange(data,action,rules)
  }
  if(action?.op==='removeFinance')return removeFinance(data,action)
  if(action?.op==='cardPayment')return saveCardPayment(data,action)
  if(action?.op==='removeCardPayment')return removeCardPayment(data,action)
  if(action?.op==='cardReminder')return changeCardReminder(data,action)
  if(action?.op==='cardSettings')return cardSettings(data,action)
  if(action?.op==='preference'){
    fields(action,['op','currency'])
    return {...data,preferredCurrency:currency(action.currency)}
  }
  if(action?.op==='finance')return finance(data,action)
  if(action?.op==='editFinance')return editFinance(data,action)
  if(['transaction','removeTransaction'].includes(action?.op)){
    const id=uuid(action.item?.id??action.id)
    check(!data.transactions.some(t=>t.id===id&&(t.refundOf||t.refundCount)),'Manage the linked refunds before changing the purchase.')
    check(!data.transactions.some(t=>emiLinked(t)&&t.id===id),'A linked EMI payment cannot be edited or deleted as an ordinary transaction.')
    check(!data.transactions.some(t=>(t.agreementId||t.transferId||['investment','redemption'].includes(t.type))&&t.id===id),'Use Lending & Borrowing for linked entries.')
  }
  if(action?.op==='assetCategory'){
    fields(action,['op','item'])
    return saveCategory(data,action.item)
  }
  if(action?.op==='transactionCategory'){
    fields(action,['op','item'])
    return saveTransactionCategory(data,action.item)
  }
  if(action?.op==='undoMissedSip'){
    fields(action,['op','id','plan','due'])
    const a=data.assets.find(a=>a.id===uuid(action.id)&&a.kind==='Fund'),p=a?.sips?.[action.plan]
    const last=p?.history?.at(-1)
    check(Number.isInteger(action.plan)&&last?.missed&&last.due===action.due&&p.status!=='Cancelled','Select the most recent missed instalment.')
    const updated={...p,due:last.due,status:p.status==='Completed'?'Active':p.status,history:p.history.slice(0,-1)}
    return {...data,assets:data.assets.map(x=>x===a?{...x,sips:x.sips.map(y=>y===p?updated:y)}:x)}
  }
  if(action?.op==='missSip'){
    fields(action,['op','id','plan','due'])
    const a=data.assets.find(a=>a.id===uuid(action.id)&&a.kind==='Fund'),p=a?.sips?.[action.plan]
    check(Number.isInteger(action.plan)&&p&&sipDue(p)&&p.due===action.due,'Check the unpaid instalment date.')
    const next=monthlyDate(p.due,p.day||Number(p.due.slice(-2))),done=p.end&&next>p.end
    const updated={...p,due:done?null:next,status:done?'Completed':'Active',history:[...(p.history||[]),{due:p.due,missed:true,amount:p.amount}]}
    return {...data,assets:data.assets.map(x=>x===a?{...x,sips:x.sips.map(y=>y===p?updated:y)}:x)}
  }
  if(action?.op==='restartSip'){
    fields(action,['op','id','settings'])
    const a=data.assets.find(a=>a.id===uuid(action.id)&&a.kind==='Fund')
    check(a?.sips?.length&&a.sips.every(x=>['Completed','Cancelled'].includes(x.status)),'Manage the current SIP first.')
    const plan=sipSettings(action.settings,null,data,a.currency)
    check(plan.status==='Active'&&a.sips.every(p=>!(p.history||[]).some(h=>h.due>=plan.due)),'Start after the last recorded instalment.')
    return {...data,assets:data.assets.map(x=>x===a?{...x,sips:[...a.sips,plan]}:x)}
  }
  if(action?.op==='sipSetup'||action?.op==='sip'){
    fields(action,action.op==='sipSetup'?['op','id','plan','settings']:['op','id','plan','due','value','units'])
    const fund=data.assets.find(a=>a.id===uuid(action.id)&&a.kind==='Fund')
    check(Number.isInteger(action.plan)&&action.plan>=0,'Select a SIP plan.')
    const plan=fund?.sips?.[action.plan]
    check(plan?.status==='Active'||action.op==='sipSetup'&&plan?.status==='Paused','This SIP plan is no longer active.')
    let updated,value=fund.value,navHolding=fund.navHolding
    if(action.op==='sipSetup'){
      updated=sipSettings(action.settings,plan,data,fund.currency)
    }else{
      const today=dubaiToday()
      check(sipDue(plan,today)&&plan.due===action.due,'This SIP instalment is not due or was already confirmed.')
      if(navHolding){
        check(Number.isFinite(action.units)&&action.units>=navHolding.units&&action.units<1e9&&Math.round(action.units*1e6)/1e6===action.units,'Enter the total allotted units after payment (up to six decimal places).')
        navHolding={...navHolding,units:action.units}
        value=Math.round(action.units*navHolding.nav*100)/100
        check(cents(value)>=0,'The updated holding value is outside the supported range.')
      }else{
        check(cents(action.value)>=0,'Enter a nonnegative current fund value.')
        value=action.value
      }
      check(cents(plan.amount)>0,'Check the SIP amount.')
      const next=monthlyDate(plan.due,plan.day)
      const complete=plan.end&&next>plan.end
      updated={...plan,due:complete?null:next,status:complete?'Completed':'Active',
        history:[...(plan.history||[]),{due:plan.due,confirmed:today,amount:plan.amount,before:fund.value,after:value,...(navHolding?{units:navHolding.units}:{})}]}
    }
    return {...data,assets:data.assets.map(a=>a===fund?{...a,value,...(navHolding?{navHolding}:{}),fundType:'sip',sips:a.sips.map((p,i)=>i===action.plan?updated:p)}:a)}
  }
  if(['emi','emiExpense'].includes(action?.op))return confirmEmi(data,action)
  if (action?.op === 'snapshot') {
    check(Array.isArray(action.rows) && action.rows.length && action.rows.length<=15,'Select at least one asset.')
    const used=new Set()
    return action.rows.reduce((current,row)=>{
      const target=uuid(row.id)
      check(!used.has(target),'Two rows refer to the same asset. Skip one or correct the match.')
      used.add(target)
      const prior=current.assets.find(a=>a.id===target)
      const desired=cents(row.value)
      if(row.create===true){
        check(!prior,'This asset already exists.')
        const {create,...fields}=row
        check(fields.navHolding===undefined,'Add NAV tracking through Asset Management after importing.')
        const item=assetRecord(current,fields)
        check(!current.assets.some(a=>a.kind===item.kind && a.currency===item.currency &&
          (item.last4 ? item.last4===a.last4 && a.name.toLowerCase()===item.name.toLowerCase() : a.name.toLowerCase()===item.name.toLowerCase())),
          'This asset already exists. Select it to update or use a distinct name.')
        return {...current,assets:[item,...current.assets]}
      }
      check(prior&&prior.currency===row.currency&&prior.kind===row.kind,'Check the account type and currency.')
      check(!prior.agreement,'Use Lending & Borrowing for this record.')
      check(!prior.holding?.quantity&&prior.position?.grams==null,'Update quantity and price in Asset Management instead.')
      check(!prior.navHolding,'This fund is NAV-tracked. Edit its units in Asset Management instead.')
      const basis=add(cents(prior.value),desired-cents(balance(current,prior)))/100
      cents(basis)
      check(basis>=0||accounts.includes(prior.kind),'Enter a nonnegative current value.')
      return {...current,assets:current.assets.map(a=>a.id===target?{...a,value:basis}:a)}
    },data)
  }
  if (action?.op === 'asset') {
    fields(action, ['op', 'item', 'confirmed'])
    return { ...data, assets: upsert(data.assets, assetRecord(data, action.item)) }
  }
  if (action?.op === 'transaction') {
    fields(action, ['op', 'item', 'confirmed', 'reviewId', 'reportedBalance', 'distinctEmi', 'distinctCard'])
    const item = transactionRecord(data, action.item)
    const review = action.reviewId == null ? null : uuid(action.reviewId)
    const reviews = review ? remove(data.reviews, review) : data.reviews
    const pending = review && data.reviews.find(r => r.id === review)
    check(!pending?.cardBill&&!pending?.cardPaymentSide,'Record this credit card payment as a linked transfer instead of income or expense.')
    // A balance in the original alert only describes that account and currency.
    const sameAccount = !pending?.assetId || pending.assetId === item.assetId
    const sameCurrency = !pending?.currency || pending.currency === item.currency
    const reported = action.reportedBalance ?? (sameAccount && sameCurrency ? pending?.balance : null)
    check(!pending||item.assetId||action.confirmed===true,'Choose an account or confirm saving to reports only.')
    const warnings = warningsFor(data, item, reported)
    check(!emiDuplicateMatches(data,item).length || action.distinctEmi === true,
      'This may duplicate an EMI payment. Explicitly confirm this is a separate debit.')
    check(!cardPaymentDuplicateMatches(data,item).length || action.distinctCard === true,
      'This may duplicate a credit card payment. Explicitly confirm that it is a separate transaction.')
    check(!warnings.length || action.confirmed === true, warnings.join(' '))
    return { ...data, reviews, transactions: upsert(data.transactions, item) }
  }
  fields(action, ['op', 'id'])
  const id = uuid(action.id)
  if (action.op === 'removeTransaction') return { ...data, transactions: remove(data.transactions, id) }
  if (action.op === 'dismiss') return { ...data, reviews: remove(data.reviews, id) }
  check(action.op === 'removeAsset', 'Unknown update.')
  check(!data.transactions.some(t=>t.emiLoanId===id)&&!data.assets.some(a=>a.id===id&&a.emi?.history?.some(h=>h.transactionId)),
    'This loan has linked EMI history and cannot be deleted.')
  check(!data.assets.some(a=>a.id===id&&a.agreement)&&!data.transactions.some(t=>t.assetId===id&&t.agreementId),'This record has linked lending or borrowing history.')
  check(!data.transactions.some(t=>t.assetId===id||t.holdingId===id)&&!data.reviews.some(t=>t.assetId===id),'Account has linked transactions. Deactivate it in Master Data instead.')
  return { ...data, assets: remove(data.assets, id) }
}


function agreementTerms({name,date,due,rate,principal,instalment}){
  check(validDate(due)&&due>=date,'Expected repayment must be on or after the start date.')
  check(rate===null||Number.isFinite(rate)&&rate>=0&&rate<=1000,'Check the annual rate.')
  check(instalment==null||cents(instalment)>0&&instalment<=principal,'Monthly principal cannot exceed the original principal.')
  return {name:label(name,'name',80),agreement:{date,due,rate,original:principal,...(instalment?{instalment,firstDue:due}:{})}}
}

function financeAccount(data,id,agreement,originalId){
  const key=uuid(id),account=data.assets.find(a=>a.id===key)
  check(account&&(!account.inactive||account.id===originalId)&&['Bank','Cash'].includes(account.kind)&&
    (!agreement||agreement.currency===account.currency),'Choose a matching bank or cash account.')
  return account
}

function financeDetail({note,file},prior){
  const detail={note:note===undefined?prior?.note||'':note?label(note,'note',400):''}
  if(file){
    fields(file,['name','data'])
    check(typeof file.data==='string'&&file.data.length<=28000&&/^data:(image\/(png|jpeg)|application\/pdf);base64,[A-Za-z0-9+/]+=*$/.test(file.data),'Choose a small PNG, JPEG or PDF.')
    detail.file={name:label(file.name,'filename'),data:file.data}
  }
  return detail
}

// Each posting has its own ID. Interest and principal can share a date and
// account, so never infer pairs from their position in the transaction list.
export function financeMode(t){
  if(!t?.agreementId)return null
  if(['lend','borrow','collect','repay'].includes(t.type))return t.type
  if(cashFlowType(t)==='writeOff')return 'loss'
  return t.assetId&&['income','expense'].includes(t.type)?'interest':null
}

function editFinance(data,f){
  const {mode,date,principal}=f
  const start=mode==='lend'||mode==='borrow'
  fields(f,['op','mode','id','event','account','date','principal','note','file',...(start?['name','due','rate','instalment']:[])])
  const id=uuid(f.id),prior=data.assets.find(a=>a.id===id)
  check(prior?.agreement,'Choose an existing agreement.')
  const borrowed=prior.kind==='Loan',g=prior.agreement
  const history=data.transactions.filter(t=>t.agreementId===id)
  const event=f.event===null?null:uuid(f.event)
  const old=history.find(t=>t.id===event)
  // An imported opening balance can have no bank posting. Never create one on edit.
  const openingOnly=start&&event===null&&!history.some(t=>['lend','borrow'].includes(t.type))
  check(openingOnly||old&&old.currency===prior.currency&&financeMode(old)===mode,'Choose the matching history entry.')
  check((borrowed?['borrow','repay','interest']:['lend','collect','loss','interest']).includes(mode),'Check the agreement type.')
  check(validDate(date)&&date<=dubaiToday(),'Check the transaction date.')
  check(cents(principal)>0,'Enter an amount greater than zero.')
  const next={...prior}
  let outstanding=cents(prior.value)
  if(start){
    check(history.every(t=>t===old||t.date>=date),'The start date cannot be after another history entry.')
    const terms=agreementTerms(f)
    next.name=terms.name
    next.agreement={...g,...terms.agreement}
    if(!f.instalment){delete next.agreement.instalment;delete next.agreement.firstDue}
    outstanding+=cents(principal)-cents(g.original)
  }else{
    check(date>=g.date,'The date cannot be before the agreement started.')
    if(mode!=='interest')outstanding+=cents(old.amount)-cents(principal)
  }
  check(outstanding>=0&&outstanding<=cents(next.agreement.original),start?
    'Principal cannot be less than the total already repaid or written off.':
    'This amount would exceed the remaining principal after other payments and write-offs.')
  next.value=outstanding/100
  let updated
  if(openingOnly){
    check(!f.account&&!f.file&&!f.note,'This opening balance has no transaction.')
  }else{
    check(mode!=='loss'||!f.account,'A write-off has no bank account.')
    const account=mode==='loss'?null:financeAccount(data,f.account,prior,old.assetId)
    updated={...old,...financeDetail(f,old),assetId:account?.id??null,date,amount:principal}
  }
  const transactions=data.transactions.map(t=>{
    if(t.agreementId!==id)return t
    const row=t===old?updated:t
    return next.name===prior.name?row:{...row,title:row.category+' · '+next.name}
  })
  return {...data,assets:upsert(data.assets,financeSchedule(next)),transactions}
}

function financeSchedule(a){
  const g=a.agreement
  if(!g.instalment||!a.value)return a
  const paid=cents(g.original)-cents(a.value),chunk=cents(g.instalment)
  const due=monthlyDate(g.firstDue,Number(g.firstDue.slice(-2)),Math.floor(paid/chunk))
  check(validDate(due),'Check the repayment term.')
  return {...a,agreement:{...g,due}}
}

export function principalDue(a){
  const g=a.agreement
  if(!g?.instalment)return a.value
  const chunk=cents(g.instalment)
  return Math.min(cents(a.value),chunk-(cents(g.original)-cents(a.value))%chunk)/100
}

function removeFinance(data,f){
  fields(f,['op','event'])
  const id=uuid(f.event),row=data.transactions.find(t=>t.id===id),mode=financeMode(row)
  const a=data.assets.find(x=>x.id===row?.agreementId&&x.agreement)
  check(a&&mode,'Choose a linked lending or borrowing entry.')
  const transactions=data.transactions.filter(t=>t!==row)
  if(mode==='lend'||mode==='borrow'){
    check(!transactions.some(t=>t.agreementId===a.id),'Reverse the subsequent payments before removing this agreement.')
    return {...data,assets:remove(data.assets,a.id),transactions}
  }
  const value=mode==='interest'?a.value:(cents(a.value)+cents(row.amount))/100
  check(value<=a.agreement.original,'Check the original amount before reversing this entry.')
  return {...data,assets:upsert(data.assets,financeSchedule({...a,value})),transactions}
}

function finance(data,f){
  fields(f,['op','mode','id','account','date','due','name','rate','note','file','principal','interest','event','extra','match','distinct','source','instalment'])
  const {mode,date}=f
  const start=['lend','borrow'].includes(mode), loss=mode==='loss'
  const id=uuid(f.id),event=uuid(f.event),extra=uuid(f.extra)
  check(event!==extra&&!data.transactions.some(t=>[event,extra].includes(t.id)),'Duplicate payment.')
  const prior=data.assets.find(a=>a.id===id)
  check(start?!prior:prior?.agreement&&(prior.value>0||f.principal===0&&f.interest>0)&&
    (prior.kind==='Loan'?mode==='repay':['collect','loss'].includes(mode)),'Select an open agreement.')
  const account=loss?null:financeAccount(data,f.account,prior)
  check(validDate(date)&&date<=dubaiToday()&&(!prior||date>=prior.agreement.date),'Check the payment date.')
  const p=cents(f.principal),i=cents(f.interest)
  check(p>=0&&i>=0&&(start||loss?p>0&&!i:p+i>0)&&(!prior||p<=cents(prior.value)),'Check principal and interest. Principal cannot exceed the outstanding amount.')
  const a=start?{id,...agreementTerms(f),currency:account.currency,kind:mode==='lend'?'Other':'Loan',value:f.principal}
    :{...prior,value:(cents(prior.value)-p)/100}
  const item={assetId:account?.id,currency:a.currency,date,amount:(p+i)/100,type:['lend','repay'].includes(mode)?'expense':'income'}
  const related=linkedMoneyMatches(data,item).some(t=>!t.agreementId||t.agreementId===id||
    data.assets.some(x=>x.id===t.agreementId&&x.name.trim().toLowerCase()===a.name.trim().toLowerCase()))
  const linked=loss?{data}:reusePayment(data,item,f.match,f.distinct,!related)
  const source=linked.entry?.source||f.source||'manual'
  check(['manual','gmail','sms','image'].includes(source),'Check the payment source.')
  const first=linked.posted?linked.entry.id:p?event:extra
  const detail={agreementId:id,settlementId:first,date,currency:a.currency,assetId:account?.id??null,source,...financeDetail(f)}
  const transactions=[...linked.data.transactions]
  if(p){
    const category={lend:'Money lent',borrow:'Money borrowed',collect:'Principal received',repay:'Principal paid',loss:'Bad debt'}[mode]
    transactions.unshift({...detail,id:first,type:loss?'expense':mode,title:category+' · '+a.name,category,amount:f.principal})
  }
  if(i)transactions.unshift({...(p?{...detail,note:'',file:undefined}:detail),id:p?extra:first,type:mode==='collect'?'income':'expense',category:masterName(data,mode==='collect'?'income':'expense','Interest'),title:'Interest · '+a.name,amount:f.interest})
  return {...linked.data,assets:upsert(data.assets,financeSchedule(a)),transactions}
}

// Master records belong to the signed-in workspace. Accounting keys stay stable.
const baseTypes={investment:'Investment',redemption:'Investment Redemption',income:'Income',expense:'Expense',transfer:'Transfer',lend:'Lend money',borrow:'Borrow money',collect:'Receive repayment',repay:'Make repayment'}
export function catalog(d,g){
  const saved=(d.masters||[]).filter(m=>m.group===g)
  let base=[]
  if(g==='types')base=Object.entries(baseTypes)
  if(g==='assets')base=[...kinds,'SIP'].map(k=>[k,k==='Fund'?'Lump Sum Fund':k==='SIP'?'SIP Fund':k])
  if(g==='methods')base=['Cash','Debit card','Credit card','UPI','Bank transfer'].map(k=>[k,k])
  if(g==='income'||g==='expense')base=transactionGroups[g].map(k=>[k,k])
  const rows=base.map(([id,name])=>({id,name,...saved.find(m=>m.id===id),core:true}))
  if(g==='assets')rows.push(...(d.assetCategories||[]))
  if(['income','expense'].includes(g))rows.push(...(d.transactionCategories||[]).filter(c=>c.type===g))
  return rows.concat(saved.filter(m=>!rows.some(r=>r.id===m.id)))
}
export const masterName=(d,g,key)=>catalog(d,g).find(m=>m.id===key)?.name||key
function master(d,f){
  fields(f,['op','group','id','name','inactive','remove','parent','basis','note','includeInInvesting'])
  const g=f.group, key=f.id
  check(['assets','income','expense','types','methods','people'].includes(g),'Invalid master list.')
  const list=catalog(d,g),old=list.find(m=>m.id===key)
  if(!old)uuid(key)
  const category=['income','expense'].includes(g)
  const rows=[...d.transactions,...d.reviews]
  const match=t=>(t.type===g||t.type==='refund'&&g==='expense')&&t.category===old?.name
  const child=m=>m.parent===key
  let masters=d.masters||[]
  if(f.remove){
    check(old&&!old.core,'Built-in records are protected.')
    if(g==='methods')check(!d.assets.some(a=>a.info?.defaultMethodId===key),'This method is an account default. Change it in Master Data first.')
    const used=g==='assets'?d.assets.some(a=>a.categoryId===key):category?rows.some(match)||list.some(child):
      g==='people'?d.assets.some(a=>a.agreement&&a.name===old.name):rows.some(t=>t.methodId===key||t.typeId===key)
    if(category)check(!d.budget?.items?.some(b=>(b.type||'expense')===g&&b.category===old.name)&&!(g==='expense'&&d.budget?.limits?.some(l=>l.category===old.name)),'This category is used in a commitment or spending limit.')
    check(!used,'This record is in use. Deactivate it instead.')
    return g==='assets'?{...d,assetCategories:remove(d.assetCategories,key)}:category?
      {...d,transactionCategories:remove(d.transactionCategories,key)}:{...d,masters:masters.filter(m=>m.group!==g||m.id!==key)}
  }
  const name=label(f.name,'name',48).replace(/\s+/g,' '),inactive=f.inactive===true
  check(!list.some(m=>m.id!==key&&categoryKey(m.name)===categoryKey(name)),'This name is already used.')
  const m={id:key,group:g,name,inactive}
  if(g==='types'&&old?.core)check(!inactive,'Core transaction types stay available.')
  if(g==='types'&&!old?.core){
    check(['income','expense'].includes(f.basis)&&(!old||old.basis===f.basis),'Choose a permanent income or expense rule.')
    m.basis=f.basis
  }
  if(g==='people')m.note=f.note?label(f.note,'contact details',200):''
  if(g==='assets'&&old?.core&&name!==old.name)check(!reserved.has(categoryKey(name))||categoryKey(name)===categoryKey(key),'That name is reserved for another asset type.')
  if(g==='assets'&&!old?.core){
    const next=saveCategory(d,{id:key,name,includeInInvesting:!!f.includeInInvesting})
    return {...next,assetCategories:next.assetCategories.map(c=>c.id===key?{...c,inactive}:c)}
  }
  if(category&&f.parent){
    check(!old?.core&&!list.some(child)&&list.some(r=>r.id===f.parent&&!r.parent&&r.id!==key),'Select a top-level parent.')
    m.parent=f.parent
  }
  if(category&&!old?.core){
    const next={...d,transactionCategories:upsert(d.transactionCategories||[],{id:key,type:g,name,inactive,...(m.parent?{parent:m.parent}:{})})}
    return rename(next)
  }
  function rename(next){
    if(!old||name===old.name)return next
    const change=t=>match(t)?{...t,category:name}:t
    return {...next,transactions:d.transactions.map(change),reviews:d.reviews.map(change),
      ...(d.budget?{budget:{...d.budget,items:d.budget.items.map(x=>(x.type||'expense')===g&&x.category===old.name?{...x,category:name}:x),
        ...(g==='expense'&&d.budget.limits?{limits:d.budget.limits.map(l=>l.category===old.name?{...l,category:name}:l)}:{})}}:{})}
  }
  const next={...d,masters:[...masters.filter(r=>r.group!==g||r.id!==key),m]}
  if(g==='people'&&old&&name!==old.name){
    next.assets=d.assets.map(a=>a.agreement&&a.name===old.name?{...a,name}:a)
    const ids=new Set(next.assets.filter(a=>a.agreement&&a.name===name).map(a=>a.id))
    next.transactions=d.transactions.map(t=>ids.has(t.agreementId)?{...t,title:t.category+' · '+name}:t)
  }
  return category?rename(next):next
}
function accountDetails(d,f){
  fields(f,['op','id','kind','name','currency','value','current','last4','debitLast4','remarks','inactive','bank','holder','number','iban','ifsc','accountType','senders','limit','billing','payment','defaultMethodId'])
  const id=uuid(f.id),old=d.assets.find(a=>a.id===id),kind=f.kind
  check(['Bank','Credit card'].includes(kind)&&(!old||old.kind===kind),'Choose a bank or card.')
  const info={}
  if(f.defaultMethodId===undefined){
    if(old?.info?.defaultMethodId)info.defaultMethodId=old.info.defaultMethodId
  }else if(f.defaultMethodId!==''){
    check(catalog(d,'methods').some(m=>m.id===f.defaultMethodId&&!m.inactive),'Choose an active default payment method.')
    info.defaultMethodId=f.defaultMethodId
  }
  for(const k of ['bank','holder','accountType','senders','number','iban','ifsc']){
    if(f[k])info[k]=label(f[k],k,k==='senders'?350:100)
  }
  if(info.senders)check(info.senders.split(/[,;\s]+/).every(x=>/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)),'Check sender addresses.')
  if(kind==='Credit card'){
    check(!info.number&&!info.iban&&!info.ifsc,'Use only the last four card digits.')
    for(const k of ['billing','payment'])if(f[k]!=null){
      check(Number.isInteger(f[k])&&f[k]>=1&&f[k]<=31,'Enter a day from 1 to 31.')
      info[k]=f[k]
    }
    if(f.limit!=null){check(cents(f.limit)>=0,'Check the limit.');info.limit=f.limit}
  }
  if(info.number){
    check(/^[A-Za-z0-9 -]{4,40}$/.test(info.number)&&/\d{4}$/.test(info.number),'Account number must end with four digits.')
    check(!f.last4||f.last4===info.number.slice(-4),'Last four digits must match the account number.')
  }
  if(info.iban)check(/^[A-Za-z]{2}\d{2}[A-Za-z0-9]{11,30}$/.test(info.iban.replace(/ /g,'')),'Check IBAN format.')
  if(info.ifsc)check(/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(info.ifsc),'Check IFSC format.')
  const item=assetRecord(d,{id,kind,name:f.name,currency:f.currency,value:f.value,last4:info.number?.slice(-4)||f.last4||'',debitLast4:f.debitLast4||'',remarks:f.remarks||''},true)
  if(f.current!=null){
    item.value=add(cents(item.value),cents(f.current)-cents(balance(d,item)))/100
    cents(item.value)
  }
  if(item.info?.billing!==info.billing||item.info?.payment!==info.payment)delete item.reminderResolution
  return {...d,assets:upsert(d.assets,{...item,info,inactive:f.inactive===true})}
}
// Credit-card settlement is a paired bank/cash debit and card credit. It is not
// new spending: purchases are already expenses. Discover older bank-to-card
// transfer pairs so previous payments remain editable and count toward statements.
const payerKind = a => ['Bank','Cash'].includes(a?.kind)
const cardOf = (data,card) => data.assets.find(a=>a.id===(typeof card==='string'?card:card?.id)&&a.kind==='Credit card')
function cardTransferPairs(data,cardId=''){
  const assets=new Map(data.assets.map(a=>[a.id,a]))
  const groups=new Map()
  for(const t of data.transactions)if(t.transferId){
    if(!groups.has(t.transferId))groups.set(t.transferId,[])
    groups.get(t.transferId).push(t)
  }
  const pairs=[]
  for(const [id,group] of groups){
    if(group.length!==2)continue
    const out=group.find(t=>t.type==='transferOut'),incoming=group.find(t=>t.type==='transferIn')
    if(!out||!incoming||out.id===incoming.id||out.amount!==incoming.amount||out.currency!==incoming.currency)continue
    const from=assets.get(out.assetId),card=assets.get(incoming.assetId)
    if(!payerKind(from)||card?.kind!=='Credit card'||from.currency!==card.currency||card.currency!==out.currency||cardId&&card.id!==cardId)continue
    pairs.push({id,out,incoming,from,card})
  }
  return pairs
}
const closePaymentDate=(a,b)=>validDate(a)&&validDate(b)&&Math.abs(Date.parse(a)-Date.parse(b))<=7*86400000
const samePayment=(t,date,amount,code)=>t.currency===code&&t.amount===amount&&Number.isFinite(amount)&&amount>0&&closePaymentDate(t.date,date)
const ordinaryPayment=t=>!t.refundCount&&!t.transferId&&!emiLinked(t)&&!t.agreementId&&!t.holdingId&&!t.reclassified&&!t.sipDue
// A known hint must identify the selected account. Keep unmatched last-four
// digits for review rather than allowing a payment to be attached to another card.
function cardHintMatches(t,card,from){
  return (!t.cardPaymentCardLast4||card.last4===t.cardPaymentCardLast4)&&
    (!t.cardPaymentBankLast4||!from||[from.last4,from.debitLast4].includes(t.cardPaymentBankLast4))
}
export function cardPaymentReviewSide(data,t){
  const a=data.assets.find(a=>a.id===t.assetId)
  const side=t.cardPaymentSide
  const inferred=a?.kind==='Credit card'?'card':payerKind(a)?'bank':t.type==='income'?'card':t.type==='expense'?'bank':'unknown'
  return side==='bank'||side==='card'?side:inferred
}
function possibleCardReview(data,t,card,from){
  if(t.cardBill)return false
  const side=cardPaymentReviewSide(data,t)
  if(!cardHintMatches(t,card,from))return false
  // Reject conflicting known directions, or a linked account of the wrong kind.
  if(side==='bank')return t.type!=='income'&&(!t.assetId||(from?t.assetId===from.id:data.assets.some(a=>a.id===t.assetId&&payerKind(a)&&!a.inactive&&a.currency===card.currency)))
  if(side==='card')return t.type!=='expense'&&(!t.assetId||t.assetId===card.id)
  return t.cardPaymentSide==='unknown'&&!t.assetId
}
export function cardPaymentCandidates(data,cardInput,date,amount,fromInput=''){
  const card=cardOf(data,cardInput)
  const from=data.assets.find(a=>a.id===(typeof fromInput==='string'?fromInput:fromInput?.id))
  if(!card||fromInput&&(!from||!payerKind(from)||from.currency!==card.currency)||!validDate(date)||!(amount>0))
    return {bankTx:[],cardTx:[],reviews:[],transfers:[]}
  const today=dubaiToday()
  const near=t=>t.date<=today&&samePayment(t,date,amount,card.currency)&&!billFor(data,t.id)
  const bankTx=data.transactions.filter(t=>t.type==='expense'&&ordinaryPayment(t)&&near(t)&&
    (!t.assetId||(from?t.assetId===from.id:data.assets.some(a=>a.id===t.assetId&&payerKind(a)&&!a.inactive&&a.currency===card.currency))))
  const cardTx=data.transactions.filter(t=>t.type==='income'&&ordinaryPayment(t)&&near(t)&&(!t.assetId||t.assetId===card.id))
  const reviews=data.reviews.filter(t=>near(t)&&possibleCardReview(data,t,card,from))
  // A repayment to this card is a potential duplicate even from another
  // account; the user may have selected the wrong bank on this attempt.
  const transfers=cardTransferPairs(data,card.id).filter(p=>p.out.amount===amount&&(near(p.out)||near(p.incoming))).map(p=>p.out)
  return {bankTx,cardTx,reviews,transfers}
}
export function cardPaymentDuplicateMatches(data,item){
  if(!item||!['expense','income'].includes(item.type)&&!item.cardPaymentSide||!validDate(item.date)||!(item.amount>0))return []
  return cardTransferPairs(data).flatMap(p=>{
    const side=item.cardPaymentSide==='bank'?'bank':item.cardPaymentSide==='card'?'card':
      item.type==='expense'?'bank':item.type==='income'?'card':'unknown'
    // An unlinked ordinary alert of the exact same date/amount may still
    // duplicate spending even without affecting the account balance. Warn on
    // exact date only in this case, never link it automatically.
    const uncertain=!item.assetId&&!item.cardPaymentSide
    if(!cardHintMatches(item,p.card,p.from))return []
    return [side==='bank'||side==='unknown'?p.out:null,side==='card'||side==='unknown'?p.incoming:null].filter(t=>
      t&&t.id!==item.id&&(!item.assetId||item.assetId===t.assetId)&&(!uncertain||t.date===item.date)&&samePayment(t,item.date,item.amount,item.currency))
  })
}

// Project fixed billing/payment dates without manufacturing a billed amount.
// Keep an overdue confirmed bill in place until a statement replaces it.
export function cardCycle(card,today=dubaiToday()){
  const {billing:b,payment:p}=card.info||{}
  let date=null,due=null
  if(Number.isInteger(b)&&b>0&&b<=31){
    date=monthlyDate(today,b,0)
    if(date>today)date=monthlyDate(today,b,-1)
    if(card.statement?.date>=date)date=monthlyDate(date,b,1)
  }
  if(Number.isInteger(p)&&p>0&&p<=31){
    due=monthlyDate(date||today,p,0)
    if(date?due<=date:due<today)due=monthlyDate(date||today,p,1)
    if(!date&&card.statement?.due>=due)due=monthlyDate(card.statement.due,p,1)
  }
  return {date,due}
}
// A same-day payment may already be included in the statement balance.
// Count only pairs the user explicitly identifies as paid after billing.
export function sameDayCardPayments(data,card,date){
  return cardTransferPairs(data,card.id).filter(p=>p.incoming.date===date)
}
export function cardStatement(data,cardInput,today=dubaiToday()){
  const card=cardOf(data,cardInput)
  if(!card?.statement)return null
  const s=card.statement.date<=today?card.statement:card.statements?.find(s=>s.date<=today)
  if(!s||!validDate(s.date)||!validDate(s.due))return null
  let paid=0
  for(const p of cardTransferPairs(data,card.id))if((p.incoming.date>s.date||p.incoming.date===s.date&&s.sameDay?.includes(p.id))&&p.incoming.date<=today)paid=add(paid,cents(p.incoming.amount))
  const remaining=Math.max(0,cents(s.amount)-paid)/100
  const minimumRemaining=s.minimum==null?null:Math.max(0,cents(s.minimum)-paid)/100
  return {...s,paid:paid/100,remaining,minimumRemaining,overdue:s.due<today&&remaining>0,
    minimumOverdue:s.due<today&&minimumRemaining!=null&&minimumRemaining>0}
}
// A reminder resolution is a customer's acknowledgement of one estimate.
// It cannot settle a verified statement or change a transfer or balance.
export function cardEstimate(card,today=dubaiToday()){
  const {date,due}=cardCycle(card,today)
  // Actual billing dates can shift slightly around weekends and holidays.
  if(due&&card.statement?.due>=due)return {date:null,due:null,reason:null}
  const saved=card.reminderResolution
  const reason=saved?.date===date&&saved.due===due?saved.reason:null
  return {date,due,reason}
}
export function cardReminder(data,cardInput,today=dubaiToday()){
  const card=cardOf(data,cardInput)
  if(!card)return null
  const {date,due,reason}=cardEstimate(card,today)
  if(!due||date>today||cardStatement(data,card,today)?.remaining>0)return null
  if(!reason&&balance(data,card,today)<=0)return null
  return {date,due,reason,
    // Only collect evidence when the user opens the review. With no billing
    // day, show payments since the previous payment day, including short months.
    get payments(){
      const previous=monthlyDate(due,card.info.payment,-1)
      return cardTransferPairs(data,card.id).filter(({incoming})=>
        incoming.date<=today&&(date?incoming.date>=date:incoming.date>previous))
        .sort((a,b)=>b.incoming.date.localeCompare(a.incoming.date))
    }
  }
}
function changeCardReminder(data,f){
  fields(f,['op','id','date','due','reason'])
  const card=cardOf(data,uuid(f.id))
  const current=cardReminder(data,card)
  check(current&&current.date===f.date&&current.due===f.due,'This estimate has changed. Refresh and check the latest statement.')
  const next={...card}
  if(f.reason==='reopen'){
    check(current.reason,'This reminder is already open.')
    delete next.reminderResolution
  }else{
    check(!current.reason&&['paid','nothingDue'].includes(f.reason),'Choose an open reminder and a valid reason.')
    next.reminderResolution={date:current.date,due:current.due,reason:f.reason}
  }
  return {...data,assets:upsert(data.assets,next)}
}
function cardSettings(data,f){
  fields(f,['op','id','account','statement','billing','payment','reviewId'])
  const card=cardOf(data,uuid(f.id))
  check(card,'Choose an existing credit card.')
  const result={...card}
  if(f.account!==undefined){
    if(f.account==null||f.account==='')delete result.payingAccount
    else {
      const from=data.assets.find(a=>a.id===uuid(f.account)&&payerKind(a)&&!a.inactive&&a.currency===card.currency)
      check(from,'Choose an active bank or cash account in the card currency.')
      result.payingAccount=from.id
    }
  }
  if(f.billing!==undefined||f.payment!==undefined){
    const info={...result.info}
    for(const k of ['billing','payment'])if(f[k]!==undefined){
      if(f[k]===null||f[k]==='')delete info[k]
      else {check(Number.isInteger(f[k])&&f[k]>=1&&f[k]<=31,'Enter a day from 1 to 31.');info[k]=f[k]}
    }
    result.info=info
  }
  let reviews=data.reviews
  if(f.reviewId){
    const review=reviews.find(t=>t.id===uuid(f.reviewId))
    check(f.statement&&review?.cardBill&&review.currency===card.currency&&(!review.assetId||review.assetId===card.id)&&
      (!review.last4||card.last4===review.last4),'Choose the matching card and verify the bank statement details.')
    reviews=remove(reviews,review.id)
  }
  if(f.statement!==undefined){
    const archive=card.statements??(card.statement?[card.statement]:[])
    if(f.statement===null){
      if(archive.length)result.statements=archive
      delete result.statement
    }
    else{
      fields(f.statement,['date','due','amount','minimum','sameDay'])
      const {date,due,amount,minimum}=f.statement
      check(validDate(date)&&date<=dubaiToday()&&validDate(due)&&due>=date,'Enter a valid statement date and payment due date.')
      check(cents(amount)>=0,'Enter a nonnegative statement amount.')
      check(minimum==null||cents(minimum)>=0&&cents(minimum)<=cents(amount),'The minimum payment cannot exceed the statement amount.')
      const sameDay=f.statement.sameDay??[]
      const eligible=new Set(sameDayCardPayments(data,card,date).map(p=>p.id))
      check(Array.isArray(sameDay)&&sameDay.length<=eligible.size&&new Set(sameDay).size===sameDay.length&&sameDay.every(id=>eligible.has(id)),'Check payments made on the statement date.')
      const bill={date,due,amount,minimum:minimum??null,...(sameDay.length?{sameDay}:{})}
      result.statements=[bill,...archive.filter(s=>s.date!==date)].sort((a,b)=>b.date.localeCompare(a.date))
      result.statement=result.statements[0]
    }
  }
  if(result.info?.billing!==card.info?.billing||result.info?.payment!==card.info?.payment||
    result.statement?.date!==card.statement?.date||result.statement?.due!==card.statement?.due)delete result.reminderResolution
  return {...data,reviews,assets:upsert(data.assets,result)}
}
function selectedCardReviews(data,f,card,from,candidates){
  const ids=f.reviewIds??[]
  check(Array.isArray(ids)&&ids.length<=2&&new Set(ids.map(uuid)).size===ids.length,'Choose at most one bank debit and one card credit alert.')
  const reviews=ids.map(id=>candidates.reviews.find(t=>t.id===id.toLowerCase()))
  check(reviews.every(Boolean),'Choose matching card-payment alerts for the amount, date, accounts and currency.')
  const sides=reviews.map(t=>cardPaymentReviewSide(data,t))
  check(new Set(sides).size===sides.length&&(!sides.includes('unknown')||sides.length===1),'Choose at most one alert per payment side, or one unidentified alert.')
  return reviews
}
function saveCardPayment(data,f){
  fields(f,['op','card','from','date','amount','id','other','bankTx','cardTx','reviewIds','distinct','overpay','editId','matchId','afterBill'])
  check(!f.editId||!f.matchId,'Choose whether to edit or reconcile the existing payment.')
  const pairs=cardTransferPairs(data),key=f.editId||f.matchId
  const old=key?pairs.find(p=>p.id===uuid(key)):null
  check(!key||old,'Choose an existing credit card payment.')
  const card=cardOf(data,uuid(f.card)),from=data.assets.find(a=>a.id===uuid(f.from))
  check(card&&payerKind(from)&&card.currency===from.currency&&(!card.inactive||old?.card.id===card.id)&&(!from.inactive||old?.from.id===from.id),
    'Choose an active bank or cash account and a credit card in the same currency.')
  check(validDate(f.date)&&f.date<=dubaiToday()&&cents(f.amount)>0,'Enter a valid completed payment date and amount.')
  const candidates=cardPaymentCandidates(data,card,f.date,f.amount,from)
  const chosen=selectedCardReviews(data,f,card,from,candidates)
  const chosenIds=new Set(chosen.map(t=>t.id))
  if(f.matchId){
    check(!f.bankTx&&!f.cardTx&&chosen.length&&old.card.id===card.id&&old.from.id===from.id&&old.out.amount===f.amount&&
      (closePaymentDate(old.out.date,f.date)||closePaymentDate(old.incoming.date,f.date)),'Choose matching alerts for the existing payment.')
    check(chosen.every(t=>{
      const side=cardPaymentReviewSide(data,t)
      return side==='bank'?closePaymentDate(t.date,old.out.date):side==='card'?closePaymentDate(t.date,old.incoming.date):
        closePaymentDate(t.date,old.out.date)||closePaymentDate(t.date,old.incoming.date)
    }),'The selected alerts must match the dates of the existing bank debit or card credit.')
    // The posted pair is already in both balances; consuming corroborating
    // alerts must never post a new debit or income, or change existing dates.
    return {...data,reviews:data.reviews.filter(t=>!chosenIds.has(t.id))}
  }
  check(!f.editId||!f.bankTx&&!f.cardTx&&!chosen.length,'Save edits to the existing payment separately from new imports.')
  const bankTx=f.bankTx?candidates.bankTx.find(t=>t.id===uuid(f.bankTx)):null
  const cardTx=f.cardTx?candidates.cardTx.find(t=>t.id===uuid(f.cardTx)):null
  check(!f.bankTx||bankTx,'Select an unlinked matching bank debit.')
  check(!f.cardTx||cardTx,'Select an unlinked matching card credit.')
  const unchanged=old&&old.out.date===f.date&&old.out.amount===f.amount&&old.from.id===from.id&&old.card.id===card.id
  // An edit which does not change the actual payment must not require the
  // user to acknowledge old, unrelated warnings a second time.
  const unmatched=candidates.transfers.some(t=>t.transferId!==old?.id)||candidates.bankTx.some(t=>t.id!==bankTx?.id)||
    candidates.cardTx.some(t=>t.id!==cardTx?.id)||candidates.reviews.some(t=>!chosenIds.has(t.id))
  check(unchanged||f.distinct===true||!unmatched,'A matching payment, debit, credit or alert exists. Reuse it or explicitly confirm a separate payment.')
  const id=old?.out.id||bankTx?.id||uuid(f.id),other=old?.incoming.id||cardTx?.id||uuid(f.other)
  const reused=new Set([old?.out.id,old?.incoming.id,bankTx?.id,cardTx?.id].filter(Boolean))
  const transactions=data.transactions.filter(t=>!reused.has(t.id))
  check(id!==other&&!transactions.some(t=>[id,other].includes(t.id)||t.transferId===id)&&
    !data.reviews.some(t=>[id,other].includes(t.id)&&!chosenIds.has(t.id)),'Duplicate payment record.')
  const bankReview=chosen.find(t=>cardPaymentReviewSide(data,t)==='bank'),cardReview=chosen.find(t=>cardPaymentReviewSide(data,t)==='card')
  const common={amount:f.amount,currency:card.currency,category:'Transfer',transferId:id}
  // Keep IDs, dates and source for reconciled entries; the accounting type is
  // replaced so the debit/credit vanishes from expense/income reports.
  const out={...common,id,assetId:from.id,type:'transferOut',title:('Payment to '+card.name).slice(0,120),
    date:bankTx?.date||bankReview?.date||f.date,source:bankTx?.source||bankReview?.source||old?.out.source||'manual'}
  const incoming={...common,id:other,assetId:card.id,type:'transferIn',title:('Payment from '+from.name).slice(0,120),
    date:cardTx?.date||cardReview?.date||(old?.out.date===f.date?old.incoming.date:f.date),source:cardTx?.source||cardReview?.source||old?.incoming.source||'manual'}
  const result={...data,transactions:[out,incoming,...transactions],reviews:data.reviews.filter(t=>!chosenIds.has(t.id)),
    assets:upsert(data.assets,{...card,payingAccount:from.id})}
  if(f.afterBill!==undefined){
    check(typeof f.afterBill==='boolean'&&incoming.date===card.statement?.date,'Check the credit date against the statement date.')
    const sameDay=new Set(card.statement.sameDay||[])
    if(f.afterBill)sameDay.add(id)
    else sameDay.delete(id)
    const updated={...card.statement,sameDay:[...sameDay]}
    result.assets=result.assets.map(a=>a.id!==card.id?a:{...a,statement:updated,
      statements:[updated,...(a.statements||[]).filter(b=>b.date!==updated.date)]})
  }
  // The card's actual balance is already affected by any reused receipt;
  // warn only if this save would increase its existing positive card credit.
  const creditBefore=Math.max(0,-balance(data,card))
  const creditAfter=Math.max(0,-balance(result,card))
  check(creditAfter<=creditBefore||f.overpay===true,'This payment creates or increases a credit balance on the card. Confirm the overpayment.')
  return result
}
function removeCardPayment(data,f){
  fields(f,['op','id'])
  const old=cardTransferPairs(data).find(p=>p.id===uuid(f.id))
  check(old,'Choose an existing credit card payment.')
  // Remove both sides in a single revision-checked operation; imported
  // notification deduplication keys remain as-is.
  return {...data,transactions:data.transactions.filter(t=>t.transferId!==old.id)}
}

export const investmentAsset=a=>!a.agreement&&!['Bank','Cash','Credit card','Loan'].includes(a.kind)
export function sipHint(t){
  const text=[t.title,t.category,t.description].join(' ')
  return t.type==='expense'&&!t.cardPaymentSide&&!t.agreementId&&!emiLinked(t)&&!/\b(fees?|tax|charges?|penalty|failed|brokerage|reversal|refund|bounce|cancelled)\b/i.test(text)&&/\b(?:sips?|systematic investment(?: plan)?)\b/i.test(text)
}
export function sipChoices(data,t){
  if(t.type!=='expense'||t.cardPaymentSide||emiLinked(t)||!validDate(t.date)||!t.amount)return []
  return data.assets.flatMap(a=>a.currency!==t.currency||!isSip(a)?[]:(a.sips||[]).flatMap((p,j)=>
    p.status==='Active'&&p.due&&p.amount===t.amount&&Math.abs(Date.parse(p.due)-Date.parse(t.date))<=7*86400000?[{a,p,j}]:[]))
}
export function investmentTotals(data,code,month){
  let paid=0,redeemed=0,realized=0,unknown=0
  for(const t of data.transactions){
    if(t.currency!==code||!t.date.startsWith(month))continue
    if(t.type==='investment')paid=add(paid,cents(t.amount))
    if(t.type==='redemption'){
      redeemed=add(redeemed,cents(t.amount))
      if(t.cost==null)unknown++
      else realized=add(realized,cents(t.amount)-cents(t.cost))
    }
  }
  return {paid:paid/100,redeemed:redeemed/100,realized:realized/100,unknown}
}
function reclassify(data,f){
  fields(f,['op','ids'])
  check(Array.isArray(f.ids)&&f.ids.length>0&&f.ids.length<=300,'Select 1–300 existing payments.')
  const ids=new Set(f.ids.map(uuid))
  check(ids.size===f.ids.length,'Duplicate selection.')
  const transactions=data.transactions.map(t=>{
    if(!ids.delete(t.id))return t
    check(t.type==='expense'&&!t.agreementId&&!t.transferId&&!emiLinked(t)&&!t.refundCount,'Choose only unlinked existing SIP expenses.')
    return {...t,type:'investment',category:'SIP',previousCategory:t.category,reclassified:true}
  })
  check(!ids.size,'Refresh before moving these payments.')
  return {...data,transactions}
}
function invest(data,f,trade=null){
  fields(f,['op','id','type','account','holding','date','amount','cost','title','source','review','existing','plan','due','value','units','distinct','pending','quantity','brokerage','grams'])
  const id=uuid(f.id),holding=uuid(f.holding),sale=f.type==='redemption'
  check(sale||f.type==='investment','Select an investment or redemption.')
  const a=data.assets.find(x=>x.id===holding&&investmentAsset(x))
  check(a&&validDate(f.date)&&f.date<=dubaiToday()&&cents(f.amount)>0,'Check the holding, payment date and amount.')
  const account=data.assets.find(x=>x.id===uuid(f.account)&&accounts.includes(x.kind)&&!x.inactive)
  check(account&&account.currency===a.currency,'Select a matching active account.')
  const old=data.transactions.find(t=>t.id===id)
  if(f.existing){
    check(old&&!old.refundCount&&!old.holdingId&&!old.agreementId&&!old.transferId&&!old.sipDue&&!emiLinked(old)&&old.type!=='redemption'&&
      (sale?old.type==='income':['expense','investment'].includes(old.type))&&
      old.currency===a.currency&&old.date===f.date&&old.amount===f.amount&&old.assetId===account.id&&
      (!old.holdingId||old.holdingId===a.id),'The existing payment must match the account, currency, date and amount.')
  }else{
    check(!old,'Payment already recorded.')
    const similar=data.transactions.filter(t=>t.assetId===account.id&&t.currency===a.currency&&t.amount===f.amount&&t.date===f.date&&
      (sale?['income','redemption']:['expense','investment']).includes(t.type))
    check(!similar.some(t=>t.holdingId===holding&&t.type===f.type&&!(trade?.reference&&t.trade?.reference&&trade.reference!==t.trade.reference)),'Already recorded for this holding, account, date and amount.')
    check(!similar.length||f.distinct===true,'A matching debit or credit exists. Reuse it or confirm a separate transaction.')
  }
  const review=f.review?data.reviews.find(r=>r.id===uuid(f.review)):null
  check(!f.review||review,'Alert already reviewed.')
  check(!review?.cardBill&&!review?.cardPaymentSide,'Record this credit card payment as a linked transfer instead of an investment.')
  const source=old?.source||review?.source||f.source||'manual'
  check(['manual','image','sms','gmail'].includes(source),'Invalid source.')
  const item={...old,id,type:f.type,holdingId:a.id,assetId:account.id,currency:a.currency,date:f.date,amount:f.amount,source,
    title:old?.title||label(f.title||a.name,'description'),category:isSip(a)?'SIP':a.kind==='Fund'?'Lump sum':a.kind}
  if(trade)item.trade=trade
  if(old&&old.type!==f.type)item.previousCategory=old.category
  if(sale&&f.cost!=null){check(cents(f.cost)>=0,'Enter the cost of the portion sold.');item.cost=f.cost}
  let next=data
  if(f.plan!=null){
    const p=a.sips?.[f.plan]
    check(!sale&&isSip(a)&&p&&p.due===f.due&&p.amount===f.amount&&Math.abs(Date.parse(f.due)-Date.parse(f.date))<=7*86400000,'Check the plan, instalment amount and payment date.')
    next=apply(data,{op:'sip',id:a.id,plan:f.plan,due:f.due,value:f.value,units:f.units})
    item.sipDue=f.due;item.plan=f.plan
    const history=next.assets.find(x=>x.id===a.id).sips[f.plan].history
    history.at(-1).transactionId=id
  }else if(a.kind==='Gold'&&a.position?.grams!=null&&a.position?.gramPrice!=null){
    check(Number.isFinite(f.grams)&&f.grams>0&&f.grams<1e9&&Math.round(f.grams*1e6)/1e6===f.grams,'Specify the weight purchased or sold.')
    const grams=Math.round((a.position.grams+(sale?-f.grams:f.grams))*1e6)/1e6
    check(grams>=0&&grams<1e9,'Check remaining gold weight.')
    const value=Math.round(a.position.gramPrice*grams*100)/100
    cents(value)
    item.grams=f.grams
    next={...data,assets:data.assets.map(x=>x===a?{...a,position:{...a.position,grams},value}:x)}
  }else if(a.kind==='Stocks'){
    // For a position already reflected in a holdings snapshot, book only
    // the settlement. Keep the original price, quantity and average cost.
    let stock
    if(trade?.alreadyHeld){
      item.quantity=f.quantity
      if(f.brokerage)item.brokerage=f.brokerage
      stock={...a}
    }else stock=stockTrade(a,item,f)
    next={...data,assets:data.assets.map(x=>x===a?stock:x)}
  }else{
    let value=f.value,navHolding=a.navHolding
    if(profileType(data,a)==='Receivable'&&sale){
      check(cents(f.amount)<=cents(a.value),'Collection exceeds the remaining receivable.')
      value=(cents(a.value)-cents(f.amount))/100
      item.cost=f.amount
    }
    if(navHolding){
      check(Number.isFinite(f.units)&&f.units>=0&&f.units<1e9&&Math.round(f.units*1e6)/1e6===f.units,'Enter total units after this transaction.')
      check(sale?f.units<=navHolding.units:f.units>=navHolding.units,'Check whether the fund units should increase or decrease.')
      navHolding={...navHolding,units:f.units}
      value=Math.round(f.units*navHolding.nav*100)/100
    }
    check(cents(value)>=0,'Check the holding value after this transaction.')
    next={...data,assets:data.assets.map(x=>x===a?{...a,value,...(navHolding?{navHolding}:{})}:x)}
  }
  if(f.pending&&a.navHolding&&!sale)item.pendingUnits=true
  const result=next.assets.find(x=>x.id===a.id)
  if(a.kind==='Fund'&&a.position?.invested!=null){
    check(!sale||item.cost!=null&&item.cost<=a.position.invested,'Enter the original cost of the units sold within your invested amount.')
    const invested=add(cents(a.position.invested),sale?-cents(item.cost):cents(item.amount))/100
    check(invested>=0,'Enter the original cost of the units sold within your invested amount.')
    cents(invested)
    result.position={...a.position,invested}
  }
  item.correction={before:tradeState(a),after:tradeState(result),...(old?{original:old}:{}),...(item.sipDue?{nextDue:result.sips[item.plan].due}:{})}
  result.lastTrade=item.id
  return {...next,transactions:upsert(data.transactions,item),reviews:review?remove(data.reviews,review.id):data.reviews}
}

// Planning preferences never create transactions or change a holding.
function budgetChange(data,action){
  const budget=data.budget||{date:null,accounts:null,items:[]}
  const put=fields=>({...data,budget:{...budget,...fields}})
  if(action.op==='paydaySetup'){
    fields(action,['op','date','accounts'])
    const date=action.date
    check(date===null||validDate(date)&&date>dubaiToday(),'Choose a salary date after today.')
    let accounts=null
    if(action.accounts!=null){
      check(Array.isArray(action.accounts)&&action.accounts.length,'Choose at least one bank or cash account.')
      accounts=[...new Set(action.accounts.map(uuid))]
      check(accounts.every(key=>data.assets.some(a=>a.id===key&&!a.inactive&&['Bank','Cash'].includes(a.kind))),'Choose only active bank and cash accounts.')
    }
    return put({date,accounts})
  }
  const key=uuid(action.id),old=budget.items.find(it=>it.id===key)
  if(action.op==='budgetRemove'){
    fields(action,['op','id'])
    return put({items:remove(budget.items,key)})
  }
  if(action.op==='budgetPaid'){
    fields(action,['op','id','due'])
    check(old&&!old.paid&&old.due===action.due,'This commitment has already changed. Refresh to check.')
    const item=old.repeat==='monthly'?{...old,due:monthlyDate(old.due,old.day)}:{...old,paid:true}
    check(validDate(item.due),'Check the next payment date.')
    return put({items:upsert(budget.items,item)})
  }
  fields(action,['op','id','name','currency','amount','due','repeat'])
  check(validDate(action.due),'Check the payment date.')
  check(['once','monthly'].includes(action.repeat),'Select a frequency.')
  check(cents(action.amount)>0,'Enter a commitment amount greater than zero.')
  const item={id:key,name:label(action.name,'commitment name',80),currency:currency(action.currency),
    amount:action.amount,due:action.due,repeat:action.repeat,paid:false,
    day:old?.due===action.due&&old.repeat==='monthly'?old.day:Number(action.due.slice(-2))}
  check(!budget.items.some(it=>it.id!==key&&!it.paid&&it.due===item.due&&it.currency===item.currency&&it.amount===item.amount&&categoryKey(it.name)===categoryKey(item.name)),'That commitment already exists.')
  return put({items:upsert(budget.items,item)})
}
