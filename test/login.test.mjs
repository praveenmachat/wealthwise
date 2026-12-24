import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac, hkdfSync } from 'node:crypto'
import { mockStore } from './storage-mock.mjs'
import { owner, ownerId, userId, allowedUsers, finishLogin } from '../server/login.mjs'
import login from '../netlify/functions/login.mjs'

const base = 'https://private.example'
const ownerAddress = 'account@example.com'
const config = {
  OWNER_EMAIL: ownerAddress, APP_URL: base, BETA_ALLOWED_EMAILS: '',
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
  assert.ok(response.headers.getSetCookie().some(c => c.startsWith('__Host-ww4session=;') && c.endsWith('Max-Age=0')))
  assert.ok(response.headers.getSetCookie().some(c => c.startsWith('__Host-ww3session=;') && c.endsWith('Max-Age=0')))
  assert.ok(response.headers.getSetCookie().some(c => c.startsWith('__Host-ww3gmail=;') && c.endsWith('Max-Age=0')))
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

test('Owner sign-in requires verified email, PKCE and state, then returns only an expiring secure cookie', async t => {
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
  const session = done.headers.getSetCookie().find(c => c.startsWith('__Host-ww4session='))
  assert.match(session, /Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000/)
  assert.doesNotMatch(session, /mock-access|account@|private-test-value/)
  const cookie = session.split(';')[0]
  assert.deepEqual(owner(request(cookie)), { id: ownerId(), email: ownerAddress })
  assert.match(ownerId(), /^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  assert.throws(() => owner(request(cookie + 'x')), { status: 401 })
  assert.throws(() => owner(request(a.cookie.replace('ww3login', 'ww4session'))), { status: 401 })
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
    assert.doesNotMatch(result.headers.get('Set-Cookie'), /ww[34]session/)
  }
})

test('Logout requires a same-origin POST and clears all login cookies', async t => {
  setup(t)
  const logout = headers => login(new Request(base + '/api/login', { method: 'POST', headers }))
  assert.equal((await logout({})).status, 403)
  assert.equal((await logout({ Origin: 'https://other.example' })).status, 403)
  const result = await logout({ Origin: base })
  assert.equal(result.status, 200)
  assert.equal(result.headers.getSetCookie().length, 4)
  assert.ok(result.headers.getSetCookie().every(c => c.endsWith('Max-Age=0')))
})

test('Invite-only beta creates separate signed identities and rejects revoked or tampered sessions', async t => {
  setup(t)
  const first = 'friend@example.org', second = 'another@example.org'
  process.env.BETA_ALLOWED_EMAILS = ' ' + first.toUpperCase() + ', ' + first + ',,invalid,' + ownerAddress + ',' + second
  assert.deepEqual(allowedUsers().map(user => user.email), [ownerAddress, first, second])
  assert.equal(userId(ownerAddress), ownerId())
  assert.notEqual(userId(first), ownerId())
  assert.notEqual(userId(first), userId(second))
  assert.equal(userId(first.toUpperCase()), userId(first))
  const profile = { email: first.toUpperCase(), email_verified: true }
  provider(t, profile)
  const signIn = async () => {
    const response = await finishLogin((await start()).callback)
    assert.equal(response.headers.get('Location'), base + '/')
    return response.headers.getSetCookie().find(c => c.startsWith('__Host-ww4session=')).split(';')[0]
  }
  const a = await signIn()
  profile.email = second
  const b = await signIn()
  assert.deepEqual(owner(request(a)), { id: userId(first), email: first })
  assert.deepEqual(owner(request(b)), { id: userId(second), email: second })
  const tampered = a.replace(Buffer.from(first).toString('base64url'), Buffer.from(ownerAddress).toString('base64url'))
  assert.throws(() => owner(request(tampered)), { status: 401 })
  process.env.BETA_ALLOWED_EMAILS = second
  assert.throws(() => owner(request(a)), { status: 401 })
  assert.deepEqual(owner(request(b)), { id: userId(second), email: second })
  profile.email = first
  const revoked = await finishLogin((await start()).callback)
  assert.equal(revoked.headers.get('Location'), base + '/?login=error')
  assert.doesNotMatch(revoked.headers.get('Set-Cookie'), /ww[34]session/)
  profile.email = second
  profile.email_verified = false
  const unverified = await finishLogin((await start()).callback)
  assert.equal(unverified.headers.get('Location'), base + '/?login=error')
  assert.doesNotMatch(unverified.headers.get('Set-Cookie'), /ww[34]session/)
})

test('Legacy signed owner cookie retains the original workspace identity, never a guest identity', t => {
  setup(t)
  process.env.BETA_ALLOWED_EMAILS = 'friend@example.org'
  const nonce = Buffer.alloc(32, 4).toString('base64url')
  const text = (Math.floor(Date.now() / 1000) + 60) + '.' + nonce
  const key = hkdfSync('sha256', Buffer.from(config.TOKEN_ENCRYPTION_KEY, 'base64'), 'wealthwise-private-v1', 'cookie:__Host-ww3session', 32)
  const signature = createHmac('sha256', key).update(base + '\0' + ownerId() + '\0' + text).digest('base64url')
  const legacy = '__Host-ww3session=' + text + '.' + signature
  assert.deepEqual(owner(request(legacy)), { id: ownerId(), email: ownerAddress })
})

test('Multi-user sessions cannot authenticate to legacy owner-only deployments', async t => {
  setup(t)
  const email = 'friend@example.org'
  process.env.BETA_ALLOWED_EMAILS = email
  provider(t, { email, email_verified: true })
  const done = await finishLogin((await start()).callback)
  const guest = done.headers.getSetCookie().find(c => c.startsWith('__Host-ww4session=')).split(';')[0]
  const oldKey = hkdfSync('sha256', Buffer.from(config.TOKEN_ENCRYPTION_KEY, 'base64'), 'wealthwise-private-v1', 'cookie:__Host-ww3session', 32)
  const legacySign = text => createHmac('sha256', oldKey).update(base + '\0' + ownerId() + '\0' + text).digest('base64url')
  const value = guest.slice('__Host-ww4session='.length)
  const text = value.slice(0, value.lastIndexOf('.'))
  const supplied = value.slice(value.lastIndexOf('.') + 1)
  // Older deployments derive the HMAC using the old cookie name. Even if
  // somebody renames the new cookie, its signature must not verify there.
  assert.notEqual(supplied, legacySign(text))
  assert.throws(() => owner(request(guest.replace('ww4session', 'ww3session'))), { status: 401 })
  // Even a valid old-key v2 payload is rejected by the tightened legacy path.
  assert.throws(() => owner(request('__Host-ww3session=' + text + '.' + legacySign(text))), { status: 401 })

  const legacyText = (Math.floor(Date.now() / 1000) + 60) + '.' + Buffer.alloc(32, 5).toString('base64url')
  const legacy = '__Host-ww3session=' + legacyText + '.' + legacySign(legacyText)
  assert.deepEqual(owner(request(legacy + '; ' + guest)), { id: userId(email), email })
  assert.throws(() => owner(request(legacy + '; ' + guest + 'x')), { status: 401 })
  process.env.BETA_ALLOWED_EMAILS = ''
  assert.throws(() => owner(request(guest + '; ' + legacy)), { status: 401 })
})
