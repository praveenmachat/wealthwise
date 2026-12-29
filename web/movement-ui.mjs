import {moneyCandidates,transferParts,linkedMoneyMatches} from './movements.mjs'
import {options,today,esc,money} from './views.mjs'

const known=t=>t?.id?(t.review?'alert:':'posted:')+t.id:''
const distinctLabel='<label class="check"><input type="checkbox" name="distinct"> I checked the matches. Any other entries are separate payments.</label>'
const value=(date,amount,asset,type)=>({date,amount,currency:asset?.currency,assetId:asset?.id,type})
const displayAccount=a=>a.name+(a.last4?' ••'+a.last4:'')+' · '+a.currency
const accountingSource=draft=>['gmail','sms','image'].includes(draft?.source)?draft.source:'manual'
const cents=n=>Math.round(Number(n||0)*100)

export function movementForms({s,modal,select,input,btn,amount,id,save,getAsset,erase,cardPaymentForm}){
  const $=q=>document.querySelector(q)
  function matches(form,rows,draft,duplicate=false){
    const panel=form.querySelector('[data-matches]')
    const choices=[]
    for(const [key,label,item] of rows){
      const list=moneyCandidates(s.data,item)
      const previous=form.elements[key]?.value
      if(list.length){
        const selected=list.find(t=>t.match===known(draft))?.match||previous
        choices.push(select(key,label,[['','Record new entry'],...list.map(t=>[t.match,
          (t.match.startsWith('alert:')?'Pending alert':'Posted')+' · '+(t.title||t.category||t.date)+' · '+t.amount
        ])],selected))
      }
      if(linkedMoneyMatches(s.data,item).length)duplicate=true
    }
    if(duplicate)choices.push('<small class="warn">A linked payment matches this date and amount. Check the existing record first.</small>')
    if(choices.length)choices.push(distinctLabel)
    panel.innerHTML=choices.join('')
  }
  function checkDraft(draft,...values){
    if(known(draft)&&!values.includes(known(draft)))throw Error('Reuse the selected entry. Check its amount, date and account before continuing.')
  }
  function watch(form,refresh){
    const update=e=>{
      if(e.target.closest('[data-matches]'))return
      refresh(form.elements)
    }
    form.addEventListener('input',update)
    form.addEventListener('change',update)
    refresh(form.elements)
  }
  function financeMatches(form,mode,draft){
    watch(form,el=>{
      const total=(cents(el.principal.value)+cents(el.interest?.value))/100
      const direction=['collect','borrow'].includes(mode)?'income':'expense'
      matches(form,[['match','Match bank entry',value(el.date.value,total,getAsset(el.account.value),direction)]],draft)
    })
  }
  function transferForm(editId='',draft={}){
    const old=editId?transferParts(s.data,editId):null
    if(editId&&!old)throw Error('Refresh to check the transfer.')
    const list=[['','Select account'],...s.data.assets.filter(a=>(!a.inactive||[old?.from,old?.to].includes(a))&&['Bank','Cash','Credit card'].includes(a.kind)).map(a=>[a.id,displayAccount(a)])]
    const incoming=draft.type==='income'
    const sender=old?.from.id||(!incoming&&draft.assetId)||''
    const cashChoices=draft.atm?s.data.assets.filter(a=>a.kind==='Cash'&&!a.inactive&&a.currency===draft.currency):[]
    const target=old?.to.id||(incoming&&draft.assetId)||(cashChoices.length===1?cashChoices[0].id:'')
    const different=old&&old.from.currency!==old.to.currency
    modal(old?'Edit transfer':'Transfer',`<form id="transferForm">
      ${select('from','From',list,sender)}${select('to','To',list,target)}
      ${input('amount','Amount sent before fees',old?.out.amount??draft.amount??'',amount+' min="0.01"')}
      <div id="fxReceived" hidden>${input('received','Amount received',different?old.incoming.amount:incoming?draft.amount:'',amount+' min="0.01"')}</div>
      ${input('fee','Transfer fee in sending currency (optional)',old?.fee?.amount??'',amount.replace('required','')+' min="0"')}
      ${input('date','Transfer date',old?.out.date||draft.date||today(),'type="date" required max="'+today()+'"')}
      <small id="transferPreview" role="status"></small>
      <div class="stack" data-matches></div>
      ${btn(old?'Save changes':'Record transfer')}
      ${old?erase('removeTransfer',editId,'Reverse transfer'):''}</form>`,async f=>{
      const from=getAsset(f.from),to=getAsset(f.to)
      if(!from||!to||from===to)throw Error('Choose two different accounts.')
      if(from.kind!=='Credit card'&&to.kind==='Credit card'){
        if(old||from.currency!==to.currency||Number(f.fee))throw Error('Use Pay card with a same-currency account. Record any fee separately.')
        return cardPaymentForm(to,{from:from.id,draft:{...draft,amount:Number(f.amount),date:f.date,currency:to.currency},review:draft.review,posted:!!draft.id&&!draft.review})
      }
      checkDraft(draft,f.debit,f.credit)
      return save({op:'transfer',id:id(),other:id(),feeId:id(),editId,from:f.from,to:f.to,
        amount:Number(f.amount),received:from.currency===to.currency?Number(f.amount):Number(f.received),
        fee:Number(f.fee||0),date:f.date,debit:f.debit,credit:f.credit,distinct:!!f.distinct,
        [incoming?'creditSource':'source']:accountingSource(draft)})
    })
    const form=$('#transferForm')
    watch(form,el=>{
      const from=getAsset(el.from.value),to=getAsset(el.to.value)
      const fx=!!from&&!!to&&from.currency!==to.currency
      $('#fxReceived').hidden=!fx
      el.received.disabled=!fx
      const sent=Number(el.amount.value),debit=(cents(sent)+cents(el.fee.value))/100
      const received=fx?Number(el.received.value):sent
      const details=[]
      if(from&&to&&sent&&received){
        if(fx)details.push('1 '+from.currency+' = '+(received/sent).toFixed(5)+' '+to.currency)
        details.push('Debit '+from.currency+' '+money(debit,from.currency)+' · Credit '+to.currency+' '+money(received,to.currency))
      }
      if(from&&from.kind!=='Credit card'&&to?.kind==='Credit card'){
        $('#transferPreview').textContent='Continue to Pay card to review this payment.'
        form.querySelector('[data-matches]').innerHTML=''
        return
      }
      $('#transferPreview').textContent=details.join(' · ')||'Only fees count as expenses. Enter the exact received amount when currencies differ.'
      const date=el.date.value
      const deb=value(date,debit,from,'expense'),cred=value(date,received,to,'income')
      const duplicates=old&&(moneyCandidates(s.data,deb).length||moneyCandidates(s.data,cred).length||
        s.data.transactions.some(t=>t.transferId!==old.out.transferId&&t.type==='transferOut'&&
        t.amount===sent&&t.date===date&&t.assetId===from?.id))
      matches(form,old?[]:[['debit','Match debit including fees',deb],['credit','Match credit',cred]],draft,duplicates)
    })
  }
  function refundForm(purchaseId='',editId='',draft={}){
    const old=s.data.transactions.find(t=>t.id===editId&&t.refundOf)
    const optionsList=s.data.transactions.filter(t=>t.type==='expense'&&!t.transferId&&!t.agreementId&&!t.emiLoanId&&!t.sipDue&&!t.billId&&!t.commitmentId&&
      (!draft.assetId||draft.assetId===t.assetId)&&(!draft.source||!draft.currency||t.currency===draft.currency)&&t.date<=today())
      .sort((a,b)=>b.date.localeCompare(a.date))
    const remaining=t=>(cents(t.amount)-s.data.transactions.reduce((n,r)=>r.refundOf===t.id&&r!==old?n+cents(r.amount):n,0))/100
    const choices=optionsList.filter(t=>remaining(t)>0&&(!old||old.refundOf===t.id))
    if(!choices.length)return modal('Refund','<p>No eligible purchases. Check the selected account and currency or record the purchase first.</p>'+btn('Close','close','secondary'))
    const pick=old?.refundOf||purchaseId
    const purchase=choices.find(t=>t.id===pick)
    modal(old?'Edit refund':'Record refund',`<form id="refundForm">
      ${select('purchase','Original purchase',[['','Select purchase'],...choices.map(t=>[t.id,t.date+' · '+t.title+' · '+t.currency+' '+money(t.amount,t.currency)+' · '+(getAsset(t.assetId)?.name||'Reports only')])],pick)}
      <small role="status" id="refundPreview"></small>
      ${input('amount','Refund amount',old?.amount??draft.amount??(purchase?remaining(purchase):''),amount+' min="0.01"')}
      ${input('date','Date credited',old?.date||draft.date||today(),'type="date" required max="'+today()+'"')}
      <div data-matches class="stack"></div>
      ${btn(old?'Save changes':'Record refund')}
      ${old?erase('removeRefund',old.id,'Reverse refund'):''}</form>`,f=>{
      checkDraft(draft,f.credit)
      return save({op:'refund',id:old?.id||id(),purchase:f.purchase,amount:Number(f.amount),date:f.date,
        credit:f.credit,distinct:!!f.distinct,source:accountingSource(draft)})
    })
    const form=$('#refundForm')
    watch(form,el=>{
      const t=choices.find(t=>t.id===el.purchase.value)
      $('#refundPreview').textContent=t?'Up to '+t.currency+' '+money(remaining(t),t.currency)+' · '+(t.assetId?'Credits '+getAsset(t.assetId)?.name:'Reports only')+' and reduces spending on the refund date.':''
      if(t){
        el.amount.max=remaining(t)
        el.date.min=t.date
      }
      const item=value(el.date.value,Number(el.amount.value),getAsset(t?.assetId),'income')
      const duplicate=old&&(moneyCandidates(s.data,item).length||linkedMoneyMatches(s.data,item).some(r=>r!==old))
      matches(form,old?[]:[['credit','Match refund credit',item]],draft,duplicate)
    })
  }
  return {financeMatches,transferForm,refundForm,checkDraft}
}
