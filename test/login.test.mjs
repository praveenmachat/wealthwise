import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mockStore } from './storage-mock.mjs'
import { owner, ownerId, finishLogin } from '../server/login.mjs'
import login from '../netlify/functions/login.mjs'

const base = 'https://private.example'
const ownerAddress = 'account@example.com'
const config = {
  OWNER_EMAIL: ownerAddress, APP_URL: base,
  GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'private-test-value',
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64')
}
function setup(t) {
  const prior = Object.fromEntries(Object.keys(config).map(k => [k, process.env[k]]))
  Object.assign(process.env, config)
  t.after(() => {
    for (const [k, v] of Object.entries(prior)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })
}
const request = value => new Request(base + '/api/workspace', { headers: { Cookie: value } })

async function start() {
  const response = await login(new Request(base + '/api/login'))
  const auth = new URL(response.headers.get('Location'))
  assert.equal(auth.origin, 'https://accounts.google.com')
  const params = auth.searchParams
  assert.equal(params.get('scope'), 'openid email')
  assert.equal(params.get('include_granted_scopes'), 'false')
  assert.equal(params.get('access_type'), 'online')
  assert.equal(params.get('redirect_uri'), base + '/api/gmail/callback')
  assert.equal(params.get('code_challenge_method'), 'S256')
  assert.match(params.get('state'), /^login_/)
  assert.doesNotMatch(auth.href, /private-test-value|account%40|gmail\.readonly/)
  const cookie = response.headers.get('Set-Cookie').split(';')[0]
  const url = params.get('redirect_uri') + '?code=simulated&state=' + params.get('state')
  return {
    params, cookie, callback: new Request(url, { headers: { Cookie: cookie } })
  }
}
function provider(t, profile) {
  const codes = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      codes.push(createHash('sha256').update(options.body.get('code_verifier')).digest('base64url'))
      return Response.json({ access_token: 'mock-access' })
    }
    assert.equal(url, 'https://openidconnect.googleapis.com/v1/userinfo')
    assert.equal(options.headers.Authorization, 'Bearer mock-access')
    return Response.json(profile)
  })
  return codes
}

test('Sign-in requires owner email, PKCE and state, then returns only an expiring secure cookie', async t => {
  setup(t)
  mockStore()
  const { default: callback } = await import('../netlify/functions/gmail-callback.mjs')
  const codes = provider(t, { email: ownerAddress.toUpperCase(), email_verified: true })
  const a = await start()
  const b = await start()
  assert.equal((await callback(new Request(a.callback.url, { headers: { Cookie: b.cookie } })))
    .headers.get('Location'), base + '/?login=error')
  assert.equal(codes.length, 0)
  const done = await callback(a.callback)
  assert.equal(done.headers.get('Location'), base + '/')
  assert.equal(codes[0], a.params.get('code_challenge'))
  const session = done.headers.getSetCookie().find(c => c.startsWith('__Host-ww3session='))
  assert.match(session, /Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000/)
  assert.doesNotMatch(session, /mock-access|account@|private-test-value/)
  const cookie = session.split(';')[0]
  assert.deepEqual(owner(request(cookie)), { id: ownerId(), email: ownerAddress })
  assert.match(ownerId(), /^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  assert.throws(() => owner(request(cookie + 'x')), { status: 401 })
  assert.throws(() => owner(request(a.cookie.replace('ww3login', 'ww3session'))), { status: 401 })
  process.env.OWNER_EMAIL = 'different@example.org'
  assert.throws(() => owner(request(cookie)), { status: 401 })
  process.env.OWNER_EMAIL = ownerAddress
  const future = Date.now() + 31 * 86400000
  t.mock.method(Date, 'now', () => future)
  assert.throws(() => owner(request(cookie)), { status: 401 })
})

test('Wrong Google account and unverified email cannot start owner sessions', async t => {
  setup(t)
  const profile = { email: 'other@example.org', email_verified: true }
  provider(t, profile)
  for (const values of [profile, { email: ownerAddress, email_verified: false }, { email_verified: 'false' }]) {
    Object.assign(profile, values)
    const result = await finishLogin((await start()).callback)
    assert.equal(result.headers.get('Location'), base + '/?login=error')
    assert.doesNotMatch(result.headers.get('Set-Cookie'), /ww3session/)
  }
})

test('Logout requires a same-origin POST and clears all login cookies', async t => {
  setup(t)
  const logout = headers => login(new Request(base + '/api/login', { method: 'POST', headers }))
  assert.equal((await logout({})).status, 403)
  assert.equal((await logout({ Origin: 'https://other.example' })).status, 403)
  const result = await logout({ Origin: base })
  assert.equal(result.status, 200)
  assert.equal(result.headers.getSetCookie().length, 3)
  assert.ok(result.headers.getSetCookie().every(c => c.endsWith('Max-Age=0')))
})
