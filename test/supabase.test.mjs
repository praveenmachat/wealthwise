import { randomBytes } from 'node:crypto'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mockStore } from './storage-mock.mjs'
import { supabaseStore } from '../server/supabase-store.mjs'

const mocks = mockStore()
const { load, commit, limit } = await import('../server/storage.mjs')
const token = randomBytes(32).toString('base64url')
const url = 'https://example.supabase.co'
process.env.OWNER_EMAIL = 'owner@example.com'
process.env.BETA_ALLOWED_EMAILS = 'guest@example.com'
const { ownerId,userId }=await import('../server/login.mjs')
const user=ownerId()
beforeEach(() => {
  mocks.clear()
  mocks.deploy.context = 'production'
  Object.assign(process.env, {
    WW_STORAGE: 'supabase', SUPABASE_URL: url + '/',
    SUPABASE_PUBLISHABLE_KEY: 'publishable-example', WW_STORE_TOKEN: token
  })
})

test('production sends only server-selected headers and rejects competing writes', async t => {
  let entry = null
  const attempts = []
  t.mock.method(globalThis, 'fetch', async (href, opts) => {
    assert.equal(opts.redirect, 'error')
    assert.equal(opts.method, 'POST')
    assert.equal(opts.cache, 'no-store')
    assert.equal(opts.headers.apikey, 'publishable-example')
    assert.equal(opts.headers['x-wealthwise-store'], token)
    assert.equal(opts.headers.Authorization, undefined)
    assert.ok(!opts.body.includes(token))
    const body = JSON.parse(opts.body)
    assert.equal(body.p_key, 'workspace')
    if (href === url + '/rest/v1/rpc/ww_store_read') {
      assert.equal(body.p_list, false)
      return Response.json({ entry })
    }
    assert.equal(href, url + '/rest/v1/rpc/ww_store_write')
    assert.equal(body.p_delete, false)
    attempts.push(body.p_etag)
    if (body.p_etag !== (entry?.etag ?? null)) return Response.json({ modified: false, etag: null })
    entry = { data: body.p_data, etag: String(Number(entry?.etag || 0) + 1) }
    return Response.json({ modified: true, etag: entry.etag })
  })
  const initial = await load(user)
  assert.equal(initial.revision, 1)
  await commit(user, initial.data, 1)
  const results = await Promise.allSettled([commit(user, initial.data, 2), commit(user, initial.data, 2)])
  assert.equal(results.filter(r => r.reason?.status === 409).length, 1)
  assert.equal((await load(user)).revision, 3)
  await assert.rejects(load('other'), { status: 403 })
  assert.deepEqual(attempts, [null, '1', '1'])
  assert.equal(mocks.snapshots.size, 0)
})

test('rate-limit tickets support claim, expiration and cleanup through the gated RPCs', async t => {
  let time = Date.parse('2026-01-01T12:00:00Z')
  t.mock.method(Date, 'now', () => time)
  const tickets = new Set()
  t.mock.method(globalThis, 'fetch', async (href, opts) => {
    const body = JSON.parse(opts.body)
    if (href.endsWith('/ww_store_read')) {
      assert.equal(body.p_list, true)
      assert.match(body.p_key, /^limits\/[a-f0-9]{32}\/$/)
      return Response.json({ blobs: [...tickets].map(key => ({ key })) })
    }
    assert.equal(body.p_etag, null)
    assert.match(body.p_key, /^limits\/[a-f0-9]{32}\/\d+\/0$/)
    if (body.p_delete) return Response.json({ modified: tickets.delete(body.p_key) })
    assert.equal(body.p_data, true)
    const modified = !tickets.has(body.p_key)
    tickets.add(body.p_key)
    return Response.json({ modified })
  })
  await limit(user, 'gmail', 1)
  await assert.rejects(limit(user, 'gmail', 1), { status: 429 })
  time += 3_600_000
  await limit(user, 'gmail', 1)
  assert.equal(tickets.size, 1)
  await assert.rejects(supabaseStore().delete('workspace'), { status: 503 })
})

test('missing secrets, misconfiguration, rejected RPCs and invalid replies never fall back to Blobs', async t => {
  let result
  const spy = t.mock.method(globalThis, 'fetch', async () => result)
  delete process.env.WW_STORE_TOKEN
  await assert.rejects(load(user), { status: 503 })
  process.env.WW_STORE_TOKEN = token
  process.env.SUPABASE_URL = url + '.example.org'
  await assert.rejects(load(user), { status: 503 })
  process.env.SUPABASE_URL = url
  process.env.WW_STORAGE = 'invalid'
  await assert.rejects(load(user), { status: 503 })
  process.env.WW_STORAGE = 'supabase'
  assert.equal(spy.mock.callCount(), 0)
  for (result of [new Response(token, { status: 403 }), Response.json({}), Response.json({ entry: { etag: '' } }), new Response('broken')]) {
    await assert.rejects(load(user), error => error.status === 503 && !error.message.includes(token))
  }
  assert.equal(mocks.snapshots.size, 0)
})

test('preview namespaces never access production Supabase', async t => {
  const spy = t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected RPC'))
  mocks.deploy.context = 'deploy-preview'
  const initial = await load(user)
  await commit(user, initial.data, initial.revision)
  assert.equal(spy.mock.callCount(), 0)
  assert.equal(mocks.snapshots.size, 1)
})

test('production scopes new accounts to their own RPC key, never the legacy owner key', async t => {
  const guest=userId('guest@example.com')
  const entries=new Map()
  const keys=[]
  t.mock.method(globalThis,'fetch',async (href,opts)=>{
    const body=JSON.parse(opts.body)
    keys.push(body.p_key)
    const entry=entries.get(body.p_key)??null
    if(href.endsWith('/ww_store_read')) return Response.json({entry})
    if((entry?.etag??null)!==body.p_etag) return Response.json({modified:false,etag:null})
    const etag=String(Number(entry?.etag??'0')+1)
    entries.set(body.p_key,{data:body.p_data,etag})
    return Response.json({modified:true,etag})
  })
  const initial=await load(user)
  await commit(user,{...initial.data,assets:[{title:'owner'}]},1)
  assert.deepEqual(await load(guest),initial)
  await commit(guest,{...initial.data,assets:[{title:'guest'}]},1)
  assert.equal((await load(user)).data.assets[0].title,'owner')
  assert.equal((await load(guest)).data.assets[0].title,'guest')
  assert.deepEqual(new Set(keys),new Set(['workspace','workspaces/'+guest]))
  assert.equal(entries.get('workspaces/'+guest).data.owner,guest)
})
