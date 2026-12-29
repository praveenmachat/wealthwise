// Match only regular, unallocated entries. Never change a posting that is
// already responsible for another schedule, refund or transfer.
const cents=n=>Math.round(n*100)
const direction=t=>['transferIn','collect','borrow','refund','income'].includes(t.type)?'income':'expense'
const eligible=t=>['income','expense'].includes(t.type)&&!t.transferId&&!t.agreementId&&!t.emiLoanId&&!t.emiDue&&!t.sipDue&&!t.holdingId&&!t.cardPaymentSide&&!t.refundCount&&!t.billId&&!t.commitmentId
const same=(t,item)=>t.currency===item.currency&&(!item.assetId||!t.assetId||item.assetId===t.assetId)&&
  direction(t)===item.type&&t.date===item.date&&item.amount>0

// Preserve import IDs when reclassifying a posted row and consume a selected
// pending review in the same revision as its accounting entries.
export function moneyCandidates(data,item){
  if(!item?.assetId||!item.date||!(item.amount>0))return []
  const bills=new Set((data.budget?.items||[]).flatMap(b=>(b.payments||[]).map(p=>p.tx)))
  const match=t=>!bills.has(t.id)&&eligible(t)&&same(t,item)&&t.amount===item.amount
  return [...data.transactions.filter(match).map(t=>({...t,match:'posted:'+t.id})),
    ...data.reviews.filter(match).map(t=>({...t,match:'alert:'+t.id}))]
}

export function linkedMoneyMatches(data,item){
  if(!item||!['expense','income'].includes(item.type)||!item.amount)return []
  const out=[],groups=new Map()
  for(const t of data.transactions){
    if(!t.assetId||!(t.transferId||t.settlementId)||!same(t,item))continue
    const key=[t.transferId?'t':'s',t.transferId||t.settlementId,t.assetId].join(':')
    groups.set(key,(groups.get(key)||0)+cents(t.amount))
  }
  for(const t of data.transactions){
    if(t.id===item.id||!t.assetId||!(t.transferId||t.agreementId||t.refundOf)||!same(t,item))continue
    if(t.amount===item.amount){out.push(t);continue}
    if(!t.settlementId&&!t.transferId)continue
    if(t.type==='transferOut'||t.id===t.settlementId){
      const total=groups.get([t.transferId?'t':'s',t.transferId||t.settlementId,t.assetId].join(':'))
      if(total===cents(item.amount))out.push(t)
    }
  }
  return out
}

const requireChoice=(ok,message)=>{if(!ok)throw Object.assign(new Error(message),{status:400})}
export function reusePayment(data,item,choice,distinct,allowOther=false){
  const candidates=moneyCandidates(data,item)
  const selected=choice&&candidates.find(t=>t.match===choice)
  requireChoice(!choice||selected,'Choose a matching posted entry or alert with the same amount, date, currency and account.')
  requireChoice(distinct===true||!candidates.some(t=>t!==selected)&&
    (allowOther||!linkedMoneyMatches(data,item).length),
    'A matching transaction already exists. Reuse it or confirm this is separate.')
  if(!selected)return {data}
  const pending=choice.startsWith('alert:')
  const bucket=pending?'reviews':'transactions'
  return {data:{...data,[bucket]:data[bucket].filter(t=>t.id!==selected.id)},entry:selected,posted:!pending}
}

export function transferParts(data,id){
  const group=data.transactions.filter(t=>t.transferId===id)
  const out=group.find(t=>t.type==='transferOut')
  const incoming=group.find(t=>t.type==='transferIn')
  const fee=group.find(t=>t.type==='expense')
  if(!id||!out||!incoming||group.length!==(fee?3:2))return null
  const from=data.assets.find(a=>a.id===out.assetId)
  const to=data.assets.find(a=>a.id===incoming.assetId)
  if(!from||!to||to.kind==='Credit card'&&from.kind!=='Credit card')return null
  return {out,incoming,fee,from,to}
}
export function transferChange(data,f,{fields,uuid,validDate,minor,today,card}){
  const check=requireChoice
  if(f.op==='removeTransfer'){
    fields(f,['op','id'])
    const id=uuid(f.id)
    check(transferParts(data,id),'Choose a regular transfer to reverse.')
    return {...data,transactions:data.transactions.filter(t=>t.transferId!==id)}
  }
  fields(f,['op','from','to','date','amount','id','other','received','fee','feeId','distinct','debit','credit','editId','source','creditSource'])
  const old=f.editId?transferParts(data,uuid(f.editId)):null
  check(!f.editId||old,'Choose a regular transfer to edit.')
  const [a,b]=[f.from,f.to].map((key,j)=>data.assets.find(x=>x.id===uuid(key)&&['Bank','Cash','Credit card'].includes(x.kind)&&(!x.inactive||x.id===(j?old?.to:old?.from)?.id)))
  check(a&&b&&a!==b,'Choose two different accounts.')
  check(validDate(f.date)&&f.date<=today()&&minor(f.amount)>0,'Check the completed transfer amount and date.')
  const fx=a.currency!==b.currency,received=f.received??(fx?null:f.amount),fee=f.fee??0
  check(minor(received)>0&&(fx||received===f.amount),'Enter the amount received in the destination currency.')
  check(minor(fee)>=0,'Enter a nonnegative transfer fee.')
  const debit=(minor(f.amount)+minor(fee))/100
  minor(debit)
  if(a.kind!=='Credit card'&&b.kind==='Credit card'){
    check(!old&&!fx&&!fee&&!f.debit&&!f.credit,'Use Pay card with a same-currency bank or cash account.')
    return card(data,{op:'cardPayment',card:b.id,from:a.id,amount:f.amount,date:f.date,id:f.id,other:f.other})
  }
  check(!old||!f.debit&&!f.credit,'Edit this transfer separately from new imports.')
  const base=old?{...data,transactions:data.transactions.filter(t=>t.transferId!==old.out.transferId)}:data
  const from={type:'expense',assetId:a.id,currency:a.currency,date:f.date,amount:debit}
  const to={type:'income',assetId:b.id,currency:b.currency,date:f.date,amount:received}
  const send=reusePayment(base,from,f.debit,f.distinct||!!old&&old.from.id===a.id&&old.out.date===f.date&&old.out.amount===f.amount&&(old.fee?.amount??0)===fee,true)
  const receive=reusePayment(send.data,to,f.credit,f.distinct||!!old&&old.to.id===b.id&&old.incoming.date===f.date&&old.incoming.amount===received,true)
  const rest=receive.data
  const duplicate=rest.transactions.some(t=>t.type==='transferOut'&&t.assetId===a.id&&t.date===f.date&&t.amount===f.amount&&
    rest.transactions.some(r=>r.transferId===t.transferId&&r.type==='transferIn'&&r.assetId===b.id))
  check(!duplicate||f.distinct===true,'A matching transfer exists. Confirm only if this is a separate transfer.')
  const id=old?.out.id||(send.posted?send.entry.id:uuid(f.id))
  const other=old?.incoming.id||(receive.posted?receive.entry.id:uuid(f.other))
  const feeId=fee?(old?.fee?.id||uuid(f.feeId)):null
  const keys=[id,other,feeId].filter(Boolean)
  check(new Set(keys).size===keys.length&&!rest.transactions.some(t=>keys.includes(t.id)||keys.includes(t.transferId))&&!rest.reviews.some(t=>keys.includes(t.id)),'Duplicate transfer ID.')
  const source=send.entry?.source||old?.out.source||f.source||'manual'
  const creditSource=receive.entry?.source||old?.incoming.source||f.creditSource||'manual'
  check([source,creditSource].every(v=>['manual','gmail','sms','image'].includes(v)),'Check the transfer source.')
  const common={date:f.date,category:'Transfer',transferId:id}
  const rows=[
    {...common,id,type:'transferOut',source,assetId:a.id,amount:f.amount,currency:a.currency,title:('To '+b.name).slice(0,120)},
    {...common,id:other,type:'transferIn',source:creditSource,assetId:b.id,amount:received,currency:b.currency,title:('From '+a.name).slice(0,120)}
  ]
  if(fee)rows.push({...common,id:feeId,type:'expense',assetId:a.id,source,amount:fee,currency:a.currency,category:'Transfer fees',title:('Transfer fee · '+b.name).slice(0,120)})
  return {...rest,transactions:[...rows,...rest.transactions]}
}

export function refundChange(data,f,{fields,uuid,validDate,minor,today}){
  const check=requireChoice
  if(f.op==='removeRefund')fields(f,['op','id'])
  else fields(f,['op','id','purchase','date','amount','credit','source','distinct'])
  const id=uuid(f.id)
  const old=data.transactions.find(t=>t.id===id)
  check(!old||old.type==='refund','Duplicate transaction.')
  const remove=f.op==='removeRefund'
  check(!remove||old,'Select an existing refund.')
  const key=remove?old.refundOf:uuid(f.purchase)
  check(!old||old.refundOf===key,'Use the original purchase.')
  const purchase=data.transactions.find(t=>t.id===key)
  check(purchase?.type==='expense'&&eligible({...purchase,refundCount:0}),'Choose an ordinary expense.')
  const base={...data,transactions:data.transactions.filter(t=>t!==old)}
  const prior=base.transactions.filter(t=>t.refundOf===key)
  let next=base
  if(!remove){
    const amount=minor(f.amount)
    check(amount>0&&prior.reduce((n,r)=>n+minor(r.amount),0)+amount<=minor(purchase.amount),'Total refunds cannot exceed the original expense.')
    check(validDate(f.date)&&f.date>=purchase.date&&f.date<=today(),'Check the refund date.')
    const {currency,assetId}=purchase
    const use=reusePayment(base,{type:'income',assetId,date:f.date,amount:f.amount,currency},f.credit,f.distinct||!!old&&old.date===f.date&&old.amount===f.amount)
    check(!old||!f.credit,'Correct the existing refund separately from new imports.')
    const source=old?.source||use.entry?.source||f.source||'manual'
    check(['manual','sms','image','gmail'].includes(source),'Invalid refund source.')
    const row={type:'refund',id:use.posted?use.entry.id:id,source,assetId,currency,title:('Refund · '+purchase.title).slice(0,120),
      category:purchase.category,refundOf:key,date:f.date,amount:f.amount}
    next={...use.data,transactions:[row,...use.data.transactions]}
  }
  const count=prior.length+(remove?0:1)
  return {...next,transactions:next.transactions.map(t=>{
    if(t.id!==key)return t
    const {refundCount,...original}=t
    return count?{...original,refundCount:count}:original
  })}
}
