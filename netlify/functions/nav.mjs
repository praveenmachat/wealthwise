import {safe,identify,json,error,limit,load,commit,originCheck} from '../../server/core.mjs'
import {fetchQuotes,findSchemes,updateNavValues} from '../../server/nav.mjs'
export default safe(async req=>{
  const {id,email}=await identify(req)
  if(req.method==='GET'){
    const q=new URL(req.url).searchParams.get('q')?.trim()||''
    if(q.length<2||q.length>120)throw error('Enter a fund name or AMFI scheme code.')
    await limit(id,'nav-search',60)
    return json({schemes:findSchemes(await fetchQuotes(),q)})
  }
  if(req.method!=='POST')throw error('Method not allowed.',405)
  originCheck(req)
  await limit(id,'nav-refresh',20)
  let row=await load(id)
  if(row.data.assets.some(a=>a.navHolding)){
    const data=updateNavValues(row.data,await fetchQuotes())
    if(data!==row.data)row=await commit(id,data,row.revision)
  }
  const {assets,transactions,reviews,assetCategories=[]}=row.data
  return json({email,revision:row.revision,data:{assets,transactions,reviews,...(assetCategories.length?{assetCategories}:{})}})
})
export const config={path:'/api/nav',method:['GET','POST']}
