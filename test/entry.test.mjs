import test from 'node:test'
import assert from 'node:assert/strict'
import {parseHTML} from 'linkedom'
import {entryAccounts,initialAccount,entryDefaults,methodChoices,bindEntry,syncEntryTitle} from '../web/entry.mjs'
import {parseAlert} from '../web/parse.mjs'

const card={id:'card',kind:'Credit card',currency:'AED',name:'Rewards',last4:'9876'}
const bank={id:'bank',kind:'Bank',currency:'INR',name:'Savings',last4:'1234',info:{defaultMethodId:'UPI'}}
const cash={id:'wallet',kind:'Cash',name:'Travel',currency:'USD'}
const old={...card,id:'old',inactive:true,last4:'8888'}
const data={assets:[cash,old,card,bank,{id:'fund',kind:'Fund'}],transactions:[
  {assetId:'wallet',date:'2026-10-01'},{assetId:'bank',date:'2026-12-03'},
  {assetId:'card',date:'2026-12-03'},{assetId:'bank',date:'2026-08-31'}
]}

test('recent accounts across currencies sort by latest use without choosing a default account',()=>{
  const original=structuredClone(data)
  const list=entryAccounts(data)
  assert.deepEqual(list.map(([id])=>id),['','bank','card','wallet'])
  assert.match(list[1][1],/1234.*INR/)
  assert.ok(entryAccounts(data,old.id).some(([id])=>id===old.id))
  assert.equal(initialAccount(data,{},false),'')
  assert.equal(initialAccount(data,{assetId:old.id},false),'')
  assert.equal(initialAccount(data,{assetId:old.id},true),old.id)
  assert.deepEqual(data,original)
})

test('account changes switch methods and currencies while overrides stay local to one transaction',()=>{
  const original=structuredClone(data)
  const state=entryDefaults(data,{},false,'')
  assert.deepEqual(state.choose('card','INR'),{currency:'AED',method:'Credit card'})
  state.override('card','Bank transfer')
  assert.deepEqual(state.choose('bank','AED'),{currency:'INR',method:'UPI'})
  assert.deepEqual(state.choose('wallet','INR'),{currency:'USD',method:'Cash'})
  assert.deepEqual(state.choose('card','USD'),{currency:'AED',method:'Bank transfer'})
  assert.deepEqual(state.choose('','USD'),{currency:'USD',method:''})
  assert.equal(entryDefaults(data,{},false,'').choose('card','INR').method,'Credit card')
  for(const methodId of ['UPI','']){
    assert.equal(entryDefaults(data,{methodId},true,'card').choose('card','AED').method,methodId)
  }
  const renamed={...data,masters:[{group:'methods',id:'Credit card',name:'Credit purchase'}]}
  assert.deepEqual(methodChoices(renamed).find(([id])=>id==='Credit card'),['Credit card','Credit purchase'])
  assert.deepEqual(data,original)
})

test('reviewed alerts use unique matches only and preserve imported payment methods',()=>{
  for(const source of ['sms','image','gmail']){
    const t=parseAlert('Your card XXXX9876 has been used for AED 35.00 at PARKING LLC on 14/12/2026.',{today:'2026-12-15',source,currency:'INR'})
    const id=initialAccount(data,t,false)
    assert.equal(id,card.id)
    assert.deepEqual(entryDefaults(data,t,false,id).choose(id,'INR'),{currency:'AED',method:'Credit card'})
    assert.equal(entryDefaults(data,{...t,methodId:'UPI'},false,id).choose(id,'INR').method,'UPI')
    assert.equal(initialAccount(data,{...t,currency:'USD'},false),'')
    assert.equal(initialAccount({...data,assets:[...data.assets,{...card,id:'another'}]},t,false),'')
    assert.equal(initialAccount(data,{...t,assetId:bank.id},false),'')
    assert.equal(initialAccount(data,t,true),'')
  }
})

test('entry form updates description and currency without overwriting typed or imported text',()=>{
  const {document,Event}=parseHTML(`<form>
    <input name="title"><input name="category" value="Groceries">
    <input name="assetId" value="card"><select name="currency"><option value="INR" selected>INR</option></select>
    <select name="methodId"></select><span class="methodValue"></span><span class="methodAction"></span><small class="currencyNote"></small><small class="accountNote" hidden></small>
  </form>`)
  const form=document.querySelector('form')
  // Linkedom does not supply these two browser form collections.
  const fields=Object.fromEntries([...form.querySelectorAll('[name]')].map(el=>[el.name,el]))
  Object.defineProperty(form,'elements',{value:fields})
  Object.defineProperty(fields.methodId,'selectedOptions',{get(){return this.querySelectorAll('[selected]')}})
  bindEntry(form,data,{currency:'AED',amount:5},false,card.id)
  assert.equal(fields.title.value,'Groceries')
  assert.equal(fields.currency.value,'AED')
  assert.equal(fields.methodId.value,'Credit card')
  assert.equal(form.querySelector('.methodValue').textContent,'Credit card')
  assert.equal(form.querySelector('.accountNote').hidden,true)
  fields.assetId.value=bank.id
  fields.assetId.dispatchEvent(new Event('change'))
  assert.equal(fields.currency.value,'INR')
  assert.equal(fields.methodId.value,'UPI')
  assert.equal(form.querySelector('.currencyNote').hidden,false)
  fields.category.value='Travel'
  syncEntryTitle(form)
  assert.equal(fields.title.value,'Travel')
  fields.title.value='My own description'
  fields.title.dispatchEvent(new Event('input'))
  fields.category.value='Fuel'
  syncEntryTitle(form)
  assert.equal(fields.title.value,'My own description')
  fields.assetId.value=''
  fields.assetId.dispatchEvent(new Event('change'))
  assert.equal(form.querySelector('.accountNote').hidden,false)
  const merchant={value:'Existing merchant',dataset:{}}
  syncEntryTitle({elements:{title:merchant,category:fields.category}})
  assert.equal(merchant.value,'Existing merchant')
})

test('a changed account currency warns about amounts already typed in a manual entry',()=>{
  const {document,Event}=parseHTML(`<form>
    <input name="title"><input name="category" value="Groceries">
    <input name="amount"><input name="assetId" value="card">
    <select name="currency"><option value="AED" selected>AED</option></select>
    <select name="methodId"></select><span class="methodValue"></span><span class="methodAction"></span><small class="currencyNote"></small>
  </form>`)
  const form=document.querySelector('form'),fields=Object.fromEntries([...form.querySelectorAll('[name]')].map(el=>[el.name,el]))
  Object.defineProperty(form,'elements',{value:fields})
  Object.defineProperty(fields.methodId,'selectedOptions',{get(){return this.querySelectorAll('[selected]')}})
  bindEntry(form,data,{},false,card.id)
  fields.amount.value='100'
  fields.amount.dispatchEvent(new Event('input'))
  fields.assetId.value=bank.id
  fields.assetId.dispatchEvent(new Event('change'))
  const note=form.querySelector('.currencyNote')
  assert.equal(fields.currency.value,'INR')
  assert.equal(fields.amount.value,'100')
  assert.equal(note.hidden,false)
  assert.match(note.textContent,/Amount entered in AED.*INR.*No conversion/)
  fields.amount.value='2500'
  fields.amount.dispatchEvent(new Event('input'))
  assert.equal(note.hidden,true)
})
