import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,balance,cardCycle,cardStatement,emiOutstanding,emptyState,installment} from '../web/ledger.mjs'
import {upcomingPayments} from '../web/payday.mjs'
import {cardAccountDetails,emiDetailsBody,emiHistory} from '../web/views.mjs'
import {parseCardStatement} from '../web/parse.mjs'
import {ingest} from '../server/gmail-alerts.mjs'

const uuid=()=>crypto.randomUUID()
const due='2025-01-31'
const bank={name:'Bank',id:uuid(),kind:'Bank',value:2000,currency:'AED'}
const loan={name:'Car',id:uuid(),kind:'Loan',value:300,currency:'AED',emi:{due,amount:100,day:31,left:3,balanceMode:'scheduled'}}
const card={name:'Visa',id:uuid(),kind:'Credit card',last4:'9876',currency:'AED',value:500,info:{limit:1000,billing:31,payment:7}}
const start=(a=loan)=>({...emptyState(),assets:[bank,a]})
const get=(d,a=loan)=>d.assets.find(x=>x.id===a.id)
const payment=(amount,extra={})=>({transactionId:uuid(),account:bank.id,date:due,amount,existing:false,...extra})
const pay=(d,amount,extra={})=>apply(d,{op:'emi',id:loan.id,due,payment:payment(amount),...extra})
const undo=(d,id=get(d).emi.history.at(-1).transactionId)=>apply(d,{op:'reverseEmi',id:loan.id,transactionId:id})
const change=(d,amount,extra={})=>apply(d,{op:'editEmi',id:loan.id,transactionId:get(d).emi.history.at(-1).transactionId,payment:{amount,account:bank.id,date:due},...extra})
test('split and corrected payments keep the original due date and count until the instalment is fully covered',()=>{
  const half=pay(start(),50),a=get(half)
  assert.equal(installment(a),50)
  assert.deepEqual([a.value,a.emi.due,a.emi.left],[250,due,3])
  assert.deepEqual(upcomingPayments(half,'AED','2025-01-31').rows.map(t=>t.amount),[50,100])
  assert.throws(()=>pay(half,50),/matching debit/)
  const complete=pay(half,50,{payment:payment(50,{distinct:true})})
  assert.deepEqual([get(complete).value,get(complete).emi.due,get(complete).emi.left],[200,'2025-02-28',2])
  assert.equal(balance(complete,bank),1900)
  assert.throws(()=>undo(complete,half.transactions[0].id),/more recent/)
  const revised=change(complete,40)
  assert.equal(balance(revised,bank),1910)
  assert.equal(installment(get(revised)),10)
  assert.equal(get(revised).emi.due,due)
  assert.equal(get(revised).emi.history.length,2)
  assert.match(emiHistory(revised,get(revised)),/Partial EMI remaining/)
  assert.match(emiDetailsBody(revised,revised.transactions[0]),/Edit payment/)
  assert.equal(balance(undo(undo(revised)),bank),2000)
  assert.equal(get(undo(undo(revised))).value,300)
})
test('principal split charges monthly interest once, schedule projections use the regular amount after this instalment',()=>{
  const d=start({...loan,emi:{...loan.emi,balanceMode:'principal',interestRate:12}})
  const split=pay(d,40)
  assert.equal(get(split).value,263)
  assert.equal(emiOutstanding(get(split),60),203)
  assert.deepEqual(upcomingPayments(split,'AED',due).rows.map(t=>t.amount),[60,100])
  const finished=pay(split,60)
  assert.equal(get(finished).value,get(pay(d,100)).value)
  assert.match(emiHistory(finished,get(finished)),/Interest, profit or fees AED 3.00/)
})
test('early instalment, extra principal and verified early settlement have distinct schedule effects and atomic reversal',()=>{
  const d=start({...loan,emi:{...loan.emi,balanceMode:'principal',interestRate:12,due:'2099-01-31'}})
  const early={due:'2099-01-31',early:true}
  const first=pay(d,100,early)
  assert.equal(get(first).emi.due,'2099-02-28')
  const extra=pay(d,60,{...early,purpose:'extra'})
  assert.equal(get(extra).value,240)
  assert.equal(get(extra).emi.due,'2099-01-31')
  const closed=pay(extra,230,{...early,purpose:'settlement'})
  assert.equal(get(closed).value,0)
  assert.equal(get(closed).emi.due,null)
  assert.match(emiHistory(closed,get(closed)),/Settlement rebate AED 10.00/)
  assert.match(emiDetailsBody(closed,closed.transactions[0]),/Settlement rebate AED 10.00/)
  const back=undo(closed)
  assert.equal(balance(back,bank),1940)
  assert.equal(get(back).value,240)
  assert.equal(get(back).emi.left,3)
  assert.throws(()=>pay(d,10,{...early,purpose:'extra',value:200}),/reduction/)
})
test('reversing a reused debit restores the original posting and reversing a reviewed alert returns it to pending',()=>{
  const item={title:'Card loan',id:uuid(),assetId:bank.id,type:'expense',category:'Bills',date:due,currency:'AED',source:'gmail',amount:100}
  const linked=pay({...start(),transactions:[item]},100,{payment:payment(100,{existing:true,transactionId:item.id})})
  assert.deepEqual(undo(change(linked,75)).transactions,[item])
  const alerted=pay({...start(),reviews:[item]},100,{payment:payment(100,{reviewId:item.id})})
  const d=undo(alerted)
  assert.deepEqual(d.reviews,[item])
  assert.equal(d.transactions.length,0)
})
const billed=(d,statement)=>apply(d,{id:card.id,op:'cardSettings',statement})
const bill={date:due,due:'2025-02-07',amount:300,minimum:25}
test('fixed monthly card cycle projects the next reminder without inventing a statement, and reconciles explicit same-day payments',()=>{
  const id=uuid()
  const paid=apply(billed(start(card),bill),{op:'cardPayment',id,other:uuid(),from:bank.id,card:card.id,amount:300,date:due})
  assert.equal(cardStatement(paid,card,due).remaining,300)
  assert.throws(()=>billed(paid,{...bill,sameDay:[uuid()]}),/statement date/)
  const cleared=billed(paid,{...bill,sameDay:[id]})
  assert.equal(cardStatement(cleared,card,due).remaining,0)
  assert.deepEqual(cardCycle(get(cleared,card),'2025-02-01'),{date:'2025-02-28',due:'2025-03-07'})
  const reminders=upcomingPayments(cleared,'AED','2025-02-21')
  assert.equal(reminders.cards[0].due,'2025-03-07')
  assert.equal(reminders.cards[0].estimated,true)
  assert.equal(reminders.total,0)
  const next=billed(cleared,{date:'2025-02-28',due:'2025-03-07',amount:200})
  assert.equal(get(next,card).statements.length,2)
  assert.equal(cardStatement(next,card,'2025-02-10').remaining,0)
  assert.equal(cardStatement(next,card,'2025-03-10').remaining,200)
  const html=cardAccountDetails({data:next},get(next,card))
  assert.match(html,/Statement history \(2\)/)
  assert.match(html,/Available credit · AED 800.00 · 20.0% used/)
  assert.doesNotMatch(cardAccountDetails({data:next,mask:true},get(next,card)),/800\.00|20\.0%/)
})
test('verified Gmail statement details never post spending, deduplicate on import and require a card-specific review',()=>{
  const text='Credit Card ending 9876 Statement date 31-JAN-2025, Total amount due AED 300.00, Minimum payment due AED 25, Payment due date 07 FEB 2025.'
  const conn={email:'owner@example.org',senders:['alert@bank.example'],auto:true,scan_from:'2025-01-01T00:00:00Z'}
  const message={id:'a',internalDate:Date.parse('2025-01-31T08:00:00Z'),payload:{
    headers:[{name:'From',value:'alert@bank.example'},
      {name:'Authentication-Results',value:'mx.google.com; dkim=pass header.i=@bank.example; dmarc=pass header.from=bank.example'}],
    mimeType:'text/plain',body:{data:Buffer.from(text).toString('base64url')}}}
  assert.equal(parseCardStatement('OTP 9900 '+text,due),null)
  assert.equal(parseCardStatement(text.replace('31-JAN','31-FEB'),due),null)
  const d=start(card)
  assert.equal(ingest(d,conn,message),'review')
  const [review]=d.reviews
  assert.equal(review.cardBill,true)
  assert.equal(review.amount,300)
  assert.equal(review.due,bill.due)
  assert.equal(review.assetId,card.id)
  assert.equal(ingest(d,conn,{...message,id:'b'}),'skipped')
  assert.equal(d.transactions.length,0)
  const confirmed=apply(d,{op:'cardSettings',id:card.id,statement:bill,reviewId:review.id})
  assert.equal(confirmed.reviews.length,0)
  assert.equal(confirmed.transactions.length,0)
  assert.equal(cardStatement(confirmed,card,due).remaining,300)
  assert.equal(ingest(confirmed,conn,{...message,id:'c'}),'skipped')
})
