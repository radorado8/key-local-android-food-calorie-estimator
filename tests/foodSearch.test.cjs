const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const babel = require('@babel/core');
const output = {};
const { code } = babel.transformSync(fs.readFileSync(require.resolve('../src/utils/foodSearch.js'), 'utf8'), {
  babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
});
vm.runInNewContext(code, { exports: output });
const { buildFoodSearchIndex, foodSearchResults } = output;
const history = [
  { id: 'same', name: 'Jablko', timestamp: '2026-11-20T10:00:00Z' },
  { id: 'older', name: 'Jablko!', timestamp: '2026-11-19T10:00:00Z' },
  { id: 'juice', name: 'Jablkový džús', timestamp: '2026-11-21T10:00:00Z' },
];
const favorites = [
  { id: 'same', name: 'Jablko', createdAt: '2026-11-21T09:00:00Z', listId: 'second-library' },
  { id: 'fav-other', name: 'Jablko', createdAt: '2026-11-18T09:00:00Z', listId: 'default' },
];
const index = () => [...buildFoodSearchIndex(history, 'history'), ...buildFoodSearchIndex(favorites, 'favorite')];
test('combined results rank exact names before prefixes, then newest across both sources', () => {
  const results = foodSearchResults(index(), 'Jáblko!', true);
  assert.equal(results.length, 4);
  assert.equal(results[0]._searchSource, 'favorite');
  assert.equal(results[1]._searchSource, 'history');
  assert.equal(results[2].id, 'fav-other');
  assert.equal(results[3].id, 'juice');
  assert.equal(results[0].id, results[1].id); // Same ID does not erase another source.
  assert.equal(favorites[0]._searchSource, undefined); // Input records are never modified.
});
test('uniqueness applies only to history and honors the saved setting', () => {
  assert.equal(foodSearchResults(index(), 'jablko', true).filter(i => i._searchSource === 'history').length, 2);
  assert.equal(foodSearchResults(index(), 'jablko', false).filter(i => i._searchSource === 'history').length, 3);
  assert.equal(foodSearchResults(index(), 'jablko', true).filter(i => i._searchSource === 'favorite').length, 2);
});
test('local history search still excludes favorites; empty or absent matches return no results', () => {
  assert.equal(foodSearchResults(buildFoodSearchIndex(history, 'history'), 'jablko').length, 2);
  assert.equal(foodSearchResults(index(), '').length, 0);
  assert.equal(foodSearchResults(index(), 'banana').length, 0);
});
