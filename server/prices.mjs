// One published closing-price report per date. No account details, symbols or
// quantities are sent upstream. Never replace a price with an older report.
const dayMs=86400000
const months='JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ')
const quoteable=a=>a.kind==='Stocks'&&a.currency==='INR'&&a.holding?.exchange==='NSE'&&a.holding.quantity>0&&!!a.holding.symbol
export const hasStocks=data=>data.assets.some(quoteable)
export function parseCloses(csv,date){
  const rows=csv.trim().split(/\r?\n/)
  const header=rows.shift().split(',').map(k=>k.trim().toUpperCase())
  const indexes=['SYMBOL','SERIES','DATE1','CLOSE_PRICE'].map(k=>header.indexOf(k))
  const [y,m,d]=date.split('-'),target=d+'-'+months[Number(m)-1]+'-'+y
  const quotes=new Map(),ambiguous=new Set()
  if(indexes.includes(-1))return quotes
  for(const row of rows){
    const values=row.split(',')
    const [symbol,series,day,value]=indexes.map(i=>values[i]?.trim().toUpperCase())
    if(!symbol||!symbol.match(/^[A-Z0-9&.-]{1,30}$/)||series!=='EQ'||day!==target||!/^\d+(?:\.\d{1,6})?$/.test(value)||!(Number(value)>0))continue
    if(quotes.has(symbol))ambiguous.add(symbol)
    quotes.set(symbol,Number(value))
  }
  for(const symbol of ambiguous)quotes.delete(symbol)
  return quotes
}
let cached
export async function closingPrices(now=Date.now()){
  if(cached&&Date.now()-cached.time<900000)return cached
  const local=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date(now))
  const signal=AbortSignal.timeout(10000)
  for(let i=0;i<7;i++){
    const day=new Date(Date.parse(local)-i*dayMs)
    if([0,6].includes(day.getUTCDay()))continue
    const date=day.toISOString().slice(0,10)
    const file=date.split('-').reverse().join('')
    const r=await fetch('https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_'+file+'.csv',{signal,redirect:'error'})
    if(r.status===404)continue
    if(!r.ok||Number(r.headers.get('content-length'))>4000000)break
    const csv=await r.text()
    if(csv.length>4000000)break
    const quotes=parseCloses(csv,date)
    if(quotes.size>0)return cached={time:Date.now(),date,quotes}
  }
  throw Error('Closing prices unavailable')
}
export function reprice(data,{date,quotes}){
  let matched=0,changed=0,total=0
  const assets=data.assets.map(a=>{
    if(!quoteable(a))return a
    total++
    const h=a.holding,price=quotes.get(h.symbol.trim().toUpperCase())
    const value=Math.round(h.quantity*price*100)/100
    if(!Number.isFinite(value)||value<0||value>=1e13||!(price>0)||h.priceDate>date||a.stockHistory?.some(r=>r.date>date))return a
    matched++
    if(h.priceDate===date&&h.price===price&&a.value===value)return a
    changed++
    return {...a,value,holding:{...h,price,priceDate:date}}
  })
  return {data:changed?{...data,assets}:data,matched,changed,total,date}
}
