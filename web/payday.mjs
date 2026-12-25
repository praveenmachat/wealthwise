import {balance,monthlyDate} from './ledger.mjs'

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

export function projectPayday(data,code,today,fx=null){
  const budget=data.budget||{},date=budget.date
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
      const amount=balance(posted,a)
      liquid+=convert(cents(amount),a.currency)??0
      included.add(a.id)
      wallets.push({id:a.id,name:a.name,currency:a.currency,amount})
    }
    if(a.kind==='Credit card'){
      const debt=cents(balance(posted,a))
      if(!a.inactive||debt>0)included.add(a.id)
      // Reserve the full positive amount owed once, regardless of statement date.
      if(debt>0)reserve('Cards',a,null,debt)
    }
    if(a.kind==='Loan'&&a.value>0){
      const e=a.emi
      if(e?.due){
        const left=Math.max(1,e.left||1)
        let count=Math.min(left,occurrences(e.due,through,e.day))
        if(count){
          const remaining=cents(a.value),regular=cents(e.amount)
          count=Math.min(count,Math.ceil(remaining/regular))
          const amount=count===left?remaining:Math.min(remaining,count*regular)
          reserve('EMIs',a,e.due,amount,count)
        }
      }else if(a.agreement?.due&&a.agreement.due<=through){
        reserve('Borrowed',a,a.agreement.due,cents(a.value))
      }else if(!a.agreement&&!e)notes.add('Add payments for loans without schedules under Other commitments.')
    }
    if(a.kind==='Fund'){
      for(const [j,p] of (a.sips||[]).entries()){
        if(p.status!=='Active')continue
        const due=nextSip(p,today)
        if(!due){
          if(!p.end||p.end>=today)notes.add('Some active SIPs need a payment date in Assets.')
          continue
        }
        const count=occurrences(due,p.end&&p.end<through?p.end:through,p.day||Number(p.start?.slice(-2)))
        if(count&&!p.due)notes.add('Some SIP dates are estimated from their start date. Check the reminders in Assets.')
        reserve('SIPs',a,due,cents(p.amount)*count,count,j)
      }
    }
  }
  for(const item of budget.items||[]){
    if(item.paid||item.due>through)continue
    const count=item.repeat==='monthly'?occurrences(item.due,through,item.day):1
    reserve('Other',item,item.due,cents(item.amount)*count,count)
  }
  for(const t of posted.transactions){
    if(t.date!==today||t.type!=='expense'||t.agreementId)continue
    if(!t.assetId)notes.add('Some expenses today have no account link. They do not reduce this budget.')
    if(included.has(t.assetId))spent+=convert(cents(t.amount),t.currency)??0
  }
  if(data.transactions.some(t=>t.date>today&&t.date<=through&&included.has(t.assetId)&&['investment','expense','lend','repay'].includes(t.type)))
    notes.add('Future ledger entries are excluded. Reserve upcoming payments once in the schedule or commitments.')
  if(selected&&wallets.length!==selected.size)notes.add('A selected account is unavailable. Review the budget accounts.')
  if(rows.some(r=>r.due&&r.due<today))notes.add('Includes overdue payments. Confirm any that have already cleared.')
  if(rows.some(r=>r.due&&['EMIs','SIPs','Other'].includes(r.kind)&&posted.transactions.some(t=>
    t.type==='expense'&&included.has(t.assetId)&&t.currency===r.currency&&Math.abs(Date.parse(t.date)-Date.parse(r.due))<=7*dayMs&&cents(t.amount)===cents(r.amount/r.count))))
    notes.add('A recorded debit may match a reserve. Confirm paid items to avoid counting them twice.')
  rows.sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'))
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
