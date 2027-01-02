// Broker text and screenshots stay in the browser. Recalculate every amount
// from the reviewed values on both the preview and the authenticated ledger.
import {profiles,reverseTrade} from './positions.mjs'

export const maxTrades=30
export const exchanges=profiles.Stocks.find(([key])=>key==='exchange')[2]
const norm=value=>String(value??'').normalize('NFKC').trim().toUpperCase()
const near=(a,b)=>Math.abs(Date.parse(a)-Date.parse(b))<=7*86400000
const minor=n=>Math.round(n*100)
const typeFor=side=>side==='buy'?'expense':'income'
const fail=(ok,message)=>{if(!ok)throw Object.assign(new Error(message),{status:400})}
const six=n=>Number.isFinite(n)&&n>0&&Math.round(n*1e6)/1e6===n

// Multiply fixed-point quantities and rates before rounding half up to cents.
export function tradeAmounts({quantity,rate,brokerage=0,side}){
  fail(side==='buy'||side==='sell','Choose Buy or Sell.')
  fail(six(quantity)&&quantity<1e9&&six(rate)&&rate<1e9,'Check the share quantity and rate. Use up to six decimal places.')
  fail(Number.isFinite(brokerage)&&brokerage>=0&&brokerage<1e13&&minor(brokerage)/100===brokerage,'Check fees. Use up to two decimal places.')
  const fixed=n=>BigInt(Math.round(n*1e6))
  const gross=Number((fixed(quantity)*fixed(rate)+5000000000n)/10000000000n)
  const net=gross+(side==='buy'?1:-1)*minor(brokerage)
  fail(gross>0&&gross<1e15&&net>0&&net<1e15,'Check the trade value and fees. Net settlement must be positive.')
  return {gross:gross/100,amount:net/100}
}

export function stockMatches(assets,code,symbol,broker,exchange){
  const key=norm(symbol)
  return assets.filter(a=>a.kind==='Stocks'&&a.currency===code&&key&&
    norm(a.holding?.symbol||a.name)===key&&
    (!broker||!a.holding?.broker||norm(a.holding.broker)===norm(broker))&&
    (!exchange||!a.holding?.exchange||exchange===a.holding.exchange))
}

// Find exact cash amounts on the same account, allowing for settlement lag.
// Never silently consume an existing debit or clear a pending alert.
export function tradePayments(data,wallet,rows,today){
  const blocked=new Set((data.budget?.items||[]).flatMap(b=>(b.payments||[]).map(p=>p.tx)))
  const available=(t,alert)=>!blocked.has(t.id)&&t.currency===wallet.currency&&t.date<=today&&
    (t.assetId===wallet.id||alert&&!t.assetId&&(!t.last4||[wallet.last4,wallet.debitLast4].includes(t.last4)))&&
    ['income','expense'].includes(t.type)&&!t.holdingId&&!t.agreementId&&!t.transferId&&!t.refundOf&&!t.refundCount&&
    !t.emiLoanId&&!t.emiDue&&!t.cardBill&&!t.cardPaymentSide&&!t.sipDue&&!t.reclassified&&!t.commitmentId&&!t.billId
  const all=[...data.transactions.filter(t=>available(t,false)).map(t=>({entry:t,match:'posted:'+t.id})),
    ...data.reviews.filter(t=>available(t,true)).map(t=>({entry:t,match:'alert:'+t.id}))]
  const find=(row,amount)=>all.filter(({entry:t})=>t.amount===amount&&t.type===typeFor(row.side)&&near(row.date,t.date))
  const amounts=rows.map(r=>tradeAmounts(r).amount)
  const combined=rows.length>1&&rows.every(r=>r.date===rows[0].date&&r.side===rows[0].side)
    ?find(rows[0],amounts.reduce((n,a)=>n+minor(a),0)/100):[]
  return {combined,individual:rows.map((r,j)=>find(r,amounts[j]))}
}

// One record represents each matching bank movement in the alert picker.
// Return the actual object so matchAlert can check membership by identity.
export function tradeMatches(data,item){
  if(!['expense','income'].includes(item?.type)||!item.amount||!item.date||item.cardBill||item.cardPaymentSide)return []
  const candidates=[],groups=new Map()
  const plausible=!item.assetId&&item.last4?new Set(data.assets.filter(a=>a.currency===item.currency&&
    [a.last4,a.debitLast4].includes(item.last4)).map(a=>a.id)):null
  for(const t of data.transactions){
    if(plausible&&!plausible.has(t.assetId))continue
    if(!t.quantity||!t.holdingId||t.id===item.id||t.currency!==item.currency||!near(item.date,t.date)||
      item.assetId&&item.assetId!==t.assetId||t.type!==(item.type==='expense'?'investment':'redemption'))continue
    if(t.amount===item.amount)candidates.push(t)
    if(!t.trade?.batch)continue
    const key=[t.trade.batch,t.assetId,t.date,t.trade.date].join('/')
    const group=groups.get(key)||{first:t,total:0,count:0}
    group.total+=minor(t.amount)
    group.count++
    groups.set(key,group)
  }
  for(const g of groups.values())if(g.count>1&&g.total===minor(item.amount))candidates.push(g.first)
  return candidates
}

export function reverseCombined(data,t){
  const rows=data.transactions.filter(x=>x.trade?.batch===t.trade.batch).sort((a,b)=>b.trade.index-a.trade.index)
  fail(rows.length>1&&rows.every(x=>x.trade.combined),'Check the combined settlement before reversing.')
  return rows.reduce((current,row)=>reverseTrade(current,row),data)
}

export function importTrades(data,f,{fields,uuid,label,currency,validDate,today,assetRecord,invest}){
  fields(f,['op','id','account','currency','broker','exchange','source','rows','match','distinct','settlement'])
  const batch=uuid(f.id),account=uuid(f.account),code=currency(f.currency)
  const wallet=data.assets.find(a=>a.id===account&&a.currency===code&&!a.inactive&&['Bank','Cash'].includes(a.kind))
  fail(wallet,'Select an active bank or cash account in the trade currency.')
  fail(['image','manual','sms'].includes(f.source),'Choose a valid trade source.')
  fail(Array.isArray(f.rows)&&f.rows.length>0&&f.rows.length<=maxTrades,'Import 1–'+maxTrades+' trades at once.')
  fail(!data.transactions.some(t=>t.trade?.batch===batch),'This import is already saved.')
  const broker=f.broker?label(f.broker,'broker',90):'',exchange=f.exchange||''
  fail(!exchange||exchanges.includes(exchange),'Select a valid exchange.')
  const ids=new Set([...data.transactions,...data.assets,...data.reviews].map(t=>t.id))
  fail(!f.settlement||validDate(f.settlement)&&f.settlement<=today,'Check the bank date.')
  const rows=f.rows.map((r,index)=>{
    fields(r,['id','holding','create','symbol','side','quantity','rate','date','brokerage','reference','match','alreadyHeld'])
    const id=uuid(r.id),holding=uuid(r.holding),symbol=norm(label(r.symbol,'stock symbol',40))
    fail(/^[\p{L}\p{N}][\p{L}\p{N}._&:/ -]{0,39}$/u.test(symbol),'Check the stock symbol on trade '+(index+1)+'.')
    fail(!ids.has(id)&&validDate(r.date)&&r.date<=today,'Check for a repeated trade ID or invalid trade date.')
    ids.add(id)
    const reference=r.reference?label(r.reference,'trade reference',64):''
    return {...r,...tradeAmounts(r),symbol,reference,id,holding,index}
  })
  const {combined,individual}=tradePayments(data,wallet,rows,today)
  const used=new Set()
  function choose(list,key){
    if(!key)return null
    const selected=list.find(x=>x.match===key)
    fail(selected&&!used.has(key),'Choose an unused matching payment or alert for this account.')
    used.add(key)
    return selected
  }
  const whole=choose(combined,f.match)
  for(const r of rows){
    fail(!whole||!r.match,'Use the combined payment or individual matches, never both.')
    r.payment=whole||choose(individual[r.index],r.match)
  }
  fail(f.distinct===true||[...combined,...individual.flat()].every(x=>used.has(x.match)),
    'A matching bank entry or alert exists. Reuse it or confirm that the other entries are separate.')
  let next=data
  // Remove a single posted settlement just once. The first fill retains its
  // ID and original entry. Reverse the group together to restore it once.
  const split=whole?.match.startsWith('posted:')?whole.entry:null
  if(split)next={...next,transactions:next.transactions.filter(t=>t!==split)}
  const created=new Set(),included=new Map()
  for(const r of [...rows].sort((a,b)=>a.date.localeCompare(b.date))){
    const {holding,symbol,side,date,quantity,rate,reference,index,amount,payment}=r
    const sale=side==='sell',type=sale?'redemption':'investment'
    if(r.create===true&&!created.has(holding)){
      fail(!sale&&!ids.has(holding)&&!stockMatches(next.assets,code,symbol,broker,exchange).length,
        'Select an existing holding for '+symbol+' or check the new holding details.')
      const position={symbol,quantity:0,averageCost:0,price:rate,priceDate:date,...(broker?{broker}:{}),...(exchange?{exchange}:{})}
      const asset=assetRecord(next,{id:holding,kind:'Stocks',currency:code,name:symbol,value:0,position})
      next={...next,assets:[asset,...next.assets]}
      created.add(holding)
      ids.add(holding)
    }
    const a=next.assets.find(x=>x.id===holding&&x.kind==='Stocks'&&x.currency===code&&!x.inactive)
    fail(a&&(!a.holding?.symbol||norm(a.holding.symbol)===symbol)&&
      (!broker||!a.holding?.broker||norm(a.holding.broker)===norm(broker))&&
      (!exchange||!a.holding?.exchange||a.holding.exchange===exchange),
      'Select the matching holding, currency, broker and exchange for '+symbol+'.')
    if(r.alreadyHeld){
      const original=data.assets.find(x=>x.id===holding)
      const total=(included.get(holding)||0)+Math.round(quantity*1e6)
      fail(r.alreadyHeld===true&&!r.create&&!sale&&original?.holding?.quantity>0&&
        Math.round(original.holding.quantity*1e6)>=total,
        'Only existing purchases within the original share count can be marked as already included.')
      included.set(holding,total)
    }
    const old=next.transactions.filter(t=>t.holdingId===holding)
    fail(r.alreadyHeld||!old.some(t=>(t.trade?.date||t.date)>date)&&!a.stockHistory?.some(h=>h.date>date),
      'A newer trade or share adjustment exists for '+symbol+'. Reconcile it before importing earlier trades.')
    const fee=r.brokerage??0
    const collision=old.some(t=>{
      if(reference&&t.trade?.reference)return norm(t.trade.reference)===norm(reference)
      if(t.type!==type||(t.trade?.date||t.date)!==date)return false
      const gross=minor(t.amount)+(sale?1:-1)*minor(t.brokerage||0)
      return t.quantity===quantity&&gross===minor(r.gross)||t.amount===amount
    })
    fail(!collision,symbol+' looks like a repeated trade. Remove it or check the trade references.')
    const entry=payment?.entry,existing=!!entry&&!whole&&payment.match.startsWith('posted:')
    const id=existing||split&&index===0?entry.id:r.id
    const review=payment?.match.startsWith('alert:')&&(!whole||index===0)?entry.id:undefined
    const paymentDate=entry?.date||f.settlement||date
    fail(!f.settlement||entry||paymentDate>=date&&near(paymentDate,date),'Use a bank date up to seven days after each trade date.')
    const trade={batch,index,date,rate,symbol,...(broker?{broker}:{}),...(exchange?{exchange}:{}),
      ...(reference?{reference}:{}),...(split?{combined:true}:{}),...(r.alreadyHeld?{alreadyHeld:true}:{})}
    const title=(sale?'Sell ':'Buy ')+symbol
    next=invest(next,{op:'invest',id,type,account,holding,quantity,brokerage:fee,amount,date:paymentDate,
      title,source:f.source,existing,review,distinct:true},trade)
    const item=next.transactions.find(t=>t.id===id)
    if(split&&index===0)item.correction.original=split
    if(entry?.reference&&(!whole||index===0))item.reference=entry.reference
    item.title=title
  }
  return next
}
