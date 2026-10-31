export function homeEnergyDisplay({ healthEnabled, estimateEnabled, estimate, burned, active, showBurned = true, showActive = true }) {
  const showEstimatedCalories = healthEnabled && estimateEnabled && Number.isFinite(estimate);
  const showBurnedCalories = healthEnabled && showBurned;
  const showActiveCalories = healthEnabled && showActive;
  return {
    showEstimatedCalories, showBurnedCalories, showActiveCalories,
    showEnergyTable: showEstimatedCalories || showBurnedCalories || showActiveCalories,
    energyArcCount: 1 + Number(showBurnedCalories || showActiveCalories) + Number(showEstimatedCalories),
  };
}
