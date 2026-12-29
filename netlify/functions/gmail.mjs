import { safe, identify, body, originCheck, accountCheck, json, error, limit } from '../../server/core.mjs'
import { historical, begin, configure, disconnect, status, sync } from '../../server/gmail.mjs'

export default safe(async req => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
  originCheck(req)
  const identity = await identify(req)
  const { id } = identity
  accountCheck(req, identity)
  const input = await body(req)
  if (input.action === 'status') return json(await status(identity))
  await limit(id, 'gmail', 30)
  switch (input.action) {
    case 'connect': {
      const { url, state } = await begin(identity, input)
      return json({ url }, 200, {
        'Set-Cookie': '__Host-ww3gmail=' + state + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600'
      })
    }
    case 'settings': return json(await configure(identity, input))
    case 'disconnect': return json(await disconnect(identity))
    case 'history': return json({message:await historical(identity,input.date)})
    case 'sync': return json(await status(identity, await sync(identity)))
    default: throw error('Unknown Gmail action.')
  }
})
export const config = { path: '/api/gmail', method: 'POST' }
