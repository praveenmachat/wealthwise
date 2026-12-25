import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,emptyState,sipDue,monthlyDate} from '../web/ledger.mjs'
import {screen,nextSip} from '../web/views.mjs'

const fund=()=>({id:crypto.randomUUID(),kind:'Fund',currency:'INR',name:'Example mutual fund',value:25000,last4:''})
const create=(item)=>apply(emptyState(),{op:'asset',item})
const plan={amount:1000,due:'2025-01-31'}
const state=data=>({data,tab:'home',month:'2025-01',currency:'AED'})
test('new mutual funds require SIP or lump sum and validate SIP settings',()=>{
  const a=fund()
  assert.throws(()=>create(a),/Choose SIP or Lump sum/)
  const lump=create({...a,fundType:'lumpSum'})
  assert.equal(lump.assets[0].fundType,'lumpSum')
  assert.equal(lump.assets[0].sips,undefined)
  assert.doesNotMatch(screen(state(lump)),/data-(?:act|target)="sip"/)
  assert.throws(()=>create({...a,fundType:'sip'}))
  for(const sipPlan of [{...plan,amount:0},{...plan,amount:'1000'},{...plan,due:'2025-02-30'}]){
    assert.throws(()=>create({...a,fundType:'sip',sipPlan}))
  }
  assert.throws(()=>create({...a,kind:'Bank',fundType:'sip',sipPlan:plan}))
  const created=create({...a,fundType:'sip',sipPlan:plan})
  assert.deepEqual(created.assets[0].sips,[{status:'Active',start:plan.due,history:[],...plan,day:31}])
  const scan=apply(emptyState(),{op:'snapshot',rows:[{create:true,...a,fundType:'sip',sipPlan:plan}]})
  assert.deepEqual(scan,created)
})
test('due SIP stays pending until paid, rejects repeat or future confirmation, and rolls month-end dates',()=>{
  const a=fund(),data=create({...a,fundType:'sip',sipPlan:plan})
  const first={op:'sip',id:a.id,plan:0,due:plan.due,value:26000}
  assert.match(screen(state(data)),/data-tab="assets" data-target="sip"/)
  assert.match(screen(state(data)),/SIP due 2025-01-31/)
  assert.match(screen({...state(data),mask:true}),/INR ••••/)
  const after=apply(data,first)
  assert.equal(after.assets[0].value,26000)
  assert.equal(after.assets[0].sips[0].due,'2025-02-28')
  assert.equal(data.assets[0].sips[0].due,plan.due)
  assert.throws(()=>apply(after,first),/already confirmed/)
  assert.throws(()=>apply(after,{...first,due:'2025-02-28',value:-1}))
  assert.throws(()=>apply(after,{...first,plan:1}))
  const second=apply(after,{...first,due:'2025-02-28',value:26000})
  assert.equal(second.assets[0].sips[0].due,'2025-03-31')
  assert.equal(second.assets[0].sips[0].history.length,2)
  assert.equal(second.assets[0].sips[0].history[1].amount,1000)
  assert.equal(second.transactions.length,0)
  const future=create({...a,fundType:'sip',sipPlan:{...plan,due:'2099-01-31'}})
  assert.throws(()=>apply(future,{...first,due:'2099-01-31'}))
  assert.doesNotMatch(screen(state(future)),/data-(?:act|target)="sip"/)
  assert.equal(monthlyDate('2028-01-31',31),'2028-02-29')
  assert.equal(sipDue(data.assets[0].sips[0],'2025-01-30'),false)
  assert.equal(sipDue(data.assets[0].sips[0],'2025-01-31'),true)
})
test('legacy SIPs remain intact and enable reminders independently without assuming past payments',()=>{
  const a={...fund(),sips:[{status:'Active',start:'2025-01-31',end:'2099-04-30',amount:1000},{status:'Cancelled',start:'2025-01-01',end:'2099-01-01',amount:250}]}
  const data={...emptyState(),assets:[a]}
  assert.match(screen(state(data)),/Set SIP payment reminder/)
  assert.doesNotMatch(screen(state(data)),/data-(?:act|target)="sip"/)
  assert.equal(nextSip(a.sips[0],'2025-02-28'),'2025-02-28')
  const setup=apply(data,{op:'sipSetup',id:a.id,plan:0,settings:{amount:1000,due:'2025-02-28'}})
  assert.equal(setup.assets[0].sips[0].day,31)
  assert.deepEqual(setup.assets[0].sips[1],a.sips[1])
  assert.throws(()=>apply(data,{op:'sipSetup',id:a.id,plan:1,settings:plan}))
  assert.throws(()=>apply(data,{op:'sipSetup',id:a.id,plan:0,settings:{...plan,due:'2100-01-01'}}))
  const {sips,fundType,...item}=setup.assets[0]
  const edited=apply(setup,{op:'asset',item:{...item,value:30000}})
  assert.deepEqual(edited.assets[0].sips,sips)
  const after=apply(edited,{op:'sip',id:a.id,plan:0,due:'2025-02-28',value:31000})
  assert.throws(()=>apply(after,{op:'sipSetup',id:a.id,plan:0,settings:{...plan,due:'2025-02-28'}}))
  assert.equal(after.assets[0].sips[0].due,'2025-03-31')
  const last={...after,assets:[{...after.assets[0],sips:[{...after.assets[0].sips[0],end:'2025-03-31'},a.sips[1]]}]}
  const completed=apply(last,{op:'sip',id:a.id,plan:0,due:'2025-03-31',value:32000})
  assert.equal(completed.assets[0].sips[0].status,'Completed')
  assert.equal(completed.assets[0].sips[0].due,null)
})
