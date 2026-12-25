import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,emptyState,balance,totals,investmentTotals,sipHint,sipChoices} from '../web/ledger.mjs'
const id=()=>crypto.randomUUID()
const bank={id:id(),name:'Bank',kind:'Bank',currency:'INR',value:50000}
const fund={id:id(),name:'Fund',kind:'Fund',currency:'INR',value:20000,sips:[{status:'Active',amount:1000,due:'2025-01-10',day:10}]}
const start={...emptyState(),assets:[bank,fund]}
const item={id:id(),title:'Fund SIP',category:'Other expense',source:'gmail',amount:1000,date:'2025-01-10',assetId:bank.id,currency:'INR',type:'expense'}
const tx={op:'invest',id:id(),type:'investment',account:bank.id,holding:fund.id,amount:1000,date:item.date,value:21000,plan:0,due:item.date}
test('reclassify in place then link existing debit once',()=>{
 const before=apply(start,{op:'transaction',item})
 const move={op:'moveSips',ids:[item.id]}
 const after=apply(before,move)
 assert.equal(after.transactions.length,1)
 assert.equal(after.transactions[0].id,item.id)
 assert.equal(after.assets,before.assets)
 assert.equal(balance(after,bank),balance(before,bank))
 assert.equal(totals(after,'INR','2025-01').expense,0)
 assert.equal(investmentTotals(after,'INR','2025-01').paid,1000)
 assert.throws(()=>apply(after,move))
 assert.deepEqual(apply(after,{op:'undoSip',id:item.id}),before)
 const linked=apply(after,{...tx,id:item.id,existing:true})
 assert.equal(linked.transactions.length,1)
 assert.equal(linked.assets[1].sips[0].history[0].transactionId,item.id)
 assert.equal(balance(linked,bank),49000)
 assert.equal(linked.assets[1].sips[0].due,'2025-02-10')
 assert.throws(()=>apply(linked,tx))
 assert.throws(()=>apply(linked,{op:'undoSip',id:item.id}))
})
test('new SIP and alerts post exactly once, redemptions report only gain',()=>{
 const d={...start,reviews:[item]}
 assert.equal(sipChoices(d,item).length,1)
 assert.ok(sipHint(item))
 assert.ok(!sipHint({...item,title:'SIP bounce charge'}))
 const paid=apply(d,{...tx,review:item.id})
 assert.equal(paid.reviews.length,0)
 assert.equal(totals(paid,'INR','2025-01').net,70000)
 assert.throws(()=>apply(paid,{...tx,id:id(),distinct:true}))
 assert.throws(()=>apply(paid,{op:'removeTransaction',id:tx.id}))
 const redeemed=apply(paid,{...tx,type:'redemption',plan:null,id:id(),amount:1500,cost:1100,value:19500})
 assert.equal(balance(redeemed,bank),50500)
 assert.equal(totals(redeemed,'INR','2025-01').income,0)
 assert.deepEqual(investmentTotals(redeemed,'INR','2025-01'),{paid:1000,redeemed:1500,realized:400,unknown:0})
})
test('NAV holdings use statement units and reject currency mismatches',()=>{
 const tracked={...fund,navHolding:{units:200,nav:100}}
 const paid=apply({...start,assets:[bank,tracked]},{...tx,units:210})
 assert.equal(paid.assets[1].value,21000)
 assert.throws(()=>apply({...start,assets:[{...bank,currency:'AED'},fund]},tx))
})
