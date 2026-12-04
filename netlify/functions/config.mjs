import {env,json} from '../../server/core.mjs';

export default async()=>{
 let chatgptInstallUrl=null;
 const installUrl=env('CHATGPT_INSTALL_URL');
 if(env('CHATGPT_OAUTH_CLIENT_ID')&&installUrl){
   try{
     const url=new URL(installUrl);
     if(url.origin==='https://chatgpt.com'&&!url.username&&!url.password)chatgptInstallUrl=url.href;
   }catch{
     // An invalid deployment value leaves direct linking unavailable.
   }
 }
 let chatgptCallbackUrl=null;
 const chatgptClientId=env('CHATGPT_OAUTH_CLIENT_ID')||null;
 try{
   const callback=new URL(env('CHATGPT_OAUTH_CALLBACK_URL'));
   if(callback.origin==='https://chatgpt.com'&&!callback.username&&!callback.password&&!callback.search&&!callback.hash)chatgptCallbackUrl=callback.href;
 }catch{}
 return json({chatgptClientId,chatgptCallbackUrl,supabaseUrl:env('SUPABASE_URL')||null,publishableKey:env('SUPABASE_PUBLISHABLE_KEY')||null,chatgptInstallUrl});
};
export const config={path:'/api/config',method:'GET'};
