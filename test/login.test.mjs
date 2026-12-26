import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac, hkdfSync } from 'node:crypto'
import { mockStore } from './storage-mock.mjs'
import { owner, ownerId, publicUserId, finishLogin } from '../server/login.mjs'
import login from '../netlify/functions/login.mjs'

const base = 'https://private.example'
const ownerAddress = 'account@example.com'
const config = {
  OWNER_EMAIL: ownerAddress, APP_URL: base, BETA_ALLOWED_EMAILS: '', BETA_SELF_REGISTRATION: 'true', OWNER_GOOGLE_SUB: 'owner-sub',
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

async function start(query = '') {
  const response = await login(new Request(base + '/api/login' + query))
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
  assert.ok(response.headers.getSetCookie().some(c => c.startsWith('__Host-ww5session=;') && c.endsWith('Max-Age=0')))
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
  const codes = provider(t, { email: ownerAddress.toUpperCase(), email_verified: true, sub: 'owner-sub' })
  const a = await start()
  const b = await start()
  assert.equal((await callback(new Request(a.callback.url, { headers: { Cookie: b.cookie } })))
    .headers.get('Location'), base + '/?login=error')
  assert.equal(codes.length, 0)
  const done = await callback(a.callback)
  assert.equal(done.headers.get('Location'), base + '/')
  assert.equal(codes[0], a.params.get('code_challenge'))
  const session = done.headers.getSetCookie().find(c => c.startsWith('__Host-ww5session='))
  assert.match(session, /Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000/)
  assert.doesNotMatch(session, /mock-access|account@|private-test-value/)
  const cookie = session.split(';')[0]
  assert.deepEqual(owner(request(cookie)), { id: ownerId(), email: ownerAddress })
  assert.match(ownerId(), /^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  assert.throws(() => owner(request(cookie + 'x')), { status: 401 })
  assert.throws(() => owner(request(a.cookie.replace('ww3login', 'ww5session'))), { status: 401 })
  process.env.OWNER_EMAIL = 'different@example.org'
  assert.throws(() => owner(request(cookie)), { status: 401 })
  process.env.OWNER_EMAIL = ownerAddress
  const future = Date.now() + 31 * 86400000
  t.mock.method(Date, 'now', () => future)
  assert.throws(() => owner(request(cookie)), { status: 401 })
})

test('An authenticated shortcut returns only to the signed, allowlisted blank-form action', async t => {
  setup(t)
  const codes = provider(t, { email: ownerAddress, email_verified: true, sub: 'owner-sub' })
  for (const action of ['income', 'expense', 'sms', 'image', 'entry', 'assets']) {
    const pending = await start('?action=' + action)
    assert.equal(pending.params.has('action'), false, 'Do not send the shortcut to the provider')
    const callback = new Request(pending.callback.url + '&action=expense', { headers: { Cookie: pending.cookie } })
    const done = await finishLogin(callback)
    assert.equal(done.headers.get('Location'), base + '/?action=' + action)
    assert.equal(codes.at(-1), pending.params.get('code_challenge'))
    assert.ok(done.headers.getSetCookie().some(c => c.startsWith('__Host-ww5session=')))
  }
  for (const query of [
    '', '?action=unknown', '?action=INCOME', '?action=income&action=expense',
    '?action=income&action=income', '?action=https%3A%2F%2Fevil.example',
    '?action=%2F%2Fevil.example', '?action=income%0D%0ALocation%3Aevil.example',
    '?next=https%3A%2F%2Fevil.example'
  ]) {
    const pending = await start(query)
    const done = await finishLogin(new Request(pending.callback.url + '&action=income', { headers: { Cookie: pending.cookie } }))
    assert.equal(done.headers.get('Location'), base + '/')
  }
})

test('Shortcut authentication fails closed for tampered and mismatched login cookies', async t => {
  setup(t)
  const codes = provider(t, { email: ownerAddress, email_verified: true, sub: 'owner-sub' })
  const income = await start('?action=income')
  const expense = await start('?action=expense')
  for (const cookie of [income.cookie.replace('.income.', '.expense.'), expense.cookie]) {
    const rejected = await finishLogin(new Request(income.callback.url, { headers: { Cookie: cookie } }))
    assert.equal(rejected.headers.get('Location'), base + '/?login=error')
    assert.doesNotMatch(rejected.headers.get('Set-Cookie'), /ww[345]session/)
  }
  assert.equal(codes.length, 0)
})

test('Unverified, invalid, or mismatched pinned Google owner identities cannot start sessions', async t => {
  setup(t)
  const profile = { email: 'other@example.org', email_verified: false, sub: 'other-sub' }
  provider(t, profile)
  for (const values of [
    profile,
    { email: ownerAddress, email_verified: false, sub: 'owner-sub' },
    { email_verified: 'false' },
    { email_verified: true, sub: 'wrong-owner-sub' },
    { email_verified: true, sub: undefined },
    { email: 'friend@example.org', email_verified: true, sub: 'spaces forbidden' },
    { email: 'not-an-email', sub: 'friend-sub' }
  ]) {
    Object.assign(profile, values)
    const result = await finishLogin((await start()).callback)
    assert.equal(result.headers.get('Location'), base + '/?login=error')
    assert.doesNotMatch(result.headers.get('Set-Cookie'), /ww[345]session/)
  }
})

test('Logout requires a same-origin POST and clears all login cookies', async t => {
  setup(t)
  const logout = headers => login(new Request(base + '/api/login', { method: 'POST', headers }))
  assert.equal((await logout({})).status, 403)
  assert.equal((await logout({ Origin: 'https://other.example' })).status, 403)
  const result = await logout({ Origin: base })
  assert.equal(result.status, 200)
  assert.equal(result.headers.getSetCookie().length, 5)
  assert.ok(result.headers.getSetCookie().every(c => c.endsWith('Max-Age=0')))
})

test('Self-registration creates separate stable Google-sub identities without a predefined email list', async t => {
  setup(t)
  delete process.env.BETA_SELF_REGISTRATION
  const first = 'friend@example.org', second = 'another@example.org'
  assert.notEqual(publicUserId('friend-sub'), ownerId())
  assert.notEqual(publicUserId('friend-sub'), publicUserId('different-sub'))
  assert.throws(() => publicUserId('bad subject!'), { status: 401 })
  const profile = { email: first.toUpperCase(), email_verified: true, sub: 'friend-sub' }
  provider(t, profile)
  const signIn = async () => {
    const response = await finishLogin((await start()).callback)
    assert.equal(response.headers.get('Location'), base + '/')
    return response.headers.getSetCookie().find(c => c.startsWith('__Host-ww5session=')).split(';')[0]
  }
  const a = await signIn()
  profile.email = second
  const changedEmail = await signIn()
  assert.deepEqual(owner(request(changedEmail)), { id: publicUserId('friend-sub'), email: second })
  profile.sub = 'different-sub'
  const b = await signIn()
  assert.deepEqual(owner(request(a)), { id: publicUserId('friend-sub'), email: first })
  assert.deepEqual(owner(request(b)), { id: publicUserId('different-sub'), email: second })
  const tamperedEmail = a.replace(Buffer.from(first).toString('base64url'), Buffer.from(ownerAddress).toString('base64url'))
  assert.throws(() => owner(request(tamperedEmail)), { status: 401 })
  const tamperedSub = a.replace('.friend-sub.', '.different-sub.')
  assert.throws(() => owner(request(tamperedSub)), { status: 401 })
  assert.throws(() => owner(request(a + '; ' + b)), { status: 401 })
  process.env.BETA_SELF_REGISTRATION = 'false'
  assert.throws(() => owner(request(a)), { status: 401 })
  assert.throws(() => owner(request(b)), { status: 401 })
  process.env.BETA_ALLOWED_EMAILS = second
  assert.deepEqual(owner(request(b)), { id: publicUserId('different-sub'), email: second })
  profile.email = first
  const revoked = await finishLogin((await start()).callback)
  assert.equal(revoked.headers.get('Location'), base + '/?login=error')
  assert.doesNotMatch(revoked.headers.get('Set-Cookie'), /ww[345]session/)
})

function legacyCookie(name, payload) {
  const text = (Math.floor(Date.now() / 1000) + 60) + '.' + payload
  const key = hkdfSync('sha256', Buffer.from(config.TOKEN_ENCRYPTION_KEY, 'base64'), 'wealthwise-private-v1', 'cookie:' + name, 32)
  const signature = createHmac('sha256', key).update(base + '\0' + ownerId() + '\0' + text).digest('base64url')
  return name + '=' + text + '.' + signature
}

test('Legacy signed owner cookies retain the original workspace identity, never a guest identity', t => {
  setup(t)
  const nonce = Buffer.alloc(32, 4).toString('base64url')
  const legacy = legacyCookie('__Host-ww3session', nonce)
  const betaOwner = legacyCookie('__Host-ww4session', 'v2.' + Buffer.from(ownerAddress).toString('base64url') + '.' + nonce)
  const betaGuest = legacyCookie('__Host-ww4session', 'v2.' + Buffer.from('friend@example.org').toString('base64url') + '.' + nonce)
  assert.deepEqual(owner(request(legacy)), { id: ownerId(), email: ownerAddress })
  assert.deepEqual(owner(request(betaOwner)), { id: ownerId(), email: ownerAddress })
  assert.throws(() => owner(request(betaGuest)), { status: 401 })
  assert.throws(() => owner(request(legacy + '; ' + betaGuest)), { status: 401 })
})

test('Public sessions cannot authenticate to prior owner-only or invite-only deployments', async t => {
  setup(t)
  const email = 'friend@example.org'
  provider(t, { email, email_verified: true, sub: 'friend-sub' })
  const done = await finishLogin((await start()).callback)
  const guest = done.headers.getSetCookie().find(c => c.startsWith('__Host-ww5session=')).split(';')[0]
  const value = guest.slice('__Host-ww5session='.length)
  const text = value.slice(0, value.lastIndexOf('.'))
  const supplied = value.slice(value.lastIndexOf('.') + 1)
  for (const name of ['__Host-ww3session', '__Host-ww4session']) {
    const oldKey = hkdfSync('sha256', Buffer.from(config.TOKEN_ENCRYPTION_KEY, 'base64'), 'wealthwise-private-v1', 'cookie:' + name, 32)
    const legacySign = text => createHmac('sha256', oldKey).update(base + '\0' + ownerId() + '\0' + text).digest('base64url')
    assert.notEqual(supplied, legacySign(text))
    assert.throws(() => owner(request(guest.replace('__Host-ww5session', name))), { status: 401 })
    assert.throws(() => owner(request(name + '=' + text + '.' + legacySign(text))), { status: 401 })
  }
  const legacy = legacyCookie('__Host-ww3session', Buffer.alloc(32, 5).toString('base64url'))
  assert.deepEqual(owner(request(legacy + '; ' + guest)), { id: publicUserId('friend-sub'), email })
  assert.throws(() => owner(request(legacy + '; ' + guest + 'x')), { status: 401 })
  process.env.BETA_SELF_REGISTRATION = 'false'
  assert.throws(() => owner(request(guest + '; ' + legacy)), { status: 401 })
})

test('OAuth authorization code replay is rejected by Google before creating another session', async t => {
  setup(t)
  let exchanges = 0
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === 'https://oauth2.googleapis.com/token') {
      if (++exchanges > 1) return Response.json({ error: 'invalid_grant' }, { status: 400 })
      return Response.json({ access_token: 'mock' })
    }
    return Response.json({ email: 'friend@example.org', email_verified: true, sub: 'friend-sub' })
  })
  const startLogin = await start()
  const done = await finishLogin(startLogin.callback)
  assert.equal(done.headers.get('Location'), base + '/')
  const replay = await finishLogin(startLogin.callback)
  assert.equal(replay.headers.get('Location'), base + '/?login=error')
  assert.doesNotMatch(replay.headers.get('Set-Cookie'), /ww[345]session/)
})
