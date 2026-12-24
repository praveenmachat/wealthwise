import {safe, identify, originCheck, json, error, load, commit, body} from '../../server/core.mjs'
import {fetchQuotes,updateNavValues} from '../../server/nav.mjs'
import {apply} from '../../web/ledger.mjs'

export default safe(async req => {
  const {id, email} = await identify(req)
  if (req.method !== 'GET') originCheck(req)
  let row = await load(id)
  if (req.method === 'POST') {
    const {revision, action} = await body(req)
    if (revision !== row.revision) throw error('Another update arrived. Refresh before saving.', 409)
    let next=apply(row.data, action)
    if(action.op==='asset'&&action.item?.navHolding){
      next=updateNavValues(next,await fetchQuotes(),{requiredId:action.item.id})
    }else if(action.op==='sip'&&next.assets.some(a=>a.id===action.id&&a.navHolding)){
      // Payment confirmation works even if AMFI is temporarily unavailable:
      // recompute with the last verified NAV; the daily refresh will catch up.
      const fund=next.assets.find(a=>a.id===action.id)
      const h=fund.navHolding
      try{next=updateNavValues(next,await fetchQuotes(),{requiredId:fund.id})}
      catch{next=updateNavValues(next,new Map([[h.schemeCode,{name:h.name,nav:h.nav,date:h.date}]]),{requiredId:fund.id})}
    }
    row = await commit(id, next, revision)
  } else if (req.method !== 'GET') throw error('Method not allowed.', 405)
  const {assets,transactions,reviews,assetCategories=[]} = row.data
  return json({email, revision:row.revision, data:{assets,transactions,reviews,...(assetCategories.length?{assetCategories}:{})}})
})
export const config = {path:'/api/ledger',method:['GET','POST']}

