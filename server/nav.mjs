// AMFI's official latest-NAV report. The scheme code distinguishes the exact plan.
export const NAV_URL='https://portal.amfiindia.com/spages/NAVAll.txt'
const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const indiaToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date())
export function parseNavReport(text,today=indiaToday()){
  const quotes=new Map()
  for(const line of text.split(/\r?\n/)){
    const cols=line.trim().split(';').map(s=>s.trim())
    const [code,isin,isinReinvest,scheme]=cols
    const [raw,date]=cols.slice(-2)
    const name=cols.length===8?[scheme,cols[4],cols[5]].filter(Boolean).join(' · '):scheme
    if(![6,8].includes(cols.length))continue
    if(!/^\d{5,8}$/.test(code)||!name||!/^\d+(?:\.\d+)?$/.test(raw||''))continue
    const nav=Number(raw)
    const match=/^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(date||'')
    if(!match||!Number.isFinite(nav)||nav<=0)continue
    const m=months.indexOf(match[2])
    if(m<0)continue
    const asOf=match[3]+'-'+String(m+1).padStart(2,'0')+'-'+match[1]
    const d=new Date(asOf+'T00:00:00Z')
    if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==asOf||asOf>today)continue
    const prev=quotes.get(code)
    if(!prev||prev.date<asOf)quotes.set(code,{code,name,isin,isinReinvest,nav,date:asOf})
  }
  return quotes
}
let cache,loaded=0,pending
export async function fetchQuotes(){
  if(cache&&Date.now()-loaded<5*60*1000)return cache
  if(!pending)pending=(async()=>{
    try{
      const response=await fetch(NAV_URL,{signal:AbortSignal.timeout(12000),redirect:'error',cache:'no-store'})
      if(!response.ok)throw Error()
      const text=await response.text()
      if(text.length>10_000_000)throw Error()
      const quotes=parseNavReport(text)
      if(!quotes.size)throw Error()
      cache=quotes;loaded=Date.now();return quotes
    }catch{throw Object.assign(new Error('AMFI NAV is temporarily unavailable. Last recorded values are unchanged.'),{status:503})}
    finally{pending=null}
  })()
  return pending
}
export function findSchemes(quotes,query){
  const q=query.trim().toLowerCase()
  if(!q)return []
  if(/^\d+$/.test(q))return quotes.has(q)?[quotes.get(q)]:[]
  const words=q.split(/\s+/)
  return [...quotes.values()].filter(s=>words.every(w=>[s.name,s.isin,s.isinReinvest].join(' ').toLowerCase().includes(w))).slice(0,40)
}
export function updateNavValues(data,quotes,{requiredId}={}){
  let changed=false
  const assets=data.assets.map(a=>{
    const h=a.navHolding
    if(!h)return a
    if(requiredId&&a.id!==requiredId)return a
    const quote=quotes.get(h.schemeCode)
    if(!quote){
      if(requiredId)throw Object.assign(new Error('No NAV found for that AMFI scheme code. Select the exact scheme.'),{status:400})
      return a
    }
    if(h.date&&quote.date<h.date&&requiredId)throw Object.assign(new Error('AMFI has returned an older NAV. Try again later.'),{status:503})
    if(h.date&&quote.date<h.date)return a
    const value=Math.round(h.units*quote.nav*100)/100
    if(!Number.isFinite(value)||value>=1e13){
      if(requiredId)throw Object.assign(new Error('The unit quantity produces a value outside the supported range.'),{status:400})
      return a
    }
    const item={date:quote.date,nav:quote.nav,units:h.units,value}
    const history=[...(h.history||[]).filter(x=>x.date!==quote.date),item].sort((x,y)=>x.date.localeCompare(y.date)).slice(-730)
    const navHolding={...h,name:quote.name,nav:quote.nav,date:quote.date,history}
    if(a.value===value&&JSON.stringify(h)===JSON.stringify(navHolding))return a
    changed=true
    return {...a,value,navHolding}
  })
  return changed?{...data,assets}:data
}
