import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'

// Tests install this before dynamically importing any function handlers.
// No HTTP calls or real Netlify credentials are used.
export function mockStore() {
  // Never point tests at live storage, even in a production build environment.
  process.env.WW_STORAGE = 'blobs'
  const snapshots = new Map()
  let generation = 0
  const deploy = { context: 'production', id: 'test', published: true }
  function open({ name, consistency }) {
    assert.equal(consistency, 'strong')
    const prefix = name + ':'
    return {
      async getWithMetadata(key, { type }) {
        assert.equal(type, 'json')
        return structuredClone(snapshots.get(prefix + key) || null)
      },
      async setJSON(key, data, options) {
        const current = snapshots.get(prefix + key)
        assert.ok(options?.onlyIfNew === true || options?.onlyIfMatch)
        if (options.onlyIfNew ? current : current?.etag !== options.onlyIfMatch) return { modified: false }
        const etag = '"' + ++generation + '"'
        snapshots.set(prefix + key, { data: structuredClone(data), etag })
        return { modified: true, etag }
      },
      async list({ prefix: path }) {
        return { blobs: Array.from(snapshots.keys())
          .filter(key => key.startsWith(prefix + path)).map(key => ({ key: key.slice(prefix.length) })) }
      },
      async delete(key) { snapshots.delete(prefix + key) }
    }
  }
  globalThis.wealthwiseMock = { open, deploy }
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === '@netlify/blobs')
        return { shortCircuit: true, url: 'data:text/javascript,export const getStore = opts => globalThis.wealthwiseMock.open(opts)' }
      if (specifier === '@netlify/functions')
        return { shortCircuit: true, url: 'data:text/javascript,export const getContext = () => globalThis.wealthwiseMock' }
      return next(specifier, context)
    }
  })
  return { snapshots, deploy, clear: () => snapshots.clear() }
}
