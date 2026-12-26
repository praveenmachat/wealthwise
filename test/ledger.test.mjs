import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { apply, balance, currencies, emptyState, kinds, matchAsset, totals, warningsFor } from '../web/ledger.mjs'

const asset = (overrides = {}) => ({ id: randomUUID(), name: 'Current account', kind: 'Bank',
  currency: 'AED', value: 100, last4: '0007', ...overrides })
const tx = (overrides = {}) => ({ id: randomUUID(), title: 'Market', type: 'expense', amount: 10,
  category: 'Groceries', currency: 'AED', date: '2026-12-16', assetId: null, source: 'manual', ...overrides })
const addAsset = (state, item) => apply(state, { op: 'asset', item })
test('deposit remarks persist through balance edits and can be cleared',()=>{
  const a=asset({kind:'Deposit',depositDate:'2026-01-05',interestRate:8.25})
  const initial=addAsset(emptyState(),{...a,remarks:'Family account'})
  const edited=addAsset(initial,{...a,value:200})
  assert.equal(edited.assets[0].remarks,'Family account')
  assert.equal(addAsset(edited,{...a,remarks:''}).assets[0].remarks,undefined)
})
const addTx = (state, item, options = {}) => apply(state, { op: 'transaction', item, ...options })
const freeze = obj => {
  if (obj && typeof obj === 'object') {
    for (const value of Object.values(obj)) freeze(value)
    Object.freeze(obj)
  }
  return obj
}

test('clean workspaces do not share data and mutation produces independent records', () => {
  const initial = emptyState()
  assert.deepEqual(initial, { assets: [], transactions: [], reviews: [], processed: [] })
  assert.notEqual(initial.transactions, emptyState().transactions)
  const bank = asset(), purchase = tx({ assetId: bank.id })
  const first = addAsset(freeze(initial), bank)
  const second = addTx(freeze(first), purchase)
  assert.equal(initial.assets.length, 0)
  assert.equal(first.transactions.length, 0)
  purchase.amount = 50
  bank.name = 'Changed'
  assert.equal(second.transactions[0].amount, 10)
  assert.equal(second.assets[0].name, 'Current account')
  const third = addTx(freeze(second), purchase)
  assert.equal(third.transactions.length, 1)
  assert.equal(balance(third, third.assets[0]), 50)
  assert.equal(balance(second, second.assets[0]), 90)
})

test('monthly cash flow includes unlinked entries, account balances include historical entries, currencies stay separate', () => {
  const bank = asset(), gold = asset({ kind: 'Gold', value: 500 }), loan = asset({ kind: 'Loan', value: 130 })
  const india = asset({ currency: 'INR', value: 2000 })
  let data = [bank, gold, loan, india].reduce(addAsset, emptyState())
  for (const item of [
    tx({ assetId: bank.id, amount: 0.1, date: '2026-11-30' }), tx({ assetId: bank.id, amount: 0.2 }),
    tx({ assetId: bank.id, amount: 20.13, type: 'income' }), tx({ amount: 2.13 }),
    tx({ assetId: india.id, amount: 100.01, currency: 'INR' })
  ]) data = addTx(data, item)
  assert.equal(balance(data, bank), 119.83)
  assert.equal(balance(data, loan), 130)
  assert.deepEqual(totals(data, 'AED', '2026-12'), { assets: 619.83, liabilities: 130, net: 489.83, income: 20.13, expense: 2.33, lend: 0, collect: 0, borrow: 0, repay: 0 })
  assert.deepEqual(totals(data, 'INR', '2026-12'), { assets: 1899.99, liabilities: 0, net: 1899.99, income: 0, expense: 100.01, lend: 0, collect: 0, borrow: 0, repay: 0 })
  assert.deepEqual(totals(data, 'EUR', '2026-12'), { assets: 0, liabilities: 0, net: 0, income: 0, expense: 0, lend: 0, collect: 0, borrow: 0, repay: 0 })
  assert.equal(totals(data, 'AED', '2026-11').expense, 0.1)
})

test('cash and credit cards use opposite signs and move across zero without double counting', () => {
  const card = asset({ kind: 'Credit card', value: 20 }), cash = asset({ kind: 'Cash', value: 5, last4: '' })
  let data = [card, cash].reduce(addAsset, emptyState())
  const charge = tx({ assetId: card.id, amount: 15.77 })
  data = addTx(data, charge)
  assert.equal(balance(data, card), 35.77)
  assert.equal(totals(data, 'AED', '2026-12').net, -30.77)
  data = addTx(data, tx({ type: 'income', amount: 40, assetId: card.id }))
  data = addTx(data, tx({ amount: 7, assetId: cash.id }))
  assert.equal(balance(data, card), -4.23)
  assert.equal(balance(data, cash), -2)
  assert.deepEqual(totals(data, 'AED', '2026-12'), { assets: 4.23, liabilities: 2, net: 2.23, income: 40, expense: 22.77, lend: 0, collect: 0, borrow: 0, repay: 0 })
  data = apply(freeze(data), { op: 'removeTransaction', id: charge.id })
  assert.equal(balance(data, card), -20)
  assert.throws(() => apply(data, { op: 'removeTransaction', id: charge.id }))
})

test('linked accounts are protected without changing history or Gmail deduplication', () => {
  const bank = asset(), linked = tx({ assetId: bank.id })
  const state = addTx(addAsset(emptyState(), bank), linked)
  state.reviews.push({ id: randomUUID(), assetId: bank.id })
  state.processed.push('processed-message')
  assert.throws(() => addAsset(state, { ...bank, kind: 'Cash' }), /unlink/i)
  assert.throws(() => addAsset(state, { ...bank, currency: 'INR' }), /unlink/i)
  const updated = addAsset(state, { ...bank, name: 'Salary', value: 150 })
  assert.equal(balance(updated, updated.assets[0]), 140)
  assert.throws(() => apply(freeze(updated), { op: 'removeAsset', id: bank.id }), /linked transactions/i)
  assert.deepEqual(updated.transactions[0], linked)
  assert.equal(updated.reviews[0].assetId, bank.id)
  assert.equal(totals(updated, 'AED', '2026-12').expense, linked.amount)
  assert.deepEqual(updated.processed, ['processed-message'])
  assert.equal(state.transactions[0].assetId, bank.id)
})

test('only an unambiguous bank or card in the same currency can match', () => {
  const bank = asset(), india = asset({ currency: 'INR', kind: 'Credit card' })
  const state = [bank, india, asset({ kind: 'Cash' })].reduce(addAsset, emptyState())
  const alert = { last4: '0007', currency: 'AED' }
  assert.equal(matchAsset(state, alert).id, bank.id)
  assert.equal(matchAsset(state, { ...alert, currency: 'INR' }).id, india.id)
  assert.equal(matchAsset(state, { ...alert, last4: '' }), null)
  assert.equal(matchAsset(state, { ...alert, currency: 'GBP' }), null)
  assert.equal(matchAsset(addAsset(state, asset({ kind: 'Credit card' })), alert), null)
})

test('duplicate imports require explicit confirmation and editing a record cannot duplicate itself', () => {
  const entry = tx({ source: 'sms' }), state = addTx(emptyState(), entry)
  const duplicate = tx({ title: 'Bought online', source: 'gmail' })
  assert.deepEqual(warningsFor(state, entry), [])
  assert.match(warningsFor(state, duplicate)[0], /duplicate/)
  for (const nonDup of [{ type: 'income' }, { amount: 10.01 }, { date: '2026-12-17' }, { currency: 'USD' }])
    assert.deepEqual(warningsFor(state, { ...duplicate, ...nonDup }), [])
  for (const confirmed of [null, false, 'true', 1]) assert.throws(() => addTx(state, duplicate, { confirmed }), /duplicate/)
  assert.equal(addTx(state, duplicate, { confirmed: true }).transactions.length, 2)
})

test('bank reconciliation uses integer cents, the entry day, and a replacement, never an automatic adjustment', () => {
  const bank = asset(), item = tx({ assetId: bank.id, amount: 5.32, source: 'sms' })
  const state = addTx(addAsset(emptyState(), bank), tx({ assetId: bank.id, date: '2026-12-17', amount: 2 }))
  assert.deepEqual(warningsFor(state, item, 94.68), [])
  assert.match(warningsFor(state, item, 94.67)[0], /AED 0\.01/)
  assert.throws(() => addTx(state, item, { reportedBalance: 0 }), /balance/)
  const saved = addTx(state, item, { reportedBalance: 94.67, confirmed: true })
  assert.equal(balance(saved, bank), 92.68)
  assert.deepEqual(warningsFor(saved, { ...item, amount: 3.76 }, 96.24), [])
})

test('a reviewed alert can be posted or dismissed once, and failures preserve the review', () => {
  const bank = asset(), data = addAsset(emptyState(), bank), reviewId = randomUUID()
  data.reviews.push({ id: reviewId, assetId: bank.id, balance: 75 })
  data.processed.push('keep')
  freeze(data)
  const item = tx({ source: 'gmail', assetId: bank.id })
  assert.throws(() => addTx(data, item, { reviewId }), /balance/)
  assert.equal(data.reviews.length, 1)
  const saved = addTx(data, item, { reviewId, confirmed: true })
  assert.equal(saved.reviews.length, 0)
  assert.deepEqual(saved.transactions, [item])
  assert.throws(() => addTx(saved, item, { reviewId, confirmed: true }))
  const dismissed = apply(data, { op: 'dismiss', id: reviewId })
  assert.equal(dismissed.reviews.length + dismissed.transactions.length, 0)
  assert.deepEqual(dismissed.processed, ['keep'])
})

test('reject unsupported links, extra fields, malformed money, IDs and calendar dates', () => {
  const bank = asset()
  const data = addAsset(emptyState(), bank)
  for (const kind of kinds.filter(k => !['Bank', 'Cash', 'Credit card'].includes(k))) {
    const other = asset({ kind })
    assert.throws(() => addTx(addAsset(data, other), tx({ assetId: other.id })))
  }
  for (const invalid of [
    { id: '<img onerror=x>' }, { last4: '12345' }, { name: '  ' }, { value: -10 }, { value: 1.123 },
    { value: NaN }, { value: '200' }, { value: 1e18 }, { kind: 'Stock' }, { raw: 'ignored?' }
  ]) assert.throws(() => addAsset(data, asset(invalid)), { status: 400 })
  for (const invalid of [
    { id: '"><script>' }, { assetId: 'invalid' }, { assetId: randomUUID() }, { assetId: bank.id, currency: 'INR' },
    { title: '<svg>' }, { title: ' ' }, { category: null }, { amount: 0 }, { amount: -1 }, { amount: 0.005 },
    { amount: Infinity }, { amount: '1' }, { source: 'other' }, { type: 'transfer' }, { currency: 'CAD' },
    { date: '2026-02-29' }, { date: '2026-04-31' }, { date: '2026-1-1' }, { arbitrary: {} }
  ]) assert.throws(() => addTx(data, tx(invalid)), { status: 400 })
  for (const code of currencies) assert.equal(addTx(data, tx({ date: '2024-02-29', currency: code })).transactions[0].currency, code)
  for (const action of [null, [], { op: 'reset' }, { op: 'asset' }, { op: 'transaction', item: tx(), data: {} }])
    assert.throws(() => apply(data, action), { status: 400 })
})

test('debit card and account alerts use one bank balance',()=>{
 const bank=asset({debitLast4:'5678'})
 const data=addAsset(emptyState(),bank)
 for(const last4 of ['0007','5678'])assert.equal(matchAsset(data,{last4,currency:'AED'}).id,bank.id)
 assert.equal(balance(addTx(data,tx({assetId:bank.id})),bank),90)
})
