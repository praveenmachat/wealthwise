import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { apply, emptyState, categoriesFor, findCategory, transactionGroups } from '../web/ledger.mjs'

const add = (data, name, type = 'expense', extra = {}) =>
  apply(data, { op: 'transactionCategory', item: { id: randomUUID(), name, type, ...extra } })

test('a saved category is trimmed, scoped to its type and leaves existing records untouched', () => {
  const asset = { id: randomUUID(), name: 'Lent' }
  const initial = apply(emptyState(), { op: 'assetCategory', item: asset })
  const data = add(initial, '  Pet   care ')
  assert.equal(initial.transactionCategories, undefined)
  assert.equal(data.transactions, initial.transactions)
  assert.equal(data.assetCategories, initial.assetCategories)
  assert.deepEqual(categoriesFor(data, 'expense'), [...transactionGroups.expense, 'Pet care'])
  assert.deepEqual(categoriesFor(data, 'income'), transactionGroups.income)
  assert.equal(findCategory(data, 'expense', ' PET CARE'), 'Pet care')
  const item = { id: randomUUID(), title: 'Vet', type: 'expense', category: 'Pet care', amount: 5,
    date: '2026-12-01', currency: 'AED', assetId: null, source: 'manual' }
  const next = apply(data, { op: 'transaction', item })
  assert.deepEqual(next.transactions, [item])
  assert.equal(next.transactionCategories, data.transactionCategories)
})

test('duplicates are rejected within a type, including built-ins, but allowed across types', () => {
  const data = add(emptyState(), 'Pet care')
  for (const name of ['pet care', '  PET CARE  ', 'Pet  Care', 'ｐet care', 'groceries', ' Other EXPENSE '])
    assert.throws(() => add(data, name), /already exists/)
  assert.equal(add(data, 'Pet care', 'income').transactionCategories.length, 2)
  assert.equal(add(data, 'Groceries', 'income').transactionCategories.length, 2)
})

test('blank, unsafe and malformed categories are rejected and saved names cannot be replaced', () => {
  const data = add(emptyState(), 'Pet care'), [saved] = data.transactionCategories
  for (const name of ['', '   ', '\t\n', null, undefined, 5]) assert.throws(() => add(data, name), /Enter a category name/)
  for (const name of ['<b>', 'x'.repeat(49), 'a\u202eb']) assert.throws(() => add(data, name), /valid category name/)
  for (const type of ['', 'asset', null]) assert.throws(() => add(data, 'Gifts', type), /income or expense/)
  assert.throws(() => add(data, 'Gifts', 'expense', { owner: 'x' }), /Unexpected fields/)
  assert.throws(() => add(data, 'Gifts', 'expense', { id: 'x' }), /Invalid record ID/)
  assert.throws(() => add(data, 'Gifts', 'expense', { id: saved.id }), /already saved/)
})
