// Extract only suggested fields, never persist the source image or OCR text.
const price = /(?:₹|INR|Rs\.?|AED|USD|EUR|GBP|[£€$])?\s*(\d[\d,]*(?:\.\d{1,2})?)(?![\d,.])/gi
function read(s, label) {
  const hit = label.exec(s)
  if(!hit)return null
  const tail = s.slice(hit.index+hit[0].length).replace(/^[\s:|=-]+/,'')
  const m = [...tail.matchAll(price)][0]
  if(!m || m.index!==0 || /^(?:\d{8,})$/.test(m[1]) || /%/.test(tail.slice(m[0].length,m[0].length+1)))return null
  return Number(m[1].replaceAll(',',''))
}
function suffix(s) {
  const digits=s.replace(/\D/g,'')
  return digits.length>=4?digits.slice(-4):''
}
function named(s){
  if(/dubai islamic|\bdib\b/i.test(s))return 'DIB'
  if(/state bank|\bsbi\b|sbchq/i.test(s))return 'SBI'
  if(/hdfc/i.test(s))return 'HDFC'
  if(/federal bank|fednre/i.test(s))return 'Federal Bank'
  return ''
}
export function drafts(text, fallback='AED'){
  const s=text.normalize('NFKC').replace(/\r/g,'\n').trim()
  if(/\b(otp|one.time password|security code|cvv|verification code)\b/i.test(s))throw Error('Choose an asset balance screen without security codes.')
  if(/debit card/i.test(s)&&!/(available|current) balance/i.test(s))throw Error('Link a debit card by editing the bank account and entering the last four card digits.')
  const chunks=s.split(/(?=\bNR[EO]\s+savings\s+(?:a\/?c|account)\b)/i)
  const rows=chunks.filter(chunk=>/^NR[EO]\s+savings\s+(?:a\/c|ac|account)\b/i.test(chunk))
  const parts=rows.length>1?rows:[s]
  return parts.slice(0,15).map(part=>{
    const row=part.replace(/\s+/g,' ')
    const kind=/regular fd|fixed deposit|fd variant|maturity amount|term deposit account/i.test(row)?'Deposit':
      /credit limit|available credit|credit card|platinum card/i.test(row)?'Credit card':
      /loan outstanding|loan account/i.test(row)?'Loan':/mutual fund/i.test(row)?'Fund':/stocks|holdings|equity portfolio/i.test(row)?'Stocks':/gold/i.test(row)?'Gold':'Bank'
    const bank=named(s)||(/\bcranganore\b/i.test(s)&&kind==='Deposit'?'SBI':''),sub=row.match(/\bNR[OE]\b/i)?.[0]?.toUpperCase()||''
    const currency=bank&&bank!=='DIB'||sub||/rupees|₹|INR|Rs\./i.test(row)?'INR':bank==='DIB'||/AED/i.test(row)?'AED':row.match(/\b(USD|GBP|EUR)\b/i)?.[0].toUpperCase()||fallback
    const number=row.match(/(?:a\/?c|account|card|deposit|fd)\s*(?:number|no\.?|ending(?: in)?)?\s*[:#-]?\s*((?:[\d*xX•-]\s*){4,24})(?![.,]\d)/i)?.[1]||
      row.match(/(?:^|\s)(\d{9,18})(?=\s|$)/)?.[1]||row.match(/[*x•]{2,}\s*(\d{4})\b/i)?.[1]||''
    let value=read(row,/\b(?:current value|market value|portfolio value|total value|available balance|current balance|total outstanding|outstanding balance|loan outstanding|balance)\b/i)
    let note=''
    if(/current balance\s+available balance/i.test(row))value=read(row,/current balance\s+available balance/i)
    const prices=[...row.matchAll(/(?:₹|INR|AED|Rs\.?|USD|GBP|EUR|[£€$])\s*([\d,]+\.\d{2})|(?<![\d.])(\d[\d,]*\.\d{2})(?![\d%])/gi)].map(m=>Number((m[1]||m[2]).replaceAll(',','')))
    if(kind==='Credit card'){
      const limit=read(row,/\bcredit limit\b/i),available=read(row,/\bavailable credit\b/i)
      value=read(row,/\b(?:total outstanding|outstanding balance|current balance)\b/i)
      if(value==null&&limit!=null&&available!=null&&limit>=available){
        value=Math.round((limit-available)*100)/100
        note='Estimated from credit limit minus available credit. Check for pending holds.'
      }
    }else if(kind==='Deposit'){
      value=read(row,/\b(?:current value|current balance|deposit value)\b/i)
      if(value==null)note='Enter the current value, excluding any future interest.'
    }else if(value==null && new Set(prices).size===1)value=prices[0]
    if(/\b(?:dr|overdrawn)\b|[-−]\s*(?:₹|INR|AED)?\s*\d[\d,]*\.\d{2}/i.test(row)){value=null;note='Verify the sign and the account type before saving.'}
    const name=[bank,sub,kind==='Bank'?'Savings Account':kind==='Deposit'?'Regular FD':kind].filter(Boolean).join(' ')
    return {kind,name:bank||sub?name:'',currency,last4:suffix(number),value,note}
  })
}
export function matchDraft(assets,d){
  const same=assets.filter(a=>a.kind===d.kind&&a.currency===d.currency)
  const candidates=same.filter(a=>d.last4?a.last4===d.last4:a.name.trim().toLowerCase()===d.name.trim().toLowerCase())
  if(candidates.length!==1)return ''
  const a=candidates[0]
  if(named(d.name)&&named(a.name)&&named(d.name)!==named(a.name))return ''
  if(/\bnre\b/i.test(d.name)&&/\bnro\b/i.test(a.name)||/\bnro\b/i.test(d.name)&&/\bnre\b/i.test(a.name))return ''
  return a.id
}
