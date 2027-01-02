import {tradeForms} from './trade-ui.mjs'
import {tradeMatches} from './trades.mjs'
import {openFeature,sendReminder} from './feature-ui.mjs'
import {candidates,suggestCategory,billFor} from './operations.mjs'
import {movementForms} from './movement-ui.mjs'
import {principalDue} from './ledger.mjs'
import {profileEditor,readDetails,duplicateAsset,sipAccounts} from './position-forms.mjs'
import {profileType,profiles,reverseTrade} from './positions.mjs'
import {drafts,matchDraft} from './asset-scan.mjs'
import {investmentAsset,sipHint,sipChoices,catalog,defaultMethodId,masterName,installment,emiBalanceMode,emiOutstanding,emiBeforePayment,emiEligible,emiCandidates,emiDuplicateMatches,cardPaymentCandidates,cardPaymentDuplicateMatches,cardPaymentReviewSide,cardStatement,cardReminder,sameDayCardPayments,monthlyDate,balance,kinds,currencies,matchAsset,warningsFor,apply,financeMode,sipDue,isSip,isDeposit,transactionGroups,categoriesFor,findCategory} from './ledger.mjs'
import {entryAccounts,initialAccount,methodChoices,bindEntry,syncEntryTitle} from './entry.mjs'
import {budgetDate,esc,agreementBody,options,login,screen,rows,filtered,assetFilter,assetResults,assetChoices,tool,today,shift,money,sipDetails,nextSip,navDetails,depositDetails,emiHistory,emiDetailsBody,loanFields,loanConfirmBalance,emiBookingDefaults} from './views.mjs'
import {icon} from './icons.mjs'
import {parseAlert,parseCardStatement} from './parse.mjs'
import {readImage} from './ocr.mjs'
import {DEFAULT_TAB,shortcutFromQuery,dispatchShortcut} from './launch.mjs'

const $=selector=>document.querySelector(selector)
const root=$('#root'),sheet=$('#sheet'),inside=$('#inside'),toast=$('#toast')
const query=new URLSearchParams(location.search)
let pendingShortcut=query.has('login')?'':shortcutFromQuery(query)
const s={tab:DEFAULT_TAB,month:today().slice(0,7),currency:'AED',q:'',filter:'',data:null,mail:null,mask:false}
let busy=false,installEvent,noticeTimer,formSubmit,modalSerial=0,sessionEpoch=0,modalReturnFocus=null
const sessionChannel=typeof BroadcastChannel==='function'?new BroadcastChannel('wealthwise-session-v2'):null
const id=()=>crypto.randomUUID()
function notify(message){
  clearTimeout(noticeTimer)
  toast.hidden=true
  const notice=sheet.open?$('#dialogNotice')||toast:toast
  notice.textContent=message;notice.hidden=false
  noticeTimer=setTimeout(()=>notice.hidden=true,5200)
}
function signedOut(reason=''){
  sessionEpoch++;modalSerial++;formSubmit=null
  modalReturnFocus=null
  s.assetCategory='';s.assetQuery='';s.savedAssetCategory=''
  s.detailFilter=null;s.data=null;s.mail=null;s.email=null;s.accountId=null;s.revision=null;s.q='';s.category='';s.filter='';s.tab=DEFAULT_TAB;s.mask=false
  clearTimeout(noticeTimer);toast.hidden=true;toast.textContent=''
  sheet.close();inside.replaceChildren()
  root.innerHTML=login(reason,pendingShortcut)
}
if(sessionChannel)sessionChannel.onmessage=({data})=>{
  if(data?.signedOut||(s.accountId&&(data?.accountId?s.accountId!==data.accountId:!!data?.email))){
    pendingShortcut=''
    signedOut('Your account changed in another tab. Sign in to continue.')
  }
}
async function api(name,payload){
  let response
  const epoch=sessionEpoch,accountId=s.accountId
  const headers={...(accountId?{'X-WealthWise-Account':accountId}:{}),...(payload?{'Content-Type':'application/json'}:{})}
  try{
    response=await fetch('/api/'+name,{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(30000),headers,
      ...(payload?{method:'POST',body:JSON.stringify(payload)}:{})})
  }catch{throw new Error('Connection unavailable. Reconnect and refresh to check the latest balance.')}
  if(epoch!==sessionEpoch)throw Object.assign(new Error('The session changed.'),{status:401})
  if(response.status===401){
    signedOut()
    throw Object.assign(new Error('Sign in to continue.'),{status:401})
  }
  const result=await response.json().catch(()=>null)
  if(epoch!==sessionEpoch)throw Object.assign(new Error('The session changed.'),{status:401})
  if(response.status===409&&result?.error==='Your sign-in changed. Refresh before trying again.'){
    signedOut('Your account changed. Sign in to continue.')
    throw Object.assign(new Error('The session changed.'),{status:401})
  }
  if(response.ok&&['ledger','nav'].includes(name)&&(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result?.accountId||'')||(accountId&&result.accountId!==accountId))){
    signedOut('Your account changed. Sign in to continue.')
    throw Object.assign(new Error('The session changed.'),{status:401})
  }
  if(!response.ok||!result)throw Object.assign(new Error(result?.error || 'Could not reach WealthWise. Try again.'),{status:response.status})
  return result
}
// Replacing a rendered view must not lose the user's keyboard focus, including
// on background FX or Gmail status refreshes. Match controls by their action,
// not by translated labels, whose amount/status text can change on refresh.
function rootFocus(){
  const el=document.activeElement
  if(!el||!root.contains(el))return null
  const key=el.id?{id:el.id}:Object.fromEntries(Object.entries(el.dataset||{}))
  const range=typeof el.selectionStart==='number'?[el.selectionStart,el.selectionEnd,el.selectionDirection]:null
  return {el,key,tag:el.tagName,range}
}
function restoreRootFocus(ref,fallback=false){
  if(sheet.open||!s.data)return
  let el=ref?.el
  if(!el?.isConnected){
    el=ref&&Object.keys(ref.key).length?Array.from(root.querySelectorAll(ref.tag.toLowerCase())).find(candidate=>
      candidate.getClientRects().length&&Object.entries(ref.key).every(([key,value])=>key==='id'&&ref.el.id?candidate.id===value:candidate.dataset[key]===value)):null
  }
  if(!el&&fallback){
    el=root.querySelector('main h1')
    el?.setAttribute('tabindex','-1')
  }
  if(el?.getClientRects().length){
    el.focus({preventScroll:true})
    if(ref?.range&&typeof el.setSelectionRange==='function')el.setSelectionRange(...ref.range)
  }
}
// Store a category identifier only. Searches and asset details stay in memory.
const assetPreferenceKey=()=>'ww-asset-category:'+s.accountId
function restoreAssetFilter(){
  s.assetQuery=''
  s.savedAssetCategory=''
  try{s.savedAssetCategory=localStorage.getItem(assetPreferenceKey())||''}catch{}
  s.assetCategory=s.savedAssetCategory
}
function updateAssetFilter(key,query=''){
  s.assetQuery=query
  s.assetCategory=key
  const filter=assetFilter(s)
  if(filter.selected||!query.trim()){
    s.assetCategory=s.savedAssetCategory=filter.selected
    try{
      if(filter.selected)localStorage.setItem(assetPreferenceKey(),filter.selected)
      else localStorage.removeItem(assetPreferenceKey())
    }catch{notify('This browser cannot save the category for your next visit.')}
  }
  // Keep the search field mounted, including its caret and mobile keyboard.
  if(!query)$('#assetCategorySearch').value=''
  $('#assetCategorySelect').innerHTML=assetChoices(filter)
  $('[data-act="clearAssetFilter"]').hidden=!filter.active
  $('#assetResults').innerHTML=assetResults(s,filter)
}
function draw(){
  if(!s.data)return
  const focused=rootFocus()
  const expanded=new Set([...root.querySelectorAll('.assetGroup[open]')].map(el=>el.dataset.kind))
  root.innerHTML=screen(s)
  for(const el of root.querySelectorAll('.assetGroup'))if(expanded.has(el.dataset.kind))el.open=true
  restoreRootFocus(focused)
}
function modal(title,html,onSubmit){
  if(!sheet.open)modalReturnFocus=rootFocus()
  modalSerial++;formSubmit=onSubmit
  inside.innerHTML=`<div class="line dialogtitle"><h2 id="heading" tabindex="-1">${esc(title)}</h2>${tool('close','Close')}</div>
    <div id="error" class="warn" hidden role="alert" tabindex="-1"></div><p id="dialogNotice" class="dialogNotice" hidden role="status" aria-live="polite"></p>${html}`
  if(!sheet.open)sheet.showModal()
  sheet.scrollTop=0
  // Long forms start at their title instead of jumping down to an input and
  // opening the phone keyboard before the user can read the instructions.
  $('#heading')?.focus({preventScroll:true})
}
sheet.addEventListener('close',()=>{if(!sheet.open){
  const focused=modalReturnFocus;modalReturnFocus=null
  inside.replaceChildren();formSubmit=null;modalSerial++
  restoreRootFocus(focused,true)
}})
sheet.addEventListener('cancel',e=>{if(busy)e.preventDefault()})
async function run(fn,submitter=null){
  if(busy)return
  busy=true;document.body.classList.add('busy')
  const original=submitter?.textContent
  const wasDisabled=submitter?.disabled
  const wasOpen=sheet.open
  if(wasOpen)sheet.setAttribute('aria-busy','true')
  if(submitter){
    submitter.disabled=true
    submitter.textContent='Please wait…'
  }
  if($('#error'))$('#error').hidden=true
  try{await fn()}catch(e){
    if(e.status===401)return
    if(sheet.open&&$('#error')){
      const box=$('#error');box.hidden=false;box.textContent=e.message;sheet.scrollTop=0
      if(e.status===409)box.insertAdjacentHTML('beforeend',' <button data-act="refresh" class="textbtn">Reload latest</button>')
      box.focus({preventScroll:true})
    }else notify(e.message)
  }finally{
    busy=false;document.body.classList.remove('busy')
    sheet.removeAttribute('aria-busy')
    if(submitter?.isConnected){
      submitter.disabled=wasDisabled
      submitter.textContent=original
      // A local validation step may focus a warning or a field instead.
      if(document.activeElement===document.body&&sheet.open)submitter.focus({preventScroll:true})
    }
  }
}
function validFx(fx){
  return /^\d{4}-\d\d-\d\d$/.test(fx?.date)&&currencies.every(c=>Number.isFinite(fx.rates?.[c])&&fx.rates[c]>0)
}
try{
  const preferred=localStorage.getItem('ww-display')
  if(currencies.includes(preferred))s.currency=preferred
  const fx=JSON.parse(localStorage.getItem('ww-fx'))
  if(validFx(fx)){s.fx=fx;s.cachedFx=true}
}catch{}
async function refreshFx(){
  s.loadingFx=true
  try{
    const response=await fetch('/api/rates',{signal:AbortSignal.timeout(9000)})
    const fx=await response.json()
    if(!response.ok||!validFx(fx))throw Error()
    s.fx=fx;s.cachedFx=false
    try{localStorage.setItem('ww-fx',JSON.stringify(fx))}catch{}
  }catch{s.cachedFx=true}
  finally{s.loadingFx=false;draw()}
}
async function reload(){
  const row=await api('ledger')
  const first=!s.accountId
  Object.assign(s,row)
  if(first)restoreAssetFilter()
  // Include email to tell legacy tabs to clear themselves too. Current tabs compare account IDs.
  if(first&&row.data.preferredCurrency)s.currency=row.data.preferredCurrency
  if(first)sessionChannel?.postMessage({accountId:s.accountId,email:s.email})
  void sendReminder(s)
  void refreshFx()
  draw()
  try{s.mail=await api('gmail',{action:'status'});draw()}catch(e){
    if(e.status!==401){s.mail={unavailable:true};draw();notify('Gmail settings are temporarily unavailable.')}
  }
}
async function resume(){
  if(!s.accountId||document.hidden||busy)return
  if(!sheet.open)return run(reload)
  try{
    const latest=await api('ledger')
    if(sheet.open&&latest.revision!==s.revision)notify('New changes arrived. Reopen this form after refreshing before you save.')
  }catch(e){if(e.status!==401)notify('Offline or unavailable. Reconnect before saving.')}
}
document.addEventListener('visibilitychange',()=>void resume())
window.addEventListener('pageshow',e=>{if(e.persisted)void resume()})
async function save(action){
  apply(s.data,action)
  const row=await api('ledger',{revision:s.revision,action})
  Object.assign(s,row)
  if(s.assetCategory&&s.assetQuery)s.assetQuery=''
  if(['invest','moveSips','transfer','refund','finance','cardPayment'].includes(action.op))s.detailFilter=null
  if(action.op==='importTrades'){
    const latest=s.data.transactions.filter(t=>t.trade?.batch===action.id).map(t=>t.date).sort().at(-1)
    if(latest)s.month=latest.slice(0,7)
    s.detailFilter=null;s.filter='';s.q='';s.category=''
    if(!s.fx)s.currency=action.currency
  }
  if(action.op==='invest'||action.op==='moveSips'){
    if(action.date)s.month=action.date.slice(0,7)
    s.filter=action.type||'investment';s.category='';s.q=''
  }
  if(action.item||action.op==='editFinance'||action.op==='bookBill'){
    s.detailFilter=null
    const date=action.item?.date||action.date
    if(date)s.month=date.slice(0,7)
    s.q='';s.category='';s.filter=''
  }
  if(['emi','emiExpense','editEmi'].includes(action.op)){
    s.detailFilter=null
    s.tab='flow';s.month=action.payment.date.slice(0,7);s.filter='expense';s.q='';s.category=''
    const loan=s.data.assets.find(a=>a.id===action.id)
    if(!s.fx&&loan)s.currency=loan.currency
  }
  if(['transfer','refund','finance'].includes(action.op)){
    s.tab='flow';s.month=action.date.slice(0,7);s.filter='';s.category='';s.q=''
  }
  if(action.op==='cardPayment'){
    s.tab='flow';s.month=action.date.slice(0,7);s.filter='';s.q='';s.category=''
    const card=s.data.assets.find(a=>a.id===action.card)
    if(!s.fx&&card)s.currency=card.currency
  }
  // A reviewer can work through a queue without reopening it after every alert.
  const reviewing=action.op==='cardSettings'&&action.reviewId||action.op==='dismiss'||action.op==='transaction'&&action.reviewId||action.op==='invest'&&action.review||action.op==='cardPayment'&&action.reviewIds?.length
  if(reviewing){draw();reviewList()}
  else{sheet.close();draw()}
  if(['emi','emiExpense'].includes(action.op)){
    const active=s.data.assets.find(a=>a.id===action.id)
    if(action.op==='emi'&&active?.emi?.partDue)return notify('Partial payment recorded. The remaining instalment is still due.')
    if(action.purpose==='extra')return notify('Additional payment recorded. The next EMI date is unchanged.')
    if(action.purpose==='settlement')return notify('Settlement recorded. Loan closed.')
    const expense=action.payment.existing?'linked':'recorded'
    return notify(action.op==='emi'?'EMI confirmed · expense '+expense+' · loan updated.':'EMI expense '+expense+' · loan unchanged.')
  }
  if(action.op==='importTrades')return notify(action.rows.length+(action.rows.length===1?' trade':' trades')+' saved. Holdings and settlement account updated.')
  if(action.op==='editEmi')return notify('EMI payment corrected. Bank balance and loan updated.')
  if(action.op==='reverseEmi')return notify('Payment reversed. Previous loan balance and schedule restored.')
  if(action.op==='cardPayment')return notify(action.matchId?'Existing card payment matched · no duplicate transfer.':action.editId?'Card payment corrected · balances updated.':'Card payment recorded · balances updated.')
  if(action.op==='removeCardPayment')return notify('Card payment removed · both balance effects reversed.')
  if(['restartSip','undoMissedSip','renewDeposit'].includes(action.op))return notify(action.op==='renewDeposit'?'Deposit renewed.':'SIP schedule updated.')
  if(['stockAction','missSip','editInvestment','reverseInvestment'].includes(action.op))return notify(({stockAction:'Share quantity and average cost adjusted.',missSip:'Missed instalment saved. No debit recorded.',editInvestment:'Investment corrected.',reverseInvestment:'Investment reversed.'})[action.op])
  if(action.op==='refund')return notify('Refund saved · spending updated.')
  if(['removeTransfer','removeRefund','removeFinance'].includes(action.op))return notify('Posting reversed · balances updated.')
  if(action.op==='cardReminder')return notify(action.reason==='reopen'?'Reminder reopened.':'Reminder resolved for this cycle. No payment added.')
  if(action.op==='cardSettings')return notify('Card settings saved.')
  if(['bookBill','unlinkBill','bulkCategory','mergeCategory','matchAlert','restoreAlert','resolveMismatch','limitCategory','paydaySetup'].includes(action.op))return notify(({
    bookBill:'Payment linked and schedule updated.',unlinkBill:'Due date reopened. Transaction retained.',matchAlert:'Alert matched to existing entry.',restoreAlert:'Alert returned to review.',resolveMismatch:'Discrepancy marked resolved.'
  })[action.op]||'Changes saved.')
  if(action.op.startsWith('budget'))return notify('Commitments updated. No transaction was added.')
  if(action.op==='editFinance')return notify('Changes saved. Balances updated.')
  notify(action.op==='invest'?'Investment and account updated.':action.op==='moveSips'?action.ids.length+' expenses moved in place.':action.op==='undoSip'?'Expense restored.':action.op==='transfer'?'Transfer recorded.':action.op==='preference'?'Preference saved.':action.op==='finance'?'Lending & Borrowing updated.':action.op==='assetCategory'?'Category saved. Choose it under Type when adding or editing an asset.':action.op==='sip'?'SIP payment confirmed. Fund and schedule updated.':action.op==='sipSetup'?'SIP reminder saved.':action.op==='snapshot'?'Assets saved.':action.op==='asset'?'Asset saved.':action.op==='transaction'?'Transaction saved.':action.op==='dismiss'?'Alert dismissed.':'Entry removed.')
}
const select=(key,label,list,value)=>`<label>${label}<select name="${key}">${options(list,value)}</select></label>`
const input=(key,label,value='',extra='')=>`<label>${label}<input name="${key}" value="${esc(value)}" ${extra}></label>`
const amount='type="number" inputmode="decimal" step="0.01" required placeholder="0.00"'
const btn=(text,act='',kind='primary')=>`<button class="${kind}" ${act?'type="button" data-act="'+act+'"':'type="submit"'}>${text}</button>`
const erase=(act,key,title)=>`<button type="button" data-act="${act}" data-id="${key}" class="danger">${title}</button>`
// Card repayments are recorded, not initiated at the bank. The preview is
// derived from the selected accounts and the exact entries being reconciled.
const cardMoney=(n,a)=>a.currency+' '+money(n,a.currency)
const isPayingAccount=a=>a&&['Bank','Cash'].includes(a.kind)&&!a.inactive
const getAsset=key=>s.data.assets.find(a=>a.id===key)
const trades=tradeForms({s,modal,select,input,btn,id,save})
const {transferForm,refundForm,financeMatches,checkDraft}=movementForms({s,modal,select,input,btn,amount,id,save,getAsset,erase,cardPaymentForm})
function cardPair(key){
  const t=s.data.transactions.find(t=>t.id===key||t.transferId===key)
  if(!t?.transferId)return null
  const out=s.data.transactions.find(x=>x.transferId===t.transferId&&x.type==='transferOut')
  const incoming=s.data.transactions.find(x=>x.transferId===t.transferId&&x.type==='transferIn')
  const card=getAsset(incoming?.assetId),bank=getAsset(out?.assetId)
  return out&&incoming&&card?.kind==='Credit card'&&bank&&['Bank','Cash'].includes(bank.kind)?{out,incoming,card,bank}:null
}
function cardPayer(a,preferred=''){
  const active=s.data.assets.filter(b=>isPayingAccount(b)&&b.currency===a?.currency)
  const found=x=>active.some(b=>b.id===x)
  if(found(preferred))return preferred
  if(found(a?.payingAccount))return a.payingAccount
  const recent=s.data.transactions.filter(t=>t.type==='transferIn'&&t.assetId===a?.id&&t.transferId)
    .sort((x,y)=>y.date.localeCompare(x.date)).map(t=>cardPair(t.id)?.bank.id).find(found)
  return recent||(active.length===1?active[0].id:'')
}
function cardHint(t,kind){
  const key=kind==='Credit card'?t?.cardPaymentCardLast4:t?.cardPaymentBankLast4
  const known=getAsset(t?.assetId)
  if(known&&(kind==='Credit card'?known.kind===kind:isPayingAccount(known))&&known.currency===t?.currency)return known.id
  const last=key||((kind==='Credit card'?t?.cardPaymentSide==='card'||t?.type==='income':t?.cardPaymentSide==='bank'||t?.type==='expense')?t?.last4:null)
  const matches=s.data.assets.filter(a=>!a.inactive&&a.currency===t?.currency&&(kind==='Credit card'?a.kind===kind:isPayingAccount(a))&&last&&(a.last4===last||a.debitLast4===last))
  return matches.length===1?matches[0].id:''
}
function reviewCardBill(bill){
  const cards=s.data.assets.filter(a=>a.kind==='Credit card'&&bill.currency===a.currency&&
    (!bill.last4||a.last4===bill.last4)&&(!bill.assetId||bill.assetId===a.id))
  if(cards.length===1&&(bill.assetId||bill.last4))return cardSettingsForm(cards[0],bill)
  modal('Review credit card statement',`<form>
    <b>${esc(bill.currency)} ${money(bill.amount,bill.currency)} · Due ${esc(bill.due)}</b>
    ${cards.length?select('card','Confirm credit card',[['','Select card'],...cards.map(a=>[a.id,a.name])],'')+btn('Review statement'):
      '<small>Add the matching card with its currency and last four digits in Assets first.</small>'}
    ${bill.id?erase('dismiss',bill.id,'Dismiss alert')+btn('Back to alerts','reviews','secondary'):btn('Cancel','close','secondary')}
  </form>`,f=>cardSettingsForm(cards.find(a=>a.id===f.card),bill))
}
function cardReminderForm(a,due){
  const reminder=cardReminder(s.data,a,today())
  if(!reminder||reminder.due!==due)throw Error('This estimate has changed. Refresh to see the latest reminder.')
  const {date,reason,payments}=reminder
  const fmt=n=>esc(a.currency)+' '+(s.mask?'••••':money(n,a.currency))
  const choice=(value,label,kind='secondary')=>`<button type="button" class="${kind}" data-act="resolveCardReminder" data-id="${esc(a.id)}" data-date="${esc(date)}" data-due="${esc(due)}" data-reason="${value}">${label}</button>`
  modal('Card reminder',`<div class="stack">
    <div><b>${esc(a.name)}</b><small>Estimated payment day ${esc(budgetDate(due))}</small></div>
    <div class="reminderSummary">
      <small>Current card balance</small><strong>${fmt(balance(s.data,a))}</strong>
      <small>This balance may include new purchases. The date comes from your card settings. No billed amount is saved for this cycle.</small>
    </div>
    ${payments.length?`<div><b>Recorded payments</b>${payments.map(({incoming,from})=>
      `<div class="cardPaymentItem"><span>${esc(budgetDate(incoming.date))}<small>${esc(from.name)}</small></span><span>${fmt(incoming.amount)}</span></div>`).join('')}</div>`:
      '<small>No card payments recorded for this cycle.</small>'}
    ${reason?`<b>Reminder resolved · ${reason==='paid'?'Already paid':'Nothing due'}</b>${choice('reopen','Reopen reminder')}`:
      `<small>Check your bank statement first. If the full bill is settled or nothing is due, clear just this reminder. Your transactions and balances stay the same.</small>
      ${choice('paid','Already paid','primary')}${choice('nothingDue','Nothing due')}`}
    <button type="button" class="textbtn" data-act="verifyCardBill" data-id="${esc(a.id)}">Enter statement amount</button>
  </div>`)
}
function cardSettingsForm(a,bill=null,verify=false){
  if(a?.kind!=='Credit card')throw Error('Choose a credit card.')
  const reminder=!bill&&!verify&&cardReminder(s.data,a,today())
  const stmt=bill||a.statement
  const payers=s.data.assets.filter(b=>isPayingAccount(b)&&b.currency===a.currency)
  const cycle=()=>{
    const form=$('#cardSettings'),e=form.elements
    const b=Number(e.billing.value),p=Number(e.payment.value)
    if(b>=1&&b<=31){
      let date=monthlyDate(today(),b,0)
      if(date>today())date=monthlyDate(today(),b,-1)
      if(e.statementDate.value!==date){
        e.statementAmount.value=''
        e.statementMinimum.value=''
      }
      e.statementDate.value=date
      if(p>=1&&p<=31){
        let due=monthlyDate(date,p,0)
        if(due<=date)due=monthlyDate(date,p,1)
        e.statementDue.value=due
      }
      sameDay()
    }
  }
  modal(bill?'Review credit card statement':'Edit credit card',`<form id="cardSettings">
    ${bill?'<small>Verify the card, amount and dates. Saving a statement records no transfer or expense.</small>':''}
    <b>${esc(a.name)}</b><small>Current outstanding · ${s.mask?'••••':esc(cardMoney(balance(s.data,a),a))}</small>
    ${reminder?`<button type="button" class="secondary" data-act="reviewCardReminder" data-id="${esc(a.id)}" data-due="${esc(reminder.due)}">${reminder.reason?'Review resolved reminder':'Review reminder'} · ${esc(budgetDate(reminder.due))}</button>`:''}
    <div class="pair">${input('billing','Monthly billing date (day)',a.info?.billing??'','type="number" min="1" max="31" step="1" inputmode="numeric" placeholder="e.g. 15"')}${input('payment','Monthly payment date (day)',a.info?.payment??'','type="number" min="1" max="31" step="1" inputmode="numeric" placeholder="e.g. 5"')}</div>
    <small>These dates repeat monthly; a shorter month uses its last day.</small>
    ${select('account','Preferred paying account',[['','Choose when paying'],...payers.map(b=>[b.id,b.name])],a.payingAccount||'')}
    <label class="check"><input type="checkbox" name="track" ${stmt?'checked':''}> Track latest billed statement amount</label>
    <section id="statementFields" class="stack" ${stmt?'':'hidden'}>
      <div class="pair">${input('statementDate','Statement date',stmt?.date??'','type="date" min="1900-01-01" max="'+today()+'"')}${input('statementDue','Statement due date',stmt?.due??'','type="date" min="1900-01-01"')}</div>
      <button type="button" class="textbtn" id="latestCardCycle">Use latest billing cycle</button>
      ${input('statementAmount','Billed amount ('+a.currency+')',stmt?.amount??'',amount.replace('required','')+' min="0"')}
      ${input('statementMinimum','Minimum due (optional)',stmt?.minimum??'',amount.replace('required','')+' min="0"')}
      <small>Enter the billed amount. Payments made after the statement date reduce it automatically. Each new date adds a statement to history.</small>
      <div id="statementSameDay" class="stack" hidden></div>
    </section>
    ${btn(bill?'Save verified statement':'Save card settings')}
    ${bill?.id?erase('dismiss',bill.id,'Dismiss alert'):''}
    <button type="button" class="secondary" data-act="asset" data-id="${esc(a.id)}">Edit account details</button>
  </form>`,async f=>{
    const num=k=>f[k]?.trim()?Number(f[k]):null
    const track=$('#cardSettings').elements.track.checked
    if(track&&(!f.statementDate||!f.statementDue||f.statementAmount===''||f.statementAmount==null))throw Error('Enter the statement date, due date and billed amount.')
    if(bill&&!track)throw Error('Verify the statement or dismiss this alert.')
    const sameDay=[...$('#statementSameDay').querySelectorAll('input')].filter(el=>el.checked).map(el=>el.value)
    if(track&&a.statement&&a.statement.date===f.statementDate&&a.statement.amount!==num('statementAmount')&&
        !confirm('Replace the current statement amount for this date?'))return
    await save({op:'cardSettings',id:a.id,account:f.account||null,billing:num('billing'),payment:num('payment'),...(bill?.id?{reviewId:bill.id}:{}),
      statement:track?{date:f.statementDate,due:f.statementDue,amount:num('statementAmount'),minimum:num('statementMinimum'),sameDay}:null})
  })
  const e=$('#cardSettings').elements
  function sameDay(){
    const node=$('#statementSameDay'),date=e.statementDate.value
    const pairs=sameDayCardPayments(s.data,a,date)
    const saved=(a.statements||[a.statement]).find(t=>t?.date===date)?.sameDay||[]
    node.hidden=!pairs.length
    node.innerHTML=pairs.length?'<small>Select only payments made after the statement was issued that day.</small>'+pairs.map(p=>
      `<label class="check"><input type="checkbox" value="${esc(p.id)}" ${saved.includes(p.id)?'checked':''}> ${esc(p.from.name)} · ${esc(cardMoney(p.incoming.amount,a))}</label>`).join(''):''
  }
  e.statementDate.onchange=sameDay
  sameDay()
  function toggle(){
    $('#statementFields').hidden=!e.track.checked
    for(const k of ['statementDate','statementDue','statementAmount','statementMinimum']){
      e[k].disabled=!e.track.checked;e[k].required=e.track.checked&&k!=='statementMinimum'
    }
    if(e.track.checked&&!e.statementDate.value)cycle()
  }
  if(verify){
    const r=cardReminder(s.data,a,today())
    if(r){
      e.track.checked=true
      e.statementDate.value=r.date||''
      e.statementDue.value=r.due
      e.statementAmount.value=e.statementMinimum.value=''
      sameDay()
    }
  }
  e.track.onchange=toggle
  $('#latestCardCycle').onclick=cycle
  e.billing.onchange=e.payment.onchange=()=>{if(e.track.checked&&!stmt)cycle()}
  toggle()
}
function cardPaymentForm(a,context={}){
  const {draft={},review=false,posted=false,editId,from:providedFrom}=context
  const original=editId?cardPair(editId):null
  if(editId&&!original)throw Error('Refresh to see the latest card payment.')
  if(original)a=original.card
  const cards=s.data.assets.filter(c=>c.kind==='Credit card'&&(!c.inactive||c.id===original?.card.id)&&(!draft.currency||draft.currency===c.currency||c.id===a?.id))
  if(!cards.length)return modal('Credit card payment','<p>Add a credit card in the payment currency first.</p>'+(review?btn('Back to alerts','reviews','secondary')+erase('dismiss',draft.id,'Dismiss alert'):btn('Close','close','secondary')))
  const hinted=cardHint(draft,'Credit card')
  if(!a)a=cards.find(c=>c.id===hinted)||(cards.length===1?cards[0]:null)
  if(a&&!cards.some(c=>c.id===a.id))throw Error('Choose an active credit card in the payment currency.')
  const preferred=original?.bank.id||providedFrom||cardHint(draft,'Bank')
  const suggested=c=>{const statement=c&&cardStatement(s.data,c,today());return statement?.remaining>0?statement.remaining:Math.max(0,c?balance(s.data,c):0)}
  const initialAmount=original?.out.amount??draft.amount??(a?suggested(a):0)
  const initialDate=original?.out.date||draft.date||today()
  const label=t=>t.date+' · '+t.currency+' '+money(t.amount,t.currency)+' · '+t.title+(t.assetId&&getAsset(t.assetId)?' · '+getAsset(t.assetId).name:'')
  modal(original?'Edit card payment':'Confirm credit card payment',`<form id="cardPaymentForm">
    ${draft.source?'<small>Review the imported payment. This is a transfer, not an income or expense.</small>':''}
    ${select('card','Credit card',[['','Select credit card'],...cards.map(c=>[c.id,c.name+' · '+c.currency])],a?.id||'')}
    <small id="cardCurrent" role="status"></small>
    ${select('from','Paying account',[['','Choose bank or cash account']],a?cardPayer(a,preferred):'')}
    <div class="pair">${input('amount','Amount paid',initialAmount||'',amount+' min="0.01"')}${input('date','Payment date',initialDate,'type="date" required min="1900-01-01" max="'+today()+'"')}</div>
    <label class="check" id="paymentAfterBill" hidden><input type="checkbox" name="afterBill" disabled> This payment was made after that day’s statement was issued and should reduce the billed amount.</label>
    <div id="cardExistingField" hidden>${select('matchId','Matching payment',[['','Choose how to record this payment'],['new','Record a separate payment']],'')}</div>
    <div id="cardCandidates" class="stack" hidden>
      <small>Check matching entries before recording another debit or credit.</small>
      <div id="cardBankTx" hidden>${select('bankTx','Bank debit already recorded',[['','Record a new bank debit']],'')}</div>
      <div id="cardCardTx" hidden>${select('cardTx','Card credit already recorded',[['','Record a new card credit']],'')}</div>
    </div>
    <div id="cardAlertFields" class="stack" hidden>
      <small>Link the corresponding Gmail alert(s) so they are not recorded again.</small>
      <div id="cardBankReview" hidden>${select('bankReview','Bank payment alert',[['','None selected']],'')}</div>
      <div id="cardCardReview" hidden>${select('cardReview','Card payment receipt',[['','None selected']],'')}</div>
      <div id="cardUnknownReview" hidden>${select('unknownReview','Other payment alert',[['','None selected']],'')}</div>
    </div>
    <label class="warn check" id="cardDistinct" hidden><input type="checkbox" name="distinct" disabled> I checked the other entries. This is a separate payment, not a duplicate.</label>
    <label class="warn check" id="cardOverpay" hidden><input type="checkbox" name="overpay" disabled> This payment creates or increases a credit balance on the card. Confirm the overpayment.</label>
    <div class="emiBalanceCard"><small>Outstanding after payment</small><strong id="cardAfter" role="status">—</strong><small id="cardBankAfter" role="status"></small></div>
    <small id="cardPaymentNote" role="status">Card payments reduce the outstanding balance; they do not increase monthly expenses.</small>
    ${btn(original?'Save payment correction':'Confirm payment')}${review?btn('Back to alerts','reviews','secondary')+erase('dismiss',draft.id,'Dismiss alert'):btn('Cancel','close','secondary')}
  </form>`,async()=>{
    const e=$('#cardPaymentForm').elements,c=getAsset(e.card.value),bank=getAsset(e.from.value)
    if(!c||!bank)throw Error('Select the credit card and paying account.')
    const amt=Number(e.amount.value),date=e.date.value
    if(!amt||!date)throw Error('Enter the actual amount paid and payment date.')
    const reviewIds=[e.bankReview,e.cardReview,e.unknownReview].filter(el=>!el.disabled&&el.value).map(el=>el.value)
    const match=e.matchId.value&&e.matchId.value!=='new'&&!e.matchId.disabled?e.matchId.value:null
    if(!e.matchId.disabled&&!e.matchId.value)throw Error('Choose the existing payment or confirm a separate payment.')
    if(review&&!reviewIds.includes(draft.id))throw Error('Select this alert in the matching alerts, or dismiss it separately if it is incomplete or unrelated.')
    if(posted&&!match&&![e.bankTx.value,e.cardTx.value].includes(draft.id))throw Error('Select the original entry so its balance effect is not counted twice.')
    if(posted&&match)throw Error('This entry may be an extra debit or credit. Remove the incorrect ordinary entry only after checking your bank and card, then keep the existing transfer.')
    if(match&&!reviewIds.length){sheet.close();return notify('Payment already recorded. No new transfer created.')}
    await save({op:'cardPayment',card:c.id,from:bank.id,amount:amt,date,id:id(),other:id(),
      ...(!e.afterBill.disabled?{afterBill:!!e.afterBill.checked}:{}),
      ...(original?{editId:original.out.transferId}:match?{matchId:match,reviewIds}:{
        ...(e.bankTx.value&&!e.bankTx.disabled?{bankTx:e.bankTx.value}:{}),
        ...(e.cardTx.value&&!e.cardTx.disabled?{cardTx:e.cardTx.value}:{}),...(reviewIds.length?{reviewIds}:{})}),
      ...(e.distinct.checked&&!e.distinct.disabled?{distinct:true}:{}),...(e.overpay.checked&&!e.overpay.disabled?{overpay:true}:{})})
  })
  const form=$('#cardPaymentForm'),e=form.elements
  let prevCard='',automatic=true
  e.card.required=e.from.required=true
  function setOptions(control,items,preferred=''){
    const prior=control.value
    const chosen=items.some(([v])=>v===prior)&&prior?prior:items.some(([v])=>v===preferred)?preferred:''
    control.innerHTML=options(items,chosen)
  }
  const reviewSide=t=>cardPaymentReviewSide(s.data,t)
  function show(id,control,visible){
    $('#'+id).hidden=!visible;control.disabled=!visible
  }
  function refresh({reset=true,cardChanged=false}={}){
    const c=getAsset(e.card.value)
    const date=e.date.value
    if(!c){
      show('paymentAfterBill',e.afterBill,false)
      e.from.innerHTML=options([['','Select card first']],'')
      $('#cardCurrent').textContent='';$('#cardAfter').textContent='—'
      for(const [control,field] of [['matchId','cardExistingField'],['bankTx','cardBankTx'],['cardTx','cardCardTx'],['bankReview','cardBankReview'],['cardReview','cardCardReview'],['unknownReview','cardUnknownReview']])show(field,e[control],false)
      $('#cardCandidates').hidden=$('#cardAlertFields').hidden=true
      $('#cardDistinct').hidden=$('#cardOverpay').hidden=true;e.distinct.disabled=e.overpay.disabled=true
      $('#cardBankAfter').textContent=''
      return
    }
    const current=balance(s.data,c),statement=cardStatement(s.data,c,today())
    if(cardChanged&&c.id!==prevCard&&!draft.amount&&!original)e.amount.value=suggested(c)||''
    const historicalPayingIds=new Set((!original&&Number(e.amount.value)>0&&date?cardPaymentCandidates(s.data,c,date,Number(e.amount.value)).transfers:[]).map(t=>t.assetId))
    const accounts=s.data.assets.filter(b=>(isPayingAccount(b)||b.id===original?.bank.id||(b.inactive&&historicalPayingIds.has(b.id)))&&b.currency===c.currency&&['Bank','Cash'].includes(b.kind))
    const prior=e.from.value
    const preferredAccount=accounts.some(b=>b.id===prior)&&!cardChanged?prior:cardPayer(c,preferred)
    e.from.innerHTML=options([['','Choose bank or cash account'],...accounts.map(b=>[b.id,b.name+(b.inactive?' · inactive (existing payments only)':'')])],original&&c.id===original.card.id&&cardChanged?original.bank.id:preferredAccount)
    const bank=getAsset(e.from.value),paid=Number(e.amount.value)
    $('#cardCurrent').textContent='Current outstanding · '+cardMoney(current,c)+(statement?' · Statement remaining '+cardMoney(statement.remaining,c):'')
    let candidates=paid>0&&date?cardPaymentCandidates(s.data,c,date,paid,bank?.id):{bankTx:[],cardTx:[],reviews:[],transfers:[]}
    const pairs=(original?[]:candidates.transfers).map(t=>[t.transferId,'Already recorded · '+label(t)])
    const linkedHint=(draft.source||review)&&pairs.length===1&&candidates.transfers[0].date===date?pairs[0][0]:''
    setOptions(e.matchId,[['','Choose how to record this payment'],...pairs,['new','Record a separate payment']],pairs.length?linkedHint:'new')
    if(!pairs.length)e.matchId.value='new'
    show('cardExistingField',e.matchId,!original&&pairs.length>0)
    const match=!e.matchId.disabled&&e.matchId.value&&e.matchId.value!=='new'
    if(match){
      const pair=cardPair(e.matchId.value)
      if(pair&&pair.card.id===c.id&&accounts.some(b=>b.id===pair.bank.id)&&e.from.value!==pair.bank.id){
        e.from.value=pair.bank.id
        candidates=cardPaymentCandidates(s.data,c,date,paid,pair.bank.id)
      }
    }
    function defaultPosted(list){return posted&&list.some(t=>t.id===draft.id)?draft.id:''}
    setOptions(e.bankTx,[['','Record new bank debit'],...candidates.bankTx.map(t=>[t.id,label(t)])],defaultPosted(candidates.bankTx))
    setOptions(e.cardTx,[['','Record new card credit'],...candidates.cardTx.map(t=>[t.id,label(t)])],defaultPosted(candidates.cardTx))
    show('cardBankTx',e.bankTx,!original&&!match&&candidates.bankTx.length>0)
    show('cardCardTx',e.cardTx,!original&&!match&&candidates.cardTx.length>0)
    $('#cardCandidates').hidden=e.bankTx.disabled&&e.cardTx.disabled
    for(const [side,name,field] of [['bank','bankReview','cardBankReview'],['card','cardReview','cardCardReview'],['unknown','unknownReview','cardUnknownReview']]){
      const list=original?[]:candidates.reviews.filter(t=>reviewSide(t)===side)
      const exact=list.filter(t=>t.date===date&&t.cardPaymentSide)
      const preferredReview=review&&list.some(t=>t.id===draft.id)?draft.id:automatic&&side!=='unknown'&&exact.length===1?exact[0].id:''
      setOptions(e[name],[['','None selected'],...list.map(t=>[t.id,label(t)])],preferredReview)
      show(field,e[name],list.length>0)
    }
    if(e.unknownReview.value&&!e.unknownReview.disabled){
      // An ambiguous alert cannot stand for a third side of the same payment.
      if(e.bankReview.value||e.cardReview.value){
        if(review&&e.unknownReview.value===draft.id){e.bankReview.value='';e.cardReview.value=''}
        else e.unknownReview.value=''
      }
    }
    $('#cardAlertFields').hidden=e.bankReview.disabled&&e.cardReview.disabled&&e.unknownReview.disabled
    const selectedReviews=[e.bankReview,e.cardReview,e.unknownReview].filter(el=>!el.disabled&&el.value).map(el=>el.value)
    const reuseBank=!e.bankTx.disabled&&e.bankTx.value,reuseCard=!e.cardTx.disabled&&e.cardTx.value
    const postedDate=candidates.cardTx.find(t=>t.id===reuseCard)?.date||
      candidates.reviews.find(t=>t.id===e.cardReview.value&&selectedReviews.includes(t.id))?.date||
      (original?.out.date===date?original.incoming.date:date)
    const billingMatch=!match&&statement&&postedDate===statement.date
    if(billingMatch&&(e.afterBill.disabled||prevCard!==c.id))e.afterBill.checked=!!statement.sameDay?.includes(original?.out.transferId)
    show('paymentAfterBill',e.afterBill,billingMatch)
    const unchanged=original&&original.out.date===date&&original.out.amount===paid&&original.bank.id===e.from.value&&original.card.id===c.id
    const coverage=!match&&!unchanged&&(candidates.transfers.some(t=>t.transferId!==original?.out.transferId)||candidates.bankTx.some(t=>t.id!==reuseBank)||candidates.cardTx.some(t=>t.id!==reuseCard)||candidates.reviews.some(t=>!selectedReviews.includes(t.id)))
    $('#cardDistinct').hidden=!coverage;e.distinct.disabled=!coverage;e.distinct.required=!!coverage
    if(reset)e.distinct.checked=false
    const alreadyCardPosted=!!reuseCard&&candidates.cardTx.some(t=>t.id===reuseCard&&t.assetId===c.id)
    const before=current+(original?.card.id===c.id?original.incoming.amount:0)
    const after=match?current:Math.round((before-(alreadyCardPosted?0:paid))*100)/100
    const increaseCredit=Number.isFinite(after)&&after<Math.min(0,current)
    $('#cardOverpay').hidden=!increaseCredit;e.overpay.disabled=!increaseCredit;e.overpay.required=increaseCredit
    if(reset)e.overpay.checked=false
    $('#cardAfter').textContent=Number.isFinite(after)?after<0?cardMoney(-after,c)+' card credit':cardMoney(after,c):'—'
    const b=getAsset(e.from.value)
    const alreadyBankPosted=!!reuseBank&&candidates.bankTx.some(t=>t.id===reuseBank&&t.assetId===b?.id)
    const bankAfter=b?(balance(s.data,b)+(original?.bank.id===b.id?original.out.amount:0)-(match||alreadyBankPosted?0:paid)):null
    $('#cardBankAfter').textContent=b&&Number.isFinite(bankAfter)?b.name+' balance after · '+cardMoney(bankAfter,b):''
    const submit=form.querySelector('button[type="submit"]')
    submit.textContent=original?'Save payment correction':match?(selectedReviews.length?'Match existing payment':'Already recorded · done'):'Confirm payment'
    $('#cardPaymentNote').textContent=match?'Already recorded. Matching alerts are linked without another bank debit or card credit.':reuseBank||reuseCard?'Existing entries are reclassified as one transfer; duplicate balance effects are avoided.':'Recorded as a transfer; monthly income and expenses do not change.'
    prevCard=c.id;automatic=false
  }
  e.card.onchange=()=>refresh({cardChanged:true})
  e.from.onchange=()=>refresh()
  e.amount.oninput=e.date.onchange=()=>refresh()
  for(const k of ['matchId','bankTx','cardTx','bankReview','cardReview','unknownReview'])e[k].onchange=()=>refresh({reset:true})
  refresh({cardChanged:true})
}

function emiForm(a,historyDue,editId){
  const edit=editId?a.emi.history.find(h=>h.transactionId===editId):null
  const receipt=a.emi?.receipts?.[editId]
  const matching=edit?{...s.data,transactions:s.data.transactions.filter(t=>t.id!==editId)}:s.data
  if(edit)a=emiBeforePayment(a,editId)
  const history=historyDue?(a?.emi?.history||[]).find(h=>h.due===historyDue&&!h.transactionId):null
  if(!a?.emi||(historyDue?!history:!a.emi.due||!a.value))throw Error('Refresh the EMI schedule and history.')
  const due=history?.due||a.emi.due
  const paidDate=edit?.date||(due>today()?today():due)
  const payment=edit?.amount??(history?Math.max(history.before-history.after, Math.min(history.before,a.emi.amount)):installment(a))
  const accounts=s.data.assets.filter(b=>['Bank','Cash'].includes(b.kind)&&b.currency===a.currency&&!b.inactive)
  if(!accounts.length)return modal('EMI payment','<p>Add an active bank or cash account in '+a.currency+' first.</p>'+btn('Close','close','secondary'))
  const accountName=t=>accounts.find(b=>b.id===t.assetId)?.name||'No account linked'
  const compatible=t=>!t.assetId||accounts.some(b=>b.id===t.assetId)
  const defaults=edit?{booking:'new',account:edit.account}:emiBookingDefaults(matching,a,paidDate,Number(payment.toFixed(2)),accounts)
  const mode=emiBalanceMode(a)
  modal(history?'Record past EMI expense':edit?'Edit EMI payment':'Confirm EMI payment',`<form id="emiBooking">
    <b>${esc(a.name)} · Scheduled ${esc(due)}</b>
    <small>${history?'This instalment is already confirmed. Only its expense will be linked or recorded; your loan balance and schedule will not change.':'Current outstanding · '+a.currency+' '+money(a.value,a.currency)}</small>
    ${history?'':select('purpose','Apply payment to',[['regular',due>today()?'Upcoming EMI · pay early':'Scheduled EMI'],['extra','Additional principal payment'],['settlement','Full settlement and close loan']],edit&&['extra','settlement'].includes(edit.purpose)?edit.purpose:'regular')}
    <div class="pair">${input('amount','Amount paid ('+a.currency+')',Number(payment.toFixed(2)),amount+' min="0.01"')}${input('date','Payment date',paidDate,'type="date" required min="1900-01-01" max="'+today()+'"')}</div>
    ${select('account','Paying account',[['','Choose bank or cash account'],...accounts.map(b=>[b.id,b.name+' · '+a.currency])],defaults.account)}
    ${select('booking','Bank transaction',[['','Choose a matching entry'],['new','Record a new debit']],defaults.booking)}
    <small id="emiMatches" role="status"></small>
    <label class="warn check" id="emiDistinct" hidden><input type="checkbox" name="distinct" disabled> I checked the matching entries. This is a separate payment, not a duplicate.</label>
    <small id="emiPreview" role="status"></small>
    ${history?'':loanConfirmBalance(a)}
    ${history?'':'<small id="emiScheduleHint" role="status"></small>'}
    ${btn(history?'Record / link expense':edit?'Save corrected payment':'Confirm EMI and expense')}${btn(history?'Cancel':'Not paid yet','close','secondary')}
  </form>`,async f=>{
    const form=$('#emiBooking'),el=form.elements
    const selected=choice(el.booking.value)
    if(!el.booking.value||el.booking.value!=='new'&&!selected)throw Error('Choose an existing bank entry, a pending alert or a new debit.')
    if(!el.account.value)throw Error('Choose the paying account.')
    const data={transactionId:selected?.existing?selected.item.id:id(),account:el.account.value,date:el.date.value,amount:Number(el.amount.value),existing:!!selected?.existing,
      ...(selected&&!selected.existing?{reviewId:selected.item.id}:{}),...(f.distinct?{distinct:true}:{})}
    const purpose=el.purpose?.value||'regular'
    if(purpose==='settlement'&&!confirm('Confirm your lender has settled the loan. This sets the balance to zero, cancels the remaining schedule and records the actual debit.'))return
    const manual=!history&&purpose!=='settlement'&&(mode==='manual'||el.emiOverride?.checked||emiOutstanding(a,data.amount,purpose)==null)
    if(manual&&(!el.value||el.value.value.trim()===''))throw Error('Enter the outstanding balance from your loan statement.')
    const override=manual?{value:Number(el.value.value)}:{}
    if(edit)return save({op:'editEmi',id:a.id,transactionId:editId,purpose,payment:{account:data.account,date:data.date,amount:data.amount,distinct:!!f.distinct},...override})
    await save({op:history?'emiExpense':'emi',id:a.id,due,payment:data,...(history?{}:{purpose,early:due>today()}),...override})
  })
  const form=$('#emiBooking'),el=form.elements
  el.booking.required=el.account.required=true
  el.booking.setAttribute('aria-describedby','emiMatches emiPreview')
  function choice(key){
    if(key?.startsWith('tx:')){
      const item=s.data.transactions.find(t=>t.id===key.slice(3)&&emiEligible(t)&&compatible(t))
      if(item)return {item,existing:true}
    }
    if(key?.startsWith('review:')){
      const item=s.data.reviews.find(t=>t.id===key.slice(7)&&emiEligible(t)&&compatible(t))
      if(item)return {item,existing:false}
    }
    return null
  }
  function refresh({selectionChanged=false,rerank=false,initial=false,balanceOnly=false,typing=false}={}){
    if(!balanceOnly){
      let key=initial?defaults.booking:el.booking.value
      if(rerank&&!edit){const proposed=emiBookingDefaults(matching,{...a,emi:{...a.emi,account:el.account.value||a.emi.account}},el.date.value,Number(el.amount.value),accounts)
        key=typing&&proposed.booking!=='new'?'':proposed.booking
      }
      let selected=choice(key)
      if((initial||rerank||selectionChanged)&&selected){
        el.date.value=selected.item.date;el.amount.value=selected.item.amount
        if(selected.item.assetId)el.account.value=selected.item.assetId
      }
      const matches=emiCandidates(matching,a,el.date.value,Number(el.amount.value),el.account.value)
      const allMatches=emiCandidates(matching,a,el.date.value,Number(el.amount.value))
      const label=t=>t.date+' · '+money(t.amount,a.currency)+' · '+t.title+' · '+accountName(t)
      const possible=[['','Choose a matching entry'],...allMatches.transactions.filter(t=>emiEligible(t)&&compatible(t)).map(t=>['tx:'+t.id,'Link existing · '+label(t)]),
        ...allMatches.reviews.filter(compatible).map(t=>['review:'+t.id,'Use pending alert · '+label(t)]),['new','Record a new debit']]
      if(!possible.some(([v])=>v===key)){key='';selected=null}
      el.booking.innerHTML=options(possible,key)
      el.amount.disabled=el.date.disabled=!!selected
      el.account.disabled=!!selected?.item.assetId
      const count=matches.transactions.length+matches.reviews.length
      const allCount=allMatches.transactions.length+allMatches.reviews.length
      el.booking.parentElement.hidden=!!edit||!allCount&&key==='new'
      $('#emiMatches').hidden=!allCount
      $('#emiMatches').textContent=allCount?allCount+' possible matching bank entr'+(allCount===1?'y':'ies')+' within 7 days. Reuse the correct one.':''
      const duplicate=key==='new'&&count>0||selected&&!selected.existing&&matches.transactions.length>0||selected?.existing&&!selected.item.assetId&&matches.transactions.some(t=>t.id!==selected.item.id)
      $('#emiDistinct').hidden=!duplicate
      el.distinct.disabled=!duplicate;el.distinct.required=!!duplicate;el.distinct.checked=false
      $('#emiPreview').textContent=edit?'Replaces the existing debit and recalculates this instalment.':selected?.existing?(selected.item.assetId?'Existing expense reused; no second debit.':'Existing expense linked to the selected account; its debit is applied once.'):
        selected?'Pending bank alert will be recorded once.':key==='new'?'New expense and bank/cash debit will be recorded.':'Choose how to record this payment.'
    }
    if(el.value){
      const purpose=el.purpose.value
      const calculated=emiOutstanding(a,Number(el.amount.value),purpose)
      const manual=purpose!=='settlement'&&(mode==='manual'||calculated==null||!!el.emiOverride?.checked)
      const stillDue=Math.round((installment(a)-Number(el.amount.value))*100)/100
      const closes=(manual?el.value.value!==''&&Number(el.value.value)===0:calculated===0)
      $('#emiScheduleHint').textContent=purpose==='settlement'?'Check the final debit from the lender. This closes the loan, including any fee or rebate.':
        purpose==='extra'?'The next EMI stays due. Verify the revised balance and schedule with your lender.':closes?'Final payment · closes the loan.':
        stillDue>0?'Partial payment · '+a.currency+' '+money(stillDue,a.currency)+' still due for '+due+'.':'This completes the instalment for '+due+'.'
      if(el.emiOverride){
        el.emiOverride.disabled=calculated==null||purpose==='settlement'
        el.emiOverride.closest('label').hidden=el.emiOverride.disabled
      }
      const field=$('#emiValueField')
      if(field)field.hidden=!manual
      el.value.disabled=!manual;el.value.required=manual
      const estimate=$('#emiBalancePreview')
      if(estimate){
        estimate.textContent=calculated==null?'Enter the balance from your bank statement.':a.currency+' '+money(calculated,a.currency)
      }
      const entered=el.value.value
      const reduction=Math.round((a.value-Number(entered))*100)/100
      const valid=entered!==''&&Number.isFinite(reduction)&&reduction>0&&Number(entered)>=0&&reduction<=Number(el.amount.value)
      el.value.setCustomValidity(manual&&entered!==''&&!valid?'Enter a lower outstanding balance so that the reduction does not exceed the amount paid.':'')
      $('#emiPrincipalHint').textContent=purpose==='settlement'?'Outstanding after settlement · '+a.currency+' 0.00':purpose==='extra'&&!manual?'Payment applied directly to principal.':manual?(entered===''?'Use your bank statement for this balance.':valid?
        (mode==='scheduled'?'Outstanding reduced by: ':'Principal repaid: ')+a.currency+' '+money(reduction,a.currency)+' · Other payment portion: '+a.currency+' '+money(Math.round((Number(el.amount.value)-reduction)*100)/100,a.currency):
        'Check the outstanding balance: reduction cannot exceed the amount paid.'):(mode==='scheduled'?'Includes scheduled profit or interest; not the bank’s principal or early settlement amount.':'Estimated using the annual reducing-balance rate. Use the bank statement if different.')
    }
  }
  if(edit&&(!receipt?.automatic||mode==='manual')&&el.value){
    el.value.value=edit.after
    if(el.emiOverride)el.emiOverride.checked=true
  }
  if(el.purpose)el.purpose.onchange=()=>{
    if(!edit){
      el.amount.value=el.purpose.value==='regular'?installment(a):''
      el.date.value=el.purpose.value==='regular'?paidDate:today()
      el.booking.value='new'
      el.value.value=''
    }
    if(el.emiOverride)el.emiOverride.checked=false
    refresh({rerank:true})
  }
  el.booking.onchange=()=>refresh({selectionChanged:true})
  el.date.onchange=el.amount.onchange=()=>refresh({rerank:true})
  el.amount.oninput=()=>refresh({rerank:true,typing:true})
  el.account.onchange=()=>refresh()
  if(el.value)el.value.oninput=()=>refresh({balanceOnly:true})
  if(el.emiOverride)el.emiOverride.onchange=()=>refresh({balanceOnly:true})
  refresh({initial:true})
}
function sipForm(a,j){
  if(!a?.sips?.[j]||!sipDue(a.sips[j]))throw Error('Refresh the SIP schedule.')
  investmentForm(a,{},false,false,j)
}
function sipSetupForm(a,j){
  const restart=j===-1
  const p=restart?{status:'Active',amount:a.sips.at(-1)?.amount,due:today()}:a?.sips?.[j]
  if(!p||!['Active','Paused'].includes(p.status))throw Error('This SIP plan is no longer active.')
  modal('Manage SIP',`<form><b>${esc(a.name)}</b>
    ${restart?'':select('status','Plan status',[['Active','Active'],['Paused','Paused'],['Cancelled','Cancelled']],p.status)}
    ${input('amount','Monthly SIP amount ('+a.currency+')',p.amount,amount+' min="0.01"')}
    <div class="pair">${input('due','Next instalment',p.due||nextSip(p)||today(), 'type="date" required min="1900-01-01"')}${input('end','End date (optional)',p.end,'type="date"')}</div>
    ${select('account','Preferred paying account',sipAccounts(s.data,a.currency),p.account)}
    <small>Pausing or cancelling changes reminders only. Contact the fund provider to change actual debits.</small>
    ${btn('Save SIP')}${!restart&&sipDue(p)?'<button class="secondary" type="button" data-act="missSip" data-id="'+esc(a.id)+'" data-plan="'+j+'">Mark missed · '+esc(p.due)+'</button>':''}</form>`,async f=>{
      if(f.status==='Cancelled'&&!confirm('Stop this plan permanently in WealthWise? Recorded holdings and payments will stay unchanged.'))return
      await save({...(restart?{op:'restartSip'}:{op:'sipSetup',plan:j}),id:a.id,settings:{amount:Number(f.amount),due:f.due,status:f.status||'Active',end:f.end||null,account:f.account||null}})
    })
}
// Both manual and screenshot-created funds use the same investment fields.
function fundInputs(suffix='',selected=''){
  return `<div class="fundFields" hidden>
    ${select('fundType'+suffix,'Investment method',[['','Choose SIP or Lump sum'],['sip','SIP (monthly)'],['lumpSum','Lump sum']],selected)}
    <div class="pair sipFields" hidden>
      ${input('sipAmount'+suffix,'Monthly instalment','',amount+' min="0.01"')}
      ${input('sipDue'+suffix,'Next instalment date','','type="date" required min="1900-01-01" max="9999-12-31"')}
    </div>
  </div>`
}
function fundHint(form,suffix,visible){
  const type=form.elements['fundType'+suffix]
  if(!type)return
  const box=type.closest('.fundFields'),sip=box.querySelector('.sipFields')
  box.hidden=type.disabled=!visible
  type.required=visible
  sip.hidden=!visible||type.value!=='sip'
  for(const key of ['sipAmount','sipDue']){
    const el=form.elements[key+suffix]
    el.disabled=sip.hidden
    el.required=!sip.hidden
  }
}
function fundPayload(f,suffix=''){
  const type=f['fundType'+suffix]
  return type?{fundType:type,...(type==='sip'?{sipPlan:{amount:Number(f['sipAmount'+suffix]),due:f['sipDue'+suffix]}}:{})}:{}
}
// Both the asset form and new screenshot rows ask for the same deposit details.
function depositInputs(suffix='',a){
  return `<div class="pair depositFields" hidden>
    ${input('depositDate'+suffix,'Deposit Date',a?.depositDate,'type="date" min="1900-01-01" max="'+today()+'"')}
    ${input('interestRate'+suffix,'Annual Interest Rate (%)',a?.interestRate,'type="number" inputmode="decimal" step="0.0001" min="0" max="100" placeholder="e.g. 8.25"')}
  </div>`
}
function depositHint(form,suffix,visible){
  form.elements['depositDate'+suffix].closest('.depositFields').hidden=!visible
  for(const key of ['depositDate','interestRate']){
    const el=form.elements[key+suffix]
    el.disabled=!visible
    el.required=visible
  }
}
// An empty rate must stay empty. Number('') would record it as 0%.
function depositPayload(f,suffix=''){
  const date=f['depositDate'+suffix],rate=f['interestRate'+suffix]
  return date===undefined?{}:{depositDate:date,interestRate:rate.trim()?Number(rate):null}
}
let lastDay=today()
setInterval(()=>{if(s.data&&!sheet.open&&!busy&&today()!==lastDay){lastDay=today();draw()}},30000)
function navInputs(a){
  const h=a?.navHolding
  return `<div id="navFields" hidden>
    <small>Daily NAV valuation (Indian mutual funds). Search and select the exact scheme, then enter total allotted units from your statement.</small>
    ${input('navQuery','Search AMFI scheme',h?.name||a?.name||'','maxlength="120" placeholder="Fund name or scheme code"')}
    ${btn('Find AMFI scheme','navSearch','secondary')}
    <label id="navResultsBox" hidden>Matching schemes<select id="navResults"></select></label>
    <small id="navPreview" role="status">${h?esc(h.name)+' · NAV ₹'+esc(h.nav)+' · '+esc(h.date):''}</small>
    ${input('schemeCode','AMFI scheme code',h?.schemeCode||'','inputmode="numeric" pattern="[0-9]{5,8}" maxlength="8"')}
    ${input('units','Total units (quantity)',h?.units??'','type="number" step="0.000001" min="0" max="999999999.999999" inputmode="decimal"')}
    <small>Value = units × latest published NAV. The price and NAV date come from AMFI, not manual entry.</small>
  </div>`
}
async function navSearch(){
  const form=$('#assetForm')
  const q=form.elements.navQuery.value.trim()||form.elements.name.value.trim()
  if(q.length<2)throw Error('Enter a fund name or scheme code.')
  const data=await api('nav?q='+encodeURIComponent(q))
  const results=$('#navResults'), preview=$('#navPreview')
  results.innerHTML=options([['','Select the exact plan'],...data.schemes.map(x=>[x.code,x.name+' · '+x.code+' · '+x.isin+' · ₹'+x.nav+' · '+x.date])],'')
  $('#navResultsBox').hidden=!data.schemes.length
  preview.textContent=data.schemes.length?'Select the exact plan from the results.':'No matching schemes. Try a shorter name or the AMFI scheme code.'
  results.onchange=()=>{
    const quote=data.schemes.find(x=>x.code===results.value)
    if(quote){form.elements.schemeCode.value=quote.code;preview.textContent=quote.name+' · '+quote.isin+' · NAV ₹'+quote.nav+' · '+quote.date}
  }
}
function categoryList(){
  const items=s.data.assetCategories||[]
  modal('Asset categories',`<div class="stack">
    <small>Choose a custom category under Type when you add or edit an asset. Built-in types stay available.</small>
    ${btn('Add category','categoryEdit')}
    ${items.map(c=>{
      const count=s.data.assets.filter(a=>a.categoryId===c.id).length
      return `<button class="row" data-act="categoryEdit" data-id="${esc(c.id)}">
        <span class="grow"><b>${esc(c.name)}</b><small>${count} ${count===1?'asset':'assets'} · ${c.includeInInvesting?'Included in Investing':'WealthWise only'}</small></span>
        ${icon('right',16)}</button>`
    }).join('')}
    </div>`)
}
function categoryForm(key){
  const c=s.data.assetCategories?.find(item=>item.id===key)
  if(key&&!c)throw Error('Refresh and select a category.')
  modal(c?'Edit category':'Add category',`<form>
    ${input('name','Category name',c?.name,'required maxlength="48" placeholder="e.g. Money lent"')}
    <label class="check"><input type="checkbox" name="includeInInvesting" ${c?.includeInInvesting?'checked':''}>Include in Investing reports</label>
    <small>This applies to all current and future assets in this category. Leave it off to keep them in WealthWise only.</small>
    ${btn('Save category')}${btn('Back to categories','categories','textbtn')}
  </form>`,async f=>save({op:'assetCategory',item:{id:c?.id||id(),name:f.name,includeInInvesting:f.includeInInvesting==='on'}}))
}
const typeOptions=(base,a)=>catalog(s.data,'assets').filter(r=>(!r.inactive||r.id===a?.kind||r.id===a?.categoryId)&&(!r.core||base.some(b=>(Array.isArray(b)?b[0]:b)===r.id))).map(r=>[r.core?r.id:'custom:'+r.id,r.name])
const typeFields=kind=>kind.startsWith('custom:')?{kind:'Other',categoryId:kind.slice(7)}
  :kind==='Other'?{kind,categoryId:null}:{kind:kind==='SIP'?'Fund':kind}
function assetForm(a){
  modal(a?.kind==='Loan'?'Edit loan':a?'Edit asset':'Add asset',`<form id="assetForm" data-asset="${esc(a?.id)}">
    ${a?.kind==='Stocks'?'<button type="button" class="textbtn" data-act="dividend" data-id="'+esc(a.id)+'">Record dividend</button>':''}
    ${input('name','Name',a?.name,'required maxlength="120" placeholder="e.g. Current account"')}
    <div class="pair">${select('kind','Type',typeOptions(kinds.flatMap(k=>k==='Fund'?[['Fund','Lump Sum Fund'],['SIP','SIP Fund']]:[k]),a),a?.categoryId?'custom:'+a.categoryId:isSip(a||{})?'SIP':a?.kind)}${select('currency','Currency',currencies,a?.currency||s.currency)}</div>
    ${input('value','<span id="valueLabel">Value</span>',a?.value,amount+' min="0"')}
    ${loanFields(s.data,a)}
    ${depositInputs('',a)}
    ${isDeposit(s.data,a)?`<div id="depositSaved">${depositDetails(s,a)}${a.depositDate&&a.interestRate!=null?'':'<small>Complete the missing details to save changes to this deposit.</small>'}</div>`:''}
    ${a?.sips?.length?'':fundInputs('',a?.fundType||'')}
    ${input('sipEnd','SIP end date (optional)','','type="date"')}
    ${select('sipAccount','Preferred SIP paying account',[['','Choose at payment']],'')}
    <label class="check" hidden><input type="checkbox" id="useNav" ${a?.navHolding||isSip(a||{})?'checked':''}> Track AMFI NAV using units</label>
    ${navInputs(a)}
    <div class="stack" id="positionFields" hidden></div>
    ${a&&['Stocks','Fund','Gold'].includes(a.kind)?`<div class="pair"><button class="secondary" type="button" data-act="buyHolding" data-id="${esc(a.id)}">Buy</button><button class="secondary" type="button" data-act="sellHolding" data-id="${esc(a.id)}">Sell / redeem</button></div>`:''}
    ${a&&a.value>0&&['Deposit','Receivable'].includes(profileType(s.data,a))?`<button type="button" class="secondary" data-act="sellHolding" data-id="${esc(a.id)}">${isDeposit(s.data,a)?'Record withdrawal':'Record collection'}</button>`:''}
    ${a&&isDeposit(s.data,a)&&a.value>0?`<button type="button" class="secondary" data-act="renewDeposit" data-id="${esc(a.id)}">Record renewal</button>`:''}
    ${(a?.renewals||[]).map(r=>'<small>Renewed '+esc(r.renewed)+' · Previous principal '+(s.mask?'••••':money(r.value,a.currency))+' · '+esc(r.rate)+'%</small>').join('')}
    ${(a?.stockHistory||[]).map(r=>'<small>'+esc(r.date)+' · '+esc(r.event)+' · '+(s.mask?'••••':esc(r.before)+' → '+esc(r.after))+' shares</small>').join('')}
    ${input('last4','Last 4 digits (optional)',a?.last4,'placeholder="For matching alerts" maxlength="4" inputmode="numeric" pattern="[0-9]{4}"')}
    ${input('debitLast4','Linked debit card · last 4 digits',a?.debitLast4,'maxlength="4" inputmode="numeric" pattern="[0-9]{4}" placeholder="Optional"')}
    ${input('remarks','Remarks',a?.remarks||'','maxlength="250" placeholder="Optional"')}
    ${sipDetails(s,a,true)}${navDetails(s,a||{},true)}
    ${(a?.sips||[]).map((p,j)=>['Active','Paused'].includes(p.status)?`<button type="button" class="secondary" data-act="sipSetup" data-id="${esc(a.id)}" data-plan="${j}">${p.due?'Manage':'Set'} SIP reminder · ${esc(a.currency)} ${money(p.amount,a.currency)}</button>`:'').join('')}
    ${a?.sips?.length&&a.sips.every(p=>['Completed','Cancelled'].includes(p.status))?`<button type="button" class="secondary" data-act="sipSetup" data-plan="-1" data-id="${esc(a.id)}">Start another SIP</button>`:''}
    ${(a?.sips||[]).map((p,j)=>p.status!=='Cancelled'&&p.history?.at(-1)?.missed?`<button type="button" class="secondary" data-act="undoMissedSip" data-plan="${j}" data-id="${esc(a.id)}">Restore missed instalment · ${esc(p.history.at(-1).due)}</button>`:'').join('')}
    ${a?.emi?emiHistory(s.data,a):''}
    <small id="assetHint"></small>
    ${btn(a?.kind==='Loan'?'Save loan':'Save asset')}${a?erase('removeAsset',a.id,'Delete asset'):''}</form>`,async f=>{
    const position=readDetails(f)
    const {fundType,sipAmount,sipDue,sipEnd,sipAccount,navQuery,schemeCode,units,depositDate,interestRate,emiEnabled,emiAmount,emiDue,emiLeft,emiAccount,emiBalanceMode:balanceMode,emiInterestRate,...base}=f
    const isSIP=f.kind==='SIP'
    const item={...base,...typeFields(f.kind),...fundPayload(f),...depositPayload(f),...(isSIP?{fundType:'sip'}:f.kind==='Fund'?{fundType:'lumpSum'}:{}),id:a?.id||id(),value:schemeCode?(a?.value??0):Number(f.value),last4:f.last4||'',...(schemeCode?{navHolding:{schemeCode,units:Number(units)}}:{})}
    if(item.sipPlan)Object.assign(item.sipPlan,{end:sipEnd||null,account:sipAccount||null})
    if(Object.keys(position).length||a?.position&&profileType(s.data,item)===profileType(s.data,a))item.position=position
    if((!a||a.name!==item.name)&&duplicateAsset(s.data,item)&&!confirm('A similar asset already exists. Save this as a separate holding?'))return
    if(f.kind==='Loan'&&a?.emi&&Number(f.value)===0){
      item.emi={amount:a.emi.amount,due:null,left:0,account:s.data.assets.some(b=>b.id===a.emi.account&&['Bank','Cash'].includes(b.kind)&&b.currency===a.currency&&!b.inactive)?a.emi.account:null,balanceMode:emiBalanceMode(a),...(emiBalanceMode(a)==='principal'?{interestRate:a.emi.interestRate}:{})}
    }else if(f.kind==='Loan'&&emiEnabled&&Number(f.value)>0){
      item.emi={amount:Number(emiAmount),due:emiDue,left:Number(emiLeft),account:emiAccount||null,balanceMode,
        ...(balanceMode==='principal'?{interestRate:emiInterestRate?.trim()?Number(emiInterestRate):null}:{})}
    }
    await save({op:'asset',item})
  })
  if(a?.emi||a?.navHolding||a?.sips?.length){
    const el=$('#assetForm').elements
    for(const key of ['kind','currency'])for(const option of el[key].options)option.disabled=option.value!==el[key].value
  }
  $('#useNav').onchange=assetHint
  assetHint()
}
function assetHint(){
  const form=$('#assetForm')
  if(!form)return
  const el=form.elements,kind=el.kind.value
  const isSIP=kind==='SIP'
  const loan=kind==='Loan',loanBox=$('#loanFields'),settings=$('#emiSettings')
  if(loanBox&&settings){
    loanBox.hidden=!loan
    el.emiEnabled.disabled=!loan
    const enabled=loan&&(el.emiEnabled.type==='hidden'||el.emiEnabled.checked)&&Number(el.value.value)>0
    settings.hidden=!enabled
    for(const key of ['emiAmount','emiDue','emiLeft','emiAccount','emiBalanceMode','emiInterestRate']){
      if(!el[key])continue
      const active=enabled&&(key!=='emiInterestRate'||el.emiBalanceMode.value==='principal')
      el[key].disabled=!active
      el[key].required=active&&key!=='emiAccount'
    }
    const rate=$('#emiRateField')
    if(rate)rate.hidden=!enabled||el.emiBalanceMode.value!=='principal'
    const modeHint=$('#emiModeHint')
    if(modeHint)modeHint.textContent=el.emiBalanceMode.value==='scheduled'?'Tracks total remaining installment payments, not principal or early settlement.':el.emiBalanceMode.value==='principal'?'Estimates principal using the annual reducing-balance rate.':'Use the bank statement when payment allocation is unknown.'
    const account=el.emiAccount
    if(account){
      const preferred=account.value
      const valid=s.data.assets.filter(b=>['Bank','Cash'].includes(b.kind)&&b.currency===el.currency.value&&!b.inactive)
      account.innerHTML=options([['','Choose when confirming'],...valid.map(b=>[b.id,b.name+' · '+b.currency])],valid.some(b=>b.id===preferred)?preferred:valid.length===1?valid[0].id:'')
    }
  }
  if(el.fundType){
    el.fundType.value=isSIP?'sip':'lumpSum'
    fundHint(form,'',isSIP||kind==='Fund')
    el.fundType.parentElement.hidden=true
  }
  const deposit=isDeposit(s.data,typeFields(kind))
  depositHint(form,'',deposit)
  if($('#depositSaved'))$('#depositSaved').hidden=!deposit
  const tracked=profileEditor(form,getAsset(form.dataset.asset),{data:s.data,fields:typeFields,input,select,btn,esc,options,today})
  const link=['Bank','Credit card','Cash'].includes(kind)
  $('#valueLabel').textContent=kind==='Credit card'?'Opening amount owed':link?'Opening balance':kind==='Loan'?'Outstanding amount':'Current value'
  el.debitLast4.parentElement.hidden=el.debitLast4.disabled=kind!=='Bank'
  el.last4.disabled=false
  el.last4.parentElement.hidden=el.last4.disabled
  el.value.min=link&&Number(el.value.defaultValue)<0?el.value.defaultValue:'0'
  $('#assetHint').textContent=link?'Enter the balance before linked transactions. Income and expenses will update it automatically.':tracked?'The fund value is calculated automatically using the selected scheme NAV.':loan?'Use your latest outstanding balance. Confirming an EMI updates it and the next payment automatically.':'Enter a positive amount. You can edit the value as it changes.'
}
// An imported or older entry can carry a category outside the list. Offer it so
// that editing the entry never changes the category by accident.
function categoryOptions(type,selected){
  const list=categoriesFor(s.data,type)
  const value=selected||masterName(s.data,type,transactionGroups[type].at(-1))
  if(!selected&&!list.includes(value))return options(list,list[0])+'<option value="" data-new>+ Add New Category</option>'
  return options((list.includes(value)||!value?list:[...list,value]).map(name=>{const c=catalog(s.data,type).find(x=>x.name===name);return c?.parent?[name,masterName(s.data,type,c.parent)+' › '+name]:name}),value)+'<option value="" data-new>+ Add New Category</option>'
}
const addingCategory=form=>!!form.elements.category.selectedOptions[0]?.hasAttribute('data-new')
function categoryError(message=''){
  const box=$('#newCategoryError'),field=$('#newCategoryName')
  box.textContent=message;box.hidden=!message
  field.setAttribute('aria-invalid',String(!!message))
  if(message){field.focus();$('#newCategory').scrollIntoView({block:'nearest'})}
}
// The panel sits inside the open transaction form, so nothing else is redrawn.
function categoryPanel(form,open){
  $('#newCategory').hidden=!open
  $('#newCategoryLabel').textContent='New '+(form.elements.type.value||'transaction')+' category'
  categoryError()
  if(open){$('#newCategoryName').focus({preventScroll:true});$('#newCategory').scrollIntoView({block:'nearest'})}
  else $('#newCategoryName').value=''
}
function chooseCategory(form,value){
  form.elements.category.innerHTML=categoryOptions(form.elements.type.value||'expense',value)
  form.dataset.category=form.elements.category.value
  categoryPanel(form,false)
  syncEntryTitle(form)
  form.elements.category.focus({preventScroll:true})
}
async function addCategory(){
  const form=$('#entryForm')
  if(!form)return
  const name=$('#newCategoryName').value,type=form.elements.type.value
  const locked=[form.elements.type,form.elements.category,$('#newCategoryName')]
  const send=async()=>{
    const action={op:'transactionCategory',item:{id:id(),name,type}}
    apply(s.data,action)
    Object.assign(s,await api('ledger',{revision:s.revision,action}))
  }
  try{
    for(const el of locked)el.disabled=true
    try{await send()}catch(e){
      if(e.status!==409)throw e
      // Another session saved first. Pick up its data and retry, unless it
      // changed the entry being edited: the later save must not overwrite that.
      const latest=await api('ledger'),{list,record}=form.dataset
      const entry=data=>JSON.stringify(data[list]?.find(x=>x.id===record))
      if(record&&entry(latest.data)!==entry(s.data))throw new Error('This transaction changed in another session. Close it and refresh before editing.')
      Object.assign(s,latest);draw()
      if(!findCategory(s.data,type,name))await send()
    }
    for(const el of locked)el.disabled=false
    if(form.isConnected)chooseCategory(form,findCategory(s.data,type,name))
  }catch(e){
    if(e.status===401||!form.isConnected)throw e
    for(const el of locked)el.disabled=false
    categoryError(e.message)
  }
}
function entryForm(t={},review=false){
  if(!review&&(t?.emiLoanId||t?.emiDue))return modal('EMI expense',emiDetailsBody(s.data,t))
  const editing=!!t.id&&!review,code=t.currency||s.currency,kind=t.type||'expense'
  if(!editing&&t.cardPaymentSide)return cardPaymentForm(null,{draft:t,review})
  const account=initialAccount(s.data,t,editing)
  const key=editing?t.id:id()
  const date=t.date||today()
  const warnings=[...new Set(t.warnings||[])]
  if(!editing&&t.source&&!t.cardPaymentSide&&t.category!=='Refund'){
    const suggested=suggestCategory(s.data,t)
    if(suggested&&findCategory(s.data,kind,suggested))t={...t,category:suggested}
  }
  const possible=sipChoices(s.data,t)
  if(t.sipCandidate||sipHint(t)||possible.length)warnings.push('Possible SIP. Choose Investment to confirm.'+(possible.length?' Suggested funds · '+possible.map(({a})=>a.name).join(', '):''))
  if(emiDuplicateMatches(s.data,{...t,date,assetId:account||null}).length)warnings.push('This may duplicate a confirmed EMI expense. If it is the same payment, do not save it again.')
  if(t.last4&&!account)warnings.push('No unique match for ••'+t.last4+'. Choose an account or save to cash flow only.')
  else if(t.assetId&&!account)warnings.push('The linked account is unavailable. Check the currency and select an active account.')
  const cardDuplicate=cardPaymentDuplicateMatches(s.data,{...t,date,assetId:account||null}).length>0
  if(cardDuplicate)warnings.push('This may duplicate a recorded card repayment. Match the credit card payment instead of recording it again.')
  if(!editing&&t.source&&tradeMatches(s.data,{...t,date,assetId:account||null}).length)
    warnings.push('Possible share settlement already recorded. '+(review?'Match the existing transaction if it is the same payment.':'Cancel if this is the same bank payment.'))
  const matchCardPossible=!!t.source&&!!t.amount&&(!account||(['Bank','Cash'].includes(getAsset(account)?.kind)&&kind==='expense')||(getAsset(account)?.kind==='Credit card'&&kind==='income'))
  const itemType=t.type||(!t.source?'expense':'')
  const movementTypes=!editing&&!review&&!t.source?[]:kind==='income'?['transfer','borrow','collect']:['transfer','lend','repay']
  modal(editing?'Edit transaction':t.source?'Review transaction':'Add transaction',`
    ${warnings.length?`<div class="warn">${warnings.map(esc).join('<br>')}</div>`:''}
    ${t.atm||t.category==='Refund'&&t.type==='income'?'<button type="button" class="secondary" id="movementSuggestion">'+(t.atm?'Transfer to cash':'Match refund to purchase')+'</button>':''}
    ${editing&&t.type==='expense'?'<button type="button" class="secondary" data-act="newRefund" data-id="'+esc(t.id)+'">Record a refund</button>':''}
    ${review&&candidates(s.data,t).length?'<button type="button" class="primary" data-act="matchAlert" data-id="'+esc(t.id)+'">Match existing transaction</button>':''}
    ${editing&&billFor(s.data,t.id)?btn('Manage linked bill','commitments','secondary'):''}
    ${matchCardPossible?'<button type="button" class="secondary" id="matchCardPayment">Match credit card payment</button>':''}
    <form id="entryForm" ${t.id?`data-list="${review?'reviews':'transactions'}" data-record="${esc(t.id)}"`:''}>
      ${select('type','Transaction type',[...(!itemType?[['','Choose type']]:[]),...catalog(s.data,'types').filter(r=>r.core&&(movementTypes.includes(r.id)||!editing&&!review&&!t.source||['expense','income'].includes(r.id)||(!editing||t.assetId)&&['investment','redemption'].includes(r.id)&&(!editing||(t.type==='expense'?r.id==='investment':r.id==='redemption')))).sort((a,b)=>Number(b.id==='expense')-Number(a.id==='expense')).map(r=>[r.id,r.name]),...(!editing?[['cardPayment','Pay credit card']]:[]),...((!editing&&!review&&!t.source)||kind==='income'?[['refund','Refund to original purchase']]:[])],itemType)}
      <div class="pair entryAmount">${input('amount','Amount',t.amount??'',amount+' min="0.01"')}${select('currency','Currency',currencies,code)}</div>
      <div class="entryAccount">
        ${select('assetId','Account',entryAccounts(s.data,editing?account:null),account)}
        <label class="methodLine">
          <span>Payment method</span><strong class="methodValue" aria-live="polite"></strong><span class="methodAction"></span>
          <select name="methodId" aria-label="Payment method"></select>
        </label>
        <small class="accountNote" hidden>No account selected: this updates reports only, not bank, card or cash balances.</small>
        <small class="currencyNote" role="status" hidden></small>
      </div>
      <div class="pair"><label>Category<select name="category">${categoryOptions(kind,t.category)}</select></label>${input('date','Date',date,'type="date" required min="1900-01-01" max="9999-12-31"')}</div>
      <div id="newCategory" role="group" aria-labelledby="newCategoryLabel" hidden>
        <label for="newCategoryName" id="newCategoryLabel">New category</label>
        <input id="newCategoryName" maxlength="48" autocomplete="off" enterkeyhint="done" placeholder="e.g. Pet care" aria-describedby="newCategoryError">
        <small id="newCategoryError" role="alert" hidden></small>
        <div class="pair">${btn('Add category','addCategory','secondary')}${btn('Cancel','cancelCategory','textbtn')}</div>
      </div>
      ${input('title','Description',t.title??'','maxlength="120" placeholder="Use category or enter a description"')}
      <details class="entryOptions" ${t.typeId?'open':''}>
        <summary>More options</summary>
        ${select('typeId','Custom transaction type',[['','Standard'],...catalog(s.data,'types').filter(m=>m.basis===kind&&(!m.inactive||m.id===t.typeId)).map(m=>[m.id,m.name])],t.typeId)}
      </details>
      <div class="warn" id="confirm" role="alert" hidden></div>
      ${btn('Save transaction')}
      ${editing?erase('removeTransaction',t.id,'Delete transaction'):review?btn('Back to alerts','reviews','secondary')+erase('dismiss',t.id,'Dismiss alert'):t.source?btn('Cancel','close','secondary'):''}
    </form>`,async f=>{
      if(addingCategory($('#entryForm')))return categoryError('Add this category or cancel before saving the transaction.')
      const item={id:key,title:f.title.trim()||f.category,category:f.category,type:f.type,...(f.typeId?{typeId:f.typeId}:{}),methodId:f.methodId,currency:f.currency,amount:Number(f.amount),date:f.date,assetId:f.assetId||null,source:t.source||'manual',...(t.reference?{reference:t.reference}:{})}
      const reportedBalance=code===item.currency&&(!account||account===item.assetId)?t.balance??null:null
      const warnings=warningsFor(s.data,item,reportedBalance)
      if(!item.assetId&&(review||!editing&&t.source))warnings.push('No account is linked. Only reports will change.')
      if(item.date>today())warnings.push('Scheduled entry. It will count in balances and reports from the selected date.')
      if(t.amount&&t.currency&&t.currency!==item.currency)warnings.push('Currency changed from '+t.currency+' to '+item.currency+'. Verify the amount in '+item.currency+'.')
      const emiDuplicate=emiDuplicateMatches(s.data,item).length>0
      const cardDuplicate=cardPaymentDuplicateMatches(s.data,item).length>0
      if(warnings.length&&!f.confirm||emiDuplicate&&!f.distinctEmi||cardDuplicate&&!f.distinctCard){
        const el=$('#confirm')
        el.innerHTML=warnings.map(esc).join('<br>')+'<label class="check"><input type="checkbox" name="confirm" required> I checked the details. Save anyway.</label>'+
          (emiDuplicate?'<label class="check"><input type="checkbox" name="distinctEmi" required> This is a different payment from the confirmed EMI, not the same debit. '+(review?'Dismiss this alert instead if it duplicates the EMI.':'Cancel if this is the same EMI.')+'</label>':'')+
          (cardDuplicate?'<label class="check"><input type="checkbox" name="distinctCard" required> This is not the same card repayment. I checked it is a separate income or expense.</label>':'')
        el.hidden=false;el.scrollIntoView({block:'nearest'});el.querySelector('input')?.focus({preventScroll:true});return
      }
      await save({op:'transaction',item,confirmed:!!f.confirm,reviewId:review?t.id:null,reportedBalance,...(f.distinctEmi?{distinctEmi:true}:{}),...(f.distinctCard?{distinctCard:true}:{})})
    })
  const form=$('#entryForm')
  bindEntry(form,s.data,t,editing,account)
  form.elements.type.required=true
  let chosenCategory=!!t.category
  form.elements.category.addEventListener('change',()=>{chosenCategory=true})
  if(!editing)form.elements.title.addEventListener('change',()=>{
    const f=form.elements
    const cat=suggestCategory(s.data,{title:f.title.value,currency:f.currency.value,type:f.type.value})
    if(cat&&findCategory(s.data,f.type.value,cat)&&!chosenCategory)chooseCategory(form,cat)
  })
  const matchCard=()=>{
    const f=Object.fromEntries(new FormData(form))
    cardPaymentForm(null,{draft:{...t,amount:Number(f.amount)||t.amount,date:f.date,currency:f.currency,assetId:f.assetId||t.assetId},review,posted:editing})
  }
  if($('#matchCardPayment'))$('#matchCardPayment').onclick=()=>run(matchCard)
  if($('#movementSuggestion'))$('#movementSuggestion').onclick=()=>run(()=>{
    form.elements.type.value=t.atm?'transfer':'refund'
    form.elements.type.onchange()
  })
  form.elements.type.onchange=()=>{
    const kind=form.elements.type.value
    if(kind==='cardPayment')return matchCard()
    if(['transfer','refund','lend','borrow','collect','repay'].includes(kind)){
      const fields=Object.fromEntries(new FormData(form))
      const draft={...t,review,amount:Number(fields.amount)||t.amount,date:fields.date,currency:fields.currency,assetId:fields.assetId||t.assetId}
      if(kind==='transfer')return transferForm('',draft)
      if(kind==='refund')return refundForm('','',draft)
      if(['lend','borrow'].includes(kind))return financeForm(kind,null,fields.currency,undefined,draft)
      const receive=kind==='collect'
      const open=s.data.assets.filter(a=>a.agreement&&a.value>0&&a.kind===(receive?'Other':'Loan')&&(!draft.id||a.currency===draft.currency))
      modal(receive?'Receive repayment':'Make repayment',open.length?
        '<p>Select an outstanding balance</p>'+open.map(a=>`<button type="button" class="row" data-agreement="${esc(a.id)}"><span class="grow">${esc(a.name)} · ${a.agreement.due}</span>${a.currency} ${money(a.value,a.currency)}</button>`).join(''):
        '<p>No outstanding '+(receive?'loans to collect':'loans to repay')+'. Repayments require an existing agreement.</p>'+btn('Back to transaction','entry','secondary'))
      for(const button of inside.querySelectorAll('button[data-agreement]'))button.onclick=()=>run(()=>financeForm(kind,getAsset(button.dataset.agreement),fields.currency,undefined,draft))
      return
    }
    if(!['investment','redemption'].includes(kind))return
    const f=Object.fromEntries(new FormData(form))
    investmentPicker(editing?t:{...t,title:f.title,amount:Number(f.amount)||null,date:f.date,currency:f.currency,assetId:f.assetId||null},review,kind==='redemption')
  }
  form.dataset.category=form.elements.category.value
}
function parseText(value,source){
  if(source==='sms'&&trades.read(value,source,true))return
  const bill=parseCardStatement(value,today())
  if(bill)return reviewCardBill(bill)
  const draft=parseAlert(value,{source,today:today(),currency:s.currency})
  if(draft.confidence==='ignore')throw new Error(draft.warnings[0])
  entryForm({...draft,source,sipCandidate:sipHint({...draft,description:value})})
}
function smsForm(){
  modal('Paste SMS',`<form><label>Bank, credit card or broker message<textarea name="message" id="smsText" autocomplete="off" spellcheck="false" rows="6" required maxlength="16000" placeholder="Paste one completed transaction here"></textarea></label>
    <small>The original message stays on this device. Do not paste a PIN or verification code.</small>
    ${navigator.clipboard?.readText?btn('Paste from clipboard','pasteSms','secondary'):''}
    ${btn('Review transaction')}</form>`,f=>parseText(f.message,'sms'))
}
async function pasteSms(){
  const field=$('#smsText')
  if(!field)return
  let value
  try{value=await navigator.clipboard.readText()}catch{
    field.focus()
    throw new Error('Clipboard access is unavailable. Touch and hold the message box to paste manually.')
  }
  if(!field.isConnected)return
  if(!value.trim())throw new Error('Copy a bank or card message first.')
  if(value.length>16000)throw new Error('Copy just one transaction alert and try again.')
  if(field.value.trim()&&field.value!==value&&!confirm('Replace the text in the message box?'))return
  field.value=value
  parseText(value,'sms')
}
function reviewAssets(text){
  const entries=drafts(text,s.currency)
  const fields=entries.map((d,j)=>{
    const match=matchDraft(s.data.assets,d)
    const choices=[['','Choose an action'],['new','Add new asset'],...s.data.assets.map(a=>[a.id,'Update · '+a.name+' '+(a.last4||'')+' ('+a.currency+')']),['skip','Skip this row']]
    const canAdd=d.name&&d.last4&&!s.data.assets.some(a=>a.last4===d.last4)
    return `<fieldset class="scanrow"><legend>Asset ${j+1}</legend>
      ${select('target'+j,'Save as',choices,match||(canAdd?'new':''))}
      <small class="prior"></small>
      <div class="pair">${select('kind'+j,'Type',typeOptions(kinds),d.kind)}${select('code'+j,'Currency',currencies,d.currency)}</div>
      ${input('name'+j,'Name',d.name,'maxlength="120"')}
      ${input('digits'+j,'Last 4 digits (optional)',d.last4,'maxlength="4" pattern="[0-9]{4}" inputmode="numeric"')}
      ${input('amount'+j,'Current value or amount owed',d.value??'',amount)}
      ${fundInputs(j)}
      ${depositInputs(j)}
      ${d.note?`<small>${esc(d.note)}</small>`:''}</fieldset>`
  }).join('')
  modal('Review assets',`<form id="snapshots"><small>Check the account and value. Updates adjust today’s balance without adding income or expenses.</small>${fields}${btn('Save assets')}</form>`,async values=>{
    const rows=[]
    entries.forEach((d,j)=>{
      const key=values['target'+j]
      if(key==='skip')return
      const old=s.data.assets.find(a=>a.id===key)
      const value=Number(values['amount'+j])
      rows.push(old?{id:key,value,kind:old.kind,currency:old.currency}:{id:id(),create:true,...typeFields(values['kind'+j]),currency:values['code'+j],last4:values['digits'+j],name:values['name'+j],value,...fundPayload(values,j),...depositPayload(values,j)})
    })
    await save({op:'snapshot',rows})
  })
  const els=$('#snapshots').elements
  entries.forEach((d,j)=>{
    const target=els['target'+j]
    target.required=true
    const group=target.closest('fieldset'), prior=group.querySelector('.prior')
    const refresh=()=>{
      const a=s.data.assets.find(a=>a.id===target.value)
      prior.textContent=a?'Current '+a.currency+' '+money(balance(s.data,a),a.currency)+' → replace with the value below.':target.value==='new'?'A separate asset will be created.':target.value==='skip'?'This row will be ignored.':'No unique match. Select an existing asset or add one.'
      for(const prefix of ['name','digits','kind','code']){
        const el=els[prefix+j]
        el.disabled=!!a||target.value==='skip'
        el.parentElement.hidden=el.disabled
      }
      els['name'+j].required=true
      els['amount'+j].disabled=target.value==='skip'
      els['amount'+j].min=a&&['Bank','Cash','Credit card'].includes(a.kind)?'-9999999999999':'0'
      fundHint($('#snapshots'),j,target.value==='new'&&els['kind'+j].value==='Fund')
      depositHint($('#snapshots'),j,target.value==='new'&&isDeposit(s.data,typeFields(els['kind'+j].value)))
      if(a&&a.currency!==d.currency)prior.textContent+=' Different currency detected. Verify the amount.'
    }
    target.onchange=refresh
    els['kind'+j].onchange=refresh
    els['fundType'+j].onchange=refresh
    refresh()
  })
  sheet.scrollTop=0
}
function imageForm(){
  modal(s.tab==='assets'?'Scan asset':'Scan image',`<div id="drop" tabindex="0">${icon('image',36)}<b>${s.tab==='assets'?'Paste an asset or balance screenshot':'Paste a screenshot or receipt'}</b><small>Or choose a PNG, JPEG or WebP up to 12 MB.</small><label class="primary file">Choose image<input id="file" type="file" accept="image/png,image/jpeg,image/webp"></label>
    ${navigator.clipboard?.read?btn('Paste from clipboard','clipboard','textbtn'):''}</div>
    <p id="progress" role="status">English text is read on your device. The image is never uploaded.</p>`)
}
async function scan(file){
  if(!$('#drop'))imageForm()
  const serial=modalSerial
  const progress=$('#progress')
  const text=await readImage(file,p=>progress.textContent='Reading image… '+Math.round(p*100)+'%')
  if(sheet.open&&modalSerial===serial){
    if(trades.read(text,'image',!$('#drop')?.dataset.trades))return
    if(s.tab==='assets')reviewAssets(text)
    else parseText(text,'image')
  }
}
function gmailForm(){
  const m=s.mail||{}
  const reconnect=btn('Reconnect Gmail','reconnect',m.lastError?'primary':'secondary')
  modal('Gmail sync',`<form>
    ${m.connected?`<b class="${m.lastError?'':'green'}">${m.needsReconnect?'Reconnect required':m.lastError?'Scan incomplete':'Connected'} · ${esc(m.email)}</b><small>${m.lastSync?'Last successful scan '+esc(new Date(m.lastSync).toLocaleString()):'Waiting for the first scan.'}</small>`:''}
    ${m.lastError?`<div class="warn">${esc(m.lastError)}</div>`:''}
    ${m.connected&&m.lastError?reconnect+'<small>Reconnect with your saved settings to resume from the last successful scan.</small>':''}
    ${m.connected&&!m.needsReconnect?btn('Scan now','sync',m.lastError?'secondary':'primary'):''}
    <p>${m.automaticScans?'WealthWise checks your selected senders every 15 minutes while Gmail access is active.':'Use Scan now to check mail from the senders you select.'} Gmail access is read-only. You can disconnect at any time.</p>
    ${s.data.assets.some(a=>!a.inactive&&a.info?.senders)?btn('Include senders from Master Data','useSenders','secondary'):''}
    <label>Bank alert senders<textarea name="senders" rows="3" required placeholder="alerts@example.com">${esc(m.senders?.join('\n'))}</textarea></label>
    <small>Enter up to 10 exact email addresses, one per line. Use Review older emails for a previous date.</small>
    <label class="check"><input type="checkbox" name="auto" ${m.connected&&!m.auto?'':'checked'}>Automatically save clear transactions</label>
    <small>Unclear amounts, possible duplicates and balance mismatches go to review. Turn this off to review every detected transaction.</small>
    ${btn(m.connected?'Save settings':'Connect Gmail','',m.connected?'secondary':'primary')}
    ${m.connected?(m.needsReconnect?'':btn('Review older emails','pastAlerts','secondary'))+(m.lastError?'':reconnect)+btn('Disconnect Gmail','disconnect','danger'):''}
  </form>`,async f=>{
    const result=await api('gmail',{action:m.connected?'settings':'connect',senders:f.senders.trim().split(/[\s,;]+/),auto:!!f.auto})
    if(result.url){location.assign(result.url);return}
    s.mail=result;sheet.close();draw();notify(result.message||'Saved.')
  })
}
function reviewList(){
  const n=s.data.reviews.length
  modal('Gmail alerts',n?`<div class="stack"><small>${n} pending ${n===1?'alert':'alerts'}. Review each payment before saving or dismissing it.</small>${s.data.reviews.map(r=>`<button data-act="review" data-id="${esc(r.id)}" class="row"><span class="grow"><b>${esc(r.title||'Bank alert')}</b><small>${esc(r.date||'Confirm date')}${r.cardPaymentSide?' · Card payment':''}</small></span><strong>${r.amount&&!s.mask?esc(r.currency)+' '+money(r.amount,r.currency):'Review'}</strong>${icon('right')}</button>`).join('')}${btn('Done','close','secondary')}</div>`:'<p>You’re all caught up. There are no pending bank alerts.</p>'+btn('Done','close','primary'))
}
async function install(){
  if(installEvent){await installEvent.prompt();installEvent=null;return}
  const installed=matchMedia('(display-mode: standalone)').matches||navigator.standalone
  modal('Install WealthWise',installed?'<p>WealthWise is already running as an app.</p>':'<p><b>Android</b><br>Open this page in Chrome. Tap ⋮, then Add to Home screen and Install.</p><p><b>iPhone</b><br>Open in Safari, tap Share, then Add to Home Screen.</p><p>Connect to the internet to open your private data.</p>')
}
function openShortcut(action){
  if(!s.data||!s.accountId)return false
  return dispatchShortcut(action,{entry:entryForm,sms:smsForm,image:imageForm,assets:()=>{s.tab='assets';draw()},
    gmail:()=>{if(s.mail&&!s.mail.unavailable)gmailForm()}})
}
async function click(b){
  const {act,tab,id:key,month}=b.dataset
  const feature=openFeature(b,{s,modal,select,input,amount,btn,save,api,draw,notify,sheet,reload,id,entryForm})
  if(feature)return feature()
  if(tab){
    const {target,filter,category,group,plan,side}=b.dataset
    // Explicit dashboard links can reveal another group without replacing the preference.
    if(tab==='assets'){
      s.assetQuery=''
      s.assetCategory=target?'':s.savedAssetCategory
    }
    s.detailFilter=null;s.tab=tab;s.q='';s.filter=filter||'';s.category=category||''
    if(month)s.month=month
    draw()
    window.scrollTo(0,0)
    let dest
    if(target==='entries')dest=root.querySelector('.filters')?.closest('section')
    if(target==='upcoming')dest=root.querySelector('.upcoming')
    if(target==='balances')dest=root.querySelector('.stats')
    if(target==='debts'){
      const debts=root.querySelectorAll('.assetGroup[data-debt="true"]')
      for(const el of debts)el.open=true
      dest=debts[0]||root.querySelector('.stats')
    }
    if(target==='group'||target==='finance'){
      dest=[...root.querySelectorAll('.assetGroup')].find(el=>target==='group'?el.dataset.kind===group:el.dataset.side===side)
      if(dest)dest.open=true
      else dest=root.querySelector('#finance')
    }
    if(['emi','sip','sipSetup','reviews','agreement'].includes(target)){
      dest=[...root.querySelectorAll('.callout')].find(el=>el.dataset.act===target&&(!key||el.dataset.id===key)&&(!plan||el.dataset.plan===plan))
    }
    if(dest){
      dest.scrollIntoView({block:'start'})
      dest.setAttribute('tabindex','-1')
      dest.focus({preventScroll:true})
      dest.classList.add('dashDestination')
      setTimeout(()=>dest.classList.remove('dashDestination'),1800)
    }
    return
  }
  switch(act){
    case 'commitments':commitmentList();break
    case 'budgetItem':commitmentForm(key);break
    case 'budgetPaid':{
      const item=s.data.budget.items.find(it=>it.id===key)
      if(confirm('Is the '+budgetDate(item.due)+' payment for '+item.name+' already reflected in your balance? This updates the schedule without posting a debit.'))await save({op:'budgetPaid',id:key,due:item.due})
      break
    }
    case 'budgetRemove':if(confirm('Remove this commitment from the schedule? Transaction history will stay unchanged.'))await save({op:'budgetRemove',id:key});break
    case 'help':{
      const {openGuide}=await import('./help.mjs')
      openGuide(modal,esc)
      break
    }
    case 'clearAssetFilter':updateAssetFilter('');$('#assetCategorySelect').focus({preventScroll:true});break
    case 'clearCategory':s.category='';draw();root.querySelector('.filters')?.scrollIntoView({block:'start'});break
    case 'clearFilters':{
      s.detailFilter=null
      s.q='';s.filter='';s.category='';draw()
      root.querySelector('.filters')?.scrollIntoView({block:'start'})
      root.querySelector('#filter')?.focus({preventScroll:true});break
    }
    case 'agreement':agreementDetails(s.data.assets.find(a=>a.id===key));break
    case 'editAgreement':{
      const a=s.data.assets.find(a=>a.id===key&&a.agreement)
      if(!a)throw Error('Refresh to see the latest agreement.')
      const mode=a.kind==='Loan'?'borrow':'lend'
      const original=s.data.transactions.find(t=>t.agreementId===a.id&&t.type===mode)
      financeForm(mode,a,a.currency,original||null)
      break
    }
    case 'editFinance':{
      const t=s.data.transactions.find(t=>t.id===key),mode=financeMode(t)
      const a=mode&&s.data.assets.find(a=>a.id===t.agreementId&&a.agreement)
      if(!a)throw Error('Refresh to see the latest history.')
      financeForm(mode,a,a.currency,t)
      break
    }
    case 'lend':case 'borrow':case 'collect':case 'repay':case 'loss':financeForm(act,s.data.assets.find(a=>a.id===key));break
    case 'close':sheet.close();break
    case 'install':await install();break
    case 'precision':s.exactRupees=!s.exactRupees;draw();break
    case 'mask':s.mask=!s.mask;draw();break
    case 'prev':case 'next':case 'period':
      s.detailFilter=null;s.month=month||shift(s.month,act==='prev'?-1:1);draw();break
    case 'refresh':sheet.close();await reload();notify('Up to date.');break
    case 'income':case 'expense':openShortcut(act);break
    case 'entry':{
      const t=s.data.transactions.find(t=>t.id===key)
      if(key&&!t)throw Error('This entry is no longer available. Refresh to see the latest transactions.')
      entryForm(t);break
    }
    case 'payCard':cardPaymentForm(key?getAsset(key):null);break
    case 'cardSettings':cardSettingsForm(getAsset(key));break
    case 'reviewCardReminder':cardReminderForm(getAsset(key),b.dataset.due);break
    case 'verifyCardBill':cardSettingsForm(getAsset(key),null,true);break
    case 'resolveCardReminder':
      await save({op:'cardReminder',id:key,date:b.dataset.date||null,due:b.dataset.due,reason:b.dataset.reason})
      break
    case 'editCardPayment':cardPaymentForm(null,{editId:key});break
    case 'removeCardPayment':if(confirm('Remove this card repayment? Both the bank debit and card credit will be reversed.'))await save({op:'removeCardPayment',id:key});break
    case 'emi':emiForm(s.data.assets.find(a=>a.id===key));break
    case 'emiExpense':emiForm(s.data.assets.find(a=>a.id===key),b.dataset.due);break
    case 'editEmi':case 'reverseEmi':{
      const t=s.data.transactions.find(t=>t.id===key&&t.emiLoanId)
      const loan=getAsset(t?.emiLoanId)
      if(!loan)throw Error('Refresh the loan history.')
      if(act==='editEmi')return emiForm(loan,null,key)
      const saved=loan.emi.receipts?.[key]
      const consequence=saved?.original?'The original expense will remain as a separate entry.':saved?.review?'The debit will be removed and the original alert returned to review.':'The linked expense will be removed.'
      if(confirm('Reverse this payment and restore the loan schedule? '+consequence))await save({op:'reverseEmi',id:loan.id,transactionId:key})
      break
    }
    case 'emiDetails':{
      const t=s.data.transactions.find(t=>t.id===key&&t.emiLoanId)
      if(!t)throw Error('Refresh the EMI expense.')
      modal('EMI expense',emiDetailsBody(s.data,t));break
    }
    case 'navSearch':await navSearch();break
    case 'navRefresh':{
      const row=await api('nav',{})
      Object.assign(s,row);draw();notify('Latest available AMFI NAV checked.');break
    }
    case 'renewDeposit':{
      const a=getAsset(key)
      modal('Renew deposit',`<form><b>${esc(a.name)}</b>
        <small>Record a completed renewal. No bank movement or income will be added.</small>
        ${input('value','Renewed principal · '+a.currency,a.value,amount+' min="0.01"')}
        <div class="pair">${input('depositDate','Renewal date',a.position?.maturity||today(),'type="date" required max="'+today()+'"')}${input('maturity','New maturity','','type="date" required')}</div>
        ${input('interestRate','Annual interest (%)',a.interestRate,'type="number" required step="0.0001" min="0" max="100"')}
        ${select('frequency','Interest method',profiles.Deposit.find(([k])=>k==='frequency')[2],a.position?.frequency)}
        ${btn('Save renewal')}</form>`,f=>save({op:'renewDeposit',id:key,...f,value:Number(f.value),interestRate:Number(f.interestRate)}))
      break
    }
    case 'undoMissedSip':{
      const plan=Number(b.dataset.plan),due=getAsset(key)?.sips?.[plan]?.history?.at(-1)?.due
      if(confirm('Reopen this instalment without recording a payment?'))await save({op:'undoMissedSip',id:key,plan,due})
      break
    }
    case 'missSip':{
      const plan=Number(b.dataset.plan),due=getAsset(key)?.sips?.[plan]?.due
      if(confirm('Skip this instalment and advance the schedule without recording a payment?'))await save({op:'missSip',id:key,plan,due})
      break
    }
    case 'corporateAction':{
      const a=getAsset(key)
      modal('Split or bonus',`<form><b>${esc(a.name)}</b><small>${esc(a.holding.quantity)} shares · Total cost and holding value stay unchanged. Update the market price separately.</small>
      ${select('event','Event',['Split','Bonus'],'Split')}${input('quantity','Total shares after event','','type="number" required min="0.000001" step="0.000001"')}
      ${input('date','Effective date',today(),'type="date" max="'+today()+'" required')}${btn('Adjust shares')}</form>`,f=>save({op:'stockAction',id:key,event:f.event,quantity:Number(f.quantity),date:f.date}));break
    }
    case 'buyHolding':case 'sellHolding':investmentForm(getAsset(key),{},false,act==='sellHolding');break
    case 'editInvestment':{
      const t=s.data.transactions.find(x=>x.id===key),base=reverseTrade(s.data,t)
      investmentForm(base.assets.find(a=>a.id===t.holdingId),t,false,t.type==='redemption',t.plan??null,base)
      break
    }
    case 'reverseInvestment':{
      const t=s.data.transactions.find(x=>x.id===key)
      if(confirm(t?.trade?.combined?'Reverse every trade matched to this combined payment and restore the original bank entry?':t?.correction?.original?'Restore the original bank entry and undo the investment changes?':'Reverse this transaction and restore the previous holding and schedule?'))await save({op:'reverseInvestment',id:key})
      break
    }
    case 'sip':sipForm(s.data.assets.find(a=>a.id===key),Number(b.dataset.plan));break
    case 'sipSetup':sipSetupForm(s.data.assets.find(a=>a.id===key),Number(b.dataset.plan));break
    case 'categories':categoryList();break
    case 'categoryEdit':categoryForm(key);break
    case 'addCategory':await addCategory();break
    case 'cancelCategory':chooseCategory($('#entryForm'),$('#entryForm').dataset.category);break
    case 'asset':{
      const a=s.data.assets.find(a=>a.id===key)
      if(key&&!a)throw Error('This asset is no longer available. Refresh to see the latest assets.')
      if(a&&isAccount(a.kind))bankForm(a.kind,a);else assetForm(a);break
    }
    case 'removeTransaction':case 'removeAsset':case 'dismiss':
      if(confirm(act==='removeAsset'?'Delete this unused asset?':act==='dismiss'?'Dismiss this alert without saving?':'Delete this transaction and reverse its balance change?'))await save({op:act,id:key})
      break
    case 'trades':trades.start();break
    case 'manualTrade':trades.manual();break
    case 'sms':smsForm();break
    case 'pasteSms':await pasteSms();break
    case 'image':imageForm();break
    case 'clipboard':{
      let items
      try{items=await navigator.clipboard.read()}catch{throw Error('Clipboard access is unavailable. Choose an image file or paste a screenshot into this dialog.')}
      for(const item of items){
        const mime=item.types.find(t=>t.startsWith('image/'))
        if(mime)return scan(await item.getType(mime))
      }
      throw new Error('Copy an image first or choose an image file.')
    }
    case 'reviews':reviewList();break
    case 'review':{
      const t=s.data.reviews.find(t=>t.id===key)
      if(!t){reviewList();notify('This alert has already been reviewed.');break}
      if(t.cardBill)return reviewCardBill(t)
      entryForm(t,true);break
    }
    case 'mail':s.mail=await api('gmail',{action:'status'});draw();gmailForm();break
    case 'reconnect':{
      const {senders,auto}=s.mail
      const {url}=await api('gmail',{action:'connect',senders,auto})
      location.assign(url);break
    }
    case 'sync':case 'disconnect':{
      if(act==='disconnect'&&!confirm('Disconnect Gmail and stop email imports? Saved entries will remain.'))return
      let m
      try{m=await api('gmail',{action:act})}catch(e){
        if(act!=='sync'||e.status!==424)throw e
        s.mail={...s.mail,needsReconnect:true,lastError:e.message}
        draw();gmailForm();break
      }
      sheet.close();await reload();notify(m.message||'Updated.');break
    }
    case 'master':masterHome();break
    case 'masterList':masterList(b.dataset.group);break
    case 'masterEdit':masterEdit(b.dataset.group,key);break
    case 'masterDelete':{
      const group=b.dataset.group
      if(confirm('Permanently delete this unused record?'))await masterSave(group,isAccount(group)?{op:'removeAsset',id:key}:{op:'master',group,id:key,remove:true})
      break
    }
    case 'preferences':preferences();break
    case 'security':modal('Profile & security',`<div class="stack"><b>${esc(s.email)}</b><small>Google sign-in · 30-day session</small><a href="https://myaccount.google.com/security" target="_blank" rel="noopener noreferrer">Manage Google account security</a>${btn('Sign out','logout','danger')}${btn('Back to settings','profile','secondary')}</div>`);break
    case 'exportLedger':{
      if(!confirm('Download a private JSON copy of your ledger, including bank details and attachments? Keep this unencrypted file secure.'))break
      const a=document.createElement('a')
      a.href=URL.createObjectURL(new Blob([JSON.stringify(s.data)],{type:'application/json'}))
      a.download='WealthWise-'+today()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);break
    }
    case 'sipReview':sipReview();break
    case 'investDetails':investmentDetails(s.data.transactions.find(t=>t.id===key));break
    case 'undoSip':if(confirm('Restore the original expense without changing the bank balance?'))await save({op:'undoSip',id:key});break
    case 'editTransfer':transferForm(key);break
    case 'removeTransfer':if(confirm('Reverse the transfer and any related fee on both accounts?'))await save({op:'removeTransfer',id:key});break
    case 'newRefund':refundForm(key);break
    case 'editRefund':refundForm('',key);break
    case 'removeRefund':if(confirm('Reverse this refund and restore the expense amount?'))await save({op:'removeRefund',id:key});break
    case 'removeFinance':if(confirm('Reverse this single posting and update the agreement balance? A separate interest posting stays in your history.'))await save({op:'removeFinance',event:key});break
    case 'lateInterest':{
      const a=getAsset(key)
      financeForm(a.kind==='Loan'?'repay':'collect',a,a.currency)
      break
    }
    case 'showTransfer':{
      const x=s.data.transactions.find(t=>t.id===key)
      if(!x?.transferId)throw Error('Refresh to see the latest transfer.')
      const pair=cardPair(x.id)
      modal(pair?'Credit card payment':'Transfer',s.data.transactions.filter(t=>t.transferId===x.transferId).map(t=>'<p>'+esc(t.title)+' · '+t.date+' · '+t.currency+' '+money(t.amount,t.currency)+'</p>').join('')+
        (pair?`<small>One linked bank debit and card credit; not income or expense.</small><button type="button" class="primary" data-act="editCardPayment" data-id="${esc(pair.out.transferId)}">Edit payment</button>${erase('removeCardPayment',pair.out.transferId,'Remove payment')}`:`<button class="primary" data-act="editTransfer" data-id="${esc(x.transferId)}">Edit transfer</button>${erase('removeTransfer',x.transferId,'Reverse transfer')}`))
      break
    }
    case 'useSenders':{
      const box=inside.querySelector('textarea[name="senders"]')
      box.value=[...new Set([box.value,...s.data.assets.filter(a=>!a.inactive).map(a=>a.info?.senders||'')].join(',').split(/[,;\s]+/).filter(Boolean))].join('\n');break
    }
    case 'profile':
      modal('Settings',`<div class="stack"><b>${esc(s.email)}</b><small>WealthWise 3.1 · Google sign-in · 30-day session</small>${btn('Master Data','master')}${btn('Help & user guide','help','secondary')}${btn('Manage Gmail','mail','secondary')}${btn('Profile & security','security','secondary')}${btn('Imports & reconciliation','journal','secondary')}${btn('Payment reminders','alerts','secondary')}${btn('Backup & restore','backup','secondary')}${btn('Install app','install','secondary')}${btn('Sign out','logout','danger')}</div>`);break
    case 'logout':pendingShortcut='';await api('login',{});signedOut();sessionChannel?.postMessage({signedOut:true});break
  }
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button[data-tab],button[data-act]')
  if(b){e.preventDefault();run(()=>click(b))}
})
sheet.addEventListener('submit',e=>{
  e.preventDefault()
  if(!formSubmit||busy)return
  const fields=Object.fromEntries(new FormData(e.target))
  const submit=formSubmit
  run(()=>submit(fields),e.submitter)
})
// Enter in the new-category field adds the category, never the transaction.
sheet.addEventListener('keydown',e=>{
  if(e.target.id!=='newCategoryName'||e.key!=='Enter'||e.isComposing)return
  e.preventDefault();run(addCategory)
})
document.addEventListener('input',e=>{
  const el=e.target
  if(el.id==='newCategoryName')return categoryError()
  if(el.id==='masterSearch'){
    let count=0
    for(const row of inside.querySelectorAll('[data-act="masterEdit"][data-id]')){
      const show=row.textContent.toLowerCase().includes(el.value.trim().toLowerCase())
      row.style.display=show?'':'none';if(show)count++
    }
    $('#masterEmpty').hidden=!!count
  }
  if(el.name==='number'&&el.form?.elements.last4&&/\d{4}$/.test(el.value))el.form.elements.last4.value=el.value.slice(-4)
  if(el.id==='search'){s.q=el.value;$('#results').innerHTML=rows(s,filtered(s))}
  if(el.id==='assetCategorySearch')updateAssetFilter('',el.value)
  if(el.form?.id==='assetForm'&&el.name==='value')assetHint()
  if(el.form?.id==='entryForm'&&!['confirm','distinctEmi','distinctCard'].includes(el.name)){
    $('#confirm').replaceChildren();$('#confirm').hidden=true
  }
})
document.addEventListener('change',e=>{
  const el=e.target
  if(el.id==='file'&&el.files[0]){const file=el.files[0];el.value='';run(()=>scan(file))}
  if(el.id==='currency'){s.currency=el.value;try{localStorage.setItem('ww-display',s.currency)}catch{}draw()}
  if(el.id==='filter'){s.category='';s.filter=el.value;draw()}
  if(el.id==='assetCategorySelect')updateAssetFilter(el.value)
  if(el.form?.id==='assetForm'&&['kind','fundType','currency','emiEnabled','emiBalanceMode'].includes(el.name)){
    if(el.name==='kind'&&el.value==='SIP'&&!el.form.elements.schemeCode.value){el.form.elements.currency.value='INR';$('#useNav').checked=true}
    assetHint()
  }
  if(el.form?.id==='entryForm'){
    const fields=el.form.elements
    if(!el.isConnected)return
    if(el.name==='type')fields.typeId.innerHTML=options([['','Standard'],...catalog(s.data,'types').filter(m=>m.basis===el.value&&!m.inactive).map(m=>[m.id,m.name])])
    if(el.name==='type'&&transactionGroups[el.value]){
      const adding=addingCategory(el.form)
      fields.category.innerHTML=categoryOptions(el.value)
      el.form.dataset.category=fields.category.value
      // Keep a half-typed name when the type is corrected first.
      if(adding){fields.category.selectedIndex=fields.category.options.length-1;categoryPanel(el.form,true)}
      else syncEntryTitle(el.form)
    }
    if(el.name==='category'){
      if(addingCategory(el.form))categoryPanel(el.form,true)
      else{el.form.dataset.category=el.value;categoryPanel(el.form,false);syncEntryTitle(el.form)}
    }
  }
})
document.addEventListener('paste',e=>{
  if(!s.data||busy||sheet.open&&!$('#drop'))return
  const file=e.clipboardData?.files?.[0]
  if(file?.type.startsWith('image/')){e.preventDefault();run(()=>scan(file));return}
  if(!sheet.open&&!e.target.closest('input,textarea,select')){
    const text=e.clipboardData?.getData('text/plain')
    if(text){
      e.preventDefault()
      if(text.length>16000)return notify('Copy just one transaction alert and try again.')
      smsForm();$('#smsText').value=text
    }
  }
})
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installEvent=e})
window.addEventListener('online',()=>{if(!sheet.open&&!busy)run(reload)})
window.addEventListener('offline',()=>notify('Offline. Reconnect to save or refresh.'))

setInterval(()=>{if(!document.hidden&&s.data&&!sheet.open&&!busy&&!$('#search:focus'))run(reload)},300000)
if('serviceWorker'in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>notify('App installation is unavailable here.'))
if(query.size)history.replaceState(null,'','/')
try{sessionStorage.removeItem('ww-next-session');localStorage.removeItem('ww-next-session')}catch{}
try{
  await reload()
  // Consume the shortcut once after authenticated loading. If sign-in is
  // required, the login link carries the allowlisted action through OAuth.
  const action=pendingShortcut
  pendingShortcut=''
  if(s.data&&!sheet.open)openShortcut(action)
  if(query.has('gmail')){
    if(query.get('gmail')==='connected'&&s.mail?.connected&&!s.mail.needsReconnect){
      if(!sheet.open)gmailForm()
      notify(s.mail.automaticScans?'Gmail connected. Scan now or wait for the next automatic check.':'Gmail connected. Use Scan now to check your bank emails.')
    }else notify('Gmail connection not confirmed. Check Gmail sync and try again.')
  }
}catch(e){
  signedOut(query.get('login')==='error'?'Sign-in failed. Select your verified Google account and try again.':e.status===401?'':e.message)
  if(query.get('login')==='error')sessionChannel?.postMessage({signedOut:true})
}
if(query.getAll('action').length===1&&query.get('action')==='help'&&!sheet.open)await run(()=>click({dataset:{act:'help'}}))


function agreementDetails(a){
  modal(a.name,agreementBody(s.data,a))
}

// An absent edit argument creates a new posting. A null opening has no bank history.
function financeForm(mode,a,code=s.currency,edit,draft={}){
  const editing=edit!==undefined,start=['lend','borrow'].includes(mode),loss=mode==='loss'
  const openingOnly=edit===null,needsAccount=!loss&&!openingOnly
  const title=editing?{lend:'Edit loan',borrow:'Edit loan',collect:'Edit repayment received',repay:'Edit repayment paid',loss:'Edit write-off',interest:'Edit interest'}[mode]
    :{lend:'Lend money',borrow:'Borrow money',collect:'Receive repayment',repay:'Make repayment',loss:'Write off bad debt'}[mode]
  const accounts=s.data.assets.filter(b=>(!b.inactive||b.id===edit?.assetId)&&['Bank','Cash'].includes(b.kind)&&(!a||b.currency===a.currency))
    .sort((x,y)=>Number(y.currency===code)-Number(x.currency===code))
    .map(b=>[b.id,b.name+(b.last4?' · '+b.last4:'')+' · '+b.currency+(b.inactive?' · Inactive':'')])
  if(needsAccount&&!accounts.length)return modal(title,'<p>Add a bank or cash account in Asset management first'+(a?' in '+a.currency:'')+'.</p>')
  const g=a?.agreement,amountLabel=start?(mode==='lend'?(editing?'Amount lent':'Amount to lend'):(editing?'Amount borrowed':'Amount to borrow')):mode==='interest'?'Interest amount':loss?'Amount written off':'Principal'
  const principal=editing?(start?g.original:edit.amount):draft.amount??(a?(loss?a.value:principalDue(a)):'')
  const date=editing?(start?g.date:edit.date):(draft.date||today())
  const dateField=input('date',openingOnly?'Start date':'Transaction date',date,'type="date" required max="'+today()+'"')
  const allowInterest=!editing&&!start&&!loss
  modal(title,`<form id="financeForm">
    ${start?input('name','Person or company',a?.name,'required maxlength="80" list="contacts"')+'<datalist id="contacts">'+options(catalog(s.data,'people').filter(p=>!p.inactive).map(p=>p.name))+'</datalist>'
      :'<b>'+esc(a.name)+' · Outstanding '+a.currency+' '+money(a.value,a.currency)+'</b>'}
    ${openingOnly?'<small>This opening balance has no bank transaction. Editing it only updates the agreement.</small>'
      :loss?'<small>Reduces the amount owed without changing cash or monthly expenses.</small>'
      :select('account','Account · currency',[['','Choose account'],...accounts],edit?.assetId||draft.assetId||(accounts.length===1?accounts[0][0]:''))}
    ${input('principal',amountLabel+(a?' ('+a.currency+')':''),principal,amount+(allowInterest?' min="0"':' min="0.01"'))}
    ${start?'<div class="pair agreementDates">'+dateField+input('due','First or full repayment',g?.firstDue||g?.due,'type="date" required')+'</div>'
      +input('instalment','Monthly principal (optional)',g?.instalment??'',amount.replace('required','')+' min="0.01"')
      +input('rate','Annual interest % (optional)',g?.rate??'','type="number" min="0" max="1000" step="any"'):dateField}
    ${allowInterest?input('interest','Actual interest (additional)',0,amount+' min="0"'):''}
    ${openingOnly?'':input('note','Note',edit?.note,'maxlength="400"')+`
      ${edit?.file?'<small>Attached · '+esc(edit.file.name)+' (kept unless replaced)</small>':''}
      <label>${edit?.file?'Replace attachment':'Attachment'} · PDF, PNG or JPEG up to 20 KB<input type="file" name="proof" accept="application/pdf,image/png,image/jpeg"></label>`}
    ${editing?(openingOnly?'':'<small>Changes apply to this entry only. Other payments stay in your history.</small>'):
      mode==='lend'?'<small>Principal is a cash outflow, not an expense. Use Receive repayment when the money comes back.</small>':mode==='collect'?'<small>Principal recovered reduces the outstanding loan. Only interest counts as income.</small>':mode==='borrow'?'<small>Borrowed principal is a cash inflow, not income.</small>':mode==='repay'?'<small>Principal repaid is a cash outflow, not an expense. Only interest counts as an expense.</small>':''}
    ${!editing&&needsAccount?'<div class="stack" data-matches></div>':''}
    ${edit?erase('removeFinance',edit.id,start?'Reverse loan and remove agreement':'Reverse this posting'):''}
    ${btn(editing?'Save changes':title)}
    ${editing?`<button type="button" class="textbtn" data-act="agreement" data-id="${esc(a.id)}">Back to agreement</button>`:''}
    </form>`,async f=>{
      let file
      if(needsAccount&&!f.account)throw Error('Choose an account.')
      if(f.proof?.size){
        if(f.proof.size>20480)throw Error('Attachment exceeds 20 KB.')
        file={name:f.proof.name,data:await new Promise((resolve,reject)=>{
          const reader=new FileReader()
          reader.onload=()=>resolve(reader.result)
          reader.onerror=()=>reject(Error('Cannot read file.'))
          reader.readAsDataURL(f.proof)
        })}
      }
      if(loss&&!confirm(editing?'Update this write-off and the outstanding principal?':'Write off this outstanding principal? No cash movement will be recorded.'))return
      const details={mode,id:a?.id||id(),account:f.account,date:f.date,note:f.note,file,principal:Number(f.principal),
        ...(start?{due:f.due,name:f.name,rate:f.rate?Number(f.rate):null,instalment:f.instalment?Number(f.instalment):null}:{})}
      if(editing)return save({op:'editFinance',...details,event:edit?.id??null})
      checkDraft(draft,f.match)
      await save({op:'finance',...details,event:id(),extra:id(),interest:Number(f.interest||0),match:f.match,distinct:!!f.distinct,source:draft.source||'manual'})
    })
  if(!editing&&needsAccount)financeMatches($('#financeForm'),mode,draft)
}

const sections={Bank:'Bank accounts','Credit card':'Credit cards',assets:'Asset types',types:'Transaction types',expense:'Expense categories',income:'Income categories',people:'People & companies',methods:'Payment methods'}
const backMaster=()=>btn('Back to Master Data','master','textbtn')
function masterHome(){
  modal('Master Data',`<div class="stack"><small>Manage the records used by your accounts and transactions.</small>
    ${Object.entries(sections).map(([g,title])=>`<button class="row" data-act="masterList" data-group="${g}"><span class="grow"><b>${esc(title)}</b></span><small>${masterRows(g).length}</small> ${icon('right',16)}</button>`).join('')}
    ${btn('Currencies & exchange rates','preferences','secondary')}${btn('Back to settings','profile','textbtn')}</div>`)
}
const isAccount=g=>['Bank','Credit card'].includes(g)
const masterRows=g=>isAccount(g)?s.data.assets.filter(a=>a.kind===g):catalog(s.data,g)
const masterBack=g=>`<button type="button" class="textbtn" data-act="masterList" data-group="${g}">Back to ${esc(sections[g])}</button>`
function masterList(g){
  const list=masterRows(g)
  modal(sections[g],`<div class="stack">${backMaster()}
    <button class="primary" data-act="masterEdit" data-group="${g}">+ Add ${esc(({Bank:'bank account','Credit card':'credit card',assets:'asset type',types:'transaction type',methods:'payment method',people:'person or company'})[g]||'category')}</button>
    ${input('lookup','Search','','id="masterSearch" type="search"')}
    ${['expense','income'].includes(g)?'<small>Choose a parent category when adding a subcategory. Renaming updates previous transactions.</small>':''}
    <div>${list.map(r=>{
      const sub=isAccount(g)?[r.info?.bank,r.currency,r.last4?'•••• '+r.last4:''].filter(Boolean).join(' · '):
        r.parent?'Under '+masterName(s.data,g,r.parent):r.basis?'Uses '+r.basis:r.core?'Built-in':r.note||'Custom'
      return `<button class="row" data-act="masterEdit" data-group="${g}" data-id="${esc(r.id)}"><span class="grow"><b>${esc(r.name)}</b><small>${esc(sub)}${r.inactive?' · Inactive':''}</small></span>${icon('right',16)}</button>`
    }).join('')||'<small>No records yet.</small>'}<small id="masterEmpty" hidden>No matches</small></div></div>`)
}
async function masterSave(g,action){
  apply(s.data,action)
  Object.assign(s,await api('ledger',{revision:s.revision,action}))
  draw();masterList(g);notify(action.op.startsWith('remove')||action.remove?'Deleted.':'Changes saved.')
}
const statusField=r=>select('status','Status',['Active','Inactive'],r?.inactive?'Inactive':'Active')
function masterEdit(g,key){
  const list=masterRows(g),r=list.find(x=>x.id===key)
  if(isAccount(g))return bankForm(g,r)
  const cat=['income','expense'].includes(g)
  const parent=list.filter(x=>x.id!==key&&!x.parent&&(!x.inactive||x.id===r?.parent))
  modal(r?'Edit '+r.name:'Add to '+sections[g],`<form>${masterBack(g)}
    ${input('name','Name',r?.name,'required maxlength="48"')}
    ${cat&&!r?.core?select('parent','Parent category', [['','None · top level'],...parent.map(x=>[x.id,x.name])],r?.parent):''}
    ${g==='types'?r?'<small>Fixed accounting rule · '+esc(r.basis||r.id)+'</small>':select('basis','Accounting rule',[['expense','Expense'],['income','Income']]):''}
    ${g==='people'?input('note','Contact details or note',r?.note,'maxlength="200"'):''}
    ${g==='assets'&&!r?.core?'<label class="check"><input type="checkbox" name="invest" '+(r?.includeInInvesting?'checked':'')+'> Include in Investing</label>':''}
    ${cat&&r&&!r.core?'<button type="button" class="textbtn" data-act="merge" data-group="'+g+'" data-id="'+esc(key)+'">Merge into another category</button>':''}
    ${r?.core&&g==='types'?'<small>Core transaction types stay available.</small>':statusField(r)}
    ${btn('Save changes')}${r&&!r.core?erase('masterDelete',esc(key),'Delete unused record').replace('data-id=', 'data-group="'+g+'" data-id='):''}</form>`,f=>
    masterSave(g,{op:'master',group:g,id:key||id(),name:f.name,inactive:f.status==='Inactive',parent:f.parent,basis:r?.basis||f.basis,note:f.note,includeInInvesting:!!f.invest}))
}
function bankForm(kind,a){
  const b=a?.info||{},bank=kind==='Bank',linked=a&&[...s.data.transactions,...s.data.reviews].some(t=>t.assetId===a.id)
  const digits='maxlength="4" inputmode="numeric" pattern="[0-9]{4}"'
  const day='type="number" min="1" max="31"'
  modal((a?'Edit ':'Add ')+(bank?'bank account':'credit card'),`<form autocomplete="off">${masterBack(kind)}
    ${!bank&&a?`<div class="pair"><button type="button" class="secondary" data-act="payCard" data-id="${esc(a.id)}">Pay credit card</button><button type="button" class="secondary" data-act="cardSettings" data-id="${esc(a.id)}">Billing & payment dates</button></div>`:''}
    ${input('name',bank?'Account nickname':'Card nickname',a?.name,'required maxlength="120"')}
    ${input('bank','Bank name',b.bank)}${input('holder','Account holder',b.holder)}
    ${bank?select('accountType','Account type',['','Savings','Current','NRE','NRO','Salary','Other'],b.accountType):''}
    ${select('currency','Currency',linked?[a.currency]:currencies,a?.currency||s.currency)}
    ${select('defaultMethodId','Default payment method',methodChoices(s.data,b.defaultMethodId,'Automatic'),b.defaultMethodId||'')}
    <small id="methodDefaultHint"></small>
    ${bank?`<small>Full identifiers are optional and stored with your ledger. Use only the last four digits if preferred.</small>
      ${input('number','Account number',b.number,'maxlength="40"')}${input('iban','IBAN',b.iban)}${input('ifsc','IFSC',b.ifsc)}`:''}
    ${input('last4',bank?'Account last 4 digits':'Card last 4 digits',a?.last4,digits)}
    ${bank?input('debitLast4','Debit card last 4 digits',a?.debitLast4,digits):
      input('limit','Credit limit',b.limit,amount.replace('required','')+' min="0"')+'<div class="pair">'+input('billing','Monthly billing date (day)',b.billing,day)+input('payment','Monthly payment date (day)',b.payment,day)+'</div>'}
    ${input('value',bank?'Opening balance':'Opening amount owed',a?.value??0,amount)}
    ${a?`<small>Current ${bank?'balance':'amount owed'} · ${a.currency} ${s.mask?'••••':money(balance(s.data,a),a.currency)}</small>
    ${input('current','Reconcile to statement balance (optional)','',amount.replace('required',''))}
    <small>Entering a statement balance overrides the opening amount by the difference. Linked transactions stay unchanged.</small>`:''}
    ${input('senders','Gmail alert senders (comma separated)',b.senders,'maxlength="350"')}
    <small>Use Gmail sync in Settings to enable these senders.</small>
    ${input('remarks','Remarks',a?.remarks,'maxlength="250"')}${statusField(a)}
    ${btn('Save account')}${linked?'<small>Linked records prevent deletion. Inactive accounts keep their history and balances.</small>':a?erase('masterDelete',a.id,'Delete unused account').replace('data-id=', 'data-group="'+kind+'" data-id='):''}</form>`,async f=>{
      const {status,...rest}=f
      if(rest.defaultMethodId===b.defaultMethodId)delete rest.defaultMethodId
      for(const k of ['current','limit','billing','payment','value'])rest[k]=rest[k]?Number(rest[k]):null
      const action={...rest,op:'account',id:a?.id||id(),kind,inactive:status==='Inactive'}
      const next=apply(s.data,action)
      if((!a||a.name!==action.name)&&duplicateAsset(s.data,action)&&!confirm('A similar account already exists. Save a separate account?'))return
      if(rest.current!=null&&!confirm('Set opening amount to '+f.currency+' '+money(next.assets.find(x=>x.id===a.id).value,f.currency)+' to reconcile?'))return
      await masterSave(kind,action)
    })
  const debit=inside.querySelector('[name="debitLast4"]')
  const method=inside.querySelector('[name="defaultMethodId"]')
  const hint=()=>{
    const automatic=defaultMethodId(s.data,{kind,debitLast4:debit?.value.length===4?debit.value:''})
    const selected=catalog(s.data,'methods').find(m=>m.id===method.value)
    const fallback=automatic?'Automatic uses '+masterName(s.data,'methods',automatic)+'.':'Automatic leaves the method unspecified.'
    $('#methodDefaultHint').textContent=selected?.inactive?'This method is inactive. '+fallback:selected?'You can change the method on individual transactions.':fallback
  }
  debit?.addEventListener('input',hint)
  method.addEventListener('change',hint)
  hint()
}
function preferences(){
  modal('Currency preferences',`<form>${backMaster()}${select('currency','Default display currency',currencies,s.data.preferredCurrency||s.currency)}
    ${s.fx?'<small>Automatic rates · '+esc(s.fx.date)+' · 1 '+s.currency+'</small>'+currencies.map(c=>'<div class="line"><b>'+c+'</b>'+ (s.fx.rates[c]/s.fx.rates[s.currency]).toFixed(5)+'</div>').join(''):'Rates unavailable'}
    ${btn('Save preference')}</form>`,async f=>{
      await save({op:'preference',currency:f.currency});s.currency=f.currency;draw()
    })
}
function sipReview(){
  const rows=s.data.transactions.filter(t=>t.type==='expense'&&!t.refundCount&&!t.agreementId&&!t.transferId&&!t.emiLoanId&&!t.emiDue)
    .sort((a,b)=>Number(sipHint(b))-Number(sipHint(a))||b.date.localeCompare(a.date))
  const funds=s.data.assets.filter(isSip)
  const optionsFor=t=>{
    const label=sipHint(t)?'SIP wording':funds.some(a=>a.currency===t.currency&&a.sips?.some(p=>p.amount===t.amount))?'Amount matches a plan':'Other expense'
    const account=s.data.assets.find(a=>a.id===t.assetId)?.name||'Unlinked'
    return `<label class="check" data-suggested="${sipHint(t)?'yes':'no'}"><input type="checkbox" value="${esc(t.id)}"><span><b>${esc(t.title)}</b> · ${esc(t.category)}<br>${t.date} · ${t.currency} ${money(t.amount,t.currency)} · ${esc(account)}<small>${label}</small></span></label>`
  }
  modal('Review SIP expenses',`<form id="sipMove"><small>All months · ${rows.filter(sipHint).length} with SIP wording out of ${rows.length} expenses. Select confirmed contributions only. Exclude charges and failed debits.</small>
    ${input('query','Search expenses','','type="search" placeholder="Fund, account, amount or date"')}
    <label class="check"><input type="checkbox" id="sipOnly" ${rows.some(sipHint)?'checked':''}> Only entries with SIP wording</label>
    <div class="sipCandidates">${rows.map(optionsFor).join('')}</div>
    <small id="moveSummary" role="status"></small><small>Keeps the same IDs, amounts, dates, account balances and holdings. Does not advance SIP dates.</small>
    ${btn('Move selected to investments')}</form>`,async()=>{
      const ids=selected().map(t=>t.id)
      if(!ids.length)throw Error('Select at least one payment.')
    const updated=apply(s.data,{op:'moveSips',ids})
    if(updated.transactions.length!==s.data.transactions.length||updated.transactions.some((t,i)=>t.id!==s.data.transactions[i].id)||s.data.assets.some(a=>balance(s.data,a)!==balance(updated,a)))throw Error('Balance verification failed. No changes made.')
      if(!confirm('Reclassify '+ids.length+' existing expenses as SIP investments? No additional bank debit or fund value will be posted.'))return
      const revision=s.revision
    await save({op:'moveSips',ids})
    if(revision+1===s.revision&&ids.every(key=>s.data.transactions.some(t=>t.id===key&&t.type==='investment'))&&updated.transactions.length===s.data.transactions.length&&s.data.assets.every(a=>balance(s.data,a)===balance(updated,a)))notify(ids.length+' moved · count and balances verified.')
    })
  const form=$('#sipMove'),boxes=[...form.querySelectorAll('.sipCandidates input')]
  const selected=()=>rows.filter((_,i)=>boxes[i].checked)
  function update(){
    const q=form.elements.query.value.trim().toLowerCase().replaceAll(',','')
    for(const box of boxes){
      const l=box.parentElement
      l.hidden=($('#sipOnly').checked&&l.dataset.suggested!=='yes')||!l.textContent.toLowerCase().replaceAll(',','').includes(q)
    }
    const totals=new Map()
    for(const t of selected())totals.set(t.currency,(totals.get(t.currency)||0)+Math.round(t.amount*100))
    $('#moveSummary').textContent=selected().length+' selected across all filters · '+[...totals].map(([c,n])=>c+' '+money(n/100,c)).join(' · ')
  }
  form.oninput=update;update()
}
function investmentDetails(t){
  const asset=s.data.assets.find(a=>a.id===t.holdingId),account=s.data.assets.find(a=>a.id===t.assetId)
  modal(t.type==='investment'?'Investment':'Investment Redemption',`<div class="stack"><b>${esc(t.title)}</b><span>${esc(t.category)} · ${t.date} · ${t.currency} ${money(t.amount,t.currency)}</span>
    <small>${esc(account?.name||'No account')} · ${esc(asset?.name||'Historical classification only')}</small>
    ${t.sipDue?'<small>Confirmed instalment · '+esc(t.sipDue)+'</small>':''}
    ${t.pendingUnits?'<small>Units were pending at entry. Check total allotted units in Assets.</small>':''}
    ${t.type==='redemption'?'<p>Realised gain / loss · '+(t.cost==null?'Cost not supplied':money(t.amount-t.cost,t.currency))+'</p>':''}
    ${t.grams?'<small>'+esc(t.grams)+' g</small>':''}
    ${t.quantity?'<small>'+esc(t.quantity)+' shares · Brokerage included '+money(t.brokerage||0,t.currency)+'</small>':''}
    ${t.trade?'<small>Traded '+esc(t.trade.date)+' · '+esc(t.trade.symbol)+' @ '+esc(t.trade.rate)+' '+esc(t.currency)+' · '+esc([t.trade.broker,t.trade.exchange,t.trade.reference].filter(Boolean).join(' · '))+'</small>':''}
    ${t.trade?.alreadyHeld?'<small>Payment only · Shares were already included in this holding.</small>':''}
    ${t.trade?.combined?'<small>This trade shares one bank payment. Reverse the group together to correct it.</small>'+erase('reverseInvestment',t.id,'Reverse combined settlement'):t.holdingId?(t.correction&&asset?.lastTrade===t.id?
      t.trade?.alreadyHeld?erase('reverseInvestment',t.id,'Reverse payment'):'<button class="secondary" type="button" data-act="editInvestment" data-id="'+esc(t.id)+'">Edit transaction</button>'+erase('reverseInvestment',t.id,'Reverse transaction'):
      '<small>'+(t.correction?'Correct newer transactions for this holding first.':'This historical entry has no saved prior balance. Reconcile against the original statement.')+'</small>'):''}
    ${t.reclassified&&!t.holdingId?erase('undoSip',t.id,'Restore original expense'):''}
    ${btn('Close','close','secondary')}</div>`)
}
function investmentPicker(t={},review=false,sale=false){
  const code=t.currency||s.currency,assets=s.data.assets.filter(investmentAsset).sort((a,b)=>Number(b.currency===code)-Number(a.currency===code))
  const matches=sipChoices(s.data,t)
  const choices=[['','Choose a holding'],...assets.map(a=>[a.id,a.name+' · '+a.currency])]
  modal(sale?'Investment Redemption':'Investment',`<form>${select('holding','Existing holding',choices,matches.length===1?matches[0].a.id:'')}
    <small>Create any missing holding in Asset management first. For an existing balance, do not add it twice.</small>
    ${btn('Continue')}</form>`,f=>{
    const a=assets.find(x=>x.id===f.holding)
    if(!a)throw Error('Select a holding.')
    if(t.source&&t.currency&&a.currency!==t.currency)throw Error('Alert and holding currencies must match.')
    investmentForm(a,t,review,sale)
  })
}
function investmentForm(a,t={},review=false,sale=false,forced=null,base=null){
  const code=a.currency,tracked=a.navHolding,stock=a.kind==='Stocks',data=base||s.data,editing=!!base
  const gold=a.kind==='Gold'&&a.position?.grams!=null&&a.position?.gramPrice!=null
  const collect=sale&&profileType(data,a)==='Receivable'
  const withdrawal=sale&&isDeposit(data,a)
  const plans=(a.sips||[]).map((p,j)=>({p,j})).filter(({p})=>!sale&&sipDue(p))
  const match=plans.filter(({p})=>p.amount===t.amount&&Math.abs(Date.parse(t.date)-Date.parse(p.due))<=7*86400000)
  const pre=forced??(!editing&&match.length===1?match[0].j:null)
  const debit=data.transactions.filter(x=>!x.refundCount&&!x.holdingId&&x.currency===code&&x.assetId&&!x.agreementId&&!x.sipDue&&!x.emiLoanId&&!x.emiDue&&
    (sale?x.type==='income':x.type==='expense'||x.type==='investment'&&(!x.holdingId||x.holdingId===a.id)))
  const acct=s.data.assets.filter(b=>['Bank','Cash','Credit card'].includes(b.kind)&&b.currency===code&&!b.inactive)
  const account=t.assetId||matchAsset(s.data,t)?.id||a.sips?.[pre]?.account||(acct.length===1?acct[0].id:'')
  const due=pre==null?null:a.sips[pre],date=t.date||due?.due||today()
  const same=x=>x.amount===(t.amount||due?.amount)&&Math.abs(Date.parse(x.date)-Date.parse(date))<=7*86400000
  const candidates=debit.filter(same)
  const existing=!review&&t.id&&debit.some(x=>x.id===t.id)?t.id:''
  if(!review&&t.id&&data.transactions.some(x=>x.id===t.id)&&!existing)throw Error('Select the original account currency.')
  const title=editing?'Edit transaction':collect?'Record collection':withdrawal?'Record withdrawal':sale?'Investment Redemption':'Investment'
  modal(title,`<form id="investBooking"><b>${esc(a.name)} · ${code}</b>
    ${plans.length?select('plan','SIP instalment',[['','Separate purchase · no schedule change'],...plans.map(({j,p})=>[String(j),'Plan '+(j+1)+' · '+p.due+' · '+money(p.amount,code)])],pre==null?'':String(pre)):''}
    ${candidates.length?'<small class="warn">Possible matching payment found. Reuse it if it is the same debit or credit.</small>':''}
    ${select('reuse','Bank entry',[['','Record a new payment'],...debit.sort((x,y)=>Number(same(y))-Number(same(x))).map(x=>[x.id,x.date+' · '+money(x.amount,code)+' · '+x.title+' · '+(acct.find(b=>b.id===x.assetId)?.name||'')])],existing)}
    ${select('account','Account',[['','Choose account'],...acct.map(b=>[b.id,b.name])],account)}
    ${input('title','Description',t.title||a.name,'required maxlength="120"')}
    <div class="pair">${input('amount',sale?'Proceeds':'Contribution',t.amount??due?.amount,amount+' min="0.01"')}${input('date','Payment date',date,'type="date" required max="'+today()+'"')}</div>
    ${gold?input('grams',sale?'Grams sold':'Grams purchased',t.grams,'type="number" min="0.000001" step="0.000001" required'):''}
    ${stock?'<div class="pair">'+input('quantity',sale?'Shares sold':'Shares bought',t.quantity,'type="number" min="0.000001" step="0.000001" required')+input('brokerage','Brokerage',t.brokerage??0,amount+' min="0"')+'</div><small>Enter the net bank amount, including any brokerage. Cost and gains use that amount.</small>':''}
    ${sale&&!stock&&!collect?input('cost','Cost of portion sold',t.cost??(withdrawal?a.value:''),amount.replace('required',a.position?.invested!=null?'required':'')+' min="0"')+'<small>Realised gain equals proceeds less cost. Leave blank if unknown.</small>':''}
    ${stock||gold||collect?'':tracked?input('units','Total allotted units after payment',editing?t.correction.after.units:tracked.units,'type="number" min="0" step="0.000001" required')+
      '<small>Enter the total from the statement, including this trade. The latest available NAV is applied. If allotment is pending, leave units unchanged and update them in Assets later.</small>':
      input('value','Total holding value after payment',editing?t.correction.after.value:withdrawal?0:a.value,amount+' min="0"')+'<small>Current value '+money(a.value,code)+'. Confirm the new total, including this trade. Keep the value unchanged if already reflected.</small>'}
    <small id="tradePreview"></small>
    ${btn(editing?'Save correction':collect?'Confirm collection':withdrawal?'Confirm withdrawal':sale?'Confirm redemption':'Confirm investment')}${btn('Cancel','close','secondary')}</form>`,async f=>{
    const old=debit.find(x=>x.id===(existing||f.reuse))
    const plan=forced??(f.plan?Number(f.plan):null)
    const amountPaid=old?.amount??Number(f.amount),paymentDate=old?.date||f.date
    const action={op:'invest',type:sale?'redemption':'investment',holding:a.id,id:editing?t.id:old?.id||id(),existing:!!old,source:t.source||'manual',
      review:review?t.id:null,account:old?.assetId||f.account,amount:amountPaid,date:paymentDate,title:old?.title||f.title,
      cost:collect?amountPaid:f.cost?Number(f.cost):null,plan,due:plan==null?null:a.sips[plan].due,
      ...(gold?{grams:Number(f.grams)}:stock?{quantity:Number(f.quantity),brokerage:Number(f.brokerage)}:collect?{value:Math.round((a.value-amountPaid)*100)/100}:tracked?{units:Number(f.units),pending:!sale&&Number(f.units)===tracked.units}:{value:Number(f.value)})}
    if(!old&&debit.some(x=>x.amount===amountPaid&&Math.abs(Date.parse(x.date)-Date.parse(paymentDate))<=7*86400000)){
      if(!confirm('Another payment of this amount exists within seven days. Only continue if this is a different payment.'))return
      action.distinct=true
    }
    if(!old&&!sale&&plans.some(({p})=>p.amount===amountPaid&&Math.abs(Date.parse(p.due)-Date.parse(paymentDate))<=7*86400000)&&plan==null&&!confirm('This looks like a due SIP. Continue without advancing its schedule?'))return
    if(old&&review&&(old.amount!==t.amount||old.currency!==t.currency||t.assetId&&old.assetId!==t.assetId))throw Error('Choose the matching alert payment.')
    if(!tracked&&action.value===a.value&&!confirm('Keep the current holding value unchanged? Only confirm if the trade is already reflected.'))return
    await save(editing?{op:'editInvestment',id:t.id,replacement:action}:action)
  })
  const form=$('#investBooking'),el=form.elements
  if((editing||forced!=null)&&el.plan)el.plan.disabled=true
  if(existing||editing)el.reuse.disabled=true
  function preview(){
    const old=debit.find(x=>x.id===el.reuse.value)
    for(const k of ['account','title','amount','date'])el[k].disabled=!!old
    if(old){el.account.value=old.assetId;el.amount.value=old.amount;el.date.value=old.date;el.title.value=old.title}
    const msg=old?'Existing entry reused. No additional bank movement.':(sale?'Account credit':'Account debit')+' · '+code+' '+money(Number(el.amount.value),code)
    $('#tradePreview').textContent=msg+(collect?' · Remaining '+money(a.value-Number(el.amount.value),code):stock?' · Shares after trade '+(Math.round(((a.holding?.quantity??0)+(sale?-1:1)*Number(el.quantity.value))*1e6)/1e6):'')
  }
  el.reuse.onchange=preview;el.amount.oninput=preview
  if(stock)el.quantity.oninput=preview
  if(el.plan)el.plan.onchange=()=>{const p=a.sips[el.plan.value];if(p&&!el.reuse.value){el.amount.value=p.amount;el.date.value=p.due;if(p.account)el.account.value=p.account}preview()}
  preview()
}

function commitmentList(){
  const items=[...(s.data.budget?.items||[])].sort((a,b)=>Number(a.paid)-Number(b.paid)||a.due.localeCompare(b.due))
  modal('Other commitments',`<div class="stack">
    <p>Schedule rent, bills or other payments. EMIs, SIPs and borrowed amounts with due dates already appear in Upcoming payments.</p>
    ${btn('Add commitment','budgetItem')}
    <small>Confirm once using an existing entry, a Gmail alert or a new transaction. Mark paid only when the balance already includes it.</small>
    ${items.map(it=>`<div class="commitment">
      <div class="line"><b>${esc(it.name)}</b><b>${esc(it.currency)} ${s.mask?'••••':money(it.amount,it.currency)}</b></div>
      <small>${it.type==='income'?'Income · ':''}${it.paid?'Paid':it.repeat==='monthly'?'Monthly':'One time'} · ${budgetDate(it.due)}</small>
      <div class="line">
        ${it.paid?'':`<button class="textbtn" data-act="showBill" data-id="${esc(it.id)}">${it.type==='income'?'Confirm receipt':'Confirm payment'}</button><button class="textbtn" data-act="budgetPaid" data-id="${esc(it.id)}">Mark paid</button><button class="textbtn" data-act="budgetItem" data-id="${esc(it.id)}">Edit</button>`}
        ${erase('budgetRemove',esc(it.id),'Remove')}
      </div>
      ${it.payments?.length?`<details><summary>History · ${it.payments.length}</summary>${it.payments.map(p=>'<small>'+esc(p.date)+' · '+(s.mask?'••••':money(p.amount,it.currency))+' · due '+esc(p.due)+'</small>').join('')}<button class="textbtn" data-act="unlinkBill" data-id="${esc(it.id)}">Unlink latest payment</button></details>`:''}
    </div>`).join('')}
  </div>`)
}
function commitmentForm(key){
  const it=s.data.budget?.items.find(item=>item.id===key)
  modal(it?'Edit commitment':'Add commitment',`<form>
    ${select('type','Transaction type',[['expense','Expense'],['income','Income']],it?.type||'expense')}
    ${input('name','Payment name',it?.name,'required maxlength="80" placeholder="Rent, utilities, school fees"')}
    <div class="pair">${input('amount','Amount',it?.amount,amount+' min="0.01"')}${select('currency','Currency',currencies,it?.currency||s.currency)}</div>
    ${input('due','Next unpaid date',it?.due||today(),'type="date" required')}
    ${select('repeat','Repeat',[['once','One time'],['monthly','Monthly']],it?.repeat||'once')}
    ${select('account','Preferred account',entryAccounts(s.data),it?.account)}
    ${select('category','Category',[['','Automatic'],...categoriesFor(s.data,it?.type||'expense')],it?.category)}
    <small>Confirm each occurrence before it affects your balance.</small>
    ${btn('Save commitment')}${btn('Back','commitments','secondary')}
  </form>`,async f=>save({op:'budgetItem',id:key||id(),...f,account:f.account||null,category:f.category||null,amount:Number(f.amount)}))
  const fields=inside.querySelector('form').elements
  fields.type.onchange=()=>{fields.category.innerHTML=options([['','Automatic'],...categoriesFor(s.data,fields.type.value)],'')}
  fields.account.onchange=()=>{if(fields.account.value)fields.currency.value=getAsset(fields.account.value).currency}
}
