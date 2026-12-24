import { required } from '../../server/core.mjs'
import { finish } from '../../server/gmail.mjs'
import { finishLogin, owner } from '../../server/login.mjs'

export default async req => {
  const params = new URL(req.url).searchParams
  if (params.get('state')?.startsWith('login_')) return finishLogin(req)
  const cookie = req.headers.get('cookie')?.match(/(?:^|;\s*)__Host-ww3gmail=([a-zA-Z0-9_-]+)/)?.[1]
  let result = 'error'
  try {
    const identity = owner(req)
    await finish(params.get('code'), params.get('state'), cookie, identity)
    result = 'connected'
  } catch { /* Never redirect with a code, token, or provider error. */ }
  return new Response(null, {
    status: 303, headers: {
      Location: new URL('/?gmail=' + result, required('APP_URL')).href,
      'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'Set-Cookie': '__Host-ww3gmail=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0'
    }
  })
}
export const config = { path: '/api/gmail/callback', method: 'GET' }
