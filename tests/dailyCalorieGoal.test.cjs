const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const babel = require('@babel/core');
const exported = {};
const { code } = babel.transformSync(fs.readFileSync(require.resolve('../src/utils/dailyCalorieGoal.js'), 'utf8'), {
  babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
});
vm.runInNewContext(code, { exports: exported });
const { resolveDailyCalorieGoal } = exported;

test('existing manual goals remain unchanged until estimate linking is enabled', () => {
  assert.equal(resolveDailyCalorieGoal(1800, 2500, true, undefined).dailyGoal, 1800);
  assert.equal(resolveDailyCalorieGoal(1800, 2500, true, false).dailyGoal, 1800);
  assert.equal(resolveDailyCalorieGoal(1800, 2500, false, true).usesEstimate, false);
});
test('linked goals track both increasing and decreasing estimates and preserve manual fallback', () => {
  const saved = JSON.parse(JSON.stringify({ dailyGoal: 1800, goalFollowsExpenditure: true }));
  assert.equal(resolveDailyCalorieGoal(saved.dailyGoal, 2500.4, true, saved.goalFollowsExpenditure).dailyGoal, 2500);
  assert.equal(resolveDailyCalorieGoal(saved.dailyGoal, 2200, true, saved.goalFollowsExpenditure).dailyGoal, 2200);
  assert.equal(resolveDailyCalorieGoal(saved.dailyGoal, 0, true, true).dailyGoal, 0);
  assert.equal(resolveDailyCalorieGoal(saved.dailyGoal, 2200, false, true).dailyGoal, 1800);
  assert.equal(saved.dailyGoal, 1800);
});
test('missing or invalid estimates cannot replace a stored goal', () => {
  for (const estimate of [null, undefined, NaN, Infinity, -1]) {
    const result = resolveDailyCalorieGoal(1800, estimate, true, true);
    assert.equal(result.dailyGoal, 1800);
    assert.equal(result.usesEstimate, false);
  }
});

test('deficit is applied exactly once to both estimated and manual goals', () => {
  const saved = JSON.parse(JSON.stringify({ dailyGoal: 1800, calorieDeficit: 500, subtractCalorieDeficit: true }));
  const goal = estimate => resolveDailyCalorieGoal(saved.dailyGoal, estimate, true, true, saved.calorieDeficit, saved.subtractCalorieDeficit);
  assert.equal(goal(2500).dailyGoal, 2000);
  assert.equal(goal(2700).dailyGoal, 2200);
  assert.equal(goal(2700).appliedDeficit, 500);
  assert.equal(saved.dailyGoal, 1800);
  assert.equal(resolveDailyCalorieGoal(1800, 2500, true, false, 500, true).dailyGoal, 1300);
  assert.equal(resolveDailyCalorieGoal(1800, 2500, false, true, 500, true).dailyGoal, 1300);
  assert.equal(resolveDailyCalorieGoal(1800, 2500, true, true, 500, false).dailyGoal, 2500);
});
test('estimate reductions never produce negative targets and invalid deficits are ignored', () => {
  assert.equal(resolveDailyCalorieGoal(1800, 100, true, true, 500, true).dailyGoal, 0);
  for (const amount of [NaN, Infinity, -1, null]) {
    assert.equal(resolveDailyCalorieGoal(1800, 2500, true, true, amount, true).dailyGoal, 2500);
  }
});
test('fat equivalent uses unrounded daily energy for seven and thirty days', () => {
  const { calorieDeficitEquivalent } = exported;
  const result = calorieDeficitEquivalent(500);
  assert.equal(result.daily, 500 / 9);
  assert.equal(result.weekly, 3500 / 9);
  assert.equal(result.monthly, 15000 / 9);
  assert.equal(calorieDeficitEquivalent(0).monthly, 0);
  for (const amount of [-1, NaN, Infinity, null]) assert.equal(calorieDeficitEquivalent(amount), null);
});

test('deficit survives persisted manual settings and goal source changes without overwriting the base', () => {
  const saved = JSON.parse(JSON.stringify({ dailyGoal: 2100, calorieDeficit: 300, subtractCalorieDeficit: true }));
  for (const [enabled, follow, expected] of [[false, false, 1800], [true, true, 2300], [true, false, 1800], [false, true, 1800]]) {
    const result = resolveDailyCalorieGoal(saved.dailyGoal, 2600, enabled, follow, saved.calorieDeficit, saved.subtractCalorieDeficit);
    assert.equal(result.dailyGoal, expected);
    assert.equal(result.appliedDeficit, 300);
  }
  assert.equal(saved.dailyGoal, 2100);
  assert.equal(resolveDailyCalorieGoal(200, null, false, false, 300, true).dailyGoal, 0);
});
