import {safe, identify, originCheck, json, error, load, commit, body} from '../../server/core.mjs'
import {apply} from '../../web/ledger.mjs'

export default safe(async req => {
  const {id, email} = await identify(req)
  if (req.method !== 'GET') originCheck(req)
  let row = await load(id)
  if (req.method === 'POST') {
    const {revision, action} = await body(req)
    if (revision !== row.revision) throw error('Another update arrived. Refresh before saving.', 409)
    row = await commit(id, apply(row.data, action), revision)
  } else if (req.method !== 'GET') throw error('Method not allowed.', 405)
  const {assets,transactions,reviews} = row.data
  return json({email, revision:row.revision, data:{assets,transactions,reviews}})
})
export const config = {path:'/api/ledger',method:['GET','POST']}
