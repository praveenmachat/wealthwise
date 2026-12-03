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
 return json({supabaseUrl:env('SUPABASE_URL')||null,publishableKey:env('SUPABASE_PUBLISHABLE_KEY')||null,chatgptInstallUrl});
};
export const config={path:'/api/config',method:'GET'};
