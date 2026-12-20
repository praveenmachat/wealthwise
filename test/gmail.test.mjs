import { mockStore } from './storage-mock.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { selectedSenders, ingest } from '../server/gmail-alerts.mjs'

const conn = {
  auto: true, senders: ['alerts@bank.example'], email: 'user@example.org',
  scan_from: '2026-12-17T00:00:00Z'
}
const text = 'Dear Customer, Your Card XXXX1234 has been used for AED 145.50 at CARREFOUR on 20-DEC-2026. Available limit is AED 1,000.00. If this transaction was not performed by you, please call us immediately.'
const part = (value, mimeType = 'text/plain') => ({ mimeType, body: { data: Buffer.from(value).toString('base64url') } })
function message(id = '1', content = part(text)) {
  return { id, internalDate: String(Date.parse('2026-12-20T12:00:00Z')), payload: {
    headers: [
      { name: 'From', value: 'Bank <alerts@bank.example>' },
      { name: 'Authentication-Results', value: 'mx.google.com; dkim=pass header.i=@bank.example; dmarc=pass (p=reject) header.from=bank.example' }
    ], ...content
  } }
}
function workspace() {
  return { assets: [{ id: 'first', kind: 'Bank', last4: '1234', currency: 'AED', value: 186 }],
    transactions: [], reviews: [], processed: [] }
}

test('Gmail sender filters are exact email addresses with a bounded count', () => {
  assert.deepEqual(selectedSenders(['ALERTS@BANK.EXAMPLE', 'alerts@bank.example ']), conn.senders)
  for (const invalid of [[], ['bank.com'], ['alerts@bank.com OR in:anywhere'], ['*'], ['foo@bar.test\nfrom:foo@test.org'], Array(11).fill('a@b.com')])
    assert.equal(selectedSenders(invalid), null)
})

test('Gmail auto-posts a verified purchase once and routes cross-source duplicates to review', () => {
  const data = workspace()
  assert.equal(ingest(data, conn, message()), 'posted')
  const posted = data.transactions[0]
  assert.deepEqual({ ...posted, id: '' }, { id: '', type: 'expense', source: 'gmail', assetId: 'first',
    currency: 'AED', amount: 145.5, category: 'Groceries', date: '2026-12-20', title: 'CARREFOUR' })
  assert.equal(ingest(data, conn, message()), 'skipped')
  posted.source = 'sms'
  assert.equal(ingest(data, conn, message('2')), 'review')
  assert.match(data.reviews[0].warnings.join(' '), /duplicate/)
  assert.equal(data.transactions.length, 1)
  assert.equal(data.processed.length, 2)
  assert.doesNotMatch(JSON.stringify(data), /Dear Customer|alerts@|bank\.example|credit limit/i)
})

test('Gmail skips old messages, mismatched senders, forged authentication and attachments', () => {
  for (const mutate of [
    m => { m.internalDate = '1' },
    m => { m.payload.headers[0].value = 'other@bank.example' },
    m => { m.payload.headers.push(m.payload.headers[0]) },
    m => { m.payload.headers.push({ name: 'Subject', value: 'Purchase declined' }) },
    m => { m.payload.headers[1].value = m.payload.headers[1].value.replace('dkim=pass', 'dkim=fail') },
    m => { m.payload.headers.unshift({ name: 'Authentication-Results', value: 'mx.google.com; dmarc=fail' }) },
    m => { m.payload.headers[1].value = m.payload.headers[1].value.replace('@bank.', '@other.') },
    m => { m.payload.filename = 'statement.txt' },
    m => { m.payload.body = part('Your OTP is 123456. AED 30 spent at Shop on 20/12/2026').body }
  ]) {
    const m = message(), data = workspace()
    mutate(m)
    assert.equal(ingest(data, conn, m), 'skipped')
    assert.equal(data.transactions.length + data.reviews.length, 0)
  }
})

test('HTML-only Gmail messages support review-only mode without storing script content', () => {
  const data = workspace()
  const html = '<html><body><script>alert("AED 200")</script><p>' + text + '</p></body></html>'
  assert.equal(ingest(data, { ...conn, auto: false }, message('m', {
    mimeType: 'multipart/mixed', parts: [part(html, 'text/html'), { ...part('AED 1'), filename: 'other.txt' }]
  })), 'review')
  assert.equal(data.reviews[0].amount, 145.5)
  assert.equal(data.transactions.length, 0)
})

test('Gmail treats historical summaries as uncertain even when the body contains a purchase', () => {
  const data = workspace(), mail = message()
  mail.payload.headers.push({ name: 'Subject', value: 'Recent spending summary' })
  assert.equal(ingest(data, conn, mail), 'review')
  assert.equal(data.transactions.length, 0)
})

test('Gmail checks salary credits and opening balances before auto-posting', () => {
  const data = workspace()
  data.transactions.push({ assetId: 'first', type: 'expense', date: '2026-12-21', amount: 20, currency: 'AED' })
  const salary = 'Salary amount of AED 1,000 credited to your account XX1234 on 20-DEC-2026. Available balance is AED '
  assert.equal(ingest(data, conn, message('salary', part(salary + '1,186.00'))), 'posted')
  assert.equal(data.transactions[0].type, 'income')
  assert.equal(ingest(data, conn, message('problem', part(salary + '2,198.95'))), 'review')
  assert.match(data.reviews[0].warnings.join(' '), /balance/)
})

test('Gmail OAuth, scan, retry and disconnect use one-time state and keep tokens server-side', async t => {
  mockStore()
  const { ownerId } = await import('../server/login.mjs')
  const { getConnection, load, patchConnection } = await import('../server/storage.mjs')
  const { begin, finish, status, sync, disconnect } = await import('../server/gmail.mjs')
  const { createHash } = await import('node:crypto')
  const config = {
    APP_URL: 'https://app.example', OWNER_EMAIL: conn.email,
    GOOGLE_CLIENT_ID: 'mock', GOOGLE_CLIENT_SECRET: 'mock',
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64')
  }
  const previous = Object.fromEntries(Object.keys(config).map(k => [k, process.env[k]]))
  Object.assign(process.env, config)
  t.after(() => {
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })
  let revoked, query, challenge, downloads = 0, profile = conn.email
  const id = ownerId(), initial = await load(id)
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const res = Response.json.bind(Response)
    const { pathname, searchParams } = new URL(url)
    if (pathname === '/token') {
      if (options.body.get('grant_type') === 'authorization_code')
        challenge = createHash('sha256').update(options.body.get('code_verifier')).digest('base64url')
      else assert.equal(options.body.get('refresh_token'), 'mock-refresh-token')
      return res({ refresh_token: 'mock-refresh-token', access_token: 'mock-access',
        scope: 'https://www.googleapis.com/auth/gmail.readonly' })
    }
    if (pathname === '/revoke') {
      revoked = options.body.get('token')
      return res({})
    }
    if (pathname.endsWith('/profile')) return res({ emailAddress: profile })
    if (pathname.endsWith('/messages')) {
      query = searchParams.get('q')
      return res({ messages: [{ id: '1' }] })
    }
    if (pathname.endsWith('/messages/1')) {
      downloads++
      return res(message())
    }
    assert.fail('Unexpected request')
  })
  const other = await begin(id, conn)
  profile = 'someoneelse@example.org'
  await assert.rejects(finish('code', other.state, other.state), /owner Gmail/)
  assert.equal((await status(id)).connected, false)
  profile = conn.email
  const { state, url } = await begin(id, conn)
  const params = new URL(url).searchParams
  assert.equal(params.get('redirect_uri'), config.APP_URL + '/api/gmail/callback')
  assert.equal(params.get('access_type'), 'offline')
  await assert.rejects(finish('code', state, 'wrong-cookie'), /expired/)
  await finish('code', state, state)
  assert.equal(challenge, params.get('code_challenge'))
  await assert.rejects(finish('code', state, state), /expired/)
  const connection = await getConnection(id)
  assert.notEqual(connection.encrypted_token, 'mock-refresh-token')
  assert.doesNotMatch(JSON.stringify(await status(id)), /token/)
  await patchConnection(id, { scan_from: conn.scan_from }, 'free')
  await sync(id)
  assert.match(query, /^\{from:alerts@bank\.example\} after:\d+ before:\d+$/)
  await sync(id)
  assert.equal(downloads, 1)
  const row = await load(id)
  assert.equal(row.data.transactions.length, 1)
  assert.equal(row.revision, initial.revision + 1)
  assert.equal((await disconnect(id)).connected, false)
  assert.equal(revoked, 'mock-refresh-token')
})

test('The browser endpoint refuses unauthenticated Gmail actions', async t => {
  const previous = process.env.APP_URL
  process.env.APP_URL = 'https://app.example'
  t.after(() => { if (previous === undefined) delete process.env.APP_URL; else process.env.APP_URL = previous })
  const { default: handler } = await import('../netlify/functions/gmail.mjs')
  const response = await handler(new Request('https://app.example/api/gmail', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.example' },
    body: JSON.stringify({ action: 'sync', userId: 'other' })
  }))
  assert.equal(response.status, 401)
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
})

test('verified debit card purchases link to the associated bank account',()=>{
 const data=workspace()
 data.assets[0].last4='5678'
 data.assets[0].debitLast4='1234'
 assert.equal(ingest(data,conn,message()),'posted')
 assert.equal(data.transactions[0].assetId,'first')
})
