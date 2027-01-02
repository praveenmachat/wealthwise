// Local suggestions only. Return structured fields and fixed messages, never
// the broker message, screenshot text, account numbers or security codes.
import {maxTrades} from './trades.mjs'

const side = /\b(BUY|BOUGHT|PURCHASED|SELL|SOLD)\b/
const summary = /\bT[0O]TAL +(BUY|SELL)(?: +(?:VALUE|AMOUNT))?\b/g
const incomplete = /\b(?:PENDING|CANCEL(?:LED|ED)?|REJECTED|DECLINED|FAILED|EXPIRED|UNFILLED|UNEXECUTED|PARTIAL(?:LY)?|AWAITING|SCHEDULED|RECOMMENDATION|TARGET|PLACED|SUBMITTED|NOT (?:YET )?(?:BEEN )?(?:EXECUTED|FILLED|COMPLETED)|STATUS OPEN|OPEN ORDER|DEBIT CARD|CREDIT CARD)\b/
const currency = /(?<![.\w])(?:INR|USD|EUR|GBP|AED|DHS?\.?|RS\.?)(?![A-Z])|[₹$€£]/g
const codes = {'₹':'INR',RS:'INR','$':'USD','€':'EUR','£':'GBP',DH:'AED',DHS:'AED'}
const unitsIn = text => [...text.matchAll(currency)].map(([code])=>codes[code.replace('.','')]||code)
const exchange = /\b(?:NSE|BSE|NYSE|NASDAQ|DFM|ADX)\b/g
const account = /\b(?:ACCOUNT|A\/?C|ACCT|CLIENT|CARD)(?: (?:ENDING|IN|NUMBER|NO\.?|ID)){0,3} *[\dX*-]{3,30}\b/g
const reference = /\b(?:TRADE|ORDER|TXN|TRANSACTION) (?:ID|NO\.?|NUMBER) *#? *([A-Z0-9_-]{4,40})\b|\bREF(?:ERENCE)?(?: NO\.?)? *#? *([A-Z0-9_-]{4,40})\b/g
const number = /(?<![\w.,])[-+]?(\d{1,3}(?:,\d{3}){1,4}|\d{1,2}(?:,\d{2}){1,5},\d{3}|\d{1,13})(?:\.(\d{1,6}))?(?!\w|[.,]\d)/g
const numeric = m => Number(m[1].replaceAll(',','')+'.'+(m[2]||''))
const columns=/\b(?:[QO0]TY\.?|QUANTITY) (?:AVG\.? )?(?:RATE|PRICE)(?: (?:[0O]RDER |TRADE |GROSS )?VALUE)?\b/
const months = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ')
const monthName = '(?:JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUN(?:E)?|JUL(?:Y)?|AUG(?:UST)?|SEP(?:T(?:EMBER)?)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)'
const dates = new RegExp(String.raw`\b(?:(\d{4})[-/.](\d\d?)[-/.](\d\d?)|(\d\d?)[-/.](\d\d?)[-/.](\d{4}|\d\d)|(\d\d?)[-/. ](${monthName})[-/., ]{1,2}['’]?(\d{4}|\d\d)|(${monthName}) (\d\d?),? (\d{4}))\b`,'g')
function toDay(m,warnings){
  const y = +(m[1]||m[6]||m[9]||m[12]), d = +(m[3]||m[4]||m[7]||m[11]), month = m[2]||m[5]||m[8]||m[10]
  const n = /^\d+$/.test(month)?Number(month):months.indexOf(month.slice(0,3))+1
  const dt = new Date(Date.UTC(y<100?2000+y:y,n-1,d))
  if(!n || dt.getUTCMonth()!==n-1 || dt.getUTCDate()!==d || dt.getUTCFullYear()<1900)return ''
  if(m[5] && +m[5]<=12 && d<=12 && d!==n)warnings.add('Check the dates. Numeric dates use day first unless the year comes first.')
  return dt.toISOString().slice(0,10)
}

// A header can show both buy and sell totals followed by a single line
// containing both amounts. Keep totals separate from individual fills.
function readTotals(lines,result){
  for(let i=0;i<lines.length;i++){
    const labels = [...lines[i].matchAll(summary)]
    if(!labels.length)continue
    const values = [...lines[i].replace(currency,' ').matchAll(number)]
    lines[i]=''
    if(!values.length && i+1<lines.length && !side.test(lines[i+1])){
      const next=lines[i+1].replace(currency,' ')
      if(!/[A-Z]/.test(next)){
        values.push(...next.matchAll(number))
        lines[++i]=''
      }
    }
    if(labels.length===values.length)labels.forEach((m,j)=>{
      result[m[1]==='BUY'?'totalBuy':'totalSell']=numeric(values[j])
    })
  }
}

function ticker(token){
  token=token?.replace(/\.$/,'')
  if(!token||!/^[A-Z0-9][A-Z0-9.&_-]{0,29}$/.test(token)||!/[A-Z]/.test(token))return ''
  if(incomplete.test(token)||/^(?:IS|I|WE|YOU|HAVE|HAS|YOUR|DEAR|CLIENT|FOR|IN|ON|OF|AND|AT|THE|ORDER|EXECUTED|CONFIRMED|FILLED|TRADE|BUY|SELL|TYPE|SIDE|SECURITY|QTY|QUANTITY|CASH|PRICE|RATE|SHARES?|DATE|VALUE|TOTAL|MORE|LIMIT|MARKET|AVG|BROKER|STATUS|XX+[\dX-]*)$/.test(token))return ''
  return token
}
function parseRecord(chunk,warnings){
  if(incomplete.test(chunk))return
  const days = new Set([...chunk.matchAll(dates)].map(m=>toDay(m,warnings)))
  const row = {date:days.size===1?[...days][0]:'', quantity:'',rate:''}
  const units = new Set(unitsIn(chunk))
  if(units.size>1)return
  if(units.size)row.currency=[...units][0]
  const text=chunk.replace(dates,' ').replace(currency,' ').replace(exchange,' ').replace(account,' ')
    .replace(reference,(_,a,b)=>{
      if(/\d/.test(a||b))row.reference??=a||b
      return ' '
    }).replace(/\b\d{1,2}:\d\d(?::\d\d)?\b/g,' ').replace(/\s+/g,' ').trim()
  const hit = text.match(side)
  if(!hit||side.test(text.slice(hit.index+hit[0].length)))return
  row.side=/SELL|SOLD/.test(hit[1])?'sell':'buy'
  const left=text.slice(0,hit.index).trim().replace(/\b(?:CASH|SIDE|EQUITY)$/,'').trim()
  const right=text.slice(hit.index+hit[0].length).trim()
  const named=text.match(/\b(?:SYMBOL|TICKER|SCRIP) +([A-Z0-9.&_-]+)/)?.[1]
  const before=ticker(left.split(' ').at(-1))
  const after=right.replace(/^(?:(?:TRADE|EXECUTED|CONFIRMED|FILLED|FOR|ORDER|OF|CASH|SHARES?|QTY\.?|QUANTITY|UNITS?|NOS?\.?|[\d,.]+) +){0,10}/,'')
  // In a report the symbol typically precedes the action and product type.
  // In an SMS the leading word can be the broker's name, e.g. "Broker: Bought 3 XYZ".
  const report=columns.test(text)||/^(?:EQ|EQUITY|CASH|DELIVERY|INTRADAY|CNC|MIS|[\d,.]+ X)\b/.test(right)
  row.symbol=ticker(named)||(report&&before)||ticker(after.split(' ')[0])||before
  if(!row.symbol)return

  // Consume labelled fields first. In particular, don't treat a fee,
  // timestamp or order ID as the price when the price is missing.
  const fields=text.replace(columns,' ')
  const values=[]
  for(const m of fields.matchAll(number)){
    const before=fields.slice(Math.max(0,m.index-32),m.index).trimEnd()
    const after=fields.slice(m.index+m[0].length,m.index+m[0].length+12)
    if(/^ *%/.test(after)){
      warnings.add('Percentage charges were skipped. Enter any fees as cash amounts.')
      continue
    }
    if(/\b(?:TAX|GST|STT|STAMP DUTY|VAT|COMMISSION)$/.test(before)){
      warnings.add('Check all charges against your settlement. Enter the total fees and taxes for each trade.')
      continue
    }
    if(/\b(?:BALANCE|TOTAL|NET(?: (?:VALUE|AMOUNT))?)$/.test(before))continue
    const key=/\b(?:ORDER|GROSS|TRADE) (?:VALUE|AMOUNT)$/.test(before)?'value'
      :/\b(?:BROKERAGE|FEES?|CHARGES?)$/.test(before)?'brokerage'
      :/(?:@|\b(?:AT|RATE|PRICE|AVG\.?|AVERAGE|X))$/.test(before)?'rate'
      :/\b(?:QTY\.?|QUANTITY|UNITS?)$/.test(before)||/^ (?:SHARES?|UNITS?|NOS?\.?)\b/.test(after)?'quantity':''
    if(!key)values.push(m)
    else if(row[key]!==''&&row[key]!=null)return // two prices or quantities are ambiguous
    else row[key]=numeric(m)
  }
  if(columns.test(text)&&row.value==null&&values.length&&(values.length===3||values.at(-1)[0].startsWith('-'))){
    row.value=numeric(values.pop())
  }
  if(row.quantity===''&&values.length)row.quantity=numeric(values.shift())
  if(row.rate===''&&values.length)row.rate=numeric(values.shift())
  if(!row.quantity&&!row.rate)return
  if(!row.quantity||!row.rate)warnings.add('Some quantities or prices are unclear. Enter the missing values before saving.')
  return row
}

export function parseTrades(input){
  const result={rows:[],warnings:[]}, warnings=new Set()
  if(typeof input!=='string'||input.length>16000)return {...result,warnings:['Use a smaller trade report (up to 16,000 characters).']}
  const raw=input.normalize('NFKC').toUpperCase().replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g,'')
    .replace(/[−–—]/g,'-').replace(/\r/g,'\n').replace(/[|=()[\]<>]/g,' ').replace(/:(?!\d)|(?<!\d):/g,' ')
    .replace(/\b(\d\d?)([A-Z]{3})(\d{4})\b/g,'$1 $2 $3')
    .replace(/,(?!\d)/g,' ').replace(/[^\S\n]+/g,' ')
  if(/\b(?:OTP|ONE[- ]TIME (?:PASSWORD|CODE)|SECURITY CODE|VERIFICATION CODE|PASSCODE|CVV)\b/.test(raw))
    return {...result,warnings:['Use a trade confirmation without security codes.']}
  const lines=raw.split(/[\n;]/).map(s=>s.trim()).filter(Boolean)
  const headerUnits=new Set(lines.filter(s=>s.match(summary)).flatMap(unitsIn))
  readTotals(lines,result)
  const chunks=[]
  let current=[],started=false
  for(const line of lines){
    if(!line)continue
    if(side.test(line)){
      const preceding=ticker(current.at(-1))
      if(started){
        if(preceding)current.pop()
        chunks.push(current.join(' '))
        current=preceding?[preceding]:[]
      }else{
        current=current.filter(s=>incomplete.test(s)||s===preceding||/^(?:TRADE DATE|SYMBOL|SCRIP|TICKER) /.test(s))
        started=true
      }
    }
    current.push(line)
  }
  if(started)chunks.push(current.join(' '))
  if(chunks.length>maxTrades)throw Error('Import up to '+maxTrades+' trades at a time. Split the report and try again.')
  for(const chunk of chunks){
    const row=parseRecord(chunk,warnings)
    if(row)result.rows.push(row)
    else warnings.add('Some entries were incomplete or unclear and were skipped. Check the list against the original.')
  }
  const units=new Set([...headerUnits,...result.rows.map(row=>row.currency).filter(Boolean)])
  if(units.size===1){
    result.currency=[...units][0]
    if(headerUnits.size)for(const row of result.rows)row.currency??=result.currency
  }
  if(units.size>1)warnings.add('Import each currency separately.')
  if(!result.rows.length)warnings.add('No completed trades found. Paste a broker confirmation or enter the trade manually.')
  result.warnings=[...warnings]
  return result
}
