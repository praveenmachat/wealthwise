import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,installment,emptyState,balance,totals,emiEligible,emiCandidates,emiDuplicateMatches,warningsFor,emiBalanceMode,emiOutstanding} from '../web/ledger.mjs'
import {screen,emiBookingDefaults,loanFields,loanConfirmBalance} from '../web/views.mjs'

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

test('legacy fixed-installment totals infer scheduled repayment and automatically calculate the remaining amount',()=>{
 const {loan,bank,d,pay}=fixture()
 // A few cents of difference from 34 x the EMI is consistent with rounding
 // on a fixed remaining-payment schedule, rather than an amortized principal.
 const car={...loan,value:66428.90,emi:{day:29,left:34,due:'2025-01-29',amount:1953.80}}
 const state={...d,assets:[car,bank]}
 assert.equal(emiBalanceMode(car),'scheduled')
 assert.equal(emiOutstanding(car,1953.8),64475.10)
 const payment=pay(car.emi.due,{amount:1953.8})
 const action={op:'emi',id:car.id,due:car.emi.due,payment}
 const saved=apply(state,action),updated=getLoan(saved,car.id)
 assert.equal(updated.value,64475.10)
 assert.equal(updated.emi.left,33)
 assert.equal(updated.emi.due,'2025-02-28')
 assert.equal(updated.emi.account,bank.id)
 assert.equal(updated.emi.history[0].after,updated.value)
 assert.equal(saved.transactions.length,1)
 assert.equal(balance(saved,bank),-953.80)
 assert.throws(()=>apply(saved,action),{status:400})
 assert.equal(car.value,66428.90)
})

test('principal-based automatic calculation accounts for interest/profit and accepts an explicit statement balance instead',()=>{
 const {loan,bank,d,pay}=fixture()
 const principal={...loan,value:5000,emi:{day:29,left:12,due:'2025-01-29',amount:500,balanceMode:'principal',interestRate:12}}
 const state={...d,assets:[principal,bank]}
 assert.equal(emiBalanceMode(principal),'principal')
 assert.equal(emiOutstanding(principal,500),4550)
 const payment=pay(principal.emi.due,{amount:500})
 const action={op:'emi',id:principal.id,due:principal.emi.due,payment}
 const saved=apply(state,action)
 assert.equal(getLoan(saved,principal.id).value,4550)
 assert.equal(balance(saved,bank),500)
 assert.equal(totals(saved,'AED','2025-01').expense,500)
 assert.equal(getLoan(saved,principal.id).emi.history.at(-1).before,5000)
 assert.equal(getLoan(saved,principal.id).emi.history.at(-1).after,4550)
 const statement=apply(state,{...action,value:4570})
 assert.equal(getLoan(statement,principal.id).value,4570)
 assert.equal(balance(statement,bank),500)
 assert.throws(()=>apply(state,{...action,value:4499}),/principal reduction/i)
 assert.throws(()=>apply(state,{...action,payment:{...payment,amount:40}}),{status:400})
})

test('a legacy unknown balance or explicit manual plan still requires a bank statement balance',()=>{
 const {loan,d,pay}=fixture()
 const action={op:'emi',id:loan.id,due:loan.emi.due,payment:pay()}
 assert.equal(emiBalanceMode(loan),'manual')
 assert.equal(emiOutstanding(loan,100),null)
 assert.throws(()=>apply(d,action),{status:400})
 const manual={...loan,value:300,emi:{...loan.emi,balanceMode:'manual'}}
 const state={...d,assets:d.assets.map(a=>a.id===loan.id?manual:a)}
 assert.equal(emiBalanceMode(manual),'manual')
 assert.equal(emiOutstanding(manual,100),null)
 assert.throws(()=>apply(state,action),{status:400})
 assert.equal(getLoan(apply(state,{...action,value:230}),loan.id).value,230)
})

test('loan EMI settings can be added and edited without discarding a linked payment or its history',()=>{
 const {loan,bank,cash,d}=fixture()
 const details={id:loan.id,kind:'Loan',name:'Loan renamed',value:300,currency:'AED'}
 const plan={amount:100,due:'2025-01-29',left:3,day:29,account:bank.id,balanceMode:'scheduled'}
 const base={...d,assets:[{...details},bank,cash]}
 const added=apply(base,{op:'asset',item:{...details,emi:plan}})
 assert.equal(getLoan(added,loan.id).emi.amount,100)
 assert.equal(getLoan(added,loan.id).emi.account,bank.id)
 const paid=apply(added,{op:'emi',id:loan.id,due:plan.due,
  payment:{transactionId:uid(),account:bank.id,date:plan.due,amount:100,existing:false}})
 const savedPlan=getLoan(paid,loan.id).emi
 const edited=apply(paid,{op:'asset',item:{...details,value:200,emi:{...plan,amount:110,due:'2025-02-28',day:29,left:2,account:cash.id,balanceMode:'principal',interestRate:5}}})
 const updated=getLoan(edited,loan.id)
 assert.equal(updated.name,details.name)
 assert.equal(updated.emi.amount,110)
 assert.equal(updated.emi.day,29)
 assert.equal(updated.emi.left,2)
 assert.equal(updated.emi.account,cash.id)
 assert.equal(updated.emi.interestRate,5)
 assert.equal(emiBalanceMode(updated),'principal')
 assert.deepEqual(updated.emi.history,savedPlan.history)
 assert.deepEqual(edited.transactions,paid.transactions)
 assert.equal(balance(edited,bank),900)
 const editNameOnly=apply(edited,{op:'asset',item:{...details,value:200,name:'Further edit'}})
 assert.deepEqual(getLoan(editNameOnly,loan.id).emi,updated.emi)
 const backdate={...details,value:200,emi:{...plan,due:'2025-01-29',left:2}}
 assert.throws(()=>apply(paid,{op:'asset',item:backdate}),{status:400})
})

test('loan EMI settings reject invalid amounts, dates, count, balance modes, rates and incompatible default accounts',()=>{
 const {loan,bank,cash,d}=fixture()
 const details={id:loan.id,kind:'Loan',name:loan.name,value:300,currency:'AED'}
 const plan={amount:100,day:29,due:'2025-01-29',left:3,account:bank.id,balanceMode:'scheduled'}
 const foreign={...cash,id:uid(),currency:'INR'}
 const inactive={...cash,id:uid(),inactive:true}
 const card={...cash,id:uid(),kind:'Credit card'}
 const base={...d,assets:[...d.assets,foreign,inactive,card]}
 const invalid=[
  {amount:0},{amount:100.001},{due:'2025-02-30'},{left:-1},{left:1.5},
  {day:0},{day:32},{balanceMode:'invalid'},{balanceMode:'principal',interestRate:-1},
  {balanceMode:'principal',interestRate:undefined},
  {account:foreign.id},{account:inactive.id},{account:card.id},{account:uid()}
 ]
 const unchanged=structuredClone(base)
 for(const bad of invalid)assert.throws(()=>apply(base,{op:'asset',item:{...details,emi:{...plan,...bad}}}),{status:400},JSON.stringify(bad))
 assert.deepEqual(base,unchanged)
})

test('automatic balance confirmation still blocks duplicate debits and can reuse an imported payment safely',()=>{
 const {loan,bank,d,pay,tx}=fixture()
 const scheduled={...loan,value:300,emi:{...loan.emi,balanceMode:'scheduled',account:bank.id}}
 const state={...d,assets:d.assets.map(a=>a.id===loan.id?scheduled:a)}
 const debit=tx()
 const posted=apply(state,{op:'transaction',item:debit})
 const action={op:'emi',id:loan.id,due:loan.emi.due,payment:pay()}
 assert.throws(()=>apply(posted,action),/matching debit or alert/)
 const linked=apply(posted,{...action,payment:{...action.payment,existing:true,transactionId:debit.id}})
 assert.equal(getLoan(linked,loan.id).value,200)
 assert.equal(balance(linked,bank),900)
 assert.equal(linked.transactions.length,1)
 assert.equal(linked.transactions[0].emiLoanId,loan.id)
 assert.throws(()=>apply(linked,{...action,payment:{...action.payment,existing:true,transactionId:debit.id}}),{status:400})
 const review=tx({source:'gmail',title:'Loan EMI'})
 const pending={...state,reviews:[review]}
 assert.throws(()=>apply(pending,action),/matching debit or alert/)
 const consumed=apply(pending,{...action,payment:{...action.payment,reviewId:review.id}})
 assert.equal(getLoan(consumed,loan.id).value,200)
 assert.equal(balance(consumed,bank),900)
 assert.equal(consumed.reviews.length,0)
 assert.equal(consumed.transactions.length,1)
 assert.equal(consumed.transactions[0].source,'gmail')
})

test('EMI booking defaults use a saved/previous active account and reuse only a unique exact candidate',()=>{
 const {loan,bank,cash,d,tx}=fixture()
 const date=loan.emi.due,amount=loan.emi.amount
 const saved={...loan,emi:{...loan.emi,account:bank.id}}
 const defaultFor=(state,a=saved)=>emiBookingDefaults(state,a,date,amount)
 assert.deepEqual(defaultFor(d),{account:bank.id,booking:'new'})
 assert.deepEqual(defaultFor(d,loan),{account:'',booking:'new'})
 const prior={...loan,emi:{...loan.emi,history:[{due:'2024-12-29',account:cash.id}]}}
 assert.deepEqual(defaultFor(d,prior),{account:cash.id,booking:'new'})
 const debit=tx()
 const pending=tx({source:'gmail'})
 assert.deepEqual(defaultFor({...d,transactions:[debit]}),{account:bank.id,booking:'tx:'+debit.id})
 assert.deepEqual(defaultFor({...d,transactions:[debit]},loan),{account:bank.id,booking:'tx:'+debit.id})
 assert.deepEqual(defaultFor({...d,reviews:[pending]}),{account:bank.id,booking:'review:'+pending.id})
 // A near-date match, multiple candidates or already-confirmed EMI must
 // explicitly be reviewed rather than preselecting an ambiguous debit.
 assert.deepEqual(defaultFor({...d,transactions:[{...debit,date:'2025-01-28'}]}),{account:bank.id,booking:''})
 assert.deepEqual(defaultFor({...d,transactions:[debit],reviews:[pending]}),{account:bank.id,booking:''})
 assert.deepEqual(defaultFor({...d,transactions:[{...debit,emiLoanId:loan.id,emiDue:date}]}),{account:bank.id,booking:''})
 assert.deepEqual(defaultFor({...d,transactions:[{...debit,assetId:cash.id}]}),{account:bank.id,booking:''})
 const inactive={...d,assets:[loan,{...bank,inactive:true},cash]}
 assert.deepEqual(defaultFor(inactive),{account:cash.id,booking:'new'})
})

test('loan form exposes editable settings and the confirmation previews automatic balances with a statement override',()=>{
 const {loan,bank,d}=fixture()
 const car={...loan,value:66428.9,emi:{day:29,amount:1953.8,left:34,due:'2025-01-29',account:bank.id}}
 const fields=loanFields(d,car)
 for(const key of ['emiAmount','emiLeft','emiDue','emiAccount','emiBalanceMode','emiInterestRate']){
  assert.match(fields,new RegExp('name="'+key+'"'))
 }
 assert.match(fields,/name="emiAmount" value="1953\.8"/)
 assert.match(fields,/name="emiLeft" value="34"/)
 assert.match(fields,/name="emiDue" value="2025-01-29"/)
 assert.match(fields,/value="scheduled" selected/)
 const form=loanConfirmBalance(car)
 assert.match(form,/AED 64,475\.10/)
 assert.match(form,/Estimated remaining (?:scheduled )?payments/)
 assert.match(form,/Use statement balance instead/)
 assert.match(form,/id="emiValueField" hidden/)
 assert.match(form,/name="value"[^>]*disabled/)
 const manual=loanConfirmBalance(loan)
 assert.match(manual,/name="value"[^>]*required/)
 assert.doesNotMatch(manual,/id="emiValueField" hidden/)
 assert.doesNotMatch(manual,/id="emiBalancePreview"/)
})
