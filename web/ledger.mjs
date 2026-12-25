// Domain rules shared by the browser and the server. All numeric values crossing
// the API are in major units. Only integer cents participate in arithmetic.
export const currencies = Object.freeze(['AED', 'INR', 'USD', 'EUR', 'GBP'])
export const kinds = Object.freeze(['Bank', 'Cash', 'Credit card', 'Loan', 'Stocks', 'Fund', 'Deposit', 'Property', 'Gold', 'Insurance', 'Car', 'Other'])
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

const delta = tx => ['income','borrow','collect'].includes(tx.type) ? cents(tx.amount) : -cents(tx.amount)
const opening = asset => liabilities.includes(asset.kind) ? -cents(asset.value) : cents(asset.value)

function accountCents(data, asset, replacement = null) {
  let value = opening(asset)
  if (!accounts.includes(asset.kind)) return value
  for (const tx of data.transactions) {
    if (tx.assetId !== asset.id || tx.currency !== asset.currency) continue
    // Compare an alert to the balance on that day. Editing replaces the old
    // entry, even when it moves to a different date or account.
    if (replacement && (tx.id === replacement.id || tx.date > replacement.date)) continue
    value = add(value, delta(tx))
  }
  return replacement ? add(value, delta(replacement)) : value
}

// Debt is displayed as a positive amount owed. A card purchase increases debt.
export function balance(data, asset) {
  const value = accountCents(data, asset)
  return (liabilities.includes(asset.kind) ? -value : value) / 100 || 0
}

export function totals(data, code, month) {
  currency(code)
  check(typeof month === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(month), 'Select a valid month.')
  const positions = new Map()
  let income = 0, expense = 0, assets = 0, debt = 0
  for (const asset of data.assets) {
    if (asset.currency === code) positions.set(asset.id, { value: opening(asset), linked: accounts.includes(asset.kind) })
  }
  for (const tx of data.transactions) {
    if (tx.currency !== code) continue
    const position = positions.get(tx.assetId)
    if (position?.linked) position.value = add(position.value, delta(tx))
    if (tx.date.slice(0, 7) !== month) continue
    if (tx.type === 'income') income = add(income, cents(tx.amount))
    else if(tx.type==='expense') expense = add(expense, cents(tx.amount))
  }
  // An overdrawn bank account is debt. A card credit is an asset.
  for (const { value } of positions.values()) {
    if (value < 0) debt = add(debt, -value)
    else assets = add(assets, value)
  }
  return { assets: assets / 100, liabilities: debt / 100, net: add(assets, -debt) / 100, income: income / 100, expense: expense / 100 }
}

export function matchAsset(data, alert) {
  if (typeof alert?.last4 !== 'string' || !/^\d{4}$/.test(alert.last4)) return null
  const matches = data.assets.filter(asset => ['Bank', 'Credit card'].includes(asset.kind)
    && asset.currency === alert.currency && (asset.last4 === alert.last4 || (asset.kind === 'Bank' && asset.debitLast4 === alert.last4)))
  return matches.length === 1 ? matches[0] : null
}

export function warningsFor(data, item, reportedBalance = null) {
  const warnings = []
  if (data.transactions.some(t => t.id !== item.id && t.date === item.date && t.type === item.type
    && t.currency === item.currency && t.amount === item.amount)) {
    warnings.push('A similar transaction already exists. Check for a duplicate before saving.')
  }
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
function sipSettings(input,prior){
  fields(input,['amount','due'])
  check(cents(input.amount)>0,'Enter a SIP instalment amount greater than zero.')
  check(validDate(input.due),'Enter a valid next SIP instalment date.')
  check(!prior?.start||input.due>=prior.start,'Choose a date on or after the SIP start date.')
  check(!prior?.end||input.due<=prior.end,'The next instalment must be on or before the SIP end date.')
  check(!(prior?.history||[]).some(h=>h.due>=input.due),'Choose a date after the last confirmed SIP instalment.')
  const originalDay=prior?.day||Number(prior?.start?.slice(-2))
  const day=originalDay&&monthlyDate(input.due,originalDay,0)===input.due?originalDay:Number(input.due.slice(-2))
  return {...(prior||{status:'Active',start:input.due,history:[]}),amount:input.amount,due:input.due,day}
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
  return {...data, assetCategories:upsert(categories,{id,name,includeInInvesting})}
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
export const categoriesFor = (data, type) => [...(transactionGroups[type] ?? []),
  ...(data.transactionCategories ?? []).filter(c=>c.type===type).map(c=>c.name)]
export const findCategory = (data, type, name) => categoriesFor(data,type).find(c=>categoryKey(c)===categoryKey(name))
// Transactions store the category name, so saved names are add-only: renaming
// one here would silently detach it from earlier entries.
function saveTransactionCategory(data, item) {
  fields(item, ['id','name','type'])
  const id = uuid(item.id), categories = data.transactionCategories ?? []
  check(['income','expense'].includes(item.type), 'Choose income or expense before adding a category.')
  check(typeof item.name === 'string' && item.name.trim(), 'Enter a category name.')
  const name = label(item.name,'category name',48).replace(/\s+/g,' ')
  const existing = findCategory(data,item.type,name)
  check(!existing, '"' + existing + '" already exists. Choose it from the list or enter a different name.')
  check(!categories.some(c=>c.id===id), 'This category was already saved.')
  return {...data, transactionCategories:[...categories,{id,name,type:item.type}]}
}

function assetRecord(data, input) {
  fields(input, ['id', 'name', 'kind', 'currency', 'value', 'last4', 'debitLast4','remarks','fundType','sipPlan','navHolding','categoryId','depositDate','interestRate'])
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
    check(!data.transactions.some(t => t.assetId === id) && !data.reviews.some(t => t.assetId === id),
      'Unlink transactions and review pending alerts before changing this account type or currency.')
  }
  if(old?.emi)check(kind===old.kind&&code===old.currency,'Keep the scheduled loan type and currency.')
  if(old?.sips)check(kind===old.kind&&code===old.currency,'Keep the scheduled fund type and currency.')
  let fundType=kind==='Fund'?old?.fundType:undefined,sips=old?.sips
  if(input.fundType!==undefined){
    check(kind==='Fund'&&['sip','lumpSum'].includes(input.fundType),'Choose SIP or Lump sum for the mutual fund.')
    check(!sips?.length||input.fundType==='sip','Keep the existing SIP plans. Manage each plan separately.')
    fundType=input.fundType
  }
  if(input.sipPlan!==undefined){
    check(kind==='Fund'&&fundType==='sip'&&!sips?.length,'Set up or edit the existing SIP separately.')
    sips=[sipSettings(input.sipPlan)]
  }
  if(!old&&kind==='Fund')check(fundType,'Choose SIP or Lump sum for the mutual fund.')
  if(fundType==='sip')check(sips?.length>0,'Enter the SIP instalment amount and next instalment date.')
  let navHolding=old?.navHolding
  if(input.navHolding!==undefined){
    fields(input.navHolding,['schemeCode','units'])
    check(kind==='Fund'&&code==='INR'&&(fundType==='sip'||sips?.length),'NAV tracking is available for INR SIP funds.')
    const {schemeCode,units}=input.navHolding
    check(typeof schemeCode==='string'&&/^\d{5,8}$/.test(schemeCode),'Enter a valid AMFI scheme code.')
    check(Number.isFinite(units)&&units>=0&&units<1e9&&Math.round(units*1e6)/1e6===units,'Enter units with up to six decimal places.')
    navHolding={...(old?.navHolding?.schemeCode===schemeCode?old.navHolding:{}),schemeCode,units}
  }
  if(navHolding)check(kind==='Fund'&&code==='INR'&&(fundType==='sip'||sips?.length),'Keep the tracked SIP fund type and INR currency.')
  const remarks=input.remarks??old?.remarks
  return { ...(categoryId?{categoryId}:{}), ...deposit, ...(navHolding?{navHolding}:{}), ...(remarks?{remarks:label(remarks,'remark',250)}:{}), ...(fundType?{fundType}:{}), ...(sips?{sips}:{}), ...(old?.holding&&kind===old.kind&&old.currency===code?{holding:old.holding}:{}), ...(old?.emi?{emi:old.emi}:{}), id, name: label(input.name, 'asset name'), kind, currency: code, value: old?.navHolding?old.value:input.value, last4, ...(debitLast4 ? {debitLast4} : {}) }
}

function transactionRecord(data, input) {
  fields(input, ['id', 'type', 'title', 'category', 'amount', 'date', 'currency', 'assetId', 'source'])
  const id = uuid(input.id), code = currency(input.currency)
  const assetId = input.assetId == null ? null : uuid(input.assetId)
  check(['income', 'expense'].includes(input.type), 'Choose income or expense.')
  check(['gmail', 'manual', 'sms', 'image'].includes(input.source), 'Invalid transaction source.')
  check(validDate(input.date), 'Enter a valid calendar date.')
  check(cents(input.amount) > 0, 'Enter a transaction amount greater than zero.')
  if (assetId) {
    const account = data.assets.find(a => a.id === assetId)
    check(account && accounts.includes(account.kind), 'Select a bank, cash account or credit card.')
    check(account.currency === code, 'The transaction and account currencies must match.')
  }
  return { id, type: input.type, title: label(input.title, 'title'), category: label(input.category, 'category', 60),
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
  return a.emi.left===1?a.value:Math.min(a.value,a.emi.amount)
}
export function apply(data, action) {
  if(action?.op==='finance')return finance(data,action)
  if(['transaction','removeTransaction'].includes(action?.op))
    check(!data.transactions.some(t=>t.agreementId&&t.id===uuid(action.item?.id??action.id)),'Use Lending & Borrowing for linked entries.')
  if(action?.op==='assetCategory'){
    fields(action,['op','item'])
    return saveCategory(data,action.item)
  }
  if(action?.op==='transactionCategory'){
    fields(action,['op','item'])
    return saveTransactionCategory(data,action.item)
  }
  if(action?.op==='sipSetup'||action?.op==='sip'){
    fields(action,action.op==='sipSetup'?['op','id','plan','settings']:['op','id','plan','due','value','units'])
    const fund=data.assets.find(a=>a.id===uuid(action.id)&&a.kind==='Fund')
    check(Number.isInteger(action.plan)&&action.plan>=0,'Select a SIP plan.')
    const plan=fund?.sips?.[action.plan]
    check(plan?.status==='Active','This SIP plan is no longer active.')
    let updated,value=fund.value,navHolding=fund.navHolding
    if(action.op==='sipSetup'){
      updated=sipSettings(action.settings,plan)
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
  if(action?.op==='emi'){
    fields(action,['op','id','due','value'])
    const loan=data.assets.find(a=>a.id===uuid(action.id)&&a.kind==='Loan')
    const plan=loan?.emi
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date())
    check(plan?.due&&plan.due===action.due&&plan.due<=today&&loan.value>0,'This instalment is not due or was already confirmed.')
    const left=cents(action.value)
    check(left>=0&&left<cents(loan.value),'Check the outstanding balance after payment.')
    const [y,m]=plan.due.split('-').map(Number)
    const next=new Date(Date.UTC(y,m,Math.min(plan.day,new Date(Date.UTC(y,m+1,0)).getUTCDate())))
    const emi={...plan,due:left?next.toISOString().slice(0,10):null,left:left?Math.max(1,plan.left-1):0,
      history:[...(plan.history||[]),{due:plan.due,confirmed:today,before:loan.value,after:action.value}]}
    return {...data,assets:data.assets.map(a=>a===loan?{...a,value:action.value,emi}:a)}
  }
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
      check(!prior.navHolding,'This SIP is NAV-tracked. Edit its units in Asset Management instead.')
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
    fields(action, ['op', 'item', 'confirmed', 'reviewId', 'reportedBalance'])
    const item = transactionRecord(data, action.item)
    const review = action.reviewId == null ? null : uuid(action.reviewId)
    const reviews = review ? remove(data.reviews, review) : data.reviews
    const reported = action.reportedBalance ?? (review && data.reviews.find(r => r.id === review)?.balance)
    const warnings = warningsFor(data, item, reported)
    check(!warnings.length || action.confirmed === true, warnings.join(' '))
    return { ...data, reviews, transactions: upsert(data.transactions, item) }
  }
  fields(action, ['op', 'id'])
  const id = uuid(action.id)
  if (action.op === 'removeTransaction') return { ...data, transactions: remove(data.transactions, id) }
  if (action.op === 'dismiss') return { ...data, reviews: remove(data.reviews, id) }
  check(action.op === 'removeAsset', 'Unknown update.')
  check(!data.assets.some(a=>a.id===id&&a.agreement)&&!data.transactions.some(t=>t.assetId===id&&t.agreementId),'This record has linked lending or borrowing history.')
  const unlink = t => t.assetId === id ? { ...t, assetId: null } : t
  return { ...data, assets: remove(data.assets, id), transactions: data.transactions.map(unlink), reviews: data.reviews.map(unlink) }
}


function finance(data,f){
  fields(f,['op','mode','id','account','date','due','name','rate','note','file','principal','interest','event','extra'])
  const {mode,date,due,rate,file}=f
  const start=['lend','borrow'].includes(mode), loss=mode==='loss'
  const id=uuid(f.id),event=uuid(f.event),extra=uuid(f.extra)
  check(event!==extra&&!data.transactions.some(t=>[event,extra].includes(t.id)),'Duplicate payment.')
  const prior=data.assets.find(a=>a.id===id)
  check(start?!prior:prior?.agreement&&prior.value>0&&
    (prior.kind==='Loan'?mode==='repay':['collect','loss'].includes(mode)),'Select an open agreement.')
  const account=loss?null:data.assets.find(a=>a.id===uuid(f.account))
  check(loss||account&&['Bank','Cash'].includes(account.kind)&&(!prior||prior.currency===account.currency),'Choose a matching bank or cash account.')
  check(validDate(date)&&date<=dubaiToday()&&(!prior||date>=prior.agreement.date),'Check the payment date.')
  if(start){
    check(validDate(due)&&due>=date,'Expected repayment must be on or after the start date.')
    check(rate===null||Number.isFinite(rate)&&rate>=0&&rate<=1000,'Check the annual rate.')
  }
  const p=cents(f.principal),i=cents(f.interest)
  check(p>=0&&i>=0&&(start||loss?p>0&&!i:p+i>0)&&(!prior||p<=cents(prior.value)),'Check principal and interest. Principal cannot exceed the outstanding amount.')
  const a=start?{id,name:label(f.name,'name',80),currency:account.currency,kind:mode==='lend'?'Other':'Loan',value:f.principal,
    agreement:{date,due,rate,original:f.principal}}:{...prior,value:(cents(prior.value)-p)/100}
  const detail={agreementId:id,date,currency:a.currency,assetId:account?.id??null,source:'manual',note:f.note?label(f.note,'note',400):''}
  if(file){
    fields(file,['name','data'])
    check(typeof file.data==='string'&&file.data.length<=28000&&/^data:(image\/(png|jpeg)|application\/pdf);base64,[A-Za-z0-9+/]+=*$/.test(file.data),'Choose a small PNG, JPEG or PDF.')
    detail.file={name:label(file.name,'filename'),data:file.data}
  }
  const transactions=[...data.transactions]
  if(p){
    const category={lend:'Money lent',borrow:'Money borrowed',collect:'Principal received',repay:'Principal paid',loss:'Bad debt'}[mode]
    transactions.unshift({...detail,id:event,type:loss?'expense':mode,title:category+' · '+a.name,category,amount:f.principal})
  }
  if(i)transactions.unshift({...(p?{...detail,note:'',file:undefined}:detail),id:extra,type:mode==='collect'?'income':'expense',category:'Interest',title:'Interest · '+a.name,amount:f.interest})
  return {...data,assets:upsert(data.assets,a),transactions}
}
