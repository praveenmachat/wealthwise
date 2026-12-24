import { getConnection } from '../../server/storage.mjs'
import { ownerId, ownerEmail } from '../../server/login.mjs'
import { sync } from '../../server/gmail.mjs'

export default async () => {
  // Keep existing owner automation. Other users explicitly sync on
  // demand until scheduling can be bounded per account.
  const id = ownerId()
  if (!await getConnection(id)) return
  try { await sync({ id, email: ownerEmail() }) } catch {
    // No addresses, bank data, tokens or Google response bodies in logs.
    console.warn('Gmail scan incomplete. Will retry automatically.')
  }
}
export const config = { schedule: '*/15 * * * *' }
