import {tradeMatches} from './trades.mjs'
import {linkedMoneyMatches} from './movements.mjs'
// Extra bookkeeping around imports and scheduled entries. All actions run on
// both the browser's preview and the authenticated, revision-checked ledger.
const plain=t=>t&&['income','expense'].includes(t.type)&&!t.agreementId&&!t.transferId&&!t.emiLoanId&&!t.sipDue&&!t.holdingId&&!t.refundOf
export const billFor=(d,id)=>d.budget?.items?.find(b=>b.payments?.some(p=>p.tx===id))
const byId=(rows,id)=>rows?.find(x=>x.id===id)
export function candidates(d,item){
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Dubai"}).format(new Date())
  if(!plain(item)||!item.date||item.date>today||!item.amount||item.cardPaymentSide||item.cardBill)return []
  const regular=d.transactions.filter(t=>t.id!==item.id&&plain(t)&&t.type===item.type&&t.currency===item.currency&&t.amount===item.amount&&
     (!item.assetId||!t.assetId||t.assetId===item.assetId)&&Math.abs(Date.parse(t.date)-Date.parse(item.date))<=3*86400000)
  // A later bank receipt for a completed transfer, repayment or refund can
  // clear the alert without posting anything. Card repayment has its own flow.
  const cards=new Set(d.assets.filter(a=>a.kind==='Credit card').map(a=>a.id))
  const payments=new Set(d.transactions.filter(t=>t.type==='transferIn'&&cards.has(t.assetId)).map(t=>t.transferId))
  return regular.concat(tradeMatches(d,item),linkedMoneyMatches(d,item).filter(t=>!t.transferId||!payments.has(t.transferId))).filter(t=>t.date<=today)
}
export function suggestCategory(d,t){
  const norm=x=>x?.trim().toLowerCase().replace(/\s+/g,' ')
  if(!t.title||norm(t.title).length<3)return null
  const old=d.transactions.filter(x=>plain(x)&&x.type===t.type&&x.currency===t.currency&&norm(x.title)===norm(t.title))
    .sort((a,b)=>b.date.localeCompare(a.date))
  return old.length&&old[0].title!==old[0].category?old[0].category:null
}
export function salaryDate(b,today,monthlyDate){
  if(!b?.salaryDay||b.date>today)return b?.date||null
  const next=monthlyDate(today,b.salaryDay,0)
  return next>today?next:monthlyDate(today,b.salaryDay,1)
}
export function auditChange(before,next,a,ctx){
  const {check,balance,today,cents}=ctx
  const journal=[]
  const record=(entry)=>journal.push({...entry,on:today})
  for(const review of before.reviews||[]){
    if(!byId(next.reviews,review.id)){
      const status=a.op==='dismiss'?'Dismissed':a.op==='matchAlert'?'Matched':'Saved'
      record({status,id:review.id,title:review.title,date:review.date,currency:review.currency,amount:review.amount,
        ...(status==='Dismissed'?{review}:{}),...(a.op==='matchAlert'?{transaction:a.id}:{})})
    }
  }
  if(['transaction','matchAlert','bookBill'].includes(a.op)){
    const t=byId(next.transactions,a.item?.id||a.tx||a.id),account=byId(next.assets,t?.assetId)
    const review=byId(before.reviews,a.reviewId||a.review)
    const reported=a.reportedBalance??((!review?.assetId||review.assetId===t?.assetId)&&(!review?.currency||review.currency===t?.currency)?review?.balance:null)
    if(t&&account?.kind==='Bank'&&reported!=null&&cents(reported)!==cents(balance(next,account,t.date))){
      record({status:'Mismatch',id:t.id,assetId:account.id,title:t.title,currency:t.currency,date:t.date,reported,expected:balance(next,account,t.date)})
    }
  }
  if(['asset','snapshot','account'].includes(a.op)){
    for(const x of next.assets){
      const old=byId(before.assets,x.id)
      if(old&&old.value!==x.value&&old.currency===x.currency&&old.kind===x.kind)
        record({status:'Adjusted',id:x.id,title:x.name,currency:x.currency,previous:balance(before,old),amount:balance(next,x)})
    }
  }
  // A bill payment can be corrected after unlinking. Never allow another flow
  // to silently change either its role or the payment amount.
  for(const b of next.budget?.items||[])for(const p of b.payments||[]){
    const t=byId(next.transactions,p.tx)
    check(plain(t)&&t.type===(b.type||'expense')&&t.amount===p.amount&&t.date===p.date&&t.assetId===p.account&&t.currency===b.currency,
      'Unlink this payment in Other commitments before changing it.')
  }
  if(!journal.length)return next
  const entries=[...journal,...next.journal||[]]
  const closed=entries.filter(j=>j.status!=='Mismatch'||j.closed).slice(0,250)
  return {...next,journal:entries.filter(j=>j.status==='Mismatch'&&!j.closed||closed.includes(j))}
}
export function routine(d,a,ctx){
  const {check,fields,uuid,label,cents,validDate,currency,today,standard,categoriesFor,monthlyDate,catalog}=ctx
  const b=d.budget||{items:[],accounts:null,date:null}
  const budget=values=>({...d,budget:{...b,...values}})
  if(a?.op==='restoreAlert'||a?.op==='resolveMismatch'){
    fields(a,['op','id'])
    const key=uuid(a.id),undo=a.op==='restoreAlert'
    const entry=d.journal?.find(j=>j.id===key&&(undo?j.review:j.status==='Mismatch'&&!j.closed))
    check(entry,'Choose an open discrepancy or a dismissed alert.')
    const journal=d.journal.map(j=>j===entry?{...j,closed:today,...(undo?{review:undefined,status:'Restored'}:{})}:j)
    if(!undo)return {...d,journal}
    check(!byId(d.reviews,key),'Already restored.')
    return {...d,journal,reviews:[entry.review,...d.reviews]}
  }
  if(a?.op==='matchAlert'){
    fields(a,['op','id','reviewId','assetId'])
    const alert=byId(d.reviews,uuid(a.reviewId)),post=byId(d.transactions,uuid(a.id))
    check(alert&&post&&candidates(d,alert).includes(post),'Select a matching posted transaction.')
    const account=byId(d.assets,uuid(a.assetId))
    check(account&&(!alert.assetId||alert.assetId===account.id)&&(!post.assetId||post.assetId===account.id)&&
      ['Bank','Cash','Credit card'].includes(account.kind)&&!account.inactive&&post.currency===account.currency,'Select the corresponding active account.')
    return {...d,reviews:d.reviews.filter(r=>r!==alert),transactions:d.transactions.map(t=>t===post?{...post,assetId:account.id}:t)}
  }
  if(a?.op==='bulkCategory'||a?.op==='mergeCategory'){
    const merge=a.op==='mergeCategory',type=a.type
    check(['income','expense'].includes(type)&&categoriesFor(d,type).includes(a.category),'Choose an active category.')
    if(!merge){
      fields(a,['op','ids','category','type'])
      check(Array.isArray(a.ids)&&a.ids.length>0&&a.ids.length<=100,'Choose up to 100 transactions.')
      const ids=new Set(a.ids.map(uuid))
      check(d.transactions.filter(t=>ids.has(t.id)&&plain(t)&&t.type===type&&!d.transactions.some(r=>r.refundOf===t.id)).length===ids.size,'Select only ordinary entries of the chosen type.')
      return {...d,transactions:d.transactions.map(t=>ids.has(t.id)?{...t,category:a.category}:t)}
    }
    fields(a,['op','type','id','category'])
    const old=byId(d.transactionCategories,uuid(a.id))
    check(old&&old.type===type&&old.name!==a.category&&!d.transactionCategories.some(c=>c.parent===old.id),'Choose a custom category without subcategories.')
    const change=t=>(t.type===type||type==='expense'&&t.type==='refund')&&t.category===old.name?{...t,category:a.category}:t
    const limits=b.limits||[]
    check(type!=='expense'||!limits.some(l=>l.category===old.name),'Remove the source spending limit before merging.')
    return {...d,transactions:d.transactions.map(change),reviews:d.reviews.map(change),transactionCategories:d.transactionCategories.filter(c=>c!==old),
      ...(d.budget?{budget:{...b,items:b.items.map(x=>change({...x,type:x.type||'expense'}))}}:{})}
  }
  if(a?.op==='limitCategory'){
    fields(a,['op','category','currency','amount'])
    const code=currency(a.currency),limits=(b.limits||[]).filter(l=>l.category!==a.category||l.currency!==code)
    if(a.amount!==null){
      check(categoriesFor(d,'expense').includes(a.category)&&cents(a.amount)>0,'Choose a category and enter a positive monthly budget.')
      limits.push({currency:code,category:a.category,amount:a.amount})
    }
    return budget({limits})
  }
  if(a?.op==='paydaySetup'&&Object.hasOwn(a,'salaryDay')){
    const {salaryDay,...base}=a
    check(salaryDay===null||Number.isInteger(salaryDay)&&salaryDay>=1&&salaryDay<=31,'Choose a salary day between 1 and 31.')
    const result=standard(d,{...base,date:salaryDay?salaryDate({salaryDay},today,monthlyDate):a.date})
    return {...result,budget:{...result.budget,salaryDay}}
  }
  if(a?.op==='budgetItem'){
    const {type='expense',account=null,category=null,...base}=a
    const prior=byId(b.items,a.id)
    check(['income','expense'].includes(type)&&(!category||categoriesFor(d,type).includes(category)),'Choose an income or expense category.')
    if(account){
      const wallet=byId(d.assets,uuid(account))
      check(wallet&&!wallet.inactive&&['Bank','Cash','Credit card'].includes(wallet.kind)&&wallet.currency===a.currency,'Choose an active account in the same currency.')
    }
    if(prior?.payments?.length)check(type===(prior.type||'expense')&&a.currency===prior.currency&&a.due>prior.payments.at(-1).due,'Keep the original currency and type. Choose a date after the last payment.')
    const result=standard(d,base)
    if(!category&&!account&&!a.type&&!prior?.payments?.length)return result
    return budget({items:result.budget.items.map(x=>x.id===a.id?{...x,account,type,category,payments:prior?.payments||[]}:x)})
  }
  if(a?.op==='bookBill'||a?.op==='unlinkBill'){
    fields(a,['op','id','due','tx','date','amount','account','existing','review','confirmed'])
    const bill=byId(b.items,uuid(a.id)),payments=bill?.payments||[]
    check(bill,'Choose a saved commitment.')
    if(a.op==='unlinkBill'){
      const p=payments.at(-1)
      check(p&&p.tx===a.tx,'Unlink the most recent payment first.')
      return budget({items:b.items.map(x=>x===bill?{...bill,due:p.due,day:p.day,paid:false,payments:payments.slice(0,-1)}:x)})
    }
    check(!bill.paid&&bill.due===a.due&&validDate(a.date)&&a.date<=today&&cents(a.amount)>0,'Check the due date and actual payment.')
    const tx=uuid(a.tx),account=uuid(a.account),type=bill.type||'expense'
    const wallet=byId(d.assets,account)
    check(wallet&&!wallet.inactive&&['Bank','Cash','Credit card'].includes(wallet.kind)&&wallet.currency===bill.currency,'Choose an active account in the same currency.')
    const old=byId(d.transactions,tx),review=a.review&&byId(d.reviews,uuid(a.review))
    check(!billFor(d,tx)&&!d.transactions.some(t=>t.refundOf===tx),'This transaction is already linked.')
    const same=t=>plain(t)&&!t.cardBill&&!t.cardPaymentSide&&t.type===type&&t.amount===a.amount&&t.date===a.date&&t.currency===bill.currency&&(!t.assetId||t.assetId===account)
    check(a.existing?same(old)&&old.assetId===account&&!a.review:!old,'Choose the posted payment with the same amount, date and account.')
    check(!a.review||same(review),'Choose the corresponding payment alert.')
    const item={id:tx,assetId:account,amount:a.amount,currency:bill.currency,title:bill.name,type,
      category:bill.category||(type==='expense'?'Bills':'Other income'),date:a.date,source:review?'gmail':'manual'}
    const saved=a.existing?d:standard(d,{op:'transaction',item,reviewId:a.review||null,confirmed:a.confirmed===true})
    const result=standard(saved,{op:'budgetPaid',id:bill.id,due:bill.due})
    const p={tx,account,amount:a.amount,date:a.date,due:bill.due,day:bill.day}
    return {...result,budget:{...result.budget,items:result.budget.items.map(x=>x.id===bill.id?{...x,payments:[...payments,p]}:x)}}
  }
  return standard(d,a)
}
