import { safe, identify, body, originCheck, accountCheck, json, error, limit } from '../../server/core.mjs'
import { begin, configure, disconnect, status, sync } from '../../server/gmail.mjs'

export default safe(async req => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
  originCheck(req)
  const { id, email } = await identify(req)
  accountCheck(req, email)
  const input = await body(req)
  if (input.action === 'status') return json(await status(id))
  await limit(id, 'gmail', 30)
  switch (input.action) {
    case 'connect': {
      const { url, state } = await begin(id, input)
      return json({ url }, 200, {
        'Set-Cookie': '__Host-ww3gmail=' + state + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600'
      })
    }
    case 'settings': return json(await configure(id, input))
    case 'disconnect': return json(await disconnect(id))
    case 'sync': return json(await status(id, await sync(id)))
    default: throw error('Unknown Gmail action.')
  }
})
export const config = { path: '/api/gmail', method: 'POST' }
