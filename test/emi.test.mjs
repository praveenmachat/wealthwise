import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,installment,emptyState,balance,totals,emiEligible,emiCandidates,emiDuplicateMatches,warningsFor} from '../web/ledger.mjs'
import {screen} from '../web/views.mjs'

const uid=()=>crypto.randomUUID()
const fixture=()=>{
 const loan={id:uid(),kind:'Loan',currency:'AED',name:'Loan',value:300.22,emi:{day:29,left:3,due:'2025-01-29',amount:100}}
 const bank={id:uid(),kind:'Bank',currency:'AED',name:'Bank',value:1000}
 const cash={id:uid(),kind:'Cash',currency:'AED',name:'Cash',value:500}
 const d={...emptyState(),assets:[loan,bank,cash]}
 const pay=(due=loan.emi.due,overrides={})=>({transactionId:uid(),account:bank.id,date:due,amount:100,existing:false,...overrides})
 const confirmation=(payment=pay(),value=200.22,due=loan.emi.due)=>({op:'emi',id:loan.id,due,value,payment})
 const tx=(overrides={})=>({id:uid(),type:'expense',title:'Bank debit',category:'Bills',amount:100,date:loan.emi.due,
   currency:'AED',assetId:bank.id,source:'sms',...overrides})
 return {loan,bank,cash,d,pay,confirmation,tx}
}
const getLoan=(d,id)=>d.assets.find(a=>a.id===id)

test('EMI confirmation posts one account debit and preserves month-end schedule and final balance',()=>{
 const {loan,bank,d,pay,confirmation}=fixture()
 const op=confirmation()
 assert.match(screen({data:d,tab:'home',month:'2025-01',currency:'AED'}),/data-tab="assets" data-target="emi"/)
 const b=apply(d,op)
 assert.equal(getLoan(b,loan.id).emi.due,'2025-02-28')
 assert.equal(balance(b,bank),900)
 assert.equal(totals(b,'AED','2025-01').expense,100)
 assert.equal(b.transactions.length,1)
 assert.deepEqual(b.transactions[0],{id:op.payment.transactionId,type:'expense',title:'EMI · Loan',category:'EMI',
   currency:'AED',assetId:bank.id,date:'2025-01-29',amount:100,source:'manual',emiLoanId:loan.id,emiDue:'2025-01-29'})
 assert.deepEqual(getLoan(b,loan.id).emi.history[0],{due:'2025-01-29',confirmed:getLoan(b,loan.id).emi.history[0].confirmed,
   before:300.22,after:200.22,transactionId:op.payment.transactionId,date:'2025-01-29',amount:100,account:bank.id})
 assert.throws(()=>apply(b,op))
 const c=apply(b,confirmation(pay('2025-02-28'),100.22,'2025-02-28'))
 assert.equal(getLoan(c,loan.id).emi.due,'2025-03-29')
 assert.equal(installment(getLoan(c,loan.id)),100.22)
 const end=apply(c,confirmation(pay('2025-03-29',{amount:100.22}),0,'2025-03-29'))
 assert.equal(getLoan(end,loan.id).emi.due,null)
 assert.equal(getLoan(end,loan.id).emi.left,0)
 assert.equal(end.transactions.length,3)
 assert.equal(getLoan(end,loan.id).emi.history.length,3)
 assert.equal(balance(end,bank),699.78)
 assert.equal(end.transactions.reduce((sum,t)=>sum+t.amount,0),300.22)
 assert.equal(d.transactions.length,0)
 assert.equal(getLoan(d,loan.id).value,300.22)
})

test('EMI may use actual debit amount and date while the verified principal reduction stays separate',()=>{
 const {loan,bank,d,pay,confirmation}=fixture()
 const payment=pay('2025-01-29',{date:'2025-02-04',amount:115})
 const b=apply({...d,transactionCategories:[{id:uid(),type:'expense',name:'eMi'}]},confirmation(payment))
 assert.equal(balance(b,bank),885)
 assert.equal(getLoan(b,loan.id).value,200.22)
 assert.equal(getLoan(b,loan.id).emi.due,'2025-02-28')
 assert.equal(b.transactions[0].category,'eMi')
 assert.equal(b.transactions[0].date,'2025-02-04')
 assert.equal(totals(b,'AED','2025-01').expense,0)
 assert.equal(totals(b,'AED','2025-02').expense,115)
})

test('reuse a matching bank debit without changing descriptive fields or debiting the account twice',()=>{
 const {loan,bank,d,pay,confirmation,tx}=fixture()
 const debit=tx({methodId:'Bank transfer'})
 const posted=apply(d,{op:'transaction',item:debit})
 const before=structuredClone(posted)
 const saved=apply(posted,confirmation(pay(loan.emi.due,{transactionId:debit.id,existing:true})))
 assert.deepEqual(posted,before)
 assert.equal(saved.transactions.length,1)
 assert.deepEqual(saved.transactions[0],{...debit,emiLoanId:loan.id,emiDue:loan.emi.due})
 assert.equal(balance(posted,bank),900)
 assert.equal(balance(saved,bank),900)
 assert.equal(totals(saved,'AED','2025-01').expense,100)
 assert.equal(emiEligible(saved.transactions[0]),false)
})

test('an existing unlinked expense attaches to the specified account exactly once',()=>{
 const {loan,bank,d,pay,confirmation,tx}=fixture()
 const debit=tx({assetId:null,source:'image'})
 const posted=apply(d,{op:'transaction',item:debit})
 const saved=apply(posted,confirmation(pay(loan.emi.due,{transactionId:debit.id,existing:true})))
 assert.equal(saved.transactions.length,1)
 assert.equal(balance(posted,bank),1000)
 assert.equal(balance(saved,bank),900)
 assert.equal(totals(posted,'AED','2025-01').expense,100)
 assert.equal(totals(saved,'AED','2025-01').expense,100)
 assert.deepEqual(saved.transactions[0],{...debit,assetId:bank.id,emiLoanId:loan.id,emiDue:loan.emi.due})
})

test('linking an account-less expense with a possible existing bank debit requires separate posting confirmation',()=>{
 const {loan,bank,d,pay,confirmation,tx}=fixture()
 const unlinked=tx({assetId:null}),posted=tx()
 const state={...d,transactions:[posted,unlinked]}
 const payment=pay(loan.emi.due,{transactionId:unlinked.id,existing:true})
 assert.throws(()=>apply(state,confirmation(payment)),/Another matching debit/)
 const separate=apply(state,confirmation({...payment,distinct:true}))
 assert.equal(balance(separate,bank),800)
 assert.equal(separate.transactions.length,2)
 const reused=apply(state,confirmation({...payment,transactionId:posted.id}))
 assert.equal(balance(reused,bank),900)
 assert.equal(reused.transactions.length,2)
})

test('posting an EMI with a maximum length loan name keeps a valid description',()=>{
 const {loan,d,confirmation}=fixture()
 const longName='A'.repeat(120)
 const state={...d,assets:d.assets.map(a=>a.id===loan.id?{...a,name:longName}:a)}
 const saved=apply(state,confirmation())
 assert.equal(saved.transactions[0].title.length,120)
 assert.match(saved.transactions[0].title,/^EMI/)
})

test('selected pending alert is consumed atomically and preserves source, title, and category',()=>{
 const {loan,bank,d,pay,confirmation,tx}=fixture()
 const review=tx({source:'gmail',assetId:null,title:'Loan auto-debit',category:'Bills'})
 const other=tx({source:'gmail',title:'Another alert'})
 const pending={...d,reviews:[review,other]}
 assert.throws(()=>apply(pending,confirmation()),/matching debit or alert/)
 const payment=pay(loan.emi.due,{reviewId:review.id,transactionId:review.id})
 const saved=apply(pending,confirmation(payment))
 assert.deepEqual(saved.reviews,[other])
 assert.deepEqual(pending.reviews,[review,other])
 assert.deepEqual(saved.transactions,[{...review,assetId:bank.id,emiLoanId:loan.id,emiDue:loan.emi.due}])
 assert.equal(balance(saved,bank),900)
 assert.equal(getLoan(saved,loan.id).value,200.22)
 assert.throws(()=>apply(saved,confirmation(payment)))
})

test('candidates include matching linked EMI warnings but only reusable ordinary expenses and alerts',()=>{
 const {loan,bank,cash,d,pay,confirmation,tx}=fixture()
 const linked=apply(d,confirmation()).transactions[0]
 const same=tx(),unlinked=tx({assetId:null}),early=tx({date:'2025-01-22'}),late=tx({date:'2025-02-05'})
 const otherBank=tx({assetId:cash.id}),wrongCurrency=tx({currency:'INR'}),wrongAmount=tx({amount:99})
 const outside=tx({date:'2025-02-06'}),agreement=tx({agreementId:uid()}),sip=tx({holdingId:uid()})
 const review=tx({source:'gmail',assetId:null}),linkedReview=tx({emiLoanId:uid()})
 const state={...d,transactions:[linked,same,unlinked,early,late,otherBank,wrongCurrency,wrongAmount,outside,agreement,sip],
  reviews:[review,linkedReview]}
 const found=emiCandidates(state,loan,loan.emi.due,100,bank.id)
 assert.deepEqual(found.transactions,[linked,same,unlinked,early,late])
 assert.deepEqual(found.reviews,[review])
 assert.equal(emiEligible(linked),false)
 assert.equal(emiEligible(same),true)
 assert.equal(emiEligible(unlinked),true)
 assert.equal(emiEligible(agreement),false)
 assert.equal(emiEligible(sip),false)
 assert.ok(emiCandidates(state,loan,loan.emi.due,100).transactions.includes(otherBank))
 assert.deepEqual(emiCandidates(state,loan,'not-a-date',100,bank.id),{transactions:[],reviews:[]})
})

test('a near matching existing debit prevents a new debit unless separate payment is explicitly confirmed',()=>{
 const {loan,bank,d,pay,confirmation,tx}=fixture()
 const posted={...d,transactions:[tx({date:'2025-01-26'})]}
 const review=tx({source:'gmail'})
 assert.throws(()=>apply(posted,confirmation()),/matching debit or alert/)
 assert.throws(()=>apply({...posted,reviews:[review]},confirmation(pay(loan.emi.due,{reviewId:review.id}))),/matching debit or alert/)
 const saved=apply(posted,confirmation(pay(loan.emi.due,{distinct:true})))
 assert.equal(saved.transactions.length,2)
 assert.equal(balance(saved,bank),800)
})

test('generic expense posting requires separate EMI confirmation even on nearby dates',()=>{
 const {bank,cash,d,confirmation,tx}=fixture()
 const saved=apply(d,confirmation())
 const linked=saved.transactions[0]
 const near=tx({date:'2025-02-02'})
 const otherBank=tx({date:'2025-02-02',assetId:cash.id})
 const outside=tx({date:'2025-02-06'})
 const unknownAccount=tx({date:'2025-02-02',assetId:null})
 assert.deepEqual(emiDuplicateMatches(saved,near),[linked])
 assert.deepEqual(emiDuplicateMatches(saved,unknownAccount),[linked])
 assert.deepEqual(emiDuplicateMatches(saved,otherBank),[])
 assert.deepEqual(emiDuplicateMatches(saved,outside),[])
 assert.deepEqual(emiDuplicateMatches(saved,{...near,type:'income'}),[])
 assert.match(warningsFor(saved,near).join(' '),/duplicate.*EMI/i)
 assert.throws(()=>apply(saved,{op:'transaction',item:near,confirmed:true}),/separate debit/)
 assert.throws(()=>apply(saved,{op:'transaction',item:near,distinctEmi:true}),/duplicate.*EMI/i)
 const accepted=apply(saved,{op:'transaction',item:near,distinctEmi:true,confirmed:true})
 assert.equal(balance(accepted,bank),800)
 assert.equal(accepted.transactions.length,2)
 assert.equal(apply(saved,{op:'transaction',item:otherBank}).transactions.length,2)
 assert.equal(apply(saved,{op:'transaction',item:outside}).transactions.length,2)
})

test('historical EMI debit repair never reduces the loan balance or advances its schedule again',()=>{
 const {loan,bank,d,pay,tx}=fixture()
 const history={due:'2024-12-29',confirmed:'2024-12-30',before:400.22,after:300.22}
 const existing=tx({date:'2024-12-30',title:'Paid last month'})
 const oldLoan={...loan,emi:{...loan.emi,history:[history]}}
 const historical={...d,assets:[oldLoan,bank],transactions:[existing]}
 const action={op:'emiExpense',id:loan.id,due:history.due,
   payment:pay(history.due,{date:existing.date,transactionId:existing.id,existing:true})}
 const before=structuredClone(historical)
 const saved=apply(historical,action)
 assert.deepEqual(historical,before)
 assert.equal(getLoan(saved,loan.id).value,loan.value)
 assert.equal(getLoan(saved,loan.id).emi.due,loan.emi.due)
 assert.equal(getLoan(saved,loan.id).emi.left,loan.emi.left)
 assert.deepEqual(getLoan(saved,loan.id).emi.history[0],{...history,date:existing.date,transactionId:existing.id,amount:100,account:bank.id})
 assert.deepEqual(saved.transactions[0],{...existing,emiLoanId:loan.id,emiDue:history.due})
 assert.equal(balance(saved,bank),900)
 assert.throws(()=>apply(saved,action),/already linked/)
 const missing={...historical,transactions:[]}
 const posted=apply(missing,{...action,payment:pay(history.due)})
 assert.equal(getLoan(posted,loan.id).value,loan.value)
 assert.equal(balance(posted,bank),900)
 assert.equal(totals(posted,'AED','2024-12').expense,100)
 assert.throws(()=>apply(missing,{...action,due:'2024-11-29'}))
 assert.throws(()=>apply(missing,{...action,payment:pay(history.due,{amount:99})}),/principal reduction/)
})

test('reject missing payment, invalid dates, principal, and incompatible account or debit without changes',()=>{
 const {loan,bank,cash,d,pay,confirmation,tx}=fixture()
 const foreign={...cash,id:uid(),currency:'INR'}
 const inactive={...cash,id:uid(),inactive:true}
 const card={...cash,id:uid(),kind:'Credit card'}
 const debit=tx()
 const old={...d,assets:[...d.assets,foreign,inactive,card],transactions:[debit]}
 const before=structuredClone(old)
 const invalid=[
  {...confirmation(),payment:undefined},
  confirmation(pay(loan.emi.due,{amount:99})),
  confirmation(pay(loan.emi.due,{amount:0})),
  confirmation(pay(loan.emi.due,{amount:100.001})),
  confirmation(pay(loan.emi.due,{date:'9999-01-01'})),
  confirmation(pay(loan.emi.due,{date:'2025-02-30'})),
  confirmation(pay(loan.emi.due,{account:uid()})),
  confirmation(pay(loan.emi.due,{account:foreign.id})),
  confirmation(pay(loan.emi.due,{account:inactive.id})),
  confirmation(pay(loan.emi.due,{account:card.id})),
  confirmation(pay(loan.emi.due,{existing:'yes'})),
  confirmation(pay(loan.emi.due,{transactionId:uid(),existing:true})),
  confirmation(pay(loan.emi.due,{transactionId:debit.id,existing:false})),
  confirmation(pay(loan.emi.due,{transactionId:debit.id,existing:true,account:cash.id})),
  confirmation(pay(loan.emi.due,{transactionId:debit.id,existing:true,date:'2025-01-30'})),
  confirmation(pay(loan.emi.due,{transactionId:debit.id,existing:true,amount:110})),
  confirmation(pay(loan.emi.due,{reviewId:uid()})),
  confirmation(pay(loan.emi.due,{transactionId:debit.id,existing:true,reviewId:uid()})),
  confirmation(pay(),301),
  confirmation(pay(),-1),
  confirmation(pay(),300.22),
  confirmation(pay(),200.22,'2100-01-29')
 ]
 for(const action of invalid)assert.throws(()=>apply(old,action),{status:400})
 assert.deepEqual(old,before)
})

test('linked EMI payments cannot be reused, edited, removed, or reclassified, and loan deletion is protected',()=>{
 const {loan,bank,d,pay,confirmation}=fixture(),saved=apply(d,confirmation())
 const item=saved.transactions[0],other={...loan,id:uid(),name:'Other loan'}
 const fund={id:uid(),kind:'Stocks',name:'Holding',value:100,currency:'AED'}
 const state={...saved,assets:[...saved.assets,other,fund]}
 const {emiLoanId,emiDue,...ordinary}=item
 assert.throws(()=>apply(state,{op:'transaction',item:{...ordinary,title:'Changed'}}),/linked EMI/)
 assert.throws(()=>apply(state,{op:'removeTransaction',id:item.id}),/linked EMI/)
 assert.throws(()=>apply(state,{op:'removeAsset',id:loan.id}),/linked EMI/)
 assert.throws(()=>apply(state,{op:'removeAsset',id:bank.id}),/linked transactions/)
 assert.throws(()=>apply(state,{op:'moveSips',ids:[item.id]}),/unlinked/)
 assert.throws(()=>apply(state,{op:'invest',id:item.id,existing:true,type:'investment',holding:fund.id,account:bank.id,
  date:item.date,amount:item.amount,value:200}),/existing payment/)
 assert.throws(()=>apply(state,{...confirmation(pay(loan.emi.due,{transactionId:item.id,existing:true})),id:other.id}),/unlinked expense/)
})
