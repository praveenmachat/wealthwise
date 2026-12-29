import {ownerId} from '../../server/login.mjs'
import {load,commit} from '../../server/storage.mjs'
import {fetchQuotes,updateNavValues} from '../../server/nav.mjs'
import {closingPrices,reprice,hasStocks} from '../../server/prices.mjs'
export default async ()=>{
  try{
    const id=ownerId(),row=await load(id)
    const [nav,stocks]=await Promise.allSettled([
      row.data.assets.some(a=>a.navHolding)?fetchQuotes():null,
      hasStocks(row.data)?closingPrices():null
    ])
    let next=row.data
    if(nav.value)next=updateNavValues(next,nav.value)
    if(stocks.value)next=reprice(next,stocks.value).data
    if(next!==row.data)await commit(id,next,row.revision)
    if(nav.status==='rejected'||stocks.status==='rejected')console.warn('Some closing values were unavailable.')
  }catch{
    console.warn('Daily valuation incomplete. Existing prices retained.')
  }
}
export const config={schedule:'30 4,18 * * *'}
