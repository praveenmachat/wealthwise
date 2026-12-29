import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as uuid } from 'node:crypto'
import { apply, balance, cardPaymentCandidates, cardPaymentDuplicateMatches, cardPaymentReviewSide, cardStatement, emptyState, totals, warningsFor } from '../web/ledger.mjs'

const date='2026-09-12'
const asset=(kind,overrides={})=>({id:uuid(),kind,name:kind,currency:'AED',value:kind==='Bank'?5000:1000,last4:kind==='Bank'?'4321':'5678',...overrides})
const tx=(asset,props={})=>({id:uuid(),type:asset?.kind==='Credit card'?'income':'expense',assetId:asset?.id??null,currency:'AED',amount:500,date,source:'sms',title:'Imported debit or credit',category:'Other expense',...props})
const fixture=()=>{const bank=asset('Bank'),card=asset('Credit card'),cash=asset('Cash',{value:600}),other=asset('Bank',{last4:'9999'}),otherCard=asset('Credit card',{last4:'7777'});return {bank,card,cash,other,otherCard,data:{...emptyState(),assets:[bank,card,cash,other,otherCard]}}}
const payment=(f,props={})=>({op:'cardPayment',card:f.card.id,from:f.bank.id,amount:500,date,id:uuid(),other:uuid(),...props})
const statement=(f,props={})=>({op:'cardSettings',id:f.card.id,statement:{date:'2026-09-01',due:'2026-09-25',amount:900,minimum:100,...props}})
const current=(data,card)=>data.assets.find(a=>a.id===card.id)
const freeze=o=>{if(o&&typeof o==='object'&&!Object.isFrozen(o)){Object.values(o).forEach(freeze);Object.freeze(o)}return o}

test('partial and full card settlement changes bank and card balances without being a monthly expense or income',()=>{
  const f=fixture()
  const purchase=tx(f.card,{type:'expense',amount:300})
  const bought=apply(f.data,{op:'transaction',item:purchase})
  const original=totals(bought,'AED','2026-09')
  const partial=apply(freeze(bought),payment(f))
  assert.equal(balance(partial,f.bank),4500)
  assert.equal(balance(partial,f.card),800)
  assert.equal(current(partial,f.card).payingAccount,f.bank.id)
  assert.equal(partial.transactions.length,3)
  const after=totals(partial,'AED','2026-09')
  assert.equal(after.expense,300)
  assert.equal(after.income,0)
  assert.equal(after.net,original.net)
  const full=apply(partial,payment(f,{amount:800,date:'2026-09-20'}))
  assert.equal(balance(full,f.bank),3700)
  assert.equal(balance(full,f.card),0)
  assert.equal(totals(full,'AED','2026-09').expense,300)
  assert.equal(balance(bought,f.card),1300)
})

test('generic bank-to-card transfer uses same duplicate and overpay rules and legacy pairs stay editable',()=>{
  const f=fixture(),move={op:'transfer',id:uuid(),other:uuid(),date,amount:500,from:f.bank.id,to:f.card.id}
  const posted=apply(f.data,move)
  assert.equal(balance(posted,f.card),500)
  assert.throws(()=>apply(posted,{...move,id:uuid(),other:uuid()}),/matching payment/i)
  assert.throws(()=>apply(posted,{...move,id:uuid(),other:uuid(),amount:800}),/credit balance/i)
  const legacyData={...f.data,transactions:[
    {id:move.id,transferId:move.id,type:'transferOut',assetId:f.bank.id,date,amount:500,currency:'AED',title:'To card',category:'Transfer',source:'manual'},
    {id:move.other,transferId:move.id,type:'transferIn',assetId:f.card.id,date,amount:500,currency:'AED',title:'From bank',category:'Transfer',source:'manual'}
  ]}
  const edited=apply(legacyData,payment(f,{editId:move.id,amount:400}))
  assert.equal(balance(edited,f.card),600)
  assert.equal(edited.transactions.length,2)
  assert.equal(edited.transactions.find(t=>t.type==='transferOut').id,move.id)
})

test('same payment is blocked regardless of freshly generated IDs; explicit separate payment or overpayment can be confirmed',()=>{
  const f=fixture(),first=payment(f)
  const paid=apply(f.data,first)
  assert.throws(()=>apply(paid,payment(f)),/matching payment/i)
  assert.throws(()=>apply(paid,payment(f,{from:f.other.id})),/matching payment/i)
  const separate=apply(paid,payment(f,{distinct:true,from:f.other.id}))
  assert.equal(balance(separate,f.card),0)
  assert.throws(()=>apply(separate,payment(f,{amount:200})),/credit balance/i)
  const credit=apply(separate,payment(f,{amount:200,overpay:true}))
  assert.equal(balance(credit,f.card),-200)
  assert.equal(totals(credit,'AED','2026-09').income,0)
  // Unrelated bank-to-bank transfer is still supported.
  const moved=apply(credit,{op:'transfer',from:f.bank.id,to:f.other.id,amount:500,date,id:uuid(),other:uuid()})
  assert.equal(balance(moved,f.other),5000)
})

test('matching existing bank debit and card receipt reclassifies both in place, preserving original dates and sources',()=>{
  const f=fixture(),debit=tx(f.bank),receipt=tx(f.card,{date:'2026-09-13',source:'gmail'})
  let data=apply(f.data,{op:'transaction',item:debit})
  data=apply(data,{op:'transaction',item:receipt})
  assert.equal(balance(data,f.bank),4500)
  assert.equal(balance(data,f.card),500)
  assert.equal(totals(data,'AED','2026-09').expense,500)
  assert.equal(totals(data,'AED','2026-09').income,500)
  const matched=cardPaymentCandidates(data,f.card,date,500,f.bank.id)
  assert.deepEqual(matched.bankTx,[debit])
  assert.deepEqual(matched.cardTx.map(t=>t.id),[receipt.id])
  assert.throws(()=>apply(data,payment(f)),/matching payment/i)
  const next=apply(freeze(data),payment(f,{bankTx:debit.id,cardTx:receipt.id}))
  assert.equal(next.transactions.length,2)
  assert.equal(balance(next,f.bank),4500)
  assert.equal(balance(next,f.card),500)
  assert.equal(totals(next,'AED','2026-09').expense,0)
  assert.equal(totals(next,'AED','2026-09').income,0)
  assert.equal(next.transactions.find(t=>t.id===debit.id).type,'transferOut')
  assert.equal(next.transactions.find(t=>t.id===receipt.id).date,receipt.date)
  assert.equal(next.transactions.find(t=>t.id===receipt.id).source,receipt.source)
  assert.throws(()=>apply(next,{op:'removeTransaction',id:debit.id}),/linked/i)
  const edited=apply(next,payment(f,{editId:debit.id}))
  assert.equal(edited.transactions.find(t=>t.id===receipt.id).date,receipt.date)
  const deleted=apply(next,{op:'removeCardPayment',id:debit.id})
  assert.equal(deleted.transactions.length,0)
  assert.equal(balance(deleted,f.bank),5000)
  assert.equal(balance(deleted,f.card),1000)
})

test('reusing only one existing posting creates only the missing side and does not debit the bank twice',()=>{
  const f=fixture(),debit=tx(f.bank)
  const data=apply(f.data,{op:'transaction',item:debit})
  const next=apply(data,payment(f,{bankTx:debit.id}))
  assert.equal(next.transactions.length,2)
  assert.equal(balance(next,f.bank),4500)
  assert.equal(balance(next,f.card),500)
  assert.equal(totals(next,'AED','2026-09').expense,0)
})

test('pending payment alerts reconcile atomically and later card receipt can match the existing pair',()=>{
  const f=fixture(),debit=tx(f.bank,{cardPaymentSide:'bank',cardPaymentCardLast4:f.card.last4}),receipt=tx(f.card,{cardPaymentSide:'card',source:'gmail',date:'2026-09-13',cardPaymentBankLast4:f.bank.last4})
  const data={...f.data,reviews:[debit],processed:['already-seen']}
  assert.equal(cardPaymentReviewSide(data,debit),'bank')
  assert.throws(()=>apply(data,{op:'transaction',item:{...tx(f.bank),id:uuid()},reviewId:debit.id,confirmed:true}),/linked transfer/i)
  assert.throws(()=>apply(data,payment(f)),/matching payment/i)
  const op=payment(f,{reviewIds:[debit.id]})
  const first=apply(freeze(data),op)
  assert.equal(first.reviews.length,0)
  assert.equal(first.transactions.length,2)
  assert.equal(first.transactions.find(t=>t.type==='transferOut').source,'sms')
  const withReceipt={...first,reviews:[receipt]}
  assert.equal(cardPaymentDuplicateMatches(withReceipt,receipt).length,1)
  assert.match(warningsFor(withReceipt,receipt)[0],/credit card payment/i)
  const reconciled=apply(withReceipt,payment(f,{matchId:op.id,reviewIds:[receipt.id],date:receipt.date}))
  assert.deepEqual(reconciled.transactions,first.transactions)
  assert.deepEqual(reconciled.processed,data.processed)
  assert.equal(reconciled.reviews.length,0)
  assert.equal(balance(reconciled,f.bank),4500)
  assert.equal(balance(reconciled,f.card),500)
  assert.throws(()=>apply(reconciled,payment(f,{matchId:op.id,reviewIds:[receipt.id]})),/matching card-payment alerts/i)
  const both=apply({...f.data,reviews:[debit,receipt]},payment(f,{reviewIds:[receipt.id,debit.id]}))
  assert.equal(both.transactions.length,2)
  assert.equal(both.reviews.length,0)
  assert.equal(both.transactions.find(t=>t.type==='transferIn').date,receipt.date)
})

test('ambiguous or wrong-account alerts cannot be silently consumed; candidate date, IDs, amounts and hint checks enforced',()=>{
  const f=fixture(),wrongCard=tx(f.bank,{cardPaymentSide:'bank',cardPaymentCardLast4:f.otherCard.last4}),wrongBank=tx(f.card,{cardPaymentSide:'card',cardPaymentBankLast4:f.other.last4}),missing=tx(f.bank,{amount:null,cardPaymentSide:'bank'}),old=tx(f.card,{date:'2026-09-02'}),wrongAmt=tx(f.card,{amount:501}),unknown=tx(null,{type:null,cardPaymentSide:'unknown'}),duplicate=tx(f.bank,{cardPaymentSide:'bank'}),debit=tx(f.bank,{cardPaymentSide:'bank'})
  const data={...f.data,reviews:[wrongCard,wrongBank,missing,old,wrongAmt,unknown,duplicate,debit]}
  const candidates=cardPaymentCandidates(data,f.card,date,500,f.bank.id)
  assert.deepEqual(candidates.reviews,[unknown,duplicate,debit])
  for(const r of [wrongCard,wrongBank,missing,old,wrongAmt])assert.throws(()=>apply(data,payment(f,{reviewIds:[r.id],distinct:true})),/matching card-payment alerts/i)
  assert.throws(()=>apply(data,payment(f,{reviewIds:[duplicate.id,debit.id],distinct:true})),/one alert per/i)
  assert.throws(()=>apply(data,payment(f,{reviewIds:[unknown.id,debit.id],distinct:true})),/one alert per/i)
  assert.throws(()=>apply(data,payment(f,{reviewIds:[debit.id]})),/matching payment/i)
  const saved=apply(data,payment(f,{reviewIds:[debit.id],distinct:true}))
  assert.equal(saved.reviews.length,data.reviews.length-1)
  assert.equal(saved.transactions.length,2)
})

test('ordinary bank debits and card receipts near a recorded payment trigger separate transaction confirmation',()=>{
  const f=fixture(),paid=apply(f.data,payment(f))
  for(const a of [f.bank,f.card]){
    const ordinary=tx(a,{date:'2026-09-13'})
    assert.equal(cardPaymentDuplicateMatches(paid,ordinary).length,1)
    assert.throws(()=>apply(paid,{op:'transaction',item:ordinary,confirmed:true}),/credit card payment/i)
    assert.equal(apply(paid,{op:'transaction',item:ordinary,confirmed:true,distinctCard:true}).transactions.length,3)
  }
  assert.equal(cardPaymentDuplicateMatches(paid,tx(f.other)).length,0)
  assert.equal(cardPaymentDuplicateMatches(paid,tx(f.card,{type:'expense'})).length,0)
  assert.equal(cardPaymentDuplicateMatches(paid,tx(f.bank,{amount:501})).length,0)
  assert.equal(cardPaymentDuplicateMatches(paid,tx(f.bank,{date:'2026-09-20'})).length,0)
  assert.equal(cardPaymentDuplicateMatches(paid,tx(null)).length,1)
  assert.equal(cardPaymentDuplicateMatches(paid,tx(null,{date:'2026-09-13'})).length,0)
})

test('statement balance, minimum due, overdue and corrections are based on actual transfer payments rather than current debt',()=>{
  const f=fixture()
  let data=apply(f.data,{...statement(f),account:f.bank.id,billing:1,payment:25})
  assert.equal(current(data,f.card).info.billing,1)
  assert.equal(current(data,f.card).info.payment,25)
  assert.equal(cardStatement(data,f.card.id,'2026-09-12').remaining,900)
  assert.equal(cardStatement(data,f.card,'2026-09-12').remaining,900)
  // Statement balance does not move for purchases after billing or for
  // previous/on-statement-date payments.
  data=apply(data,{op:'transaction',item:tx(f.card,{type:'expense',amount:300})})
  data=apply(data,payment(f,{date:'2026-09-01',amount:100}))
  const op=payment(f,{amount:500})
  data=apply(data,op)
  const due=cardStatement(data,f.card.id,'2026-09-26')
  assert.equal(balance(data,f.card),700)
  assert.equal(due.paid,500)
  assert.equal(due.remaining,400)
  assert.equal(due.minimumRemaining,0)
  assert.equal(due.overdue,true)
  assert.equal(due.minimumOverdue,false)
  assert.equal(cardStatement(data,f.card.id,'2026-09-11').remaining,900)
  const changed=apply(data,payment(f,{editId:op.id,amount:200}))
  assert.equal(cardStatement(changed,f.card.id,'2026-09-26').remaining,700)
  const deleted=apply(changed,{op:'removeCardPayment',id:op.id})
  assert.equal(cardStatement(deleted,f.card.id,'2026-09-26').remaining,900)
  assert.equal(cardStatement(deleted,f.card.id,'2026-09-26').minimumOverdue,true)
  const newStatement=apply(deleted,statement(f,{date:'2026-10-01',due:'2026-10-25',amount:500,minimum:null}))
  assert.equal(cardStatement(newStatement,f.card.id,'2026-10-26').minimumRemaining,null)
  const cleared=apply(newStatement,{op:'cardSettings',id:f.card.id,statement:null,account:null,billing:null})
  assert.equal(cardStatement(cleared,f.card.id,'2026-11-01'),null)
  assert.equal(current(cleared,f.card).payingAccount,undefined)
  assert.equal(current(cleared,f.card).info.billing,undefined)
  assert.equal(current(cleared,f.card).info.payment,25)
})

test('statement and default payer survive card asset edit and current balance reconciliation',()=>{
  const f=fixture(),setup=apply(f.data,{...statement(f),account:f.bank.id,payment:20,billing:5})
  const edited=apply(setup,{op:'account',id:f.card.id,kind:'Credit card',name:'Renamed',currency:'AED',value:1000,last4:f.card.last4,current:800,billing:5,payment:20})
  assert.equal(current(edited,f.card).payingAccount,f.bank.id)
  assert.equal(current(edited,f.card).statement.amount,900)
  assert.equal(balance(edited,current(edited,f.card)),800)
  assert.throws(()=>apply(setup,{op:'account',id:f.card.id,kind:'Credit card',name:'Renamed',currency:'INR',value:1000,last4:f.card.last4}),/clear the card statement/i)
  for(const invalid of [
    {account:f.card.id},{billing:32},{payment:0},{statement:{date:'2026-09-10',due:'2026-09-01',amount:500}},
    {statement:{date:'2026-09-01',due:'2026-09-25',amount:500,minimum:600}},
    {statement:{date:'2026-09-01',due:'2026-09-25',amount:500.125}}
  ])assert.throws(()=>apply(setup,{op:'cardSettings',id:f.card.id,...invalid}),{status:400})
})

test('reject invalid amounts, future dates, non-bank payer, currency mismatches and unsafe pair removal',()=>{
  const f=fixture(),currencyCard=asset('Credit card',{currency:'INR'}),bad={...f.data,assets:[...f.data.assets,currencyCard]}
  for(const props of [{amount:0},{amount:500.001},{date:'2090-01-01'},{from:f.otherCard.id},{card:currencyCard.id},{card:'invalid'}])
    assert.throws(()=>apply(bad,payment(f,props)),{status:400})
  const moved=apply(f.data,{op:'transfer',from:f.bank.id,to:f.other.id,amount:100,date,id:uuid(),other:uuid()})
  assert.throws(()=>apply(moved,{op:'removeCardPayment',id:moved.transactions[0].transferId}),/existing credit card payment/i)
})
