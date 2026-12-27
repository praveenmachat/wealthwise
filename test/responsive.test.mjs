import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseHTML} from 'linkedom'

// These are stylesheet/DOM regressions, not pixel-level browser layout tests.
const css=readFileSync(new URL('../web/style.css',import.meta.url),'utf8')
const {document}=parseHTML('<!doctype html><html><head><style>'+css+'</style></head><body></body></html>')
const rules=[...document.querySelector('style').sheet.cssRules]
const flat=rules.flatMap(r=>[r,...(r.cssRules??[])])
const compact=v=>String(v??'').replace(/\s+/g,'')
const hasDecl=(list,selector,property,value)=>list.some(r=>compact(r.selectorText).includes(compact(selector))&&compact(r.style?.getPropertyValue(property))===compact(value))

test('mobile header tools stay visible, with a compact brand and larger interaction targets',()=>{
  assert.ok(!flat.some(r=>/(?:\bactions\b.*\.tool|\bhead\b.*\.tool)/.test(r.selectorText??'')&&r.style?.display==='none'))
  assert.ok(hasDecl(flat,'.head .actions .tool','height','44px'))
  assert.ok(hasDecl(flat,'.head .brand img','width','32px'))
  assert.ok(hasDecl(flat,'.month .tool','height','44px'))
})

test('narrow entries retain readable labels, amounts and monthly remaining summary',()=>{
  assert.ok(hasDecl(flat,'.row .grow b','white-space','normal'))
  assert.ok(hasDecl(flat,'#results .row:has(>.symbol)','display','grid'))
  assert.ok(hasDecl(flat,'#results .row:has(>.symbol)>strong','grid-row','2'))
  assert.ok(hasDecl(flat,'.monthlyTotals .remaining','grid-column','1/-1'))
})

test('modal controls and notices remain accessible on small screens',()=>{
  assert.ok(hasDecl(flat,'.dialogtitle','position','sticky'))
  assert.ok(hasDecl(flat,'.dialogNotice','overflow-wrap','anywhere'))
  assert.ok(hasDecl(flat,'.accountNote','overflow-wrap','anywhere'))
  assert.ok(hasDecl(flat,'button:disabled','cursor','not-allowed'))
})
