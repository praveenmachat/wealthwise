import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {parseHTML} from 'linkedom'
import {apply,emptyState,currencies,balance} from '../web/ledger.mjs'

// Exercise the actual delegated frontend handlers on a synthetic DOM and
// ledger. No external APIs, account data or browser automation are required.
test('dialog focus, safe manual and one-tap automatic EMI confirmation, and the Gmail queue work with synthetic records', async t=>{
  const {window,document}=parseHTML(await readFile(new URL('../web/index.html',import.meta.url),'utf8'))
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
  const storage=()=>({getItem:()=>null,setItem(){},removeItem(){}})
  const id=()=>crypto.randomUUID()
  const bank={id:id(),kind:'Bank',currency:'AED',name:'Test checking',value:1000}
  const loan={id:id(),kind:'Loan',currency:'AED',name:'Test loan',value:300.22,emi:{day:29,left:3,due:'2025-01-29',amount:100}}
  const scheduled={id:id(),kind:'Loan',currency:'AED',name:'Fixed schedule',value:450,emi:{day:29,left:3,due:'2025-01-29',amount:150,balanceMode:'scheduled',account:bank.id}}
  const importedLoan={id:id(),kind:'Loan',currency:'AED',name:'Imported loan',value:150,emi:{day:29,left:3,due:'2025-01-29',amount:50,balanceMode:'scheduled',account:bank.id}}
  const imported={id:id(),type:'expense',title:'Imported debit',category:'Bills',currency:'AED',amount:50,date:'2025-01-29',assetId:bank.id,source:'sms'}
  const alert=(title)=>({id:id(),title,type:'expense',category:'Bills',amount:20,date:'2025-01-30',currency:'AED',source:'gmail'})
  const reviews=[alert('First alert'),alert('Second alert')]
  let data={...emptyState(),assets:[loan,scheduled,importedLoan,bank],transactions:[imported],reviews},revision=1
  const accountId=id()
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
})
