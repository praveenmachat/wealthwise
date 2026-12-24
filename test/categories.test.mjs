import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { apply, emptyState, totals } from '../web/ledger.mjs'
import { screen } from '../web/views.mjs'

const add = (data,item)=>apply(data,{op:'assetCategory',item})
const save = (data,item)=>apply(data,{op:'asset',item})
const asset = (categoryId)=>({id:randomUUID(),kind:'Other',name:'Example',value:150,currency:'AED',categoryId})
const render = data=>screen({month:'2026-12',currency:'AED',tab:'assets',data})

test('a category starts private, changes name by ID and can be opted in and back out',()=>{
  const id=randomUUID(), a=asset(id)
  const initial=emptyState()
  const privateData=save(add(initial,{id,name:'  Money   lent  '}),a)
  assert.equal(initial.assetCategories,undefined)
  assert.deepEqual(privateData.assetCategories,[{id,name:'Money lent',includeInInvesting:false}])
  const shared=add(privateData,{id,name:'Receivables',includeInInvesting:true})
  assert.equal(shared.assets,privateData.assets)
  assert.equal(shared.assetCategories.length,1)
  assert.equal(shared.assetCategories[0].includeInInvesting,true)
  assert.equal(add(shared,{id,name:'Renamed'}).assetCategories[0].includeInInvesting,true)
  assert.equal(add(shared,{id,name:'Receivables',includeInInvesting:false}).assetCategories[0].includeInInvesting,false)
  assert.equal(totals(shared,'AED','2026-12').assets,150)
  assert.match(render(shared),/data-kind="Receivables"/)
  assert.doesNotMatch(render(shared),/Money lent/)
})

test('reserved, duplicate, unsafe and malformed category inputs are rejected',()=>{
  const id=randomUUID(), data=add(emptyState(),{id,name:'Money lent'})
  for(const name of ['','STOCKS',' SIP   Funds ','Other assets','ｍoney lent','Money  Lent','<b>','x'.repeat(49)])
    assert.throws(()=>add(data,{id:randomUUID(),name}))
  assert.throws(()=>add(data,{id,name:'Test',includeInInvesting:'false'}))
  assert.throws(()=>add(data,{id,name:'Test',kind:'Loan'}))
  assert.throws(()=>save(data,asset(randomUUID())))
  for(const kind of ['Loan','Credit card','Bank','Stocks','Fund','Deposit'])
    assert.throws(()=>save(data,{...asset(id),kind}),/custom asset category/)
})

test('existing Other assets retain their group, support reassignment and still count once',()=>{
  const id=randomUUID(), a=asset(undefined)
  const old=save(emptyState(),a)
  assert.match(render(old),/data-act="categories"/)
  assert.match(render(old),/data-kind="Other"/)
  const data=add(old,{id,name:'A & B'})
  const custom=save(data,{...a,categoryId:id})
  assert.equal(custom.assets.length,1)
  assert.match(render(custom),/data-kind="A &amp; B"/)
  assert.doesNotMatch(render(custom),/data-kind="Other"/)
  const changed=save(custom,{...a,value:200})
  assert.equal(changed.assets[0].categoryId,id)
  assert.equal(save(changed,{...a,categoryId:null}).assets[0].categoryId,undefined)
  assert.equal(save(changed,{...a,kind:'Gold'}).assets[0].categoryId,undefined)
})

test('snapshot creation and balance updates preserve category and default reporting privacy',()=>{
  const id=randomUUID(), a=asset(id)
  const initial=add(emptyState(),{id,name:'Lent'})
  const created=apply(initial,{op:'snapshot',rows:[{...a,create:true}]})
  const updated=apply(created,{op:'snapshot',rows:[{id:a.id,kind:'Other',currency:'AED',value:50}]})
  assert.equal(updated.assets[0].categoryId,id)
  assert.equal(updated.assets[0].value,50)
  assert.equal(updated.assetCategories[0].includeInInvesting,false)
})
