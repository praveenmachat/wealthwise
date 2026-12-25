import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,emptyState} from '../web/ledger.mjs'
import {projectPayday} from '../web/payday.mjs'

import {randomUUID as uid} from 'node:crypto'
const asset=(kind,value,props={})=>({id:uid(),name:kind,kind,value,currency:'AED',...props})
const item=(due,amount,props={})=>({id:uid(),name:'Utility',due,amount,currency:'AED',repeat:'once',day:Number(due.slice(-2)),paid:false,...props})
const workspace=(date,assets,items=[],transactions=[])=>({...emptyState(),assets,transactions,budget:{date,accounts:null,items}})
const tx=(a,type,amount,date='2026-12-25')=>({id:uid(),assetId:a.id,type,currency:a.currency,amount,date,title:'Entry',source:'manual',category:'Groceries'})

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
