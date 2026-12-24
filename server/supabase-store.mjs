// This module runs only in Netlify Functions. The database checks a distinct
// server credential for every RPC. Never pass a browser's headers through.
const unavailable = () => Object.assign(new Error('Private storage is unavailable. Please try again.'), { status: 503 })
const env = name => globalThis.Netlify?.env?.get(name) ?? process.env[name]
const validTag = tag => typeof tag === 'string' && /^[1-9][0-9]{0,18}$/.test(tag)

export function supabaseStore() {
  const url = env('SUPABASE_URL')?.replace(/\/$/, '')
  const key = env('SUPABASE_PUBLISHABLE_KEY')
  const token = env('WW_STORE_TOKEN')
  if (!url || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !key || !token || token.length < 32) {
    throw unavailable()
  }

  async function rpc(method, args) {
    try {
      const res = await fetch(url + '/rest/v1/rpc/ww_store_' + method, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json', apikey: key, 'x-wealthwise-store': token },
        body: JSON.stringify(args)
      })
      if (!res.ok) throw unavailable()
      const result = await res.json()
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw unavailable()
      return result
    } catch {
      // Raw database errors can contain submitted data. Never reflect them
      // or treat a failed request as an empty workspace.
      throw unavailable()
    }
  }

  return {
    async getWithMetadata(name) {
      const { entry } = await rpc('read', { p_key: name, p_list: false })
      if (entry === null) return null
      if (!entry?.data || !validTag(entry.etag)) throw unavailable()
      return entry
    },
    async setJSON(name, data, options = {}) {
      const create = options.onlyIfNew === true
      if (create ? options.onlyIfMatch !== undefined : !validTag(options.onlyIfMatch)) throw unavailable()
      const result = await rpc('write', {
        p_key: name, p_data: data, p_etag: create ? null : options.onlyIfMatch, p_delete: false
      })
      if (typeof result.modified !== 'boolean' || ((name === 'workspace' || name.startsWith('workspaces/')) && result.modified && !validTag(result.etag))) {
        throw unavailable()
      }
      return result
    },
    async list({ prefix }) {
      const result = await rpc('read', { p_key: prefix, p_list: true })
      if (!Array.isArray(result.blobs) || !result.blobs.every(item => item?.key?.startsWith(prefix))) throw unavailable()
      return result
    },
    async delete(name) {
      if (!name.startsWith('limits/')) throw unavailable()
      const result = await rpc('write', { p_key: name, p_data: null, p_etag: null, p_delete: true })
      if (typeof result.modified !== 'boolean') throw unavailable()
    }
  }
}
