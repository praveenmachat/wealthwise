import test from 'node:test'
import assert from 'node:assert/strict'
import {parseNavReport,findSchemes,updateNavValues} from '../server/nav.mjs'
import {apply,emptyState,totals} from '../web/ledger.mjs'
import {screen} from '../web/views.mjs'

const sample=`Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date
Open Ended Schemes
Example Mutual Fund
123456;INF123456789;-;Example Equity Fund;Direct Plan;Growth Option;42.1234;22-Dec-2026
123457;INF123456780;-;Example Equity Fund;Regular Plan;Growth Option;40.1111;22-Dec-2026
123458;INF123456781;-;Example Equity Fund;Direct Plan;IDCW Option;N.A.;22-Dec-2026
123459;INF123456782;-;Example Legacy Fund Growth;30.1;21-Dec-2026
123460;INF123456783;-;Invalid Date;Regular;Growth;10;31-Feb-2026
123461;INF123456784;-;Future;Regular;Growth;10;23-Dec-2026
`
const quotes=parseNavReport(sample,'2026-12-22')
const id=crypto.randomUUID()
const plan={amount:1000,due:'2025-01-31'}
const item={id,kind:'Fund',name:'My SIP',value:0,currency:'INR',fundType:'sip',sipPlan:plan,navHolding:{schemeCode:'123456',units:12.345678}}
const tracked=()=>updateNavValues(apply(emptyState(),{op:'asset',item}),quotes,{requiredId:id})
test('official current eight-column and legacy six-column AMFI data, exact scheme and ISIN search',()=>{
  assert.equal(quotes.size,3)
  assert.equal(quotes.get('123456').nav,42.1234)
  assert.match(quotes.get('123456').name,/Direct Plan.*Growth Option/)
  assert.equal(quotes.get('123459').date,'2026-12-21')
  assert.deepEqual(findSchemes(quotes,'example equity direct').map(x=>x.code),['123456'])
  assert.deepEqual(findSchemes(quotes,'INF123456780').map(x=>x.code),['123457'])
  assert.deepEqual(findSchemes(quotes,'123456').map(x=>x.code),['123456'])
})
test('valuation uses manually entered units, exact plan NAV, preserves history and rejects missing schemes',()=>{
  const d=tracked(),a=d.assets[0]
  assert.equal(a.value,520.04)
  assert.equal(totals(d,'INR','2026-12').assets,a.value)
  assert.equal(a.navHolding.history.length,1)
  assert.equal(updateNavValues(d,quotes),d)
  assert.equal(updateNavValues(d,new Map()),d)
  assert.throws(()=>updateNavValues(d,new Map(),{requiredId:id}),/No NAV/)
  const newer=new Map([['123456',{...quotes.get('123456'),nav:43,date:'2026-12-23'}]])
  const next=updateNavValues(d,newer)
  assert.equal(next.assets[0].value,530.86)
  assert.equal(next.assets[0].navHolding.history.length,2)
  assert.equal(updateNavValues(next,quotes),next)
  assert.throws(()=>updateNavValues(next,quotes,{requiredId:id}),/older NAV/)
  assert.throws(()=>apply(d,{op:'snapshot',rows:[{id,value:200,kind:'Fund',currency:'INR'}]}),/NAV-tracked/)
  assert.throws(()=>apply(emptyState(),{op:'asset',item:{...item,navHolding:{schemeCode:'123456',units:-1}}}),/Enter units/)
  assert.throws(()=>apply(emptyState(),{op:'asset',item:{...item,currency:'AED'}}),/INR SIP/)
})
test('payment takes total units, advances schedule without double counting and refreshes valuation',()=>{
  const d=tracked()
  const next=apply(d,{op:'sip',id,plan:0,due:plan.due,units:20})
  assert.equal(next.assets[0].navHolding.units,20)
  assert.equal(next.assets[0].value,842.47)
  assert.equal(next.assets[0].sips[0].due,'2025-02-28')
  assert.throws(()=>apply(next,{op:'sip',id,plan:0,due:plan.due,units:20}),/already confirmed/)
  assert.throws(()=>apply(next,{op:'sip',id,plan:0,due:'2025-02-28',units:1}),/total allotted units/)
})
test('separate categories use existing fund metadata, no recorded fund counted twice',()=>{
  const d=tracked()
  d.assets.push({id:crypto.randomUUID(),kind:'Fund',name:'Lump example',currency:'INR',value:200,fundType:'lumpSum'},
    {id:crypto.randomUUID(),kind:'Fund',name:'Unknown fund',currency:'INR',value:50},
    {id:crypto.randomUUID(),kind:'Fund',name:'Legacy SIP',currency:'INR',value:500,sips:[{status:'Active',start:'2025-01-01',amount:50}]})
  const html=screen({data:d,tab:'assets',month:'2026-12',currency:'INR'})
  assert.match(html,/data-kind="SIP Funds"/)
  assert.match(html,/data-kind="Lump Sum Funds"/)
  assert.match(html,/Confirm investment method/)
  assert.match(html,/12\.345678 units · NAV ₹42\.1234/)
  assert.equal(totals(d,'INR','2026-12').assets,1270.04)
})
