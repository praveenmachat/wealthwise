import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseHTML } from 'linkedom'
import { randomUUID } from 'node:crypto'
import { emptyState } from '../web/ledger.mjs'
import { screen, login, shift, filtered, today, emiHistory, emiDetailsBody } from '../web/views.mjs'

// Fixed reporting date so all January and February fixtures have posted.
test.before(()=>test.mock.timers.enable({apis:['Date'],now:Date.parse('2027-03-03T08:00:00Z')}))
test.after(()=>test.mock.timers.reset())
function state(overrides = {}) {
  const bank = { id: randomUUID(), name: 'Current & savings', last4: '0456', kind: 'Bank', value: 500, currency: 'AED' }
  const debt = { id: randomUUID(), name: 'Card', last4: '1234', kind: 'Credit card', value: 125, currency: 'AED' }
  const other = { id: randomUUID(), name: 'Foreign deposit', last4: '', kind: 'Deposit', value: 123456.50, currency: 'INR' }
  const spend = { id: randomUUID(), title: 'Market', type: 'expense', amount: 88.15, source: 'gmail',
    date: '2027-01-04', category: 'Groceries', currency: 'AED', assetId: debt.id }
  const salary = { ...spend, id: randomUUID(), title: 'Payday', type: 'income', amount: 2000,
    source: 'sms', date: '2027-01-10', category: 'Salary', assetId: bank.id }
  const previous = { ...spend, id: randomUUID(), title: 'Prior month', date: '2026-12-30', amount: 40, assetId: null }
  const rupees = { ...spend, id: randomUUID(), title: 'India purchase', currency: 'INR', amount: 100, assetId: null }
  return {
    currency: 'AED', month: '2027-01', tab: 'home', q: '', filter: '', mask: false, mail: { connected: true },
    data: { assets: [bank, debt, other], transactions: [spend, salary, previous, rupees], reviews: [{ id: randomUUID() }] },
    ...overrides
  }
}
const dom = html => parseHTML('<!doctype html><html><body>' + html + '</body></html>').document
const render = options => dom(screen(state(options)))
const contents = (doc, selector) => Array.from(doc.querySelectorAll(selector), el => el.textContent.trim())

test('all three tabs are navigable from empty workspaces and expose install and entry points', () => {
  for (const tab of ['home', 'assets', 'flow']) {
    const doc = render({ tab, data: emptyState(), mail: null })
    assert.deepEqual(Array.from(doc.querySelectorAll('nav [data-tab]'), el => el.dataset.tab), ['home', 'assets', 'flow'])
    assert.equal(doc.querySelector('nav [aria-current="page"]').dataset.tab, tab)
    assert.ok(doc.querySelector('button[data-act="install"]'))
    if(tab==='home'){
      for(const act of ['asset','entry','lend','borrow','sms','image','mail'])assert.equal(doc.querySelector('[data-act="'+act+'"]'),null)
      assert.ok(doc.querySelector('main [data-tab="assets"]'))
      assert.ok(doc.querySelector('main [data-tab="flow"]'))
    }else assert.ok(doc.querySelector(tab === 'assets' ? 'button[data-act="asset"]' : 'button[data-act="entry"]'))
    assert.equal(doc.querySelector('[data-act="reviews"]'), null)
    if (tab !== 'flow') assert.equal(doc.querySelector('.quickEntry'), null)
    if (tab === 'flow') {
      assert.deepEqual(contents(doc, '.quickEntry button'), ['Add expense', 'Add income'])
      assert.deepEqual(Array.from(doc.querySelectorAll('.quickEntry button'), el=>el.dataset.act), ['expense','income'])
      for (const action of ['sms', 'image', 'mail']) assert.ok(doc.querySelector('[data-act="' + action + '"]'))
      assert.match(doc.querySelector('[data-act="mail"]').textContent, /connect bank alerts/i)
    }
    assert.doesNotMatch(doc.body.innerHTML, /NaN|Infinity|undefined/)
  }
})

test('dashboard hides net worth and reports six months of activity with read-only drill-downs', () => {
  const doc = render()
  assert.equal(doc.querySelector('.worth'), null)
  assert.doesNotMatch(doc.body.textContent, /Net worth|2,286\.85/)
  assert.ok(doc.querySelector('[data-act="mask"]'))
  assert.deepEqual(contents(doc, '.monthlyTotals strong'), ['AED 2,000.00', 'AED 88.15', 'AED 1,911.85'])
  assert.equal(doc.querySelector('[data-act="entry"],[data-act="asset"],[data-act="lend"],[data-act="borrow"],.imports'),null)
  assert.equal(doc.querySelector('.spend').dataset.category,'Groceries')
  assert.equal(doc.querySelector('.legend button').dataset.group,'Bank')
  assert.equal(doc.querySelector('[data-target="debts"]').dataset.tab,'assets')
  assert.deepEqual(filtered(state({category:'Groceries',filter:'expense'})).map(x=>x.title),['Market'])
  assert.deepEqual(contents(render({tab:'flow'}),'#results .row b'),['Payday','Market'])
  assert.match(doc.querySelector('[data-tab="flow"][data-target="reviews"]').textContent, /1 Gmail alert needs review/)
  assert.equal(doc.querySelector('[data-act="mail"]'),null)
  assert.equal(shift('2027-01', -1), '2026-12')
  assert.equal(shift('2026-12', 1), '2027-01')
  const months = Array.from(doc.querySelectorAll('[data-act="period"]'))
  assert.deepEqual(months.map(el => el.dataset.month), ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01'])
  assert.match(months[4].getAttribute('aria-label'), /December 2026.*40\.00/)
  assert.doesNotMatch(doc.body.textContent, /Foreign deposit|India purchase|Prior month/)
})

test('asset values and cash flow summaries include linked transactions and support INR formatting', () => {
  const assets = render({ tab: 'assets' })
  assert.deepEqual(contents(assets, 'button.row b'), ['Current & savings', 'Card'])
  assert.deepEqual(contents(assets, '.stats strong'), ['2,500.00', '213.15', '2,286.85'])
  assert.deepEqual(contents(assets, 'button.row strong'), ['2,500.00', '213.15'])
  assert.deepEqual(contents(render({ tab: 'assets', currency: 'INR' }), 'button.row strong'), ['1.23 lakh'])
  const flow = render({ tab: 'flow' })
  assert.ok(flow.querySelector('.title + .quickEntry + .imports'))
  assert.deepEqual(Array.from(flow.querySelectorAll('.imports button'),b=>b.dataset.act),['sms','image','trades','mail'])
  assert.ok(assets.querySelector('button[data-act="trades"]'))
  assert.ok(flow.querySelector('.imports + .monthlyTotals + [data-act="reviews"] + .flowColumns > .upcoming + .entries #results'))
  assert.ok(flow.querySelector('.flowColumns + #finance'))
  assert.ok(flow.querySelector('.entries [data-act="sipReview"]'))
  assert.equal(flow.querySelector('.stats,.investmentSummary,.payday'),null)
  assert.deepEqual(contents(render(),'.monthlyTotals .remaining strong'),['AED 1,911.85'])
  assert.deepEqual(contents(render({ tab: 'flow', currency: 'INR' }), '#results .row b'), ['India purchase'])
  for (const q of ['GROCERIES', 'Gmail', '  marKeT '])
    assert.deepEqual(filtered(state({ q })).map(t => t.title), ['Market'])
  assert.deepEqual(filtered(state({ q: 'savings', filter: 'income' })).map(t => t.title), ['Payday'])
  assert.deepEqual(filtered(state({ q: 'Market', filter: 'income' })), [])
})

test('monthly totals sit above history and use the whole selected month, currency and privacy setting',()=>{
  const flow=options=>render({tab:'flow',...options})
  const values=options=>contents(flow(options),'.monthlyTotals strong')
  const doc=flow({data:emptyState()})
  assert.ok(doc.querySelector('.imports + .monthlyTotals + .flowColumns > .upcoming + .entries'))
  assert.equal(doc.querySelector('.monthlyTotals').getAttribute('aria-label'),'January 2027 totals')
  assert.deepEqual(Array.from(doc.querySelectorAll('.monthlyTotals [data-filter]'),b=>b.dataset.filter),['income','expense'])
  assert.ok(doc.querySelector('.monthlyTotals .remaining[data-target="entries"]'))
  assert.deepEqual(values({data:emptyState()}),['AED 0.00','AED 0.00','AED 0.00'])
  assert.deepEqual(values({filter:'expense',category:'Groceries',q:'no results'}),['AED 2,000.00','AED 88.15','AED 1,911.85'])
  assert.deepEqual(values({month:'2026-12'}),['AED 0.00','AED 40.00','AED -40.00'])
  assert.deepEqual(values({currency:'INR'}),['INR 0.00','INR 100.00','INR -100.00'])
  assert.deepEqual(values({fx:{rates:{AED:4,INR:100,USD:1,GBP:0.8,EUR:0.9},date:'2027-01-10'}}),['AED 2,000.00','AED 92.15','AED 1,907.85'])
  assert.deepEqual(values({mask:true}),['AED ••••','AED ••••','AED ••••'])
  const {data}=state()
  for(const type of ['borrow','repay','transferIn','transferOut','investment','redemption']){
    data.transactions.push({...data.transactions[0],id:randomUUID(),type,amount:125})
  }
  assert.deepEqual(values({data}),['AED 2,000.00','AED 88.15','AED 1,911.85'])
})

test('lending controls are on Income & expenses only, with agreements still in assets and totals',()=>{
  const {data}=state()
  for(const [kind,value] of [['Other',300],['Loan',100]]){
    data.assets.push({id:randomUUID(),kind,name:'Agreement '+kind,currency:'AED',value,
      agreement:{date:'2027-01-01',due:'2099-01-01',original:value}})
  }
  const assets=render({tab:'assets',data})
  assert.equal(assets.querySelector('#finance,[data-act="lend"],[data-act="borrow"]'),null)
  assert.deepEqual(contents(assets,'.stats strong'),['2,800.00','313.15','2,486.85'])
  assert.deepEqual(contents(assets,'[data-kind="Money lent"] [data-act="agreement"] strong'),['300.00'])
  assert.deepEqual(contents(assets,'[data-kind="Money borrowed"] [data-act="agreement"] strong'),['100.00'])
  assert.ok(assets.querySelector('.legend [data-group="Money lent"]'))
  const flow=render({tab:'flow',data})
  assert.equal(flow.querySelectorAll('#finance').length,1)
  assert.equal(flow.querySelector('#finance h2').textContent,'Lending & Borrowing')
  assert.deepEqual(contents(flow,'#finance .assetGroup summary b'),['Money lent · AED','Money borrowed · AED'])
  assert.equal(flow.querySelector('#filter option[value="lend"]').textContent,'Money lent')
  assert.equal(flow.querySelector('#filter option[value="borrow"]').textContent,'Money borrowed')
  assert.equal(flow.querySelector('#finance [data-act="lend"]').textContent,'Lend money')
  assert.equal(flow.querySelector('#finance [data-act="borrow"]').textContent,'Borrow money')
  for(const act of ['lend','borrow'])assert.ok(flow.querySelector('#finance [data-act="'+act+'"]'))
  assert.equal(flow.querySelectorAll('#finance [data-act="agreement"]').length,2)
  assert.equal(render({data}).querySelectorAll('[data-tab="flow"][data-target="finance"]').length,2)
  const overview=render({data})
  assert.deepEqual(contents(overview,'[data-tab="flow"][data-target="finance"] span'),['Money lent · Outstanding','Money borrowed · Outstanding'])
})

test('amount hiding covers rows, totals, chart labels, titles and bar heights', () => {
  for (const tab of ['home', 'assets', 'flow']) {
    const doc = render({ tab, mask: true })
    assert.doesNotMatch(doc.body.innerHTML, /2,286\.85|2,500\.00|213\.15|2,000\.00|88\.15|1,911\.85|40\.00|conic-gradient/)
    for (const bar of doc.querySelectorAll('.bars span')) assert.equal(bar.style.height, '0%')
  }
})

test('login errors, imported titles and live search terms are rendered as text', () => {
  const text = '"><img src=x onerror="boom()"> & details'
  const start = dom(login(text))
  assert.equal(start.querySelector('[role="alert"]').textContent, text)
  assert.equal(start.querySelector('.signin').getAttribute('href'), '/api/login')
  assert.match(start.querySelector('.access').textContent, /New users receive their own empty workspace/)
  assert.match(start.querySelector('.access').textContent, /separate consent/)
  assert.doesNotMatch(start.querySelector('.access').textContent, /invite-only|invited Google account/i)
  assert.equal(start.querySelector('[onerror]'), null)
  const s = state({ tab: 'flow', q: text })
  s.data.transactions[0].title = text
  const doc = dom(screen(s))
  assert.equal(doc.querySelector('#search').value, text)
  assert.deepEqual(contents(doc, '#results .row b'), [text])
  assert.equal(doc.querySelector('[onerror]'), null)
})

test('mobile shortcuts prioritize new manual entries and only allowed actions continue after sign-in',()=>{
  const manifest=JSON.parse(readFileSync(new URL('../web/manifest.webmanifest', import.meta.url),'utf8'))
  assert.deepEqual(manifest.shortcuts.map(({name,url})=>[name,url]),[
    ['Add expense','/?action=expense'],['Add income','/?action=income'],
    ['Paste SMS','/?action=sms'],['Scan image','/?action=image']
  ])
  for(const action of ['income','expense']){
    assert.equal(dom(login('',action)).querySelector('.signin').getAttribute('href'),'/api/login?action='+action)
  }
  for(const invalid of ['https://invalid.example/','expense&next=external','"><img src=x onerror="bad()">']){
    const doc=dom(login('',invalid))
    assert.equal(doc.querySelector('.signin').getAttribute('href'),'/api/login')
    assert.equal(doc.querySelector('[onerror]'),null)
  }
})

test('converts all accounts and activity in both directions without changing original entries',()=>{
  const fx={rates:{AED:4,INR:100,USD:1,GBP:0.8,EUR:0.9},date:'2026-12-20'}
  const s=state({fx})
  const before=JSON.stringify(s.data)
  assert.doesNotMatch(dom(screen(s)).body.textContent,/Net worth|7,225\.11/)
  assert.equal(contents(render({fx,tab:'assets'}),'.stats strong')[2],'7,225.11')
  assert.deepEqual(contents(render({fx,tab:'assets'}),'button.row strong'),['2,500.00','213.15','4,938.26'])
  assert.deepEqual(contents(render({fx}),'.monthlyTotals strong'),['AED 2,000.00','AED 92.15','AED 1,907.85'])
  assert.deepEqual(contents(render({fx,tab:'assets',currency:'INR'}),'button.row strong'),['62,500.00','5,328.75','1.23 lakh'])
  assert.equal(JSON.stringify(s.data),before)
})

test('shares collapse into one converted total with editable holdings and masked details',()=>{
 const s=state({tab:'assets',fx:{date:'2026-12-20',rates:{AED:4,INR:100,USD:1,GBP:0.8,EUR:0.9}}})
 s.data.assets=[{id:randomUUID(),kind:'Stocks',currency:'INR',name:'Test',value:2500,holding:{symbol:'XYZ',quantity:10,averageCost:200}},{id:randomUUID(),kind:'Stocks',currency:'AED',name:'Other',value:70}]
 const doc=dom(screen(s))
 assert.deepEqual(contents(doc,'.shares summary strong'),['170.00'])
 assert.equal(doc.querySelectorAll('.shares button[data-act="asset"]').length,2)
 assert.match(doc.querySelector('.shares').textContent,/Avg 8.00 · Price 10.00/)
 assert.doesNotMatch(dom(screen({...s,mask:true})).querySelector('.shares').textContent,/170.00|10.00|25.00%/)
})

test('all categories collapse and include linked account activity without duplicating balances',()=>{
 const s=state({tab:'assets'})
 s.data.assets.push({...s.data.assets[0],id:randomUUID(),name:'Second bank',value:20})
 const doc=dom(screen(s))
 assert.deepEqual(contents(doc,'summary b'),['Bank accounts','Credit cards'])
 assert.deepEqual(contents(doc,'summary strong'),['2,520.00','213.15'])
 assert.equal(doc.querySelectorAll('details[open]').length,0)
 assert.equal(doc.querySelectorAll('details button[data-act="asset"]').length,3)
})

test('monthly SIP totals exclude completed and cancelled plans and preserve holdings',async()=>{
 const {nextSip}=await import('../web/views.mjs')
 const {apply}=await import('../web/ledger.mjs')
 const p={start:'2025-11-11',end:'2099-11-11',status:'Active',amount:1000}
 assert.equal(nextSip(p,'2026-12-20'),'2027-01-11')
 assert.equal(nextSip(p,'2026-12-11'),'2026-12-11')
 const s=state({tab:'assets'})
 const item={id:randomUUID(),kind:'Fund',currency:'AED',name:'Example',value:2300}
 s.data.assets=[{...item,holding:{units:10},sips:[p,{...p,status:'Completed'},{...p,status:'Cancelled'}]}]
 const doc=dom(screen(s))
 assert.match(doc.querySelector('.shareTotals').textContent,/1,000.00 monthly/)
 assert.deepEqual(apply(s.data,{op:'asset',item:{...item,last4:''}}).assets[0].sips,s.data.assets[0].sips)
})
test('insurance and cars have independent expandable totals',()=>{
 const s=state({tab:'assets'})
 s.data.assets=['Insurance','Insurance','Insurance','Car','Car'].map((kind,i)=>({kind,id:randomUUID(),name:'Item '+i,value:100,currency:'AED'}))
 const doc=dom(screen(s))
 assert.deepEqual(contents(doc,'summary b'),['Insurance','Cars'])
 assert.deepEqual(contents(doc,'summary strong'),['300.00','200.00'])
 assert.equal(doc.querySelectorAll('details button[data-act="asset"]').length,5)
})
test('INR asset totals switch between lakh and exact rupees without losing precision',()=>{
  const opts={tab:'assets',currency:'INR'}
  const doc=render(opts)
  assert.equal(doc.querySelector('summary strong').textContent,'1.23 lakh')
  assert.equal(doc.querySelector('.stats strong').textContent,'1.23 lakh')
  assert.equal(render({...opts,exactRupees:true}).querySelector('.stats strong').textContent,'1,23,456.50')
  assert.equal(render({...opts,mask:true}).querySelector('.stats strong').textContent,'••••')
})
test('foreign assets show their original value only when visible and converted',()=>{
 const s=state({tab:'assets',fx:{date:'2026-12-20',rates:{AED:4,INR:100,USD:1,GBP:0.8,EUR:0.9}}})
 s.data.assets[2].value=225233
 assert.deepEqual(contents(dom(screen(s)),'.originalValue'),['₹2,25,233.00 · Original value'])
 assert.equal(dom(screen({...s,mask:true})).querySelector('.originalValue'),null)
})

test('Gmail import mode and failures are visible on mobile and desktop', () => {
  for(const tab of ['flow']){
    for(const [mail,compact,detail] of [
      [{connected:true},'Connected','Connected · Scan manually'],
      [{connected:true,auto:true,automaticScans:true},'Auto-save','Auto-save · Every 15 min'],
      [{connected:true,auto:false,automaticScans:false},'Review only','Review only · Scan manually'],
      [{connected:true,auto:true,lastError:'Expired'},'Check sync','Check Gmail sync'],
      [{connected:false},'Connect','Connect bank alerts'],
      [{unavailable:true},'Unavailable','Check Gmail sync']
    ]){
      const card=render({tab,mail}).querySelector('button[data-act="mail"]')
      assert.equal(card.querySelector('.compact').textContent,compact)
      assert.equal(card.querySelector('.detail').textContent,detail)
    }
  }
})

test('principal movements are separate from income and expense filters while remaining reconciles across months',()=>{
  const s=state({tab:'flow'})
  const entry=(type,amount,category,date)=>({...s.data.transactions[0],id:randomUUID(),type,amount,category,title:category,date})
  s.data.transactions.push(entry('lend',800,'Money lent','2027-01-04'),
    entry('collect',175,'Principal received','2027-02-05'),entry('income',5,'Interest','2027-02-05'))
  const before=structuredClone(s.data)
  const amounts=()=>contents(dom(screen(s)),'.monthlyTotals strong')
  assert.deepEqual(amounts(),['AED 2,000.00','AED 88.15','AED 1,111.85'])
  assert.deepEqual(filtered({...s,filter:'expense'}).map(t=>t.type),['expense'])
  assert.deepEqual(filtered({...s,filter:'lend'}).map(t=>t.amount),[800])
  const home=dom(screen({...s,tab:'home'}))
  assert.deepEqual(contents(home,'.monthlyTotals strong'),amounts())
  assert.deepEqual(contents(home,'.monthlyTotals .remaining strong'),['AED 1,111.85'])
  assert.deepEqual(contents(home,'[data-category="Money lent"] b'),[])
  assert.deepEqual(contents(home,'.principalMovements [data-filter="lend"] b'),['−800.00'])
  assert.deepEqual(contents(dom(screen(s)),'.principalMovements [data-filter="lend"] b'),['−800.00'])
  s.month='2027-02'
  assert.deepEqual(amounts(),['AED 5.00','AED 0.00','AED 180.00'])
  assert.deepEqual(filtered({...s,filter:'income'}).map(t=>t.type),['income'])
  assert.deepEqual(filtered({...s,filter:'collect'}).map(t=>t.amount),[175])
  assert.deepEqual(contents(dom(screen(s)),'.principalMovements [data-filter="collect"] b'),['+175.00'])
  assert.deepEqual(s.data,before)
})

test('monthly principal movement cards reconcile lending, recovery, borrowing and repayment on both screens',()=>{
  const s=state()
  const {data}=s
  data.transactions=[
    {...data.transactions[1],amount:18000},
    {...data.transactions[0],amount:2209.01},
    ...[['lend',8000],['collect',8000],['borrow',150],['repay',20]].map(([type,amount])=>({
      ...data.transactions[0],id:randomUUID(),type,amount,title:type,category:type
    }))
  ]
  const before=structuredClone(data)
  for(const tab of ['home','flow']){
    const doc=dom(screen({...s,tab}))
    const totals=['AED 18,000.00','AED 2,209.01']
    const remaining='15,920.99'
    assert.deepEqual(contents(doc,'.monthlyTotals strong'),[...totals,'AED '+remaining])
    assert.deepEqual(contents(doc,'.principalMovements .dashLine b'),['−8,000.00','+8,000.00','+150.00','−20.00'])
    assert.ok(doc.querySelector('main > .principalMovements + footer'), 'Principal movements must be the last content section on both pages')
    assert.ok(doc.querySelector(tab==='home'?'.overview + .principalMovements':'#finance + .principalMovements'))
    assert.deepEqual(Array.from(doc.querySelectorAll('.principalMovements button'),b=>b.dataset.filter),['lend','collect','borrow','repay'])
    assert.ok(Array.from(doc.querySelectorAll('.principalMovements button')).every(b=>b.dataset.tab==='flow'&&b.dataset.target==='entries'))
    if(tab==='home'){
      assert.deepEqual(contents(doc,'.monthlyTotals .remaining strong'),['AED '+remaining])
      assert.deepEqual(contents(doc,'.investmentSummary .dashLine[data-filter=""] b'),[remaining])
    }
    const masked=dom(screen({...s,tab,mask:true}))
    assert.doesNotMatch(masked.querySelector('.principalMovements').innerHTML,/8,000\.00|150\.00|20\.00/)
  }
  assert.deepEqual(s.data,before)
})

test('principal movements use selected currency and FX conversion in both remaining and movement cards',()=>{
  const s=state({tab:'flow'})
  const entry=(type,amount,currency)=>({...s.data.transactions[0],id:randomUUID(),type,amount,currency,title:type,category:type})
  s.data.transactions.push(entry('lend',800,'AED'),entry('collect',1000,'INR'),entry('lend',250,'INR'))
  let doc=dom(screen(s))
  assert.deepEqual(contents(doc,'.principalMovements .dashLine b'),['−800.00'])
  assert.deepEqual(contents(doc,'.monthlyTotals strong'),['AED 2,000.00','AED 88.15','AED 1,111.85'])
  doc=dom(screen({...s,fx:{rates:{AED:4,INR:100,USD:1,GBP:0.8,EUR:0.9},date:'2027-01-10'}}))
  assert.deepEqual(contents(doc,'.principalMovements .dashLine b'),['−810.00','+40.00'])
  assert.deepEqual(contents(doc,'.monthlyTotals strong'),['AED 2,000.00','AED 92.15','AED 1,137.85'])
})

test('dashboard balance tiles use millions or INR crores while monthly totals and drilldowns remain exact',()=>{
  const s=state()
  s.data={...emptyState(),assets:[
    {id:randomUUID(),kind:'Bank',currency:'AED',name:'AED savings',value:1830000},
    {id:randomUUID(),kind:'Loan',currency:'AED',name:'AED loan',value:210000},
    {id:randomUUID(),kind:'Bank',currency:'INR',name:'INR savings',value:46200000},
    {id:randomUUID(),kind:'Loan',currency:'INR',name:'INR loan',value:5300000}
  ],transactions:[{...s.data.transactions[1],currency:'INR',amount:250000,assetId:null}]}
  const doc=dom(screen(s))
  assert.deepEqual(contents(doc,'.dashTile strong'),['AED 1.83 M','AED 0.21 M'])
  assert.equal(doc.querySelectorAll('.dashTile').length,2)
  assert.match(doc.querySelector('.dashTile').getAttribute('aria-label'),/AED 1.83 million/)
  assert.ok(doc.querySelector('.monthlyTotals .remaining[data-target="entries"]'))
  const inr=dom(screen({...s,currency:'INR'}))
  assert.deepEqual(contents(inr,'.dashTile strong'),['₹ 4.62 Cr','₹ 0.53 Cr'])
  assert.deepEqual(contents(inr,'.monthlyTotals strong'),['INR 2,50,000.00','INR 0.00','INR 2,50,000.00'])
  assert.match(inr.querySelector('.dashTile').getAttribute('aria-label'),/INR 4.62 crore/)
  assert.deepEqual(contents(dom(screen({...s,currency:'INR',tab:'assets',exactRupees:true})),'.stats strong'),['4,62,00,000.00','53,00,000.00','4,09,00,000.00'])
  const masked=dom(screen({...s,currency:'INR',mask:true}))
  assert.deepEqual(contents(masked,'.dashTile strong'),['••••','••••'])
  assert.doesNotMatch(masked.querySelector('.dashTiles').innerHTML,/4\.62|0\.53/)
})

test('EMI histories preserve unlinked confirmations and linked expenses open read-only details',()=>{
  const s=state({tab:'flow'}),account=s.data.assets[0]
  const loan={id:randomUUID(),kind:'Loan',name:'Personal loan',value:300,currency:'AED',emi:{left:3,day:10,due:'2027-02-10',amount:100,history:[]}}
  const paid={id:randomUUID(),title:'Loan debit',category:'EMI',type:'expense',amount:100,currency:'AED',date:'2027-01-10',assetId:account.id,source:'sms',emiLoanId:loan.id,emiDue:'2027-01-10'}
  loan.emi.history=[
    {due:'2026-12-10',confirmed:'2026-12-10',before:500,after:400},
    {due:paid.emiDue,confirmed:'2027-01-10',before:400,after:300,transactionId:paid.id,date:paid.date,amount:paid.amount,account:account.id}
  ]
  s.data.assets.push(loan);s.data.transactions.push(paid)
  const history=dom(emiHistory(s.data,loan))
  const repair=history.querySelector('[data-act="emiExpense"]')
  assert.equal(repair.textContent,'Record expense')
  assert.equal(repair.dataset.due,'2026-12-10')
  assert.equal(repair.dataset.id,loan.id)
  assert.equal(history.querySelector('[data-act="emiDetails"]').dataset.id,paid.id)
  assert.match(history.body.textContent,/Expense not linked · loan already updated/)
  const row=dom(screen(s)).querySelector('[data-id="'+paid.id+'"]')
  assert.equal(row.dataset.act,'emiDetails')
  assert.equal(row.querySelector('.editLabel'),null)
  const detail=dom(emiDetailsBody(s.data,paid))
  assert.match(detail.body.textContent,/Personal loan/)
  assert.match(detail.body.textContent,/2027-01-10/)
  assert.match(detail.body.textContent,/100.00/)
  assert.equal(detail.querySelector('[data-act="entry"],[data-act="removeTransaction"]'),null)
  assert.equal(filtered({...s,filter:'expense'}).some(t=>t.id===paid.id),true)
})

test('scheduled payments follow Dubai today, independent of saved salary dates and the month selector',()=>{
  const s=state({month:'2020-01'})
  const due=today()
  const item={id:randomUUID(),name:'Rent <img>',amount:300,due,repeat:'once',currency:'AED'}
  s.data.budget={date:'2099-02-10',items:[item,{...item,name:'Already paid',paid:true}]}
  const before=structuredClone(s.data)
  for(const tab of ['home','flow']){
    const doc=dom(screen({...s,tab}))
    assert.doesNotMatch(doc.querySelector('.upcoming').textContent,/salary date|payday|daily allowance|Already paid/i)
    assert.equal(!!doc.querySelector('.payday'),tab==='home')
    assert.equal(doc.querySelector('.upcoming img'),null)
    assert.ok(doc.querySelector('.upcoming .paymentRow[data-act="commitments"]'))
    assert.match(doc.querySelector('.upcoming').textContent,/Rent <img>/)
    assert.deepEqual(contents(doc,'.paymentTotal strong'),['AED 300.00'])
    assert.match(doc.querySelector('.paymentRow').textContent,/Today/)
    assert.equal(doc.querySelector('.upcoming time').getAttribute('datetime'),due)
    assert.doesNotMatch(dom(screen({...s,tab,mask:true})).querySelector('.upcoming').innerHTML,/300\.00|125\.00/)
    if(tab==='home')assert.ok(doc.querySelector('.monthlyTotals + .upcoming [data-target="upcoming"]'))
    else{
      assert.ok(doc.querySelector('.upcoming + .entries'))
      assert.ok(doc.querySelector('.cardBalances'))
      assert.deepEqual(contents(doc,'.monthlyTotals strong'),['AED 0.00','AED 0.00','AED 0.00'])
    }
  }
  assert.deepEqual(s.data,before)
})

test('privacy toggle is visible in the app header on every page',()=>{
  for(const tab of ['home','assets','flow']){
    for(const mask of [true,false]){
      const doc=render({tab,mask})
      const toggle=doc.querySelector('header [data-act="mask"]')
      assert.ok(toggle)
      assert.equal(toggle.getAttribute('aria-label'),mask?'Show amounts':'Hide amounts')
      assert.equal(doc.querySelectorAll('[data-act="mask"]').length,1)
    }
  }
})

test('empty transactions distinguish a filtered list from an empty month',()=>{
  const doc=render({tab:'flow',q:'not found',filter:'expense'})
  assert.equal(doc.querySelector('#results .empty strong').textContent,'No matching transactions')
  assert.equal(doc.querySelector('#results [data-act="clearFilters"]').textContent.trim(),'Clear filters')
  assert.equal(doc.querySelector('#results [data-act="entry"]'),null)
  const empty=render({tab:'flow',month:'1999-01'})
  assert.equal(empty.querySelector('#results .empty strong').textContent,'No transactions for January 1999')
  assert.ok(empty.querySelector('#results [data-act="entry"]'))
})

test('asset mix count matches positive chart contributions, not all records',()=>{
  for(const tab of ['home','assets']){
    const doc=render({tab})
    assert.equal(doc.querySelector('.ring b').textContent,'1')
    assert.match(doc.querySelector('.ring').getAttribute('aria-label'),/1 positive balance/)
    assert.equal(doc.querySelectorAll('.legend [data-group]').length,1)
    assert.match(doc.querySelector('.legend [data-group]').getAttribute('aria-label'),/100\.0 percent/)
    const masked=render({tab,mask:true})
    assert.doesNotMatch(masked.querySelector('.legend').innerHTML,/100\.0|2,500\.00/)
    assert.match(masked.querySelector('.legend [data-group]').getAttribute('aria-label'),/amount hidden/)
  }
})

test('confirmed legacy EMI expense repair is discoverable on all pages without marking the loan unpaid',()=>{
  const s=state(),loan={id:randomUUID(),kind:'Loan',name:'Car loan <img>',value:200,currency:'AED',
    emi:{day:10,left:2,due:'2099-01-10',amount:100,history:[
      {due:'2026-11-10',confirmed:'2026-11-11',before:400,after:300},
      {due:'2026-12-10',confirmed:'2026-12-11',before:300,after:200}
    ]}}
  s.data.assets.push(loan)
  for(const tab of ['home','assets','flow']){
    const doc=dom(screen({...s,tab}))
    const callout=doc.querySelector('[data-act="emiExpense"]')
    assert.equal(callout.dataset.due,'2026-12-10')
    assert.equal(callout.dataset.id,loan.id)
    assert.match(callout.textContent,/Car loan <img> · 2 confirmed EMIs · Record missing expense/)
    assert.equal(callout.querySelector('img'),null)
    assert.equal(doc.querySelector('[data-act="emi"]'),null)
  }
})

test('scheduled due EMI payment actions open confirmation directly, even when FX is unavailable',()=>{
  const s=state(),due=today(),loan={id:randomUUID(),kind:'Loan',name:'INR loan',value:5000,currency:'INR',
    emi:{day:Number(due.slice(-2)),left:2,due,amount:2500}}
  s.data.assets.push(loan)
  for(const tab of ['home','flow']){
    const doc=dom(screen({...s,tab}))
    const row=doc.querySelector('.upcoming button[data-act="emi"]')
    assert.equal(row.dataset.id,loan.id)
    assert.match(row.textContent,/Confirm payment/)
    assert.match(row.textContent,/INR 2,500\.00/)
    assert.equal(row.dataset.tab,undefined)
    assert.equal(doc.querySelector('.paymentTotal strong'),null)
  }
})

test('credit card assets expose payment and statement actions plus a masked paired payment history',()=>{
  const s=state({tab:'assets',mask:true})
  const [bank,card]=s.data.assets
  card.info={billing:15,payment:28}
  card.statement={date:'2020-01-15',due:'2020-01-28',amount:100,minimum:10}
  const transferId=randomUUID(),creditId=randomUUID()
  s.data.transactions.push(
    {id:transferId,transferId,type:'transferOut',assetId:bank.id,title:'Pay card',category:'Transfer',date:'2020-01-18',currency:'AED',amount:5,source:'manual'},
    {id:creditId,transferId,type:'transferIn',assetId:card.id,title:'Paid from bank',category:'Transfer',date:'2020-01-18',currency:'AED',amount:5,source:'manual'}
  )
  const doc=dom(screen(s)),section=doc.querySelector('.cardAccountDetails')
  assert.equal(section.querySelector('[data-act="payCard"]').dataset.id,card.id)
  assert.equal(section.querySelector('[data-act="cardSettings"]').dataset.id,card.id)
  assert.equal(section.querySelector('[data-act="showTransfer"]').dataset.id,creditId)
  assert.match(section.textContent,/Overdue/)
  assert.match(section.textContent,/Billing day 15 · Payment day 28/)
  assert.doesNotMatch(section.innerHTML,/95\.00|5\.00|100\.00/)
  const flow=dom(screen({...s,tab:'flow',mask:false}))
  const due=flow.querySelector('.paymentList [data-act="payCard"]')
  assert.equal(due.dataset.id,card.id)
  assert.equal(due.querySelector('time').getAttribute('datetime'),'2020-01-28')
  assert.match(due.textContent,/Card statement/)
  assert.match(due.textContent,/Overdue/)
  assert.match(due.textContent,/95\.00/)
  assert.match(flow.querySelector('.paymentTotal strong').textContent,/95\.00/)
})

test('category search uses the displayed groups, custom IDs and the selected currency',()=>{
  const s=state({tab:'assets'})
  const groupId=randomUUID()
  s.data.assetCategories=[{id:groupId,name:'Tools & equipment'}]
  const item=(kind,extra={})=>({kind,id:randomUUID(),currency:'AED',name:'Example '+kind,value:100,...extra})
  s.data.assets.push(item('Fund',{fundType:'sip'}),item('Fund'),item('Property'),item('Gold'),item('Stocks'),
    item('Other',{categoryId:groupId}),item('Other'),item('Bank',{name:'Gold is only in the account name'}))
  const page=overrides=>dom(screen({...s,...overrides}))
  const open=options=>contents(page(options),'.assetGroup[open] summary b')
  const before=structuredClone(s.data)
  for(const [assetQuery,label] of [['sIp','SIP Funds'],['shares','Shares'],['stoCKs','Shares'],['property','Properties'],
    ['GOLD','Gold'],['Bank','Bank accounts'],['lump','Lump Sum Funds'],['Tools &','Tools & equipment']]){
    const doc=page({assetQuery})
    assert.deepEqual(contents(doc,'.assetGroup summary b'),[label])
    assert.deepEqual(open({assetQuery}),[label])
    assert.equal(doc.querySelector('.allocation,.stats'),null)
  }
  assert.equal(page({assetQuery:'bank'}).querySelectorAll('.assetGroup button.row').length,2)
  assert.equal(page({assetQuery:'xyz'}).querySelectorAll('.assetGroup').length,0)
  assert.match(page({assetQuery:'xyz'}).querySelector('#assetResults [role="status"]').textContent,/No matching categories/)
  assert.equal(page({assetCategory:'Deposit'}).querySelectorAll('.assetGroup').length,0)
  assert.deepEqual(open({assetCategory:'Deposit',currency:'INR'}),['Deposits'])
  assert.deepEqual(open({assetCategory:'custom:'+groupId}),['Tools & equipment'])
  assert.deepEqual(open({assetCategory:'custom:deleted'}),[])
  assert.equal(page({assetCategory:'custom:deleted'}).querySelectorAll('.assetGroup').length,9)
  assert.equal(page({tab:'home',assetCategory:'Gold'}).querySelector('#assetCategorySearch'),null)
  assert.equal(page({tab:'flow',assetCategory:'Gold'}).querySelector('#assetCategorySelect'),null)
  assert.deepEqual(s.data,before)
  s.data.assetCategories[0].name='Updated <Tools>'
  assert.deepEqual(open({assetCategory:'custom:'+groupId}),['Updated <Tools>'])
  s.data.masters=[{group:'assets',id:'Stocks',name:'My shares'}]
  assert.deepEqual(open({assetCategory:'Stocks'}),['My shares'])
})
