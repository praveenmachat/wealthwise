import { getConnection } from '../../server/storage.mjs'
import { ownerId } from '../../server/login.mjs'
import { sync } from '../../server/gmail.mjs'

export default async () => {
  const id = ownerId()
  if (!await getConnection(id)) return
  try { await sync(id) } catch {
    // No addresses, bank data, tokens or Google response bodies in logs.
    console.warn('Gmail scan incomplete. Will retry automatically.')
  }
}
export const config = { schedule: '*/15 * * * *' }
