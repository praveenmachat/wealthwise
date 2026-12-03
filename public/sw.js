const CACHE='wealthwise-shell-v4';
const SHELL=['/','/style.css','/app.mjs?v=4','/domain.mjs','/gmail-import.mjs','/icon.svg'];
self.addEventListener('install',event=>{event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)));self.skipWaiting();});
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 await Promise.all((await caches.keys()).filter(key=>key!==CACHE).map(key=>caches.delete(key)));
 await self.clients.claim();
 const clients=await self.clients.matchAll({type:'window'});
 await Promise.all(clients.map(client=>client.navigate(client.url)));
})()));
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(event.request.method!=='GET'||url.origin!==location.origin||url.pathname.startsWith('/api/')||url.pathname.startsWith('/.netlify/'))return;
 event.respondWith(fetch(event.request).catch(()=>caches.match(event.request).then(response=>response||new Response('Offline. Reconnect to continue.',{status:503}))));
});
