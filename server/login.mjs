import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'
import { shortcutAction, shortcutFromQuery } from '../web/launch.mjs'

const sessionSeconds = 30 * 86400
const loginSeconds = 600
const loginName = '__Host-ww3login'
// Never reuse a prior deployment's cookie name/key for newly issued public
// identities. Old immutable deployments can only understand their own format.
const sessionName = '__Host-ww5session'
const betaSessionName = '__Host-ww4session'
const legacySessionName = '__Host-ww3session'
const cookie = (name, value, age) => name + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + age
const invalid = () => Object.assign(new Error('Please sign in with a verified Google account.'), { status: 401 })
const unavailable = () => Object.assign(new Error('Sign-in is not configured.'), { status: 503 })
const setting = name => globalThis.Netlify?.env?.get(name) ?? process.env[name]
function required(name) {
  const value = setting(name)
  if (!value) throw unavailable()
  return value
}
const origin = () => new URL(required('APP_URL')).origin
const redirectUri = () => origin() + '/api/gmail/callback'
export const ownerEmail = () => required('OWNER_EMAIL').trim().toLowerCase()
const hash = s => createHash('sha256').update(s)
const random = () => randomBytes(32).toString('base64url')
const now = () => Math.floor(Date.now() / 1000)
const normalEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : ''
const validEmail = value => value.length <= 254 && /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(value) && /^[\x21-\x7e]+$/.test(value)
const validSub = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,255}$/.test(value)
const nonce = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(value)

// Deterministic UUIDv8, retaining the original owner's exact storage ID.
function uuid(namespace, email) {
  const bytes = hash(namespace + '\0' + email).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 15) | 128
  bytes[8] = (bytes[8] & 63) | 128
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}
export function ownerId() {
  return uuid('wealthwise-owner-v1', ownerEmail())
}
export function userId(email) {
  const address = normalEmail(email)
  if (!validEmail(address)) throw invalid()
  return address === ownerEmail() ? ownerId() : uuid('wealthwise-beta-v1', address)
}
// Public identities are independent of editable or reassigned email addresses.
export function publicUserId(sub) {
  if (!validSub(sub)) throw invalid()
  const id = uuid('wealthwise-google-v1', sub)
  if (id === ownerId()) throw invalid()
  return id
}

// Legacy helper; the list is only consulted when public self-registration is
// explicitly disabled as an emergency switch. Never use it to derive public IDs.
export function allowedUsers() {
  const owner = ownerEmail()
  const emails = [owner, ...String(setting('BETA_ALLOWED_EMAILS') || '').split(',').map(normalEmail)]
  return [...new Set(emails.filter(email => validEmail(email)))].map(email => ({ id: userId(email), email }))
}
function authorizedIdentity(email, sub) {
  if (!validEmail(email) || !validSub(sub)) throw invalid()
  if (email === ownerEmail()) {
    const pinned = setting('OWNER_GOOGLE_SUB')
    if (pinned && sub !== pinned) throw invalid()
    return { id: ownerId(), email }
  }
  if (String(setting('BETA_SELF_REGISTRATION') ?? '').trim().toLowerCase() === 'false' &&
      !allowedUsers().some(user => user.email === email)) throw invalid()
  return { id: publicUserId(sub), email }
}
function decodeEmail(encoded) {
  if (!/^[a-zA-Z0-9_-]+$/.test(encoded)) throw invalid()
  const email = Buffer.from(encoded, 'base64url').toString('utf8')
  if (Buffer.from(email).toString('base64url') !== encoded || normalEmail(email) !== email || !validEmail(email)) throw invalid()
  return email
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
function cookieValues(req, name) {
  return (req.headers.get('cookie') || '').split(';').map(v => v.trim())
    .filter(v => v.startsWith(name + '=')).map(v => v.slice(name.length + 1))
}
function read(req, name) {
  const values = cookieValues(req, name)
  const value = values[0]
  if (values.length !== 1 || !value || value.length > (name === sessionName ? 900 : 600)) throw invalid()
  const pos = value.lastIndexOf('.')
  const text = value.slice(0, pos), supplied = Buffer.from(value.slice(pos + 1))
  const expected = Buffer.from(signature(name, text))
  if (pos < 0 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw invalid()
  const [expires, ...parts] = text.split('.')
  if (!Number.isSafeInteger(Number(expires)) || Number(expires) <= now()) throw invalid()
  return parts
}

export function owner(req) {
  // Never fall back to an older owner cookie if a newer cookie is invalid.
  if (cookieValues(req, sessionName).length) {
    const parts = read(req, sessionName)
    if (parts.length !== 4 || parts[0] !== 'v3' || !nonce(parts[3])) throw invalid()
    return authorizedIdentity(decodeEmail(parts[1]), parts[2])
  }
  // Preserve existing owner sessions only. The old beta email-derived guest
  // identities cannot be promoted into the new subject-derived namespace.
  if (cookieValues(req, betaSessionName).length) {
    const parts = read(req, betaSessionName)
    if (parts.length !== 3 || parts[0] !== 'v2' || !nonce(parts[2]) ||
        decodeEmail(parts[1]) !== ownerEmail()) throw invalid()
    return { id: ownerId(), email: ownerEmail() }
  }
  const parts = read(req, legacySessionName)
  if (parts.length !== 1 || !nonce(parts[0])) throw invalid()
  return { id: ownerId(), email: ownerEmail() }
}

function redirect(url, cookies) {
  const headers = new Headers({ Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
  for (const c of cookies) headers.append('Set-Cookie', c)
  return new Response(null, { status: 303, headers })
}

export function startLogin(req) {
  const state = 'login_' + random(), verifier = random()
  // The only supported return target is an allowlisted, blank app shortcut.
  // Do not send it to Google or accept an arbitrary return URL.
  const action = req ? shortcutFromQuery(new URL(req.url).searchParams) : ''
  const query = new URLSearchParams({
    client_id: required('GOOGLE_CLIENT_ID'), response_type: 'code', redirect_uri: redirectUri(),
    scope: 'openid email', access_type: 'online', prompt: 'select_account', include_granted_scopes: 'false',
    state, code_challenge: hash(verifier).digest('base64url'), code_challenge_method: 'S256'
  })
  // Account selection starts a fresh sign-in; never fall back to a previous
  // user's session in this browser if Google rejects the new attempt.
  return redirect('https://accounts.google.com/o/oauth2/v2/auth?' + query, [
    issue(loginName, state + '.' + verifier + (action ? '.' + action : ''), loginSeconds),
    cookie(sessionName, '', 0), cookie(betaSessionName, '', 0), cookie(legacySessionName, '', 0), cookie('__Host-ww3gmail', '', 0)
  ])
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
    // Older two-part cookies remain valid for sign-ins already in progress.
    const [state, verifier, pendingAction] = read(req, loginName)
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
    const email = normalEmail(user.email)
    if (![true, 'true'].includes(user.email_verified)) throw invalid()
    authorizedIdentity(email, user.sub)
    cookies.push(issue(sessionName, 'v3.' + Buffer.from(email).toString('base64url') + '.' + user.sub + '.' + random(), sessionSeconds))
    cookies.push(cookie(betaSessionName, '', 0), cookie(legacySessionName, '', 0), cookie('__Host-ww3gmail', '', 0))
    const action = shortcutAction(pendingAction)
    return redirect(origin() + '/' + (action ? '?action=' + action : ''), cookies)
  } catch {
    // Never reflect a Google code, email, API message or cookie into the URL.
    return redirect(origin() + '/?login=error', cookies)
  }
}

export function logout(req) {
  if (req.headers.get('origin') !== origin())
    return Response.json({ error: 'Invalid request origin.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } })
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  for (const name of [sessionName, betaSessionName, legacySessionName, loginName, '__Host-ww3gmail']) headers.append('Set-Cookie', cookie(name, '', 0))
  return Response.json({ signedOut: true }, { headers })
}
