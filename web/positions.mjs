// Optional fields shared by the editor and the ledger. The ledger validates
// calculated amounts independently, including on imports and older clients.
export const profiles={
  Stocks:[['symbol','Stock symbol','text'],['exchange','Exchange',['NSE','BSE','NASDAQ','NYSE','DFM','ADX','Other']],['broker','Broker','text'],['quantity','Shares held','units'],['averageCost','Average cost per share','units'],['price','Market price per share','units'],['priceDate','Price date','date']],
  Fund:[['invested','Cost of units currently held','money']],
  Deposit:[['maturity','Maturity date','date'],['frequency','Interest method',['Simple','Monthly','Quarterly','Half yearly','Annually']],['renewal','At maturity',['Review','Renew principal','Renew with interest','Withdraw']]],
  Gold:[['grams','Weight in grams','units'],['purity','Purity',['24K','22K','21K','18K','14K','Other']],['gramPrice','Price per gram at this purity','units'],['priceDate','Price date','date']],
  Insurance:[['policy','Policy reference','text'],['premium','Premium','money'],['frequency','Premium frequency',['Monthly','Quarterly','Half yearly','Annually','One time']],['nextPremium','Next premium date','date'],['maturity','Maturity date','date'],['maturityValue','Expected maturity value','money']],
  Property:[['purchaseDate','Purchase date','date'],['purchaseCost','Purchase cost','money'],['valuationDate','Valuation date','date'],['rent','Monthly rental income','money']],
  Car:[['purchaseDate','Purchase date','date'],['purchaseCost','Purchase cost','money'],['valuationDate','Valuation date','date'],['depreciation','Annual depreciation (%)','rate']],
  Gratuity:[['joining','Joining date','date'],['basic','Monthly basic salary','money'],['eligibleDays','Accrued pay days','units'],['daysPerMonth','Salary divisor (days)','units']],
  Receivable:[['expected','Expected collection date','date'],['party','Payer','text']]
}
export function profileType(data,a){
  if(!a||a.agreement)return ''
  if(a.kind!=='Other')return Object.hasOwn(profiles,a.kind)?a.kind:''
  const name=data.assetCategories?.find(c=>c.id===a.categoryId)?.name||''
  if(/\b(?:deposits?|fds?)\b/i.test(name))return 'Deposit'
  if(/\bgratuity\b/i.test(name))return 'Gratuity'
  if(/\breceivables?\b/i.test(name))return 'Receivable'
  return ''
}
const money=n=>Math.round(n*100)/100
const units=n=>Math.round(n*1e6)/1e6
function check(valid,message){if(!valid)throw Object.assign(Error(message),{status:400})}
function isDate(s){return typeof s==='string'&&/^[1-9]\d{3}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().startsWith(s)}
function checkAmount(n){check(Number.isFinite(n)&&n>=0&&n<1e13,'Check the calculated value.');return money(n)}
export function computedValue(type,p){
  if(type==='Stocks'&&p.quantity!=null&&p.price!=null)return money(p.quantity*p.price)
  if(type==='Gold'&&p.grams!=null&&p.gramPrice!=null)return money(p.grams*p.gramPrice)
  if(type==='Gratuity'&&p.basic!=null&&p.eligibleDays!=null&&p.daysPerMonth>0)return money(p.basic*p.eligibleDays/p.daysPerMonth)
}
export function maturityEstimate(p,start,annual,value){
  if(!start||!p?.maturity||p.maturity<=start||!p.frequency||annual==null||!value)return null
  const years=(Date.parse(p.maturity)-Date.parse(start))/31536000000
  const n=({Monthly:12,Quarterly:4,'Half yearly':2,Annually:1})[p.frequency]
  const result=money(value*(n?(1+annual/100/n)**(n*years):1+annual/100*years))
  return Number.isFinite(result)&&result<1e13?result:null
}
export function positionFields(type,item,prior,today){
  const old=prior?.kind===item.kind&&prior.currency===item.currency?prior:null
  const keep={...(old?.holding?{holding:old.holding}:{}),...(old?.position?{position:old.position}:{}),...(old?.renewals?{renewals:old.renewals}:{}),...(old?.stockHistory?{stockHistory:old.stockHistory}:{}),...(old?.lastTrade?{lastTrade:old.lastTrade}:{})}
  if(item.position===undefined)return keep
  const schema=profiles[type],p=item.position
  check(schema&&p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).every(k=>schema.some(([key])=>key===k)),'Invalid asset details.')
  for(const [key,name,kind] of schema){
    const v=p[key]
    if(v===undefined)continue
    const ok=Array.isArray(kind)?kind.includes(v):kind==='date'?isDate(v):kind==='text'?typeof v==='string'&&v.trim().length>0&&v.length<=90&&!/[<>\x00-\x1f\x7f]/u.test(v):
      Number.isFinite(v)&&v>=0&&v<1e13&&(kind==='money'?money(v)===v:units(v)===v)&&(kind!=='rate'||v<=100)
    check(ok,'Check '+name.toLowerCase()+'.')
  }
  for(const k of ['purchaseDate','joining','priceDate','valuationDate'])check(!p[k]||p[k]<=today,'Check the recorded date. It cannot be in the future.')
  check(!p.maturity||!item.depositDate||p.maturity>item.depositDate,'Maturity must be after the deposit date.')
  check(!p.valuationDate||!p.purchaseDate||p.valuationDate>=p.purchaseDate,'Valuation must be on or after the purchase date.')
  check(!p.nextPremium||!p.maturity||p.nextPremium<=p.maturity,'Premium date must be on or before maturity.')
  check(p.daysPerMonth==null||p.daysPerMonth>0,'Check the salary divisor.')
  if(type==='Stocks'){
    check(p.quantity==null||p.quantity<1e9,'Check share quantity.')
    check(!old?.holding?.quantity||p.quantity!=null,'Keep the share quantity or record a sale.')
    check(p.quantity!==0||item.value===0,'Zero shares must have zero value.')
    const extra=Object.fromEntries(Object.entries(old?.holding||{}).filter(([k])=>!schema.some(([key])=>key===k)))
    keep.holding={...extra,...p}
  }else keep.position={...p}
  const value=computedValue(type,p)
  if(value!=null)keep.value=checkAmount(value)
  return keep
}
export function stockTrade(a,transaction,f){
  const sale=f.type==='redemption',h=a.holding||{},q=h.quantity??0,n=f.quantity,fee=f.brokerage??0
  check(Number.isFinite(n)&&n>0&&n<1e9&&units(n)===n&&(!sale||n<=q),'Enter the number of shares traded. Sales cannot exceed your holdings.')
  check((h.quantity!=null||a.value===0)&&(!q||Number.isFinite(h.averageCost)),'Set the starting quantity and average cost in Assets first.')
  check(Number.isFinite(fee)&&fee>=0&&fee<1e13&&money(fee)===fee&&(sale||fee<f.amount),'Check brokerage included in the payment.')
  const quantity=units(q+(sale?-n:n))
  check(quantity<1e9,'Check the total share count.')
  const averageCost=quantity===0?0:sale?h.averageCost:units((q*(h.averageCost??0)+f.amount)/quantity)
  const market=h.price??(q?a.value/q:(f.amount-fee)/n)
  const price=units(market)
  check(price>=0&&price<1e13&&averageCost>=0&&averageCost<1e13,'Check price and average cost.')
  if(sale)transaction.cost=checkAmount(h.averageCost*n)
  transaction.quantity=n
  if(fee)transaction.brokerage=fee
  return {...a,holding:{...h,quantity,averageCost,price},value:checkAmount(price*quantity)}
}
export function corporateAction(data,f,today){
  const a=data.assets.find(x=>x.id===f.id&&x.kind==='Stocks'),h=a?.holding
  check(h?.quantity>0&&Number.isFinite(h.averageCost),'Save share quantity and average cost first.')
  check(['Split','Bonus'].includes(f.event)&&isDate(f.date)&&f.date<=today,'Check the event date and type.')
  const q=f.quantity
  check(Number.isFinite(q)&&q>0&&q<1e9&&units(q)===q&&q!==h.quantity&&(f.event!=='Bonus'||q>h.quantity),'Enter the new total share quantity.')
  check(!a.stockHistory?.some(r=>r.date===f.date&&r.event===f.event),'This action is already recorded.')
  const record={event:f.event,date:f.date,before:h.quantity,after:q}
  const holding={...h,quantity:q,averageCost:units(h.quantity*h.averageCost/q),price:units(a.value/q)}
  check(holding.averageCost<1e13&&holding.price<1e13,'Check the adjusted price.')
  const next={...a,holding,stockHistory:[...(a.stockHistory||[]),record]}
  return {...data,assets:data.assets.map(x=>x===a?next:x)}
}
// Retain only the quantities and values needed for a correction. NAV history
// is not copied into a transaction, and new prices survive a reversal.
export function tradeState(a){
  return {value:a.value,grams:a.position?.grams,units:a.navHolding?.units,scheme:a.navHolding?.schemeCode,quantity:a.holding?.quantity,averageCost:a.holding?.averageCost,invested:a.position?.invested,previous:a.lastTrade}
}
export function reverseTrade(data,t){
  const a=data.assets.find(x=>x.id===t?.holdingId),r=t?.correction
  check(a&&r&&a.lastTrade===t.id,'Correct newer trades on this holding first. Older records without a prior valuation need manual reconciliation.')
  const {before,after}=r
  let restored={...a}
  if(before.previous)restored.lastTrade=before.previous
  else delete restored.lastTrade
  if(t.trade?.alreadyHeld){
    // Only the bank payment and transaction link changed.
  }else if(a.navHolding){
    const h=a.navHolding
    check(h.units===after.units&&h.schemeCode===before.scheme,'The fund units or scheme changed. Reconcile the holding before reversing.')
    restored.value=checkAmount(before.units*h.nav)
    restored.navHolding={...h,units:before.units,history:(h.history||[]).map(x=>x.date===h.date?{...x,units:before.units,value:restored.value}:x)}
  }else if(t.grams!=null){
    check(a.position?.grams===after.grams,'The gold holding changed. Check the weight before reversing.')
    restored.position={...a.position,grams:before.grams}
    restored.value=checkAmount(a.position.gramPrice*before.grams)
  }else if(t.quantity!=null){
    const h=a.holding
    check(h?.quantity===after.quantity&&h.averageCost===after.averageCost,'The stock position changed. Check share adjustments before reversing.')
    restored.holding={...h,quantity:before.quantity??0,averageCost:before.averageCost??0}
    restored.value=checkAmount(restored.holding.quantity*h.price)
  }else{
    check(a.value===after.value,'The holding was revalued. Reconcile the current value before reversing.')
    restored.value=before.value
  }
  if(before.invested!=null){
    check(a.position?.invested===after.invested,'The invested cost was adjusted. Reconcile the holding first.')
    restored.position={...a.position,invested:before.invested}
  }
  if(t.sipDue){
    const p=a.sips?.[t.plan]
    check(p?.history?.at(-1)?.transactionId===t.id&&p.due===r.nextDue,'The SIP schedule changed. Review the latest instalment first.')
    const updated={...p,due:t.sipDue,status:p.status==='Completed'?'Active':p.status,history:p.history.slice(0,-1)}
    restored.sips=a.sips.map((x,i)=>i===t.plan?updated:x)
  }
  return {...data,assets:data.assets.map(x=>x===a?restored:x),transactions:data.transactions.flatMap(x=>x!==t?[x]:r.original?[r.original]:[])}
}
