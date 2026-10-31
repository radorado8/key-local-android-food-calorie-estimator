const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const babel = require('@babel/core');
const exported = {};
const { code } = babel.transformSync(fs.readFileSync(require.resolve('../src/utils/homeEnergyDisplay.js'), 'utf8'), {
  babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
});
vm.runInNewContext(code, { exports: exported });
const display = options => exported.homeEnergyDisplay({ healthEnabled: true, estimateEnabled: true, estimate: 2400, burned: 1200, active: 300, ...options });
test('defaults preserve all health values with three arcs', () => {
  const result = display({});
  assert.equal(result.energyArcCount, 3);
  assert.ok(result.showBurnedCalories && result.showActiveCalories && result.showEstimatedCalories);
});
test('every visibility combination packs the arcs without reserving hidden rings', () => {
  for (const showBurned of [true, false]) for (const showActive of [true, false]) for (const estimateEnabled of [true, false]) {
    const result = display({ showBurned, showActive, estimateEnabled });
    assert.equal(result.showBurnedCalories, showBurned);
    assert.equal(result.showActiveCalories, showActive);
    assert.equal(result.energyArcCount, 1 + Number(showBurned || showActive) + Number(estimateEnabled));
    assert.equal(result.showEnergyTable, showBurned || showActive || estimateEnabled);
  }
});
test('disabled health hides measurement rows; missing readings retain enabled rows and zero remains valid', () => {
  assert.equal(display({ healthEnabled: false }).energyArcCount, 1);
  assert.equal(display({ healthEnabled: false }).showEnergyTable, false);
  assert.equal(display({ burned: null, active: null, estimate: null }).energyArcCount, 2);
  assert.equal(display({ burned: null, active: null }).showBurnedCalories, true);
  assert.equal(display({ burned: undefined, active: undefined }).showActiveCalories, true);
  assert.equal(display({ burned: null, active: null, showBurned: false, showActive: false }).energyArcCount, 2);
  assert.equal(display({ burned: null, active: null, estimate: null, showBurned: false, showActive: false }).energyArcCount, 1);
  assert.equal(display({ burned: 0, active: 0 }).showBurnedCalories, true);
  assert.equal(display({ burned: 0, active: 0 }).showActiveCalories, true);
  assert.equal(display({ showBurned: false, showActive: false }).showEstimatedCalories, true);
});
