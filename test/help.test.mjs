import test from 'node:test'
import assert from 'node:assert/strict'
import {articles,searchGuide} from '../web/help.mjs'
test('Every topic has usable steps and a searchable title',()=>{
  assert.equal(new Set(articles.map(a=>a.title)).size,articles.length)
  for(const a of articles){
    assert.ok(a.group&&a.steps.length>=2&&a.steps.every(Boolean))
    assert.equal(searchGuide(a.title)[0]?.title,a.title)
    assert.ok(searchGuide('',a.group).includes(a))
  }
})
test('Plain language, abbreviated, misspelled and grouped searches',()=>{
  for(const [q,title] of [['how can we add cash in lend money','Lend money in cash'],['add cash','Add a Cash'],['lent cash','Lend money in cash'],['update bank details','Add or update bank'],['bank detials','Add or update bank'],['add category','Add a category'],['FD','Create a fixed'],['add salary','Record income'],['where is master data','Find Master Data'],['add loan','Record a loan'],['SIP','Set up a mutual'],['Gmail sync','Connect Gmail'],['credit card bill','Record a credit'],['transfer between accounts','Transfer between'],['wrong balance','Reconcile'],['repayment received','Receive a full']]){
    assert.ok(searchGuide(q)[0]?.title.startsWith(title),q+' got '+searchGuide(q)[0]?.title)
  }
  assert.equal(searchGuide('zzzzzzzz').length,0)
  assert.equal(searchGuide('').length,articles.length)
  assert.ok(searchGuide('cash','Transactions').every(a=>a.group==='Transactions'))
})

test('mobile quick-entry guide describes shortcuts and confirmation',()=>{
  const article=searchGuide('android home screen shortcut')[0]
  assert.equal(article.title,'Install WealthWise on your phone')
  assert.match(article.steps.join(' '),/Income & expenses opens by default/)
  assert.match(article.steps.join(' '),/press and hold the WealthWise icon to choose Add expense or Add income/)
  assert.match(article.note,/only opens a form; enter the details and choose Save transaction/)
})
test('help explains the safer EMI entry and global balance privacy control',()=>{
  const emi=searchGuide('Record a loan or confirm an EMI')[0]
  assert.match(emi.steps.join(' '),/estimated outstanding balance/i)
  assert.match(emi.steps.join(' '),/bank statement/i)
  assert.match(emi.steps.join(' '),/missing EMI expense reminder/)
  const mask=searchGuide('Hide or show balances')[0]
  assert.match(mask.steps.join(' '),/top bar of Dashboard, Assets or Income & expenses/)
})

test('credit card guide separates recurring dates, actual statements and reconciled payments',()=>{
  const setup=searchGuide('Add or edit a credit card')[0]
  assert.match(setup.steps.join(' '),/recurring billing day.*recurring payment day.*actual statement date/)
  const payment=searchGuide('Record a credit card purchase or payment')[0]
  assert.match(payment.steps.join(' '),/Pay card/)
  assert.match(payment.steps.join(' '),/previously recorded debit or credit/)
  assert.match(payment.steps.join(' '),/Payment history/)
  assert.match(payment.note,/another expense would count the purchase twice/)
})
