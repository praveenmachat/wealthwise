import { createHash, randomBytes } from 'node:crypto'
import { env, required, error, seal, unseal, load, commit } from './core.mjs'
import { ingest, messageKey, selectedSenders } from './gmail-alerts.mjs'
import { ownerId, ownerEmail, publicUserId } from './login.mjs'
import { savePending, consumePending, saveConnection, getConnection, patchConnection, disconnectConnection } from './storage.mjs'

const scope = 'https://www.googleapis.com/auth/gmail.readonly'
const callback = () => required('APP_URL').replace(/\/$/, '') + '/api/gmail/callback'
const auth = () => ({ client_id: required('GOOGLE_CLIENT_ID'), client_secret: required('GOOGLE_CLIENT_SECRET') })
const digest = str => createHash('sha256').update(str).digest('base64url')
const random = () => randomBytes(32).toString('base64url')
const now = () => new Date().toISOString()
const reconnectMessage = 'Google access expired or was revoked. Reconnect Gmail to resume scanning.'

// API handlers pass only the identity authenticated by the signed session
// (or the configured owner for the scheduled scan), never browser input.
function account(identity) {
  const { id, email } = identity || {}
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id) ||
      typeof email !== 'string' || !email || (id === ownerId() && email !== ownerEmail()))
    throw error('Please sign in with your Google account.', 403)
  return { id, email }
}

function settings(input) {
  const senders = selectedSenders(input.senders)
  if (!senders || typeof input.auto !== 'boolean')
    throw error('Choose one to ten exact bank alert email addresses and an import mode.')
  return { senders, auto: input.auto }
}

async function google(url, options) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(7000) })
  if (!response.ok) {
    // Only a rejected refresh grant calls for new consent. Never expose a
    // provider response or turn a Google error into a WealthWise sign-out.
    if (options.body?.get('grant_type') === 'refresh_token' && response.status === 400) {
      const result = await response.json().catch(() => null)
      if (result?.error === 'invalid_grant') throw error(reconnectMessage, 424)
    }
    throw error('Gmail could not complete this request. Try again.', 502)
  }
  return response.json()
}
const token = params => google('https://oauth2.googleapis.com/token', {
  method: 'POST', body: new URLSearchParams({ ...auth(), ...params })
})
const gmail = (access, path) => google('https://gmail.googleapis.com/gmail/v1/users/me/' + path, {
  headers: { Authorization: 'Bearer ' + access }
})

export async function begin(identity, input) {
  const { id: userId, email } = account(identity)
  const options = settings(input)
  const { client_id } = auth()
  seal('check', userId) // Fail before consent if token encryption is unavailable.
  const state = 'gmail_' + random(), verifier = random()
  await savePending({
    state_hash: digest(state), user_id: userId, verifier, ...options,
    expires_at: new Date(Date.now() + 600000).toISOString()
  })
  const query = new URLSearchParams({
    response_type: 'code', client_id, redirect_uri: callback(),
    scope: userId === ownerId() ? scope : 'openid email ' + scope,
    login_hint: email,
    access_type: 'offline', prompt: 'consent', state,
    code_challenge: digest(verifier), code_challenge_method: 'S256'
  })
  return { state, url: 'https://accounts.google.com/o/oauth2/v2/auth?' + query }
}

export async function finish(code, state, cookie, identity) {
  const { id: userId, email } = account(identity)
  if (!code || !state || state !== cookie) throw error('Gmail connection expired.')
  // A callback from a different signed-in account must never consume this
  // user's pending OAuth grant, even if it carries the same state cookie.
  const pending = await consumePending(digest(state), userId)
  if (!pending || pending.user_id !== userId) throw error('Gmail connection expired.')
  const tokens = await token({
    grant_type: 'authorization_code', code, code_verifier: pending.verifier, redirect_uri: callback()
  })
  if (!tokens.refresh_token || !tokens.access_token || !tokens.scope?.split(' ').includes(scope))
    throw error('Google did not grant offline Gmail access.')
  // Matching an email address alone is insufficient for public registrations:
  // Google Workspace addresses may be reassigned. Bind consent to the same
  // stable Google subject that selects this signed-in user's private workspace.
  if (userId !== ownerId()) {
    const profile = await google('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: 'Bearer ' + tokens.access_token }
    })
    if (![true, 'true'].includes(profile.email_verified) || typeof profile.email !== 'string' || profile.email.toLowerCase() !== email.toLowerCase() ||
        !profile.sub || publicUserId(profile.sub) !== userId)
      throw error('Choose the Google account used to sign in to WealthWise.', 403)
  }
  const { emailAddress } = await gmail(tokens.access_token, 'profile')
  if (emailAddress?.toLowerCase() !== email.toLowerCase()) throw error('Choose the Gmail account used to sign in to WealthWise.', 403)
  await saveConnection({
    user_id: userId, email: emailAddress, encrypted_token: seal(tokens.refresh_token, userId),
    ...settings(pending), scan_from: now(), last_sync: null, last_error: null, last_attempt: null,
    lease_until: null, page_token: null, window_end: null
  }, pending.state_hash)
}

export async function status(identity, message) {
  const { id: userId } = account(identity)
  const row = await getConnection(userId)
  const isOwner = userId === ownerId()
  const defaultSenders = isOwner ? selectedSenders(env('BANK_SENDERS')?.split(',')) || [] : []
  return {
    connected: !!row, email: row?.email || null, senders: row?.senders || defaultSenders,
    auto: !!row?.auto, automaticScans: isOwner, needsReconnect: !!row?.needs_reconnect,
    lastSync: row?.last_sync || null, lastError: row?.last_error || null, hasMore: !!row?.page_token, message
  }
}

export async function configure(identity, input) {
  const { id: userId } = account(identity)
  const options = settings(input)
  const row = await patchConnection(userId, {
    ...options, page_token: null, window_end: null
  }, 'free')
  if (!row) throw error('Connect Gmail first or wait until the current scan finishes.', 409)
  return status(identity, 'Gmail settings saved.')
}

export async function disconnect(identity) {
  const { id: userId } = account(identity)
  // Remove the local token even if Google is unavailable or already revoked it.
  const row = await disconnectConnection(userId)
  if (row) {
    try {
      const r = await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST', body: new URLSearchParams({ token: unseal(row.encrypted_token, userId) }),
        redirect: 'error', signal: AbortSignal.timeout(7000)
      })
      if (!r.ok) throw error('Revocation failed.')
    } catch {
      return status(identity, 'Disconnected. Remove WealthWise access in your Google Account to confirm revocation.')
    }
  }
  return status(identity, 'Gmail disconnected.')
}

async function fetchPage(conn, userId) {
  const tokens = await token({ grant_type: 'refresh_token', refresh_token: unseal(conn.encrypted_token, userId) })
  const access = tokens.access_token
  // Keep the search window fixed across pages. Repeat a short interval at the
  // next scan for delayed indexing. Never read alerts from before opt-in.
  const start = Math.max(Date.parse(conn.scan_from), (Date.parse(conn.last_sync) || 0) - 3600000)
  const end = conn.window_end || now()
  const q = '{' + conn.senders.map(s => 'from:' + s).join(' ') + '} after:' +
    (Math.floor(start / 1000) - 1) + ' before:' + Math.ceil(Date.parse(end) / 1000)
  const params = new URLSearchParams({ q, maxResults: '10' })
  if (conn.page_token) params.set('pageToken', conn.page_token)
  const list = await gmail(access, 'messages?' + params)
  const { data, revision } = await load(userId)
  const unseen = (list.messages || []).filter(m => !data.processed.includes(messageKey(conn.email, m.id)))
  const messages = await Promise.all(unseen.map(m => gmail(access, 'messages/' + encodeURIComponent(m.id) + '?format=full')))
  const count = { posted: 0, review: 0, skipped: 0 }
  for (const msg of messages.sort((a, b) => Number(a.internalDate) - Number(b.internalDate))) count[ingest(data, conn, msg)]++
  return { data, revision, count, end, next: list.nextPageToken || null, changed: unseen.length > 0 }
}

export async function sync(identity) {
  const { id: userId, email } = account(identity)
  const lease = new Date(Date.now() + 90000).toISOString()
  const conn = await patchConnection(userId, { lease_until: lease, last_attempt: now() }, 'free')
  if (!conn) throw error('Connect Gmail first or wait until the current scan finishes.', 409)
  try {
    if (conn.email?.toLowerCase() !== email.toLowerCase()) throw error('Reconnect the Gmail account used to sign in.', 403)
    const { data, revision, count, end, next, changed } = await fetchPage(conn, userId)
    if (changed) {
      data.processed = data.processed.slice(-5000)
      await commit(userId, data, revision, lease)
    }
    await patchConnection(userId, {
      last_sync: next ? conn.last_sync : end, last_error: null, needs_reconnect: false, lease_until: null,
      page_token: next, window_end: next ? end : null
    }, lease)
    return count.posted + ' added, ' + count.review + ' for review.' + (next ? ' More alerts remain.' : '')
  } catch (e) {
    // Leave the cursor at the last successful scan. A retry can safely re-read
    // the page because the message keys are part of the same workspace commit.
    const conflict = e.status === 409
    const reconnect = e.status === 424
    const message = reconnect ? reconnectMessage
      : conflict ? 'Your data changed during the scan. Please sync again.'
      : 'Scan incomplete. Try Scan now again in a few minutes.'
    await patchConnection(userId, {
      lease_until: null, last_error: message,
      ...(reconnect ? { needs_reconnect: true } : {}),
      ...(!conflict && conn.page_token ? { page_token: null, window_end: null } : {})
    }, lease).catch(() => {})
    throw error(message, reconnect ? 424 : conflict ? 409 : 502)
  }
}

// On-demand, review-only history. Search a single Dubai calendar day, keep
// the normal sync cursor untouched and reuse the same mailbox lease.
export async function historical(identity,date){
  const {id,email}=account(identity)
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date())
  const start=Date.parse(date+'T00:00:00+04:00'),end=start+86400000
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(start)||new Date(start+14400000).toISOString().slice(0,10)!==date||
     date>today||Date.parse(today)-Date.parse(date)>89*86400000)throw error('Choose a valid date in the past 90 days.')
  const lease=new Date(Date.now()+90000).toISOString()
  const conn=await patchConnection(id,{lease_until:lease},'free')
  if(!conn)throw error('Connect Gmail or wait for the current scan to finish.',409)
  let failure={}
  try{
    if(conn.email?.toLowerCase()!==email.toLowerCase())throw error('Reconnect the matching Gmail account.',403)
    const tokens=await token({grant_type:'refresh_token',refresh_token:unseal(conn.encrypted_token,id)})
    const q='{'+conn.senders.map(s=>'from:'+s).join(' ')+'} after:'+(start/1000-1)+' before:'+end/1000
    const list=await gmail(tokens.access_token,'messages?'+new URLSearchParams({q,maxResults:'200'}))
    const row=await load(id),d=row.data
    const unseen=(list.messages||[]).filter(m=>!d.processed.includes(messageKey(conn.email,m.id)))
    const messages=await Promise.all(unseen.slice(0,10).map(m=>gmail(tokens.access_token,'messages/'+encodeURIComponent(m.id)+'?format=full')))
    const settings={...conn,scan_from:new Date(start).toISOString(),auto:false}
    let count=0
    for(const m of messages)if(Number(m.internalDate)>=start&&Number(m.internalDate)<end&&ingest(d,settings,m)==='review')count++
    if(messages.length){
      d.processed=d.processed.slice(-5000)
      await commit(id,d,row.revision,lease)
    }
    return count+' alerts sent to review.'+(unseen.length>10?' Repeat for the next batch.':list.nextPageToken?' Search limited to 200 messages.':'')
  }catch(e){
    if(e.status===424)failure={last_error:reconnectMessage,needs_reconnect:true}
    throw e
  }finally{
    await patchConnection(id,{lease_until:null,...failure},lease)
  }
}
