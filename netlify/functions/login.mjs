import { startLogin, logout } from '../../server/login.mjs'

export default async req => {
  try {
    if (req.method === 'GET') return startLogin(req)
    if (req.method === 'POST') return logout(req)
    return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } })
  } catch {
    return Response.json({ error: 'Sign-in is unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
export const config = { path: '/api/login', method: ['GET', 'POST'] }
