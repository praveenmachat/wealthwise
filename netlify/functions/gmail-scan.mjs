import { getConnection } from '../../server/storage.mjs'
import { ownerId, ownerEmail } from '../../server/login.mjs'
import { sync } from '../../server/gmail.mjs'

export default async () => {
  // Keep existing owner automation. Other users explicitly sync on
  // demand until scheduling can be bounded per account.
  const id = ownerId()
  const connection = await getConnection(id)
  if (!connection || connection.needs_reconnect) return
  try { await sync({ id, email: ownerEmail() }) } catch (e) {
    // No addresses, bank data, tokens or Google response bodies in logs.
    console.warn(e.status === 424 ? 'Gmail scan paused. Reauthorization required.'
      : 'Gmail scan incomplete. Will retry automatically.')
  }
}
export const config = { schedule: '*/15 * * * *' }
