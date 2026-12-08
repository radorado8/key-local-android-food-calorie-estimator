import { DEFAULT_MEAL_STARTS, validMealStarts } from '../utils/mealTypes';
import { additionalBurnedForDay, adjustedBurnedTotal, setBurnedAdjustment, mergeBurnedHealthReading } from '../utils/additionalBurnedCalories';
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform, useColorScheme } from 'react-native';
import * as Localization from 'expo-localization';
import { DEFAULT_PUBLIC_MODEL_ID } from '../config/aiModels';
import { DEFAULT_MODELS, isAIProvider } from '../config/aiProviders';
import { resolveMacroGoals, validMacroGoals } from '../utils/macroGoals';
import { resolveDailyCalorieGoal } from '../utils/dailyCalorieGoal';

import { COLOR_THEMES, getPalette } from '../theme/palette';
import { calculateRestingProfile, estimateGarminExpenditure, estimateDailyExpenditure, localDateKey, rememberRestingEnergy, rememberDailyEnergyReading, resolveRestingBaseline, sanitizeRestingHistory, validEnergy } from '../utils/calorieExpenditure';
import { burnedHistoryDates, sanitizeBurnedHistory, recentBurnedDates, reconcileBurnedHistory } from '../utils/burnedHistory';
import { getHistoricalBurnedCalories, getCalorieExpenditure, subscribeHealthChanges } from '../api/healthConnect';

import { normalizeReasoning } from '../config/reasoning';

const STORAGE_KEY = 'settings.v1';

const SettingsContext = createContext(null);

export function SettingsProvider({ children }) {
  const [burnedCaloriesHistory, setBurnedCaloriesHistory] = useState({});
  const historyReadInFlight = useRef(false);
  const [manualDailyGoal, setDailyGoal] = useState(2100);
  const [customMacroGoals, setCustomMacroGoals] = useState(null);
  const [aiModel, setAiModel] = useState(DEFAULT_PUBLIC_MODEL_ID);
  const [aiProvider, setAiProvider] = useState('gemini');
  const [providerModels, setProviderModels] = useState({});
  const [modelReasoning, setModelReasoning] = useState({});
  const [claudeVoiceProvider, setClaudeVoiceProvider] = useState('none');

  const systemLang = Localization.getLocales()[0]?.languageCode;
  const supportedLangs = ['sk', 'en', 'de', 'es', 'fr', 'pl', 'cs', 'it'];
  const initialLang = supportedLangs.includes(systemLang) ? systemLang : 'en';

  const [language, setLanguage] = useState(initialLang);
  const [theme, setTheme] = useState('system');
  const [showCalorieFatEquivalent, setShowCalorieFatEquivalent] = useState(false);
  const [galleryPhotoReviewEnabled, setGalleryPhotoReviewEnabled] = useState(false);
  const [showLatestMeal, setShowLatestMeal] = useState(null);
  const [showHomeActiveCalories, setShowHomeActiveCalories] = useState(true);
  const [showHomeBurnedCalories, setShowHomeBurnedCalories] = useState(true);
  const [showMealElapsed, setShowMealElapsed] = useState(true);
  const [analyticsRangeModes, setAnalyticsRangeModes] = useState({ week: "rolling", fortnight: "rolling", month: "absolute", year: "rolling" });
  const [mealGapLimits, setMealGapLimits] = useState({ min: 1, max: 9 });
  const [mealTypeStarts, setMealTypeStarts] = useState(DEFAULT_MEAL_STARTS);
  const [weekStart, setWeekStart] = useState("monday");
  const [colorTheme, setColorTheme] = useState('original');
  const [useLocalStorage, setUseLocalStorage] = useState(true);
  const [customModels, setCustomModels] = useState([]);
  const [foodCategories, setFoodCategories] = useState([]);
  const [hydrated, setHydrated] = useState(false);
  const [saveFoodImages, setSaveFoodImages] = useState(true);
  const [showImagesInHistory, setShowImagesInHistory] = useState(true);
  const [showUniqueHistorySearchResults, setShowUniqueHistorySearchResults] = useState(true);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(true);
  const [autoSaveSeconds, setAutoSaveSeconds] = useState(10);
  const [healthConnectEnabled, setHealthConnectEnabled] = useState(false);
  const [expenditureEstimateEnabled, setEstimateEnabled] = useState(false);
  const [calorieDeficit, setCalorieDeficit] = useState(0);
  const [subtractCalorieDeficit, setSubtractCalorieDeficit] = useState(false);
  const [goalFollowsExpenditure, setGoalFollowsExpenditure] = useState(false);
  const [garminModeEnabled, setGarminModeEnabled] = useState(false);
  const [garminRestingCalories, setGarminRestingCalories] = useState(2100);
  const [manualRestingCalories, setManualRestingCalories] = useState(null);
  const [restingEnergyProfile, setRestingEnergyProfile] = useState(null);
  const [restingCaloriesHistory, setRestingCaloriesHistory] = useState({});
  const [dailyEnergyReading, setDailyEnergyReading] = useState(null);
  const [healthExpenditure, setCalorieExpenditure] = useState({ burnedCalories: null });
  const [currentDay, setCurrentDay] = useState(localDateKey());
  useEffect(() => {
    const updateDay = () => setCurrentDay(localDateKey());
    const timer = setInterval(updateDay, 30000);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') updateDay(); });
    return () => { clearInterval(timer); listener.remove(); };
  }, []);
  const additionalBurnedCalories = additionalBurnedForDay(burnedCaloriesHistory, currentDay);
  const additionalCountsAsActive = burnedCaloriesHistory[currentDay]?.additionalCountsAsActive === true;
  const garminMode = ['android', 'ios'].includes(Platform.OS) && garminModeEnabled;
  const iosGarmin = Platform.OS === 'ios' && garminMode;
  const currentHealth = healthConnectEnabled && healthExpenditure.date === currentDay
    && (Platform.OS !== 'ios' || !!healthExpenditure.garminOnly === iosGarmin) ? healthExpenditure : {};
  // Keep the cached total scoped to the source used by the current mode.
  const cachedGarmin = dailyEnergyReading?.calculationKey?.startsWith('garmin-ios:') === true;
  const cachedMixedGarmin = dailyEnergyReading?.calculationKey?.startsWith('garmin:') === true;
  const compatibleCache = Platform.OS !== 'ios' || (iosGarmin === cachedGarmin && !cachedMixedGarmin);
  const cachedReading = compatibleCache ? dailyEnergyReading : null;
  const cachedTodayTotal = cachedReading?.date === currentDay ? validEnergy(cachedReading.total) : null;
  const healthBurnedCalories = currentHealth.burnedCalories ?? cachedTodayTotal;
  const burnedCalories = healthConnectEnabled ? adjustedBurnedTotal(healthBurnedCalories, additionalBurnedCalories) : null;
  const restingBaseline = garminMode ? { calories: garminRestingCalories, source: 'garmin' } : resolveRestingBaseline({ manual: manualRestingCalories,
    yesterday: currentHealth.yesterdayRestingCalories, history: restingCaloriesHistory });
  const sourceTotal = currentHealth.rawBurnedCalories ?? healthBurnedCalories;
  const garminEstimate = garminMode && !iosGarmin && currentHealth.sampledAt
    && localDateKey(new Date(currentHealth.sampledAt)) === currentHealth.date
    ? estimateGarminExpenditure(sourceTotal, garminRestingCalories, currentHealth.sampledAt) : null;
  const measuredActiveCalories = garminMode && !iosGarmin ? (garminEstimate?.active ?? null) : (currentHealth.todayActiveCalories ?? null);
  const rawEstimatedBurnedCalories = estimateDailyExpenditure(restingBaseline.calories, measuredActiveCalories ?? 0);
  const candidate = {
    date: currentHealth.date,
    total: sourceTotal,
    active: measuredActiveCalories,
    estimated: rawEstimatedBurnedCalories,
    calculationKey: `${iosGarmin ? "garmin-ios" : garminMode ? "garmin" : "health"}:${restingBaseline.calories}`,
  };
  const todayReading = healthConnectEnabled ? rememberDailyEnergyReading(cachedReading, candidate) : null;
  const baseActiveCalories = todayReading?.active ?? measuredActiveCalories;
  const activeCalories = adjustedBurnedTotal(baseActiveCalories, healthConnectEnabled && additionalCountsAsActive ? additionalBurnedCalories : 0);
  const activeCaloriesAvailable = validEnergy(activeCalories) !== null;
  const estimatedBurnedCalories = adjustedBurnedTotal(estimateDailyExpenditure(restingBaseline.calories, baseActiveCalories ?? 0), healthConnectEnabled ? additionalBurnedCalories : 0);
  const { dailyGoal, baseDailyGoal, appliedDeficit, usesEstimate: usesEstimatedDailyGoal } = resolveDailyCalorieGoal(manualDailyGoal, estimatedBurnedCalories, expenditureEstimateEnabled, goalFollowsExpenditure, calorieDeficit, subtractCalorieDeficit);
  const healthReadVersion = useRef(0);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (!raw) {
          if (!cancelled) setHydrated(true);
          return;
        }
        const parsed = JSON.parse(raw);
        if (!cancelled) {
          if (Number.isFinite(parsed?.dailyGoal)) setDailyGoal(parsed.dailyGoal);
          if (validMacroGoals(parsed?.customMacroGoals)) setCustomMacroGoals(parsed.customMacroGoals);
          if (typeof parsed?.aiModel === 'string') {
            setAiModel(parsed.aiModel);
          }
          if (parsed?.modelReasoning && typeof parsed.modelReasoning === 'object' && !Array.isArray(parsed.modelReasoning)) setModelReasoning(parsed.modelReasoning);
          if (isAIProvider(parsed?.aiProvider)) setAiProvider(parsed.aiProvider);
          if (parsed?.providerModels && typeof parsed.providerModels === 'object') {
            setProviderModels(Object.fromEntries(Object.entries(parsed.providerModels).filter(([id, model]) => isAIProvider(id) && typeof model === 'string' && model.trim())));
          }
          if (['none', 'gemini', 'openai'].includes(parsed?.claudeVoiceProvider)) setClaudeVoiceProvider(parsed.claudeVoiceProvider);
          if (typeof parsed?.language === 'string') setLanguage(parsed.language);
          if (typeof parsed?.showCalorieFatEquivalent === 'boolean') setShowCalorieFatEquivalent(parsed.showCalorieFatEquivalent);
          if (typeof parsed?.galleryPhotoReviewEnabled === 'boolean') setGalleryPhotoReviewEnabled(parsed.galleryPhotoReviewEnabled);
          if (typeof parsed?.showLatestMeal === 'boolean') setShowLatestMeal(parsed.showLatestMeal);
          if (typeof parsed?.showHomeActiveCalories === 'boolean') setShowHomeActiveCalories(parsed.showHomeActiveCalories);
          if (typeof parsed?.showHomeBurnedCalories === 'boolean') setShowHomeBurnedCalories(parsed.showHomeBurnedCalories);
          if (typeof parsed?.showMealElapsed === 'boolean') setShowMealElapsed(parsed.showMealElapsed);
          if (Number.isFinite(parsed?.mealGapLimits?.min) && Number.isFinite(parsed?.mealGapLimits?.max) && parsed.mealGapLimits.min >= 0 && parsed.mealGapLimits.max <= 24 && parsed.mealGapLimits.min < parsed.mealGapLimits.max) setMealGapLimits(parsed.mealGapLimits);
          if (validMealStarts(parsed?.mealTypeStarts)) setMealTypeStarts(parsed.mealTypeStarts);
          if (['monday', 'sunday'].includes(parsed?.weekStart)) setWeekStart(parsed.weekStart);
          if (parsed?.analyticsRangeModes && typeof parsed.analyticsRangeModes === 'object') {
            setAnalyticsRangeModes(previous => ({ ...previous, ...Object.fromEntries(Object.entries(parsed.analyticsRangeModes).filter(([key, value]) => ['week', 'fortnight', 'month', 'year'].includes(key) && ['rolling', 'absolute'].includes(value))) }));
          }
          if (COLOR_THEMES.includes(parsed?.colorTheme)) setColorTheme(parsed.colorTheme);
          if (typeof parsed?.theme === 'string') setTheme(parsed.theme);
          if (Array.isArray(parsed?.customModels)) setCustomModels(parsed.customModels);
          if (Array.isArray(parsed?.foodCategories)) setFoodCategories(parsed.foodCategories);
          if (typeof parsed?.saveFoodImages === 'boolean') setSaveFoodImages(parsed.saveFoodImages);
          if (typeof parsed?.showImagesInHistory === 'boolean') setShowImagesInHistory(parsed.showImagesInHistory);
          if (typeof parsed?.showUniqueHistorySearchResults === 'boolean') setShowUniqueHistorySearchResults(parsed.showUniqueHistorySearchResults);
          if (typeof parsed?.termsAccepted === 'boolean') setTermsAccepted(parsed.termsAccepted);
          if (typeof parsed?.autoSaveEnabled === 'boolean') setAutoSaveEnabled(parsed.autoSaveEnabled);
          if (Number.isFinite(parsed?.autoSaveSeconds)) setAutoSaveSeconds(parsed.autoSaveSeconds);
          if (typeof parsed?.healthConnectEnabled === 'boolean') setHealthConnectEnabled(parsed.healthConnectEnabled);
          if (typeof parsed?.garminModeEnabled === 'boolean') setGarminModeEnabled(parsed.garminModeEnabled);
          if (validEnergy(parsed?.garminRestingCalories) !== null && parsed.garminRestingCalories <= 10000) setGarminRestingCalories(parsed.garminRestingCalories);
          if (typeof parsed?.expenditureEstimateEnabled === 'boolean') setEstimateEnabled(parsed.expenditureEstimateEnabled);
          if (Number.isInteger(parsed?.calorieDeficit) && parsed.calorieDeficit >= 0 && parsed.calorieDeficit <= 10000) setCalorieDeficit(parsed.calorieDeficit);
          setSubtractCalorieDeficit(parsed?.subtractCalorieDeficit === true);
          setGoalFollowsExpenditure(parsed?.goalFollowsExpenditure === true && parsed?.expenditureEstimateEnabled === true);
          if (validEnergy(parsed?.manualRestingCalories) !== null && parsed.manualRestingCalories <= 10000) setManualRestingCalories(parsed.manualRestingCalories);
          if (calculateRestingProfile(parsed?.restingEnergyProfile)) setRestingEnergyProfile(parsed.restingEnergyProfile);
          setRestingCaloriesHistory(sanitizeRestingHistory(parsed?.restingCaloriesHistory));
          setBurnedCaloriesHistory(sanitizeBurnedHistory(parsed?.burnedCaloriesHistory));
          setDailyEnergyReading(rememberDailyEnergyReading(parsed?.dailyEnergyReading, null));
          // Enforce local storage for this version
          setUseLocalStorage(true);
          setHydrated(true);
        }
      } catch {
        if (!cancelled) setHydrated(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    AsyncStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ modelReasoning, burnedCaloriesHistory, aiProvider, providerModels, claudeVoiceProvider, dailyGoal: manualDailyGoal, goalFollowsExpenditure, calorieDeficit, subtractCalorieDeficit, customMacroGoals, aiModel, language, theme, colorTheme, showCalorieFatEquivalent, galleryPhotoReviewEnabled, analyticsRangeModes, mealGapLimits, mealTypeStarts, weekStart, showMealElapsed, showHomeActiveCalories, showHomeBurnedCalories, showLatestMeal, useLocalStorage, customModels, foodCategories, saveFoodImages, showImagesInHistory, showUniqueHistorySearchResults, termsAccepted, autoSaveEnabled, autoSaveSeconds, healthConnectEnabled, expenditureEstimateEnabled, garminModeEnabled, garminRestingCalories, manualRestingCalories, restingEnergyProfile, restingCaloriesHistory, dailyEnergyReading })
    ).catch(() => { });
  }, [modelReasoning, aiProvider, providerModels, claudeVoiceProvider, manualDailyGoal, goalFollowsExpenditure, calorieDeficit, subtractCalorieDeficit, customMacroGoals, aiModel, language, theme, colorTheme, showCalorieFatEquivalent, galleryPhotoReviewEnabled, analyticsRangeModes, mealGapLimits, mealTypeStarts, weekStart, showMealElapsed, showHomeActiveCalories, showHomeBurnedCalories, showLatestMeal, useLocalStorage, customModels, foodCategories, saveFoodImages, showImagesInHistory, showUniqueHistorySearchResults, termsAccepted, autoSaveEnabled, autoSaveSeconds, healthConnectEnabled, expenditureEstimateEnabled, garminModeEnabled, garminRestingCalories, manualRestingCalories, restingEnergyProfile, restingCaloriesHistory, dailyEnergyReading, burnedCaloriesHistory, hydrated]);

  useEffect(() => {
    if (!hydrated || !healthConnectEnabled) return;
    setDailyEnergyReading(previous => rememberDailyEnergyReading(compatibleCache ? previous : null, candidate));
  }, [hydrated, healthConnectEnabled, candidate.date, candidate.total, candidate.active, candidate.estimated, candidate.calculationKey]);

  const refreshBurnedCalories = async (requestMissingPermissions = false, historicalDays = 1) => {
    const version = ++healthReadVersion.current;
    if (!hydrated || !['android', 'ios'].includes(Platform.OS) || !healthConnectEnabled) {
      setCalorieExpenditure({ burnedCalories: null, estimatedBurnedCalories: null });
      return null;
    }
    try {
      const expenditure = await getCalorieExpenditure({ requestMissingPermissions, garminMode });
      if (version !== healthReadVersion.current) return null;
      setCalorieExpenditure(expenditure);
      if (validEnergy(expenditure.burnedCalories) !== null) {
        setBurnedCaloriesHistory(history => ({ ...history, [expenditure.date]: mergeBurnedHealthReading(history[expenditure.date], { calories: expenditure.burnedCalories, activeCalories: validEnergy(garminMode && !iosGarmin ? estimateGarminExpenditure(expenditure.rawBurnedCalories ?? expenditure.burnedCalories, garminRestingCalories, expenditure.sampledAt)?.active : expenditure.todayActiveCalories), restingCalories: validEnergy(expenditure.todayRestingCalories), checkedOn: localDateKey() }) }));
      }
      if (!garminMode) setRestingCaloriesHistory(history => rememberRestingEnergy(history, expenditure.date, expenditure.todayRestingCalories));
      // Always recheck yesterday; a manual refresh also reconciles the last week.
      try {
        const values = await getHistoricalBurnedCalories(recentBurnedDates(historicalDays), { garminMode: iosGarmin });
        if (version === healthReadVersion.current) {
          setBurnedCaloriesHistory(history => reconcileBurnedHistory(history, values, { garminOnly: iosGarmin }));
        }
      } catch { /* A failed historical read must not discard today's reading. */ }
      return expenditure.burnedCalories;
    } catch {
      if (version !== healthReadVersion.current) return null;
      setCalorieExpenditure({ burnedCalories: null, estimatedBurnedCalories: null });
      return null;
    }
  };

  useEffect(() => {
    ++healthReadVersion.current;
    if (!hydrated || !['android', 'ios'].includes(Platform.OS) || !healthConnectEnabled) {
      setCalorieExpenditure({ burnedCalories: null, estimatedBurnedCalories: null });
      return undefined;
    }
    refreshBurnedCalories(true);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refreshBurnedCalories();
    });
    let changeTimer;
    const unsubscribeHealth = Platform.OS === 'ios' ? subscribeHealthChanges(() => {
      if (AppState.currentState !== 'active') return;
      clearTimeout(changeTimer);
      changeTimer = setTimeout(() => refreshBurnedCalories(), 1500);
    }) : () => {};
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') refreshBurnedCalories();
    }, (garminMode || Platform.OS === 'ios' ? 1 : 5) * 60 * 1000);
    return () => {
      ++healthReadVersion.current;
      subscription.remove();
      unsubscribeHealth();
      clearTimeout(changeTimer);
      clearInterval(timer);
    };
  }, [healthConnectEnabled, hydrated, garminMode]);

  useEffect(() => {
    if (!hydrated || !healthConnectEnabled || Platform.OS !== 'android' || historyReadInFlight.current) return;
    const dates = burnedHistoryDates(burnedCaloriesHistory);
    if (!dates.length) return;
    historyReadInFlight.current = true;
    getHistoricalBurnedCalories(dates).then(values => {
      if (Object.keys(values).length) setBurnedCaloriesHistory(history => ({ ...history, ...Object.fromEntries(Object.entries(values).map(([date, reading]) => [date, mergeBurnedHealthReading(history[date], reading)])) }));
    }).catch(() => {}).finally(() => { historyReadInFlight.current = false; });
  }, [hydrated, healthConnectEnabled, currentHealth.date]);

  const colorScheme = useColorScheme();

  const value = useMemo(() => {
    const effectiveTheme = theme === 'system' ? (colorScheme || 'dark') : theme;
    return {
      hydrated,
      dailyGoal,
      manualDailyGoal,
      goalFollowsExpenditure,
      usesEstimatedDailyGoal,
      baseDailyGoal, appliedDeficit, calorieDeficit, subtractCalorieDeficit,
      saveCalorieDeficit: (amount, subtract) => {
        if (!Number.isInteger(amount) || amount < 0 || amount > 10000) return;
        const apply = subtract === true;
        if (apply && amount >= baseDailyGoal) return;
        setCalorieDeficit(amount);
        setSubtractCalorieDeficit(apply);
      },
      setGoalFollowsExpenditure: enabled => {
        setGoalFollowsExpenditure(enabled === true && expenditureEstimateEnabled);
      },
      setDailyGoal,
      macroGoals: resolveMacroGoals(dailyGoal, customMacroGoals),
      customMacroGoals,
      setCustomMacroGoals,
      aiProvider,
      setAiProvider,
      claudeVoiceProvider,
      setClaudeVoiceProvider,
      reasoningLevel: normalizeReasoning(aiProvider, aiProvider === 'gemini' ? aiModel : (providerModels[aiProvider] || DEFAULT_MODELS[aiProvider]), modelReasoning[`${aiProvider}:${aiProvider === 'gemini' ? aiModel : (providerModels[aiProvider] || DEFAULT_MODELS[aiProvider])}`]),
      setReasoningLevel: level => setModelReasoning(previous => ({ ...previous, [`${aiProvider}:${aiProvider === 'gemini' ? aiModel : (providerModels[aiProvider] || DEFAULT_MODELS[aiProvider])}`]: level })),
      aiModel: aiProvider === 'gemini' ? aiModel : (providerModels[aiProvider] || DEFAULT_MODELS[aiProvider]),
      setAiModel: model => aiProvider === 'gemini' ? setAiModel(model) : setProviderModels(previous => ({ ...previous, [aiProvider]: model })),
      language,
      setLanguage,
      theme: effectiveTheme, // Export resolved theme for UI consumption
      userTheme: theme,      // Export raw setting for SettingsPicker
      setTheme,
      colorTheme,
      setColorTheme,
      showCalorieFatEquivalent,
      setShowCalorieFatEquivalent,
      galleryPhotoReviewEnabled,
      setGalleryPhotoReviewEnabled,
      mealGapLimits,
      setMealGapLimits,
      analyticsRangeModes,
      setAnalyticsRangeModes,
      mealTypeStarts,
      setMealTypeStarts,
      weekStart,
      setWeekStart,
      showHomeActiveCalories, setShowHomeActiveCalories,
      showHomeBurnedCalories, setShowHomeBurnedCalories,
      showMealElapsed,
      setShowMealElapsed,
      showLatestMeal,
      setShowLatestMeal,
      colors: getPalette(effectiveTheme, colorTheme),
      useLocalStorage,
      setUseLocalStorage,
      customModels,
      setCustomModels,
      foodCategories,
      setFoodCategories,
      saveFoodImages,
      setSaveFoodImages,
      showImagesInHistory,
      setShowImagesInHistory,
      showUniqueHistorySearchResults,
      setShowUniqueHistorySearchResults,
      termsAccepted,
      setTermsAccepted,
      autoSaveEnabled,
      setAutoSaveEnabled,
      autoSaveSeconds,
      setAutoSaveSeconds,
      healthConnectEnabled,
      setHealthConnectEnabled,
      currentDay,
      additionalBurnedCalories,
      additionalCountsAsActive,
      setAdditionalBurnedCalories: (calories, countsAsActive = additionalCountsAsActive) => {
        if (validEnergy(calories) === null) return;
        const date = localDateKey();
        setCurrentDay(date);
        setBurnedCaloriesHistory(history => ({ ...history, [date]: setBurnedAdjustment(history[date], Math.round(calories), history[date]?.source !== 'csv' && currentHealth.date === date ? currentHealth.burnedCalories : null, countsAsActive === true, history[date]?.source !== 'csv' && currentHealth.date === date ? baseActiveCalories : null) }));
      },
      burnedCaloriesHistory,
      importBurnedCalories: values => setBurnedCaloriesHistory(history => ({ ...history, ...sanitizeBurnedHistory(values) })),
      burnedCalories,
      estimatedBurnedCalories,
      expenditureEstimateEnabled,
      setExpenditureEstimateEnabled: enabled => {
        setEstimateEnabled(enabled);
        if (!enabled) setGoalFollowsExpenditure(false);
      },
      manualRestingCalories,
      setManualRestingCalories,
      restingEnergyProfile,
      setRestingEnergyProfile,
      restingCaloriesBaseline: restingBaseline.calories,
      restingCaloriesSource: restingBaseline.source,
      activeCaloriesAvailable,
      activeCalories,
      garminModeEnabled,
      setGarminModeEnabled,
      garminRestingCalories,
      setGarminRestingCalories,
      refreshBurnedCalories,
    };
  }, [modelReasoning, aiProvider, providerModels, claudeVoiceProvider, hydrated, dailyGoal, manualDailyGoal, goalFollowsExpenditure, calorieDeficit, subtractCalorieDeficit, baseDailyGoal, appliedDeficit, usesEstimatedDailyGoal, customMacroGoals, aiModel, language, theme, colorTheme, showCalorieFatEquivalent, galleryPhotoReviewEnabled, analyticsRangeModes, mealGapLimits, mealTypeStarts, weekStart, showMealElapsed, showHomeActiveCalories, showHomeBurnedCalories, showLatestMeal, useLocalStorage, customModels, foodCategories, saveFoodImages, showImagesInHistory, showUniqueHistorySearchResults, termsAccepted, autoSaveEnabled, autoSaveSeconds, healthConnectEnabled, burnedCaloriesHistory, burnedCalories, estimatedBurnedCalories, expenditureEstimateEnabled, manualRestingCalories, restingEnergyProfile, restingCaloriesHistory, garminModeEnabled, garminRestingCalories, activeCalories, currentDay, additionalBurnedCalories, additionalCountsAsActive, baseActiveCalories, currentHealth.burnedCalories, currentHealth.date, currentHealth.todayActiveCalories, activeCaloriesAvailable, restingBaseline.calories, restingBaseline.source, colorScheme]);

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings must be used within SettingsProvider');
  return ctx;
}
