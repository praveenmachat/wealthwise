import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {parseHTML} from 'linkedom'
import {apply,emptyState,currencies,balance,cardStatement,totals} from '../web/ledger.mjs'

// Exercise the actual delegated frontend handlers on a synthetic DOM and
// ledger. No external APIs, account data or browser automation are required.
test('dialog focus, EMI, credit card payments and Gmail reconciliation work with synthetic records', async t=>{
  const html=await readFile(new URL('../web/index.html',import.meta.url),'utf8')
  let {window,document}=parseHTML(html)
  const restore=[]
  const expose=(key,value)=>{
    const old=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true,writable:true})
    restore.push(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key])
  }
  t.after(()=>restore.reverse().forEach(fn=>fn()))
  let active=document.body
  Object.defineProperty(document,'activeElement',{get:()=>active})
  // Linkedom omits layout, native dialog lifecycle and browser form collections.
  // Provide only the minimal browser-like interfaces the application uses.
  window.HTMLElement.prototype.focus=function(){active=this}
  window.HTMLElement.prototype.getClientRects=function(){return this.isConnected?[{}]:[]}
  window.HTMLElement.prototype.scrollIntoView=function(){}
  Object.defineProperty(window.HTMLElement.prototype,'elements',{configurable:true,get(){
    if(this.tagName==='FORM')return Object.fromEntries([...this.querySelectorAll('[name]')].map(el=>[el.name,el]))
  }})
  Object.defineProperty(window.HTMLSelectElement.prototype,'selectedOptions',{configurable:true,get(){
    return this.querySelectorAll('[selected]')
  }})
  Object.defineProperty(window.HTMLSelectElement.prototype,'value',{configurable:true,
    get(){return this.querySelector('option[selected]')?.value??this.querySelector('option')?.value??''},
    set(value){for(const option of this.querySelectorAll('option'))option.toggleAttribute('selected',option.value===String(value))}
  })
  window.HTMLInputElement.prototype.setCustomValidity=function(message){this.validationMessage=message}
  const sheet=document.querySelector('#sheet')
  sheet.showModal=()=>{sheet.open=true;sheet.setAttribute('open','')}
  sheet.close=()=>{
    if(!sheet.open)return
    sheet.open=false;sheet.removeAttribute('open');active=document.body
    sheet.dispatchEvent(new window.Event('close'))
  }
  const storage=()=>{
    const values=new Map()
    return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)}
  }
  const id=()=>crypto.randomUUID()
  const bank={id:id(),kind:'Bank',currency:'AED',name:'Test checking',value:1000}
  const card={id:id(),kind:'Credit card',currency:'AED',name:'Test credit card',last4:'9876',value:400}
  const loan={id:id(),kind:'Loan',currency:'AED',name:'Test loan',value:300.22,emi:{day:29,left:3,due:'2025-01-29',amount:100}}
  const scheduled={id:id(),kind:'Loan',currency:'AED',name:'Fixed schedule',value:450,emi:{day:29,left:3,due:'2025-01-29',amount:150,balanceMode:'scheduled',account:bank.id}}
  const importedLoan={id:id(),kind:'Loan',currency:'AED',name:'Imported loan',value:150,emi:{day:29,left:3,due:'2025-01-29',amount:50,balanceMode:'scheduled',account:bank.id}}
  const imported={id:id(),type:'expense',title:'Imported debit',category:'Bills',currency:'AED',amount:50,date:'2025-01-29',assetId:bank.id,source:'sms'}
  const alert=(title)=>({id:id(),title,type:'expense',category:'Bills',amount:20,date:'2025-01-30',currency:'AED',source:'gmail'})
  const reviews=[alert('First alert'),alert('Second alert')]
  let data={...emptyState(),assets:[loan,scheduled,importedLoan,bank,card],transactions:[imported],reviews},revision=1
  let accountId=id()
  // Suppress long-lived timers and browser globals for this isolated test file.
  const timers=[]
  const nativeInterval=setInterval,nativeTimeout=setTimeout
  t.after(()=>timers.forEach(clearTimeout))
  expose('setInterval',(...args)=>{const timer=nativeInterval(...args);timers.push(timer);return timer})
  expose('setTimeout',(...args)=>{const timer=nativeTimeout(...args);timers.push(timer);return timer})
  expose('window',window);expose('document',document);expose('location',{search:''});expose('history',{replaceState(){}})
  expose('navigator',{});expose('BroadcastChannel',undefined);expose('localStorage',storage());expose('sessionStorage',storage())
  expose('confirm',()=>true)
  window.scrollTo=()=>{}
  expose('fetch',async(url,opts)=>{
    if(url==='/api/ledger'){
      if(opts?.body){const payload=JSON.parse(opts.body);assert.equal(payload.revision,revision);data=apply(data,payload.action);revision++}
      return Response.json({accountId,email:'test@example.invalid',revision,data})
    }
    if(url==='/api/gmail')return Response.json({connected:true,automaticScans:true})
    if(url==='/api/rates')return Response.json({date:'2025-01-01',rates:Object.fromEntries(currencies.map(c=>[c,1]))})
    throw Error('Unexpected mocked API request: '+url)
  })
  expose('FormData',class{
    constructor(form){
      this.values=[...form.querySelectorAll('[name]')].filter(el=>!el.disabled&&(el.type!=='checkbox'||el.checked)).map(el=>[el.name,el.value??''])
    }
    [Symbol.iterator](){return this.values[Symbol.iterator]()}
  })
  await import('../web/app.mjs')
  const tick=()=>new Promise(resolve=>setImmediate(resolve))
  await tick()
  const $=s=>document.querySelector(s)
  const click=async selector=>{
    const el=$(selector)
    assert.ok(el,'Missing control '+selector)
    el.focus()
    el.dispatchEvent(new window.Event('click',{bubbles:true,cancelable:true}))
    await tick()
  }
  assert.equal($('main h1').textContent,'Income & expenses')
  await click('[data-act="profile"]')
  assert.equal($('#heading').textContent,'Settings')
  assert.equal(document.activeElement,$('#heading'))
  await click('#sheet [data-act="close"]')
  assert.equal(sheet.open,false)
  assert.equal(document.activeElement,$('[data-act="profile"]'))

  // Replacing the screen for a display currency change preserves control focus.
  const code=$('#currency')
  code.value='INR';code.focus()
  code.dispatchEvent(new window.Event('change',{bubbles:true}))
  await tick()
  assert.equal(document.activeElement,$('#currency'))
  assert.equal($('#currency').value,'INR')

  await click('nav [data-tab="assets"]')
  await click('[data-act="emi"][data-id="'+loan.id+'"]')
  assert.equal($('#heading').textContent,'Confirm EMI payment')
  const form=$('#emiBooking'),fields=form.elements
  assert.equal(fields.amount.value,'100')
  assert.equal(fields.value.value,'','The principal must not assume the entire EMI reduces the loan.')
  fields.value.value='195.22';fields.value.oninput()
  assert.match(fields.value.validationMessage,/cannot|exceed/)
  fields.value.value='225.22';fields.value.oninput()
  assert.equal(fields.value.validationMessage,'')
  assert.match($('#emiPrincipalHint').textContent,/Principal repaid: AED 75\.00/)
  fields.booking.value='new';fields.booking.onchange()
  assert.equal(fields.account.value,bank.id)
  const submit=form.querySelector('button[type="submit"]')
  const event=new window.Event('submit',{bubbles:true,cancelable:true})
  event.submitter=submit
  form.dispatchEvent(event)
  await tick();await tick()
  assert.equal(sheet.open,false,$('#error')?.textContent)
  assert.equal(data.transactions.length,2)
  assert.equal(data.transactions.find(t=>t.emiLoanId===loan.id).amount,100)
  assert.equal(data.assets.find(a=>a.id===loan.id).value,225.22)
  assert.equal(balance(data,bank),850)
  assert.equal($('main h1').textContent,'Income & expenses')
  assert.equal($('#filter').value,'expense')

  // A fixed schedule requires no re-entry of the amount, bank account,
  // booking option or balance when the debit does not already exist.
  await click('nav [data-tab="assets"]')
  await click('[data-act="emi"][data-id="'+scheduled.id+'"]')
  let quick=$('#emiBooking')
  assert.equal(quick.elements.amount.value,'150')
  assert.equal(quick.elements.account.value,bank.id)
  assert.equal(quick.elements.booking.value,'new')
  let oneTap=new window.Event('submit',{bubbles:true,cancelable:true})
  oneTap.submitter=quick.querySelector('button[type="submit"]')
  quick.dispatchEvent(oneTap)
  await tick();await tick()
  assert.equal(sheet.open,false,$('#error')?.textContent)
  assert.equal(data.transactions.length,3)
  assert.equal(data.assets.find(a=>a.id===scheduled.id).value,300)
  assert.equal(balance(data,bank),700)

  // An exact single imported debit is reused as the default instead of
  // creating a new expense. Confirming still requires a deliberate submit.
  await click('nav [data-tab="assets"]')
  await click('[data-act="emi"][data-id="'+importedLoan.id+'"]')
  quick=$('#emiBooking')
  assert.equal(quick.elements.account.value,bank.id)
  assert.equal(quick.elements.booking.value,'tx:'+imported.id)
  oneTap=new window.Event('submit',{bubbles:true,cancelable:true})
  oneTap.submitter=quick.querySelector('button[type="submit"]')
  quick.dispatchEvent(oneTap)
  await tick();await tick()
  assert.equal(sheet.open,false,$('#error')?.textContent)
  assert.equal(data.transactions.length,3)
  assert.equal(data.transactions.find(t=>t.id===imported.id).emiLoanId,importedLoan.id)
  assert.equal(data.assets.find(a=>a.id===importedLoan.id).value,100)
  assert.equal(balance(data,bank),700)

  await click('[data-act="reviews"]')
  assert.match($('#inside').textContent,/2 pending alerts/)
  await click('[data-act="review"]')
  await click('[data-act="dismiss"]')
  assert.equal(data.reviews.length,1)
  assert.equal(sheet.open,true)
  assert.equal($('#heading').textContent,'Gmail alerts')
  assert.match($('#inside').textContent,/1 pending alert/)
  assert.equal($('#dialogNotice').hidden,false,'Notices should stay visible inside the native dialog.')
  await click('[data-act="review"]')
  await click('[data-act="dismiss"]')
  assert.equal(data.reviews.length,0)
  assert.match($('#inside').textContent,/all caught up/)
  // Card settings: the recurring billing & payment dates are stable, and
  // actual billed amount is an optional, separately tracked statement.
  await click('nav [data-tab="assets"]')
  await click('[data-act="cardSettings"][data-id="'+card.id+'"]')
  assert.equal($('#heading').textContent,'Edit credit card')
  const settings=$('#cardSettings'),se=settings.elements
  se.billing.value='15';se.payment.value='5';se.track.checked=true;se.track.onchange()
  assert.ok(se.statementDate.value);assert.ok(se.statementDue.value)
  // Use dated figures relative to today's Dubai date; no external dates.
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date())
  se.statementDate.value='2025-01-01';se.statementDue.value='2025-01-05'
  se.statementAmount.value='200';se.statementMinimum.value='20';se.account.value=bank.id
  const submitForm=async form=>{
    const e=new window.Event('submit',{bubbles:true,cancelable:true})
    e.submitter=form.querySelector('button[type="submit"]');form.dispatchEvent(e);await tick();await tick()
  }
  await submitForm(settings)
  assert.equal(sheet.open,false,$('#error')?.textContent)
  let currentCard=data.assets.find(a=>a.id===card.id)
  assert.equal(currentCard.info.billing,15);assert.equal(currentCard.info.payment,5)
  assert.equal(cardStatement(data,currentCard,today).remaining,200)
  assert.equal(currentCard.payingAccount,bank.id)

  // The statement amount and paying bank are defaulted, with a live
  // outstanding preview for a smaller, partial payment.
  await click('[data-act="payCard"][data-id="'+card.id+'"]')
  let pay=$('#cardPaymentForm'),pe=pay.elements
  assert.equal(pe.amount.value,'200')
  assert.equal(pe.from.value,bank.id)
  pe.amount.value='100';pe.amount.oninput()
  assert.match($('#cardAfter').textContent,/AED 300\.00/)
  const month=today.slice(0,7),oldExpense=totals(data,'AED',month).expense
  await submitForm(pay)
  assert.equal(sheet.open,false,$('#error')?.textContent)
  currentCard=data.assets.find(a=>a.id===card.id)
  assert.equal(balance(data,currentCard),300)
  assert.equal(balance(data,bank),600)
  assert.equal(cardStatement(data,currentCard,today).remaining,100)
  assert.equal(totals(data,'AED',month).expense,oldExpense)

  // Correct the payment from its linked history without a second transfer.
  const incoming=data.transactions.find(t=>t.type==='transferIn'&&t.assetId===card.id)
  await click('nav [data-tab="assets"]')
  await click('[data-act="showTransfer"][data-id="'+incoming.id+'"]')
  await click('[data-act="editCardPayment"]')
  pay=$('#cardPaymentForm');pe=pay.elements
  assert.equal(pe.amount.value,'100')
  pe.amount.value='120';pe.amount.oninput()
  assert.match($('#cardAfter').textContent,/AED 280\.00/)
  await submitForm(pay)
  assert.equal(sheet.open,false,$('#error')?.textContent)
  currentCard=data.assets.find(a=>a.id===card.id)
  assert.equal(balance(data,currentCard),280)
  assert.equal(balance(data,bank),580)
  assert.equal(cardStatement(data,currentCard,today).remaining,80)
  assert.equal(data.transactions.filter(t=>t.transferId===incoming.transferId).length,2)

  // A later imported receipt matches the existing transfer; no duplicate
  // bank debit, card credit, or false income is saved.
  const received={id:id(),type:'income',title:'Card payment received',category:'Other income',amount:120,date:today,currency:'AED',source:'gmail',assetId:card.id,cardPaymentSide:'card',cardPaymentCardLast4:'9876'}
  data={...data,reviews:[received]}
  await click('[data-act="refresh"]')
  await click('nav [data-tab="flow"]')
  await click('[data-act="reviews"]')
  await click('[data-act="review"][data-id="'+received.id+'"]')
  pay=$('#cardPaymentForm');pe=pay.elements
  assert.equal(pe.matchId.value,incoming.transferId)
  assert.equal(pe.cardReview.value,received.id)
  assert.match($('#cardAfter').textContent,/AED 280\.00/)
  await submitForm(pay)
  assert.equal(data.reviews.length,0,$('#error')?.textContent)
  assert.equal(balance(data,card),280)
  assert.equal(balance(data,bank),580)
  assert.equal(totals(data,'AED',month).income,0)
  assert.equal(data.transactions.filter(t=>t.transferId===incoming.transferId).length,2)
  assert.equal($('#heading').textContent,'Gmail alerts')
  await click('#sheet [data-act="close"]')
  await click('[data-act="sms"]')
  const sms=$('#inside form')
  sms.elements.message.value='Payment of AED 120 received towards your credit card ending 9876 on '+today+'.'
  await submitForm(sms)
  pay=$('#cardPaymentForm');pe=pay.elements
  assert.equal(pe.matchId.value,incoming.transferId)
  assert.equal($('#cardAfter').textContent,'AED 280.00')
  pe.matchId.value='new';pe.matchId.onchange()
  assert.equal(pe.distinct.required,true)
  await submitForm(pay) // backend also rejects a duplicate even if HTML validation is bypassed
  assert.equal(sheet.open,true)
  assert.match($('#error').textContent,/matching payment|matching.*exists/)
  assert.equal(balance(data,bank),580)
  pe.matchId.value=incoming.transferId;pe.matchId.onchange()
  await submitForm(pay)
  assert.equal(sheet.open,false)
  assert.equal(data.transactions.filter(t=>t.transferId===incoming.transferId).length,2)

  // Removal reverses both sides and restores the statement remainder.
  await click('nav [data-tab="assets"]')
  await click('[data-act="showTransfer"][data-id="'+incoming.id+'"]')
  await click('[data-act="removeCardPayment"]')
  assert.equal(balance(data,card),400)
  assert.equal(balance(data,bank),700)
  assert.equal(cardStatement(data,data.assets.find(a=>a.id===card.id),today).remaining,200)
  assert.equal(totals(data,'AED',month).expense,oldExpense)
  assert.equal(data.transactions.filter(t=>t.transferId===incoming.transferId).length,0)


  // Edit the quantity-based profile, record a sale, correct it, then reverse.
  const stock={id:id(),kind:'Stocks',name:'Test shares',currency:'AED',value:200,
    holding:{quantity:10,averageCost:15,price:20,symbol:'DEMO',exchange:'DFM'}}
  const sipFund={id:id(),kind:'Fund',name:'Test SIP',currency:'AED',value:100,fundType:'sip',
    sips:[{status:'Active',amount:25,start:'2025-01-10',due:'2025-01-10',day:10,account:bank.id}]}
  data={...data,assets:[...data.assets,stock,sipFund]}
  await click('[data-act="refresh"]')
  await click('nav [data-tab="assets"]')
  await click('[data-act="asset"][data-id="'+stock.id+'"]')
  const position=$('#assetForm').elements
  assert.equal(position.detail_quantity.value,'10')
  position.detail_price.value='22'
  position.detail_price.oninput()
  assert.equal(position.value.value,'220')
  await submitForm($('#assetForm'))
  assert.equal(sheet.open,false,$('#error')?.textContent)
  const updatedStock=()=>data.assets.find(a=>a.id===stock.id)
  assert.equal(updatedStock().value,220)
  await click('[data-act="asset"][data-id="'+stock.id+'"]')
  await click('[data-act="sellHolding"]')
  const order=$('#investBooking')
  order.elements.quantity.value='2'
  order.elements.amount.value='45'
  order.elements.account.value=bank.id
  await submitForm(order)
  assert.equal(sheet.open,false,$('#error')?.textContent)
  assert.equal(updatedStock().holding.quantity,8)
  const sale=data.transactions.find(t=>t.holdingId===stock.id)
  await click('nav [data-tab="flow"]')
  await click('[data-act="investDetails"][data-id="'+sale.id+'"]')
  await click('[data-act="editInvestment"]')
  const corrected=$('#investBooking')
  corrected.elements.quantity.value='3'
  corrected.elements.amount.value='65'
  await submitForm(corrected)
  assert.equal(sheet.open,false,$('#error')?.textContent)
  assert.equal(updatedStock().holding.quantity,7)
  await click('[data-act="investDetails"][data-id="'+sale.id+'"]')
  await click('[data-act="reverseInvestment"]')
  assert.equal(updatedStock().holding.quantity,10)
  assert.equal(updatedStock().value,220)
  assert.equal(balance(data,bank),700)
  await click('nav [data-tab="assets"]')
  await click('[data-act="sip"][data-id="'+sipFund.id+'"]')
  assert.equal($('#investBooking').elements.account.value,bank.id)
  await click('#sheet [data-act="close"]')
  await click('[data-act="asset"][data-id="'+sipFund.id+'"]')
  await click('#sheet [data-act="sipSetup"]')
  $('#sheet form').elements.status.value='Paused'
  await submitForm($('#sheet form'))
  assert.equal(sheet.open,false,$('#error')?.textContent)
  assert.equal(data.assets.find(a=>a.id===sipFund.id).sips[0].status,'Paused')

  // Use an isolated copy to exercise transfer, refund and borrowing forms.
  {
    const previous=data
    const cash={id:id(),kind:'Cash',name:'Wallet',currency:'AED',value:0}
    const india={id:id(),kind:'Bank',name:'INR current',currency:'INR',value:0}
    const purchase={id:id(),type:'expense',amount:100,assetId:bank.id,currency:'AED',date:'2025-05-05',category:'Food',title:'Food',source:'manual'}
    data={...emptyState(),assets:[bank,card,india,cash],transactions:[purchase]}
    await click('[data-act="refresh"]')
    await click('nav [data-tab="flow"]')
    const choose=async type=>{
      await click('[data-act="entry"]')
      const field=$('#entryForm').elements.type
      field.value=type
      field.onchange()
      await tick()
    }
    await choose('transfer')
    const move=$('#transferForm')
    move.elements.from.value=bank.id
    move.elements.to.value=india.id
    move.elements.amount.value='50'
    move.elements.received.value='1100'
    move.elements.fee.value='1.5'
    move.elements.to.dispatchEvent(new window.Event('change',{bubbles:true}))
    assert.match($('#transferPreview').textContent,/22.00000 INR/)
    await submitForm(move)
    assert.equal(sheet.open,false,$('#error')?.textContent)
    assert.equal(balance(data,bank),848.5)
    assert.equal(balance(data,india),1100)
    const out=data.transactions.find(t=>t.type==='transferOut')
    await click('[data-act="showTransfer"][data-id="'+out.id+'"]')
    await click('[data-act="editTransfer"]')
    $('#transferForm').elements.amount.value='60'
    await submitForm($('#transferForm'))
    assert.equal(balance(data,bank),838.5)
    await click('[data-act="showTransfer"][data-id="'+out.id+'"]')
    await click('[data-act="removeTransfer"]')
    assert.equal(balance(data,bank),900)
    await choose('refund')
    const refund=$('#refundForm')
    refund.elements.purchase.value=purchase.id
    refund.elements.amount.value='35'
    await submitForm(refund)
    assert.equal(sheet.open,false,$('#error')?.textContent)
    assert.equal(balance(data,bank),935)
    await click('[data-act="editRefund"]')
    await click('[data-act="removeRefund"]')
    assert.equal(balance(data,bank),900)
    await choose('borrow')
    const borrowing=$('#financeForm')
    borrowing.elements.account.value=bank.id
    borrowing.elements.name.value='Test'
    borrowing.elements.principal.value='100'
    borrowing.elements.instalment.value='25'
    borrowing.elements.due.value='2025-08-01'
    borrowing.elements.date.value='2025-07-01'
    await submitForm(borrowing)
    assert.equal(sheet.open,false,$('#error')?.textContent)
    assert.equal(balance(data,bank),1000)
    const a=data.assets.find(r=>r.agreement)
    await click('[data-act="agreement"][data-id="'+a.id+'"]')
    await click('#sheet [data-act="repay"]')
    assert.equal($('#financeForm').elements.principal.value,'25')
    await click('#sheet [data-act="close"]')
    data=previous
    await click('[data-act="refresh"]')
  }


  // Confirm a recurring bill using a matching debit. No second charge.
  {
    const existing={...imported,id:id(),date:today,title:'Water'}
    data={...emptyState(),assets:[bank],transactions:[existing]}
    await click('[data-act="refresh"]')
    await click('nav [data-tab="home"]')
    await click('.payday [data-act="salary"]')
    const salary=$('#salaryForm')
    salary.elements.salaryDay.value='31'
    salary.elements['wallet-'+bank.id].checked=true
    await submitForm(salary)
    assert.equal(sheet.open,false,$('#error')?.textContent)
    assert.equal(data.budget.salaryDay,31)
    await click('.payday [data-act="commitments"]')
    await click('#sheet [data-act="budgetItem"]')
    const form=$('#sheet form'),fields=form.elements
    fields.name.value='Water'
    fields.account.value=bank.id
    fields.account.onchange()
    fields.repeat.value='monthly'
    fields.amount.value='50'
    fields.category.value='Bills'
    await submitForm(form)
    assert.equal(sheet.open,false,$('#error')?.textContent)
    await click('.payday [data-act="commitments"]')
    await click('#sheet [data-act="showBill"]')
    assert.equal($('#bookBill').elements.match.value,existing.id)
    await submitForm($('#bookBill'))
    assert.equal(sheet.open,false,$('#error')?.textContent)
    assert.equal(data.transactions.length,1)
    assert.equal(balance(data,bank),950)
    assert.equal(data.budget.items[0].payments[0].tx,existing.id)
    assert.ok(data.budget.items[0].due>today)
  }

  await t.test('review broker SMS, select a snapshot and confirm the batch in one save',async()=>{
    const a={id:id(),name:'Example',kind:'Stocks',currency:'AED',value:200,holding:{symbol:'DEMO',quantity:10,averageCost:20,price:20}}
    data={...emptyState(),assets:[bank,card,a]}
    const before=revision
    await click('[data-act="refresh"]')
    await click('nav [data-tab="flow"]')
    await click('[data-act="trades"]')
    const form=$('#sheet form')
    form.elements.message.value='Bought 2 DEMO @ AED 50 on 15-05-2025\nBought 6 NEW @ AED 10.25 on 15-05-2025'
    await submitForm(form)
    assert.equal($('#heading').textContent,'Review trades',$('#error')?.textContent)
    const draft=$('#tradeRows')
    assert.equal(draft.elements.account.value,bank.id)
    assert.equal(draft.elements.holding0.value,a.id)
    assert.equal(draft.elements.holding1.value,'new')
    draft.elements.effect0.value='included'
    await submitForm(draft)
    assert.equal($('#heading').textContent,'Confirm trades',$('#error')?.textContent)
    assert.match($('#cashChange').textContent,/838.50/)
    assert.equal(revision,before)
    await submitForm($('#tradeReview'))
    assert.equal(sheet.open,false,$('#error')?.textContent)
    assert.equal(revision,before+1)
    assert.equal(data.transactions.length,2)
    assert.equal(data.assets.find(x=>x.id===a.id).holding.quantity,10)
    assert.equal(data.assets.find(x=>x.holding?.symbol==='NEW').holding.quantity,6)
    assert.equal(balance(data,bank),838.5)
    assert.equal(JSON.stringify(data).includes('Bought 2 DEMO'),false)
  })

  await t.test('resolve an estimate, refresh, reopen from Assets and verify a bill without duplicating the payment',async()=>{
    const cycleCard={...card,info:{payment:Number(today.slice(-2))}}
    data=apply({...emptyState(),assets:[bank,cycleCard]},
      {op:'cardPayment',id:id(),other:id(),card:card.id,from:bank.id,date:today,amount:125})
    const transactions=structuredClone(data.transactions),before=revision
    await click('[data-act="refresh"]')
    await click('nav [data-tab="flow"]')
    await click('.upcoming .cardReminder')
    assert.match($('#inside').textContent,/Recorded payments.*125\.00/s)
    await click('#sheet [data-reason="paid"]')
    assert.equal(sheet.open,false,$('#error')?.textContent)
    assert.equal(revision,before+1)
    await click('[data-act="refresh"]')
    assert.equal($('.upcoming .cardReminder'),null)
    assert.match($('.cardBalances').textContent,/Reminder resolved/)
    await click('nav [data-tab="home"]')
    assert.equal($('.upcoming .cardReminder'),null)
    await click('nav [data-tab="assets"]')
    await click('[data-act="cardSettings"]')
    await click('#sheet [data-act="reviewCardReminder"]')
    await click('#sheet [data-reason="reopen"]')
    await click('nav [data-tab="home"]')
    await click('[data-act="mask"]')
    await click('.upcoming .cardReminder')
    assert.doesNotMatch($('#inside').textContent,/125\.00|275\.00/)
    await click('#sheet [data-act="verifyCardBill"]')
    const fields=$('#cardSettings').elements
    assert.equal(fields.track.checked,true)
    assert.equal(fields.statementDue.value,today)
    assert.equal(fields.statementAmount.value,'')
    fields.statementDate.value='2025-01-01'
    fields.statementDate.onchange()
    fields.statementAmount.value='180'
    await submitForm($('#cardSettings'))
    assert.equal(sheet.open,false,$('#error')?.textContent)
    assert.equal(cardStatement(data,card,today).remaining,55)
    assert.deepEqual(data.transactions,transactions)
    assert.equal($('.upcoming .cardReminder'),null)
    await click('[data-act="mask"]')
  })

  await t.test('asset category search expands matches and restores the last category per account',async()=>{
    const cash={id:id(),kind:'Cash',name:'Wallet',currency:'AED',value:0}
    data={...emptyState(),assets:[bank,card,cash]}
    const original=accountId,key='ww-asset-category:'+original,initialRevision=revision
    const assets=()=>click('nav [data-tab="assets"]')
    const visible=()=>[...document.querySelectorAll('.assetGroup')].filter(el=>!el.hidden&&el.style.display!=='none')
    const all=()=>assert.deepEqual(visible().map(el=>el.dataset.kind).sort(),['Bank','Cash','Credit card'])
    const expanded=kind=>{
      const groups=visible()
      assert.deepEqual(groups.map(el=>el.dataset.kind),[kind])
      assert.ok(groups[0].open||groups[0].hasAttribute('open'),kind+' should expand automatically')
    }
    const search=async value=>{
      const field=$('input[type="search"]#assetCategorySearch')
      assert.ok(field)
      field.focus()
      field.value=value
      field.dispatchEvent(new window.Event('input',{bubbles:true}))
      await tick()
    }
    // A new document and module discard the old handlers and in-memory preferences.
    const reopen=async user=>{
      accountId=user
      ;({window,document}=parseHTML(html))
      expose('window',window);expose('document',document)
      window.scrollTo=()=>{}
      await import('../web/app.mjs?workflow='+id())
      await tick()
      assert.equal($('main h1').textContent,'Income & expenses')
      await assets()
    }
    await click('[data-act="refresh"]')
    await assets()
    all()
    await search('bAn')
    expanded('Bank')
    await search('bank')
    assert.equal(localStorage.getItem(key),'Bank')
    await click('nav [data-tab="flow"]')
    await assets()
    expanded('Bank')
    await search('cash')
    expanded('Cash')
    assert.equal(localStorage.getItem(key),'Cash')
    await reopen(id())
    all()
    await reopen(original)
    expanded('Cash')
    await click('[data-act="clearAssetFilter"]')
    assert.equal($('#assetCategorySearch').value,'')
    assert.equal(localStorage.getItem(key),null)
    all()
    await reopen(original)
    all()
    assert.equal(revision,initialRevision,'Filtering must not write to the ledger')
  })
})
