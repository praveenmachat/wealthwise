import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,balance,emptyState,investmentTotals,totals,warningsFor} from '../web/ledger.mjs'
import {candidates} from '../web/operations.mjs'

const id=()=>crypto.randomUUID()
const date='2025-07-07',settled='2025-07-09',currency='INR'
const account={id:id(),kind:'Bank',name:'Settlement account',value:2000,currency}
const stock={id:id(),kind:'Stocks',name:'First company',value:70,currency,
  holding:{symbol:'FIRST',quantity:5,averageCost:10,price:14}}
const start=()=>({...emptyState(),assets:structuredClone([account,stock])})
const buy=(extra={})=>({id:id(),holding:stock.id,symbol:'FIRST',side:'buy',quantity:5,rate:12.5,brokerage:0.5,date,...extra})
const second=(extra={})=>({id:id(),holding:id(),create:true,symbol:'SECOND',side:'buy',quantity:4,rate:31.27,date,...extra})
const batch=(rows=[buy(),second()],opts={})=>({op:'importTrades',id:id(),account:account.id,currency,source:'image',rows,...opts})
const payment=(amount,extra={})=>({id:id(),type:'expense',assetId:account.id,date:settled,currency,
  amount,title:'Bank settlement',category:'Other',source:'sms',...extra})
const posted=item=>apply(start(),{op:'transaction',item})
const position=(data,key=stock.id)=>data.assets.find(a=>a.id===key).holding
const cash=data=>balance(data,account)
const reverse=(data,id)=>apply(data,{op:'reverseInvestment',id})

test('one report buys existing and new shares, includes fees and keeps spending separate',()=>{
  const order=batch([buy({reference:'FILL0001'}),second()],{broker:'Demo Investments',exchange:'NSE'})
  const data=apply(start(),order),h=position(data),other=position(data,order.rows[1].holding)
  assert.equal(cash(data),1811.92)
  assert.equal(data.transactions.length,2)
  assert.ok(data.transactions.every(t=>t.type==='investment'&&t.assetId===account.id&&t.currency===currency))
  assert.equal(data.transactions.find(t=>t.holdingId===stock.id).brokerage,0.5)
  assert.deepEqual([h.quantity,h.averageCost,h.price],[10,11.3,14])
  assert.deepEqual([other.symbol,other.quantity,other.averageCost],['SECOND',4,31.27])
  assert.equal(investmentTotals(data,currency,'2025-07').paid,188.08)
  assert.equal(totals(data,currency,'2025-07').expense,0)
})

test('selling shares credits only the proceeds after fees and realizes the cost of shares sold',()=>{
  const data=apply(start(),batch([buy()],{source:'sms'}))
  const sale=buy({side:'sell',date:settled,quantity:4,rate:15.25,brokerage:1})
  const next=apply(data,batch([sale],{source:'manual'}))
  assert.equal(cash(next),1997)
  assert.equal(position(next).quantity,6)
  assert.equal(position(next).averageCost,11.3)
  const trade=next.transactions.find(t=>t.type==='redemption')
  assert.deepEqual([trade.amount,trade.cost,trade.quantity],[60,45.2,4])
  assert.equal(investmentTotals(next,currency,'2025-07').realized,14.8)
  assert.equal(totals(next,currency,'2025-07').income,0)
  assert.equal(cash(reverse(next,trade.id)),cash(data))
})

test('invalid rows reject the whole import including any earlier additions',()=>{
  const data=start(),before=structuredClone(data)
  for(const invalid of [
    {side:'sell',quantity:6},{side:'sell',rate:0.05,brokerage:1},{quantity:0},{quantity:-1},
    {rate:0},{rate:NaN},{brokerage:-0.5},{brokerage:0.001},{date:'2025-02-30'},
    {side:'hold'},{holding:account.id},{holding:id()},{symbol:''}
  ]){
    assert.throws(()=>apply(data,batch([second(),buy(invalid)])))
    assert.deepEqual(data,before)
  }
  const incomplete=start()
  delete position(incomplete).averageCost
  assert.throws(()=>apply(incomplete,batch([buy()])))
  delete position(incomplete).quantity
  assert.throws(()=>apply(incomplete,batch([buy()])))
})

test('trades require an active bank or cash account in the trade currency',()=>{
  const data=start()
  assert.throws(()=>apply(data,batch([])))
  assert.throws(()=>apply(data,batch([buy()],{account:id()})))
  assert.throws(()=>apply(data,batch([buy()],{currency:'USD'})))
  assert.throws(()=>apply(data,batch([buy()],{source:'unverified'})))
  for(const patch of [{kind:'Credit card'},{inactive:true},{currency:'USD'}]){
    assert.throws(()=>apply({...data,assets:[{...account,...patch},stock]},batch([buy()])))
  }
  assert.throws(()=>apply({...data,assets:[account,{...stock,currency:'USD'}]},batch([buy()])))
  const wallet={...account,kind:'Cash'}
  const next=apply({...data,assets:[wallet,stock]},batch([buy()]))
  assert.equal(balance(next,wallet),1937)
})

test('duplicate imports and repeated rows cannot post twice even when the input method changes',()=>{
  const order=batch([buy()]),data=apply(start(),order)
  assert.throws(()=>apply(data,order))
  assert.throws(()=>apply(data,batch([buy()],{source:'sms'})))
  assert.throws(()=>apply(start(),batch([buy(),buy()])))
  const row=buy()
  assert.throws(()=>apply(start(),batch([row,second({id:row.id})])))
  assert.equal(cash(data),1937)
})

test('a matched bank debit and pending alert are reused separately with their settlement dates',()=>{
  const item=payment(63),alert=payment(125.08,{source:'gmail'})
  const data={...posted(item),reviews:[alert],processed:['message-id']}
  const order=batch([buy({match:'posted:'+item.id}),second({match:'alert:'+alert.id})])
  const next=apply(data,order)
  assert.equal(next.transactions.length,2)
  assert.equal(next.transactions.find(t=>t.id===item.id).holdingId,stock.id)
  assert.ok(next.transactions.every(t=>t.date===settled))
  assert.equal(cash(next),1811.92)
  assert.equal(totals(next,currency,'2025-07').expense,0)
  assert.deepEqual(next.reviews,[])
  assert.deepEqual(next.processed,data.processed)
  assert.deepEqual(reverse(next,item.id).transactions.find(t=>t.id===item.id),item)
})

test('an identical amount requires an explicit decision and matching a sale removes income',()=>{
  const debit=payment(63),data=posted(debit)
  assert.throws(()=>apply(data,batch([buy()])))
  const separate=apply(data,batch([buy()],{distinct:true}))
  assert.equal(cash(separate),1874)
  assert.equal(totals(separate,currency,'2025-07').expense,63)
  const credit=payment(62,{type:'income'})
  const sale=buy({side:'sell',match:'posted:'+credit.id})
  const next=apply(posted(credit),batch([sale]))
  assert.equal(cash(next),2062)
  assert.equal(next.transactions.length,1)
  assert.equal(next.transactions[0].type,'redemption')
  assert.equal(totals(next,currency,'2025-07').income,0)
  assert.equal(position(next).quantity,0)
})

test('one bank debit spanning two trades is split once and restored as a unit from either trade',()=>{
  const item=payment(188.08),data=posted(item)
  assert.throws(()=>apply(data,batch()))
  const next=apply(data,batch(undefined,{match:'posted:'+item.id}))
  assert.equal(cash(next),cash(data))
  assert.equal(next.transactions.length,2)
  assert.equal(next.transactions.find(t=>t.id===item.id).holdingId,stock.id)
  assert.ok(next.transactions.every(t=>t.date===settled))
  assert.equal(totals(next,currency,'2025-07').expense,0)
  for(const t of next.transactions){
    const replacement={op:'invest',id:t.id,account:account.id,holding:t.holdingId,type:'investment',
      date:t.date,amount:t.amount,quantity:t.quantity,brokerage:t.brokerage||0,existing:!!t.correction.original}
    assert.throws(()=>apply(next,{op:'editInvestment',id:t.id,replacement}))
    const undone=reverse(next,t.id)
    assert.equal(cash(undone),cash(data))
    assert.deepEqual(undone.transactions,data.transactions)
    assert.equal(position(undone).quantity,5)
    assert.equal(position(undone).averageCost,10)
    assert.equal(totals(undone,currency,'2025-07').expense,188.08)
  }
})

test('a combined pending bank alert is consumed once without creating an extra expense',()=>{
  const alert=payment(188.08,{source:'gmail'}),other=payment(50,{source:'gmail'})
  const data={...start(),reviews:[alert,other]}
  const next=apply(data,batch(undefined,{match:'alert:'+alert.id}))
  assert.deepEqual(next.reviews,[other])
  assert.equal(cash(next),1811.92)
  assert.equal(next.transactions.length,2)
  assert.equal(totals(next,currency,'2025-07').expense,0)
})

test('mismatched, stale and already allocated payments cannot be consumed as trade matches',()=>{
  for(const extra of [{amount:62.99},{date:'2025-07-15'},{type:'income'},{currency:'USD'},
    {assetId:id()},{emiLoanId:id()},{refundCount:1},{transferId:id()},{holdingId:id()}]){
    const item=payment(63,extra)
    assert.throws(()=>apply({...start(),transactions:[item]},batch([buy({match:'posted:'+item.id})])))
  }
  const item=payment(188.08),opts={match:'posted:'+item.id}
  assert.throws(()=>apply(posted(item),batch([buy(),second({date:'2025-07-08'})],opts)))
  assert.throws(()=>apply(posted(item),batch([buy(),second({rate:31.28})],opts)))
  assert.throws(()=>apply(start(),batch([buy({match:'alert:'+id()})])))
})

test('later bank alerts match either a single trade or the batch total without a second debit',()=>{
  const data=apply(start(),batch())
  for(const amount of [63,125.08,188.08]){
    const alert=payment(amount,{source:'gmail'})
    assert.ok(warningsFor(data,alert).length)
    assert.ok(warningsFor(data,{...alert,source:'sms'}).length)
    const [match]=candidates(data,alert)
    assert.ok(match)
    const next=apply({...data,reviews:[alert]},{op:'matchAlert',id:match.id,reviewId:alert.id,assetId:account.id})
    assert.deepEqual(next.reviews,[])
    assert.equal(cash(next),cash(data))
    assert.equal(next.transactions.length,2)
  }
  for(const extra of [{assetId:id()},{type:'income'},{currency:'USD'},{amount:188.09}]){
    assert.deepEqual(candidates(data,payment(188.08,extra)),[])
  }
})

test('a purchase already in a holdings snapshot records cash only and reverses without revaluing',()=>{
  const original=start(),prior=structuredClone(original)
  delete original.assets[1].holding.price
  const before=structuredClone(original)
  const action=batch([buy({alreadyHeld:true})])
  const d=apply(original,action)
  assert.deepEqual(original,before)
  assert.deepEqual(position(d),position(original))
  assert.equal(d.assets[1].value,original.assets[1].value)
  assert.equal(cash(d),1937)
  assert.equal(investmentTotals(d,currency,'2025-07').paid,63)
  assert.throws(()=>apply(d,batch([buy()])))
  assert.throws(()=>apply(d,{op:'editInvestment',id:d.transactions[0].id,replacement:{}}))
  assert.deepEqual(reverse(d,d.transactions[0].id),original)
  for(const row of [buy({side:'sell'}),buy({quantity:6}),second()]){
    assert.throws(()=>apply(prior,batch([{...row,alreadyHeld:true}])))
  }
  assert.throws(()=>apply(prior,batch([buy({quantity:3,alreadyHeld:true}),buy({quantity:4,alreadyHeld:true})])))
})

test('independent fills can share an amount with unique references and are deduplicated on retry',()=>{
  const a=buy({reference:'TEST-21'}),b=buy({reference:'TEST-22'})
  const d=apply(start(),batch([a,b]))
  assert.equal(position(d).quantity,15)
  assert.throws(()=>apply(d,batch([buy({reference:'test-21',rate:14})])))
  assert.throws(()=>apply(d,batch([buy({brokerage:0.6})])))
  assert.equal(position(reverse(d,b.id)).quantity,10)
})

test('bank date is optional, carries the payment, and does not change the fill identity',()=>{
  const d=apply(start(),batch([buy()],{settlement:settled}))
  assert.equal(balance(d,account,date),2000)
  assert.equal(cash(d),1937)
  assert.equal(d.transactions[0].trade.date,date)
  assert.equal(d.transactions[0].date,settled)
  assert.throws(()=>apply(d,batch([buy()])))
  assert.throws(()=>apply(start(),batch([buy()],{settlement:'2025-07-06'})))
  assert.throws(()=>apply(start(),batch([buy()],{settlement:'2025-07-30'})))
})

test('replaying a guessed new holding or mismatched stock symbol cannot double book a position',()=>{
  assert.throws(()=>apply(start(),batch([second({symbol:' first '})])))
  assert.throws(()=>apply(start(),batch([buy({symbol:'OTHER'})])))
  assert.throws(()=>apply(start(),batch([buy({symbol:'<script>'})])))
  assert.throws(()=>apply(start(),batch([buy({text:'a broker message'})])))
  const reused=payment(63)
  const data=posted(reused)
  assert.throws(()=>apply(data,batch([buy({match:'posted:'+reused.id}),second({quantity:3,rate:21,match:'posted:'+reused.id})])))
})
