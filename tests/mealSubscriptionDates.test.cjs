const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const babel = require('@babel/core');
function load(path, mocks = {}) {
  const exports = {};
  const code = babel.transformSync(fs.readFileSync(require.resolve(path), 'utf8'), { babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'] }).code;
  vm.runInNewContext(code, { exports, require: name => { if (!(name in mocks)) throw new Error(name); return mocks[name]; }, console, Date });
  return exports;
}
function service(initial) {
  let raw = JSON.stringify(initial);
  const latest = load('../src/utils/latestMeal.js');
  return load('../src/api/mealService.js', {
    '../utils/latestMeal': latest,
    '@react-native-async-storage/async-storage': { getItem: async () => raw, setItem: async (_k, value) => { raw = value; } },
    'expo-file-system/legacy': {},
    '../utils/restoreImageUris': { restoreImageUris: async records => ({ records, changed: false }) },
  });
}
test('an old meal with a stale today dateObj stays on its saved date after load and edit', async () => {
  const api = service([{ id: '1', timestamp: '2026-10-20T10:00:00.000Z', dateObj: '2026-10-27T10:00:00.000Z', calories: 700 }]);
  let seen;
  const unsubscribe = api.subscribeToMeals(true, meals => { seen = meals; });
  await api.getAllMeals();
  await Promise.resolve();
  assert.equal(seen[0].dateObj.toISOString(), '2026-10-20T10:00:00.000Z');
  await api.updateMeal('1', { timestamp: '2026-10-19T12:00:00.000Z' });
  assert.equal(seen[0].dateObj.toISOString(), '2026-10-19T12:00:00.000Z');
  unsubscribe();
});
test('a subscriber removed before initial load does not receive a stale callback', async () => {
  const api = service([]);
  let calls = 0;
  const unsubscribe = api.subscribeToMeals(true, () => calls++);
  unsubscribe();
  await api.getAllMeals();
  await Promise.resolve();
  assert.equal(calls, 0);
});
