import test from 'node:test'
import assert from 'node:assert/strict'
import {DEFAULT_TAB,shortcutAction,shortcutFromQuery,dispatchShortcut} from '../web/launch.mjs'

test('Income & expenses is the initial screen and the shortcut allowlist is exact',()=>{
  assert.equal(DEFAULT_TAB,'flow')
  for(const value of ['income','expense','sms','image','entry','assets']){
    assert.equal(shortcutAction(value),value)
    assert.equal(shortcutFromQuery(new URLSearchParams({action:value})),value)
  }
  for(const value of ['','Income','logout','help','//example.com','https://example.com','income&amount=8000',null,[],{}])
    assert.equal(shortcutAction(value),'')
  for(const query of ['','action=income&action=expense','action=income&action=income','action=%2F%2Fexample.com','action=logout'])
    assert.equal(shortcutFromQuery(new URLSearchParams(query)),'')
})

test('Gmail shortcut only opens settings and rejects extra actions',()=>{
  let opens=0
  const gmail=()=>opens++
  for(const query of ['action=gmail','action=gmail&action=expense','action=sync','action=disconnect'])
    dispatchShortcut(shortcutFromQuery(new URLSearchParams(query)),{gmail})
  assert.equal(opens,1)
})

test('quick-entry shortcuts open only a new blank transaction with the requested type',()=>{
  const opened=[]
  const handlers={entry:(...args)=>opened.push(['entry',...args]),sms:()=>opened.push(['sms']),image:()=>opened.push(['image']),assets:()=>opened.push(['assets'])}
  assert.equal(dispatchShortcut('income',handlers),true)
  assert.equal(dispatchShortcut('expense',handlers),true)
  assert.equal(dispatchShortcut('entry',handlers),true)
  assert.equal(dispatchShortcut('sms',handlers),true)
  assert.equal(dispatchShortcut('image',handlers),true)
  assert.equal(dispatchShortcut('assets',handlers),true)
  assert.deepEqual(opened,[['entry',{type:'income'}],['entry',{type:'expense'}],['entry'],['sms'],['image'],['assets']])
  assert.equal(dispatchShortcut('delete',handlers),false)
  assert.equal(dispatchShortcut('https://example.com',handlers),false)
  assert.equal(opened.length,6)
})
