import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mockStore } from './storage-mock.mjs'

const mock = mockStore()
const { load, commit, limit, getConnection, patchConnection, saveConnection, savePending,
  consumePending, disconnectConnection } = await import('../server/storage.mjs')
process.env.OWNER_EMAIL = 'owner@example.com'
process.env.BETA_ALLOWED_EMAILS = 'a@example.com,b@example.com'
const { ownerId, userId } = await import('../server/login.mjs')
const id = ownerId()
const a = userId('a@example.com'), b = userId('b@example.com')
const future = () => new Date(Date.now() + 100_000).toISOString()
const pending = (hash = 'state') => ({ state_hash: hash, user_id: id, expires_at: future(), verifier: 'secret' })
const connection = { user_id: id, email: 'user@example.org', encrypted_token: 'ciphertext', lease_until: null }

beforeEach(() => {
  mock.clear()
  mock.deploy.context = 'production'
})

test('create-only first write and conditional replacement both reject competing edits', async () => {
  for (const revision of [1, 2]) {
    const first = await load(id)
    assert.equal(first.revision, revision)
    const edits = ['A', 'B'].map(title => ({ ...first.data, assets: [{ title }] }))
    const results = await Promise.allSettled(edits.map(data => commit(id, data, revision)))
    const successes = results.filter(r => r.status === 'fulfilled')
    assert.equal(successes.length, 1)
    assert.equal(results.find(r => r.status === 'rejected').reason.status, 409)
    assert.deepEqual(await load(id), successes[0].value)
    await assert.rejects(commit(id, first.data, revision), { status: 409 })
    await assert.rejects(load('another'), { status: 403 })
    await assert.rejects(commit('another', first.data, revision + 1), { status: 403 })
  }
})

test('isolates preview builds and refuses missing identities', async () => {
  await assert.rejects(load(), { status: 401 })
  await assert.rejects(getConnection(), { status: 401 })
  const initial = await load(id)
  assert.deepEqual(initial.data, { assets: [], transactions: [], reviews: [], processed: [] })
  await commit(id, initial.data, 1)
  mock.deploy.context = 'deploy-preview'
  assert.deepEqual(await load(id), initial)
  await commit(id, { ...initial.data, assets: [{ title: 'Preview' }] }, 1)
  mock.deploy.context = 'production'
  assert.deepEqual((await load(id)).data, initial.data)
})

test('OAuth state is single-use and disconnect or a new attempt cancels an in-flight callback', async () => {
  await savePending({ ...pending(), expires_at: '2001-01-01T00:00:00Z' })
  assert.equal(await consumePending('state', id), null)
  await savePending(pending())
  assert.equal(await consumePending('wrong', id), null)
  const attempts = await Promise.allSettled([consumePending('state', id), consumePending('state', id)])
  assert.equal(attempts.filter(r => r.value?.verifier === 'secret').length, 1)
  assert.equal(await consumePending('state', id), null)
  await savePending(pending('replacement'))
  await assert.rejects(saveConnection(connection, 'state'), { status: 409 })
  await consumePending('replacement', id)
  await disconnectConnection(id)
  await assert.rejects(saveConnection(connection, 'replacement'), { status: 409 })
  assert.equal(await getConnection(id), null)
})

test('only one scan can hold a lease and a disconnect invalidates pending imports', async () => {
  await savePending(pending())
  await consumePending('state', id)
  await saveConnection(connection, 'state')
  const initial = await load(id)
  assert.doesNotMatch(JSON.stringify(initial), /secret|ciphertext|example.org/)
  assert.deepEqual(await getConnection(id), connection)
  const lease = future()
  const take = () => patchConnection(id, { lease_until: lease }, 'free')
  const claim = await Promise.allSettled([take(), take()])
  assert.equal(claim.filter(r => r.value?.lease_until === lease).length, 1)
  assert.equal(await take(), null)
  assert.equal(await patchConnection(id, { lease_until: null }, 'wrong'), null)
  await assert.rejects(commit(id, initial.data, initial.revision, 'wrong'), { status: 409 })
  const saved = await commit(id, initial.data, initial.revision, lease)
  assert.equal((await disconnectConnection(id)).encrypted_token, 'ciphertext')
  await assert.rejects(commit(id, saved.data, saved.revision, lease), { status: 409 })
  assert.equal(await patchConnection(id, { last_sync: future() }, lease), null)
  assert.deepEqual(await load(id), saved)
})

test('concurrent requests cannot exceed the hourly ticket budget', async t => {
  let time = Date.parse('2026-01-01T12:30:00Z')
  t.mock.method(Date, 'now', () => time)
  const burst = () => Promise.allSettled(Array.from({ length: 12 }, () => limit(id, 'gmail', 3)))
  for (let i = 0; i < 2; i++) {
    const claims = await burst()
    assert.equal(claims.filter(r => r.status === 'fulfilled').length, 3)
    assert.equal(claims.filter(r => r.reason?.status === 429).length, 9)
    await assert.rejects(limit(id, 'gmail', 3), { status: 429 })
    await limit(id, 'other', 1)
    time += 3_600_000
  }
})

test('invited workspaces start blank; independent edits, revisions and Gmail state cannot cross accounts', async () => {
  const initial = await load(id)
  const ownerState = {...initial.data, assets:[{title:'owner'}]}
  await commit(id, ownerState, 1)
  assert.deepEqual(await load(a), initial)
  assert.deepEqual(await load(b), initial)
  await commit(a, {...initial.data, assets:[{title:'guest A'}]}, 1)
  await commit(b, {...initial.data, assets:[{title:'guest B'}]}, 1)
  assert.equal((await load(id)).data.assets[0].title, 'owner')
  assert.equal((await load(a)).data.assets[0].title, 'guest A')
  assert.equal((await load(b)).data.assets[0].title, 'guest B')
  await savePending({...pending(), user_id:a})
  assert.equal(await consumePending('state',b), null)
  assert.equal(await consumePending('state',id), null)
  assert.equal((await consumePending('state',a)).user_id,a)
  await saveConnection({...connection,user_id:a}, 'state')
  assert.equal(await getConnection(b), null)
  assert.equal(await getConnection(id), null)
  assert.equal((await getConnection(a)).user_id,a)
  process.env.BETA_ALLOWED_EMAILS='b@example.com'
  try { await assert.rejects(load(a), {status:403}) }
  finally { process.env.BETA_ALLOWED_EMAILS='a@example.com,b@example.com' }
})
