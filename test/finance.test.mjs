import {apply,emptyState,balance,totals,remaining} from '../web/ledger.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
for(const lend of [true,false])test(lend?'Lending':'Borrowing',()=>{
 const uid=()=>crypto.randomUUID(),account=uid(),id=uid()
 const bank={id:account,kind:'Bank',name:'Bank',currency:'AED',value:50000}
 let data={...emptyState(),assets:[bank]}
 function post(mode,principal,interest=0){
 data=apply(data,{op:'finance',mode,id,event:uid(),extra:uid(),name:'Example',account,date:'2024-01-01',due:'2024-02-01',rate:null,principal,interest})
 }
 const sum=()=>totals(data,'AED','2024-01')
 post(lend?'lend':'borrow',10000)
 assert.equal(sum().net,50000)
 assert.equal(balance(data,bank),lend?40000:60000)
 post(lend?'collect':'repay',4000,500)
 assert.equal(data.assets[0].value,6000)
 assert.equal(sum().income,lend?500:0)
 assert.equal(sum().expense,lend?0:500)
 assert.equal(sum().lend,lend?10000:0)
 assert.equal(sum().collect,lend?4000:0)
 assert.equal(sum().borrow,lend?0:10000)
 assert.equal(sum().repay,lend?0:4000)
 assert.equal(remaining(sum()),lend?-5500:5500)
 assert.equal(sum().net,lend?50500:49500)
 assert.throws(()=>post(lend?'collect':'repay',6001))
 assert.throws(()=>apply(data,{op:'removeTransaction',id:data.transactions[0].id}))
 assert.throws(()=>apply(data,{op:'removeAsset',id:account}))
 if(lend){post('loss',6000);assert.equal(sum().expense,0);assert.equal(remaining(sum()),-5500);assert.equal(balance(data,bank),44500)}
 else post('repay',6000)
 assert.equal(data.assets[0].value,0)
 assert.throws(()=>post(lend?'collect':'repay',1))
})

test('Full same-month repayment separates principal from actual income and expenses without changing balances',()=>{
 const uid=()=>crypto.randomUUID(),account=uid(),id=uid()
 const bank={id:account,kind:'Bank',name:'Bank',currency:'AED',value:0}
 let data={...emptyState(),assets:[bank]}
 function transaction(type,category,amount){
   data=apply(data,{op:'transaction',item:{id:uid(),date:'2024-12-24',title:category,category,type,amount,currency:'AED',assetId:account,source:'manual'}})
 }
 function post(mode,principal,date){
   data=apply(data,{op:'finance',mode,id,event:uid(),extra:uid(),name:'Example',account,date,due:'2024-12-31',rate:null,principal,interest:0})
 }
 transaction('income','Salary',18000)
 transaction('expense','Groceries',2209.01)
 post('lend',8000,'2024-12-25')
 assert.equal(remaining(totals(data,'AED','2024-12')),7790.99)
 post('collect',8000,'2024-12-26')
 const before=structuredClone(data)
 const t=totals(data,'AED','2024-12')
 assert.equal(t.income,18000)
 assert.equal(t.expense,2209.01)
 assert.equal(t.lend,8000)
 assert.equal(t.collect,8000)
 assert.equal(t.borrow,0)
 assert.equal(t.repay,0)
 assert.equal(remaining(t),15790.99)
 assert.equal(balance(data,bank),15790.99)
 assert.equal(data.assets.find(a=>a.id===id).value,0)
 assert.deepEqual(data,before)
 assert.equal(totals(data,'INR','2024-12').collect,0)
})

test('Principal movements are reported in their own months and only interest is actual income or expense',()=>{
 const uid=()=>crypto.randomUUID(),account=uid(),lendId=uid(),borrowId=uid()
 const bank={id:account,kind:'Bank',name:'Bank',currency:'AED',value:5000}
 let data={...emptyState(),assets:[bank]}
 function post(mode,id,principal,date,interest=0){
   data=apply(data,{op:'finance',mode,id,event:uid(),extra:uid(),name:'Example',account,date,due:'2024-03-01',rate:null,principal,interest})
 }
 post('lend',lendId,1000,'2024-01-31')
 post('borrow',borrowId,2000,'2024-01-31')
 const jan=totals(data,'AED','2024-01')
 assert.equal(jan.income,0)
 assert.equal(jan.expense,0)
 assert.equal(jan.lend,1000)
 assert.equal(jan.borrow,2000)
 assert.equal(remaining(jan),1000)
 post('collect',lendId,300,'2024-02-01',10)
 post('repay',borrowId,500,'2024-02-01',20)
 const feb=totals(data,'AED','2024-02')
 assert.equal(feb.income,10)
 assert.equal(feb.expense,20)
 assert.equal(feb.collect,300)
 assert.equal(feb.repay,500)
 assert.equal(feb.lend,0)
 assert.equal(feb.borrow,0)
 assert.equal(remaining(feb),-210)
 assert.equal(balance(data,bank),5790)
 assert.equal(remaining(totals(data,'AED','2024-01')),1000)
})

test('Remaining reconciles all rounded displayed currency buckets to the cent',()=>{
 assert.equal(remaining({income:10.333,expense:1.166,lend:2.327,collect:3.666,borrow:9.331,repay:4.778}),15.05)
})
