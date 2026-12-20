import {currencies} from '../../web/ledger.mjs'
export default async function rates(){
  try{
    const res=await fetch('https://open.er-api.com/v6/latest/USD',{signal:AbortSignal.timeout(6000)})
    const data=await res.json()
    if(!res.ok||data.result!=='success'||data.base_code!=='USD'||!currencies.every(c=>Number.isFinite(data.rates[c])&&data.rates[c]>0))throw Error()
    const date=new Date(data.time_last_update_unix*1000).toISOString().slice(0,10)
    return Response.json({date,rates:Object.fromEntries(currencies.map(c=>[c,data.rates[c]]))},{headers:{'Netlify-CDN-Cache-Control':'public, s-maxage=21600, stale-while-revalidate=86400','Cache-Control':'public, max-age=3600'}})
  }catch{return Response.json({error:'Exchange rates unavailable'},{status:503})}
}
export const config={path:'/api/rates',method:['GET']}