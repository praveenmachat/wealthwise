import {parseTrades} from './trade-parser.mjs'
import {tradeAmounts,tradePayments,stockMatches,exchanges,maxTrades} from './trades.mjs'
import {apply,balance} from './ledger.mjs'
import {esc,money,options,today} from './views.mjs'
import {icon} from './icons.mjs'

const $=q=>document.querySelector(q)
const numeric='type="number" inputmode="decimal" step="0.000001" min="0.000001" required'
const fees='type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00"'
const day=()=> 'type="date" min="1900-01-01" max="'+today()+'"'
const hint=lines=>lines.length?'<div class="warn">'+lines.map(esc).join('<br>')+'</div>':''
const manualRow=(date=today())=>({side:'buy',date,symbol:'',quantity:'',rate:''})
const accountName=a=>a.name+(a.last4?' ••'+a.last4:'')+' · '+a.currency
const stockName=a=>[a.holding?.symbol||a.name,a.holding?.exchange,a.holding?.broker].filter(Boolean).join(' · ')
const rateText=(rate,code)=>new Intl.NumberFormat(code==='INR'?'en-IN':'en-GB',{minimumFractionDigits:2,maximumFractionDigits:6}).format(rate)
const sideName=r=>r.side==='buy'?'Buy':'Sell'
const inputSource={manual:'Manual entry',image:'Screenshot',sms:'Broker message'}
const symbolKey=s=>s.normalize('NFKC').trim().toUpperCase()

export function tradeForms({s,modal,select,input,btn,id,save}){
  function start(text='',warnings=[]){
    modal('Import trades',`<div class="stack">${hint(warnings)}
      <div id="drop" data-trades="true" tabindex="0">${icon('image',30)}
        <b>Trade report or confirmation</b>
        <label class="primary file">Choose screenshot<input id="file" type="file" accept="image/png,image/jpeg,image/webp"></label>
        <small id="progress" role="status">Paste or choose a PNG, JPEG or WebP up to 12 MB. Images are read on your device.</small>
      </div>
      <form><label>Broker SMS or copied trades<textarea name="message" spellcheck="false" autocomplete="off" rows="3" maxlength="16000" required placeholder="Bought 4 DEMO @ 125.50 on 15-05-2025">${esc(text)}</textarea></label>
      <small>Use completed trades only. Leave out passwords and verification codes.</small>
      ${btn('Read broker message','','secondary')}</form>
      ${btn('Enter manually','manualTrade','textbtn')}
    </div>`,f=>read(f.message,'sms'))
  }

  function read(text,source,automatic=false){
    // Ordinary receipts, card messages and balance images keep their own routes.
    const report=/\b(?:trade report|total buy value|total sell value)\b/i.test(text)
    if(automatic&&!report&&(!/\b(buy|sell|bought|sold|purchased)\b/i.test(text)||
      !/(?:@|\b(?:qty|quantity|shares?|stock|order|trade|executed|rate|nse|bse|nasdaq|nyse|dfm|adx)\b)/i.test(text)))return false
    const parsed=parseTrades(text)
    if(automatic&&!report&&!parsed.rows.some(r=>r.quantity&&r.rate))return false
    if(!parsed.rows.length){
      start(source==='sms'&&!/security code/i.test(parsed.warnings.join(' '))?text:'',parsed.warnings)
    }else edit({...parsed,source})
    return true
  }

  function edit(draft={source:'manual',rows:[manualRow()],warnings:[]}){
    const wallets=s.data.assets.filter(a=>!a.inactive&&['Bank','Cash'].includes(a.kind))
    if(!wallets.length){
      modal('Add a settlement account',`<div class="stack"><p>Add the bank or cash account you use for trades. Then return to Import trades.</p>${btn('Add asset','asset')}</div>`)
      return
    }
    const {rows,source,warnings}=draft
    const codes=new Set(rows.map(r=>r.currency).filter(Boolean))
    const eligible=wallets.filter(a=>!codes.size||codes.has(a.currency))
    const account=draft.account??(eligible.length===1?eligible[0].id:'')
    const notices=[...warnings]
    if(codes.size&&!eligible.length)notices.push('Add an account in the trade currency before importing.')
    const rowFields=rows.map((r,j)=>`<fieldset class="tradeRow" data-row="${j}">
      <legend>Trade ${j+1}</legend>
      <div class="pair">${input('symbol'+j,'Symbol',r.symbol,'required maxlength="40" autocapitalize="characters" autocomplete="off" placeholder="Ticker"')}
        ${select('side'+j,'Action',[['buy','Buy'],['sell','Sell']],r.side)}</div>
      ${select('holding'+j,'Holding',[])}
      <div class="pair">${input('quantity'+j,'Shares',r.quantity,numeric)}${input('rate'+j,'Price per share',r.rate,numeric)}</div>
      <div class="pair">${input('date'+j,'Trade date',r.date,day()+' required')}${input('fee'+j,'Fees & taxes',r.brokerage??'',fees)}</div>
      ${select('effect'+j,'Share quantity',[])}
      <details class="entryOptions" ${r.reference?'open':''}><summary>Trade reference</summary>
        ${input('reference'+j,'Broker trade ID (optional)',r.reference,'maxlength="64" autocomplete="off"')}</details>
      <div class="line"><b class="tradeAmount"></b>${rows.length>1?'<button class="danger" type="button" data-remove="'+j+'">Remove</button>':''}</div>
      <small class="rowHint"></small>
    </fieldset>`).join('')
    modal('Review trades',`<form id="tradeRows">
      <small>${inputSource[source]} · Check each trade against your broker’s report. Use one currency and settlement account per import.</small>
      ${hint(notices)}
      ${select('account','Settlement account',[['','Choose bank or cash account'],...eligible.map(a=>[a.id,accountName(a)])],account)}
      <details class="entryOptions" ${draft.broker||draft.exchange||draft.settlement?'open':''}>
        <summary>Broker, exchange &amp; bank date</summary>
        <div class="stack"><div class="pair">${input('broker','Broker',draft.broker,'maxlength="90" placeholder="Optional"')}
        ${select('exchange','Exchange',[['','Unspecified'],...exchanges],draft.exchange)}</div>
        ${input('settlement','Bank date if different',draft.settlement,day())}
        <small>Otherwise each payment uses its trade date. A matched entry keeps its bank date.</small></div>
      </details>
      ${rowFields}
      ${rows.length<maxTrades?'<button type="button" class="secondary" id="addTrade">+ Add trade</button>':''}
      <small>Include only charges paid with the trade. Prices exclude fees. Buy orders debit the account and sales credit it.</small>
      ${btn('Review settlement')}
    </form>`,()=>{
      const state=capture(),wallet=eligible.find(a=>a.id===state.account)
      if(rows.some((_,j)=>el['effect'+j].required&&!el['effect'+j].value))throw Error('Choose how to update the share quantity for each buy.')
      if(!wallet)throw Error('Choose the account that paid for or received the trade.')
      const newStocks=new Map()
      const action={op:'importTrades',id:id(),account:wallet.id,currency:wallet.currency,source,broker:state.broker,exchange:state.exchange,
        ...(state.settlement?{settlement:state.settlement}:{}),
        rows:state.rows.map(r=>{
          if(r.currency&&r.currency!==wallet.currency)throw Error('Remove trades in other currencies and import them separately.')
          if(!r.target)throw Error('Select a holding for '+r.symbol+'.')
          const create=r.target==='new'
          if(create&&!newStocks.has(r.symbol))newStocks.set(r.symbol,id())
          return {id:id(),...(r.effect==='included'?{alreadyHeld:true}:{}),holding:create?newStocks.get(r.symbol):r.target,...(create?{create:true}:{}),
            date:r.date,symbol:r.symbol,side:r.side,quantity:Number(r.quantity),rate:Number(r.rate),brokerage:Number(r.brokerage),
            ...(r.reference?{reference:r.reference}:{})}
        })}
      // Preflight even before choosing matches. No network request or write.
      apply(s.data,{...action,distinct:true})
      review(state,wallet,action)
    })
    const form=$('#tradeRows'),el=form.elements
    el.account.required=true
    function capture(){
      return {...draft,account:el.account.value,broker:el.broker.value.trim(),exchange:el.exchange.value,settlement:el.settlement.value,
        rows:rows.map((r,j)=>({...r,symbol:symbolKey(el['symbol'+j].value),side:el['side'+j].value,
          quantity:el['quantity'+j].value,rate:el['rate'+j].value,brokerage:el['fee'+j].value,reference:el['reference'+j].value.trim(),
          date:el['date'+j].value,target:el['holding'+j].value,effect:el['effect'+j].value}))}
    }
    function showRow(j,refresh=false,initial=false){
      const group=form.querySelector('[data-row="'+j+'"]'),target=el['holding'+j],symbol=symbolKey(el['symbol'+j].value)
      const code=wallets.find(a=>a.id===el.account.value)?.currency,side=el['side'+j].value
      if(refresh){
        const choices=stockMatches(s.data.assets,code,symbol,el.broker.value.trim(),el.exchange.value).filter(a=>!a.inactive)
        const other=s.data.assets.filter(a=>a.kind==='Stocks'&&a.currency===code&&!a.inactive&&!a.holding?.symbol&&!choices.includes(a))
        const list=[['',code?'Select holding':'Choose the account first'],...choices.map(a=>[a.id,stockName(a)])]
        if(code&&symbol&&side==='buy'&&!choices.length)list.push(['new','Create '+symbol+' holding'])
        list.push(...other.map(a=>[a.id,stockName(a)+' · no symbol']))
        const suggested=choices.length===1?choices[0].id:!choices.length&&side==='buy'&&code&&symbol?'new':''
        const prior=initial?rows[j].target:''
        target.innerHTML=options(list,prior&&list.some(([key])=>prior===key)?prior:suggested)
        target.required=true
      }
      const amount=group.querySelector('.tradeAmount'),info=group.querySelector('.rowHint')
      const stock=s.data.assets.find(a=>a.id===target.value),q=Number(el['quantity'+j].value)
      const effect=el['effect'+j],prior=stock?.holding?.quantity
      const eligibleBuy=side==='buy'&&q>0&&prior>=q
      effect.parentElement.hidden=effect.disabled=!eligibleBuy
      effect.required=eligibleBuy
      const basis=[target.value,q,side,code].join('/')
      if(initial||basis!==effect.dataset.basis){
        effect.dataset.basis=basis
        effect.innerHTML=eligibleBuy?options([['','Choose how to apply this buy'],
          ['add','Add '+q+' shares'+(s.mask?'':' to '+prior)],
          ['included','Already included · Keep '+(s.mask?'current quantity':prior+' shares')]],
          initial?rows[j].effect:''):''
      }
      amount.textContent=''
      info.textContent=effect.value==='included'?'Record the investment payment only. Quantity and average cost stay unchanged.':stock?'Current shares · '+(s.mask?'••••':stock.holding?.quantity??'Check starting quantity'):
        target.value==='new'?'New holding · Starts at zero shares.':side==='sell'?'Select an existing holding to sell shares.':''
      try{
        const values=tradeAmounts({quantity:q,rate:Number(el['rate'+j].value),brokerage:Number(el['fee'+j].value),side})
        amount.textContent=(side==='buy'?'Debit':'Credit')+' · '+(code||'')+' '+money(values.amount,code)
        if(rows[j].value!=null&&rows[j].value!==values.gross)info.textContent='Check the price and quantity. Reported value '+money(rows[j].value,code)+' differs from '+money(values.gross,code)+'.'
      }catch{/* Native inputs and the preflight show validation errors on submit. */}
    }
    rows.forEach((_,j)=>showRow(j,true,true))
    form.oninput=e=>{
      const key=e.target.name
      if(['account','broker','exchange'].includes(key))rows.forEach((_,j)=>showRow(j,true))
      else if(e.target.closest('[data-row]'))showRow(Number(e.target.closest('[data-row]').dataset.row),/^(symbol|side)/.test(key))
    }
    form.onclick=e=>{
      const remove=e.target.closest('[data-remove]')
      if(!remove&&e.target.id!=='addTrade')return
      const state=capture()
      if(remove)state.rows.splice(Number(remove.dataset.remove),1)
      else state.rows.push(manualRow(state.rows.at(-1)?.date||today()))
      edit(state)
      if(!remove)$('#tradeRows').elements['symbol'+(state.rows.length-1)].focus()
    }
  }

  function review(state,wallet,action){
    const {rows,currency:code}=action
    const {combined,individual}=tradePayments(s.data,wallet,rows,today())
    const show=v=>code+' '+money(v,code),totals={buy:0,sell:0}
    const notes=[]
    let charges=0
    function matches(key,label,list){
      if(!list.length)return ''
      return select(key,label,[['','Record new payment'],...list.map(({entry:t,match})=>[match,
        (match.startsWith('posted:')?'Posted':'Alert')+' · '+t.date+' · '+show(t.amount)+' · '+(t.title||'Bank')])],'')
    }
    const cards=rows.map((r,j)=>{
      const {gross,amount}=tradeAmounts(r)
      const stock=s.data.assets.find(a=>a.id===r.holding)
      totals[r.side]+=Math.round(gross*100)
      charges+=Math.round(r.brokerage*100)
      if(state.rows[j].value!=null&&state.rows[j].value!==gross)notes.push(r.symbol+' · Reported '+show(state.rows[j].value)+' differs from calculated '+show(gross)+'.')
      return `<div class="tradeLine"><div class="line"><b>${sideName(r)} ${esc(r.symbol)}</b><strong>${r.side==='buy'?'−':'+'}${show(amount)}</strong></div>
        <small>${esc(r.date)} · ${r.quantity} × ${rateText(r.rate,code)}${r.brokerage?' · Fees '+show(r.brokerage):''}</small>
        <small>${r.alreadyHeld?'Already included · Payment only':stock?esc(stockName(stock)):'New holding'}${r.reference?' · '+esc(r.reference):''}</small>
        ${matches('match'+j,'Match this trade',individual[j])}</div>`
    }).join('')
    for(const [side,key] of [['buy','totalBuy'],['sell','totalSell']]){
      if(state[key]!=null&&state[key]!==totals[side]/100)notes.push('Report '+side+' total '+show(state[key])+' differs from selected trades '+show(totals[side]/100)+'.')
    }
    const possible=[...combined,...individual.flat()]
    const net=(totals.sell-totals.buy-charges)/100
    modal('Confirm trades',`<form id="tradeReview">
      <div class="tradeSummary"><small>${esc(accountName(wallet))}</small>
        <strong>${net<=0?'Net debit':'Net credit'} · ${show(Math.abs(net))}</strong>
        <small>${[totals.buy?'Buys '+money(totals.buy/100,code):'',totals.sell?'Sales '+money(totals.sell/100,code):'','Fees '+money(charges/100,code)].filter(Boolean).join(' · ')}</small>
        ${state.settlement?'<small>Bank date · '+esc(state.settlement)+'</small>':''}
        ${state.exchange||state.broker?'<small>'+esc([state.broker,state.exchange].filter(Boolean).join(' · '))+'</small>':''}
      </div>
      ${possible.length?'<div class="warn">Possible settlement found within seven days. Select the matching payment to avoid recording it twice.</div>':''}
      ${matches('combined','Match one bank entry for all trades',combined)}
      ${cards}
      ${notes.length?hint(notes)+'<label class="check"><input type="checkbox" name="difference" required>I verified the differences and want to use the selected trades.</label>':''}
      <div id="unmatched" class="warn" hidden><label class="check"><input type="checkbox" name="distinct">I verified that the unmatched bank entries are separate payments.</label></div>
      <div class="tradeSummary" id="cashChange" role="status"></div>
      <small>Check the share counts and account balance before confirming. This updates WealthWise investments and balances. No orders or bank transfers are sent.</small>
      ${btn('Confirm '+rows.length+(rows.length===1?' trade':' trades'))}
      <button class="secondary" type="button" id="changeTrades">Edit trades</button>
    </form>`,()=>save(build()))
    const form=$('#tradeReview'),el=form.elements
    $('#changeTrades').onclick=()=>edit(state)
    function build(){
      const match=el.combined?.value
      return {...action,...(match?{match}:{}),distinct:el.distinct.checked,
        rows:rows.map((r,j)=>!match&&el['match'+j]?.value?{...r,match:el['match'+j].value}:r)}
    }
    function preview(){
      const f=build(),chosen=new Set([f.match,...f.rows.map(r=>r.match)])
      for(const [j] of rows.entries())if(el['match'+j])el['match'+j].disabled=!!f.match
      const missing=possible.some(p=>!chosen.has(p.match))
      $('#unmatched').hidden=!missing
      el.distinct.required=missing
      const msg=$('#cashChange')
      try{
        const next=apply(s.data,{...f,distinct:true})
        const before=balance(s.data,wallet),after=balance(next,wallet)
        const change=(Math.round(after*100)-Math.round(before*100))/100
        const positions=[...new Set(rows.map(r=>r.holding))].map(key=>{
          const prior=s.data.assets.find(a=>a.id===key)?.holding?.quantity||0
          const stock=next.assets.find(a=>a.id===key)
          return '<small>'+esc(stock.holding?.symbol||stock.name)+' · '+prior+' → '+stock.holding.quantity+' shares</small>'
        }).join('')
        msg.innerHTML='<b>'+(change===0?'No additional bank movement':(change<0?'New debit':'New credit')+' · '+show(Math.abs(change)))+'</b>'+
          (s.mask?'':'<small>Balance · '+show(before)+' → '+show(after)+'</small>'+positions)+
          (after<0?'<small class="warn">The resulting account balance is negative. Check the account, opening balance and charges.</small>':'')
      }catch(e){msg.textContent=e.message}
    }
    form.onchange=e=>{
      if(e.target.tagName==='SELECT'){el.distinct.checked=false;preview()}
    }
    preview()
  }
  return {start,read,manual:()=>edit()}
}
