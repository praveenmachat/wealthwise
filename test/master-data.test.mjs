import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,emptyState,balance,totals,catalog,categoriesFor,matchAsset,defaultMethodId} from '../web/ledger.mjs'
import {ingest} from '../server/gmail-alerts.mjs'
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
 assert.deepEqual(totals(d,'AED','2025-02'),{net:200,assets:200,liabilities:0,income:0,expense:0, lend: 0, collect: 0, borrow: 0, repay: 0})
 assert.throws(()=>apply(d,{op:'removeTransaction',id:move.id}))
 assert.throws(()=>apply(d,{...move,to:bank.id}))
})
test('Card billing and protected account identifiers',()=>{
 const card={...bank,kind:'Credit card',number:'',last4:'4321',limit:4000,billing:3,payment:25}
 assert.equal(apply(emptyState(),card).assets[0].info.limit,4000)
 assert.throws(()=>apply(emptyState(),{...card,number:'12345678'}))
 assert.throws(()=>apply(emptyState(),{...card,billing:32}))
})

test('Accounts infer active payment methods and preserve explicit and historical choices',()=>{
 const card={...bank,kind:'Credit card',number:'',last4:'4321'}
 const d=apply(emptyState(),card)
 assert.equal(defaultMethodId(d,d.assets[0]),'Credit card')
 assert.equal(defaultMethodId(d,bank),'')
 assert.equal(defaultMethodId(d,{...bank,debitLast4:'4321'}),'Debit card')
 assert.equal(defaultMethodId(d,{kind:'Cash'}),'Cash')
 assert.equal(defaultMethodId(d,{kind:'Cash',inactive:true}),'')
 assert.equal(defaultMethodId(d,null),'')
 for(const source of ['manual','sms','image','gmail']){
   const saved=apply(d,{...tx,item:{...tx.item,source}})
   assert.equal(saved.transactions[0].methodId,'Credit card')
   assert.equal(balance(saved,saved.assets[0]),120)
 }
 const override=apply(d,{...tx,item:{...tx.item,methodId:'UPI'}})
 assert.equal(apply(override,tx).transactions[0].methodId,'UPI')
 const unspecified=apply(override,{...tx,item:{...tx.item,methodId:''}})
 assert.equal(unspecified.transactions[0].methodId,undefined)
 assert.equal(apply(unspecified,tx).transactions[0].methodId,undefined)
 assert.equal(apply(d,{...tx,item:{...tx.item,methodId:''}}).transactions[0].methodId,undefined)
 assert.throws(()=>apply(d,{...tx,item:{...tx.item,currency:'INR'}}),/currencies/)
 assert.throws(()=>apply(apply(d,{...card,inactive:true}),tx),/active account/)
 const inactive=apply(override,{...card,inactive:true})
 assert.equal(apply(inactive,tx).transactions[0].methodId,'UPI')
})

test('Account defaults use catalog IDs, respect inactivity, and never rewrite past entries',()=>{
 const method={op:'master',group:'methods',id:id(),name:'Phone wallet'}
 const withMethod={...bank,debitLast4:'5678',defaultMethodId:method.id}
 assert.throws(()=>apply(emptyState(),withMethod),/active default/)
 let d=apply(apply(emptyState(),method),withMethod)
 assert.throws(()=>apply(d,{...method,remove:true}),/account default/)
 d=apply(d,{...method,name:'Digital wallet'})
 d=apply(d,{...bank,debitLast4:'5678'})
 assert.equal(d.assets[0].info.defaultMethodId,method.id)
 assert.equal(defaultMethodId(d,d.assets[0]),method.id)
 d=apply(d,tx)
 d=apply(d,{...method,inactive:true})
 assert.equal(defaultMethodId(d,d.assets[0]),'Debit card')
 assert.throws(()=>apply(d,withMethod),/active default/)
 assert.throws(()=>apply(d,{...tx,item:{...tx.item,id:id(),methodId:method.id}}),/payment method/)
 assert.equal(apply(d,tx).transactions[0].methodId,method.id)
 d=apply(d,{...bank,debitLast4:'5678',defaultMethodId:''})
 assert.equal(d.assets[0].info.defaultMethodId,undefined)
 assert.equal(d.transactions[0].methodId,method.id)
 d=apply(d,{op:'master',group:'methods',id:'Debit card',name:'Bank card',inactive:true})
 assert.equal(defaultMethodId(d,d.assets[0]),'')
})

test('Verified Gmail auto-posts use account defaults while inactive, ambiguous and conflicting matches need review',()=>{
 const connection={auto:true,email:'owner@example.com',scan_from:'2026-12-01',senders:['bank@example.com']}
 const alert={id:'message',internalDate:Date.parse('2026-12-14T09:00:00Z'),payload:{
   mimeType:'text/plain',
   headers:[{name:'From',value:'bank@example.com'},{name:'Authentication-Results',value:'mx.google.com; dmarc=pass header.from=example.com; dkim=pass header.d=example.com'}],
   body:{data:Buffer.from('Your card XXXX9876 has been used for AED 35.00 at PARKING LLC on 14/12/2026.').toString('base64url')}
 }}
 const card={...bank,kind:'Credit card',number:'',last4:'9876'}
 for(const account of [card,{...card,defaultMethodId:'UPI'}]){
   const d=apply(emptyState(),account)
   assert.equal(ingest(d,connection,alert),'posted')
   assert.equal(d.transactions[0].methodId,account.defaultMethodId||'Credit card')
   assert.equal(d.transactions[0].assetId,card.id)
   assert.equal(d.transactions[0].currency,'AED')
   assert.equal(ingest(d,connection,alert),'skipped')
 }
 for(const accounts of [[{...card,inactive:true}],[card,{...card,id:id()}],[{...card,currency:'INR'}]]){
   const d=accounts.reduce(apply,emptyState())
   assert.equal(ingest(d,connection,alert),'review')
   assert.equal(d.transactions.length,0)
   assert.equal(d.reviews[0].assetId,null)
   assert.equal(d.reviews[0].methodId,undefined)
 }
})

test('A reviewed bank balance is only reused for the original account and currency',()=>{
 const reviewId=id()
 const d=apply(apply(emptyState(),bank),{...bank,id:id(),name:'Other bank',number:'2222'})
 const action={op:'transaction',item:{...tx.item,source:'gmail'},reviewId,reportedBalance:null}
 const save=overrides=>apply({...d,reviews:[{id:reviewId,assetId:bank.id,currency:'AED',balance:50,...overrides}]},action)
 assert.throws(()=>save({}),/balance/)
 assert.throws(()=>save({assetId:null}),/balance/)
 assert.equal(save({assetId:d.assets[0].id}).transactions[0].assetId,bank.id)
 assert.equal(save({currency:'INR',assetId:null}).transactions[0].currency,'AED')
 assert.equal(save({balance:80}).reviews.length,0)
})
