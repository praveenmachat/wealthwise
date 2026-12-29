import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,balance,emptyState,sipDue,investmentTotals} from '../web/ledger.mjs'
import {screen} from '../web/views.mjs'
import {maturityEstimate,computedValue} from '../web/positions.mjs'
import {duplicateAsset} from '../web/position-forms.mjs'
import {updateNavValues} from '../server/nav.mjs'
const id=()=>crypto.randomUUID()
const bank={id:id(),kind:'Bank',name:'Salary',currency:'INR',value:5000}
const start={...emptyState(),assets:[bank]}
const asset=(kind,position,value=0)=>({id:id(),kind,name:kind,currency:'INR',position,value})
const create=item=>apply(start,{op:'asset',item})
const book=(a,amount=100)=>({op:'invest',holding:a.id,id:id(),account:bank.id,type:'investment',amount,date:'2025-01-31'})
const holding=(d,a)=>d.assets.find(x=>x.id===a.id)
const show=d=>screen({data:d,tab:'assets',currency:'INR',month:'2025-01'})
test('buy/sell tracks stock quantity, average cost, brokerage, latest valuation and realized gains',()=>{
  const stock=asset('Stocks',{symbol:'DEMO',broker:'Example',exchange:'NSE',quantity:10,averageCost:80,price:100})
  const d=create(stock),buy={...book(stock,400),quantity:5,brokerage:1}
  assert.equal(holding(d,stock).value,1000)
  const x=apply(d,buy)
  assert.equal(holding(x,stock).value,1500)
  assert.equal(holding(x,stock).holding.averageCost,80)
  assert.equal(balance(x,bank),4600)
  assert.equal(x.transactions[0].brokerage,1)
  const sell={...book(stock,499),type:'redemption',quantity:5,brokerage:1}
  const y=apply(x,sell)
  assert.equal(holding(y,stock).holding.quantity,10)
  assert.equal(holding(y,stock).value,1000)
  assert.equal(balance(y,bank),5099)
  assert.equal(investmentTotals(y,'INR','2025-01').realized,99)
  assert.throws(()=>apply(d,{...sell,quantity:11}))
  assert.throws(()=>apply(d,{...sell,quantity:undefined}))
  assert.throws(()=>apply(y,{op:'reverseInvestment',id:buy.id}))
  const edited=apply(y,{op:'editInvestment',id:sell.id,replacement:{...sell,quantity:4,amount:400}})
  assert.equal(holding(edited,stock).holding.quantity,11)
  assert.equal(balance(edited,bank),5000)
  const undone=apply(edited,{op:'reverseInvestment',id:sell.id})
  assert.equal(holding(undone,stock).holding.quantity,15)
  assert.equal(balance(undone,bank),4600)
  const before=apply(undone,{op:'reverseInvestment',id:buy.id})
  assert.equal(holding(before,stock).holding.quantity,10)
  assert.equal(balance(before,bank),5000)
  const event={op:'stockAction',id:stock.id,event:'Split',quantity:20,date:'2025-02-01'}
  const adjusted=apply(before,event)
  assert.equal(holding(adjusted,stock).holding.averageCost,40)
  assert.equal(holding(adjusted,stock).value,1000)
  assert.equal(balance(adjusted,bank),5000)
  assert.throws(()=>apply(adjusted,{...event,quantity:40}))
})
test('lump-sum funds support AMFI valuation, editable costs, reversal after NAV refresh and pending units',()=>{
  const fund={...asset('Fund',{invested:500}),fundType:'lumpSum',navHolding:{schemeCode:'123456',units:10}}
  const prices=(nav,date)=>new Map([['123456',{nav,date,name:'Demo'}]])
  const d=updateNavValues(create(fund),prices(90,'2025-01-20'))
  assert.match(show(d),/NAV ₹90/)
  assert.match(show(d),/Invested INR 500/)
  const buy={...book(fund),units:11},x=apply(d,buy)
  assert.equal(holding(x,fund).value,990)
  assert.equal(holding(x,fund).position.invested,600)
  const y=updateNavValues(x,prices(95,'2025-02-01'))
  const z=apply(y,{op:'reverseInvestment',id:buy.id})
  assert.equal(holding(z,fund).value,950)
  assert.equal(holding(z,fund).position.invested,500)
  assert.equal(balance(z,bank),5000)
  assert.throws(()=>apply(d,{...buy,units:9}))
  assert.throws(()=>apply(d,{...buy,type:'redemption',units:8}))
})
test('SIP pause, resume, skipped installment, payer, final date, correction and reversal preserve dates and cash',()=>{
  const fund={...asset('Fund',{},200),fundType:'sip',sipPlan:{amount:100,due:'2025-01-31',account:bank.id,end:'2025-02-28'}}
  const d=create(fund)
  const settings=status=>({op:'sipSetup',id:fund.id,plan:0,settings:{...fund.sipPlan,status}})
  const p=x=>holding(x,fund).sips[0]
  const paused=apply(d,settings('Paused'))
  assert.equal(sipDue(p(paused)),false)
  const active=apply(paused,settings('Active'))
  assert.equal(p(active).account,bank.id)
  const skipped=apply(active,{op:'missSip',id:fund.id,plan:0,due:'2025-01-31'})
  assert.equal(p(skipped).due,'2025-02-28')
  assert.equal(balance(skipped,bank),5000)
  const tx={...book(fund),plan:0,due:'2025-02-28',date:'2025-02-28',value:300}
  const x=apply(skipped,tx)
  assert.equal(p(x).status,'Completed')
  assert.equal(balance(x,bank),4900)
  const edited=apply(x,{op:'editInvestment',id:tx.id,replacement:{...tx,value:320}})
  assert.equal(holding(edited,fund).value,320)
  assert.equal(balance(edited,bank),4900)
  const undone=apply(edited,{op:'reverseInvestment',id:tx.id})
  assert.equal(p(undone).status,'Active')
  assert.equal(p(undone).due,'2025-02-28')
  assert.equal(p(undone).history.length,1)
  assert.equal(balance(undone,bank),5000)
  assert.equal(p(apply(d,settings('Cancelled'))).status,'Cancelled')
  assert.throws(()=>create({...fund,sipPlan:{...fund.sipPlan,account:id()}}))
})
test('reversal of re-used expense restores original transaction and no second bank movement',()=>{
  const fund={...asset('Fund',{},200),fundType:'lumpSum'}
  const item={id:id(),amount:100,currency:'INR',type:'expense',source:'sms',category:'Bills',title:'Debit',assetId:bank.id,date:'2025-01-31'}
  const d=apply(create(fund),{op:'transaction',item})
  const x=apply(d,{...book(fund),id:item.id,existing:true,value:300})
  const y=apply(x,{op:'reverseInvestment',id:item.id})
  assert.deepEqual(y.transactions,d.transactions)
  assert.equal(balance(y,bank),4900)
  assert.equal(holding(y,fund).value,200)
})
test('asset profiles constrain input and calculate values without posting income or expenses',()=>{
  const gold=asset('Gold',{grams:100,purity:'22K',gramPrice:314.1})
  assert.equal(holding(create(gold),gold).value,31410)
  assert.equal(computedValue('Gratuity',{basic:3000,eligibleDays:25,daysPerMonth:30}),2500)
  const deposit={...asset('Deposit',{maturity:'2026-01-01',frequency:'Annually',renewal:'Review'},1000),depositDate:'2025-01-01',interestRate:5}
  assert.equal(maturityEstimate(deposit.position,deposit.depositDate,5,1000),1050)
  assert.match(show(create(deposit)),/Estimated maturity INR 1,050/)
  assert.throws(()=>create({...deposit,position:{maturity:'2024-01-01'}}))
  assert.throws(()=>create({...gold,position:{grams:-1}}))
  assert.throws(()=>create(asset('Insurance',{policy:'<img>'})))
  assert.throws(()=>create(asset('Car',{depreciation:101})))
  assert.equal(duplicateAsset(create(gold),{...gold,id:id()}),true)
  assert.equal(create(asset('Receivable',{expected:'2025-12-31'})).transactions.length,0)
})
test('completed deposit renewal keeps term history with no implicit bank movement',()=>{
  const deposit={...asset('Deposit',{maturity:'2025-01-01',frequency:'Simple',renewal:'Review'},1000),depositDate:'2024-01-01',interestRate:5}
  const action={op:'renewDeposit',id:deposit.id,depositDate:'2025-01-01',interestRate:4.5,frequency:'Monthly',value:1050,maturity:'2026-01-01'}
  const d=apply(create(deposit),action),next=holding(d,deposit)
  assert.equal(next.position.maturity,'2026-01-01')
  assert.equal(next.value,1050)
  assert.equal(next.renewals[0].value,1000)
  assert.equal(next.interestRate,4.5)
  assert.equal(balance(d,bank),5000)
  assert.throws(()=>apply(d,action))
})
test('gold sales and receivable collections automatically reduce the holding and reverse cleanly',()=>{
  const gold=asset('Gold',{grams:10,purity:'24K',gramPrice:20})
  const sell={...book(gold,90),type:'redemption',grams:5}
  const d=apply(create(gold),sell)
  assert.equal(holding(d,gold).value,100)
  assert.equal(holding(d,gold).position.grams,5)
  const undo=apply(d,{op:'reverseInvestment',id:sell.id})
  assert.equal(holding(undo,gold).value,200)
  assert.equal(balance(undo,bank),5000)
  const due=asset('Receivable',{expected:'2025-12-31'},560)
  const collect={...book(due,230),type:'redemption'}
  const y=apply(create(due),collect)
  assert.equal(holding(y,due).value,330)
  assert.equal(balance(y,bank),5230)
  assert.equal(investmentTotals(y,'INR','2025-01').realized,0)
  assert.throws(()=>apply(y,{...collect,id:id(),amount:340}))
})
test('an erroneously skipped SIP can be restored and a cancelled plan can restart without removing its history',()=>{
  const fund={...asset('Fund',{},200),fundType:'sip',sipPlan:{amount:100,due:'2025-01-31',end:'2025-01-31'}}
  const d=create(fund)
  const action={op:'missSip',id:fund.id,due:'2025-01-31',plan:0}
  const skipped=apply(d,action)
  assert.equal(holding(skipped,fund).sips[0].status,'Completed')
  const restored=apply(skipped,{...action,op:'undoMissedSip'})
  assert.equal(holding(restored,fund).sips[0].status,'Active')
  const cancelled=apply(restored,{op:'sipSetup',id:fund.id,plan:0,settings:{...fund.sipPlan,status:'Cancelled'}})
  const renewed=apply(cancelled,{op:'restartSip',id:fund.id,settings:{amount:200,due:'2025-02-28'}})
  assert.deepEqual(holding(renewed,fund).sips.map(p=>p.status),['Cancelled','Active'])
})
