import { createHash, randomInt } from 'node:crypto'
import { getStore } from '@netlify/blobs'
import { getContext } from '@netlify/functions'
import { emptyState } from '../web/ledger.mjs'
import { supabaseStore } from './supabase-store.mjs'
import { ownerId } from './login.mjs'

// Preserve the original owner's legacy workspace, including reporting views.
// Every verified Google account gets an independent, initially empty document.
// The verified session, never a browser-supplied key, selects the workspace.
function workspaceKey(id) {
  if (!id) throw error('Please sign in.', 401)
  // Only trusted identity code (or the owner-only scheduled tasks) calls storage.
  // Reject noncanonical identifiers so an input cannot alter the RPC key.
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) throw error('Access denied.', 403)
  return id === ownerId() ? 'workspace' : 'workspaces/' + id
}
const hash = text => createHash('sha256').update(text).digest('hex').slice(0, 32)
const error = (message, status) => Object.assign(new Error(message), { status })
const conflict = () => error('Your data changed in another session. Refresh and review before saving.', 409)
const expired = () => error('Gmail connection expired. Start again.', 409)

function store() {
  const { deploy } = getContext()
  if (deploy.context === 'production') {
    const backend = globalThis.Netlify?.env?.get('WW_STORAGE') ?? process.env.WW_STORAGE
    if (backend === 'supabase') return supabaseStore()
    if (backend && backend !== 'blobs') throw error('Storage is not configured correctly.', 503)
  }
  const scope = deploy.context === 'production' ? 'production' : 'preview-' + hash(deploy.id || 'local')
  return getStore({ name: 'wealthwise-pwa-' + scope, consistency: 'strong' })
}

async function read(owner) {
  const key = workspaceKey(owner)
  const blobs = store()
  const entry = await blobs.getWithMetadata(key, { type: 'json' })
  if (entry && (!entry.etag || !entry.data?.owner || !entry.data.workspace)) {
    throw error('Could not verify the saved workspace. No changes were made.', 503)
  }
  const document = entry?.data ?? {
    owner, workspace: { data: emptyState(), revision: 1 },
    connection: null, pending: null, redeeming: null
  }
  if (document.owner !== owner) throw error('Access denied.', 403)
  async function save(next) {
    if (next.owner !== owner) throw error('Access denied.', 403)
    const condition = entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true }
    const { modified } = await blobs.setJSON(key, next, condition)
    // Never replay a stale snapshot over a concurrent edit.
    if (!modified) throw conflict()
  }
  return { document, save }
}

export async function load(userId) {
  if (!userId) throw error('Please sign in.', 401)
  return (await read(userId)).document.workspace
}

export async function commit(userId, data, revision, lease) {
  if (!userId) throw error('Please sign in.', 401)
  if (Buffer.byteLength(JSON.stringify(data)) > 4_000_000) throw error('The workspace exceeds its size limit.', 413)
  const { document, save } = await read(userId)
  if (revision !== document.workspace.revision) throw conflict()
  if (lease !== undefined && !ownsLease(document.connection, lease)) throw conflict()
  const workspace = { data, revision: revision + 1 }
  await save({ ...document, workspace })
  return workspace
}

export async function savePending(pending) {
  if (!pending.user_id || !pending.state_hash) throw expired()
  const { document, save } = await read(pending.user_id)
  await save({ ...document, pending, redeeming: null })
}

export async function consumePending(stateHash, userId) {
  const { document, save } = await read(userId)
  const { pending } = document
  if (!pending || pending.user_id !== userId || pending.state_hash !== stateHash || !(Date.parse(pending.expires_at) > Date.now())) return null
  const redeeming = { hash: stateHash, expires: pending.expires_at }
  await save({ ...document, pending: null, redeeming })
  return pending
}

export async function saveConnection(connection, stateHash) {
  if (!connection.user_id || !stateHash) throw expired()
  const { document, save } = await read(connection.user_id)
  const { redeeming } = document
  // A disconnect or a new authorization attempt cancels an in-flight callback.
  if (!redeeming || redeeming.hash !== stateHash || !(Date.parse(redeeming.expires) > Date.now())) throw expired()
  // Reauthorizing a still-linked mailbox must cover the gap since the last
  // completed scan. A real disconnect removes this history. Never reuse a
  // provider page token, lease or credential from the old connection.
  const old = document.connection
  if (old?.user_id === connection.user_id && old.email?.toLowerCase() === connection.email.toLowerCase()
      && Date.parse(old.scan_from) <= Date.parse(connection.scan_from)) {
    connection = { ...connection, scan_from: old.scan_from,
      last_sync: Date.parse(old.last_sync) >= Date.parse(old.scan_from) &&
        Date.parse(old.last_sync) <= Date.parse(connection.scan_from) ? old.last_sync : null }
  }
  await save({ ...document, connection, redeeming: null })
}

export async function getConnection(userId) {
  if (!userId) throw error('Please sign in.', 401)
  return (await read(userId)).document.connection
}

function ownsLease(row, lease) {
  return row?.lease_until === lease && Date.parse(lease) > Date.now()
}

export async function patchConnection(userId, patch, guard) {
  if (!userId) throw error('Please sign in.', 401)
  const { document, save } = await read(userId)
  const row = document.connection
  if (!row) return null
  const free = !row.lease_until || Date.parse(row.lease_until) <= Date.now()
  if (guard === 'free' ? !free : !ownsLease(row, guard)) return null
  const connection = { ...row, ...patch, user_id: userId }
  await save({ ...document, connection })
  return connection
}

export async function disconnectConnection(userId) {
  if (!userId) throw error('Please sign in.', 401)
  const { document, save } = await read(userId)
  if (document.connection || document.pending || document.redeeming) {
    await save({ ...document, connection: null, pending: null, redeeming: null })
  }
  return document.connection
}

// Each request claims one of a bounded set of single-use tickets. A stale
// listing can cause competing claims but cannot admit two callers to a slot.
export async function limit(userId, name, maximum = 20) {
  workspaceKey(userId)
  if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 10000) throw error('Invalid rate limit.', 500)
  const blobs = store()
  const prefix = 'limits/' + hash(JSON.stringify([userId, name])) + '/'
  const hour = Math.floor(Date.now() / 3600000)
  const current = prefix + hour + '/'
  const { blobs: entries } = await blobs.list({ prefix })
  const used = new Set(entries.map(entry => entry.key))
  const old = entries.filter(entry => Number(entry.key.slice(prefix.length).split('/')[0]) < hour)
  await Promise.all(old.slice(0, 2).map(entry => blobs.delete(entry.key)))
  const start = randomInt(maximum)
  for (let i = 0; i < maximum; i++) {
    const ticket = current + ((start + i) % maximum)
    if (used.has(ticket)) continue
    const { modified } = await blobs.setJSON(ticket, true, { onlyIfNew: true })
    if (modified) return
  }
  throw error('You have reached the hourly limit. Please try again later.', 429)
}
