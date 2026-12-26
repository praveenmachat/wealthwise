import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseHTML } from 'linkedom'
import { randomUUID } from 'node:crypto'
import { emptyState } from '../web/ledger.mjs'
import { screen, login, shift, filtered, today } from '../web/views.mjs'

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
  assert.deepEqual(contents(doc, '.monthlyTotals strong'), ['AED 2,000.00', 'AED 88.15'])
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
  assert.deepEqual(Array.from(flow.querySelectorAll('.imports button'),b=>b.dataset.act),['sms','image','mail'])
  assert.ok(flow.querySelector('.imports + .monthlyTotals + [data-act="reviews"] + .flowColumns > .upcoming + .entries #results'))
  assert.ok(flow.querySelector('.flowColumns + #finance'))
  assert.ok(flow.querySelector('.entries [data-act="sipReview"]'))
  assert.equal(flow.querySelector('.stats,.investmentSummary,.payday'),null)
  assert.deepEqual(contents(render(),'.dashTile:last-child strong'),['1,911.85'])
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
  assert.deepEqual(contents(render({fx}),'.monthlyTotals strong,.dashTile:last-child strong'),['1,907.85','AED 2,000.00','AED 92.15'])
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
      [{connected:true},'Connected','Connected · Every 15 min'],
      [{connected:true,auto:true},'Auto-save','Auto-save · Every 15 min'],
      [{connected:true,auto:false},'Review only','Review only · Every 15 min'],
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
  assert.deepEqual(contents(home,'.monthlyTotals strong'),amounts().slice(0,2))
  assert.deepEqual(contents(home,'.dashTile:last-child strong'),['1,111.85'])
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
    assert.deepEqual(contents(doc,'.monthlyTotals strong'),tab==='home'?totals:[...totals,'AED '+remaining])
    assert.deepEqual(contents(doc,'.principalMovements .dashLine b'),['−8,000.00','+8,000.00','+150.00','−20.00'])
    assert.ok(doc.querySelector('main > .principalMovements + footer'), 'Principal movements must be the last content section on both pages')
    assert.ok(doc.querySelector(tab==='home'?'.overview + .principalMovements':'#finance + .principalMovements'))
    assert.deepEqual(Array.from(doc.querySelectorAll('.principalMovements button'),b=>b.dataset.filter),['lend','collect','borrow','repay'])
    assert.ok(Array.from(doc.querySelectorAll('.principalMovements button')).every(b=>b.dataset.tab==='flow'&&b.dataset.target==='entries'))
    if(tab==='home'){
      assert.deepEqual(contents(doc,'.dashTile:last-child strong'),[remaining])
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

test('scheduled payments follow Dubai today, independent of saved salary dates and the month selector',()=>{
  const s=state({month:'2020-01'})
  const due=today()
  const item={id:randomUUID(),name:'Rent <img>',amount:300,due,repeat:'once',currency:'AED'}
  s.data.budget={date:'2099-02-10',items:[item,{...item,name:'Already paid',paid:true}]}
  const before=structuredClone(s.data)
  for(const tab of ['home','flow']){
    const doc=dom(screen({...s,tab}))
    assert.doesNotMatch(doc.body.textContent,/salary date|payday|daily allowance|Already paid/i)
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
