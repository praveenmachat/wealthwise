import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,emptyState,balance,totals,catalog,categoriesFor,matchAsset} from '../web/ledger.mjs'
const id=()=>crypto.randomUUID()
const bank={op:'account',kind:'Bank',name:'Test',id:id(),number:'01234567',currency:'AED',value:100,bank:'Example'}
const tx={op:'transaction',item:{id:id(),assetId:bank.id,date:'2025-02-02',title:'Test',category:'Dining',amount:20,currency:'AED',type:'expense',source:'manual'}}
test('Bank details, matching, account reconciliation and protection',()=>{
 let d=apply(apply(emptyState(),bank),tx)
 assert.equal(balance(d,d.assets[0]),80)
 d=apply(d,{...bank,number:'001111',current:125,name:'New'})
 assert.equal(d.assets[0].value,145)
 assert.equal(balance(d,d.assets[0]),125)
 assert.equal(matchAsset(d,{last4:'1111',currency:'AED'}).id,bank.id)
 assert.throws(()=>apply(d,{op:'removeAsset',id:bank.id}))
 d=apply(d,{...bank,inactive:true})
 assert.equal(matchAsset(d,{last4:'4567',currency:'AED'}),null)
 assert.equal(d.transactions.length,1)
})
test('Category rename propagates, deactivation preserves linked history',()=>{
 let d=apply(apply(emptyState(),bank),tx)
 d=apply(d,{op:'master',group:'expense',id:'Dining',name:'Meals'})
 assert.equal(d.transactions[0].category,'Meals')
 assert.ok(categoriesFor(d,'expense').includes('Meals'))
 const c={op:'master',group:'expense',id:id(),name:'Coffee',parent:'Dining'}
 d=apply(d,c)
 d=apply(d,{...tx,item:{...tx.item,category:'Coffee'}})
 assert.throws(()=>apply(d,{...c,remove:true}))
 d=apply(d,{...c,inactive:true})
 assert.ok(!categoriesFor(d,'expense').includes('Coffee'))
 assert.equal(d.transactions[0].category,'Coffee')
 assert.ok(categoriesFor(emptyState(),'expense').includes('Dining'))
})
test('Custom transaction types preserve accounting, linked method cannot be deleted',()=>{
 const type={op:'master',group:'types',id:id(),name:'Bills paid',basis:'expense'}
 const method={op:'master',group:'methods',id:id(),name:'Wallet'}
 let d=apply(apply(apply(emptyState(),bank),type),method)
 d=apply(d,{...tx,item:{...tx.item,typeId:type.id,methodId:method.id}})
 assert.equal(totals(d,'AED','2025-02').expense,20)
 assert.throws(()=>apply(d,{...method,remove:true}))
 assert.throws(()=>apply(d,{...type,basis:'income'}))
 assert.equal(catalog(d,'methods').at(-1).name,'Wallet')
})
test('Transfers conserve total and avoid income or expense',()=>{
 const other={...bank,id:id(),name:'Second',number:'2222'}
 let d=apply(apply(emptyState(),bank),other)
 const move={op:'transfer',id:id(),other:id(),date:'2025-02-02',amount:50,from:bank.id,to:other.id}
 d=apply(d,move)
 assert.equal(balance(d,d.assets.find(a=>a.id===bank.id)),50)
 assert.deepEqual(totals(d,'AED','2025-02'),{net:200,assets:200,liabilities:0,income:0,expense:0})
 assert.throws(()=>apply(d,{op:'removeTransaction',id:move.id}))
 assert.throws(()=>apply(d,{...move,to:bank.id}))
})
test('Card billing and protected account identifiers',()=>{
 const card={...bank,kind:'Credit card',number:'',last4:'4321',limit:4000,billing:3,payment:25}
 assert.equal(apply(emptyState(),card).assets[0].info.limit,4000)
 assert.throws(()=>apply(emptyState(),{...card,number:'12345678'}))
 assert.throws(()=>apply(emptyState(),{...card,billing:32}))
})
