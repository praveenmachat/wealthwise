import {profiles,profileType,computedValue,maturityEstimate} from './positions.mjs'

const nextAccount=(data,currency)=>[['','Choose at payment'],...data.assets.filter(a=>['Bank','Cash'].includes(a.kind)&&a.currency===currency&&!a.inactive).map(a=>[a.id,a.name+' · '+currency])]
export const sipAccounts=nextAccount
export function profileEditor(form,a,ctx){
  const {data,fields,input,select,btn,esc,options,today}=ctx
  const el=form.elements,code=el.currency.value,box=form.querySelector('#positionFields')
  const kind=el.kind.value
  const type=profileType(data,fields(kind))
  if(box.dataset.profile!==type){
    box.dataset.profile=type
    const saved=type===profileType(data,a)?(type==='Stocks'?a?.holding:a?.position):null
    const attrs={date:'type="date" min="1900-01-01" max="9999-12-31"',text:'maxlength="90"',
      units:'type="number" step="0.000001" min="0" inputmode="decimal"',money:'type="number" step="0.01" min="0" inputmode="decimal"',rate:'type="number" step="0.0001" min="0" max="100" inputmode="decimal"'}
    const controls=(profiles[type]||[]).map(([key,title,kind])=>{
      const value=saved?.[key]??(key==='price'&&saved?.quantity?Math.round(a.value/saved.quantity*1e6)/1e6:'')
      return Array.isArray(kind)?select('detail_'+key,title,[['','Optional'],...kind],value):input('detail_'+key,title,value,attrs[kind])
    })
    box.hidden=!controls.length
    const paired=[]
    for(let i=0;i<controls.length;i+=2)paired.push('<div class="pair">'+controls.slice(i,i+2).join('')+'</div>')
    box.innerHTML=paired.join('')+'<small id="positionPreview" role="status"></small>'+
      (saved&&type==='Stocks'&&saved.quantity>0?btn('Record split or bonus shares','corporateAction','secondary').replace('data-act=', 'data-id="'+esc(a.id)+'" data-act='):'')
  }
  const payer=el.sipAccount
  if(payer){
    const active=kind==='SIP'&&!a?.sips?.length
    payer.parentElement.hidden=payer.disabled=!active
    el.sipEnd.parentElement.hidden=el.sipEnd.disabled=!active
    const current=payer.value
    if(active)payer.innerHTML=options(nextAccount(data,code),current)
  }
  const nav=(kind==='SIP'||kind==='Fund')&&code==='INR'
  const locked=!!a?.navHolding
  const navOpt=form.querySelector('#useNav')
  navOpt.parentElement.hidden=!nav||locked
  const tracked=nav&&(locked||navOpt.checked)
  form.querySelector('#navFields').hidden=!tracked
  for(const key of ['navQuery','schemeCode','units'])el[key].disabled=!tracked
  el.schemeCode.required=el.units.required=tracked
  const preview=()=>{
    const p=readDetails(Object.fromEntries(new FormData(form)))
    const value=computedValue(type,p),auto=value!=null
    el.value.disabled=el.value.parentElement.hidden=tracked
    el.value.readOnly=auto
    if(auto)el.value.value=String(value)
    const info=form.querySelector('#positionPreview')
    if(!info)return
    if(auto)info.textContent=type==='Gold'?'Value uses weight × the rate for this purity.':type==='Stocks'?'Value uses quantity × current price.':'Estimate uses basic salary × accrued pay days ÷ salary divisor. Confirm accrued days with payroll.'
    else if(type==='Deposit'){
      const estimate=maturityEstimate(p,el.depositDate.value,Number(el.interestRate.value),Number(el.value.value))
      info.textContent=estimate!=null&&el.interestRate.value?'Estimated maturity '+code+' '+estimate.toFixed(2)+' using the value as principal and a 365-day year.':'For a maturity estimate enter principal as value, dates, interest rate and method.'
    }else if(type==='Stocks')info.textContent='Save quantity and average cost before recording trades. Use market price to calculate total value automatically.'
    else if(type==='Car'&&p.purchaseCost&&p.purchaseDate&&p.depreciation!=null){
      const years=Math.max(0,(Date.parse(p.valuationDate||today())-Date.parse(p.purchaseDate))/31536000000)
      info.textContent='Estimated value using annual depreciation · '+code+' '+(p.purchaseCost*(1-p.depreciation/100)**years).toFixed(2)
    }else if(type==='Insurance')info.textContent='Use the current surrender or fund value for the asset balance.'
    else if(type==='Gratuity')info.textContent='Enter payroll-approved accrued days and salary divisor to estimate your benefit.'
    else info.textContent=''
  }
  for(const field of box.querySelectorAll('input,select'))field.oninput=preview
  for(const field of [el.depositDate,el.interestRate])if(field)field.oninput=preview
  preview()
  return tracked
}
export function readDetails(fields){
  const result={}
  for(const [k,v] of Object.entries(fields)){
    if(!k.startsWith('detail_'))continue
    const key=k.slice(7)
    delete fields[k]
    if(!String(v).trim())continue
    const kind=Object.values(profiles).flat().find(row=>row[0]===key)?.[2]
    result[key]=['money','units','rate'].includes(kind)?Number(v):String(v).trim()
  }
  return result
}
export function duplicateAsset(data,item){
  const norm=s=>String(s||'').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ')
  return data.assets.some(a=>a.id!==item.id&&a.kind===item.kind&&a.currency===item.currency&&a.categoryId==item.categoryId&&
    (norm(a.name)===norm(item.name)&&(!item.last4||!a.last4||item.last4===a.last4)||
      item.position?.symbol&&norm(a.holding?.symbol)===norm(item.position.symbol)&&norm(a.holding?.broker)===norm(item.position.broker)||
      item.navHolding?.schemeCode&&item.navHolding.schemeCode===a.navHolding?.schemeCode))
}
