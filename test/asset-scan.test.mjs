import test from 'node:test'
import assert from 'node:assert/strict'
import {drafts,matchDraft} from '../web/asset-scan.mjs'
import {balance,apply,emptyState} from '../web/ledger.mjs'
test('two accounts, one screenshot',()=>{
 const rows=drafts('NRE Savings A/c 1234 5555 6677 88 INR 10,234.34 Available Balance NRO Savings A/c 0000 1111 2222 33 INR 12,345.55 Available Balance')
 assert.deepEqual(rows.map(r=>[r.last4,r.currency,r.value]),[['7788','INR',10234.34],['2233','INR',12345.55]])
})
test('FD uses only current value and card debt uses utilized credit',()=>{
 assert.equal(drafts('Regular FD Principal Amount INR 2000 Current Value INR 2100.01 Maturity Amount INR 2200')[0].value,2100.01)
 assert.equal(drafts('Regular FD Maturity Amount INR 2200')[0].value,null)
 assert.equal(drafts('Credit Limit AED 3000 Available Credit AED 2010.13 Amount Due AED 300')[0].value,989.87)
})
test('balance snapshots replace current value, retaining transactions and card links',()=>{
 const id=crypto.randomUUID(),a={id,kind:'Bank',currency:'INR',name:'Example',value:200,last4:'1234',debitLast4:'5678'}
 const data={...emptyState(),assets:[a],transactions:[{type:'income',amount:300,currency:'INR',assetId:id}]}
 const action={op:'snapshot',rows:[{id,kind:'Bank',currency:'INR',value:250}]}
 const saved=apply(apply(data,action),action)
 assert.equal(balance(saved,saved.assets[0]),250)
 assert.equal(saved.assets[0].debitLast4,'5678')
 assert.equal(saved.transactions.length,1)
 assert.equal(matchDraft([a],a),id)
 assert.equal(matchDraft([a,a],a),'')
 assert.throws(()=>apply(data,{...action,rows:[...action.rows,...action.rows]}))
})
test('new asset is added once',()=>{
 const action={op:'snapshot',rows:[{create:true,id:crypto.randomUUID(),kind:'Deposit',currency:'INR',last4:'0321',value:200,name:'Deposit',depositDate:'2026-01-05',interestRate:7}]}
 const saved=apply(emptyState(),action)
 assert.equal(saved.assets.length,1)
 assert.throws(()=>apply(saved,action))
})
