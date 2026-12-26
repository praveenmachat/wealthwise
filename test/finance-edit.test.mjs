import assert from 'node:assert/strict'
import test from 'node:test'
import {apply, balance, emptyState, totals, remaining} from '../web/ledger.mjs'
import {agreementBody,rows} from '../web/views.mjs'
import {parseHTML} from 'linkedom'

const uid=()=>crypto.randomUUID()
const receipt={name:'receipt.pdf',data:'data:application/pdf;base64,JVBERg=='}

function fixture(mode='lend'){
  const bank={id:uid(),kind:'Bank',name:'Bank',currency:'AED',value:5000}
  const cash={...bank,id:uid(),kind:'Cash',name:'Cash',value:2000}
  const start={id:uid(),event:uid(),mode,account:bank.id,date:'2024-02-01',due:'2024-03-01',
    name:'Example',rate:null,principal:1000,note:'Original'}
  const data=apply({...emptyState(),assets:[bank,cash]},
    {...start,op:'finance',extra:uid(),interest:0,file:receipt})
  const payment={id:start.id,event:uid(),mode:mode==='lend'?'collect':'repay',account:bank.id,
    date:'2024-02-15',principal:400,note:'Payment'}
  const agreement=state=>state.assets.find(a=>a.id===start.id)
  return {bank,cash,start,data,payment,agreement}
}

const post=(data,entry,interest=0)=>apply(data,{op:'finance',...entry,interest,extra:uid()})
const edit=(data,entry,changes)=>apply(data,{op:'editFinance',...entry,...changes})
const row=(state,id)=>state.transactions.find(t=>t.id===id)

for(const mode of ['lend','borrow']){
  const lending=mode==='lend'
  const direction=lending?1:-1
  test('Edit the original '+(lending?'loan':'borrowing')+' in place, keeping its receipt and subsequent payments',()=>{
    const {bank,cash,start,data,payment,agreement}=fixture(mode)
    const paid=post(data,payment,10)
    const change={account:cash.id,date:'2024-01-31',due:'2024-04-30',name:'Revised',
      principal:900.25,rate:4.5,note:'Corrected'}
    const next=edit(paid,start,change)
    const tx=row(next,start.event),a=agreement(next)
    assert.equal(a.name,change.name)
    assert.equal(a.agreement.original,900.25)
    assert.equal(a.agreement.date,change.date)
    assert.equal(a.agreement.due,change.due)
    assert.equal(a.agreement.rate,change.rate)
    assert.equal(a.value,500.25)
    assert.equal(tx.amount,900.25)
    assert.equal(tx.date,change.date)
    assert.equal(tx.assetId,cash.id)
    assert.equal(tx.note,change.note)
    assert.deepEqual(tx.file,receipt)
    assert.equal(row(next,payment.event).amount,400)
    assert.equal(next.transactions.length,3)
    assert.equal(next.assets.length,3)
    assert.equal(balance(next,bank),5000+direction*410)
    assert.equal(balance(next,cash),2000-direction*900.25)
    assert.equal(totals(next,'AED','2024-01').expense,0)
    assert.equal(totals(next,'AED','2024-01')[mode],900.25)
    assert.equal(remaining(totals(next,'AED','2024-01')),lending?-900.25:900.25)
    assert.equal(totals(next,'AED','2024-02').expense,lending?0:10)
    assert.equal(agreement(paid).value,600)
    assert.equal(row(paid,start.event).amount,1000)
  })

  test('Edit '+(lending?'received':'paid')+' principal and interest independently, including closed agreements',()=>{
    const {bank,cash,start,data,payment,agreement}=fixture(mode)
    const paid=post(data,payment,10)
    const interest=paid.transactions.find(t=>t.id!==start.event&&t.id!==payment.event)
    const full=edit(paid,payment,{principal:1000,account:cash.id})
    assert.equal(agreement(full).value,0)
    assert.equal(balance(full,cash),2000+direction*1000)
    assert.equal(balance(full,bank),5000-direction*990)
    assert.deepEqual(row(full,interest.id),interest)
    const fixed=edit(full,payment,{principal:390.25})
    assert.equal(agreement(fixed).value,609.75)
    assert.equal(balance(fixed,cash),2000)
    const next=edit(fixed,payment,{mode:'interest',event:interest.id,
      account:cash.id,principal:5.25,date:'2024-03-01',note:'Interest'})
    assert.equal(agreement(next).value,609.75)
    assert.equal(next.transactions.length,3)
    assert.equal(row(next,interest.id).amount,5.25)
    assert.equal(row(next,interest.id).type,lending?'income':'expense')
    assert.equal(balance(next,bank),5000-direction*609.75)
    assert.equal(balance(next,cash),2000+direction*5.25)
    assert.equal(totals(next,'AED','2024-03')[lending?'income':'expense'],5.25)
  })
}

test('Correct interest-only payments without reducing the outstanding amount',()=>{
  const {bank,data,payment,agreement}=fixture('borrow')
  const paid=post(data,{...payment,principal:0,file:receipt},20)
  const fee=paid.transactions.find(t=>t.type==='expense')
  const next=edit(paid,payment,{event:fee.id,mode:'interest',principal:12.45})
  assert.equal(agreement(next).value,1000)
  assert.equal(next.transactions.length,2)
  assert.deepEqual(row(next,fee.id).file,receipt)
  assert.equal(balance(next,bank),5987.55)
  assert.equal(totals(next,'AED','2024-02').expense,12.45)
})

test('Edit a noncash write-off without an expense or bank posting',()=>{
  const {bank,data,payment,agreement}=fixture()
  const loss={...payment,mode:'loss',account:null,event:uid(),principal:600}
  const closed=post(post(data,payment),loss)
  const next=edit(closed,loss,{principal:450.75})
  assert.equal(agreement(next).value,149.25)
  assert.equal(next.transactions.length,3)
  assert.equal(row(next,loss.event).assetId,null)
  assert.equal(balance(next,bank),4400)
  assert.equal(totals(next,'AED','2024-02').expense,0)
  assert.equal(remaining(totals(next,'AED','2024-02')),-600)
  assert.throws(()=>edit(next,loss,{principal:600.01}),{status:400})
  assert.throws(()=>edit(next,payment,{principal:550}),{status:400})
})

test('Reject invalid edits and cross-agreement changes without modifying history',()=>{
  const {bank,start,data,payment}=fixture()
  const other={...start,id:uid(),event:uid(),name:'Other'}
  const paid=post(post(data,other),payment)
  const invalidAccounts=[{currency:'INR'},{kind:'Credit card'},{inactive:true}].map(
    change=>({...bank,...change,id:uid()}))
  paid.assets.push(...invalidAccounts)
  const before=structuredClone(paid)
  for(const change of [{id:other.id},{event:other.event},{event:uid()},{mode:'borrow'},
    {principal:399.99},{principal:0},{principal:1.001},{rate:-1},{due:'2024-01-01'},
    {date:'2024-02-16'},{date:'2024-02-30'},{account:uid()},
    ...invalidAccounts.map(a=>({account:a.id}))]){
    assert.throws(()=>edit(paid,start,change),{status:400})
  }
  for(const change of [{mode:'interest'},{mode:'repay'},{mode:'loss',account:null},
    {date:'2024-01-30'},{principal:1000.01},{principal:0},{principal:-1},{id:other.id}]){
    assert.throws(()=>edit(paid,payment,change),{status:400})
  }
  assert.deepEqual(paid,before)
})

test('Opening balances without bank postings remain unlinked on edit',()=>{
  const {start,data,agreement,bank}=fixture()
  const original={...data,transactions:[]}
  const next=edit(original,start,{event:null,account:null,note:'',principal:1100})
  assert.equal(agreement(next).value,1100)
  assert.equal(next.transactions.length,0)
  assert.equal(balance(next,bank),bank.value)
  assert.throws(()=>edit(data,start,{event:null,account:null,note:''}),{status:400})
})

test('A correction can keep an inactive original account, replace a receipt, and update linked titles',()=>{
  const {start,data,payment,bank}=fixture()
  const paid=post(data,payment,10)
  paid.assets=paid.assets.map(a=>a.id===bank.id?{...a,inactive:true}:a)
  const file={...receipt,name:'corrected.pdf'}
  const next=edit(paid,start,{name:'Updated',file})
  assert.deepEqual(row(next,start.event).file,file)
  assert.ok(next.transactions.every(t=>t.title.endsWith('Updated')))
  assert.throws(()=>edit(paid,start,{file:{...receipt,data:'invalid'}}),{status:400})
  assert.throws(()=>edit(paid,start,{date:'9999-01-01',due:'9999-01-01'}),{status:400})
  assert.throws(()=>apply(paid,{op:'removeTransaction',id:start.event}),{status:400})
})

test('Ordinary entries display Edit and linked edits target exactly the chosen posting, including closed loans',()=>{
  const {start,data,payment,agreement}=fixture()
  const closed=post(data,{...payment,principal:1000},20)
  const parse=html=>parseHTML('<html><body>'+html+'</body></html>').document
  const detail=parse(agreementBody(closed,agreement(closed)))
  assert.equal(detail.querySelector('[data-act="editAgreement"]').dataset.id,start.id)
  assert.equal(detail.querySelector('[data-act="editAgreement"]').textContent,'Edit loan')
  assert.match(detail.querySelector('.agreementSummary').textContent,/Amount lent AED 1,000.00/)
  const borrowing=fixture('borrow')
  assert.match(parse(agreementBody(borrowing.data,borrowing.agreement(borrowing.data))).querySelector('.agreementSummary').textContent,/Amount borrowed AED 1,000.00/)
  assert.equal(detail.querySelector('[data-act="collect"]'),null)
  assert.deepEqual([...detail.querySelectorAll('[data-act="editFinance"]')].map(el=>el.dataset.id),
    closed.transactions.filter(t=>t.id!==start.event).map(t=>t.id))
  const ordinary=['manual','sms','image','gmail'].map(source=>({
    id:uid(),title:'Example',type:'expense',date:start.date,amount:15,category:'Food',currency:'AED',source
  }))
  const list=parse(rows({data:closed,currency:'AED'},[...closed.transactions,...ordinary]))
  const buttons=[...list.querySelectorAll('[data-act="entry"]')]
  assert.deepEqual(buttons.map(b=>b.dataset.id),ordinary.map(t=>t.id))
  assert.ok(buttons.every(b=>b.textContent.includes('Edit')))
  assert.equal(list.querySelectorAll('button button').length,0)
  assert.deepEqual([...list.querySelectorAll('[data-act="editFinance"]')].map(el=>el.dataset.id),
    closed.transactions.map(t=>t.id))
})
