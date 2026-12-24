import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { apply, emptyState, isDeposit, kinds } from '../web/ledger.mjs'
import { screen } from '../web/views.mjs'

const base = (extra = {}) => ({ id: randomUUID(), name: 'Example FD', kind: 'Deposit', currency: 'INR', value: 1000, last4: '', ...extra })
const details = { depositDate: '2026-01-05', interestRate: 8.25 }
const save = (data, item) => apply(data, { op: 'asset', item })
const render = data => screen({ month: '2026-12', currency: 'INR', tab: 'assets', data })
const without = (item, key) => Object.fromEntries(Object.entries(item).filter(([k]) => k !== key))

test('a new deposit stores and shows both details and keeps them when an edit omits them', () => {
  const item = base(details)
  const saved = save(emptyState(), item)
  assert.equal(saved.assets[0].depositDate, '2026-01-05')
  assert.equal(saved.assets[0].interestRate, 8.25)
  assert.match(render(saved), /Deposit date · 2026-01-05/)
  assert.match(render(saved), /Annual interest rate · 8\.25%/)
  const edited = save(saved, { ...base(), id: item.id, value: 2000 })
  assert.deepEqual([edited.assets[0].value, edited.assets[0].interestRate], [2000, 8.25])
  assert.equal(save(saved, { ...item, interestRate: 7.125 }).assets[0].interestRate, 7.125)
})

test('missing and invalid details are rejected', () => {
  for (const key of Object.keys(details)) assert.throws(() => save(emptyState(), without(base(details), key)), { status: 400 })
  for (const depositDate of ['', null, '2026-02-30', '05/01/2026', '1899-12-31', '9999-01-01', 20260105])
    assert.throws(() => save(emptyState(), base({ ...details, depositDate })), /deposit date/)
  for (const interestRate of [null, '', '8.25', -0.01, 100.01, NaN, Infinity, 8.12345])
    assert.throws(() => save(emptyState(), base({ ...details, interestRate })), /interest rate/)
  for (const interestRate of [0, 100, 0.07, 8.1234])
    assert.equal(save(emptyState(), base({ ...details, interestRate })).assets[0].interestRate, interestRate)
  // Clearing a saved value is an error, not a silent return to the old one.
  const item = base(details), saved = save(emptyState(), item)
  assert.throws(() => save(saved, { ...item, interestRate: null }), /interest rate/)
})

test('a legacy deposit shows missing values, stays unchanged and must be completed when edited', () => {
  const legacy = base({ remarks: 'Family' })
  const data = { ...emptyState(), assets: [legacy] }
  assert.equal(render(data).match(/Not provided/g).length, 2)
  assert.throws(() => save(data, { ...legacy, name: 'Renamed' }), /deposit date/)
  assert.throws(() => save(data, { ...legacy, depositDate: details.depositDate }), /interest rate/)
  const other = save(data, base({ kind: 'Gold' }))
  assert.deepEqual(other.assets.find(a => a.id === legacy.id), legacy)
  const scanned = apply(data, { op: 'snapshot', rows: [{ id: legacy.id, kind: 'Deposit', currency: 'INR', value: 1100 }] })
  assert.deepEqual(scanned.assets[0], { ...legacy, value: 1100 })
  assert.deepEqual(save(data, { ...legacy, ...details }).assets[0], { ...legacy, ...details })
})

test('custom deposit categories follow the same rules and renaming one never erases details', () => {
  const id = randomUUID(), named = name => apply(emptyState(), { op: 'assetCategory', item: { id, name } })
  for (const name of ['Fixed deposit', 'Recurring Deposits', 'NRE FD'])
    assert.ok(isDeposit(named(name), { kind: 'Other', categoryId: id }), name)
  assert.ok(!isDeposit(named('Money lent'), { kind: 'Other', categoryId: id }))
  const data = named('Fixed deposit'), item = base({ kind: 'Other', categoryId: id })
  assert.throws(() => save(data, item), /deposit date/)
  const saved = save(data, { ...item, ...details })
  const renamed = apply(saved, { op: 'assetCategory', item: { id, name: 'Term savings' } })
  assert.equal(save(renamed, { ...item, value: 5 }).assets[0].interestRate, 8.25)
})

test('other asset types neither need, accept nor retain deposit details', () => {
  for (const kind of kinds.filter(k => k !== 'Deposit')) {
    const item = base({ kind, ...(kind === 'Fund' ? { fundType: 'lumpSum' } : {}) })
    const saved = save(emptyState(), item)
    assert.ok(!('depositDate' in saved.assets[0]) && !('interestRate' in saved.assets[0]), kind)
    assert.doesNotMatch(render(saved), /Deposit date|interest rate/)
    assert.throws(() => save(emptyState(), { ...item, ...details }), /only to deposits/)
  }
  const item = base(details), saved = save(emptyState(), item)
  assert.equal(save(saved, { ...base({ kind: 'Gold' }), id: item.id }).assets[0].depositDate, undefined)
})
