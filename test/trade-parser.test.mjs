import test from 'node:test'
import assert from 'node:assert/strict'
import {parseTrades} from '../web/trade-parser.mjs'
import {maxTrades} from '../web/trades.mjs'

test('report totals and row-level gross values stay separate, including signed buys and OCR noise',()=>{
  const trades=parseTrades(`Trade Report
    13 Feb '25 - 14 Feb '25
    TOTAL BUY VALUE   TOTAL SELL VALUE
    −10,969.75 0.00
    Search by symbol
    NORTH BUY = CASH More >
    Qty Rate Order Value
    9 1,111.00 -9,999.00
    Date: 13-02-2025
    EAST BUY CASH More >
    Qty Rate Order Value
    5 194.15 -970.75
    Date: 14-02-2025`)
  assert.deepEqual(trades,{
    totalBuy:10969.75,totalSell:0,warnings:[],
    rows:[
      {symbol:'NORTH',side:'buy',quantity:9,rate:1111,value:9999,date:'2025-02-13'},
      {symbol:'EAST',side:'buy',quantity:5,rate:194.15,value:970.75,date:'2025-02-14'}
    ]})
})
test('compact reports with no gross column, separated labels, fractional shares and a date range',()=>{
  const trades=parseTrades(`Trade Report
    5 May 2024 - 21 May 2024
    Total Buy Value 0.00
    Total Sell Value 12.50
    DEMO.N
    SELL CASH
    Qty Rate
    0.25 50`)
  assert.deepEqual(trades,{totalBuy:0,totalSell:12.5,warnings:[],
    rows:[{symbol:'DEMO.N',side:'sell',date:'',quantity:0.25,rate:50}]})
})
test('broker SMS confirmations parse symbols, currency, execution date, order ID and explicit fees',()=>{
  const trades=parseTrades(`Example: Bought 12 shares of M&X at Rs.1,25,000.00 on 15-Nov-24 at 10:42. Trade ID ZX9321. Brokerage: Rs.5.10
    You sold NSE:TEST-EQ Qty: 2 @ ₹1,500.80 on 2024-11-16. Fees 2.50
    DEMO BUY 4 @ INR 125.50 on 15-05-2025`)
  assert.equal(trades.currency,'INR')
  assert.deepEqual(trades.rows,[
    {symbol:'M&X',side:'buy',date:'2024-11-15',currency:'INR',quantity:12,rate:125000,brokerage:5.1,reference:'ZX9321'},
    {symbol:'TEST-EQ',side:'sell',date:'2024-11-16',currency:'INR',quantity:2,rate:1500.80,brokerage:2.5},
    {symbol:'DEMO',side:'buy',date:'2025-05-15',currency:'INR',quantity:4,rate:125.50}
  ])
})
test('multiple currencies are flagged, invalid dates and missing prices remain blank',()=>{
  const trades=parseTrades(`BUY 1.75 ALPHA @ $25.00005 on 31/02/2025
    Symbol: BETA Side: SELL Quantity: 8 Price: AED 20.21 Trade Date: 04/05/2025
    GAMMA SOLD 3 shares. Order ID: 412358. Brokerage: 9.50.`)
  assert.equal(trades.currency,undefined)
  assert.match(trades.warnings.join(' '),/currency separately/)
  assert.match(trades.warnings.join(' '),/day first/)
  assert.deepEqual(trades.rows,[
    {symbol:'ALPHA',side:'buy',date:'',currency:'USD',quantity:1.75,rate:25.00005},
    {symbol:'BETA',side:'sell',date:'2025-05-04',currency:'AED',quantity:8,rate:20.21},
    {symbol:'GAMMA',side:'sell',date:'',quantity:3,rate:'',reference:'412358',brokerage:9.5}
  ])
})
test('orders with unclear status, one-time codes, bank messages, totals and ambiguous directions are not trades',()=>{
  for(const status of ['pending','not yet executed','partially filled','cancelled','rejected','submitted','status: open']){
    assert.deepEqual(parseTrades('BUY DEMO 2 @ 4.00\n'+status).rows,[])
  }
  for(const input of ['Total Buy Value -600.00\nTotal Sell Value 100.00',
    'BUY ABC 2 @ 12 SELL XYZ 3 @ 5','OTP 349083 for BUY DEMO 2 @ 4.00',
    'A/C 7777777 debited INR 2,500 on 22-04-2025','Purchased toys at AED 100 on credit card',
    'BUY DEMO 2 @ 4.00 '+ 'a'.repeat(16000)]){
    const trades=parseTrades(input)
    assert.deepEqual(trades.rows,[])
    assert.ok(trades.warnings.length)
    assert.doesNotMatch(JSON.stringify(trades),/349083|7777777/)
  }
})
test('only completed entries from mixed reports are offered and long batches are never silently truncated',()=>{
  const trades=parseTrades('BUY ABC 5 @ 1.00\nPENDING\nSELL XYZ 12 @ 3.00 on 20MAY2025')
  assert.deepEqual(trades.rows,[{symbol:'XYZ',side:'sell',date:'2025-05-20',quantity:12,rate:3}])
  assert.ok(trades.warnings.length)
  const row='ABC BUY 2 @ 3.00\n'
  assert.equal(parseTrades(row.repeat(maxTrades)).rows.length,maxTrades)
  assert.throws(()=>parseTrades(row.repeat(maxTrades+1)),/Split the report/)
})
test('misread price, negative order value and percentage fees never turn into a cash price or fee',()=>{
  const trades=parseTrades(`Total buy value INR 900.00
    PINE BUY DELIVERY More >
    0ty Rate 0rder Value
    3 3O0.00 −900.00
    Brokerage 0.2%  Net amount INR 901.80
    Date: 15-12-2025`)
  assert.deepEqual(trades.rows,[{symbol:'PINE',side:'buy',date:'2025-12-15',currency:'INR',quantity:3,rate:'',value:900}])
  assert.match(trades.warnings.join(' '),/Percentage charges/)
  assert.match(trades.warnings.join(' '),/missing values/)
})
test('additional tax lines require checking the settlement fees and do not supply a price',()=>{
  const trades=parseTrades('Bought 2 ABC @ INR 200 on 10-10-2025. Brokerage 2 GST 0.50')
  assert.equal(trades.rows[0].rate,200)
  assert.ok(trades.warnings.some(w=>w.includes('fees and taxes')))
})
