import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as id} from 'node:crypto'
import {apply,emptyState,totals,monthlyDate,balance,warningsFor} from '../web/ledger.mjs'
import {candidates,salaryDate,suggestCategory} from '../web/operations.mjs'
import {projectPayday} from '../web/payday.mjs'
import {limitUse,reportRows,csv} from '../web/insights.mjs'
import {reprice,parseCloses} from '../server/prices.mjs'

const bank={id:id(),kind:'Bank',name:'Checking',value:500,currency:'AED'}
const base=()=>({...emptyState(),assets:[bank]})
const bill={op:'budgetItem',id:id(),account:bank.id,category:'Bills',name:'Water',amount:25,currency:'AED',type:'expense',repeat:'monthly',due:'2025-01-31'}
const entry={id:id(),title:'Water',type:'expense',category:'Bills',assetId:bank.id,amount:25,currency:'AED',date:bill.due,source:'manual'}
const book={op:'bookBill',id:bill.id,due:bill.due,tx:entry.id,account:bank.id,amount:25,date:bill.due}
test('future entries are scheduled, never in current totals or suggested matches',()=>{
  const item={...entry,date:'2099-01-01',title:'=SUM(1,2)'}
  const d=apply(base(),{op:'transaction',item})
  assert.equal(balance(d,bank),500)
  assert.equal(balance(d,bank,item.date),475)
  assert.equal(totals(d,'AED','2099-01').expense,0)
  assert.deepEqual(candidates(d,{...item,id:id()}),[])
  assert.equal(reportRows({detailFilter:{to:'2098-01-01'}},d.transactions).length,0)
  assert.match(csv(d,d.transactions,'2025-01-01'),/Scheduled.*"'=SUM\(1,2\)"/)
})
test('monthly bills move past February without losing day 31, linkage protects existing payments',()=>{
  assert.equal(salaryDate({salaryDay:31},'2024-02-01',monthlyDate),'2024-02-29')
  assert.equal(salaryDate({salaryDay:31,date:'2024-02-29'},'2024-02-29',monthlyDate),'2024-03-31')
  let d=apply(apply(base(),bill),book)
  assert.equal(balance(d,bank),475)
  assert.equal(d.budget.items[0].due,'2025-02-28')
  assert.throws(()=>apply(d,book),/due date/)
  assert.throws(()=>apply(d,{op:'transaction',item:{...entry,amount:42}}),/nlink|commitment/i)
  d=apply(d,{op:'unlinkBill',id:bill.id,tx:entry.id})
  assert.equal(d.budget.items[0].due,bill.due)
  d=apply(d,{...book,existing:true})
  assert.equal(d.transactions.length,1)
  d=apply(d,{...book,date:'2025-02-28',due:'2025-02-28',tx:id()})
  assert.equal(d.budget.items[0].due,'2025-03-31')
  assert.equal(balance(d,bank),450)
})
test('recurring income is excluded from available money until confirmed',()=>{
  let d=apply(base(),{...bill,type:'income',category:'Salary',name:'Salary'})
  d.budget.date='2025-02-03'
  assert.equal(projectPayday(d,'AED','2025-01-31').reserved,0)
  d=apply(d,book)
  assert.equal(balance(d,bank),525)
})
test('dismissed alert can be restored and matched against a posted debit once',()=>{
  const alert={...entry,id:id(),source:'gmail',balance:430}
  let d={...base(),reviews:[alert],transactions:[entry]}
  assert.equal(candidates(d,alert).length,1)
  assert.equal(suggestCategory(d,{...entry,title:' WATER '}),'Bills')
  assert.ok(warningsFor(d,{...alert,date:'2025-02-01'}).length)
  d=apply(d,{op:'dismiss',id:alert.id})
  assert.equal(d.reviews.length,0)
  d=apply(d,{op:'restoreAlert',id:alert.id})
  assert.equal(d.reviews.length,1)
  d=apply(d,{op:'matchAlert',reviewId:alert.id,id:entry.id,assetId:bank.id})
  assert.equal(d.transactions.length,1)
  assert.equal(d.reviews.length,0)
  const mismatch=d.journal.find(j=>j.status==='Mismatch')
  assert.equal(mismatch.expected,475)
  assert.equal(mismatch.reported,430)
  d=apply(d,{op:'resolveMismatch',id:mismatch.id})
  assert.ok(d.journal.find(j=>j.status==='Mismatch').closed)
  assert.throws(()=>apply(d,{op:'restoreAlert',id:alert.id}))
})
test('booking a Gmail bill records the discrepancy and removes its alert',()=>{
  const alert={...entry,id:id(),source:'gmail',balance:420}
  const d=apply(apply({...base(),reviews:[alert]},bill),{...book,review:alert.id,confirmed:true})
  assert.equal(d.reviews.length,0)
  assert.equal(d.transactions[0].source,'gmail')
  assert.equal(d.journal.find(j=>j.status==='Mismatch').expected,475)
})
test('limits and category merge track ordinary transactions and recurring bills',()=>{
  const custom={op:'master',id:id(),group:'expense',name:'Household'}
  const lim={op:'limitCategory',category:custom.name,amount:20,currency:'AED'}
  let d=apply(base(),custom)
  d=apply(d,lim)
  assert.throws(()=>apply(d,{op:'master',group:'expense',id:custom.id,remove:true}),/limit/)
  d=apply({...d,transactions:[entry]},{...bill,category:custom.name})
  d=apply(d,{op:'bulkCategory',ids:[entry.id],category:custom.name,type:'expense'})
  assert.deepEqual(limitUse(d,lim,'2025-01','2025-01-31'),{spent:25,left:-5})
  const merge={op:'mergeCategory',type:'expense',id:custom.id,category:'Bills'}
  assert.throws(()=>apply(d,merge),/limit/)
  d=apply(apply(d,{...lim,amount:null}),merge)
  assert.equal(d.transactions[0].category,'Bills')
  assert.equal(d.budget.items[0].category,'Bills')
})
test('NSE closing values match exact series and day, preserving fresher prices',()=>{
  const date='2025-01-07'
  const quotes=parseCloses('SYMBOL, SERIES, DATE1, CLOSE_PRICE\nINFY, EQ, 07-JAN-2025, 1500.50\nOTHER, BE, 07-JAN-2025, 1200\nTEST, EQ, 06-JAN-2025, 1',date)
  assert.equal(quotes.size,1)
  const d={assets:[{id:id(),kind:'Stocks',currency:'INR',value:12,holding:{symbol:'INFY',exchange:'NSE',quantity:2}}]}
  const r=reprice(d,{date,quotes})
  assert.equal(r.data.assets[0].value,3001)
  assert.equal(reprice(r.data,{date:'2025-01-06',quotes:new Map([['INFY',1]])}).changed,0)
})
