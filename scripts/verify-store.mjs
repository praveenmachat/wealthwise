import {supabaseStore} from '../server/supabase-store.mjs'

// Fail the production build if the private API or owner login is misconfigured.
// Check an unused rate-limit namespace, without requesting financial data.
if(process.env.CONTEXT==='production'){
  const required=['APP_URL','GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','OWNER_EMAIL','TOKEN_ENCRYPTION_KEY']
  if(required.some(k=>!process.env[k])||Buffer.from(process.env.TOKEN_ENCRYPTION_KEY,'base64').length!==32)
    throw Error('The owner sign-in settings are incomplete.')
  if(process.env.WW_STORAGE!=='supabase')throw Error('Set the production storage provider.')
  const store=supabaseStore()
  await store.list({prefix:'limits/00000000000000000000000000000000/'})
  console.log('Private store reachable.')
}
