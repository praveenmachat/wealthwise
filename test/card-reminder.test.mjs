import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as uid} from 'node:crypto'
import {apply,cardCycle,cardReminder,emptyState} from '../web/ledger.mjs'
import {projectPayday,upcomingPayments} from '../web/payday.mjs'

const today='2032-01-01'
function fixture(t,info={billing:12,payment:6}){
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2031-12-31T21:00:00Z')}) // Jan 1 in Dubai
  const bank={id:uid(),kind:'Bank',currency:'USD',value:1000,name:'Checking'}
  const card={id:uid(),kind:'Credit card',currency:'USD',value:250,name:'Blue',info}
  const other={...card,id:uid(),name:'Green'}
  const data={...emptyState(),assets:[bank,card,other],budget:{date:'2032-01-21',items:[]}}
  const action={op:'cardReminder',id:card.id,...cardCycle(card,today),reason:'paid'}
  const reminder=(d,day=today)=>cardReminder(d,d.assets.find(a=>a.id===card.id),day)
  const row=(d,day=today)=>upcomingPayments(d,'USD',day).cards.find(r=>r.id===card.id)
  const payment={op:'cardPayment',card:card.id,from:bank.id,id:uid(),other:uid(),date:'2031-12-22',amount:200}
  return {bank,card,other,data,action,reminder,row,payment}
}

test('A recorded payment is evidence only. Resolving and reopening preserve both balances and reserves',t=>{
  const {data,other,action,reminder,row,payment}=fixture(t)
  assert.equal(reminder(apply(data,{...payment,amount:250})),null)
  const posted=apply(data,payment)
  const original=structuredClone(posted)
  assert.deepEqual(reminder(posted).payments.map(p=>p.incoming.amount),[200])
  assert.equal(reminder(posted).reason,null)
  assert.equal(row(posted).estimated,true)
  const closed=apply(posted,action)
  assert.equal(reminder(closed).reason,'paid')
  assert.equal(row(closed).amount,50)
  assert.equal(row(closed).due,null)
  assert.ok(!row(closed).estimated)
  assert.equal(row(closed).balanceKind,'other')
  assert.equal(upcomingPayments(closed,'USD',today).cards.find(r=>r.id===other.id).estimated,true)
  assert.deepEqual(closed.transactions,original.transactions)
  assert.deepEqual(projectPayday(closed,'USD',today),projectPayday(original,'USD',today))
  assert.deepEqual(posted,original)
  const reopened=apply(closed,{...action,reason:'reopen'})
  assert.equal(reminder(reopened).reason,null)
  assert.deepEqual(row(reopened),row(posted))
  assert.deepEqual(reopened.transactions,original.transactions)
})

test('Resolutions expire at the next billing cycle and stale or invalid requests are rejected',t=>{
  const {data,bank,action,reminder,row}=fixture(t)
  for(const patch of [{date:null},{due:'2032-02-06'},{reason:'ignoreForever'},{id:bank.id},{amount:10}]){
    assert.throws(()=>apply(data,{...action,...patch}),{status:400})
  }
  const closed=apply(data,{...action,reason:'nothingDue'})
  assert.equal(reminder(closed,'2032-01-11').reason,'nothingDue')
  assert.equal(reminder(closed,'2032-01-12').reason,null)
  assert.equal(row(closed,'2032-01-12').due,'2032-02-06')
  t.mock.timers.setTime(Date.parse('2032-01-12T12:00:00Z'))
  assert.throws(()=>apply(closed,{...action,reason:'reopen'}),{status:400})
})

test('A verified bill overrides a resolution and remains payable until covered',t=>{
  const {data,card,action,payment,reminder}=fixture(t)
  const closed=apply(apply(data,payment),action)
  const bill=amount=>apply(closed,{op:'cardSettings',id:card.id,statement:{date:action.date,due:action.due,amount}})
  const partial=bill(230)
  assert.equal(reminder(partial),null)
  assert.equal(upcomingPayments(partial,'USD',today).total,30)
  assert.throws(()=>apply(partial,action),{status:400})
  assert.equal(reminder(bill(200)),null,'Do not prompt before the next billing date')
})

test('A card with only a payment day can resolve just its current estimate',t=>{
  const {data,action,reminder,row}=fixture(t,{payment:6})
  assert.equal(action.date,null)
  const closed=apply(data,{...action,reason:'nothingDue'})
  assert.equal(row(closed).due,null)
  assert.equal(reminder(closed,'2032-01-07').reason,null)
  assert.equal(row(closed,'2032-01-07').due,'2032-02-06')
})

test('Renaming the card and adding purchases keep the resolution, changing its schedule resets it',t=>{
  const {data,card,action,reminder,row}=fixture(t)
  const {id,kind,currency,value}=card
  const account={op:'account',id,kind,currency,value,name:'Renamed',...card.info}
  const renamed=apply(apply(data,action),account)
  const spent=apply(renamed,{op:'transaction',item:{id:uid(),assetId:id,date:today,amount:20,
    currency,type:'expense',title:'Lunch',category:'Dining',source:'manual'}})
  assert.equal(reminder(spent).reason,'paid')
  assert.equal(row(spent).amount,270)
  assert.equal(row(spent).due,null)
  for(const update of [{...account,payment:9},{op:'cardSettings',id,payment:9}]){
    const revised=apply(spent,update)
    assert.equal(reminder(revised).due,'2032-01-09')
    assert.equal(reminder(apply(revised,account)).reason,null)
  }
})

test('A paid statement issued a day early is not prompted again for the same due date',t=>{
  const {data,card,action,payment,reminder,row}=fixture(t)
  const paid=apply(apply(data,payment),{op:'cardSettings',id:card.id,
    statement:{date:'2031-12-11',due:action.due,amount:200}})
  assert.equal(reminder(paid),null)
  assert.equal(row(paid).due,null)
  assert.equal(row(paid,'2032-01-12').due,'2032-02-06')
})
