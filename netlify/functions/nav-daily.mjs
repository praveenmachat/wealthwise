import {ownerId} from '../../server/login.mjs'
import {load,commit} from '../../server/storage.mjs'
import {fetchQuotes,updateNavValues} from '../../server/nav.mjs'
export default async ()=>{
  try{
    // The owner retains scheduled refreshes; invited beta users refresh
    // their NAV values explicitly until per-account scheduling is introduced.
    const id=ownerId()
    const row=await load(id)
    if(!row.data.assets.some(a=>a.navHolding))return
    const next=updateNavValues(row.data,await fetchQuotes())
    if(next!==row.data)await commit(id,next,row.revision)
  }catch{
    console.warn('Daily NAV refresh incomplete. Existing NAV valuations retained.')
  }
}
// 22:30 and 08:30 Dubai time; second run catches late publication.
export const config={schedule:'30 4,18 * * *'}
