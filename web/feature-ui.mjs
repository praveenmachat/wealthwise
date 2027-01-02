import {catalog,currencies,categoriesFor,balance,monthlyDate,warningsFor} from './ledger.mjs'
import {upcomingPayments} from './payday.mjs'
import {candidates,billFor,salaryDate} from './operations.mjs'
import {limitUse,csv} from './insights.mjs'
import {esc,money,today,filtered,budgetDate} from './views.mjs'

function download(name,value,type){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([value],{type}))
  a.download='WealthWise-'+today()+name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),10000)
}

export function openFeature(b,ui){
  const {s,modal,select,input,amount,btn,save,api,draw,notify,sheet,reload,id,entryForm}=ui
  const {act,id:key}=b.dataset
  const d=s.data,day=today(),budget=d?.budget||{items:[]}
  const find=(rows,key)=>rows?.find(x=>x.id===key)
  const accounts=(kinds,code)=>d.assets.filter(x=>kinds.includes(x.kind)&&!x.inactive&&(!code||x.currency===code))
  const accountOptions=list=>list.map(a=>[a.id,a.name+' · '+a.currency+(a.last4?' ••'+a.last4:'')])
  const label=(n,c)=>s.mask?'••••':c+' '+money(n,c)
  const txLabel=t=>[t.date,t.title,label(t.amount,t.currency),find(d.assets,t.assetId)?.name||'Unlinked'].join(' · ')
  const button=(act,key,title,attr='')=>`<button type="button" class="textbtn" data-act="${act}" data-id="${esc(key)}" ${attr}>${esc(title)}</button>`
  const bill=find(budget.items,key)
  const handlers={
    salary(){
      const b=budget,available=accounts(['Bank','Cash']),active=b.accounts||available.map(a=>a.id)
      modal('Budget until payday',`<form id="salaryForm">
        ${input('salaryDay','Monthly salary day',b.salaryDay||'','type="number" min="1" max="31" placeholder="1–31"')}
        ${input('date','Or choose a one-time salary date',b.salaryDay?'':b.date>day?b.date:'','type="date" min="'+day+'"')}
        <small>Monthly dates use the last day of shorter months. Clear both dates to stop the forecast.</small>
        <fieldset><legend>Available money</legend>${available.map(a=>`<label class="check"><input type="checkbox" name="wallet-${esc(a.id)}" ${active.includes(a.id)?'checked':''}>${esc(a.name)} · ${label(balance(d,a),a.currency)}</label>`).join('')||'Add an active bank or cash account to calculate the allowance.'}</fieldset>
        <small>The daily allowance reserves all card debt once, plus unpaid commitments due before payday. It excludes future income.</small>
        ${btn('Save budget')}</form>`,async f=>{
          if(f.salaryDay&&f.date)throw Error('Choose either a recurring day or a one-time salary date.')
          const picked=available.filter(a=>Object.hasOwn(f,'wallet-'+a.id)).map(a=>a.id)
          await save({op:'paydaySetup',salaryDay:Number(f.salaryDay)||null,date:f.date||null,accounts:picked.length===available.length?null:picked})
        })
    },
    limits(){
      modal('Monthly category budgets',`<form>
        ${(budget.limits||[]).map(l=>{
          const u=limitUse(d,l,s.month,day)
          return `<div class="line"><div><b>${esc(l.category)} · ${label(l.amount,l.currency)}</b><small>${s.month} · Spent ${label(u.spent,l.currency)}</small></div>${button('dropLimit',l.category,'Remove','data-code="'+l.currency+'"')}</div>`
        }).join('')}
        ${select('category','Expense category',categoriesFor(d,'expense'))}
        <div class="pair">${input('amount','Monthly limit','',amount+' min="0.01"')}${select('currency','Currency',currencies,s.currency)}</div>
        <small>Saving updates this category and currency for every month. Only expenses in the chosen currency are included.</small>
        ${btn('Save limit')}</form>`,f=>save({op:'limitCategory',...f,amount:Number(f.amount)}))
    },
    dropLimit(){return save({op:'limitCategory',category:key,currency:b.dataset.code,amount:null})},
    showBill(){
      if(!bill)throw Error('Refresh to view your schedules.')
      const type=bill.type||'expense',wallets=accounts(['Bank','Cash','Credit card'],bill.currency)
      const close=t=>t.type===type&&!t.emiLoanId&&!t.transferId&&!t.sipDue&&!t.agreementId&&!t.holdingId&&!t.cardPaymentSide&&!t.cardBill&&!d.transactions.some(x=>x.refundOf===t.id)&&t.date<=day&&
        t.currency===bill.currency&&t.amount>0&&Math.abs(Date.parse(t.date)-Date.parse(bill.due))<=31*86400000&&
        (!t.assetId||wallets.some(a=>a.id===t.assetId))&&!billFor(d,t.id)
      const posts=d.transactions.filter(t=>close(t)&&t.assetId),pending=d.reviews.filter(close)
      const matches=[...posts,...pending].filter(x=>x.amount===bill.amount&&(!bill.account||!x.assetId||bill.account===x.assetId))
      const pick=matches.length===1&&bill.account&&matches[0].assetId===bill.account&&matches[0].date===bill.due?matches[0]:null
      modal(type==='income'?'Confirm recurring income':'Confirm bill',`<form id="bookBill"><b>${esc(bill.name)} · ${budgetDate(bill.due)}</b>
        ${select('match','Use an entry within 31 days of the due date',[['new','Record a new '+type],...posts.map(t=>[t.id,'Posted · '+txLabel(t)]),...pending.map(t=>[t.id,'Gmail · '+txLabel(t)])],pick?.id||'new')}
        ${select('account','Account',[['','Choose account'],...accountOptions(wallets)],pick?.assetId||bill.account||(wallets.length===1?wallets[0].id:''))}
        <div class="pair">${input('amount','Amount · '+bill.currency,bill.amount,amount+' min="0.01"')}${input('date','Actual date',pick?.date||(bill.due>day?day:bill.due),'type="date" required max="'+day+'"')}</div>
        <small id="billNote"></small>${btn('Confirm and update schedule')}${btn('Back','commitments','secondary')}</form>`,async f=>{
          const selected=document.querySelector('#bookBill').elements.match.value
          const linked=find(posts,selected),alert=find(pending,selected)
          const account=linked?.assetId||alert?.assetId||f.account
          if(!account)throw Error('Select a bank, cash or credit card account.')
          const tx=linked||alert||{date:f.date,amount:Number(f.amount)}
          const warnings=linked?[]:warningsFor(d,{...tx,assetId:account,currency:bill.currency,type},alert?.balance)
          if(!linked&&matches.some(m=>m.id!==alert?.id))warnings.push('A similar payment is available. Check before creating another one.')
          if(warnings.length&&!confirm(warnings.join(' ')+' Record a separate transaction?'))return
          await save({op:'bookBill',id:key,due:bill.due,tx:linked?.id||id(),existing:!!linked,review:alert?.id||null,
            account,date:tx.date,amount:tx.amount,confirmed:!!warnings.length})
        })
      const f=document.querySelector('#bookBill').elements
      const update=()=>{
        const posted=find(posts,f.match.value),x=posted||find(pending,f.match.value)
        f.amount.value=x?.amount||bill.amount
        f.date.value=x?.date||(bill.due>day?day:bill.due)
        f.amount.disabled=f.date.disabled=!!x
        f.account.disabled=!!x?.assetId
        if(x?.assetId)f.account.value=x.assetId
        document.querySelector('#billNote').textContent=posted?'Uses the existing payment. Balance stays unchanged.':x?'Saves this pending Gmail alert and updates the schedule.':'Adds one transaction and updates the schedule.'
      }
      f.match.onchange=update
      update()
    },
    unlinkBill(){
      if(confirm('Reopen the latest due date? The original payment will stay in Transactions for correction.'))return save({op:'unlinkBill',id:key,tx:bill.payments.at(-1).tx})
    },
    journal(){
      const events=d.journal||[]
      const format=j=>{
        const account=find(d.assets,j.assetId)
        const mismatch=j.status==='Mismatch'
        const message=mismatch?'Bank reported '+label(j.reported,j.currency)+' · calculated '+label(j.expected,j.currency):
          j.status==='Adjusted'?label(j.previous,j.currency)+' → '+label(j.amount,j.currency):j.amount?label(j.amount,j.currency):''
        return `<div class="eventRow"><b>${esc(j.title||'Bank alert')}</b><small>${esc(j.date||j.on)} · ${esc(j.status)}${j.closed?' · '+esc(j.closed):''}</small><small>${esc(message)}</small>
          ${j.review?button('restoreAlert',j.id,'Restore to review'):''}
          ${mismatch&&!j.closed?(account?button('asset',j.assetId,'Check '+account.name):'')+button('resolveMismatch',j.id,'Mark resolved'):''}</div>`
      }
      const open=events.filter(j=>j.status==='Mismatch'&&!j.closed)
      const pending=d.reviews.map(t=>`<div class="eventRow">${button('review',t.id,t.title||'Alert')}<small>${esc(t.date)} · ${t.warnings?.some(x=>/duplicate/i.test(x))?'Possible duplicate':'Pending'}</small></div>`).join('')
      const posted=d.transactions.filter(t=>['gmail','sms','image'].includes(t.source)).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,100)
      modal('Imports & reconciliation',`<div class="stack">${open.length?'<p>Compare missing entries before reconciling. Mark resolved after checking the bank. This does not change balances.</p>'+open.map(format).join(''):''}
        ${pending}<details open><summary>Recent changes &amp; dismissed alerts</summary>${events.filter(j=>!open.includes(j)).map(format).join('')||'<small>No changes recorded yet.</small>'}</details>
        <details><summary>Imported entries · latest 100</summary>${posted.map(t=>`<div class="eventRow"><small>${esc(txLabel(t))} · ${esc(t.source)}</small></div>`).join('')||'<small>No imports yet.</small>'}</details></div>`)
    },
    restoreAlert(){return save({op:'restoreAlert',id:key})},
    resolveMismatch(){return save({op:'resolveMismatch',id:key})},
    matchAlert(){
      const t=find(d.reviews,key),matches=candidates(d,t)
      const wallets=accounts(['Bank','Cash','Credit card'],t.currency)
      modal('Match existing payment',`<form><b>${esc(txLabel(t))}</b>
        ${select('id','Existing transaction',matches.map(x=>[x.id,x.trade&&t.amount!==x.amount?
          'Combined trades · '+x.date+' · '+label(t.amount,x.currency)+' · '+(find(d.assets,x.assetId)?.name||''):txLabel(x)]))}
        ${select('account','Account for unlinked entries',[['','Use linked account'],...accountOptions(wallets)],t.assetId)}
        <small>Matches the alert without creating a transaction. An unlinked entry will affect its selected account once.</small>
        ${btn('Match and clear alert')}</form>`,f=>{
          const posted=find(matches,f.id)
          return save({op:'matchAlert',id:f.id,reviewId:key,assetId:t.assetId||posted?.assetId||f.account})
        })
    },
    reporting(){
      const f=s.detailFilter||{}
      modal('Filters & reports',`<form>
        <div class="pair">${input('from','From',f.from,'type="date"')}${input('to','Through',f.to,'type="date"')}</div>
        <small>Leave both dates blank for the selected month. The summary above the list stays monthly.</small>
        ${select('account','Account',[['','All accounts'],...accountOptions(d.assets.filter(a=>['Bank','Cash','Credit card'].includes(a.kind)))],f.account)}
        <div class="pair">${select('source','Source',[['','All sources'],...[...new Set(d.transactions.map(t=>t.source).filter(Boolean))]],f.source)}
        ${select('method','Payment method',[['','All methods'],...catalog(d,'methods').map(x=>[x.id,x.name])],f.method)}</div>
        ${btn('Apply filters')}${btn('Reset all filters','resetReports','secondary')}
        <small>Export and bulk editing use the current search and type filters alongside your selections above.</small>
        ${btn('Export CSV for Excel','csv','secondary')}${btn('Edit categories in bulk','bulk','secondary')}</form>`,f=>{
          setFilters(f);sheet.close();draw()
        })
    },
    resetReports(){s.filter=s.q=s.category='';s.detailFilter=null;sheet.close();draw()},
    csv(){
      const rows=currentReport()
      if(!rows.length)throw Error('No matching transactions.')
      if(confirm('Download '+rows.length+' private records in their original currencies? The file includes amounts.'))download('.csv',csv(d,rows,day),'text/csv;charset=utf-8')
    },
    bulk(){
      const list=currentReport().filter(t=>['expense','income'].includes(t.type)&&!t.agreementId&&!t.transferId&&!t.emiLoanId&&!t.sipDue&&!d.transactions.some(x=>x.refundOf===t.id))
      if(!list.length||list.length>100)throw Error('Narrow the report to 1–100 ordinary income or expense entries.')
      modal('Bulk category edit',`<form>
        ${select('target','New category',['expense','income'].flatMap(k=>categoriesFor(d,k).map(c=>[k+'|'+c,k+' · '+c])))}
        ${list.map(t=>`<label class="check"><input type="checkbox" name="pick-${t.id}">${esc(t.type+' · '+txLabel(t))}</label>`).join('')}
        ${btn('Update selected entries')}</form>`,f=>{
          const [type,...parts]=f.target.split('|'),ids=list.filter(t=>f['pick-'+t.id]).map(t=>t.id)
          if(!ids.length)throw Error('Select at least one transaction.')
          if(confirm('Change the category of '+ids.length+' entries?'))return save({op:'bulkCategory',ids,type,category:parts.join('|')})
        })
    },
    merge(){
      const type=b.dataset.group,old=find(d.transactionCategories,key)
      modal('Merge categories',`<form><p>Move entries from ${esc(old.name)} to the category below and remove the old category.</p>
        ${select('category','Destination',categoriesFor(d,type).filter(n=>n!==old.name))}${btn('Merge categories')}</form>`,f=>{
        if(confirm('Merge '+old.name+' into '+f.category+'?'))return save({op:'mergeCategory',type,id:key,category:f.category})
      })
    },
    dividend(){
      const a=find(d.assets,key)
      entryForm({type:'income',category:'Dividend',title:'Dividend · '+a.name,currency:a.currency})
    },
    async prices(){
      const result=await api('prices',{revision:s.revision})
      await reload();notify(result.message)
    },
    pastAlerts(){
      modal('Review older bank emails',`<form>
        <small>Search saved bank senders for one Dubai calendar day in the last 90 days. New matches always go to review. This does not move the regular scan date.</small>
        ${input('date','Date',day,'type="date" required min="'+new Date(Date.parse(day)-89*86400000).toISOString().slice(0,10)+'" max="'+day+'"')}
        ${btn('Find older alerts')}</form>`,async f=>{
          const result=await api('gmail',{action:'history',date:f.date})
          await reload();sheet.close();notify(result.message)
        })
    },
    backup(){
      modal('Ledger backup',`<div class="stack"><p>Encrypted backups can be restored to this WealthWise account while its server key remains available. Gmail access stays separate.</p>
        ${btn('Download encrypted backup','backupFile')}${btn('Restore encrypted backup','restoreFile','secondary')}
        ${btn('Export readable JSON','exportLedger','secondary')}<small>Readable JSON exports contain private details and cannot be restored here.</small></div>`)
    },
    async backupFile(){
      const response=await api('backup',{action:'download'})
      download('.wwbackup',response.archive,'application/octet-stream')
    },
    restoreFile(){
      modal('Restore ledger',`<form><label>WealthWise encrypted backup<input type="file" id="backupInput" accept=".wwbackup" required></label>${btn('Preview backup')}</form>`,async()=>{
        const file=document.querySelector('#backupInput').files[0]
        if(!file||file.size>5500000)throw Error('Select a valid encrypted WealthWise backup.')
        const archive=await file.text()
        const r=await api('backup',{action:'preview',archive})
        modal('Review restore',`<form><p>Backup from ${esc(new Date(r.created).toLocaleString())} · ${r.assets} assets, ${r.transactions} transactions, ${r.reviews} pending alerts.</p>
          <p>Current workspace · ${d.assets.length} assets, ${d.transactions.length} transactions.</p>
          <div class="warn">Restoring replaces your financial records and schedules. Changes since the backup will be lost. Download your current backup first.</div>
          ${btn('Download current backup','backupFile','secondary')}
          <label class="check"><input name="replace" type="checkbox" required>Replace this workspace</label>${btn('Restore ledger')}</form>`,async f=>{
          if(!f.replace||!confirm('Replace your entire financial ledger with the selected backup?'))return
          await api('backup',{action:'restore',archive,revision:s.revision,confirm:true})
          sheet.close();await reload();notify('Backup restored.')
        })
      })
    },
    alerts(){
      modal('Payment reminders',`<form><p>Show one private reminder per day on this device when WealthWise is open. Amounts and account names stay hidden.</p>
        ${select('lead','Remind me',[['','Off'],['0','On due date'],['1','1 day before'],['3','3 days before'],['7','7 days before']],getReminder(s))}
        ${btn('Save preference')}</form>`,async f=>{
          if(f.lead){
            if(!('Notification' in window)||await Notification.requestPermission()!=='granted')throw Error('Enable browser notifications on a supported device first.')
          }
          localStorage.setItem('ww-remind-'+s.accountId,f.lead)
          sheet.close();notify('Reminder preference updated.');void sendReminder(s)
        })
    }
  }
  function setFilters(f){
    if(f.from&&f.to&&f.from>f.to)throw Error('Choose an end date on or after the start date.')
    s.detailFilter=Object.values(f).some(Boolean)?f:null
  }
  function currentReport(){
    setFilters(Object.fromEntries(new FormData(document.querySelector('#inside form'))))
    draw()
    return filtered(s)
  }
  return Object.hasOwn(handlers,act)?handlers[act]:null
}
function getReminder(s){try{return localStorage.getItem('ww-remind-'+s.accountId)||''}catch{return ''}}
export async function sendReminder(s){
  const lead=getReminder(s)
  if(!lead||!s.data||!('Notification' in window)||Notification.permission!=='granted')return
  const day=today(),key='ww-reminded-'+s.accountId
  try{
    if(localStorage.getItem(key)===day)return
    const through=new Date(Date.parse(day)+Number(lead)*86400000).toISOString().slice(0,10)
    const due=upcomingPayments(s.data,s.currency,day,s.fx).rows.some(x=>x.due<=through)||
      s.data.assets.some(a=>a.agreement&&a.value>0&&a.agreement.due<=through)
    if(!due)return
    const options={body:'Check upcoming and overdue payments in your dashboard.',tag:'ww-payments'}
    const registration=await navigator.serviceWorker?.getRegistration()
    if(registration)await registration.showNotification('WealthWise',options)
    else new Notification('WealthWise',options)
    localStorage.setItem(key,day)
  }catch{}
}
