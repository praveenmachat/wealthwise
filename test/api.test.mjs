import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mockStore } from './storage-mock.mjs'
import { ownerId, publicUserId } from '../server/login.mjs'
import { emptyState, balance } from '../web/ledger.mjs'

// Use the deployed handlers, substituting only Google's HTTP responses and the
// Netlify runtime. No session cookie, ledger result or revision is fabricated.
const store = mockStore()
const { default: ledger } = await import('../netlify/functions/ledger.mjs')
const { default: login } = await import('../netlify/functions/login.mjs')
const { default: callback } = await import('../netlify/functions/gmail-callback.mjs')
const storage = await import('../server/storage.mjs')
const origin = 'https://private.example', email = 'owner@example.com'
const config = {
  APP_URL: origin, OWNER_EMAIL: email, GOOGLE_CLIENT_ID: 'test',
  GOOGLE_CLIENT_SECRET: 'test-secret', TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64')
}
const asset = { id: randomUUID(), name: 'Current', value: 100, kind: 'Bank', currency: 'AED', last4: '1423' }
const purchase = { id: randomUUID(), title: 'Grocer', type: 'expense', amount: 12.50,
  currency: 'AED', category: 'Groceries', assetId: asset.id, date: '2026-12-18', source: 'sms' }
const create = { op: 'asset', item: asset }

async function setup(t) {
  store.clear()
  const prior = globalThis.Netlify
  globalThis.Netlify = { env: { get: k => config[k] } }
  t.after(() => {
    if (prior === undefined) delete globalThis.Netlify
    else globalThis.Netlify = prior
  })
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'mock-access' })
    assert.equal(url, 'https://openidconnect.googleapis.com/v1/userinfo')
    return Response.json({ email, sub: 'owner-sub', email_verified: true })
  })
  const start = await login(new Request(origin + '/api/login'))
  const state = new URL(start.headers.get('location')).searchParams.get('state')
  const done = await callback(new Request(origin + '/api/gmail/callback?code=demo&state=' + state, {
    headers: { Cookie: start.headers.get('set-cookie').split(';')[0] }
  }))
  const session = done.headers.getSetCookie().find(c => c.startsWith('__Host-ww5session='))
  assert.ok(session)
  t.after(() => assert.equal(fetch.mock.callCount(), 2))
  return session.split(';')[0]
}

const read = cookie => ledger(new Request(origin + '/api/ledger', { headers: { Cookie: cookie } }))
function write(cookie, revision, action, from = origin, raw, type = 'application/json') {
  const headers = { Cookie: cookie, 'Content-Type': type }
  if (from != null) headers.Origin = from
  return ledger(new Request(origin + '/api/ledger', { method: 'POST', headers, body: raw ?? JSON.stringify({ revision, action }) }))
}
async function result(response, status = 200) {
  assert.equal(response.status, status)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  const body = await response.json()
  if (status === 200) {
    assert.deepEqual(Object.keys(body).sort(), ['accountId', 'data', 'email', 'revision'])
    assert.deepEqual(Object.keys(body.data).sort(), ['assets', 'reviews', 'transactions'])
    assert.equal(body.email, email)
    assert.equal(body.accountId,ownerId())
  } else {
    assert.deepEqual(Object.keys(body), ['error'])
    assert.ok(body.error)
    assert.ok(!body.error.includes(email))
  }
  return body
}

test('ledger requires an authenticated session and same-origin mutations', async t => {
  const cookie = await setup(t)
  for (const value of ['', cookie + 'x']) {
    await result(await read(value), 401)
    await result(await write(value, 1, create), 401)
  }
  for (const from of [null, 'null', 'https://other.example', origin + '.other.example'])
    await result(await write(cookie, 1, create, from), 403)
  await result(await ledger(new Request(origin + '/api/ledger', { method: 'DELETE', headers: { Cookie: cookie, Origin: origin } })), 405)
  assert.equal(store.snapshots.size, 0)
})

test('ledger rejects malformed, oversized and non-JSON writes without persisting input', async t => {
  const cookie = await setup(t)
  await result(await write(cookie, 1, create, origin, '{'), 400)
  await result(await write(cookie, 1, create, origin, '[]'), 400)
  await result(await write(cookie, 1, create, origin, '{}', 'text/plain'), 415)
  await result(await write(cookie, 1, create, origin, 'x'.repeat(32769)), 413)
  const bad = { ...create, item: { ...asset, rawEmail: 'private-alert-text' } }
  const body = await result(await write(cookie, 1, bad), 400)
  assert.doesNotMatch(body.error, /private-alert-text/)
  assert.equal(store.snapshots.size, 0)
})

test('ledger CRUD persists across requests and a stale client cannot replace a newer value', async t => {
  const cookie = await setup(t)
  let state = await result(await read(cookie))
  assert.deepEqual(state, { email, accountId:ownerId(), revision: 1, data: { assets: [], reviews: [], transactions: [] } })
  const save = async action => {
    const next = await result(await write(cookie, state.revision, action))
    assert.equal(next.revision, state.revision + 1)
    assert.deepEqual(await result(await read(cookie)), next)
    state = next
  }
  await save(create)
  assert.deepEqual(state.data.assets, [asset])
  await save({ op: 'transaction', item: purchase })
  const edit = { ...purchase, amount: 14.07 }
  await save({ op: 'transaction', item: edit })
  await result(await write(cookie, 2, { op: 'transaction', item: purchase }), 409)
  assert.deepEqual((await result(await read(cookie))).data.transactions, [edit])
  await result(await write(cookie, state.revision, { op: 'removeAsset', id: asset.id }), 400)
  assert.deepEqual(await result(await read(cookie)), state)
  assert.deepEqual(state.data.transactions, [edit])
  await save({ op: 'removeTransaction', id: purchase.id })
  assert.deepEqual(state.data.transactions, [])
  await save({ op: 'removeAsset', id: asset.id })
  assert.deepEqual(state.data.assets, [])
})

test('EMI and its bank transaction commit atomically and stale or duplicate import writes leave balances unchanged',async t=>{
  const cookie=await setup(t),id=ownerId()
  const bank={...asset,value:1000}
  const loan={id:randomUUID(),kind:'Loan',currency:'AED',name:'Personal loan',value:500,
    emi:{day:20,left:5,due:'2025-01-20',amount:100}}
  await storage.commit(id,{...emptyState(),assets:[bank,loan]},1)
  const before=await result(await read(cookie)),transactionId=randomUUID()
  const action={op:'emi',id:loan.id,due:loan.emi.due,value:420,
    payment:{transactionId,account:bank.id,date:loan.emi.due,amount:100,existing:false}}
  await result(await write(cookie,before.revision,{...action,payment:{...action.payment,account:randomUUID()}}),400)
  assert.deepEqual(await result(await read(cookie)),before)

  const after=await result(await write(cookie,before.revision,action))
  assert.equal(after.revision,before.revision+1)
  assert.deepEqual(await result(await read(cookie)),after)
  assert.equal(after.data.transactions.length,1)
  assert.equal(after.data.transactions[0].id,transactionId)
  assert.equal(after.data.transactions[0].emiLoanId,loan.id)
  assert.equal(balance(after.data,bank),900)
  const updatedLoan=after.data.assets.find(a=>a.id===loan.id)
  assert.equal(updatedLoan.value,420)
  assert.equal(updatedLoan.emi.history.at(-1).transactionId,transactionId)
  await result(await write(cookie,before.revision,action),409)
  await result(await write(cookie,after.revision,action),400)

  const imported={...purchase,assetId:bank.id,amount:100,date:loan.emi.due,id:randomUUID(),source:'sms'}
  for(const duplicate of [{confirmed:true},{distinctEmi:true}]){
    const rejected=await result(await write(cookie,after.revision,{op:'transaction',item:imported,...duplicate}),400)
    assert.match(rejected.error,/EMI/i)
    assert.deepEqual(await result(await read(cookie)),after)
  }
  const distinct=await result(await write(cookie,after.revision,{op:'transaction',item:imported,confirmed:true,distinctEmi:true}))
  assert.equal(distinct.data.transactions.length,2)
  assert.equal(balance(distinct.data,bank),800)
  assert.deepEqual(distinct.data.assets.find(a=>a.id===loan.id),updatedLoan)
})

test('Gmail connection and deduplication data survive edits without reaching ledger responses', async t => {
  const cookie = await setup(t), id = ownerId()
  const expires_at = new Date(Date.now() + 60000).toISOString()
  await storage.savePending({ user_id: id, state_hash: 'private-state', expires_at })
  await storage.consumePending('private-state', id)
  await storage.saveConnection({ user_id: id, token: 'private-token' }, 'private-state')
  await storage.commit(id, { ...emptyState(), processed: ['private-message-key'] }, 1)
  const before = await result(await read(cookie))
  const after = await result(await write(cookie, before.revision, create))
  for (const response of [before, after]) {
    assert.equal(response.accountId,id)
    assert.ok(!JSON.stringify(response.data).includes(id))
    assert.doesNotMatch(JSON.stringify(response), /private-|processed|connection|mock-access|test-secret/)
  }
  assert.deepEqual((await storage.load(id)).data.processed, ['private-message-key'])
  assert.equal((await storage.getConnection(id)).token, 'private-token')
})

test('only saved categories are included with owner ledger responses and opt-in is explicit', async t => {
  const cookie = await setup(t)
  const category = { id: randomUUID(), name: 'Receivables' }
  const add = { op: 'assetCategory', item: category }
  await result(await write('', 1, add), 401)
  const initial = await result(await read(cookie))
  assert.equal('assetCategories' in initial.data, false)
  const created = await write(cookie, initial.revision, add)
  assert.equal(created.status, 200)
  const saved = await created.json()
  assert.deepEqual(saved.data, { ...initial.data, assetCategories: [{ ...category, includeInInvesting: false }] })
  assert.deepEqual(await (await read(cookie)).json(), saved)
  const item = { ...category, includeInInvesting: true }
  const updated = await write(cookie, saved.revision, { op: 'assetCategory', item })
  assert.equal(updated.status, 200)
  assert.deepEqual((await updated.json()).data, { ...initial.data, assetCategories: [item] })
  await result(await write(cookie, saved.revision, add), 409)
  assert.deepEqual((await (await read(cookie)).json()).data.assetCategories, [item])
})

test('transaction categories persist for the owner only and survive transactions and NAV refreshes', async t => {
  const cookie = await setup(t)
  const { default: nav } = await import('../netlify/functions/nav.mjs')
  const category = { id: randomUUID(), name: 'Pet care', type: 'expense' }
  const add = { op: 'transactionCategory', item: category }
  await result(await write('', 1, add), 401)
  await result(await write(cookie, 1, add, 'https://other.example'), 403)
  assert.equal(store.snapshots.size, 0)
  const saved = await (await write(cookie, 1, add)).json()
  assert.deepEqual(saved.data.transactionCategories, [category])
  const again = name => ({ ...add, item: { ...category, id: randomUUID(), name } })
  await result(await write(cookie, saved.revision, again(' PET care ')), 400)
  await result(await write(cookie, saved.revision, again('  ')), 400)
  await result(await write(cookie, 1, again('Gifts')), 409)
  const item = { ...purchase, assetId: null, category: 'Pet care' }
  const spent = await (await write(cookie, saved.revision, { op: 'transaction', item })).json()
  assert.deepEqual(spent.data.transactions, [item])
  assert.deepEqual(spent.data.transactionCategories, [category])
  assert.deepEqual(await (await read(cookie)).json(), spent)
  const refreshed = await nav(new Request(origin + '/api/nav', { method: 'POST',
    headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, body: '{}' }))
  assert.equal(refreshed.status, 200)
  assert.deepEqual((await refreshed.json()).data, spent.data)
})

test('self-registration gives distinct Google subjects independent blank ledgers and rejects stale account mutations', async t => {
  store.clear()
  const oldNetlify=globalThis.Netlify
  const betaA='friend-a@example.com', betaB='friend-b@example.com'
  let signup='true'
  globalThis.Netlify={env:{get:k=>k==='BETA_SELF_REGISTRATION'?signup:config[k]}}
  t.after(()=>{if(oldNetlify===undefined) delete globalThis.Netlify;else globalThis.Netlify=oldNetlify})
  let activeEmail=email, activeSub='owner-sub'
  t.mock.method(globalThis,'fetch',async url=>{
    if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'mock-access'})
    assert.equal(url,'https://openidconnect.googleapis.com/v1/userinfo')
    return Response.json({email:activeEmail,sub:activeSub,email_verified:true})
  })
  async function signIn(address,subject){
    activeEmail=address;activeSub=subject
    const start=await login(new Request(origin+'/api/login'))
    const state=new URL(start.headers.get('location')).searchParams.get('state')
    const done=await callback(new Request(origin+'/api/gmail/callback?code=demo&state='+state,{
      headers:{Cookie:start.headers.get('set-cookie').split(';')[0]}
    }))
    return done.headers.getSetCookie().find(c=>c.startsWith('__Host-ww5session='))?.split(';')[0]
  }
  const aId=publicUserId('account-a'), bId=publicUserId('account-b')
  const main=await signIn(email,'owner-sub'), a=await signIn(betaA,'account-a'), b=await signIn(betaB,'account-b')
  for(const c of [main,a,b])assert.ok(c)
  assert.ok(await signIn('new-friend@example.com','account-c'))
  const entry=(id,name)=>({op:'asset',item:{...asset,id,name}})
  const update=(cookie,account,action,revision=1)=>ledger(new Request(origin+'/api/ledger',{
    method:'POST',headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json',
      ...(account?{'X-WealthWise-Account':account}:{})},body:JSON.stringify({revision,action})}))
  const first=(await (await read(main)).json())
  assert.equal(first.data.assets.length,0)
  assert.equal((await update(main,email,entry(randomUUID(),'Owner only'))).status,200)
  const blank=(await (await read(a)).json())
  assert.deepEqual(blank,{email:betaA,accountId:aId,revision:1,data:{assets:[],transactions:[],reviews:[]}})
  assert.equal((await update(a,email,entry(randomUUID(),'Stale owner form'))).status,409)
  assert.equal((await update(a,null,entry(randomUUID(),'Stale legacy form'))).status,409)
  assert.equal((await update(a,aId,entry(randomUUID(),'Guest A'))).status,200)
  assert.equal((await update(b,bId,entry(randomUUID(),'Guest B'))).status,200)
  for(const [cookie,name,account] of [[main,'Owner only',email],[a,'Guest A',betaA],[b,'Guest B',betaB]]){
    const response=await read(cookie), value=await response.json()
    assert.equal(response.status,200)
    assert.equal(value.email,account)
    assert.deepEqual(value.data.assets.map(a=>a.name),[name])
  }
  assert.equal((await update(main,aId,entry(randomUUID(),'Stale guest form'),2)).status,409)
  // A Google account with a changed email retains its workspace. A different
  // Google subject claiming the old non-owner email does not inherit it.
  const changed=await signIn('updated@example.com','account-a')
  const sameEmailNew=await signIn(betaA,'account-d')
  assert.equal((await (await read(changed)).json()).data.assets[0].name,'Guest A')
  assert.equal((await (await read(sameEmailNew)).json()).data.assets.length,0)
  assert.equal((await update(sameEmailNew,aId,entry(randomUUID(),'stale same-email form'))).status,409)
  signup='false'
  assert.equal((await read(a)).status,401)
  assert.equal((await read(b)).status,401)
  assert.equal((await read(main)).status,200)
})

test('payday preferences and bills survive a fresh read without posting transactions',async t=>{
  const cookie=await setup(t)
  const response=await write(cookie,1,{op:'paydaySetup',date:'2099-01-05',accounts:null})
  assert.equal(response.status,200)
  const row=await response.json()
  assert.deepEqual(row.data.budget,{date:'2099-01-05',accounts:null,items:[]})
  const bill=await write(cookie,row.revision,{op:'budgetItem',id:randomUUID(),name:'Rent',currency:'AED',amount:500,due:'2098-12-31',repeat:'monthly'})
  assert.equal(bill.status,200)
  const latest=await bill.json()
  assert.equal(latest.data.budget.items.length,1)
  assert.deepEqual(latest.data.transactions,[])
  assert.deepEqual(await (await read(cookie)).json(),latest)
})

test('encrypted backups require the same account, confirmation and current revision',async t=>{
  const cookie=await setup(t)
  const {default:backup,readArchive}=await import('../netlify/functions/backup.mjs')
  const call=input=>backup(new Request(origin+'/api/backup',{method:'POST',headers:{Cookie:cookie,Origin:origin,
    'Content-Type':'application/json','X-WealthWise-Account':ownerId()},body:JSON.stringify(input)}))
  const first=await result(await write(cookie,1,create))
  const {archive}=await (await call({action:'download'})).json()
  assert.ok(archive.startsWith('WW1.'))
  assert.ok(!archive.includes(asset.name)&&!archive.includes(email))
  assert.throws(()=>readArchive('another-account',archive))
  assert.equal((await call({action:'preview',archive:archive.slice(0,-10)})).status,400)
  const preview=await (await call({action:'preview',archive})).json()
  assert.equal(preview.assets,1)
  assert.equal(preview.transactions,0)
  const next=await result(await write(cookie,first.revision,{op:'transaction',item:purchase}))
  const restore={action:'restore',archive,revision:next.revision}
  assert.equal((await call(restore)).status,400)
  assert.equal((await call({...restore,confirm:true,revision:first.revision})).status,409)
  assert.equal((await call({...restore,confirm:true})).status,200)
  const restored=await result(await read(cookie))
  assert.deepEqual(restored.data,first.data)
  assert.ok(restored.revision>next.revision)
})

test('a trade report commits as a single revision and rejects stale retries and partial batches',async t=>{
  const cookie=await setup(t)
  const before=await result(await write(cookie,1,create))
  const rows=['FIRST','SECOND'].map(symbol=>({id:randomUUID(),holding:randomUUID(),create:true,
    symbol,side:'buy',quantity:2,rate:12.25,date:'2025-01-15'}))
  const action={op:'importTrades',id:randomUUID(),source:'image',account:asset.id,currency:'AED',rows}
  await result(await write(cookie,before.revision,{...action,rows:[rows[0],{...rows[1],quantity:0}]}),400)
  assert.deepEqual(await result(await read(cookie)),before)
  const saved=await result(await write(cookie,before.revision,action))
  assert.equal(saved.revision,before.revision+1)
  assert.equal(saved.data.transactions.length,2)
  assert.equal(balance(saved.data,asset),51)
  await result(await write(cookie,before.revision,action),409)
  await result(await write(cookie,saved.revision,action),400)
  assert.deepEqual(await result(await read(cookie)),saved)
})
