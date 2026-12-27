import {catalog,currencies,defaultMethodId,matchAsset} from './ledger.mjs'
import {options} from './views.mjs'

const eligible=a=>['Bank','Cash','Credit card'].includes(a.kind)

// Show all currencies. Break ties using the ledger's newest-first insertion order.
export function entryAccounts(data,originalId){
  const recent=new Map()
  data.transactions.forEach(({assetId,date},index)=>{
    if(assetId&&(!recent.has(assetId)||date>recent.get(assetId).date))
      recent.set(assetId,{date,index})
  })
  const accounts=data.assets.filter(a=>eligible(a)&&(!a.inactive||a.id===originalId))
  accounts.sort((a,b)=>{
    const x=recent.get(a.id),y=recent.get(b.id)
    if(!x||!y)return Number(!!y)-Number(!!x)
    return y.date.localeCompare(x.date)||x.index-y.index
  })
  return [['','No account · Cash flow only'],...accounts.map(a=>[a.id,
    a.name+(a.last4?' · '+a.last4:'')+' · '+a.currency+(a.inactive?' · Inactive':'')])]
}

export function initialAccount(data,t,editing){
  if(t.assetId){
    const a=data.assets.find(a=>a.id===t.assetId)
    return a&&eligible(a)&&(editing||!a.inactive)&&(!t.currency||a.currency===t.currency)?a.id:''
  }
  // Do not silently attach an unlinked historical transaction to a new account.
  return editing?'':matchAsset(data,t)?.id||''
}

export function methodChoices(data,selected,empty='Unspecified'){
  return [['',empty],...catalog(data,'methods').filter(m=>!m.inactive||m.id===selected)
    .map(m=>[m.id,m.name+(m.inactive?' · Inactive':'')])]
}

// Overrides belong to this open form and account only. Opening an old entry
// preserves its saved method, including an intentional blank.
export function entryDefaults(data,t,editing,initialId){
  const overrides=new Map()
  if(editing||t.methodId)overrides.set(initialId,t.methodId||'')
  return {
    choose(accountId,currentCurrency){
      const a=data.assets.find(row=>row.id===accountId)
      const method=overrides.has(accountId)?overrides.get(accountId):a?defaultMethodId(data,a):''
      return {currency:a?.currency||currentCurrency,method}
    },
    override(accountId,method){overrides.set(accountId,method)}
  }
}

export function syncEntryTitle(form){
  const {title,category}=form.elements
  if(category.value&&(!title.value.trim()||title.dataset.auto==='yes')){
    title.value=category.value
    title.dataset.auto='yes'
  }
}

export function bindEntry(form,data,t,editing,initialId){
  const {title,assetId,currency,methodId,amount}=form.elements
  const defaults=entryDefaults(data,t,editing,initialId)
  const original=t.currency
  // A number already typed into a new entry is not converted when an account
  // changes its currency. Remember the currency in which it was entered.
  let typedCurrency=currency.value
  function showMethod(){
    form.querySelector('.methodValue').textContent=methodId.selectedOptions[0]?.textContent||'Unspecified'
    form.querySelector('.methodAction').textContent=methodId.value?'Change':'Choose'
  }
  function currencyNote(){
    const box=form.querySelector('.currencyNote')
    const initial=original&&t.amount?original:''
    const hasAmount=amount?amount.value.trim()!=='':!!t.amount
    const prior=initial||typedCurrency
    box.hidden=!hasAmount||!prior||currency.value===prior
    box.textContent=box.hidden?'':(initial?'Original amount in ':'Amount entered in ')+prior+'. Check the amount in '+currency.value+' before saving. No conversion is applied.'
  }
  function syncAccount(){
    const id=assetId.value,linked=!!id
    const accountNote=form.querySelector('.accountNote')
    if(accountNote)accountNote.hidden=linked
    const choice=defaults.choose(id,currency.value)
    // Keep currency in FormData for save and investment routing.
    currency.innerHTML=options(linked?[choice.currency]:currencies,choice.currency)
    currency.classList.toggle('linkedCurrency',linked)
    currency.tabIndex=linked?-1:0
    currency.setAttribute('aria-disabled',String(linked))
    methodId.innerHTML=options(methodChoices(data,choice.method),choice.method)
    showMethod()
    currencyNote()
  }
  assetId.addEventListener('change',syncAccount)
  currency.addEventListener('change',currencyNote)
  amount?.addEventListener('input',()=>{typedCurrency=currency.value;currencyNote()})
  methodId.addEventListener('change',()=>{
    defaults.override(assetId.value,methodId.value)
    showMethod()
  })
  title.addEventListener('input',()=>{title.dataset.auto=title.value.trim()?'no':'yes'})
  syncAccount()
  syncEntryTitle(form)
}
