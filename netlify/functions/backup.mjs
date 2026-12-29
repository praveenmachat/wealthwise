import {safe,identify,accountCheck,originCheck,json,error,limit,body,load,commit,seal,unseal} from '../../server/core.mjs'
import {gzipSync,gunzipSync} from 'node:zlib'

// Only restore authenticated archives issued by this app for the same
// workspace. Authorization, mailbox tokens and lease state stay on the server.
const context=id=>'wealthwise-backup-v1:'+id
export function archiveFor(id,data){
  const payload=gzipSync(JSON.stringify({version:1,created:new Date().toISOString(),data})).toString('base64')
  return 'WW1.'+seal(payload,context(id))
}
export function readArchive(id,archive){
  try{
    if(typeof archive!=='string'||!/^WW1\.[A-Za-z0-9+/]+=*$/.test(archive))throw Error()
    const bytes=Buffer.from(unseal(archive.slice(4),context(id)),'base64')
    const result=JSON.parse(gunzipSync(bytes,{maxOutputLength:4050000}).toString('utf8'))
    if(result.version!==1||!['assets','transactions','reviews','processed'].every(k=>Array.isArray(result.data[k])))throw Error()
    return result
  }catch{throw error('This backup is invalid or belongs to another account or server key.')}
}
export default safe(async req=>{
  if(req.method!=='POST')throw error('Method not allowed.',405)
  const who=await identify(req)
  originCheck(req);accountCheck(req,who)
  const {id}=who
  await limit(id,'backup',15)
  const input=await body(req,5500100)
  if(input.action==='download'){
    const archive=archiveFor(id,(await load(id)).data)
    if(archive.length>5500000)throw error('This workspace exceeds the backup download size.',413)
    return json({archive})
  }
  const {created,data}=readArchive(id,input.archive)
  if(input.action==='preview')return json({created,assets:data.assets.length,transactions:data.transactions.length,reviews:data.reviews.length})
  if(input.action!=='restore'||input.confirm!==true)throw error('Confirm the restore first.')
  const current=await load(id)
  if(input.revision!==current.revision)throw error('Refresh and preview the backup again before restoring.',409)
  // Preserve import deduplication across the restore. The active Gmail
  // connection and its current search cursor are independent of the ledger.
  data.processed=[...new Set([...data.processed,...current.data.processed])].slice(-5000)
  const saved=await commit(id,data,input.revision)
  return json({revision:saved.revision})
})
export const config={path:'/api/backup',method:'POST'}
