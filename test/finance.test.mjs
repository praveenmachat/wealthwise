import {apply,emptyState,balance,totals} from '../web/ledger.mjs'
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
 assert.equal(sum().income,lend?4500:0)
 assert.equal(sum().expense,lend?10000:500)
 assert.equal(sum().net,lend?50500:49500)
 assert.throws(()=>post(lend?'collect':'repay',6001))
 assert.throws(()=>apply(data,{op:'removeTransaction',id:data.transactions[0].id}))
 assert.throws(()=>apply(data,{op:'removeAsset',id:account}))
 if(lend){post('loss',6000);assert.equal(sum().expense,10000);assert.equal(balance(data,bank),44500)}
 else post('repay',6000)
 assert.equal(data.assets[0].value,0)
 assert.throws(()=>post(lend?'collect':'repay',1))
})