import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,installment,emptyState} from '../web/ledger.mjs'
import {screen} from '../web/views.mjs'
test('Dubai instalments require confirmation, resist replay and retain the original monthly day',()=>{
 const id=crypto.randomUUID(),a={id,kind:'Loan',currency:'AED',name:'Loan',value:300.22,emi:{day:29,left:3,due:'2025-01-29',amount:100}}
 const d={...emptyState(),assets:[a]},op={op:'emi',id,due:a.emi.due,value:200.22}
 assert.match(screen({data:d,tab:'home',month:'2025-01',currency:'AED'}),/data-tab="assets" data-target="emi"/)
 const b=apply(d,op)
 assert.equal(b.assets[0].emi.due,'2025-02-28')
 assert.throws(()=>apply(b,op))
 const c=apply(b,{...op,due:'2025-02-28',value:100.22})
 assert.equal(c.assets[0].emi.due,'2025-03-29')
 assert.equal(installment(c.assets[0]),100.22)
 const end=apply(c,{...op,due:'2025-03-29',value:0})
 assert.equal(end.assets[0].emi.due,null)
 assert.equal(end.transactions.length,0)
 assert.equal(end.assets[0].emi.history.length,3)
 assert.throws(()=>apply({...d,assets:[{...a,emi:{...a.emi,due:'2100-01-29'}}]},{...op,due:'2100-01-29'}))
})
