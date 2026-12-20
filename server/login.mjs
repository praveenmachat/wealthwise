import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'

const sessionSeconds = 30 * 86400
const loginSeconds = 600
const loginName = '__Host-ww3login'
const sessionName = '__Host-ww3session'
const cookie = (name, value, age) => name + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + age
const invalid = () => Object.assign(new Error('Please sign in with the owner account.'), { status: 401 })
const unavailable = () => Object.assign(new Error('Sign-in is not configured.'), { status: 503 })
function required(name) {
  const value = globalThis.Netlify?.env?.get(name) || process.env[name]
  if (!value) throw unavailable()
  return value
}
const origin = () => new URL(required('APP_URL')).origin
const redirectUri = () => origin() + '/api/gmail/callback'
export const ownerEmail = () => required('OWNER_EMAIL').trim().toLowerCase()
const hash = s => createHash('sha256').update(s)
const random = () => randomBytes(32).toString('base64url')
const now = () => Math.floor(Date.now() / 1000)

// Deterministic UUIDv8. The session-signing key can rotate without changing storage.
export function ownerId() {
  const bytes = hash('wealthwise-owner-v1\0' + ownerEmail()).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 15) | 128
  bytes[8] = (bytes[8] & 63) | 128
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

function signature(name, value) {
  const master = Buffer.from(required('TOKEN_ENCRYPTION_KEY'), 'base64')
  if (master.length !== 32) throw unavailable()
  const key = hkdfSync('sha256', master, 'wealthwise-private-v1', 'cookie:' + name, 32)
  return createHmac('sha256', key).update(origin() + '\0' + ownerId() + '\0' + value).digest('base64url')
}
function issue(name, payload, ttl) {
  const text = (now() + ttl) + '.' + payload
  return cookie(name, text + '.' + signature(name, text), ttl)
}
function read(req, name) {
  const value = (req.headers.get('cookie') || '').split(';').map(v => v.trim())
    .find(v => v.startsWith(name + '='))?.slice(name.length + 1)
  if (!value || value.length > 300) throw invalid()
  const pos = value.lastIndexOf('.')
  const text = value.slice(0, pos), supplied = Buffer.from(value.slice(pos + 1))
  const expected = Buffer.from(signature(name, text))
  if (pos < 0 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw invalid()
  const [expires, ...parts] = text.split('.')
  if (!Number.isSafeInteger(Number(expires)) || Number(expires) <= now()) throw invalid()
  return parts
}

export function owner(req) {
  read(req, sessionName)
  return { id: ownerId(), email: ownerEmail() }
}

function redirect(url, cookies) {
  const headers = new Headers({ Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
  for (const c of cookies) headers.append('Set-Cookie', c)
  return new Response(null, { status: 303, headers })
}

export function startLogin() {
  const state = 'login_' + random(), verifier = random()
  const query = new URLSearchParams({
    client_id: required('GOOGLE_CLIENT_ID'), response_type: 'code', redirect_uri: redirectUri(),
    scope: 'openid email', access_type: 'online', prompt: 'select_account', include_granted_scopes: 'false',
    state, code_challenge: hash(verifier).digest('base64url'), code_challenge_method: 'S256'
  })
  return redirect('https://accounts.google.com/o/oauth2/v2/auth?' + query,
    [issue(loginName, state + '.' + verifier, loginSeconds)])
}

async function google(url, options) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(8000) })
  if (!response.ok) throw invalid()
  return response.json()
}

export async function finishLogin(req) {
  const params = new URL(req.url).searchParams, code = params.get('code')
  const cookies = [cookie(loginName, '', 0)]
  try {
    const [state, verifier] = read(req, loginName)
    if (!code || !verifier || params.get('state') !== state) throw invalid()
    const tokens = await google('https://oauth2.googleapis.com/token', {
      method: 'POST', body: new URLSearchParams({
        client_id: required('GOOGLE_CLIENT_ID'), client_secret: required('GOOGLE_CLIENT_SECRET'),
        grant_type: 'authorization_code', redirect_uri: redirectUri(), code, code_verifier: verifier
      })
    })
    if (!tokens.access_token) throw invalid()
    const user = await google('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: 'Bearer ' + tokens.access_token }
    })
    if (![true, 'true'].includes(user.email_verified) || !user.email || user.email.toLowerCase() !== ownerEmail())
      throw invalid()
    cookies.push(issue(sessionName, random(), sessionSeconds))
    return redirect(origin() + '/', cookies)
  } catch {
    // Never reflect a Google code, email, API message or cookie into the URL.
    return redirect(origin() + '/?login=error', cookies)
  }
}

export function logout(req) {
  if (req.headers.get('origin') !== origin())
    return Response.json({ error: 'Invalid request origin.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } })
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  for (const name of [sessionName, loginName, '__Host-ww3gmail']) headers.append('Set-Cookie', cookie(name, '', 0))
  return Response.json({ signedOut: true }, { headers })
}
