import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,emptyState} from '../web/ledger.mjs'
import {projectPayday,upcomingPayments} from '../web/payday.mjs'

import {randomUUID as uid} from 'node:crypto'
const asset=(kind,value,props={})=>({id:uid(),name:kind,kind,value,currency:'AED',...props})
const item=(due,amount,props={})=>({id:uid(),name:'Utility',due,amount,currency:'AED',repeat:'once',day:Number(due.slice(-2)),paid:false,...props})
const workspace=(date,assets,items=[],transactions=[])=>({...emptyState(),assets,transactions,budget:{date,accounts:null,items}})
const tx=(a,type,amount,date='2026-12-25')=>({id:uid(),assetId:a.id,type,currency:a.currency,amount,date,title:'Entry',source:'manual',category:'Groceries'})

test('Upcoming payments use 30 days, independent of saved payday, excluding settled and incoming amounts',()=>{
  const data=workspace('2026-12-26',[
    asset('Loan',95,{emi:{amount:100,left:1,day:3,due:'2027-01-03'}}),
    asset('Loan',0,{emi:{amount:50,left:0,due:null}}),
    asset('Other',8000,{agreement:{due:'2026-12-26'}}),
    asset('Loan',50.05,{agreement:{due:'2026-12-25'}}),
    asset('Loan',0,{agreement:{due:'2026-12-25'}}),
    asset('Fund',200,{sips:[
      {status:'Cancelled',amount:15,due:'2026-12-27'},
      {status:'Active',amount:20,due:'2027-01-01',end:'2026-12-31'},
      {status:'Active',amount:30,due:'2027-01-02'}
    ]})
  ],[item('2027-01-23',50.03),item('2027-01-24',5),item('2026-12-24',10),item('2027-01-11',100,{paid:true})])
  const original=structuredClone(data)
  const {rows,through,total}=upcomingPayments(data,'AED','2026-12-25')
  assert.equal(through,'2027-01-23')
  assert.deepEqual(rows.map(r=>[r.kind,r.due,r.value]),[
    ['Other','2026-12-24',10],['Borrowed','2026-12-25',50.05],['SIPs','2027-01-02',30],
    ['EMIs','2027-01-03',95],['Other','2027-01-23',50.03]
  ])
  assert.equal(rows[2].plan,2)
  assert.equal(total,235.08)
  assert.deepEqual(data,original)
})

test('Upcoming payments collapse arrears, separate upcoming dates, preserve month-end and cap the final EMI',()=>{
  const data=workspace(null,[
    asset('Loan',345,{emi:{day:31,due:'2027-11-30',left:4,amount:100}}),
    asset('Fund',100,{sips:[{status:'Active',day:31,due:'2028-01-31',amount:10,end:'2028-01-31'}]})
  ],[item('2000-01-31',2,{repeat:'monthly'})])
  const {rows,through}=upcomingPayments(data,'AED','2028-01-31')
  assert.equal(through,'2028-02-29')
  assert.deepEqual(rows.filter(r=>r.kind==='EMIs').map(r=>[r.due,r.count,r.value]),[
    ['2027-11-30',2,200],['2028-01-31',1,100],['2028-02-29',1,45]
  ])
  assert.deepEqual(rows.filter(r=>r.kind==='Other').map(r=>[r.due,r.count]),[
    ['2000-01-31',336],['2028-01-31',1],['2028-02-29',1]
  ])
  assert.equal(rows.filter(r=>r.kind==='SIPs').length,1)
})

test('Card balances use posted activity and configured days only, separately from scheduled totals',()=>{
  const card=asset('Credit card',200,{info:{payment:31}})
  const data=workspace(null,[asset('Credit card',40),card,asset('Credit card',-20),
    asset('Credit card',50,{info:{payment:29}}),asset('Credit card',0)
  ],[item('2028-02-07',75)],[tx(card,'expense',40,'2028-01-31'),tx(card,'transferIn',200,'2028-02-01')])
  const {cards,rows,total}=upcomingPayments(data,'AED','2028-01-31')
  assert.deepEqual(cards.map(r=>[r.due,r.amount]),[['2028-01-31',240],['2028-02-29',50],[null,40]])
  assert.equal(rows.length,1)
  assert.equal(total,75)
  assert.equal(upcomingPayments(data,'AED','2028-02-01').cards.find(r=>r.id===card.id).amount,40)
})

test('Missing FX prevents partial payment totals without hiding original amounts or mixing credit balances',()=>{
  const data=workspace(null,[asset('Credit card',5,{currency:'USD'}),
    asset('Fund',0,{currency:'INR',sips:[{status:'Active',start:'2026-01-31',amount:105.25}]})
  ],[item('2026-12-29',2)])
  const pending=upcomingPayments(data,'AED','2026-12-25')
  assert.deepEqual(pending.missing,['INR','USD'])
  assert.equal(pending.total,null)
  assert.equal(pending.rows[1].amount,105.25)
  assert.equal(pending.rows[1].estimated,true)
  assert.equal(pending.rows[1].value,null)
  const converted=upcomingPayments(data,'AED','2026-12-25',{rates:{AED:1,INR:20}})
  assert.equal(converted.total,7.26)
  assert.equal(converted.cards[0].value,null)
})

test('Payday projects current liquid funds, honors selected accounts, and excludes payday itself',()=>{
  const bank=asset('Bank',1000)
  const d=workspace('2027-01-19',[bank,asset('Cash',120),asset('Bank',-20),asset('Bank',90,{inactive:true}),asset('Deposit',3000),asset('Other',500,{agreement:{due:'2027-01-01'}})],
    [item('2026-12-25',50),item('2027-01-18',25),item('2027-01-19',500),item('2027-01-03',40,{paid:true})],
    [tx(bank,'income',7000,'2027-01-19')])
  const original=structuredClone(d)
  const b=projectPayday(d,'AED','2026-12-25')
  assert.equal(b.days,25)
  assert.equal(b.liquid,1100)
  assert.equal(b.reserved,75)
  assert.equal(b.remaining,1025)
  assert.equal(b.daily,41)
  assert.equal(b.weekly,287)
  assert.deepEqual(d,original)
  d.budget.accounts=[bank.id]
  assert.equal(projectPayday(d,'AED','2026-12-25').liquid,1000)
})

test('Payday reserves overdue and repeating amounts, uses the original day after leap February and respects plan end',()=>{
  const loan=asset('Loan',155,{emi:{day:31,due:'2028-01-31',left:2,amount:100}})
  const fund=asset('Fund',9000,{sips:[
    {status:'Active',due:'2028-01-31',day:31,end:'2028-02-29',amount:20},
    {status:'Cancelled',due:'2028-02-10',day:10,amount:500}
  ]})
  const d=workspace('2028-03-31',[asset('Bank',1000),loan,fund,asset('Loan',60,{agreement:{due:'2028-02-15'}})],
    [item('2028-01-31',30,{repeat:'monthly'}),item('2028-01-28',10)])
  const b=projectPayday(d,'AED','2028-02-01')
  assert.equal(b.reserved,155+40+60+60+10)
  assert.equal(b.remaining,675)
})

test('Payday never counts a credit card settlement as a second cost',()=>{
  const bank=asset('Bank',1000),card=asset('Credit card',120)
  const d=workspace('2027-01-04',[bank,card],[],[tx(card,'expense',20),tx(bank,'expense',30),tx(bank,'investment',50)])
  const b=projectPayday(d,'AED','2026-12-25')
  assert.equal(b.liquid,920)
  assert.equal(b.reserved,140)
  assert.equal(b.spent,50)
  assert.equal(b.remaining,780)
  const transferId=uid()
  d.transactions.push({...tx(bank,'transferOut',140),transferId},{...tx(card,'transferIn',140),transferId})
  const after=projectPayday(d,'AED','2026-12-25')
  assert.equal(after.reserved,0)
  assert.equal(after.spent,b.spent)
  assert.equal(after.remaining,b.remaining)
})

test('Payday floors to minor units, caps the final week, and reports a shortfall without negative allowances',()=>{
  const d=workspace('2026-12-28',[asset('Bank',100.01)])
  const b=projectPayday(d,'AED','2026-12-25')
  assert.equal(b.daily,33.33)
  assert.equal(b.weekly,100.01)
  d.budget.items.push(item('2026-12-26',200))
  const short=projectPayday(d,'AED','2026-12-25')
  assert.equal(short.remaining,-99.99)
  assert.equal(short.daily,0)
  assert.equal(short.weekly,0)
})

test('Payday converts both balances and upcoming instalments at the same rate',()=>{
  const fund=asset('Fund',9000,{currency:'INR',sips:[{status:'Active',due:'2026-12-28',day:28,amount:5000}]})
  const d=workspace('2027-01-04',[asset('Bank',950),asset('Cash',2000,{currency:'INR'}),fund])
  const b=projectPayday(d,'AED','2026-12-25',{rates:{AED:1,INR:20}})
  assert.equal(b.liquid,1050)
  assert.equal(b.reserved,250)
  assert.equal(b.daily,80)
  assert.equal(b.weekly,560)
})


test('setup validation, paid commitments, repeat recurrence and clearing do not change the ledger',()=>{
  const bank=asset('Bank',1000),loan=asset('Loan',400)
  const d=workspace(null,[bank,loan])
  const setup={op:'paydaySetup',date:'2099-01-02',accounts:[bank.id]}
  for(const fields of [{date:'2000-12-02'},{date:'2099-02-30'},{accounts:[]},{accounts:[loan.id]}])
    assert.throws(()=>apply(d,{...setup,...fields}))
  let saved=apply(d,setup)
  const bill={op:'budgetItem',id:uid(),due:'2028-01-31',repeat:'monthly',currency:'AED',amount:200,name:'Utilities'}
  saved=apply(saved,bill)
  assert.throws(()=>apply(saved,{...bill,id:uid()}))
  const pay={op:'budgetPaid',id:bill.id,due:bill.due}
  saved=apply(saved,pay)
  assert.equal(saved.budget.items[0].due,'2028-02-29')
  assert.throws(()=>apply(saved,pay))
  saved=apply(saved,{...pay,due:'2028-02-29'})
  assert.equal(saved.budget.items[0].due,'2028-03-31')
  saved=apply(saved,{...bill,repeat:'once'})
  saved=apply(saved,pay)
  assert.equal(saved.budget.items[0].paid,true)
  saved=apply(saved,{op:'budgetRemove',id:bill.id})
  saved=apply(saved,{...setup,date:null,accounts:null})
  assert.deepEqual(saved,d)
})
test('missing rates, unset and elapsed dates suppress the allowance, and spending updates status',()=>{
  const bank=asset('Bank',1000)
  const data=workspace('2027-01-04',[bank])
  const plan=()=>projectPayday(data,'AED','2026-12-25')
  assert.equal(plan().status,'within')
  data.transactions=[tx(bank,'expense',80)]
  assert.equal(plan().status,'near')
  data.transactions.push(tx(bank,'expense',30))
  assert.equal(plan().status,'over')
  assert.equal(plan().target,100)
  assert.equal(plan().daily,89)
  data.assets.push(asset('Cash',100,{currency:'INR'}))
  assert.equal(plan().daily,null)
  assert.deepEqual(plan().missing,['INR'])
  data.assets.pop()
  for(const date of [null,'2026-12-25','2026-12-01']){
    data.budget.date=date
    assert.equal(plan().daily,null)
    assert.equal(plan().days,0)
    assert.equal(plan().through,'2026-12-31')
  }
})

test('Payday includes principal in current liquid funds but excludes it and write-offs from spending',()=>{
 const bank=asset('Bank',1000)
 const agreementId=uid()
 const d=workspace('2027-01-04',[bank],[],[
   {...tx(bank,'lend',200),agreementId},
   {...tx(bank,'collect',100),agreementId},
   {...tx(bank,'borrow',300),agreementId},
   {...tx(bank,'repay',150),agreementId},
   {...tx(bank,'expense',10),agreementId,category:'Interest'},
   {...tx(bank,'income',5),agreementId,category:'Interest'},
   {...tx(bank,'expense',50),agreementId,assetId:null,category:'Bad debt'}
 ])
 const b=projectPayday(d,'AED','2026-12-25')
 assert.equal(b.liquid,1045)
 assert.equal(b.reserved,0)
 assert.equal(b.remaining,1045)
 assert.equal(b.spent,10)
 assert.equal(b.daily,104.5)
})

test('principal-based loan projections reserve EMI cash including estimated monthly interest and the final payoff',()=>{
  const one=asset('Loan',100,{emi:{day:10,due:'2028-01-10',left:1,amount:100,balanceMode:'principal',interestRate:12}})
  const two=asset('Loan',1000,{emi:{day:20,due:'2028-01-20',left:2,amount:505,balanceMode:'principal',interestRate:12}})
  const d=workspace('2028-03-01',[asset('Bank',2000),one,two])
  const original=structuredClone(d)
  const upcoming=upcomingPayments(d,'AED','2028-02-01')
  assert.deepEqual(upcoming.rows.map(r=>[r.due,r.amount]),[
    ['2028-01-10',101],['2028-01-20',505],['2028-02-20',510.05]
  ])
  assert.equal(upcoming.total,1116.05)
  const budget=projectPayday(d,'AED','2028-02-01')
  assert.equal(budget.reserved,1116.05)
  assert.equal(budget.remaining,883.95)
  assert.deepEqual(d,original)
})

test('Verified card statements preserve their unpaid due date and keep other card balances separate',()=>{
  const bank=asset('Bank',5000)
  const card=asset('Credit card',1000,{statement:{date:'2026-12-15',due:'2026-12-28',amount:1000,minimum:300}})
  const unknown=asset('Credit card',50,{info:{payment:12}})
  const later=asset('Credit card',250,{statement:{date:'2026-12-25',due:'2027-02-15',amount:250,minimum:25}})
  function payment(amount,date){
    const transferId=uid()
    return [{...tx(bank,'transferOut',amount,date),id:transferId,transferId},{...tx(card,'transferIn',amount,date),transferId}]
  }
  const d=workspace('2027-01-20',[bank,card,unknown,later],[item('2027-01-04',75)],[
    tx(card,'expense',400,'2026-12-20'),...payment(200,'2026-12-21'),...payment(800,'2027-01-10')
  ])
  const original=structuredClone(d)
  const schedule=upcomingPayments(d,'AED','2026-12-29')
  assert.deepEqual(schedule.rows.map(r=>[r.kind,r.due,r.amount]),[['Card statements','2026-12-28',800],['Other','2027-01-04',75]])
  assert.equal(schedule.rows[0].minimumRemaining,100)
  assert.equal(schedule.total,875)
  const other=schedule.cards.find(r=>r.id===card.id)
  assert.equal(other.amount,400)
  assert.equal(other.due,null)
  assert.equal(other.balanceKind,'other')
  assert.equal(schedule.cards.find(r=>r.id===unknown.id).due,'2027-01-12')
  assert.equal(schedule.cards.find(r=>r.id===later.id).balanceKind,'statementFuture')
  const budget=projectPayday(d,'AED','2026-12-29')
  assert.equal(budget.reserved,1200+50+250+75)
  assert.equal(budget.rows.find(r=>r.id===card.id).statementRemaining,800)
  assert.equal(budget.rows.filter(r=>r.id===card.id).length,1)
  assert.deepEqual(d,original)
  const settled=upcomingPayments(d,'AED','2027-01-11')
  assert.equal(settled.rows.some(r=>r.id===card.id),false)
  assert.equal(settled.cards.find(r=>r.id===card.id).amount,400)
})
