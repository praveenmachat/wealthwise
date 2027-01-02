import {insights,reportRows} from './insights.mjs'
import {maturityEstimate} from './positions.mjs'
import {upcomingPayments,nextSip} from './payday.mjs'
export {nextSip}
import {icon as i} from './icons.mjs'
import {shortcutAction} from './launch.mjs'
import {investmentTotals,masterName,installment,emiBalanceMode,emiOutstanding,emiEligible,emiCandidates,currencies,cashFlowType,financeMode,totals,remaining,balance,sipDue,sipNeedsSetup,isSip,isDeposit,cardStatement,cardEstimate,sameDayCardPayments} from './ledger.mjs'

export const esc = value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const options = (list,selected)=>list.map(o=>{
  const [v,n]=Array.isArray(o)?o:[o,o]
  return `<option value="${esc(v)}" ${v===selected?'selected':''}>${esc(n)}</option>`
}).join('')
export const money = (n,c)=>new Intl.NumberFormat(c==='INR'?'en-IN':'en-GB',{minimumFractionDigits:2,maximumFractionDigits:2}).format(n)
export const today = ()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date())
const monthName=(m,fmt='long')=>new Date(m+'-01T12:00:00').toLocaleDateString('en-GB',{month:fmt,year:fmt==='long'?'numeric':undefined})
export function shift(m,d){
  const [year,month]=m.split('-').map(Number)
  return new Date(Date.UTC(year,month-1+d,1)).toISOString().slice(0,7)
}
const brand=`<div class="brand"><img src="/mark.svg" alt="" width="39" height="39">WealthWise</div>`
export const tool=(act,label,symbol=act)=>`<button type="button" data-act="${act}" class="tool" title="${label}" aria-label="${label}">${i(symbol)}</button>`
export const addButton=(asset=false)=>`<button class="primary" data-act="${asset?'asset':'entry'}">${i('plus')}Add ${asset?'asset':'transaction'}</button>`
const nav=[['home','Dashboard','Dashboard'],['assets','Asset management','Assets'],['flow','Income & expenses','Income & expenses']]
export function login(reason='',action=''){
  const launch=shortcutAction(action)
  const loginUrl='/api/login'+(launch?'?action='+encodeURIComponent(launch):'')
  return `<main class="login"><section class="poster">${brand}
    <div class="art"><svg class="terrain" viewBox="0 0 680 560" role="img" aria-label="Rising sun above layered green hills">
    <defs><linearGradient id="sun" x2="0" y2="1"><stop stop-color="#ffd598"/><stop offset="1" stop-color="#ff996e"/></linearGradient></defs>
    <circle cx="342" cy="226" r="148" fill="url(#sun)"/>
    <path fill="#bfdfb4" d="M0 198Q120 111 294 255T680 154V560H0Z"/>
    <path fill="#68ab8e" d="M0 385 Q147 339 302 294 T680 133V560H0Z"/>
    <path fill="#277762" d="M0 249 C268 199 309 439 680 229V560H0Z"/>
    <path fill="#0b453e" d="M0 366 C310 512 451 257 680 300V560H0Z"/>
    ${Array.from({length:23},(_,j)=>`<path d="M-10 ${380+j*7} C270 ${542+j*4} 486 ${264+j*7} 700 ${320+j*8}" fill="none" stroke="#87b99a" opacity=".4"/>`).join('')}
    <g stroke="#164e42" fill="none" stroke-width="3.2" stroke-linecap="round"><path d="M433 85q16-2 21 12 10-13 25-11m-78 22q9 0 14 8 8-9 18-7m47 12q8-2 13 7 6-8 16-9"/></g></svg></div>
    <div class="posterText">Your finances<br>at a glance.</div></section>
    <section class="access"><div>${brand}<span class="loginIcon">${i('lock',29)}</span>
      <h1>Sign in to WealthWise</h1><p>Get started with your Google account. New users receive their own empty workspace for assets, investments, income and expenses.</p>
      ${reason?`<p class="warn" role="alert">${esc(reason)}</p>`:''}
      <a class="primary signin" href="${esc(loginUrl)}"><svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.58c2.1-1.93 3.26-4.77 3.26-8.1Z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.58-2.77c-1 .66-2.27 1.06-3.7 1.06-2.86 0-5.28-1.93-6.15-4.53H2.17v2.84A11 11 0 0 0 12 23Z"/><path fill="#FBBC05" d="M5.85 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.17a11 11 0 0 0 0 9.88Z"/><path fill="#EA4335" d="M12 5.37c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.55 10.55 0 0 0 12 1a11 11 0 0 0-9.83 6.06L5.85 9.9C6.72 7.3 9.14 5.37 12 5.37Z"/></svg>Continue with Google</a>
      <small>Gmail scanning is optional and requires separate consent after signing in. During beta, start with sample data and never enter passwords or full card numbers.</small>
      <button data-act="help" class="textbtn">Help &amp; user guide</button> <button data-act="install" class="textbtn install">${i('install',17)}Install on mobile</button>
    </div></section></main>`
}

function convert(s,value,from){
  return from===s.currency?value:value*s.fx.rates[s.currency]/s.fx.rates[from]
}
function summary(s,month){
  if(!s.fx)return totals(s.data,s.currency,month)
  const result={assets:0,liabilities:0,income:0,expense:0,lend:0,collect:0,borrow:0,repay:0}
  for(const code of currencies){
    const part=totals(s.data,code,month)
    for(const key in result)result[key]+=convert(s,part[key],code)
  }
  result.net=result.assets-result.liabilities
  return result
}
function sipSummary(s,items){
  const plans=items.flatMap(a=>(a.sips||[]).map(p=>({due:nextSip(p),amount:convert(s,p.amount,a.currency)}))).filter(p=>p.due)
  if(!plans.length)return ''
  const sum=plans.reduce((n,p)=>n+p.amount,0)
  return `<div class="shareTotals"><b>${plans.length} active SIP${plans.length===1?'':'s'} · ${s.currency} ${s.mask?'••••':displayMoney(s,sum)} monthly</b><small>Next scheduled date · ${plans.map(p=>p.due).sort()[0]}</small></div>`
}
export function navDetails(s,a,native=false){
  if(a.kind!=='Fund'||a.currency!=='INR')return ''
  const h=a.navHolding
  if(!h)return '<small>Link the AMFI scheme and units to track NAV</small>'
  const fmt=n=>s.mask?'••••':esc(String(n))
  const value=n=>s.mask?'••••':money(n,'INR')
  return `<small>${fmt(h.units)} units · NAV ₹${fmt(h.nav)} · ${esc(h.date||'Pending')}</small>`+
    (native?`<small>${esc(h.name)} · AMFI ${esc(h.schemeCode)}</small><details><summary>Daily NAV valuation history</summary>${(h.history||[]).slice().reverse().map(x=>`<small>${esc(x.date)} · NAV ₹${fmt(x.nav)} · ${fmt(x.units)} units · ₹${value(x.value)}</small>`).join('')}</details>`:'')
}
export function sipDetails(s,a,native=false){
  if(!a?.sips?.length)return a?.kind==='Fund'?(a.fundType==='lumpSum'?'<small>Lump sum</small>':'<small>Confirm investment method</small>'):''
  return a.sips.map(p=>{
    const code=native?a.currency:s.currency
    const amount=s.mask?'••••':money(native?p.amount:convert(s,p.amount,a.currency),code)
    const due=nextSip(p)
    return `<small>${esc(p.status)} SIP · ${code} ${amount}/month${due?' · Next '+esc(due):''}</small>`+
      (native?`<small>Start ${esc(p.start)}${p.end?' · End '+esc(p.end):''}${p.ceased?' · Ceased '+esc(p.ceased):''}</small>`+
      (p.history||[]).map(h=>h.missed?`<small>Missed ${esc(h.due)}</small>`:`<small>Paid ${esc(h.due)} · confirmed ${esc(h.confirmed)} · ${esc(a.currency)} ${s.mask?'••••':money(h.amount,a.currency)}</small>`).join(''):'')
  }).join('')
}
export function depositDetails(s,a){
  if(!isDeposit(s.data,a))return ''
  return `<small class="depositDetail">Deposit date · ${a.depositDate?esc(a.depositDate):'Not provided'}</small>`+
    `<small class="depositDetail">Annual interest rate · ${a.interestRate==null?'Not provided':esc(a.interestRate)+'%'}</small>`
}
function assetDetails(s,a){
  const p=a.position
  if(!p)return ''
  const cash=n=>s.mask?'••••':esc(a.currency)+' '+money(n,a.currency)
  const estimate=maturityEstimate(p,a.depositDate,a.interestRate,a.value)
  const items=[
    p.maturity&&'Maturity '+esc(p.maturity),
    estimate!=null&&'Estimated maturity '+cash(estimate),
    p.grams!=null&&(s.mask?'••••':esc(p.grams))+' g '+esc(p.purity||''),
    p.nextPremium&&'Premium due '+esc(p.nextPremium)+(p.premium?' · '+cash(p.premium):''),
    p.expected&&'Collection due '+esc(p.expected),
    p.invested!=null&&'Invested '+cash(p.invested)+' · Gain / loss '+cash(a.value-p.invested)+(p.invested&&!s.mask?' ('+((a.value-p.invested)/p.invested*100).toFixed(2)+'%)':''),
    p.purchaseCost!=null&&'Change since purchase '+cash(a.value-p.purchaseCost),
    p.valuationDate&&'Valued '+esc(p.valuationDate)
  ]
  return items.filter(Boolean).map(x=>'<small>'+x+'</small>').join('')
}
function displayMoney(s,n){
  if(s.tab==='assets'&&s.currency==='INR'&&!s.exactRupees&&Math.abs(n)>=100000){
    return money(n/100000,'INR')+' lakh'
  }
  return money(n,s.currency)
}
function groupKind(s,a){
  if(a.agreement)return a.kind==='Loan'?'Money borrowed':'Money lent'
  if(a.kind==='Other' && a.categoryId)return s.data.assetCategories?.find(c=>c.id===a.categoryId)?.name||'Other'
  const key=isSip(a)?'SIP':a.kind
  const custom=s.data.masters?.find(r=>r.group==='assets'&&r.id===key)
  if(custom)return custom.name
  return isSip(a)?'SIP Funds':a.kind==='Fund'?'Lump Sum Funds':a.kind
}
const assetLabels={__proto__:null,Bank:'Bank accounts',Stocks:'Shares',Deposit:'Deposits',Property:'Properties',Loan:'Loans','Credit card':'Credit cards',Car:'Cars',Other:'Other assets'}
// Stable category keys keep a saved selection valid when the display name changes.
function assetKey(a){
  if(a.agreement)return a.kind==='Loan'?'agreement:borrowed':'agreement:lent'
  if(a.kind==='Other'&&a.categoryId)return 'custom:'+a.categoryId
  return isSip(a)?'SIP':a.kind
}
function assetLabel(s,a){
  const kind=groupKind(s,a)
  if(a.agreement||a.categoryId||s.data.masters?.some(r=>r.group==='assets'&&r.id===assetKey(a)))return kind
  return assetLabels[kind]||kind
}
const normalizeCategory=text=>text.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()
export function assetFilter(s){
  // Include holdings in other currencies even while exchange rates are loading.
  const groups=new Map()
  for(const a of s.data.assets){
    const key=assetKey(a)
    if(groups.has(key))continue
    const label=assetLabel(s,a)
    const terms=[label,groupKind(s,a)]
    if(!key.includes(':'))terms.push(key,assetLabels[key]||key)
    groups.set(key,{key,label,terms:terms.map(normalizeCategory)})
  }
  const list=[...groups.values()].sort((a,b)=>a.label.localeCompare(b.label))
  const query=normalizeCategory(s.assetQuery||'')
  let matches=list
  if(query){
    const exact=list.filter(g=>g.terms.includes(query))
    matches=exact.length?exact:list.filter(g=>g.terms.some(term=>term.includes(query)))
  }else if(groups.has(s.assetCategory))matches=[groups.get(s.assetCategory)]
  const active=!!query||groups.has(s.assetCategory)
  const selected=active&&matches.length===1?matches[0].key:''
  const keys=new Set(matches.map(g=>g.key))
  return {active,selected,list,matches,items:active?s.data.assets.filter(a=>keys.has(assetKey(a))):s.data.assets}
}
export function assetChoices(filter){
  const pending=filter.active&&!filter.selected
  const hint=pending?`<option value="pending" disabled selected>${filter.matches.length?filter.matches.length+' matches':'No matches'}</option>`:''
  return hint+options([['','All categories'],...(pending?filter.matches:filter.list).map(g=>[g.key,g.label])],pending?null:filter.selected)
}
function assetSearch(s,filter){
  if(!filter.list.length)return ''
  return `<div class="card assetSearch" role="search" aria-label="Asset categories">
    <label>${i('search',18)}<input type="search" id="assetCategorySearch" value="${esc(s.assetQuery)}" aria-label="Search asset categories" placeholder="Search categories" autocomplete="off" aria-controls="assetResults"></label>
    <select id="assetCategorySelect" aria-label="Asset category" aria-controls="assetResults">${assetChoices(filter)}</select>
    <button type="button" class="textbtn" data-act="clearAssetFilter" ${filter.active?'':'hidden'}>Clear</button>
  </div>`
}
function assetRows(s,assets,expand=false){
  if(!assets.length)return rows(s,assets,true)
  const groups=new Map()
  for(const a of assets){
    const kind=groupKind(s,a)
    if(!groups.has(kind))groups.set(kind,[])
    groups.get(kind).push(a)
  }
  return [...groups].map(([kind,items])=>{
    if(items.every(a=>a.kind==='Stocks'))return shareGroup(s,items,expand)
    const debt=items.every(a=>['Loan','Credit card'].includes(a.kind))
    const sum=items.reduce((n,a)=>n+convert(s,balance(s.data,a),a.currency),0)
    const symbol=({__proto__:null,Bank:'account',Cash:'wallet','Credit card':'card',Loan:'card','SIP Funds':'chart','Lump Sum Funds':'chart'})[kind]||'assets'
    return `<details class="assetGroup" data-debt="${items.some(a=>balance(s.data,a)*(debt?1:-1)>0)}" data-kind="${esc(kind)}"${expand?' open':''}><summary class="row">
      <span class="symbol ${debt?'peach':'lilac'}">${i(symbol)}</span>
      <span class="grow"><b>${esc(assetLabel(s,items[0]))}</b><small>${items.length} ${debt?'liabilit'+(items.length===1?'y':'ies'):'asset'+(items.length===1?'':'s')} · ${s.currency}</small></span>
      <strong>${s.mask?'••••':displayMoney(s,sum)}</strong>${i('right',16)}</summary>
      ${items.every(a=>a.kind==='Fund')&&items.some(a=>a.currency==='INR'||isSip(a))?sipSummary(s,items)+'<div class="shareTotals"><button class="secondary" data-act="navRefresh">Refresh NAV</button><small>Latest published AMFI NAV · Refresh to check</small></div>':''}${rows(s,items,true)}</details>`
  }).join('')
}
function shareGroup(s,stocks,expand){
  const fmt=n=>s.mask?'••••':displayMoney(s,n)
  const positions=stocks.map(a=>{
    const h=a.holding,q=h?.quantity
    const value=convert(s,a.value,a.currency)
    const cost=q>0&&Number.isFinite(h.averageCost)?convert(s,q*h.averageCost,a.currency):null
    return {a,h,q,value,cost}
  }).sort((x,y)=>y.value-x.value)
  const total=positions.reduce((n,p)=>n+p.value,0)
  const invested=positions.every(p=>p.cost!==null)?positions.reduce((n,p)=>n+p.cost,0):null
  const gain=(v,c)=>s.mask?'••••':(v>=c?'+':'')+fmt(v-c)+(c>0?' ('+((v-c)/c*100).toFixed(2)+'%)':'')
  return `<details class="assetGroup shares" data-kind="${esc(groupKind(s,stocks[0]))}"${expand?' open':''}><summary class="row">
    <span class="symbol lilac">${i('chart')}</span><span class="grow"><b>${esc(assetLabel(s,stocks[0]))}</b><small>${stocks.length} holding${stocks.length===1?'':'s'} · ${s.currency}</small></span>
    <strong>${fmt(total)}</strong>${i('right',16)}</summary>
    ${invested===null?'':`<div class="shareTotals"><small>Invested · ${s.currency} ${fmt(invested)}</small><b>Gain / loss · ${gain(total,invested)}</b></div>`}
    ${stocks.some(a=>a.holding?.exchange==='NSE'&&a.holding?.symbol&&a.currency==='INR')?'<div class="shareTotals"><button class="secondary" data-act="prices">Refresh NSE prices</button><small>Latest available closing prices · INR equities</small></div>':''}
    ${positions.map(({a,h,q,value,cost})=>`<button class="row position" data-act="asset" data-id="${esc(a.id)}">
      <span class="grow"><b>${esc(h?.symbol||a.name)}</b>
      <small>${esc(h?.broker||'')}${q>0?' · '+(s.mask?'••••':esc(String(q)))+' shares':''}</small>
      ${q>0?`<small>${cost===null?'':'Avg '+fmt(cost/q)+' · '}Price ${fmt(value/q)}${h?.priceDate?' · '+esc(h.priceDate):''}</small>`:''}</span>
      <span class="positionValue"><b>${fmt(value)}</b>${originalValue(s,a)}${cost===null?'':`<small>${gain(value,cost)}</small>`}</span></button>`).join('')}
    </details>`
}
function originalValue(s,a){
  if(s.mask||a.currency===s.currency)return ''
  const prefix={INR:'₹',AED:'AED ',USD:'US$',EUR:'€',GBP:'£'}[a.currency]
  return `<small class="originalValue">${prefix}${money(balance(s.data,a),a.currency)} · Original value</small>`
}
// Keep a card's recorded balance separate from its verified statement due.
export function cardAccountDetails(s,a){
  if(a?.kind!=='Credit card')return ''
  const statement=cardStatement(s.data,a,today())
  const fmt=n=>esc(a.currency)+' '+(s.mask?'••••':money(n,a.currency))
  const cycle=cardEstimate(a,today()),limit=a.info?.limit,owed=Math.max(0,balance(s.data,a))
  const history=a.statements||(a.statement?[a.statement]:[])
  const sameDay=statement&&sameDayCardPayments(s.data,a,statement.date).length
  const dates=[a.info?.billing&&'Billing day '+a.info.billing,a.info?.payment&&'Payment day '+a.info.payment].filter(Boolean)
  const settlements=s.data.transactions.filter(t=>t.assetId===a.id&&t.type==='transferIn'&&t.transferId)
    .map(t=>({t,bank:s.data.assets.find(b=>['Bank','Cash'].includes(b.kind)&&s.data.transactions.some(x=>x.transferId===t.transferId&&x.type==='transferOut'&&x.assetId===b.id))}))
    .filter(x=>x.bank).sort((x,y)=>String(y.t.date).localeCompare(String(x.t.date)))
  return `<div class="cardAccountDetails">
    ${statement?`<small class="cardStatementStatus${statement.overdue?' late':''}">${statement.remaining>0?'Statement remaining · '+fmt(statement.remaining)+' · '+(statement.overdue?'Overdue since ':'Due ')+esc(budgetDate(statement.due)):'Statement paid · '+esc(budgetDate(statement.date))}</small>
    ${statement.minimumRemaining>0?`<small>Minimum remaining · ${fmt(statement.minimumRemaining)}</small>`:''}`:'<small>Statement not recorded</small>'}
    ${dates.length?`<small>${esc(dates.join(' · '))}</small>`:''}
    ${limit>0?`<small>Available credit · ${fmt(Math.max(0,limit-owed))} · ${s.mask?'••••':(100*owed/limit).toFixed(1)+'%'} used</small>`:''}
    ${cycle.reason?`<small class="cardStatementStatus">Reminder resolved · ${esc(budgetDate(cycle.due))} · ${cycle.reason==='paid'?'Already paid':'Nothing due'}</small>`:
      cycle.date?`<small>${cycle.date<=today()?'Check statement for':'Next billing date'} ${esc(budgetDate(cycle.date))}${cycle.due?' · Estimated payment '+esc(budgetDate(cycle.due)):''}</small>`:''}
    ${sameDay?'<small>Payment on billing day · verify timing in Statement settings.</small>':''}
    <div class="cardActions">
      ${a.inactive?'':`<button type="button" class="secondary" data-act="payCard" data-id="${esc(a.id)}">Pay card</button>`}
      <button type="button" class="secondary" data-act="cardSettings" data-id="${esc(a.id)}">Statement settings</button>
    </div>
    ${history.length?`<details class="cardPaymentHistory"><summary>Statement history (${history.length})</summary>
      ${history.map(h=>`<div class="cardPaymentItem"><span>${esc(budgetDate(h.date))}<small>Due ${esc(budgetDate(h.due))}</small></span><span>${fmt(h.amount)}</span></div>`).join('')}</details>`:''}
    ${settlements.length?`<details class="cardPaymentHistory"><summary>Payment history (${settlements.length})</summary>
      ${settlements.map(({t,bank})=>`<button class="cardPaymentItem" type="button" data-act="showTransfer" data-id="${esc(t.id)}"><span>${esc(budgetDate(t.date))}<small>${esc(bank.name)}</small></span><span>${fmt(t.amount)}</span>${i('right',15)}</button>`).join('')}</details>`:''}
  </div>`
}

export function rows(s,items,asset=false){
  if(!items.length){
    const narrowed=!asset&&(String(s.q??'').trim()||s.filter||s.category)
    return `<div class="empty">${i(asset?'wallet':'flow',26)}<strong>${asset?'No assets to show':narrowed?'No matching transactions':'No transactions for '+monthName(s.month)}</strong>
      <small>${asset?(s.fx?'Add your first asset.':'No assets in '+s.currency+'.'):narrowed?'Try a different search or clear the filters.':'Record income or expenses to get started.'}</small>
      <button type="button" data-act="${asset?'asset':narrowed?'clearFilters':'entry'}" class="textbtn">${asset?'Add an asset':narrowed?'Clear filters':'Add a transaction'} ${i('right',16)}</button></div>`
  }
  return items.map(it=>{
    const incoming=['income','borrow','collect','transferIn','redemption','refund'].includes(it.type)
    const a=asset?it:s.data.assets.find(a=>a.id===it.assetId)
    const icon=asset?({Bank:'account',Cash:'wallet','Credit card':'card',Loan:'card',Stocks:'chart'}[it.kind]||'assets'):incoming?'down':'up'
    const sub=asset?groupKind(s,it)+(it.last4?' · ••'+it.last4:'')+(it.emi?.due&&it.value?' · Next EMI '+it.emi.due:'')+(it.debitLast4?' · Debit ••'+it.debitLast4:''): [new Date(it.date+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'}),it.date>today()?'Scheduled':'',it.typeId&&masterName(s.data,'types',it.typeId),it.category,it.emiLoanId?'EMI confirmed':'',it.methodId&&masterName(s.data,'methods',it.methodId),a?.name,it.source==='gmail'?'Gmail':it.source==='sms'?'SMS':''].filter(Boolean).join(' · ')
    const target=it.refundOf?'editRefund':['investment','redemption'].includes(it.type)?'investDetails':it.emiLoanId||it.emiDue?'emiDetails':it.transferId?'showTransfer':it.agreement||it.agreementId?'agreement':asset?'asset':'entry'
    const linked=!asset&&financeMode(it)
    const row=`<button class="row" data-act="${target}" data-id="${esc(it.agreementId||it.id)}">
      <span class="symbol ${asset?'lilac':incoming?'mint':'peach'}">${i(icon)}</span>
      <span class="grow"><b>${esc(asset?it.name:it.title)}</b><small>${esc(sub)}</small>${asset?sipDetails(s,it)+navDetails(s,it)+depositDetails(s,it)+assetDetails(s,it):''}</span>
      ${asset&&it.currency!==s.currency?'<span class="positionValue">':''}
      <strong class="${!asset&&incoming?'green':''}">${asset||cashFlowType(it)==='writeOff'?'':incoming?'+':'−'}${s.mask?'••••':displayMoney(s,convert(s,asset?balance(s.data,it):it.amount,it.currency))}</strong>${asset&&it.currency!==s.currency?originalValue(s,it)+'</span>':''}${target==='entry'?'<span class="editLabel">Edit</span>':asset&&it.kind==='Loan'&&!it.agreement?'<span class="editLabel">Edit loan</span>':linked?'':i('right',15)}
    </button>`
    return asset&&it.kind==='Credit card'?`<div class="cardAccount">${row}${cardAccountDetails(s,it)}</div>`:linked?`<div class="linkedEntry">${row}${editPosting(it)}</div>`:row
  }).join('')
}
// Bank/cash defaults are only suggestions; active same-currency accounts and
// matching entries are revalidated when the user confirms the payment.
export function emiBookingDefaults(data,a,date,amount,accounts){
  const active=(accounts||data.assets).filter(b=>['Bank','Cash'].includes(b.kind)&&!b.inactive&&b.currency===a.currency)
  const known=id=>!!id&&active.some(b=>b.id===id)
  let account=known(a.emi?.account)?a.emi.account:[...(a.emi?.history||[])]
    .sort((x,y)=>String(y.date||y.due||'').localeCompare(String(x.date||x.due||'')))
    .find(h=>known(h.account))?.account||''
  if(!account&&active.length===1)account=active[0].id
  const {transactions,reviews}=emiCandidates(data,a,date,amount)
  const matches=[...transactions.map(t=>({t,key:'tx:'+t.id})),...reviews.map(t=>({t,key:'review:'+t.id}))]
  if(!matches.length)return {account,booking:'new'}
  const compatible=matches.filter(({t})=>(!t.assetId||known(t.assetId))&&(!account||!t.assetId||t.assetId===account))
  // Do not guess when more than one entry may be the debit, when there is no
  // same-day match, or when a nearby entry is a previously confirmed EMI.
  if(compatible.length===1){
    const {t,key}=compatible[0]
    if(emiEligible(t)&&t.date===date)return {account:t.assetId||account,booking:key}
  }
  return {account,booking:''}
}

// Editable recurring EMI settings, separate from lending/borrowing agreements.
export function loanFields(data,a){
  const plan=a?.emi
  const mode=plan?emiBalanceMode(a):'manual'
  const active=data.assets.filter(b=>['Bank','Cash'].includes(b.kind)&&!b.inactive&&b.currency===a?.currency)
  const account=active.some(b=>b.id===plan?.account)?plan.account:[...(plan?.history||[])].reverse().find(h=>active.some(b=>b.id===h.account))?.account||''
  const field=(key,label,value,attrs)=>`<label>${label}<input name="${key}" value="${esc(value)}" ${attrs}></label>`
  return `<section id="loanFields" class="stack loanSettings" hidden aria-label="Loan repayment settings">
    ${a?.value>0&&plan?.due?`<button type="button" class="secondary" data-act="emi" data-id="${esc(a.id)}">${plan.due>today()?'Pay early or settle':'Confirm EMI payment'}</button>`:''}
    ${plan?'<input type="hidden" name="emiEnabled" value="on">':'<label class="check"><input type="checkbox" name="emiEnabled"> Track monthly EMI</label>'}
    <div id="emiSettings" class="stack" ${plan?'':'hidden'}>
      <h3>EMI settings</h3>
      <div class="pair">${field('emiAmount','Monthly EMI',plan?.amount??'','type="number" inputmode="decimal" step="0.01" min="0.01" placeholder="0.00"')}
      ${field('emiLeft','Remaining installments',plan?.left??'','type="number" inputmode="numeric" step="1" min="1" max="1200" placeholder="0"')}</div>
      ${field('emiDue','Next EMI date',plan?.due??'','type="date" min="1900-01-01"')}
      <label>Paying account<select name="emiAccount">${options([['','Choose when confirming'],...active.map(b=>[b.id,b.name+' · '+b.currency])],account)}</select></label>
      <label>Balance calculation<select name="emiBalanceMode">${options([
        ['scheduled','Remaining scheduled payments'],
        ['principal','Principal with reducing-balance rate'],
        ['manual','Verified statement balance']
      ],mode)}</select></label>
      <small id="emiModeHint" role="status">${mode==='scheduled'?'Tracks the total remaining instalment payments, not the bank’s principal or early settlement amount.':mode==='principal'?'Estimated principal balance using your annual reducing-balance rate.':'Use the bank statement balance when payment allocation is not known.'}</small>
      <div id="emiRateField" ${mode==='principal'?'':'hidden'}>
        ${field('emiInterestRate','Annual interest / profit rate (%)',plan?.interestRate??'','type="number" step="0.0001" inputmode="decimal" min="0" max="100" placeholder="e.g. 5.5"')}
      </div>
    </div>
  </section>`
}

export function loanConfirmBalance(a){
  const mode=emiBalanceMode(a),manual=mode==='manual'
  const estimate=emiOutstanding(a,installment(a))
  const heading=mode==='scheduled'?'Estimated remaining payments after EMI':'Estimated outstanding principal after EMI'
  return `<div class="stack emiBalance">
    ${manual?'':`<div class="emiBalanceCard"><small>${heading}</small><strong id="emiBalancePreview" role="status">${estimate==null?'Not available':esc(a.currency)+' '+money(estimate,a.currency)}</strong></div>
    <label class="check"><input type="checkbox" name="emiOverride"> Use statement balance instead</label>`}
    <label id="emiValueField" ${manual?'':'hidden'}>${mode==='scheduled'?'Remaining scheduled payments from statement':'Outstanding principal from statement'} (${esc(a.currency)})
      <input name="value" type="number" inputmode="decimal" step="0.01" min="0" max="${Math.max(0,Number((a.value-.01).toFixed(2)))}" placeholder="0.00" ${manual?'required':'disabled'} aria-describedby="emiPrincipalHint">
    </label>
    <small id="emiPrincipalHint" role="status">${manual?'Enter the statement balance, or edit loan settings to enable automatic calculation.':mode==='scheduled'?'This tracks payments remaining, including any scheduled profit or interest.':'This is an estimate; use the statement balance if different.'}</small>
  </div>`
}
// Scheduled loan confirmations and their ledger postings have a shared history.
export function emiHistory(data,a){
  if(!a?.emi)return ''
  const history=a.emi.history||[]
  const known=history.filter(h=>h.transactionId&&(a.emi.receipts?.[h.transactionId]?.mode||emiBalanceMode(a))!=='scheduled')
  const sum=key=>known.reduce((total,h)=>total+Math.round(h[key]*100),0)
  const reduced=sum('before')-sum('after')
  const charges=known.reduce((total,h)=>total+Math.max(0,Math.round(h.amount*100)-Math.round(h.before*100)+Math.round(h.after*100)),0)
  const rebates=reduced+charges-sum('amount')
  const breakdown=known.length?'<small>Linked principal-based payments · Principal reduction '+a.currency+' '+money(reduced/100,a.currency)+' · Interest, profit or fees '+a.currency+' '+money(charges/100,a.currency)+
    (rebates?' · Settlement rebate '+a.currency+' '+money(rebates/100,a.currency):'')+'</small>':''
  const status=a.value&&a.emi.due?(a.emi.partDue?'Partial EMI remaining ':'Monthly EMI ' )+a.currency+' '+money(installment(a),a.currency)+' · Next '+a.emi.due+' · '+a.emi.left+' remaining':'No scheduled balance'
  return `<p>${esc(status)}</p>${breakdown}${history.length?`<section class="loanHistory" aria-label="EMI payment history"><h3>EMI payment history</h3>${[...history].reverse().map(h=>{
    const account=data.assets.find(b=>b.id===h.account)
    return `<div class="line"><div><b>${h.purpose==='extra'?'Extra payment':h.purpose==='partial'?'Partial EMI':h.purpose==='settlement'?'Settlement':'EMI'} · ${esc(h.due)}</b><small>Confirmed ${esc(h.confirmed)}</small>
      ${h.transactionId?`<small>${esc(h.date)} · ${a.currency} ${money(h.amount,a.currency)} · ${esc(account?.name||'Linked account')}</small>`:'<small>Expense not linked · loan already updated</small>'}</div>
      <button type="button" class="textbtn" data-act="${h.transactionId?'emiDetails':'emiExpense'}" data-id="${esc(h.transactionId||a.id)}" data-due="${esc(h.due)}">${h.transactionId?'View transaction':'Record expense'}</button></div>`
  }).join('')}</section>`:''}`
}
export function emiDetailsBody(data,t){
  const loan=data.assets.find(a=>a.id===t.emiLoanId)
  const account=data.assets.find(a=>a.id===t.assetId)
  const entry=loan?.emi?.history?.find(h=>h.transactionId===t.id)
  const receipt=loan?.emi?.receipts?.[t.id]
  const reduction=entry?Math.round(entry.before*100)-Math.round(entry.after*100):0
  const charges=Math.round(t.amount*100)-reduction
  const breakdown=entry&&(receipt?.mode||emiBalanceMode(loan))!=='scheduled'?
    `<small>${receipt?.automatic&&entry.purpose!=='settlement'?'Estimated principal reduction':'Principal reduction'} · ${esc(t.currency)} ${money(reduction/100,t.currency)} · ${charges<0?'Settlement rebate':'Interest, profit or fees'} ${esc(t.currency)} ${money(Math.abs(charges)/100,t.currency)}</small>`:''
  return `<div class="stack"><b>${esc(t.title)}</b><p>${esc(t.date)} · ${esc(t.currency)} ${money(t.amount,t.currency)} · ${esc(account?.name||'No account')}</p>
    <small>Loan · ${esc(loan?.name||'EMI')} · Scheduled ${esc(t.emiDue)}</small>
    ${entry?`<small>Loan balance after payment · ${esc(t.currency)} ${money(entry.after,t.currency)}</small>`:''}
    ${breakdown}
    ${entry&&loan.emi.history.at(-1)===entry?`<button type="button" class="primary" data-act="editEmi" data-id="${esc(t.id)}">Edit payment</button>
      <button type="button" class="danger" data-act="reverseEmi" data-id="${esc(t.id)}">Reverse payment</button>`:'<small>Correct newer payments first to preserve subsequent balances and interest.</small>'}
    <button type="button" class="secondary" data-act="close">Close</button></div>`
}
// Recently confirmed instalments from older versions may have no expense
// record. Surface a single repair per loan without making the user find its
// history or presenting a confirmed payment as still due.
function emiExpenseAttention(assets){
  return assets.flatMap(a=>{
    const missing=(a.emi?.history||[]).filter(h=>!h.transactionId).sort((x,y)=>y.due.localeCompare(x.due))
    if(!missing.length)return []
    const h=missing[0]
    return [`<button type="button" class="callout" data-act="emiExpense" data-id="${esc(a.id)}" data-due="${esc(h.due)}">${i('card')} ${esc(a.name)} · ${missing.length===1?'Confirmed EMI '+esc(h.due):missing.length+' confirmed EMIs'} · Record missing expense ${i('right')}</button>`]
  }).join('')
}
function investingPanel(s,t,fmt){
  const values={paid:0,redeemed:0,realized:0}
  let unknown=0
  for(const code of s.fx?currencies:[s.currency]){
    const part=investmentTotals(s.data,code,s.month)
    for(const k in values)values[k]+=convert(s,part[k],code)
    unknown+=part.unknown
  }
  const surplus=remaining(t)-values.paid+values.redeemed
  const rate=n=>s.mask?'••':t.income>0?(100*n/t.income).toFixed(1)+'%':'—'
  const link=(type,label,v)=>`<button data-tab="flow" data-target="entries" data-filter="${type}" class="dashLine"><span>${label}</span><b>${fmt(v)}</b>${i('right',16)}</button>`
  return `<section class="card investmentSummary"><div class="line"><h2>Investments</h2><small>${monthName(s.month)} · ${s.currency}</small></div>
    ${link('investment','Contributions',values.paid)}
    ${link('redemption','Redemptions',values.redeemed)}
    ${link('redemption','Realised gain / loss',values.realized)}
    ${unknown?'<small>Excludes sales with unknown cost.</small>':''}
    ${link('','Monthly surplus',surplus)}
    <div class="line"><small>Savings rate · ${rate(t.income-t.expense)}</small><small>Investment rate · ${rate(values.paid)}</small></div>
    <small>Surplus = Remaining − contributions + redemptions. Remaining is monthly cash flow before investments. Use Budget until payday for spendable cash.</small>
    ${s.fx?'<small>Past months use the displayed exchange rates from '+esc(s.fx.date)+'.</small>':''}</section>`
}
function overview(s,t,assets,fmt){
  const month=monthName(s.month)
  const spending=new Map(),due=[]
  for(const tx of transactions(s)){
    if(tx.date>today()||cashFlowType(tx)!=='expense')continue
    spending.set(tx.category,(spending.get(tx.category)||0)+convert(s,tx.type==='refund'?-tx.amount:tx.amount,tx.currency))
  }
  const categories=[...spending].sort((a,b)=>b[1]-a[1])
  const reminder=(tab,target,id,label,plan='')=>due.push(`<button class="dashLine" data-tab="${tab}" data-target="${target}" data-id="${esc(id)}" data-plan="${plan}"><span>${esc(label)}</span>${i('right',16)}</button>`)
  const now=today()
  for(const a of s.data.assets){
    if(!s.fx&&a.currency!==s.currency&&a.kind!=='Fund')continue
    if(a.emi?.due&&a.value>0&&a.emi.due<=now)reminder('assets','emi',a.id,a.name+' · EMI due '+a.emi.due+' · '+s.currency+' '+fmt(convert(s,installment(a),a.currency)))
    if(a.agreement&&a.value>0&&a.agreement.due<=now)reminder('flow','agreement',a.id,a.name+' · '+(a.kind==='Loan'?'Pay':'Collect')+' · '+a.agreement.due)
    for(const [k,title] of [['maturity','Matures'],['nextPremium','Premium due'],['expected','Collect']]){
      const date=a.position?.[k]
      if(date&&(a.value>0||k==='nextPremium')&&Date.parse(date)-Date.parse(now)<=30*86400000){
        due.push(`<button class="dashLine" data-act="asset" data-id="${esc(a.id)}"><span>${esc(a.name)} · ${title} ${esc(date)}</span>${i('right',16)}</button>`)
      }
    }
    if(a.kind==='Fund')for(const [j,p] of (a.sips||[]).entries()){
      if(sipDue(p))reminder('assets','sip',a.id,a.name+' · SIP due '+p.due+' · '+a.currency+' '+(s.mask?'••••':money(p.amount,a.currency)),j)
      else if(sipNeedsSetup(p))reminder('assets','sipSetup',a.id,a.name+' · Set SIP payment reminder',j)
    }
  }
  const n=s.data.reviews.length
  if(n)reminder('flow','reviews','',n+' Gmail '+(n===1?'alert needs':'alerts need')+' review')
  const crore=s.currency==='INR',unit=crore?'Cr':'M',unitName=crore?'crore':'million',prefix=crore?'₹':s.currency
  const compact=value=>{
    const ratio=value/(crore?1e7:1e6)
    return new Intl.NumberFormat('en-GB',{minimumFractionDigits:2,maximumFractionDigits:ratio&&Math.abs(ratio)<.01?9:2}).format(ratio)
  }
  const tile=(title,value,tab,detail,target)=>`<button class="card dashTile" data-tab="${tab}" data-target="${target}" aria-label="${title} · ${s.currency} ${s.mask?'amount hidden':compact(value)+' '+unitName} · ${detail}"><span>${title} ${i('right',17)}</span><strong>${s.mask?'••••':prefix+' '+compact(value)+' '+unit}</strong><small>${detail}</small></button>`
  return `<div class="dashTiles">
    ${tile('Total assets',t.assets,'assets','Current','balances')}
    ${tile('Liabilities',t.liabilities,'assets','Current','debts')}
    </div>
    ${monthlyTotals(s,t,fmt)}
    ${emiExpenseAttention(assets)}
    ${upcomingPanel(s,fmt,true)}
    ${insights(s,today(),fmt,esc,money)}
    <div class="grid lower overview"><div class="dashStack">
      ${trend(s,fmt)}${investingPanel(s,t,fmt)}
      <section class="card"><div class="line"><h2>Spending by category</h2><button class="textbtn" data-tab="flow" data-filter="expense" data-target="entries">View all ${i('right',16)}</button></div>
      <small>${month} · ${s.currency}</small>
      ${categories.slice(0,6).map(([name,v])=>`<button class="dashLine spend" data-tab="flow" data-filter="expense" data-category="${esc(name)}" data-target="entries"><span>${esc(name)}</span><b>${fmt(v)}</b>${i('right',16)}<span class="spendBar" style="width:${s.mask||t.expense<=0?0:Math.min(100,Math.max(0,100*v/t.expense))}%"></span></button>`).join('')||'<p>No expenses recorded for this month.</p>'}</section>
    </div><div class="dashStack">
      ${due.length?'<section class="card"><h2>Needs attention</h2>'+due.join('')+'</section>':''}
      ${allocation(s,assets,fmt)}
      <section class="card"><div class="line"><h2>Lending &amp; Borrowing</h2><small>${s.currency} · Current</small></div>
      ${['Other','Loan'].map((kind,j)=>{
        const value=assets.filter(a=>a.agreement&&a.kind===kind).reduce((n,a)=>n+convert(s,a.value,a.currency),0)
        return `<button class="dashLine" data-tab="flow" data-target="finance" data-side="${j}"><span>${j?'Money borrowed':'Money lent'} · Outstanding</span><b>${fmt(value)}</b>${i('right',16)}</button>`
      }).join('')}</section>
    </div></div>`
}
function trend(s,fmt){
  const periods=Array.from({length:6},(_,j)=>shift(s.month,j-5))
  const stats=periods.map(m=>summary(s,m))
  const max=Math.max(...stats.flatMap(t=>[t.income,t.expense]))
  return `<section class="card cash"><div class="line"><h2>Income &amp; expense trend</h2><small>6 months · ${s.currency}</small></div>
    <div class="metrics"><button data-tab="flow" data-target="entries" data-filter="income"><small><span class="dot"></span>Income</small></button>
    <button data-tab="flow" data-target="entries" data-filter="expense"><small><span class="dot orange"></span>Expenses</small></button></div>
    <div class="graph">${periods.map((m,j)=>`<button data-tab="flow" data-target="entries" data-act="period" data-month="${m}" aria-label="${monthName(m)}, income ${fmt(stats[j].income)}, expenses ${fmt(stats[j].expense)}" title="${monthName(m)} · +${fmt(stats[j].income)} / −${fmt(stats[j].expense)}">
      <span class="bars">${['income','expense'].map(k=>`<span style="height:${s.mask||max<=0?0:Math.max(0,100*stats[j][k]/max)}%"></span>`).join('')}</span>${monthName(m,'short')}</button>`).join('')}
      ${!max||s.mask?`<span class="emptyGraph">${s.mask?'Amounts hidden':'No activity in this period'}</span>`:''}
    </div></section>`
}
function allocation(s,assets,fmt){
  const groups=new Map()
  let count=0
  for(const a of assets){
    const v=convert(s,balance(s.data,a),a.currency)*(['Loan','Credit card'].includes(a.kind)?-1:1)
    if(v>0){const kind=groupKind(s,a);groups.set(kind,(groups.get(kind)||0)+v);count++}
  }
  const colors=['#157864','#ebb06c','#a294df','#6eb0d2','#abc567','#ee8c7e','#5b8099','#90785f','#7da589','#caa9bc','#9b8475','#3f8c9a','#8cab7e','#d49c93']
  const total=[...groups.values()].reduce((a,b)=>a+b,0)
  let cursor=0
  const list=[...groups.entries()].sort((a,b)=>b[1]-a[1])
  const grad=list.map(([,v],j)=>{const start=cursor;cursor+=v/total*100;return colors[j%colors.length]+' '+start+'% '+cursor+'%'}).join(',')
  return `<section class="card allocation"><div class="line"><h2>Asset mix</h2>${s.tab==='home'?'<button class="textbtn" data-tab="assets" data-target="balances">View all '+i('right',16)+'</button>':tool('asset','Add asset','plus')}</div><div class="mix">
    <button data-tab="assets" data-target="balances" class="ring" aria-label="View assets · ${count} positive balance${count===1?'':'s'}" style="background:${grad&&!s.mask?'conic-gradient('+grad+')':'#e9eeeb'}"><span><b>${count}</b><small>${count===1?'Asset':'Assets'}</small></span></button>
    <div class="legend">${list.length?list.map(([name,v],j)=>`<button data-tab="assets" data-target="group" data-group="${esc(name)}" title="${fmt(v)}" aria-label="${esc(name)} · ${s.mask?'amount hidden':((v/total*100).toFixed(1)+' percent · '+s.currency+' '+fmt(v))}"><span class="dot" style="background:${colors[j%colors.length]}"></span>${esc(name)}<b>${s.mask?'••':(v/total*100).toFixed(1)+'%'}</b></button>`).join(''):`<p>Add a bank account, deposit or investment to see your mix.</p><button class="textbtn" data-tab="assets">View assets ${i('right',16)}</button>`}</div>
    </div></section>`
}
function monthlyTotals(s,t){
  const total=(type,label,color,icon,value)=>`<button data-tab="flow" data-target="entries" ${type?'data-filter="'+type+'"':'class="remaining'+(!s.mask&&value<0?' deficit':'')+'"'}>
    <span class="symbol ${color}">${i(icon,18)}</span><span>${label}</span>
    <strong><small>${s.currency}</small> ${s.mask?'••••':money(value,s.currency)}</strong></button>`
  return `<section class="card monthlyTotals withRemaining" aria-label="${monthName(s.month)} totals">
    ${total('income','Total income','mint','down',t.income)}
    ${total('expense','Total expenses','peach','up',t.expense)}
    ${total('','Remaining','lilac','wallet',remaining(t))}
  </section>`
}
function principalMovements(s,t,fmt){
  const rows=[
    ['lend','Money lent','−'],
    ['collect','Principal recovered','+'],
    ['borrow','Money borrowed','+'],
    ['repay','Principal repaid','−']
  ].filter(([key])=>t[key])
  if(!rows.length)return ''
  return `<section class="card principalMovements" style="margin-bottom:var(--gap)">
    <div class="line" style="flex-wrap:wrap"><h2>Loan principal movements</h2><small>${monthName(s.month)} · ${s.currency}</small></div>
    ${rows.map(([key,label,sign])=>`<button class="dashLine" data-tab="flow" data-target="entries" data-filter="${key}"><span>${label}</span><b>${sign}${fmt(t[key])}</b>${i('right',16)}</button>`).join('')}
    <small>Lending &amp; Borrowing principal affects Remaining, not income or expenses. Scheduled bank EMI payments are expenses.</small>
  </section>`
}
function quickEntry(){
  return `<div class="quickEntry" role="group" aria-label="Quick transaction entry">
    <button type="button" class="secondary" data-act="expense"><span class="symbol peach">${i('up',18)}</span>Add expense</button>
    <button type="button" class="secondary" data-act="income"><span class="symbol mint">${i('down',18)}</span>Add income</button>
  </div>`
}
function imports(s){
  const mail=s.mail
  const problem=mail?.unavailable||mail?.lastError
  const mode=mail?.unavailable?'Unavailable':mail?.lastError?'Check sync':
    !mail?.connected?'Connect':typeof mail.auto!=='boolean'?'Connected':mail.auto?'Auto-save':'Review only'
  const detail=problem?'Check Gmail sync':!mail?.connected?'Connect bank alerts':
    mode+' · '+(mail.hasMore?'Catching up':mail.automaticScans?'Every 15 min':'Scan manually')
  const cards=[
    ['sms','Paste SMS','Bank or credit card alert','Bank alert','mint'],
    ['image','Scan image','Paste or upload a receipt','Receipt','lilac'],
    ['trades','Import trades','Screenshot, SMS or manual','Shares','mint'],
    ['mail','Gmail sync',detail,mode,problem?'peach':mail?.connected?'mint':'peach']
  ]
  return `<div class="imports">${cards.map(([a,title,sub,short,color])=>
    `<button class="card" data-act="${a}"><span class="symbol ${color}">${i(a==='trades'?'chart':a,22)}</span><span class="grow"><b>${title}</b><small class="detail">${sub}</small><small class="compact">${short}</small></span>${i('right',18)}</button>`
  ).join('')}</div>`
}
export const transactions=s=>s.data.transactions.filter(x=>x.date.startsWith(s.month)&&(s.fx||x.currency===s.currency)).sort((a,b)=>b.date.localeCompare(a.date))
export function filtered(s){
  const q=s.q.trim().toLowerCase()
  const list=s.detailFilter?.from||s.detailFilter?.to?s.data.transactions.filter(t=>s.fx||t.currency===s.currency).sort((a,b)=>b.date.localeCompare(a.date)):transactions(s)
  return reportRows(s,list).filter(t=>(!s.category||t.category===s.category)&&(!s.filter||s.filter==='transfer'&&t.transferId||s.filter==='scheduled'&&t.date>today()||s.filter===(['income','expense'].includes(s.filter)?cashFlowType(t):t.type))&&[t.title,t.category,t.source,t.typeId&&masterName(s.data,'types',t.typeId),t.methodId&&masterName(s.data,'methods',t.methodId),s.data.assets.find(a=>a.id===t.assetId)?.name].join(' ').toLowerCase().includes(q))
}
function assetPage(s,t){
  const filter=assetFilter(s)
  return assetSearch(s,filter)+`<div id="assetResults">${assetResults(s,filter,t)}</div>`
}
export function assetResults(s,filter,t){
  const assets=filter.items.filter(a=>s.fx||a.currency===s.currency)
  const fmt=n=>s.mask?'••••':displayMoney(s,n)
  const n=s.data.reviews.length
  const results=filter.active&&!assets.length
    ?`<p class="empty" role="status">${filter.matches.length?'No matching assets in '+esc(s.currency)+'. Check the display currency or refresh rates.':'No matching categories. Try another name or clear the filter.'}</p>`
    :assetRows(s,assets,filter.active)
  if(!filter.active)t??=summary(s,s.month)
  const stats=filter.active?[]:[['Total assets',t.assets],['Liabilities',t.liabilities],['Net worth',t.net]]
  return `
    ${emiExpenseAttention(assets)}
    ${assets.filter(a=>a.emi?.due&&a.value>0&&a.emi.due<=today()).map(a=>`<button class="callout" data-act="emi" data-id="${esc(a.id)}">${i('card')} ${esc(a.name)} · EMI due ${a.emi.due} · ${s.currency} ${fmt(convert(s,installment(a),a.currency))} · Confirm payment ${i('right')}</button>`).join('')}
    ${filter.items.filter(a=>a.kind==='Fund').flatMap(a=>(a.sips||[]).map((p,j)=>{
      if(sipDue(p))return `<button class="callout" data-act="sip" data-id="${esc(a.id)}" data-plan="${j}">${i('chart')} ${esc(a.name)} · SIP due ${esc(p.due)} · ${esc(a.currency)} ${s.mask?'••••':money(p.amount,a.currency)} · Confirm payment ${i('right')}</button>`
      if(sipNeedsSetup(p))return `<button class="callout" data-act="sipSetup" data-id="${esc(a.id)}" data-plan="${j}">${i('chart')} ${esc(a.name)} · Set SIP payment reminder ${i('right')}</button>`
      return ''
    })).join('')}
    ${!filter.active&&n?`<button class="callout" data-act="reviews">${i('mail')}${n} Gmail ${n===1?'alert needs':'alerts need'} review ${i('right')}</button>`:''}
    ${filter.active?'':`<div class="card stats">${stats.map(([label,v])=>`<div><small>${label} · ${s.currency}</small><strong>${fmt(v)}</strong></div>`).join('')}</div>`}
    <div class="${filter.active?'filteredAssets':'grid lower'}"><section class="card"><div class="line"><h2>Assets &amp; liabilities</h2>${s.currency==='INR'?`<button class="textbtn" data-act="precision">${s.exactRupees?'Show lakhs':'Show exact ₹'}</button>`:'<small>'+s.currency+'</small>'}</div><button class="textbtn" data-act="categories">${i('assets',16)}Manage categories</button>${results}</section>${filter.active?'':allocation(s,assets,fmt)}</div>`
}
export function screen(s){
  const t=summary(s,s.month),assets=s.data.assets.filter(a=>s.fx||a.currency===s.currency)
  const fmt=n=>s.mask?'••••':displayMoney(s,n)
  const here=s.tab,home=here==='home',asset=here==='assets',n=s.data.reviews.length
  const tab=nav.find(l=>l[0]===here)
  return `<header><div class="wrap head">${brand}<nav aria-label="Main navigation">${nav.map(([id,title,short])=>`<button data-tab="${id}" ${here===id?'aria-current="page"':''}>${i(id)}<span class="wide">${title}</span><span class="mobile">${short}</span></button>`).join('')}</nav>
    <div class="line actions"><select aria-label="Currency" id="currency">${options(currencies,s.currency)}</select>${tool('refresh','Refresh')}${tool('mask',s.mask?'Show amounts':'Hide amounts',s.mask?'hidden':'eye')}<button type="button" aria-label="Help & user guide" title="Help & user guide" data-act="help" class="helpLaunch"><span aria-hidden="true">?</span><b>Help</b></button><button aria-label="Settings" title="Settings" data-act="profile" class="avatar" style="font-size:23px">⚙︎</button></div></div></header>
    <main class="wrap">${!s.fx&&[...s.data.assets,...s.data.transactions].some(x=>x.currency!==s.currency)?`<p class="warn" role="status">${s.loadingFx?"Loading exchange rates":"Rates unavailable. Refresh to retry"} · Only ${s.currency} records included.</p>`:""}<div class="title"><h1>${tab[1]}</h1><div class="line">
    ${asset?'<button class="secondary" data-act="trades">'+i('chart',18)+'Import trades</button><button class="secondary" data-act="image">'+i('image',18)+'Scan asset</button>':`<div class="month">${tool('prev','Previous month','left')}<span>${monthName(s.month)}</span>${tool('next','Next month','right')}</div>`}${home?'':addButton(asset)}</div></div>
    ${home?overview(s,t,assets,fmt):asset?assetPage(s,t):
    `${quickEntry()}
    ${imports(s)}
    ${monthlyTotals(s,t,fmt)}
    ${emiExpenseAttention(assets)}
    ${n?`<button class="callout" data-act="reviews">${i('mail')}${n} Gmail ${n===1?'alert needs':'alerts need'} review ${i('right')}</button>`:''}
    <div class="flowColumns">${upcomingPanel(s,fmt)}
    <section class="card entries"><div class="line"><h2>Transactions</h2><div class="line"><button class="textbtn" data-act="sipReview" aria-label="Review SIP expenses · All months"><span class="wide">Review SIP expenses · All months</span><span class="mobile">Review SIPs</span></button></div></div><div class="line filters"><label>${i('search',18)}<input type="search" placeholder="Search entries" id="search" value="${esc(s.q)}" aria-label="Search transactions"></label>
      <select id="filter" aria-label="Type">${options([['','All types'],['income','Income'],['expense','Expenses'],['investment','Investments'],['redemption','Investment Redemptions'],['lend','Money lent'],['borrow','Money borrowed'],['collect','Principal received'],['repay','Principal paid'],['transfer','Transfers'],['scheduled','Scheduled']],s.filter)}</select></div>
      <div class="line reportTools"><button class="textbtn" data-act="reporting">Filters &amp; reports</button><button class="textbtn" data-act="journal">Import history</button></div>
      ${s.detailFilter?`<button class="textbtn" data-act="resetReports">Clear filters · ${esc(s.detailFilter.from||s.detailFilter.to?(s.detailFilter.from||'Start')+' – '+(s.detailFilter.to||'Latest'):s.month)} ×</button>`:''}
      ${s.category?`<button class="textbtn" data-act="clearCategory">Clear category · ${esc(s.category)} ×</button>`:''}<div id="results">${rows(s,filtered(s))}</div></section></div>${financePanel(s,assets,fmt)}`}
    ${!asset?principalMovements(s,t,fmt):''}
    <footer>${i('lock',14)} Private workspace <span>·</span> ${s.currency} ${s.fx?`· ${s.cachedFx?"Cached rates":"Rates"} ${esc(s.fx.date)} · <a href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">ExchangeRate-API</a>`:"only"} <span>·</span><button class="textbtn" data-act="install">Install app</button></footer></main>`
}


function editPosting(t){
  return `<button type="button" class="textbtn" data-act="editFinance" data-id="${esc(t.id)}" aria-label="Edit ${esc(t.title)} on ${esc(t.date)}">Edit</button>`
}

export function agreementBody(data,a){
  const g=a.agreement,borrow=a.kind==='Loan'
  const action=(mode,title)=>`<button type="button" class="secondary" data-act="${mode}" data-id="${esc(a.id)}">${title}</button>`
  const history=data.transactions.filter(t=>t.agreementId===a.id).sort((x,y)=>y.date.localeCompare(x.date))
  return `<div class="stack">
    <div class="line agreementSummary">
      <div><p>${borrow?'Amount borrowed':'Amount lent'} ${a.currency} ${money(g.original,a.currency)}</p>
        <small>Due ${esc(g.due)}${g.rate==null?'':' · '+esc(g.rate)+'% p.a.'}</small>
        <b>${a.value?'Outstanding '+a.currency+' '+money(a.value,a.currency):'Closed'}</b>
      </div>${action('editAgreement','Edit loan')}
    </div>
    ${g.instalment?'<small>Monthly principal · '+a.currency+' '+money(g.instalment,a.currency)+'</small>':''}
    ${!a.value?action('lateInterest','Record late interest'):`<div class="agreementActions">${borrow?action('repay','Make repayment'):action('collect','Receive repayment')+action('loss','Write off')}</div>`}
    ${history.length?`<section class="loanHistory"><h3>History</h3>${history.map(t=>{
      const mode=financeMode(t),account=data.assets.find(b=>b.id===t.assetId)
      return `<div class="line">
        <div><b>${esc(t.category)} · ${money(t.amount,a.currency)}</b>
          <small>${esc(t.date)}${account?' · '+esc(account.name):''}</small>
          ${t.note?'<small>'+esc(t.note)+'</small>':''}
          ${t.file?`<a download="${esc(t.file.name)}" href="${esc(t.file.data)}">Download attachment</a>`:''}
        </div>
        ${mode&&!['lend','borrow'].includes(mode)?editPosting(t):''}
      </div>`
    }).join('')}</section>`:'<small>This opening balance has no transaction history.</small>'}
  </div>`
}

function financePanel(s,assets,fmt){
  const all=assets.filter(a=>a.agreement)
  const overdue=a=>a.value&&a.agreement.due<today()
  const groups=['Other','Loan'].map((kind,j)=>{
    const items=all.filter(a=>a.kind===kind)
    if(!items.length)return ''
    const sum=fn=>fmt(items.reduce((n,a)=>n+convert(s,fn(a),a.currency),0))
    return `<details class="assetGroup" data-side="${j}" data-kind="finance-${j}"><summary class="row"><span class="grow"><b>${j?'Money borrowed':'Money lent'} · ${s.currency}</b><small>Total ${sum(a=>a.agreement.original)} · ${j?'Repaid':'Received'} ${sum(a=>s.data.transactions.filter(t=>t.agreementId===a.id&&t.type===(j?'repay':'collect')).reduce((v,t)=>v+t.amount,0))} · Overdue ${sum(a=>overdue(a)?a.value:0)}</small></span><strong>${sum(a=>a.value)}</strong>${i('right',16)}</summary>${rows(s,items,true)}</details>`
  }).join('')
  return `<section class="card" id="finance" style="margin:16px 0"><div class="line" style="flex-wrap:wrap"><h2>Lending &amp; Borrowing</h2><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="secondary" data-act="lend">${esc(masterName(s.data,'types','lend'))}</button><button class="secondary" data-act="borrow">${esc(masterName(s.data,'types','borrow'))}</button></div></div>
  <small>${all.length?'Outstanding principal · Select a record to view history or record a repayment.':'Loan principal is separate from income and expenses. Interest is included in income or expenses.'}</small>
  ${all.filter(a=>a.value&&a.agreement.due<=today()).map(a=>`<button class="callout" data-act="agreement" data-id="${a.id}">${esc(a.name)} · ${overdue(a)?'Overdue':'Due today'} · ${a.agreement.due} · ${a.kind==='Loan'?'Make':'Receive'} repayment</button>`).join('')}${groups}</section>`
}


export const budgetDate=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})

// Payment dates follow Dubai today, even when a different ledger month is selected.
function upcomingPanel(s,fmt,preview=false){
  const now=today(),schedule=upcomingPayments(s.data,s.currency,now,s.fx)
  const {rows,cards,total}=schedule
  const overdue=rows.some(r=>r.due<now)
  const labels={EMIs:'EMI',SIPs:'SIP',Borrowed:'Loan repayment',Other:'Bill',Cards:'Card balance','Card statements':'Card statement'}
  const native=r=>esc(r.currency)+' '+(s.mask?'••••':money(r.amount,r.currency))
  function payment(r){
    const asset=s.data.assets.find(a=>a.id===r.id)
    const late=r.due&&r.due<now&&!r.estimated
    const info=[r.balanceKind==='other'?'Other card balance':r.balanceKind==='statementFuture'?'Statement beyond 30 days':labels[r.kind]]
    if(r.balanceKind==='unknown')info.push(r.estimated?'Estimated payment day':'Statement not recorded')
    else if(r.estimated)info.push('Estimated')
    if(late)info.push('Overdue')
    else if(!r.due&&r.balanceKind!=='other'&&r.balanceKind!=='unknown')info.push('Due date not set')
    else if(r.due===now)info.push('Today')
    if(r.minimumRemaining>0)info.push('Minimum remaining '+esc(r.currency)+' '+(s.mask?'••••':money(r.minimumRemaining,r.currency)))
    if(r.count>1)info.push(r.count+' payments')
    let dest=''
    if(r.kind==='Other')dest='data-act="commitments"'
    else if(r.kind==='Borrowed')dest='data-act="agreement" data-id="'+esc(r.id)+'"'
    else if(asset){
      if(r.kind==='Card statements'||r.kind==='Cards'){
        if(r.resolvedDue){
          dest='data-act="reviewCardReminder" data-id="'+esc(r.id)+'" data-due="'+esc(r.resolvedDue)+'"'
          info.push('Reminder resolved')
        }else{
          dest='data-act="'+(asset.inactive?'cardSettings':'payCard')+'" data-id="'+esc(r.id)+'"'
          if(!asset.inactive)info.push('Pay card')
        }
      }else if(r.kind==='EMIs'&&asset.emi?.due===r.due&&r.due<=now){
        dest='data-act="emi" data-id="'+esc(r.id)+'"'
        info.push(r.count>1?'Confirm next payment':'Confirm payment')
      }else if(r.kind==='SIPs'&&asset.sips?.[r.plan]?.due===r.due&&r.due<=now){
        dest='data-act="sip" data-id="'+esc(r.id)+'" data-plan="'+r.plan+'"'
        info.push(r.count>1?'Confirm next payment':'Confirm payment')
      }else if(s.fx||r.currency===s.currency)dest='data-tab="assets" data-target="group" data-group="'+esc(groupKind(s,asset))+'"'
    }
    const tag=dest?'button':'div'
    const date=r.due?`<time datetime="${r.due}" aria-label="${budgetDate(r.due)}" title="${budgetDate(r.due)}"><b>${r.due.slice(-2)}</b>${monthName(r.due.slice(0,7),'short')}</time>`:i('card',20)
    return `<${tag} class="paymentRow${late?' late':''}" ${dest}>
      <span class="paymentDate">${date}</span>
      <span class="paymentName">${esc(r.name)}<small>${info.join(' · ')}</small></span>
      <span class="paymentAmount">${r.value==null?native(r):s.currency+' '+fmt(r.value)}${r.value!=null&&r.currency!==s.currency?'<small>'+native(r)+'</small>':''}</span>
    </${tag}>`
  }
  const more=rows.length-3
  return `<section class="card upcoming${preview?' paymentPreview':''}">
    <div class="line"><h2>Upcoming payments</h2>${preview?
      '<button class="textbtn" data-tab="flow" data-target="upcoming">View all '+i('right',15)+'</button>':
      '<button class="textbtn" data-act="commitments">Other commitments '+i('right',15)+'</button>'}</div>
    <div class="paymentTotal"><small>Next 30 days${overdue?' + overdue':''}</small>${total==null?'<small>Rates unavailable</small>':'<strong>'+s.currency+' '+fmt(total)+'</strong>'}</div>
    <div class="paymentList">${rows.slice(0,3).map(payment).join('')||'<p>No payments scheduled in the next 30 days.</p>'}</div>
    ${!preview&&more>0?`<details class="paymentMore"><summary>${more} more payment${more===1?'':'s'}</summary>${rows.slice(3).map(payment).join('')}</details>`:''}
    ${cards.filter(r=>r.estimated&&r.due&&r.due<=schedule.through&&(!r.billingDate||r.billingDate<=now)).map(r=>
      `<button type="button" class="callout cardReminder" data-act="reviewCardReminder" data-id="${esc(r.id)}" data-due="${esc(r.due)}">${i('card')}<span>${esc(r.name)}<small>Estimated date · ${esc(budgetDate(r.due))}</small>Review reminder</span>${i('right')}</button>`).join('')}
    ${!preview&&cards.length?`<details class="cardBalances"><summary>Credit card balances (${cards.length})</summary>
      <small>Unverified balances, other card spending and statements due after 30 days are shown separately. Only recorded statements due within 30 days or overdue enter the scheduled total.</small>
      ${cards.map(payment).join('')}</details>`:''}
  </section>`
}
