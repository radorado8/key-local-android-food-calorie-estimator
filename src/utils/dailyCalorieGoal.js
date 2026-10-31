export function calorieDeficitEquivalent(value) {
  if (!Number.isFinite(value) || value < 0) return null;
  return { daily: value / 9, weekly: value * 7 / 9, monthly: value * 30 / 9 };
}

export function resolveDailyCalorieGoal(manualGoal, estimate, estimateEnabled, followEstimate, deficit = 0, subtractDeficit = false) {
  const usesEstimate = estimateEnabled === true && followEstimate === true
    && Number.isFinite(estimate) && estimate >= 0;
  const baseDailyGoal = usesEstimate ? Math.round(estimate) : manualGoal;
  const appliedDeficit = subtractDeficit === true && Number.isFinite(deficit) && deficit > 0
    ? Math.min(baseDailyGoal, Math.round(deficit)) : 0;
  return { dailyGoal: baseDailyGoal - appliedDeficit, baseDailyGoal, appliedDeficit, usesEstimate };
}
