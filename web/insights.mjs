import {projectPayday} from './payday.mjs'
import {cashFlowType,masterName} from './ledger.mjs'
export function limitUse(data,limit,month,today){
  const spent=data.transactions.reduce((n,t)=>t.currency===limit.currency&&t.category===limit.category&&t.date<=today&&t.date.startsWith(month)&&cashFlowType(t)==='expense'?
    n+Math.round(t.amount*100)*(t.type==='refund'?-1:1):n,0)/100
  return {spent,left:Math.round((limit.amount-spent)*100)/100}
}
export function insights(s,day,fmt,esc,money){
  const p=projectPayday(s.data,s.currency,day,s.fx),b=s.data.budget||{}
  const moneyRow=(title,value)=>'<div><small>'+title+'</small><b>'+s.currency+' '+fmt(value)+'</b></div>'
  const count=(s.data.journal||[]).filter(x=>x.status==='Mismatch'&&!x.closed).length
  const limits=b.limits||[]
  const income=(b.items||[]).filter(x=>x.type==='income'&&!x.paid&&x.due<=day)
  const accounts=p.wallets.length
  return `<section class="card payday">
    <div class="line"><h2>Budget until payday</h2><button class="textbtn" data-act="salary">${p.days?'Edit':'Set salary date'}</button></div>
    ${p.ready?`<small>${p.days} days until ${esc(p.date)} · ${accounts} selected account${accounts===1?'':'s'}</small>
      <div class="cashGrid">${moneyRow('Bank &amp; cash',p.liquid)}${moneyRow('Reserved',p.reserved)}${moneyRow(p.remaining<0?'Shortfall':'Available',Math.abs(p.remaining))}${moneyRow('Daily allowance',p.daily)}</div>
      <details><summary>See what’s reserved</summary><small>Includes all outstanding card balances and commitments through ${p.through}.</small>
      ${p.rows.map(r=>`<div class="line compactMoney"><span>${esc(r.name)} · ${r.count>1?r.count+' × ':''}${r.kind}</span><b>${fmt(r.value)}</b></div>`).join('')}
      ${p.notes.map(n=>'<small>'+esc(n)+'</small>').join('')}</details>`:
      `<small>${!p.days?'Set the next salary date to see your daily allowance.':!accounts?'Choose an active bank or cash account.':'Exchange rates unavailable for '+p.missing.join(', ')+'. Refresh to calculate your allowance.'}</small>`}
    <div class="line planTools"><button class="textbtn" data-act="commitments">Bills &amp; recurring income${income.length?' · '+income.length+' to confirm':''}</button><button class="textbtn" data-act="limits">Category budgets</button></div>
    ${limits.map(l=>{
      const {spent,left}=limitUse(s.data,l,s.month,day)
      return `<div class="limitLine"><div class="line"><small>${esc(l.category)} · ${s.month}</small><b>${s.mask?'••••':l.currency+' '+money(spent,l.currency)+' / '+money(l.amount,l.currency)}</b></div>
      ${s.mask?'':`<progress max="${l.amount}" value="${Math.max(0,spent)}" aria-label="${esc(l.category)} spending"></progress><small class="${left<0?'excess':''}">${money(Math.abs(left),l.currency)} ${left<0?'over budget':'left'}</small>`}</div>`
    }).join('')}
    ${count?`<button class="textbtn excess" data-act="journal">${count} balance difference${count===1?'':'s'} to review</button>`:''}
  </section>`
}
export function reportRows(s,items){
  const f=s.detailFilter||{}
  return items.filter(t=>(!f.account||t.assetId===f.account)&&(!f.source||t.source===f.source)&&(!f.method||t.methodId===f.method)&&
    (!f.from||t.date>=f.from)&&(!f.to||t.date<=f.to))
}
export function csv(data,items,today){
  const name=id=>data.assets.find(a=>a.id===id)?.name||''
  const field=v=>{
    let str=String(v??'')
    if(typeof v==='string'&&/^[\s\x00-\x1f]*[=+@-]/.test(str))str="'"+str
    return '"'+str.replaceAll('"','""')+'"'
  }
  return '\ufeff'+[['Date','Status','Type','Description','Category','Currency','Amount','Account','Payment method','Source','Reference','Transfer ID','Holding','Quantity','Cost','Brokerage'],
    ...items.map(t=>[t.date,t.date>today?'Scheduled':'Posted',t.type,t.title,t.category,t.currency,t.amount,name(t.assetId),masterName(data,'methods',t.methodId),t.source,t.reference,t.transferId,name(t.holdingId),t.quantity,t.cost,t.brokerage])]
    .map(line=>line.map(field).join(',')).join('\r\n')
}
