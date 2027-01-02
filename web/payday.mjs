import {salaryDate} from './operations.mjs'
import {balance,principalDue,monthlyDate,cashFlowType,emiBalanceMode,emiOutstanding,installment,cardStatement,cardEstimate} from './ledger.mjs'

export function nextSip(p,date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date())){
  if(p.status!=='Active')return null
  if(Object.hasOwn(p,'due'))return p.due
  if(!p.start||p.end&&date>p.end)return null
  if(date<=p.start)return p.start
  const day=Number(p.start.slice(-2))
  const candidate=monthlyDate(date,day,0)
  const next=candidate<date?monthlyDate(date,day,1):candidate
  return !p.end||next<=p.end?next:null
}

const dayMs=86400000
const isoAfter=(date,n)=>new Date(Date.parse(date)+n*dayMs).toISOString().slice(0,10)
const months=d=>Number(d.slice(0,4))*12+Number(d.slice(5,7))
const cents=n=>Math.round(n*100)

// Count from the next unsettled date, including overdue instalments. A month-end
// clamp does not change the original day used for subsequent payments.
function occurrences(due,through,day){
  if(!due||due>through)return 0
  const span=months(through)-months(due)
  if(!span)return 1
  return span+Number(monthlyDate(due,day||Number(due.slice(-2)),span)<=through)
}

// Both calendars use the same outstanding principal, instalments and bills.
// The payment list groups arrears and then shows each upcoming date separately.
function scheduledPayments(data,today,through,emit,notes,splitDates=false){
  const yesterday=isoAfter(today,-1)
  function monthly(kind,a,due,day,count,amountFor,plan=null){
    if(!count)return
    if(!splitDates)return emit(kind,a,due,amountFor(count),count,plan)
    const overdue=Math.min(count,occurrences(due,yesterday,day))
    if(overdue)emit(kind,a,due,amountFor(overdue),overdue,plan)
    // Skip all overdue months in one step, even for old imported schedules.
    for(let j=overdue;j<count;j++){
      const date=j?monthlyDate(due,day||Number(due.slice(-2)),j):due
      emit(kind,a,date,amountFor(j+1)-amountFor(j),1,plan)
    }
  }
  for(const a of data.assets){
    if(a.kind==='Loan'&&a.value>0){
      const e=a.emi
      if(e?.due){
        const left=Math.max(1,e.left||1),remaining=cents(a.value),regular=cents(e.amount)
        const dueCount=Math.min(left,occurrences(e.due,through,e.day))
        if(emiBalanceMode(a)==='principal'){
          // Principal is not a cap on the cash payment; estimate reducing-
          // balance interest along with scheduled payments until payoff.
          const cumulative=[0]
          let value=a.value
          for(let j=0;j<dueCount&&value>0;j++){
            const projected={...a,value,emi:{...e,left:left-j,...(j?{partDue:null,interestDue:null}:{})}}
            const amount=installment(projected)
            cumulative.push(cumulative.at(-1)+cents(amount))
            // If the payment only covers interest, reserve its cash amount
            // anyway; loan confirmation will need the verified statement.
            value=emiOutstanding(projected,amount)??value
          }
          monthly('EMIs',a,e.due,e.day,cumulative.length-1,n=>cumulative[n])
        }else{
          const first=cents(installment(a))
          const count=Math.min(dueCount,1+Math.ceil(Math.max(0,remaining-first)/regular))
          monthly('EMIs',a,e.due,e.day,count,n=>!n?0:n===left?remaining:Math.min(remaining,first+(n-1)*regular))
        }
      }else if(a.agreement?.due&&a.agreement.due<=through){
        const g=a.agreement
        if(g.instalment){
          const regular=cents(g.instalment),first=cents(principalDue(a)),remaining=cents(a.value)
          const day=Number(g.firstDue.slice(-2))
          const count=Math.min(occurrences(g.due,through,day),1+Math.ceil((remaining-first)/regular))
          monthly('Borrowed',a,g.due,day,count,n=>n?Math.min(remaining,first+(n-1)*regular):0)
        }else emit('Borrowed',a,g.due,cents(a.value))
      }else if(!a.agreement&&!e)notes?.add('Add payments for loans without schedules under Other commitments.')
    }
    if(a.kind==='Fund'){
      for(const [j,p] of (a.sips||[]).entries()){
        if(p.status!=='Active')continue
        const due=nextSip(p,today)
        if(!due){
          if(!p.end||p.end>=today)notes?.add('Some active SIPs need a payment date in Assets.')
          continue
        }
        const day=p.day||Number(p.start?.slice(-2))
        const count=occurrences(due,p.end&&p.end<through?p.end:through,day)
        if(count&&!p.due)notes?.add('Some SIP dates are estimated from their start date. Check the reminders in Assets.')
        monthly('SIPs',a,due,day,count,n=>cents(p.amount)*n,j)
      }
    }
  }
  for(const item of data.budget?.items||[]){
    if(item.type==='income'||item.paid||!item.due||item.due>through)continue
    if(item.repeat==='monthly'){
      monthly('Other',item,item.due,item.day,occurrences(item.due,through,item.day),n=>cents(item.amount)*n)
    }else emit('Other',item,item.due,cents(item.amount))
  }
}

const byDate=(a,b)=>(a.due||'9999').localeCompare(b.due||'9999')

export function upcomingPayments(data,code,today,fx=null){
  const through=isoAfter(today,29),rows=[],cards=[],missing=new Set()
  let total=0
  function add(kind,a,due,amount,count=1,plan=null,details={}){
    if(!(amount>0))return
    const {currency,name,id}=a
    let value=amount
    if(currency!==code){
      const from=fx?.rates?.[currency],to=fx?.rates?.[code]
      value=from>0&&to>0?Math.round(amount*to/from):null
      if(value===null)missing.add(currency)
    }
    const row={kind,id,name,due,currency,amount:amount/100,value:value===null?null:value/100,plan,count,...details}
    if(kind==='SIPs'&&!a.sips[plan].due)row.estimated=true
    if(kind==='Cards')cards.push(row)
    else{
      rows.push(row)
      total=total===null||value===null?null:total+value
    }
  }
  scheduledPayments(data,today,through,add,null,true)
  // Verified statement amounts are dated obligations. The rest of the
  // card's ledger balance is not necessarily due yet and must not inflate
  // the 30-day total. Never roll an unpaid statement's date forward.
  const posted={...data,transactions:data.transactions.filter(t=>t.date<=today)}
  for(const a of data.assets){
    if(a.kind!=='Credit card')continue
    const debt=Math.max(0,cents(balance(posted,a,today)))
    const statement=cardStatement(data,a,today)
    if(statement?.remaining>0){
      const due=cents(statement.remaining)
      if(due>0){
        const details={minimumRemaining:statement.minimumRemaining,statement:true}
        if(statement.due<=through)add('Card statements',a,statement.due,due,1,null,details)
        else add('Cards',a,statement.due,due,1,null,{...details,balanceKind:'statementFuture'})
      }
      add('Cards',a,null,Math.max(0,debt-due),1,null,{balanceKind:'other'})
    }else{
      // A configured billing/payment day is only a projected date until the
      // user enters the actual statement and its due date.
      const {date,due,reason}=cardEstimate(a,today)
      if(reason)add('Cards',a,null,debt,1,null,{balanceKind:'other',resolvedDue:due})
      else add('Cards',a,due,debt,1,null,{balanceKind:date||due||!statement?'unknown':'other',estimated:!!due,billingDate:date})
    }
  }
  return {through,rows:rows.sort(byDate),cards:cards.sort(byDate),missing:[...missing],total:total===null?null:total/100}
}

export function projectPayday(data,code,today,fx=null){
  const budget=data.budget||{},date=salaryDate(budget,today,monthlyDate)
  const days=date&&date>today?(Date.parse(date)-Date.parse(today))/dayMs:0
  // Without a future salary date only show a clearly labelled 7-day calendar.
  const through=isoAfter(today,(days||7)-1)
  const rows=[],wallets=[],missing=new Set(),notes=new Set()
  const posted={...data,transactions:data.transactions.filter(t=>t.date<=today)}
  const selected=budget.accounts?new Set(budget.accounts):null
  const included=new Set()
  let liquid=0,spent=0,reserved=0,converted=false
  function convert(value,currency){
    if(!value||currency===code)return value
    if(!(fx?.rates?.[currency]>0&&fx?.rates?.[code]>0)){
      missing.add(currency)
      return null
    }
    converted=true
    return Math.round(value*fx.rates[code]/fx.rates[currency])
  }
  function reserve(kind,a,due,amount,count=1,plan=null){
    if(!count||!amount)return
    const convertedAmount=convert(amount,a.currency)
    reserved+=convertedAmount??0
    rows.push({kind,name:a.name,id:a.id,due,amount:amount/100,count,plan,currency:a.currency,
      value:convertedAmount==null?null:convertedAmount/100})
  }
  for(const a of data.assets){
    if(a.kind==='Bank'||a.kind==='Cash'){
      if(a.inactive||selected&&!selected.has(a.id))continue
      const amount=balance(posted,a,today)
      liquid+=convert(cents(amount),a.currency)??0
      included.add(a.id)
      wallets.push({id:a.id,name:a.name,currency:a.currency,amount})
    }
    if(a.kind==='Credit card'){
      const debt=cents(balance(posted,a,today))
      if(!a.inactive||debt>0)included.add(a.id)
      // Reserve the full positive amount owed once, regardless of statement
      // date. Display real statement context without counting it a second time.
      const statement=cardStatement(data,a,today)
      const due=statement?.remaining>0?statement.due:null
      const statementCents=statement?cents(statement.remaining):0
      const reserveAmount=Math.max(debt,statementCents)
      if(reserveAmount>0){
        reserve('Cards',a,due,reserveAmount)
        if(statement){rows.at(-1).statementRemaining=statement.remaining;rows.at(-1).minimumRemaining=statement.minimumRemaining}
      }
      if(statementCents>Math.max(0,debt))notes.add('A card statement exceeds its recorded outstanding balance. Verify the statement and linked payments.')
      if(statementCents>0&&statement.overdue)notes.add('A credit card statement still has an unpaid balance after its due date.')
    }
  }
  scheduledPayments(data,today,through,reserve,notes)
  for(const t of posted.transactions){
    if(t.date!==today||cashFlowType(t)!=='expense')continue
    if(!t.assetId)notes.add('Some expenses today have no account link. They do not reduce this budget.')
    if(included.has(t.assetId))spent+=convert(cents(t.type==='refund'?-t.amount:t.amount),t.currency)??0
  }
  if(data.transactions.some(t=>t.date>today&&t.date<=through&&included.has(t.assetId)&&['investment','expense','lend','repay'].includes(t.type)))
    notes.add('Future ledger entries are excluded. Reserve upcoming payments once in the schedule or commitments.')
  if(selected&&wallets.length!==selected.size)notes.add('A selected account is unavailable. Review the budget accounts.')
  if(rows.some(r=>r.due&&r.due<today))notes.add('Includes overdue payments. Confirm any that have already cleared.')
  if(rows.some(r=>r.due&&['EMIs','SIPs','Other'].includes(r.kind)&&posted.transactions.some(t=>
    t.type==='expense'&&included.has(t.assetId)&&t.currency===r.currency&&Math.abs(Date.parse(t.date)-Date.parse(r.due))<=7*dayMs&&cents(t.amount)===cents(r.amount/r.count))))
    notes.add('A recorded debit may match a reserve. Confirm paid items to avoid counting them twice.')
  rows.sort(byDate)
  const ready=!!days&&!!wallets.length&&!missing.size
  const left=liquid-reserved,available=Math.max(0,left)
  // Reconstruct the daily target before today's posted spending for the pace alert.
  const target=ready?Math.floor(Math.max(0,left+spent)/days):0
  const status=!ready?'unset':left<0||spent>target?'over':!available||spent>=target*.8?'near':'within'
  return {date,days,through,ready,rows,wallets,notes:[...notes],missing:[...missing],converted,status,
    liquid:liquid/100,reserved:reserved/100,remaining:ready?left/100:null,spent:spent/100,
    target:ready?target/100:null,daily:ready?Math.floor(available/days)/100:null,
    weekly:ready?Math.floor(available*Math.min(7,days)/days)/100:null}
}
