const cacheName='wealthwise-private-47'
const files=['/','/style.css','/mark.svg','/app.mjs','/movement-ui.mjs','/movements.mjs','/trade-ui.mjs','/trade-parser.mjs','/trades.mjs','/positions.mjs','/position-forms.mjs','/operations.mjs','/insights.mjs','/feature-ui.mjs','/entry.mjs','/launch.mjs','/views.mjs','/payday.mjs','/help.mjs','/icons.mjs','/ledger.mjs','/parse.mjs','/ocr.mjs','/asset-scan.mjs','/manifest.webmanifest','/icon-192.png','/icon-512.png']
self.addEventListener('install', e=>e.waitUntil((async()=>{
  const c=await caches.open(cacheName)
  await c.addAll(files)
  await c.add('/manrope.woff2').catch(()=>{})
  await self.skipWaiting()
})()))
self.addEventListener('activate', e=>e.waitUntil((async()=>{
  await Promise.all((await caches.keys()).filter(k=>k.startsWith('wealthwise') && k!==cacheName).map(k=>caches.delete(k)))
  await self.clients.claim()
})()))
self.addEventListener('fetch', e=>{
  const url=new URL(e.request.url)
  if(e.request.method!=='GET'||url.origin!==self.location.origin||url.search||!files.concat('/manrope.woff2').includes(url.pathname))return
  e.respondWith(fetch(e.request).catch(async()=>await caches.match(e.request)||Response.error()))
})

