import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { loadAccounts } from './accounts.mjs';
import { studioRoot } from './catalog.mjs';
import { createStore } from './store.mjs';
import { loadAccountNames, names } from '../src/lib.ts';

const coffee = { account: 'coffee-2', name: '街角咖啡', industry: '咖啡', colors: ['#59361e'] };

function workspace() {
  const root = join(studioRoot, 'tmp');
  mkdirSync(root, { recursive: true });
  return mkdtempSync(join(root, 'accounts-'));
}

test('新增行业账号对选择器、品牌设置和作品保存使用同一标识，各工作空间独立', t => {
  const dir = workspace();
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const original = createStore(db, dir);
  const current = original.brands();
  assert.deepEqual(current.map(b => b.label), ['UNION优尼恩', 'UNION HUB 张家港']);
  writeFileSync(join(dir, 'accounts.json'), JSON.stringify([coffee, { account: 'museum', name: '艺术馆' }]));
  const store = createStore(db, dir);
  assert.equal(store.account('coffee-2'), coffee.account);
  assert.throws(() => original.account('coffee-2'), /账号/);
  assert.deepEqual(store.accounts[2], coffee);
  assert.equal(store.accounts[3].industry, '');
  const brands = store.brands();
  assert.deepEqual(brands.slice(0, 2), current);
  assert.equal(loadAccountNames(brands, 'coffee-2'), 'coffee-2');
  assert.equal(names['coffee-2'], coffee.name);
  assert.equal(loadAccountNames(brands, 'missing'), 'union');
  assert.equal(loadAccountNames(brands, 'hub'), 'hub');
  const modified = { ...brands[2], name: '月光烘焙', rules: '暖棕色', copySamples: '今早的第一壶。' };
  assert.throws(() => store.saveBrand('hub', modified), /账号/);
  const saved = store.saveBrand('coffee-2', modified);
  assert.deepEqual(saved[2], modified);
  assert.deepEqual(saved.slice(0, 2), current);
  assert.equal(loadAccountNames(saved, 'coffee-2'), 'coffee-2');
  assert.equal(names['coffee-2'], coffee.name);
  assert.deepEqual(store.resetBrand('coffee-2'), brands);
  const page = { imageId: '', ratio: '3:4', title: '', subtitle: '', color: '#000000', fontSize: 72,
    align: 'left', x: 0, y: 0, shade: 0, zoom: 1, offsetX: 50, offsetY: 50, brand: '', logoId: '' };
  const project = store.saveProject({ account: 'coffee-2', title: '手冲', caption: '', status: 'draft', pages: [page] });
  assert.equal(store.versions(project.id)[0].account, 'coffee-2');
  assert.throws(() => store.saveProject({ ...project, account: 'unconfigured' }), /账号/);
});

test('配置拒绝路径、保留标识、重复账号和无效品牌信息', () => {
  const dir = workspace();
  function reject(config) {
    writeFileSync(join(dir, 'accounts.json'), JSON.stringify(config));
    assert.throws(() => loadAccounts(dir));
  }
  for (const account of ['../shop', 'a/b', 'a\\b', 'shop.', 'all', 'hub', 'union', 'con', 'nul',
    'aux', 'prn', 'com3', 'lpt9', '__proto__', 'constructor', 'prototype', 'HOT', '8a',
    'a--b', 'a-', 'a'.repeat(33), null, 7]) reject([{ ...coffee, account }]);
  reject([coffee, coffee]);
  reject([null]);
  reject({ coffee });
  reject([{ ...coffee, name: '   ' }]);
  reject([{ ...coffee, industry: 1 }]);
  reject([{ ...coffee, colors: [] }]);
  reject([{ ...coffee, colors: ['not-a-color'] }]);
});
