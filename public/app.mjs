import {checkBankEntry,readBankSms,saveBankEntry,smsAccount} from './bank-sms.mjs';
import {emailAddress,gmailImportPrompt} from './gmail-import.mjs';
import {configureAssetFields} from './asset-fields.mjs';
import {installImagePaste,selectedImage} from './image-input.mjs';
import {convertedAmount,inrAmount} from './currency.mjs';
import {TYPES,CURRENCIES,LIABILITY,emptyState,sampleState,totals,cashflow,mutate,applyProposal,dueLoans,asset} from './domain.mjs';
const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today=()=>new Date().toLocaleDateString('en-CA'),uid=()=>crypto.randomUUID();
let authClient=null,fx=null;
let state=emptyState(),revision=0,session=null,config={},mode='preview',page='home',assetFilter='all',chat=[],busy=false;
const sessionKey='ww-next-session';
const rememberedKey='ww-next-remembered-session';
const rememberDuration=30*24*60*60*1000;
let rememberUntil=0,expiryTimer,refreshing;
function rememberedSession(){
 try{
   const saved=JSON.parse(localStorage.getItem(rememberedKey));
   if(saved?.until>Date.now()&&saved.session?.refresh_token)return saved;
   if(saved)localStorage.removeItem(rememberedKey);
 }catch{}
 return null;
}
const remembered=rememberedSession();
try{
 session=JSON.parse(sessionStorage.getItem(sessionKey));
 if(!session&&remembered){
   session=remembered.session;
   rememberUntil=remembered.until;
   scheduleExpiry();
 }
}catch{}
function scheduleExpiry(){
 clearTimeout(expiryTimer);
 if(rememberUntil)expiryTimer=setTimeout(checkExpiry,Math.max(0,Math.min(rememberUntil-Date.now(),2147483647)));
}
function checkExpiry(){
 if(rememberUntil&&rememberUntil<=Date.now()){
   clearSession();
   notify('Your 30-day sign-in expired. Please sign in again.');
 }else scheduleExpiry();
}
window.addEventListener('focus',checkExpiry);
window.addEventListener('storage',event=>{
 if(event.key!==rememberedKey||!rememberUntil)return;
 const saved=rememberedSession();
 if(!saved||saved.until!==rememberUntil||saved.session.user.id!==session?.user?.id)clearSession(false);
 else session=saved.session;
});
const nav=[['home','◫','Overview'],['assets','◇','My portfolio'],['activity','↗','Activity'],['assistant','✦','Assistant'],['review','☑','Review inbox'],['settings','⚙','Connections']];
const symbols={bank:'▤',fd:'◷',property:'⌂',metal:'◇',vehicle:'↗',stock:'⌁',fund:'◫',insurance:'♧',loan:'↙',card:'▱',other:'◌'};
const fmt=(n,c=state.settings.currency)=>{
 const value=n/100,absolute=Math.abs(value);
 if(c==='INR'&&absolute>=100000){const crore=absolute>=10000000;return (value<0?'−':'')+'₹'+(absolute/(crore?10000000:100000)).toFixed(2)+(crore?' Cr':' Lakh');}
 return new Intl.NumberFormat('en-IN',{style:'currency',currency:c,maximumFractionDigits:2}).format(value);
};
const options=(values,selected)=>values.map(x=>`<option value="${esc(Array.isArray(x)?x[0]:x)}" ${(Array.isArray(x)?x[0]:x)===selected?'selected':''}>${esc(Array.isArray(x)?x[1]:x)}</option>`).join('');
function notify(msg){$('#notice').textContent=msg;$('#notice').classList.add('show');clearTimeout(notify.timer);notify.timer=setTimeout(()=>$('#notice').classList.remove('show'),6500);}
function labelControls(root){for(const [i,label]of [...root.querySelectorAll('label:not([for])')].entries()){const input=label.querySelector('input,select,textarea')||label.nextElementSibling;if(input?.matches('input,select,textarea')){if(!input.id)input.id='field-'+(root.id||'main')+'-'+i;label.htmlFor=input.id;}}}
function modal(html){$('#dialog-content').innerHTML=html;labelControls($('#dialog-content'));$('#dialog').showModal();}
function heading(title,subtitle,action=''){return `<div class="page-title"><div><p class="eyebrow">YOUR MONEY, CLEARLY</p><h1>${title}</h1><div class="sub">${subtitle}</div></div>${action}</div>`;}
function accountRow(a){return `<div class="list-row"><span class="row-icon">${symbols[a.type]}</span><div class="row-info"><strong>${esc(a.name)}</strong><small>${TYPES[a.type]} · ${esc(a.institution||'Manually tracked')}</small>${a.type==='loan'&&a.nextInstallmentDate?'<small>'+a.remainingMonths+' months remaining · Next '+esc(a.nextInstallmentDate)+' · '+fmt(a.installmentAmount,a.currency)+'</small>':''}</div><div class="row-value">${fmt(a.amount,a.currency)}<small>As of ${esc(a.asOf)}</small></div><button class="edit" data-edit="${a.id}" aria-label="Edit ${esc(a.name)}">Edit</button></div>`;}
function txRow(t){return `<div class="list-row"><span class="row-icon">${t.kind==='income'?'↙':t.kind==='transfer'?'⇄':'↗'}</span><div class="row-info"><strong>${esc(t.name)}</strong><small>${esc(t.category)} · ${esc(t.date)}</small></div><div class="row-value ${t.kind==='income'?'positive':''}">${t.kind==='income'?'+':t.kind==='expense'?'−':''}${fmt(t.amount,t.currency)}<small>${t.kind}</small></div><button class="edit" data-tx-edit="${t.id}">Edit</button></div>`;}
function empty(text){return `<div class="empty"><span class="big">◌</span>${text}</div>`;}
function home(){
 const cur=state.settings.currency,flow=cashflow(state,cur,today().slice(0,7)),assets=state.assets.filter(a=>!a.archived&&a.currency===cur),pending=state.proposals.filter(p=>p.status==='pending').length;
 const active=state.assets.filter(a=>!a.archived);
 const summary=convertedSummary(active,cur);
 const localAssets=totals({assets},cur).assets;
 const debtByCurrency=[...new Set(active.filter(a=>LIABILITY.has(a.type)).map(a=>a.currency))]
   .map(currency=>fmt(totals({assets:active},currency).liabilities,currency)).join(' + ');
 const heroValue=value=>value===null?'Unavailable':fmt(value,cur);
 const hasForeignBalances=active.some(a=>a.amount!==0&&a.currency!==cur);
 const rateNote=summary.net===null
   ?'Exchange rates unavailable. <button data-act="rates">Retry conversion</button>'
   :hasForeignBalances?'Converted balances are estimates. Rates as of '+esc(fx.asOf.slice(0,10))+'.':'Assets minus liabilities.';
 const colors=['#184e45','#91aa83','#cfb784','#b0c3b2','#708f89','#dfcfad'];const types=[...new Set(assets.filter(a=>!LIABILITY.has(a.type)).map(a=>a.type))];
 return heading('A little clarity. A lot of possibility.','Your everyday money and your bigger picture, in one place.')+
 `<section class="hero"><div><p class="eyebrow">YOUR NET WORTH · ${cur}</p><div class="net-value">${heroValue(summary.net)}</div><div class="sub">${rateNote}</div></div><div class="hero-breakdown"><div><small>TOTAL ASSETS</small><strong>${heroValue(summary.assets)}</strong></div><div><small>YOU OWE</small><strong>${summary.liabilities===null?debtByCurrency:heroValue(summary.liabilities)}</strong></div></div></section>
 <section class="quick-actions" aria-label="Quick capture"><button class="quick" data-act="receipt"><span class="quick-icon">▧</span><span>Scan a bill<small>Capture it. We'll help sort it.</small></span></button><button class="quick" data-act="expense"><span class="quick-icon">−</span><span>Add expense<small>A little spent, clearly tracked.</small></span></button><button class="quick" data-act="income"><span class="quick-icon">+</span><span>Add income<small>Make every inflow count.</small></span></button></section>
 <div class="grid"><div><section class="panel"><div class="panel-heading"><h2>Your wealth, at a glance</h2><button data-page="assets">View portfolio ↗</button></div><div class="bar">${types.map((type,i)=>`<span style="width:${localAssets?assets.filter(a=>a.type===type).reduce((s,a)=>s+a.amount,0)/localAssets*100:0}%;background:${colors[i%colors.length]}"></span>`).join('')}</div><div class="legend">${types.map((type,i)=>`<span><i style="background:${colors[i%colors.length]}"></i>${TYPES[type]}</span>`).join('')}</div>${assets.slice(0,3).map(accountRow).join('')||empty('Start with a bank account or an investment.')}<div class="stats-line">${assets.length} assets and liabilities · Values keep their original currency</div></section><section class="panel"><div class="panel-heading"><h2>Recent activity</h2><button data-page="activity">View all ↗</button></div>${[...state.transactions].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,3).map(txRow).join('')||empty('Your next everyday moment starts here.')}</section></div>
 <div><section class="panel"><div class="panel-heading"><h2>This month's flow</h2><span class="badge">${new Date().toLocaleDateString('en',{month:'short',year:'numeric'})}</span></div><div class="metric"><div><small>↙ Money in</small><strong class="positive">${fmt(flow.income)}</strong></div><div><small>↗ Money out</small><strong>${fmt(flow.expense)}</strong></div></div><div class="bar"><span style="width:${flow.income?Math.min(100,flow.expense/flow.income*100):0}%;background:#cfb784"></span></div><div class="sub">${flow.income?fmt(flow.income-flow.expense)+' remaining from recorded income.':'Add income and expenses to see your monthly flow.'} Transfers are excluded.</div></section><section class="panel"><div class="panel-heading"><h2>✦ A helping hand</h2><span class="badge amber">${pending} to review</span></div><p class="sub">Your assistant can turn statements and receipts into updates. You stay in control of anything uncertain.</p><button class="primary" data-page="assistant">Talk to your assistant ↗</button><div class="callout"><strong>Connect once. Stay up to date.</strong>Choose the financial emails to check. See the source behind every proposed update.<br><button data-page="settings">Manage Gmail connection →</button></div></section></div></div>`;
}
function inrRow(a){
 const amount=inrAmount(a.amount,a.currency,fx);
 if(amount===null)return '<div class="list-row"><div class="row-info"><strong>'+esc(a.name)+'</strong><small>INR conversion unavailable</small></div><button data-edit="'+a.id+'">Edit</button></div>';
 return accountRow({...a,amount,currency:'INR',installmentAmount:a.installmentAmount==null?null:inrAmount(a.installmentAmount,a.currency,fx)});
}
function portfolioRows(items){
 if(assetFilter!=='all')return items.map(accountRow).join('');
 const stocks=items.filter(a=>a.type==='stock'&&a.currency==='INR');
 return items.filter(a=>!stocks.includes(a)).map(inrRow).join('')+(stocks.length?'<div class="list-row"><span class="row-icon">⌁</span><div class="row-info"><strong>Indian stocks</strong><small>'+stocks.length+' holdings</small></div><div class="row-value">'+fmt(stocks.reduce((sum,a)=>sum+a.amount,0),'INR')+'</div><button data-filter="stock">View stocks</button></div>':'');
}
function convertedSummary(items,currency){
 const converted=items.map(a=>({...a,amount:convertedAmount(a.amount,a.currency,currency,fx),currency}));
 const summary=totals({assets:converted},currency);
 const assetsMissing=converted.some(a=>a.amount===null&&!LIABILITY.has(a.type));
 const debtsMissing=converted.some(a=>a.amount===null&&LIABILITY.has(a.type));
 return {assets:assetsMissing?null:summary.assets,liabilities:debtsMissing?null:summary.liabilities,net:assetsMissing||debtsMissing?null:summary.net};
}
function portfolioSummary(items){
 if(assetFilter==='all'){
 const t=convertedSummary(items,'INR');
 if(t.net===null)return '<section class="panel"><h2>Portfolio summary · INR</h2><p>Exchange rates are unavailable. Combined totals will appear when rates load.</p><button data-act="rates">Retry conversion</button></section>';
 return '<section class="panel"><h2>Portfolio summary · INR</h2><div class="portfolio-summary"><div><small>Total assets</small><strong>'+fmt(t.assets,'INR')+'</strong></div><div><small>Total liabilities</small><strong>'+fmt(t.liabilities,'INR')+'</strong></div><div><small>Net value</small><strong>'+fmt(t.net,'INR')+'</strong></div></div><p class="sub">'+items.length+' records · '+(fx?'Exchange rates as of '+esc(fx.asOf.slice(0,10))+' · <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">Rates by ExchangeRate-API</a>':'All balances are in INR')+'. Original balances are preserved for editing. Converted values are estimates.</p></section>';
 }

 const currencies=[...new Set(items.map(a=>a.currency))];
 return '<section class="panel"><div class="panel-heading"><h2>'+esc(assetFilter==='all'?'Portfolio summary':TYPES[assetFilter]+' summary')+'</h2><span class="badge">'+items.length+' records</span></div>'+
 currencies.map(cur=>{const group=items.filter(a=>a.currency===cur),t=totals({assets:group},cur),dates=group.map(a=>a.asOf).sort();
 return '<div class="portfolio-summary"><div><small>'+esc(cur)+' · '+group.length+' records</small><strong>'+fmt(LIABILITY.has(assetFilter)?t.liabilities:t.assets,cur)+'</strong><small>'+(LIABILITY.has(assetFilter)?'Outstanding balance':'Current asset value')+'</small></div>'+
 (assetFilter==='all'?'<div><small>Liabilities</small><strong>'+fmt(t.liabilities,cur)+'</strong></div><div><small>Net value</small><strong>'+fmt(t.net,cur)+'</strong></div>':'')+
 '<div><small>Valuation dates</small><span>'+esc(dates[0])+(dates[0]!==dates.at(-1)?' to '+esc(dates.at(-1)):'')+'</span></div></div>';
 }).join('')+'<p class="sub">Currencies are shown separately; no exchange conversion. Values are saved balances, not live market prices.</p></section>';
}
function portfolio(){const items=state.assets.filter(a=>!a.archived&&(assetFilter==='all'||a.type===assetFilter));return heading('Everything you’re building.','Assets, obligations and future plans. All with their own place.','<button class="primary" data-act="asset">+ Add asset / liability</button>')+`<div class="filters"><button data-filter="all" class="${assetFilter==='all'?'active':''}">All</button>${Object.entries(TYPES).map(([k,v])=>`<button data-filter="${k}" class="${assetFilter===k?'active':''}">${v}</button>`).join('')}</div>${portfolioSummary(items)}<section class="panel">${portfolioRows(items)||empty('Nothing here yet. Add your first account or asset.')}</section><section class="panel"><div class="panel-heading"><h2>SIP & recurring investments</h2><button data-act="sip">+ Add plan</button></div><p class="sub">Contributions are plans, not additional assets. Fund units are counted in your portfolio.</p>${state.plans.map(p=>`<div class="list-row"><span class="row-icon">↻</span><div class="row-info"><strong>${esc(p.name)}</strong><small>Monthly · Day ${p.day}</small></div><span>${assetFilter==='all'?(inrAmount(p.amount,p.currency,fx)===null?'Conversion pending':fmt(inrAmount(p.amount,p.currency,fx),'INR')):fmt(p.amount,p.currency)}</span></div>`).join('')||empty('Link a contribution plan to a mutual fund.')}</section>`;}
function activity(){return heading('The everyday adds up.','Income, spending and transfers, without counting the same money twice.','<div class="actions"><button data-act="bank-sms">Import bank SMS</button><button class="primary" data-act="expense">+ Add entry</button></div>')+`<section class="panel">${[...state.transactions].sort((a,b)=>b.date.localeCompare(a.date)).map(txRow).join('')||empty('Record an expense, income or transfer to get started.')}</section>`;}
function assistant(){return heading('A conversation about your money.','Ask a question, describe a change, or bring a bill.')+`<section class="panel chat-shell"><div class="chat-messages" id="chat-messages"><div class="bubble">Hi, I’m your WealthWise assistant. Tell me what you’d like to record, or ask about your portfolio. I’ll show any proposed changes before uncertain details are saved.</div>${chat.map(m=>`<div class="bubble ${m.role==='user'?'user':''}">${esc(m.text)}</div>`).join('')}</div><form class="chat-form" id="chat-form"><textarea name="message" aria-label="Message your assistant" placeholder="e.g. I spent 320 INR on groceries today" required maxlength="6000"></textarea><button type="button" data-act="receipt">▧ Add a bill</button><button class="primary" type="submit">Send ↗</button></form><div class="suggestions"><button data-prompt="Summarise my financial position">My financial picture</button><button data-act="bank-sms">Paste bank/card SMS</button><button data-act="sync">Sync from Gmail</button><button data-page="review">Review suggested updates</button></div></section><div class="callout">${mode==='preview'?'Preview: AI and Gmail are not connected. You can try manual entry and the portfolio screens.':'Financial emails and bills are treated as evidence. Your assistant cannot send email or make payments.'}</div>`;}
function proposalSummary(p){
 const d=p.command.data,amount=Number(d.amount);
 return '<div class="portfolio-summary"><div><small>'+esc(TYPES[d.type]||d.kind||'Update')+'</small><strong>'+esc(d.name||'Account')+'</strong></div><div><small>Balance / amount</small><strong>'+esc(Number.isFinite(amount)?fmt(Math.round(amount*100),d.currency):'Needs review')+'</strong></div><div><small>As of</small><span>'+esc(d.asOf||d.date||'Confirm date')+'</span></div></div>';
}
function openProposalReview(id){
 const p=state.proposals.find(p=>p.id===id&&p.status==='pending');if(!p)throw new Error('This update is no longer pending.');
 assetForm(p.command.id,asset(p.command.data,p.command.id||''));
 const f=$('#asset-form');f.id='proposal-edit-form';f.dataset.proposal=p.id;f.querySelector('[data-archive]')?.remove();$('#dialog-content [data-act="asset-screenshot"]')?.remove();
 $('#dialog-content h2').textContent='Review and approve';
 const intro=$('#dialog-content p.sub');if(intro)intro.textContent='Check these details, correct anything needed, then approve to save to your account.';
 f.querySelector('button[type="submit"]').textContent='Approve and save';
 const source=document.createElement('p');source.className='sub';source.textContent='Source: '+(p.source||'Assistant')+'. '+(p.evidence||'');f.prepend(source);
}
function review(){return heading('A quick second look.','Check the details. Keep your financial picture accurate.')+state.proposals.filter(p=>p.status==='pending').map(p=>`<section class="panel"><div class="panel-heading"><h2>${esc(p.title||'Proposed update')}</h2><span class="badge amber">Needs review</span></div><p class="sub">${esc(p.reason||'Please verify the extracted details.')}</p>${proposalSummary(p)}<p class="source">Source: ${esc(p.source)} · ${esc(p.createdAt)}<br>${esc(p.evidence||'')}</p><div class="review-actions">${p.command.action==='asset.save'?'<button class="primary" data-proposal-edit="'+p.id+'">Review and approve</button>':'<button class="primary" data-approve="'+p.id+'">Approve update</button>'}<button data-reject="${p.id}">Dismiss</button></div></section>`).join('')+(state.proposals.some(p=>p.status==='pending')?'':`<section class="panel">${empty('All clear. New uncertain updates will appear here.')}</section>`)+`<section class="panel"><div class="panel-heading"><h2>Change history</h2></div>${state.audit.slice(0,20).map(a=>`<div class="list-row"><span class="row-icon">✓</span><div class="row-info"><strong>${esc(a.after?.name||a.action)}</strong><small>${esc(a.source)} · ${new Date(a.at).toLocaleString()}</small></div><span class="badge">Saved</span></div>`).join('')||empty('Every saved change leaves a record here.')}</section>`;}
function gmailImportPanel(){return `<section class="panel"><h2>Manual Gmail import with ChatGPT</h2>
<p class="sub">Optional. Connect Gmail in ChatGPT using a paid plan with Gmail available. Review the generated prompt before copying it. It includes WealthWise account names and IDs to help match balances.</p>
<form id="gmail-prompt-form" class="form">
<label>Sender email addresses (comma-separated)</label>
<input name="senders" required maxlength="1000" placeholder="statements@example.com, alerts@example.com">
<label>Days to look back</label><input name="days" type="number" min="1" max="90" value="30" required>
<button type="submit">Generate prompt</button>
<label>Prompt to copy into ChatGPT</label><textarea id="gmail-import-prompt" rows="6" readonly></textarea>
<p><a href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">Open ChatGPT</a></p>
</form>
<form id="gmail-file-form" class="form">
<label>JSON file from ChatGPT</label><input name="file" type="file" accept=".json,application/json" required>
<button class="primary" type="submit">Send to review inbox</button>
</form>
${config.gmailConnected?'<p class="sub">An older WealthWise Gmail connection is still linked.</p><button data-act="disconnect">Disconnect old Gmail connection</button>':''}
</section>`;}
function chatgptConnectionPanel(){
 const installUrl=config.chatgptInstallUrl;
 const action=session&&installUrl
   ?`<a class="primary" href="${esc(installUrl)}" target="_blank" rel="noopener noreferrer">Connect your ChatGPT</a>`
   :'<button class="primary" type="button" disabled>Connect your ChatGPT</button>';
 return `<section class="panel"><h2>Your ChatGPT account</h2>
 <p class="sub">${installUrl?(session?'Authorize WealthWise in your own ChatGPT account to send drafts to your Review inbox.':'Sign in to WealthWise to connect your ChatGPT account.'):'Direct linking isn’t available yet. To import Gmail updates now, use the JSON import below.'}</p>${action}</section>`;
}
function settings(){return heading('Connected, on your terms.','Choose what to track and what your assistant can update.')+chatgptConnectionPanel()+`<div class="grid">${gmailImportPanel()}<section class="panel"><h2>Your preferences</h2><form class="form" id="settings-form"><label>Home currency</label><select name="currency">${options(CURRENCIES,state.settings.currency)}</select><label>Your timezone</label><input name="timezone" value="${esc(state.settings.timezone)}" required><label class="check"><input type="checkbox" name="autoSave" ${state.settings.autoSave?'checked':''}>Auto-save independently verified updates</label><p>Uncertain values always go to the review inbox. Model confidence alone is not verification.</p><button class="primary" type="submit">Save preferences</button></form></section></div><section class="panel"><h2>Biometric sign-in</h2><p class="sub">Add a passkey on this phone. Your device can verify you with fingerprint, face unlock, or its screen lock. WealthWise never receives your biometric data.</p><button class="primary" data-act="passkey-register" ${!session||!authClient||!window.PublicKeyCredential?'disabled':''}>Add passkey on this device</button><p class="sub">${!window.PublicKeyCredential?'Passkeys are not supported by this browser.':!authClient?'Passkey setup is unavailable until the app is configured.':'Register while signed in, then use “Sign in with passkey” next time.'}</p></section><section class="panel"><h2>Your data belongs to you</h2><p class="sub">Export your portfolio, transactions and change history.</p><button data-act="export">Download my data</button></section>`;}
function render(){
 page=location.hash.slice(1)||'home';if(!nav.some(n=>n[0]===page))page='home';
 for(const selector of ['#navigation','#mobile-nav'])$(selector).innerHTML=nav.filter(n=>selector!=='#mobile-nav'||n[0]!=='settings').map(([id,sym,name])=>`<button data-page="${id}" class="${page===id?'active':''}" ${page===id?'aria-current="page"':''}><span class="symbol">${sym}</span><span>${selector==='#mobile-nav'?({home:'Home',assets:'Portfolio',activity:'Activity',assistant:'Assistant',review:'Review'}[id]):name}</span>${id==='review'&&state.proposals.filter(p=>p.status==='pending').length?'<span class="badge">'+state.proposals.filter(p=>p.status==='pending').length+'</span>':''}</button>`).join('');
 $('#main').innerHTML=(mode==='preview'?'<div class="preview-tag"><span>INTERACTIVE PREVIEW · Sample data, not your accounts</span><div class="auth-options"><button class="primary" data-act="account">Sign in</button><button data-act="signup">Create account</button></div></div>':'')+(['home','assets','review'].includes(page)?loanDuePanel():'')+({home,assets:portfolio,activity,assistant,review,settings}[page])();
 $('#currency').innerHTML=options(CURRENCIES,state.settings.currency);$('#mode-label').textContent=mode==='preview'?'Preview workspace':'Private cloud workspace';
 $('#account-button span').textContent=session?.user?.email||'Sign in';
 labelControls($('#main'));
}
async function api(path,body){
 checkExpiry();
 const requestUser=session?.user?.id;
 if(session&&session.expires_at*1000<Date.now()+60000)await refreshSession();
 if(requestUser!==session?.user?.id)throw new Error('Account changed. Please retry.');
 const r=await fetch('/api/'+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(session?{Authorization:'Bearer '+session.access_token}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});const j=await r.json();if(requestUser!==session?.user?.id)throw new Error('Account changed. Please retry in your current account.');if(!r.ok)throw new Error(j.error||'The request could not be completed.');return j;
}
function setSession(s,until=0){
 if(until){
   try{localStorage.setItem(rememberedKey,JSON.stringify({session:s,until}));}
   catch{until=0;notify('This browser could only keep you signed in for this tab.');}
 }
 if(until)sessionStorage.removeItem(sessionKey);
 else{
   try{localStorage.removeItem(rememberedKey);}catch{}
   sessionStorage.setItem(sessionKey,JSON.stringify(s));
 }
 session=s;
 rememberUntil=until;
 scheduleExpiry();
 if(authClient&&s?.access_token&&s?.refresh_token)void authClient.auth.setSession({access_token:s.access_token,refresh_token:s.refresh_token});
}
function clearSession(removeRemembered=true){
 session=null;
 rememberUntil=0;
 clearTimeout(expiryTimer);
 sessionStorage.removeItem(sessionKey);
 if(removeRemembered){try{localStorage.removeItem(rememberedKey);}catch{}}
 if(authClient)void authClient.auth.signOut({scope:'local'}).catch(()=>{});
 chat=[];
 revision=0;
 state=sampleState();
 mode='preview';
 $('#dialog').close();
 render();
}
function refreshSession(){
 if(refreshing)return refreshing;
 const userId=session.user.id,until=rememberUntil;
 const refresh=async()=>{
   if(userId!==session?.user?.id||until!==rememberUntil)throw new Error('Account changed. Please retry.');
   if(until){
     const saved=rememberedSession();
     if(saved?.until!==until||saved.session.user.id!==userId){clearSession(false);throw new Error('Please sign in again.');}
     session=saved.session;
   }
   if(session.expires_at*1000>=Date.now()+60000)return;
   const previous=session;
   let next;
   try{next=await authRequest('/token?grant_type=refresh_token',{refresh_token:previous.refresh_token});}
   catch(err){
     if(session===previous&&[400,401,403].includes(err.status))clearSession();
     throw err;
   }
   if(session!==previous||until!==rememberUntil)throw new Error('Account changed. Please retry.');
   if(until&&until<=Date.now()){checkExpiry();throw new Error('Please sign in again.');}
   setSession(next,until);
 };
 refreshing=(until&&navigator.locks?navigator.locks.request(rememberedKey,refresh):refresh()).finally(()=>{refreshing=null;});
 return refreshing;
}
async function authRequest(path,body){if(!config.supabaseUrl)throw new Error('Account service is not configured for this preview yet.');const r=await fetch(config.supabaseUrl+'/auth/v1'+path,{method:'POST',headers:{apikey:config.publishableKey,'Content-Type':'application/json'},body:JSON.stringify(body)});if(r.status===204)return null;const j=await r.json();if(!r.ok)throw Object.assign(new Error(j.msg||j.message||j.error_description||'Account request failed.'),{status:r.status});return j;}
async function save(command){if(busy)throw new Error('Please wait for the current save.');busy=true;try{const requestId=uid();if(mode==='preview'){const meta={id:requestId,now:new Date().toISOString(),source:'preview'};state=command.action==='bank-sms.import'?saveBankEntry(state,command.data,meta):mutate(state,command,meta);}else{const r=await api('workspace',{command,revision,requestId});state=r.data;revision=r.revision;}render();notify(mode==='preview'?'Saved in this preview session only.':'Saved to your private account.');}finally{busy=false;}}
function cardFields(a){
 const amounts=[['creditLimit','Credit limit'],['availableCredit','Available credit'],['availableCashLimit','Available cash limit'],['amountDue','Statement amount due'],['minimumPayment','Minimum payment']];
 const dates=[['statementDate','Last statement date'],['paymentDueDate','Payment due date']];
 const texts=[['cardholder','Cardholder name'],['cardType','Card type (primary / supplementary)'],['cardStatus','Card status']];
 return '<fieldset id="card-fields" '+(a?.type==='card'?'':'hidden')+'><legend>Credit card details</legend><label>What does the balance above represent?</label><select name="balanceBasis">'+options([['','Choose / unknown'],['outstanding','Total outstanding balance'],['statement_due','Statement amount due only']],a?.balanceBasis||'')+'</select><p>Credit limit and available credit are not assets or money owed. Statement amount due may differ from total outstanding.</p>'+
 amounts.map(([key,label])=>'<label>'+label+'</label><input name="'+key+'" type="number" min="0" step=".01" value="'+(a?.[key]!=null?a[key]/100:'')+'">').join('')+
 dates.map(([key,label])=>'<label>'+label+'</label><input name="'+key+'" type="date" value="'+esc(a?.[key]||'')+'">').join('')+
 texts.map(([key,label])=>'<label>'+label+'</label><input name="'+key+'" value="'+esc(a?.[key]||'')+'">').join('')+
 '<label>Expiry month</label><input name="expiryMonth" type="month" value="'+esc(a?.expiryMonth||'')+'"><p>Only the last four card digits are saved in the account reference. Do not enter a PIN or security code.</p></fieldset>';
}
function loanFields(a){
 return '<fieldset id="loan-fields" '+(a?.type==='loan'?'':'hidden')+'><legend>Loan repayment schedule</legend><label>Remaining tenure (months)</label><input name="remainingMonths" type="number" min="0" max="1200" step="1" value="'+(a?.remainingMonths??'')+'"><label>Next installment date</label><input name="nextInstallmentDate" type="date" value="'+esc(a?.nextInstallmentDate||'')+'"><label>Installment amount</label><input name="installmentAmount" type="number" min=".01" step=".01" value="'+(a?.installmentAmount!=null?a.installmentAmount/100:'')+'"><p>The outstanding balance above is kept separately from installments, which can include interest.</p></fieldset>';
}
function loanDuePanel(){
 const loans=dueLoans(state);if(!loans.length)return '';
 return '<section class="panel"><h2>Loan installments to check</h2><p class="sub">Confirm whether these payments have been made.</p>'+loans.map(a=>'<div class="list-row"><div class="row-info"><strong>'+esc(a.name)+'</strong><small>Due '+esc(a.nextInstallmentDate)+(a.installmentStatus==='unpaid'?' · Not paid':' · Awaiting confirmation')+'</small></div><div class="row-value">'+(page==='assets'&&assetFilter==='all'?(inrAmount(a.installmentAmount,a.currency,fx)===null?'Conversion pending':fmt(inrAmount(a.installmentAmount,a.currency,fx),'INR')):fmt(a.installmentAmount,a.currency))+'</div><button data-loan-check="'+a.id+'">Check payment</button></div>').join('')+'</section>';
}
function loanCheck(id){
 const a=state.assets.find(a=>a.id===id);if(!a)return;
 modal('<h2>Check installment</h2><p>'+esc(a.name)+' · '+fmt(a.installmentAmount,a.currency)+' · Due '+esc(a.nextInstallmentDate)+'</p><form class="form" id="loan-check-form" data-id="'+a.id+'"><input name="dueDate" type="hidden" value="'+esc(a.nextInstallmentDate)+'"><label>Payment status</label><select name="status"><option value="paid">Paid — I confirm</option><option value="unpaid">Not paid yet</option></select><label>Payment date</label><input name="paymentDate" type="date" value="'+today()+'"><label>Updated outstanding balance (optional)</label><input name="balance" type="number" min="0" step=".01"><p>Use the bank’s confirmed balance. Leaving this blank keeps your existing balance; an installment may include interest.</p><button class="primary">Save confirmation</button></form>');
}
function screenshotTargets(){
 const f=$('#asset-image-form');if(!f)return;
 const type=f.elements.type.value,currency=f.elements.currency.value;
 f.elements.recordId.innerHTML='<option value="">Create a new record</option>'+options(state.assets.filter(a=>!a.archived&&a.type===type&&a.currency===currency).map(a=>[a.id,a.name]),'');
}
function scanFeedback(message,needsAttention=false){
 const box=$('#asset-image-result');if(!box)return;
 box.hidden=false;box.className='scan-feedback '+(needsAttention?'scan-warning':'scan-progress');
 box.setAttribute('role',needsAttention?'alert':'status');box.setAttribute('aria-live',needsAttention?'assertive':'polite');box.tabIndex=-1;
 const title=document.createElement('strong');title.textContent=needsAttention?'Action needed — scan not completed':'Reading your screenshot…';
 const detail=document.createElement('div');detail.textContent=message;
 box.replaceChildren(title,detail);
 if(needsAttention){const help=document.createElement('div');help.textContent='No balances were changed. Your image is still attached. Correct the details above and select Scan and review again.';box.append(help);box.scrollIntoView({block:'center',behavior:'smooth'});box.focus({preventScroll:true});}
}
function assetScreenshotForm(){
 modal('<h2>Scan an account screenshot</h2><p class="sub">Choose a screenshot from your phone or take a photo. The selected image is sent to our AI provider to read the details. You approve the result before any balance changes.</p><form class="form" id="asset-image-form"><label>Account type</label><select name="type" required><option value="">Choose account type</option>'+options(Object.entries(TYPES),'')+'</select><label>Account currency</label><select name="currency">'+options(CURRENCIES,state.settings.currency)+'</select><label>Where should this balance go?</label><select name="recordId"><option value="">Create a new record</option></select><label>Balance as of</label><input name="asOf" type="date" value="'+today()+'" required><p>Use the balance date, not the account opening date.</p><div class="upload-zone"><label for="account-image">Choose screenshot or photo</label><input id="account-image" name="image" type="file" accept="image/jpeg,image/png,image/webp"><button type="button" data-act="account-camera">Take a photo</button><input id="account-camera" name="camera" type="file" accept="image/*" capture="environment" hidden><button type="button" data-paste-image>Paste image</button><p>Or copy a screenshot and press Ctrl+V / Command+V here.</p><p id="image-selected" role="status"></p></div><label>Anything to add? (optional)</label><textarea name="notes" placeholder="e.g. This is my current account"></textarea><div id="asset-image-result" role="status" hidden></div><button class="primary" type="submit">Scan and review</button></form>');
}
async function accountImageData(file){
 if(!file||!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type))throw new Error('Choose an image. If HEIC cannot open, save it as JPEG or use a screenshot.');
 if(file.size>20*1024*1024)throw new Error('Choose an image smaller than 20 MB.');
 const bitmap=await createImageBitmap(file).catch(()=>{throw new Error('This image could not be opened. Use a JPEG, PNG or screenshot.');});
 const scale=Math.min(1,2400/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
 canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
 const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
 const data=canvas.toDataURL('image/jpeg',.9);if(data.length>5400000)throw new Error('This image is too large. Crop to the account details and try again.');return data;
}
function assetForm(id,draft){const a=draft||state.assets.find(a=>a.id===id);modal(`<h2>${a?'Edit your record':'Add to your bigger picture'}</h2><button type="button" data-act="asset-screenshot">▧ Upload screenshot / take photo</button><p class="sub">Or enter the details below.</p><form class="form" id="asset-form" data-id="${id||''}"><label for="asset-type">Type</label><select id="asset-type" name="type">${options(Object.entries(TYPES),a?.type||'bank')}</select><label for="asset-name">Name</label><input id="asset-name" name="name" required maxlength="160" value="${esc(a?.name||'')}"><div class="two-col"><div><label>Current value / outstanding balance</label><input name="amount" type="number" min="0" step=".01" required value="${a?a.amount/100:''}"></div><div><label>Currency</label><select name="currency">${options(CURRENCIES,a?.currency||state.settings.currency)}</select></div></div><p data-insurance-help>For insurance, enter cash/surrender value only. Coverage is separate.</p><div class="two-col"><div><label>As of date</label><input name="asOf" type="date" required value="${a?.asOf||today()}"></div><div><label>Insurance coverage (optional)</label><input name="coverage" type="number" step=".01" min="0" value="${(a?.coverage||0)/100}"></div></div>${loanFields(a)}${cardFields(a)}<label>Bank / institution (optional)</label><input name="institution" value="${esc(a?.institution||'')}"><label>Account number / reference (optional)</label><input name="accountRef" value="${esc(a?.accountRef||'')}" maxlength="80"><label>Branch (optional)</label><input name="branch" value="${esc(a?.branch||'')}"><label>IBAN (optional)</label><input name="iban" value="${esc(a?.iban||'')}"><label>Notes</label><textarea name="notes">${esc(a?.notes||'')}</textarea><div class="actions">${a?`<button type="button" data-archive="${a.id}">Archive</button>`:''}<button class="primary" type="submit">Save record</button></div></form>`);configureAssetFields($('#asset-form'));}
let bankSmsDraft;
function bankSmsForm(){
 bankSmsDraft=null;
 modal(`<h2>Import bank SMS</h2><form class="form" id="sms-paste-form"><label>Bank or credit card transaction alert</label>
 <textarea name="sms" maxlength="3000" rows="5" required></textarea>
 <p>Paste a transaction alert. The message is processed on this device.</p>
 <button class="primary" type="submit">Extract details</button></form>`);
}
function bankSmsDetails(draft){
 const accounts=state.assets.filter(smsAccount);
 const selected=draft.accountId||'';
 const accountOptions=accounts.map(a=>[a.id,a.name+' · '+TYPES[a.type]+' ('+a.currency+')']);
 modal(`<h2>Confirm transaction</h2><form class="form" id="sms-details-form">
 <label>Bank account or credit card</label><select name="accountId" required>${options([['','Choose an account'],...accountOptions],selected)}</select>
 ${accounts.length?'':'<p>Add a bank account or credit card in Portfolio before importing.</p>'}
 <label>Transaction type</label><select name="kind" required>${options([['','Choose a type'],['income','Income'],['expense','Expense'],['transfer','Transfer']],draft.kind)}</select>
 <label>Transfer direction (for transfers)</label><select name="direction">${options([['','Choose a direction'],['in','Money in'],['out','Money out']],draft.direction)}</select>
 <label>Description</label><input name="name" maxlength="160" required value="${esc(draft.name||'')}">
 <div class="two-col"><div><label>Amount</label><input name="amount" type="number" min="0.01" step="0.01" required value="${esc(draft.amount||'')}"></div>
 <div><label>Currency</label><select name="currency" required>${options([['','Choose currency'],...CURRENCIES],draft.currency)}</select></div></div>
 <label>Transaction date</label><input name="date" type="date" required value="${esc(draft.date||'')}">
 <label>Category (optional)</label><input name="category" maxlength="80" value="${esc(draft.category||'')}">
 <label>Transaction reference (optional)</label><input name="reference" maxlength="120" value="${esc(draft.reference||'')}">
 <label>Reported bank balance (if present)</label><input name="balance" type="number" min="0" step="0.01" value="${esc(draft.balance||'')}">
 <label>Card outstanding balance (if present)</label><input name="outstanding" type="number" min="0" step="0.01" value="${esc(draft.outstanding||'')}">
 <label>Card available credit (if present)</label><input name="availableCredit" type="number" min="0" step="0.01" value="${esc(draft.availableCredit||'')}">
 <p>For a credit card, enter outstanding only if the alert states what you owe. Available credit can be saved alongside a confirmed outstanding balance.</p>
 <button class="primary" type="submit">Review transaction</button></form>`);
}
function bankSmsReview(draft,result){
 bankSmsDraft=draft;
 const {account,entry,reported,credit,expected,difference,alerts,stale}=result;
 const check=reported!==undefined&&!stale;
 const needsConfirmation=check&&(difference!==0||alerts.length>0);
 const card=account.type==='card';
 const explain=difference===null?'There is no comparable starting balance.':difference===0?'The recorded activity tallies.':difference<0
   ?card?'Outstanding is lower. Check for missing payments or credits.':'The reported balance is lower. Check for missing expenses, fees or outgoing transfers.'
   :card?'Outstanding is higher. Check for missing purchases or fees.':'The reported balance is higher. Check for missing income or incoming transfers.';
 modal(`<h2>Review transaction</h2><form class="form" id="sms-review-form">
 <p>${esc(account.name)} · ${esc(entry.name)} · ${fmt(entry.amount,entry.currency)} · ${entry.date}</p>
 ${check?`<div class="callout">Saved balance (${esc(account.asOf)}) ${fmt(account.amount,entry.currency)}<br>
 Expected balance ${expected===null?'Unavailable':fmt(expected,entry.currency)}<br>SMS balance ${fmt(reported,entry.currency)}<br>
 Difference ${difference===null?'Unavailable':fmt(difference,entry.currency)}<br>${explain}${credit==null?'':'<br>Available credit '+fmt(credit,entry.currency)}</div>`:stale?'<p>The alert is older than the saved balance. You can save the transaction only.</p>':'<p>No bank balance or card outstanding balance was supplied. You can save the transaction only.</p>'}
 ${alerts?.length?`<ul>${alerts.map(alert=>`<li>${esc(alert)}</li>`).join('')}</ul>`:''}
 ${needsConfirmation?'<label class="check"><input name="confirmDifference" type="checkbox">I checked the difference and want to use the SMS balance.</label>':''}
 <div class="actions"><button type="button" data-act="sms-edit">Edit details</button>
 ${check?'<button class="primary" name="intent" value="both" type="submit">Save transaction and balance</button>':''}
 <button name="intent" value="entry" type="submit">Save transaction only</button></div></form>`);
}
function txForm(kind='expense',id){const t=state.transactions.find(t=>t.id===id);modal(`<h2>${t?'Edit entry':'A small moment, recorded.'}</h2><form class="form" id="tx-form" data-id="${id||''}"><label>Entry type</label><select name="kind">${options([['expense','Expense'],['income','Income'],['transfer','Transfer / card repayment']],t?.kind||kind)}</select><label>Description</label><input name="name" value="${esc(t?.name||'')}" placeholder="e.g. Groceries" required maxlength="160"><div class="two-col"><div><label>Amount</label><input name="amount" type="number" min=".01" step=".01" required value="${t?t.amount/100:''}"></div><div><label>Currency</label><select name="currency">${options(CURRENCIES,t?.currency||state.settings.currency)}</select></div></div><div class="two-col"><div><label>Date</label><input name="date" type="date" required value="${t?.date||today()}"></div><div><label>Category</label><input name="category" value="${esc(t?.category||'Other')}" list="categories"><datalist id="categories"><option>Food</option><option>Dining</option><option>Transport</option><option>Housing</option><option>Health</option><option>Salary</option><option>Shopping</option></datalist></div></div><label>Account (optional)</label><select name="accountId"><option value="">Not linked</option>${options(state.assets.filter(a=>!a.archived).map(a=>[a.id,a.name]),t?.accountId)}</select><label>Transaction reference (optional)</label><input name="reference" value="${esc(t?.reference||'')}"><p>This records a transaction. It does not replace a statement balance.</p><div class="actions"><button class="primary" type="submit">Save entry</button></div></form>`);}
function accountForm(intent='login'){
 if(session){
   modal(`<h2>Your account</h2><p>${esc(session.user.email)}</p><button data-act="logout">Sign out</button>`);
   return;
 }
 const signup=intent==='signup';
 const title=signup?'Create account':'Sign in';
 modal(`<h2>${title}</h2>${signup?'<p class="sub">Verify your email to access your private workspace.</p>':''}
 <form class="form" id="auth-form" data-intent="${intent}">
 <label for="auth-email">Email</label><input id="auth-email" name="email" type="email" autocomplete="email" required>
 <label for="auth-password">Password</label><input id="auth-password" name="password" type="password" minlength="10" autocomplete="${signup?'new-password':'current-password'}" required>
 ${signup?'':'<label class="check"><input type="checkbox" name="remember">Keep me signed in for 30 days</label>'}
 <div class="auth-options"><button class="primary" type="submit">${title}</button>
 ${!signup&&authClient&&window.PublicKeyCredential?'<button type="button" data-act="passkey-login">Sign in with passkey</button>':''}
 ${signup?'':'<button type="button" data-act="reset">Forgot password?</button>'}</div>
 <p id="auth-message" role="status"></p></form>`);
}
function receiptForm(){modal(`<h2>A bill. A clearer picture.</h2><p class="sub">Take a photo or choose an image. The assistant will extract a proposed expense for you to check. Images are sent to the AI provider only when you choose “Read bill”.</p><form class="form" id="receipt-form"><div class="upload-zone">▧<br><label for="bill">Photograph or upload your bill</label><input id="bill" name="bill" type="file" accept="image/jpeg,image/png,image/webp" capture="environment"><button type="button" data-paste-image>Paste image</button><p>Or press Ctrl+V / Command+V to paste a screenshot.</p></div><label>Anything to add?</label><textarea name="notes" placeholder="e.g. Paid from my everyday account"></textarea><div class="actions"><button class="primary" type="submit">Read bill ↗</button></div></form>`);}
async function sendAssistant(text,image){if(mode==='preview')throw new Error('AI extraction needs a configured server. Use Add expense to try manual entry in the preview.');const r=await api('assistant',{message:text,image,requestId:uid()});chat.push({role:'assistant',text:r.reply});if(r.data){state=r.data;revision=r.revision;}render();}
document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;try{
 if(b.dataset.page){location.hash=b.dataset.page;return;}if(b.dataset.filter){assetFilter=b.dataset.filter;render();return;}if(b.dataset.edit)return assetForm(b.dataset.edit);if(b.dataset.txEdit)return txForm('expense',b.dataset.txEdit);
 if(b.dataset.proposalEdit){openProposalReview(b.dataset.proposalEdit);return;}
 if(b.dataset.loanCheck)return loanCheck(b.dataset.loanCheck);
 if(b.dataset.archive){await save({action:'asset.archive',id:b.dataset.archive});$('#dialog').close();return;}
 if(b.dataset.approve||b.dataset.reject){
  if(busy)return;
  busy=true;const label=b.textContent;
  const controls=[...document.querySelectorAll('[data-approve],[data-reject]')];
  controls.forEach(control=>control.disabled=true);
  b.textContent=b.dataset.approve?'Saving…':'Dismissing…';b.setAttribute('aria-busy','true');
  try{
   const id=b.dataset.approve||b.dataset.reject;
   if(mode==='preview'){if(b.dataset.approve)state=applyProposal(state,id,{id:uid(),now:new Date().toISOString()});else state.proposals.find(p=>p.id===id).status='dismissed';}
   else{const r=await api('workspace',{decision:b.dataset.approve?'approve':'dismiss',proposalId:id,revision,requestId:uid()});state=r.data;revision=r.revision;}
   render();notify(mode==='preview'?'Updated in preview only.':b.dataset.approve?'Update saved to your account.':'Update dismissed.');
  }finally{busy=false;controls.forEach(control=>control.disabled=false);b.textContent=label;b.removeAttribute('aria-busy');}
  return;
 }
 if(b.dataset.prompt){$('#chat-form textarea').value=b.dataset.prompt;$('#chat-form textarea').focus();return;}
 const action=b.dataset.act;if(action==='passkey-login'){if(!authClient||!window.PublicKeyCredential)throw new Error('Passkey sign-in is not available in this browser.');const {data,error}=await authClient.auth.signInWithPasskey();if(error)throw error;if(!data?.session)throw new Error('Passkey sign-in did not return a session.');setSession(data.session,$('#auth-form [name=remember]').checked?Date.now()+rememberDuration:0);await loadCloud();$('#dialog').close();render();await showChatgptConsent();notify('Signed in with your passkey.');}if(action==='passkey-register'){if(!session||!authClient||!window.PublicKeyCredential)throw new Error('Sign in first and use a browser that supports passkeys.');const {error}=await authClient.auth.registerPasskey();if(error)throw error;notify('Passkey added on this device.');}if(action==='asset')assetForm();if(action==='asset-screenshot')assetScreenshotForm();if(action==='account-camera')$('#account-camera').click();if(action==='expense'||action==='income')txForm(action);if(action==='bank-sms')bankSmsForm();if(action==='sms-edit'&&bankSmsDraft)bankSmsDetails(bankSmsDraft);if(action==='receipt')receiptForm();if(action==='account')accountForm();if(action==='signup')accountForm('signup');
 if(action==='sip')modal(`<h2>Give your goal a rhythm.</h2><form class="form" id="sip-form"><label>Plan name</label><input name="name" required><label>Mutual fund</label><select name="assetId" required><option value="">Choose a fund</option>${options(state.assets.filter(a=>a.type==='fund'&&!a.archived).map(a=>[a.id,a.name]))}</select><label>Monthly contribution</label><input name="amount" type="number" min=".01" step=".01" required><label>Currency</label><select name="currency">${options(CURRENCIES,state.settings.currency)}</select><label>Debit day (1–28)</label><input name="day" type="number" min="1" max="28" required><div class="actions"><button class="primary">Save SIP plan</button></div></form>`);
 if(action==='logout'){clearSession();}
 if(action==='reset'){const email=$('#auth-form [name=email]');if(!email.reportValidity())return;await authRequest('/recover?redirect_to='+encodeURIComponent(location.origin+'/?recovery=1'),{email:email.value});$('#auth-message').textContent='Check your email for a reset link.';}
 if(action==='disconnect'){const result=await api('gmail',{action:'disconnect'});config.gmailConnected=false;render();notify(result.googleRevoked===false?'Disconnected from WealthWise. To remove any remaining access, check Google Account → Third-party connections.':'Gmail disconnected.');}
 if(action==='rates'){await loadRates();}
 if(action==='export'){const url=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='wealthwise-'+today()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 }catch(err){notify(err.message);}finally{b.disabled=false;}});
document.addEventListener('change',e=>{
 if(e.target.closest('#asset-image-form')){
 if(['type','currency'].includes(e.target.name))screenshotTargets();
 if(['image','camera'].includes(e.target.name)&&e.target.files[0]){const f=$('#asset-image-form');f.elements[e.target.name==='image'?'camera':'image'].value='';$('#image-selected').textContent=e.target.files[0].name+' selected';}
 }if(e.target.id==='asset-type')configureAssetFields(e.target.form);});
document.addEventListener('submit',async e=>{e.preventDefault();const f=e.target,button=e.submitter;if(button)button.disabled=true;const data=Object.fromEntries(new FormData(f));try{
 if(['asset-form','tx-form','sip-form'].includes(f.id)){await save({action:{'asset-form':'asset.save','tx-form':'transaction.save','sip-form':'plan.save'}[f.id],id:f.dataset.id||undefined,data});$('#dialog').close();}
 if(f.id==='loan-check-form'){await save({action:'loan.confirm',id:f.dataset.id,data});$('#dialog').close();}
 if(f.id==='asset-image-form'){
 if(mode==='preview')throw new Error('Sign in to scan an account screenshot.');
 const file=selectedImage(f);const image=await accountImageData(file);
 button.textContent='Reading image…';scanFeedback('Please keep this window open. This may take a moment.');
 const r=await api('assistant',{message:data.notes||'Read this screenshot and propose the selected account balance.',image,assetImport:{type:data.type,currency:data.currency,asOf:data.asOf,recordId:data.recordId||null},requestId:uid()});
 if(r.data){state=r.data;revision=r.revision;$('#dialog').close();location.hash='review';render();notify('Screenshot read. Check the details and approve to save.');const pending=state.proposals.filter(p=>p.status==='pending'&&p.source==='account-screenshot').at(-1);if(pending)openProposalReview(pending.id);}
 else scanFeedback(r.reply||'No readable balance found. Try a clearer image.',true);
 }
 if(f.id==='proposal-edit-form'){
 const r=await api('workspace',{decision:'approve',proposalId:f.dataset.proposal,data,revision,requestId:uid()});state=r.data;revision=r.revision;$('#dialog').close();render();notify('Approved and saved to your account.');
 }
 if(f.id==='sms-paste-form')bankSmsDetails(readBankSms(data.sms));
 if(f.id==='sms-details-form')bankSmsReview(data,checkBankEntry(state,data,new Date().toISOString()));
 if(f.id==='sms-review-form'){
 if(!bankSmsDraft)throw new Error('Review the transaction before saving.');
 await save({action:'bank-sms.import',data:{...bankSmsDraft,updateBalance:button?.value==='both',confirmDifference:data.confirmDifference==='on'}});
 bankSmsDraft=null;$('#dialog').close();
 }
 if(f.id==='gmail-prompt-form'){
 const senders=[...new Set(data.senders.split(',').map(value=>value.trim().toLowerCase()).filter(Boolean))];
 const days=Number(data.days);
 if(!senders.length||senders.length>20||senders.some(value=>!emailAddress.test(value)))throw new Error('Enter up to 20 valid email addresses.');
 if(!Number.isInteger(days)||days<1||days>90)throw new Error('Enter a lookback of 1 to 90 days.');
 const prompt=$('#gmail-import-prompt');
 prompt.value=gmailImportPrompt(senders,days,state.assets);
 prompt.focus();prompt.select();
 }
 if(f.id==='gmail-file-form'){
 if(mode==='preview'||!session)throw new Error('Sign in to import into your WealthWise account.');
 if(data.file.size>128000)throw new Error('Choose a JSON file under 128 KB.');
 let file;
 try{file=JSON.parse(await data.file.text());}catch{throw new Error('Choose a valid JSON file from ChatGPT.');}
 const r=await api('workspace',{emailImport:file,revision,requestId:uid()});
 state=r.data;revision=r.revision;location.hash='review';render();
 notify(r.imported?'Updates added to your review inbox.':'No new updates were found in this file.');
 }
 if(f.id==='settings-form'){data.autoSave=f.elements.autoSave.checked;data.gmailQuery=state.settings.gmailQuery;data.trustedSenders=state.settings.trustedSenders.join(', ');await save({action:'settings.save',data});}
 if(f.id==='chat-form'){chat.push({role:'user',text:data.message});await sendAssistant(data.message);}
 if(f.id==='receipt-form'){const image=await accountImageData(selectedImage(f));await sendAssistant(data.notes||'Read this bill and propose an expense.',image);$('#dialog').close();location.hash='review';}
 if(f.id==='auth-form'){const intent=f.dataset.intent;const r=await authRequest(intent==='signup'?'/signup?redirect_to='+encodeURIComponent(location.origin):'/token?grant_type=password',{email:data.email,password:data.password});if(intent==='signup'&&!r.access_token){$('#auth-message').textContent='Check your email and verify your account, then sign in.';return;}setSession(r,intent==='login'&&data.remember==='on'?Date.now()+rememberDuration:0);await loadCloud();$('#dialog').close();render();await showChatgptConsent();}
 if(f.id==='password-form'){const r=await fetch(config.supabaseUrl+'/auth/v1/user',{method:'PUT',headers:{apikey:config.publishableKey,Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify({password:data.password})});if(!r.ok)throw new Error('Could not update password. Request a new reset link.');$('#dialog').close();notify('Password updated.');}
 }catch(err){notify(err.message);if(f.id==='asset-image-form')scanFeedback(err.message,true);}finally{if(button){button.disabled=false;if(f.id==='asset-image-form')button.textContent='Scan and review';}}});
async function loadCloud(){const r=await api('workspace');state=r.data;revision=r.revision;config={...config,...r.connections};mode='cloud';}
$('#close-dialog').onclick=()=>$('#dialog').close();$('#account-button').onclick=()=>accountForm();$('#profile').onclick=()=>accountForm();
$('#currency').onchange=e=>{state.settings.currency=e.target.value;render();};window.addEventListener('hashchange',render);
let installEvent;window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installEvent=e;$('#install').hidden=false;});$('#install').onclick=async()=>{await installEvent?.prompt();$('#install').hidden=true;};
async function loadRates(){try{fx=await api('rates');render();}catch{notify('Exchange rates unavailable. INR totals will show after rates load.');}}
async function showChatgptConsent(){
 if(location.pathname!=='/oauth/consent')return;
 const authorizationId=new URLSearchParams(location.search).get('authorization_id');
 const {chatgptClientId,chatgptCallbackUrl}=config;
 if(!authorizationId||!chatgptClientId||!chatgptCallbackUrl||!authClient){
   modal('<h2>Connection unavailable</h2><p>Start a new WealthWise connection from ChatGPT.</p>');
   return;
 }
 if(!session){accountForm();return;}
 const account=session;
 function returnToChatgpt(value){
   const destination=new URL(value);
   const callback=new URL(chatgptCallbackUrl);
   if(destination.origin!==callback.origin||destination.pathname!==callback.pathname||destination.username||destination.password)throw new Error('Unexpected ChatGPT callback.');
   location.assign(destination.href);
 }
 try{
   const {error:sessionError}=await authClient.auth.setSession({access_token:account.access_token,refresh_token:account.refresh_token});
   if(sessionError)throw sessionError;
   const {data,error}=await authClient.auth.oauth.getAuthorizationDetails(authorizationId);
   if(error)throw error;
   if(session?.user?.id!==account.user.id)return;
   if(data.redirect_url){returnToChatgpt(data.redirect_url);return;}
   if(data.client?.id!==chatgptClientId||data.redirect_uri!==chatgptCallbackUrl)throw new Error('Unrecognized OAuth application.');
   modal(`<h2>Connect ChatGPT to WealthWise</h2>
   <p>Signed in as ${esc(account.user.email)}.</p>
   <p>ChatGPT can send receipt and transaction drafts to your Review inbox. You approve drafts before they are saved to your accounts.</p>
   ${data.scope?`<p>Requested identity permissions: ${esc(data.scope)}</p>`:''}
   <div class="actions"><button id="oauth-approve" class="primary">Authorize ChatGPT</button><button id="oauth-deny">Cancel connection</button></div>`);
   const approve=$('#oauth-approve'),deny=$('#oauth-deny');
   async function decide(method){
     if(session?.user?.id!==account.user.id)return;
     approve.disabled=deny.disabled=true;
     try{
       const result=await authClient.auth.oauth[method](authorizationId,{skipBrowserRedirect:true});
       if(result.error)throw result.error;
       returnToChatgpt(result.data.redirect_url);
     }catch{
       notify('Could not complete the connection. Start a new request from ChatGPT.');
       approve.disabled=deny.disabled=false;
     }
   }
   approve.onclick=()=>decide('approveAuthorization');
   deny.onclick=()=>decide('denyAuthorization');
 }catch{
   modal('<h2>Connection unavailable</h2><p>Start a new WealthWise connection from ChatGPT.</p>');
 }
}
async function boot(){
 try{const r=await fetch('/api/config');if(!r.ok)throw new Error('Configuration unavailable');config=await r.json();}catch{config={};}
 if(config.supabaseUrl&&config.publishableKey){try{const {createClient}=await import('https://esm.sh/@supabase/supabase-js@2.105.0');authClient=createClient(config.supabaseUrl,config.publishableKey,{auth:{experimental:{passkey:true},persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});}catch(error){console.error('Passkey setup could not start',error);authClient=null;}}
 const hash=new URLSearchParams(location.hash.slice(1));
 if(hash.has('access_token')){const access_token=hash.get('access_token');const recovery=hash.get('type')==='recovery';history.replaceState({},'',location.pathname);try{const r=await fetch(config.supabaseUrl+'/auth/v1/user',{headers:{apikey:config.publishableKey,Authorization:'Bearer '+access_token}});if(!r.ok)throw new Error('Email link expired.');setSession({access_token,refresh_token:hash.get('refresh_token'),expires_at:Date.now()/1000+Number(hash.get('expires_in')||3600),user:await r.json()});if(recovery)modal('<h2>Set your new password</h2><form class="form" id="password-form"><label>New password</label><input name="password" type="password" minlength="10" autocomplete="new-password" required><div class="actions"><button class="primary">Update password</button></div></form>');}catch(err){notify(err.message);}}
 if(session){try{await loadCloud();if(authClient&&session)await authClient.auth.setSession({access_token:session.access_token,refresh_token:session.refresh_token});}catch(err){notify(err.message);state=session?emptyState():sampleState();mode=session?'cloud':'preview';}}else state=sampleState();render();
 if(location.pathname==='/oauth/consent')await showChatgptConsent();
 void loadRates();
 if('serviceWorker'in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});
 const result=new URLSearchParams(location.search).get('gmail');if(result){notify(result==='connected'?'Gmail connected. You can now sync.':'Gmail connection was not completed.');history.replaceState({},'',location.pathname+'#settings');render();}
}
boot();

installImagePaste({notify});

