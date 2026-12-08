import {
  isHealthDataAvailable,
  queryStatisticsForQuantity,
  querySources,
  requestAuthorization,
  subscribeToChanges,
} from '@kingstinct/react-native-healthkit';

import { estimateDailyExpenditure, getExpenditureDateRanges, localDateKey, validEnergy } from '../utils/calorieExpenditure';

const ENERGY_TYPES = [
  'HKQuantityTypeIdentifierActiveEnergyBurned',
  'HKQuantityTypeIdentifierBasalEnergyBurned',
];

export async function getHealthConnectAvailability() {
  try {
    return (await isHealthDataAvailable()) ? 'available' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

export async function connectHealthConnect() {
  const availability = await getHealthConnectAvailability();
  if (availability !== 'available') return { connected: false, availability };

  try {
    // HealthKit deliberately does not expose whether read access was granted.
    // This confirms that the authorization request completed, not the user's choice.
    await requestAuthorization({ toRead: ENERGY_TYPES });
    return { connected: true, availability };
  } catch {
    return { connected: false, availability: 'unavailable' };
  }
}

export async function hasTotalCaloriesPermission() {
  // HealthKit hides read-permission status. The app only calls this while its
  // own “Apple Health” setting is enabled, after requesting authorization.
  return (await getHealthConnectAvailability()) === 'available';
}

async function readEnergy(identifier, startDate, endDate, garminMode = false) {
  const filter = { date: { startDate, endDate } };
  if (garminMode) {
    const sources = await querySources(identifier, filter);
    filter.sources = sources.filter(source => source.bundleIdentifier === 'com.garmin.connect.mobile');
    if (!filter.sources.length) return null;
  }
  const result = await queryStatisticsForQuantity(identifier, ['cumulativeSum'], {
    unit: 'kcal', filter,
  });
  return validEnergy(result.sumQuantity?.quantity);
}

export async function getCalorieExpenditure({ garminMode = false } = {}) {
  const { todayStart, yesterdayStart, now } = getExpenditureDateRanges();
  const empty = { date: localDateKey(now), burnedCalories: null, estimatedBurnedCalories: null,
    todayActiveCalories: null, todayRestingCalories: null, yesterdayRestingCalories: null };
  if (!(await hasTotalCaloriesPermission())) return empty;
  const todayEnd = new Date(todayStart);
  todayEnd.setDate(todayEnd.getDate() + 1);
  const end = garminMode ? todayEnd : now;
  // Sum energy quantities only. Workout records are not a third source of energy.
  const results = await Promise.allSettled([
    readEnergy(ENERGY_TYPES[0], todayStart, end, garminMode),
    readEnergy(ENERGY_TYPES[1], todayStart, end, garminMode),
    garminMode ? Promise.resolve(null) : readEnergy(ENERGY_TYPES[1], yesterdayStart, todayStart),
  ]);
  const [activeToday, restingToday, yesterdayResting] = results.map(r => r.status === 'fulfilled' ? r.value : null);
  return {
    ...empty,
    sampledAt: new Date().toISOString(),
    garminOnly: garminMode,
    rawBurnedCalories: activeToday === null && restingToday === null
      ? null : (activeToday ?? 0) + (restingToday ?? 0),
    burnedCalories: activeToday === null && restingToday === null
      ? null : Math.round((activeToday ?? 0) + (restingToday ?? 0)),
    todayActiveCalories: activeToday,
    todayRestingCalories: restingToday,
    yesterdayRestingCalories: yesterdayResting,
    estimatedBurnedCalories: garminMode ? null : estimateDailyExpenditure(yesterdayResting, activeToday),
  };
}

export async function getTodayBurnedCalories() {
  return (await getCalorieExpenditure()).burnedCalories;
}

export function openHealthConnectSettingsScreen() {
  // iOS exposes Health permissions in Settings > Health > Data Access & Devices.
}

export async function getHistoricalBurnedCalories(dates, { garminMode = false } = {}) {
  if (!(await hasTotalCaloriesPermission())) return {};
  const values = {};
  for (let offset = 0; offset < dates.length; offset += 4) {
    await Promise.all(dates.slice(offset, offset + 4).map(async key => {
      const [year, month, day] = key.split('-').map(Number);
      const start = new Date(year, month - 1, day);
      const end = new Date(start);
      end.setDate(end.getDate() + 1);
      try {
        const [active, resting] = await Promise.all(ENERGY_TYPES.map(type => readEnergy(type, start, end, garminMode)));
        if (active !== null || resting !== null) values[key] = {
          calories: Math.round((active ?? 0) + (resting ?? 0)),
          activeCalories: active, restingCalories: resting, checkedOn: localDateKey(),
        };
      } catch { /* Preserve cached data on failure. */ }
    }));
  }
  return values;
}

// HealthKit observer queries notify us while the app is open when new samples arrive.
export function subscribeHealthChanges(callback) {
  const subscriptions = [];
  try {
    for (const type of ENERGY_TYPES) subscriptions.push(subscribeToChanges(type, callback));
  } catch (error) {
    subscriptions.forEach(subscription => subscription.remove());
    return () => {};
  }
  return () => subscriptions.forEach(subscription => subscription.remove());
}
