import {safe,identify,accountCheck,originCheck,json,error,limit,body,load,commit} from '../../server/core.mjs'
import {hasStocks,closingPrices,reprice} from '../../server/prices.mjs'
export default safe(async req=>{
  const who=await identify(req)
  if(req.method!=='POST')throw error('Method not allowed.',405)
  originCheck(req);accountCheck(req,who)
  await limit(who.id,'nse',10)
  const input=await body(req),row=await load(who.id)
  if(row.revision!==input.revision)throw error('Refresh before updating prices.',409)
  if(!hasStocks(row.data))throw error('Set an NSE symbol, INR currency and share quantity first.')
  const report=await closingPrices().catch(()=>{throw error('NSE closing prices are unavailable. Existing prices kept.',503)})
  const next=reprice(row.data,report)
  if(next.changed)await commit(who.id,next.data,row.revision)
  return json({message:next.matched+' of '+next.total+' NSE holdings matched · '+next.date+' · '+next.changed+' updated.'})
})
export const config={path:'/api/prices',method:'POST'}
