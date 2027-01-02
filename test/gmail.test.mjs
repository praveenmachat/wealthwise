import { mockStore } from './storage-mock.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { selectedSenders, ingest } from '../server/gmail-alerts.mjs'
import { randomUUID } from 'node:crypto'
import { apply, balance, emptyState } from '../web/ledger.mjs'
import { parseAlert } from '../web/parse.mjs'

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

// Deliberately no EMI/loan wording: ordinary bank purchases must still be
// caught when their account, amount and nearby date match a confirmed EMI.
const emiConnection={...conn,scan_from:'2025-01-01T00:00:00Z'}
function emiMessage(id,date='2025-01-20',last4='1234',amount='145.50'){
  const day=date.slice(-2)+'-JAN-2025'
  const body='Dear Customer, Your Card XXXX'+last4+' has been used for AED '+amount+' at FINANCE COMPANY on '+day+'.'
  const mail=message(id,part(body))
  mail.internalDate=String(Date.parse(date+'T12:00:00Z'))
  const parsed=parseAlert(body,{source:'gmail',today:date})
  assert.equal(parsed.confidence,'high')
  return mail
}
function emiWorkspace(){
  const bank={id:randomUUID(),kind:'Bank',last4:'1234',currency:'AED',name:'Bank',value:1000}
  const other={...bank,id:randomUUID(),last4:'5678',name:'Other bank'}
  const loan={id:randomUUID(),kind:'Loan',currency:'AED',name:'Personal loan',value:1000,
    emi:{day:20,left:5,due:'2025-01-20',amount:145.5}}
  return {bank,other,loan,data:{...emptyState(),assets:[bank,other,loan]}}
}
function applyEmi(data,bank,loan,transactionId,extra={}){
  return apply(data,{op:'emi',id:loan.id,due:loan.emi.due,value:900,
    payment:{transactionId,account:bank.id,date:loan.emi.due,amount:145.5,existing:false,...extra}})
}
test('verified generic Gmail debits matching a booked EMI stay in review instead of posting a second bank expense',()=>{
  const {bank,other,loan,data:base}=emiWorkspace(),transactionId=randomUUID()
  let data=applyEmi(base,bank,loan,transactionId)
  assert.equal(data.transactions.length,1)
  assert.equal(balance(data,bank),854.5)
  assert.equal(data.transactions[0].emiLoanId,loan.id)

  const same=emiMessage('same-date'),
    nearby=emiMessage('nearby-date','2025-01-21'),
    unidentified=emiMessage('unknown-account','2025-01-22','9999')
  for(const mail of [same,nearby,unidentified]){
    assert.equal(ingest(data,emiConnection,mail),'review')
    assert.match(data.reviews[0].warnings.join(' '),/EMI/i)
    assert.equal(data.transactions.length,1)
    assert.equal(balance(data,bank),854.5)
    assert.equal(data.assets.find(a=>a.id===loan.id).value,900)
    assert.equal(ingest(data,emiConnection,mail),'skipped')
  }
  assert.equal(data.reviews.length,3)
  assert.equal(data.processed.length,3)
  const original=structuredClone(data.transactions[0]),processed=[...data.processed]
  const review=data.reviews.find(r=>r.date==='2025-01-20')
  const imported={id:randomUUID(),title:review.title,category:review.category,type:review.type,amount:review.amount,
    date:review.date,currency:review.currency,assetId:review.assetId,source:'gmail'}
  assert.throws(()=>apply(data,{op:'transaction',item:imported,reviewId:review.id,confirmed:true}),/EMI/i)
  assert.equal(data.reviews.length,3)
  data=apply(data,{op:'dismiss',id:review.id})
  assert.equal(data.reviews.length,2)
  assert.deepEqual(data.transactions,[original])
  assert.deepEqual(data.processed,processed)
  assert.equal(ingest(data,emiConnection,same),'skipped')
  // A different identifiable bank account, different amount or date outside
  // the EMI window must not be mistaken for this repayment.
  for(const mail of [emiMessage('other-account','2025-01-23','5678'),
    emiMessage('different-amount','2025-01-24','1234','120.75'),
    emiMessage('outside-window','2025-01-28')]){
    assert.equal(ingest(data,emiConnection,mail),'posted')
  }
  assert.equal(data.transactions.length,4)
  assert.equal(balance(data,other),854.5)
})

test('an existing auto-posted Gmail debit can be reused when the EMI is confirmed',()=>{
  const {bank,loan,data}=emiWorkspace()
  assert.equal(ingest(data,emiConnection,emiMessage('payment-before-confirmation')),'posted')
  const original=structuredClone(data.transactions[0])
  const updated=applyEmi(data,bank,loan,original.id,{existing:true})
  assert.equal(updated.transactions.length,1)
  for(const key of ['id','title','source','amount','date','assetId','currency','type']){
    assert.equal(updated.transactions[0][key],original[key])
  }
  assert.equal(updated.transactions[0].emiLoanId,loan.id)
  assert.equal(updated.transactions[0].emiDue,loan.emi.due)
  assert.equal(balance(updated,bank),854.5)
  assert.equal(updated.assets.find(a=>a.id===loan.id).emi.history.at(-1).transactionId,original.id)
  assert.deepEqual(updated.processed,data.processed)
})

test('confirming an EMI using a pending Gmail alert consumes it exactly once',()=>{
  const {bank,loan,data}=emiWorkspace(),mail=emiMessage('review-before-confirmation')
  assert.equal(ingest(data,{...emiConnection,auto:false},mail),'review')
  assert.equal(data.transactions.length,0)
  const review=data.reviews[0],transactionId=randomUUID()
  const updated=applyEmi(data,bank,loan,transactionId,{reviewId:review.id})
  assert.equal(updated.reviews.length,0)
  assert.equal(updated.transactions.length,1)
  assert.equal(updated.transactions[0].source,'gmail')
  assert.equal(updated.transactions[0].emiLoanId,loan.id)
  assert.equal(updated.transactions[0].id,transactionId)
  assert.equal(balance(updated,bank),854.5)
  assert.deepEqual(updated.processed,data.processed)
  assert.equal(ingest(updated,emiConnection,mail),'skipped')
  assert.equal(updated.transactions.length,1)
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
  const { ownerId, publicUserId } = await import('../server/login.mjs')
  const { getConnection, load, patchConnection } = await import('../server/storage.mjs')
  const { begin, finish, status, sync, disconnect, historical, configure } = await import('../server/gmail.mjs')
  const { default: scheduled } = await import('../netlify/functions/gmail-scan.mjs')
  const { createHash } = await import('node:crypto')
  const config = {
    APP_URL: 'https://app.example', OWNER_EMAIL: conn.email,
    BETA_ALLOWED_EMAILS: '', BANK_SENDERS: 'alerts@owner.example',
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
  let revoked, query, challenge, downloads = 0, profile = conn.email, subject = 'beta-subject'
  let refreshError, attempts = 0, catchUp = false
  const id = ownerId(), initial = await load(id)
  const betaId = publicUserId('beta-subject'), otherBetaId = publicUserId('other-beta-subject')
  const own = { id, email: conn.email }, betaUser = { id: betaId, email: 'beta@example.org' },
    otherBetaUser = { id: otherBetaId, email: 'other-beta@example.org' }
  const ownDefaults = await status(own)
  assert.deepEqual(ownDefaults.senders, ['alerts@owner.example'])
  assert.equal(ownDefaults.automaticScans, true)
  assert.deepEqual((await status(betaUser)).senders, [])
  assert.equal((await status(betaUser)).automaticScans, false)
  await assert.rejects(begin(null, conn), /sign in/)
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const res = Response.json.bind(Response)
    const { pathname, searchParams } = new URL(url)
    if (pathname === '/token') {
      if (options.body.get('grant_type') === 'authorization_code')
        challenge = createHash('sha256').update(options.body.get('code_verifier')).digest('base64url')
      else {
        assert.equal(options.body.get('refresh_token'), 'mock-refresh-token')
        attempts++
        if (refreshError) return res({ error: refreshError, error_description: 'private provider detail' },
          { status: refreshError === 'invalid_grant' ? 400 : 503 })
      }
      return res({ refresh_token: 'mock-refresh-token', access_token: 'mock-access',
        scope: 'https://www.googleapis.com/auth/gmail.readonly' })
    }
    if (pathname === '/revoke') {
      revoked = options.body.get('token')
      return res({})
    }
    if (pathname === '/v1/userinfo') return res({ email: profile, email_verified: true, sub: subject })
    if (pathname.endsWith('/profile')) return res({ emailAddress: profile })
    if (pathname.endsWith('/messages')) {
      query = searchParams.get('q')
      if (catchUp) return res({ messages: [{ id: '1' }, { id: 'missed' }] })
      return res({ messages: [{ id: searchParams.get('maxResults')==='200'?'past':'1' }] })
    }
    if (pathname.endsWith('/messages/missed')) {
      downloads++
      return res({ ...message('missed'), internalDate: String(Date.now() - 3600000) })
    }
    if (pathname.endsWith('/messages/past')) {
      const past=message('past')
      past.internalDate=String(Date.now()-86400000)
      return res(past)
    }
    if (pathname.endsWith('/messages/1')) {
      downloads++
      const mail = message()
      if (profile === 'beta@example.org') {
        mail.payload.headers[0].value = 'Bank <alerts@beta-bank.example>'
        mail.payload.headers[1].value = mail.payload.headers[1].value.replaceAll('@bank.example', '@beta-bank.example').replace('header.from=bank.example', 'header.from=beta-bank.example')
      }
      return res(mail)
    }
    assert.fail('Unexpected request')
  })
  const other = await begin(own, conn)
  profile = 'someoneelse@example.org'
  await assert.rejects(finish('code', other.state, other.state, own), /account used to sign in/)
  assert.equal((await status(own)).connected, false)
  profile = conn.email
  const { state, url } = await begin(own, conn)
  const params = new URL(url).searchParams
  assert.equal(params.get('redirect_uri'), config.APP_URL + '/api/gmail/callback')
  assert.equal(params.get('access_type'), 'offline')
  await assert.rejects(finish('code', state, 'wrong-cookie', own), /expired/)
  await finish('code', state, state, own)
  assert.equal(challenge, params.get('code_challenge'))
  await assert.rejects(finish('code', state, state, own), /expired/)
  const connection = await getConnection(id)
  assert.notEqual(connection.encrypted_token, 'mock-refresh-token')
  assert.doesNotMatch(JSON.stringify(await status(own)), /token/)
  await patchConnection(id, { scan_from: conn.scan_from }, 'free')
  await sync(own)
  assert.match(query, /^\{from:alerts@bank\.example\} after:\d+ before:\d+$/)
  await sync(own)
  assert.equal(downloads, 1)
  const row = await load(id)
  assert.equal(row.data.transactions.length, 0)
  assert.equal(row.data.reviews.length,1)
  assert.match(row.data.reviews[0].warnings.join(' '),/account not identified/i)
  assert.equal(row.revision, initial.revision + 1)

  // A different signed-in account cannot redeem the beta account's OAuth
  // state. The correct account can still complete the pending authorization.
  const betaSettings = { ...conn, senders: ['alerts@beta-bank.example'] }
  const beta = await begin(betaUser, betaSettings)
  await assert.rejects(finish('code', beta.state, beta.state, own), /expired/)
  await assert.rejects(finish('code', beta.state, beta.state, otherBetaUser), /expired/)
  profile = 'beta@example.org'
  // A mailbox with the right email but a different stable Google subject
  // must never attach to this workspace, even after email reassignment.
  subject = 'someone-else'
  assert.equal(new URL(beta.url).searchParams.get('scope'), 'openid email https://www.googleapis.com/auth/gmail.readonly')
  await assert.rejects(finish('code', beta.state, beta.state, betaUser), /account used to sign in/)
  assert.equal((await status(betaUser)).connected, false)
  const retry = await begin(betaUser, betaSettings)
  subject = 'beta-subject'
  await finish('code', retry.state, retry.state, betaUser)
  assert.deepEqual((await status(betaUser)).senders, betaSettings.senders)
  assert.equal((await status(betaUser)).email, profile)
  assert.equal((await status(own)).email, conn.email)
  assert.deepEqual((await status(own)).senders, conn.senders)
  assert.equal((await status(otherBetaUser)).connected, false)
  assert.deepEqual((await status(otherBetaUser)).senders, [])
  assert.doesNotMatch(JSON.stringify(await status(betaUser)), /token/)
  assert.notEqual((await getConnection(betaId)).encrypted_token, connection.encrypted_token)

  // Both mailboxes may return a message with the same provider ID. The scan
  // and disconnect remain isolated; no beta ledger or credentials reach the
  // owner or the other invited account.
  const beforeOwner = await load(id)
  await patchConnection(betaId, { scan_from: conn.scan_from }, 'free')
  const beforeBeta = await load(betaId)
  await sync(betaUser)
  assert.match(query, /^\{from:alerts@beta-bank\.example\} after:\d+ before:\d+$/)
  assert.equal(downloads, 2)
  assert.deepEqual(await load(id), beforeOwner)
  const afterBeta = await load(betaId)
  assert.equal(afterBeta.revision, beforeBeta.revision + 1)
  assert.equal(afterBeta.data.transactions.length, 0)
  assert.equal(afterBeta.data.reviews.length, 1)
  assert.equal((await load(otherBetaId)).revision, 1)
  assert.equal((await disconnect(betaUser)).connected, false)
  assert.equal((await status(own)).connected, true)
  const originalCursor=(await getConnection(id)).last_sync
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date(Date.now()-86400000))
  await assert.rejects(historical(own,'1999-02-01'),/90 days/)
  await assert.rejects(historical(own,'2026-02-30'),/90 days/)
  assert.match(await historical(own,day),/^1 alert/)
  assert.match(await historical(own,day),/^0 alerts/)
  assert.equal((await getConnection(id)).last_sync,originalCursor)
  assert.equal((await getConnection(id)).lease_until,null)
  assert.equal((await load(id)).data.reviews.length,2)
  assert.equal((await load(id)).data.transactions.length,0)

  // A temporary Google outage remains retryable. A rejected grant needs
  // consent, without losing the last complete window or leaking details.
  profile = conn.email
  const cursor = new Date(Date.now() - 86400000).toISOString()
  await patchConnection(id, { last_sync: cursor }, 'free')
  refreshError = 'temporarily_unavailable'
  await assert.rejects(sync(own), { status: 502 })
  assert.equal((await status(own)).needsReconnect, false)
  refreshError = 'invalid_grant'
  await assert.rejects(sync(own), { status: 424, message: /Reconnect Gmail/ })
  assert.equal((await status(own)).needsReconnect, true)
  assert.doesNotMatch(JSON.stringify(await status(own)), /private provider detail|invalid_grant/)
  assert.equal((await configure(own, conn)).needsReconnect, true)
  assert.match((await status(own)).lastError, /Reconnect Gmail/)
  const paused = attempts
  await scheduled()
  assert.equal(attempts, paused)
  await assert.rejects(historical(own, day), { status: 424 })
  assert.equal((await getConnection(id)).last_sync, cursor)
  assert.equal((await getConnection(id)).lease_until, null)

  refreshError = null
  const renew = await begin(own, conn)
  await finish('code', renew.state, renew.state, own)
  const renewed = await getConnection(id)
  assert.equal(renewed.scan_from, conn.scan_from)
  assert.equal(renewed.last_sync, cursor)
  assert.equal(renewed.last_error, null)
  assert.equal((await status(own)).needsReconnect, false)
  assert.notEqual(renewed.encrypted_token, connection.encrypted_token)
  const priorDownloads = downloads
  catchUp = true
  await scheduled()
  assert.ok(query.includes('after:' + (Math.floor(Date.parse(cursor) / 1000) - 3601)))
  await sync(own)
  assert.equal(downloads, priorDownloads + 1)
  assert.equal((await load(id)).data.reviews.length, 3)
  assert.equal((await status(own)).lastError, null)
  assert.equal((await disconnect(own)).connected, false)
  assert.equal(revoked, 'mock-refresh-token')
  const fresh = await begin(own, conn)
  await finish('code', fresh.state, fresh.state, own)
  assert.equal((await getConnection(id)).last_sync, null)
  assert.ok(Date.parse((await getConnection(id)).scan_from) > Date.parse(cursor))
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

test('Gmail browser callback binds the OAuth state to the active public login', async t => {
  mockStore()
  const origin = 'https://app.example'
  const owner = 'owner@example.org', friend = 'friend@example.org'
  const settings = {
    APP_URL: origin, OWNER_EMAIL: owner, BETA_ALLOWED_EMAILS: '',
    GOOGLE_CLIENT_ID: 'mock-client', GOOGLE_CLIENT_SECRET: 'mock-secret',
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 2).toString('base64')
  }
  const prior = globalThis.Netlify
  globalThis.Netlify = { env: { get: k => settings[k] } }
  t.after(() => {
    if (prior === undefined) delete globalThis.Netlify
    else globalThis.Netlify = prior
  })
  const { default: login } = await import('../netlify/functions/login.mjs')
  const { default: callback } = await import('../netlify/functions/gmail-callback.mjs')
  const { default: gmail } = await import('../netlify/functions/gmail.mjs')
  const { ownerId, publicUserId } = await import('../server/login.mjs')
  const friendId = publicUserId('friend-subject')
  const { getConnection } = await import('../server/storage.mjs')
  let profile = owner
  t.mock.method(globalThis, 'fetch', async url => {
    const { pathname } = new URL(url)
    if (pathname === '/token') return Response.json({
      access_token: 'mock-access', refresh_token: 'mock-refresh',
      scope: 'https://www.googleapis.com/auth/gmail.readonly'
    })
    if (pathname === '/v1/userinfo') return Response.json({ email: profile, email_verified: true, sub: profile === friend ? 'friend-subject' : 'owner-subject' })
    if (pathname.endsWith('/profile')) return Response.json({ emailAddress: profile })
    assert.fail('Unexpected provider URL')
  })
  async function signIn(email) {
    profile = email
    const start = await login(new Request(origin + '/api/login'))
    const state = new URL(start.headers.get('location')).searchParams.get('state')
    const done = await callback(new Request(origin + '/api/gmail/callback?code=demo&state=' + state, {
      headers: { Cookie: start.headers.get('set-cookie').split(';')[0] }
    }))
    assert.equal(done.headers.get('location'), origin + '/')
    const session = done.headers.getSetCookie().find(c => c.startsWith('__Host-ww5session=') && !c.includes('Max-Age=0'))
    assert.ok(session)
    return session.split(';')[0]
  }
  const a = await signIn(owner)
  const b = await signIn(friend)
  function request(cookie, account, body) {
    const headers = { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }
    if (account) headers['X-WealthWise-Account'] = account
    return gmail(new Request(origin + '/api/gmail', {
      method: 'POST', headers, body: JSON.stringify(body)
    }))
  }
  const connect = { action: 'connect', auto: true, senders: ['alerts@bank.example'] }
  // A stale tab must not connect the owner's preferences to a guest's session.
  for (const response of [await request(b, ownerId(), connect), await request(b, '', connect)]) {
    assert.ok(response.status >= 400 && response.status < 500)
  }
  // A request body cannot select another account's ID or email.
  const start = await request(b, friendId, { ...connect, userId: ownerId(), email: owner })
  assert.equal(start.status, 200)
  const authUrl = new URL((await start.json()).url)
  assert.equal(authUrl.searchParams.get('login_hint'), friend)
  const state = authUrl.searchParams.get('state')
  const pending = start.headers.get('set-cookie').split(';')[0]
  const redirect = origin + '/api/gmail/callback?code=demo&state=' + state
  const wrong = await callback(new Request(redirect, { headers: { Cookie: a + '; ' + pending } }))
  assert.equal(new URL(wrong.headers.get('location')).searchParams.get('gmail'), 'error')
  assert.equal(await getConnection(ownerId()), null)
  assert.equal(await getConnection(friendId), null)
  const correct = await callback(new Request(redirect, { headers: { Cookie: b + '; ' + pending } }))
  assert.equal(new URL(correct.headers.get('location')).searchParams.get('gmail'), 'connected')
  assert.equal((await getConnection(friendId)).email, friend)
  assert.equal(await getConnection(ownerId()), null)
  const replay = await callback(new Request(redirect, { headers: { Cookie: b + '; ' + pending } }))
  assert.equal(new URL(replay.headers.get('location')).searchParams.get('gmail'), 'error')
})

test('verified debit card purchases link to the associated bank account',()=>{
 const data=workspace()
 data.assets[0].last4='5678'
 data.assets[0].debitLast4='1234'
 assert.equal(ingest(data,conn,message()),'posted')
 assert.equal(data.transactions[0].assetId,'first')
})

test('explicit bank and card payment alerts are always routed to payment review, even with auto import enabled',()=>{
  const bank={id:randomUUID(),kind:'Bank',last4:'1234',currency:'AED',name:'Bank',value:5000}
  const card={id:randomUUID(),kind:'Credit card',last4:'9876',currency:'AED',name:'Card',value:3000}
  const collision={...bank,id:randomUUID(),last4:'9876',name:'Other bank'}
  const data={...emptyState(),assets:[bank,card,collision]}
  const debit=message('payment-debit',part('AED 500 debited from your account ending 1234 towards your credit card ending 9876 on 20-DEC-2026.'));
  const receipt=message('payment-card',part('Payment of AED 500 received towards your credit card ending 9876 on 20-DEC-2026.'))
  assert.equal(ingest(data,conn,debit),'review')
  assert.equal(data.reviews[0].cardPaymentSide,'bank')
  assert.equal(data.reviews[0].assetId,bank.id)
  assert.equal(data.reviews[0].cardPaymentCardLast4,'9876')
  assert.equal(ingest(data,conn,receipt),'review')
  assert.equal(data.reviews[0].cardPaymentSide,'card')
  assert.equal(data.reviews[0].assetId,card.id)
  const subjectOnly=message('payment-subject',part('AED 520 debited from your account ending 1234 on 20-DEC-2026.'))
  subjectOnly.payload.headers.push({name:'Subject',value:'Credit card payment AED 520 completed'})
  assert.equal(ingest(data,conn,subjectOnly),'review')
  assert.equal(data.reviews[0].cardPaymentSide,'bank')
  assert.equal(data.reviews[0].amount,520)
  assert.equal(data.reviews[0].assetId,bank.id)
  assert.equal(ingest(data,conn,receipt),'skipped')
  assert.equal(data.transactions.length,0)
  assert.equal(balance(data,bank),5000)
  assert.equal(balance(data,card),3000)
  assert.equal(data.reviews.length,3)
})

test('generic later bank debit and card receipt matching an already booked repayment cannot auto-post twice',()=>{
  const bank={id:randomUUID(),kind:'Bank',last4:'1234',currency:'AED',name:'Bank',value:5000}
  const card={id:randomUUID(),kind:'Credit card',last4:'9876',currency:'AED',name:'Card',value:3000}
  const other={...bank,id:randomUUID(),last4:'5678',name:'Other bank'}
  const transferId=randomUUID()
  const data=apply({...emptyState(),assets:[bank,card,other]},{op:'transfer',from:bank.id,to:card.id,amount:500,date:'2026-12-19',id:transferId,other:randomUUID()})
  assert.equal(balance(data,bank),4500)
  assert.equal(balance(data,card),2500)
  for (const msg of [
    message('later-debit',part('AED 500 debited from account ending 1234 on 20-DEC-2026.')),
    message('later-receipt',part('AED 500 credited to account ending 9876 on 20-DEC-2026.')),
    message('same-day-unidentified',part('AED 500 debited from account ending 9999 on 19-DEC-2026.'))
  ]) {
    assert.equal(ingest(data,conn,msg),'review')
    assert.match(data.reviews[0].warnings.join(' '),/card.*(?:payment|repayment)/i)
    assert.equal(data.transactions.length,2)
    assert.equal(balance(data,bank),4500)
    assert.equal(balance(data,card),2500)
  }
  assert.equal(ingest(data,conn,message('unrelated-debit',part('AED 500 debited from account ending 5678 on 18-DEC-2026.'))),'posted')
  assert.equal(balance(data,other),4500)
})

test('a verified later bank notice for combined stock purchases stays in review without a second debit',()=>{
  const account={id:randomUUID(),name:'Example',kind:'Bank',last4:'1234',currency:'AED',value:1000}
  const data=apply({...emptyState(),assets:[account]},{op:'importTrades',id:randomUUID(),
    account:account.id,currency:'AED',source:'image',rows:['ONE','TWO'].map((symbol,i)=>({
      id:randomUUID(),holding:randomUUID(),create:true,symbol,side:'buy',quantity:2,rate:i?150:100,date:'2026-12-18'
    }))})
  const receipt=message('stock-notice',part('AED 500 debited from account ending 1234 on 20-DEC-2026.'))
  assert.equal(ingest(data,conn,receipt),'review')
  assert.ok(data.reviews[0].warnings.some(w=>w.includes('share settlement')))
  assert.equal(balance(data,account),500)
  assert.equal(data.transactions.length,2)
  assert.equal(ingest(data,conn,receipt),'skipped')
})
