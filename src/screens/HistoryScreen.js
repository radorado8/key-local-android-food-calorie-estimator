import MealSwipeActions from '../components/MealSwipeActions';
import useTranslucentHeader from '../components/useTranslucentHeader';
import DialogSurface from '../components/DialogSurface';
import { usePaneWidth, PaneVisibleContext } from '../navigation/PaneWidthContext';
import { MEAL_TYPES as MEAL_CATEGORIES, mealTypeAt } from '../utils/mealTypes';
import { getLatestMeal } from '../utils/latestMeal';
import { mealDateTime } from '../utils/mealDateTime';
import { reanalyzedMealPatch } from '../utils/reanalyzeMeal';
import ScannerScreen from './ScannerScreen';
import AddFoodButton from '../components/AddFoodButton';
import useFoodSearchInput from '../hooks/useFoodSearchInput';
import { typography } from '../theme/palette';
import React, { useDeferredValue, useEffect, useMemo, useState, useCallback } from 'react';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import {
  ActivityIndicator,
  Platform,
  Alert,
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  View,
  Image,
  AppState,
  Keyboard,
  TextInput,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import ImageView from "react-native-image-viewing";
import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import { deleteMeal, updateMeal, subscribeToMeals, createMeal } from '../api/mealService';
import { addFavorite, getFavoriteImageUris, subscribeFavorites, updateFavorite, removeFavorite } from '../api/favoritesService';
import MealEditDialog from '../components/MealEditDialog';
import WeightDialog from '../components/WeightDialog';
import { useSettings } from '../state/SettingsContext';

import { useTranslation } from '../hooks/useTranslation';
import { buildFoodSearchIndex, foodSearchResults } from '../utils/foodSearch';

function dateToKey(dateObj) {
  const yyyy = String(dateObj.getFullYear());
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
  const dd = String(dateObj.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function dateKeyToDate(dateKey) {
  const [yyyy, mm, dd] = String(dateKey).split('-').map(Number);
  return new Date(yyyy, (mm || 1) - 1, dd || 1, 12, 0, 0);
}

function formatDateLabelShort(dateObj, t, language, now) {
  const dateStr = dateObj.toLocaleDateString(language, { weekday: 'short', day: '2-digit', month: '2-digit' });

  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);

  if (dateToKey(dateObj) === dateToKey(today)) return `${t.today}, ${dateStr}`;
  if (dateToKey(dateObj) === dateToKey(yesterday)) return `${t.yesterday}, ${dateStr}`;

  return dateStr;
}

function formatDateLabelLong(dateObj, t, language, now) {
  const dateStr = dateObj.toLocaleDateString(language, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);

  if (dateToKey(dateObj) === dateToKey(today)) return `${t.today}, ${dateStr}`;
  if (dateToKey(dateObj) === dateToKey(yesterday)) return `${t.yesterday}, ${dateStr}`;

  return dateStr;
}

export default function HistoryScreen({ route, navigation }) {
  const header = useTranslucentHeader();
  const paneVisible = React.useContext(PaneVisibleContext);
  const isFocused = useIsFocused();
  const historyVisible = isFocused || paneVisible;
  const insets = useSafeAreaInsets();
  const t = useTranslation();
  const { theme, useLocalStorage, language, dailyGoal, mealTypeStarts, foodCategories, showImagesInHistory, showUniqueHistorySearchResults } = useSettings();
  const [meals, setMeals] = useState([]);
  const [loading, setLoading] = useState(true);
  const getMealCategoryId = useCallback(date => mealTypeAt(date, mealTypeStarts).id, [mealTypeStarts]);
  const scrollRef = React.useRef(null);
  const [now, setNow] = useState(new Date());

  // Nested expansion state:
  // expandedDays: { [dateKey]: boolean }
  // expandedCategories: { [dateKey_categoryLabel]: boolean }
  const [expandedDays, setExpandedDays] = useState({});
  const [expandedCategories, setExpandedCategories] = useState({});
  const [editOpen, setEditOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [cameraContext, setCameraContext] = useState(null);
  const [editMeal, setEditMeal] = useState(null);
  const [weightDialogOpen, setWeightDialogOpen] = useState(false);
  const [repeatMeal, setRepeatMeal] = useState(null);
  const [selectedImage, setSelectedImage] = useState(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchAll = isSearching && route.params?.searchAll === true;
  const [searchFavorites, setSearchFavorites] = useState([]);
  useEffect(() => {
    if (!searchAll) return;
    let subscribed = true;
    const unsubscribe = subscribeFavorites(items => { if (subscribed) setSearchFavorites(items); });
    return () => { subscribed = false; unsubscribe(); };
  }, [searchAll]);
  const searchInputRef = React.useRef(null);
  const deferredSearchQuery = useDeferredValue(searchQuery);
    const { selectAll: selectSearchText, blurInput: blurSearchInput, changeQuery: changeSearchQuery } = useFoodSearchInput({
        navigation, inputRef: searchInputRef, query: searchQuery,
        setQuery: setSearchQuery, setSearching: setIsSearching,
    });
    useFocusEffect(useCallback(() => {
        if (!route.params?.openSearch) return;
        setSearchQuery('');
        setIsSearching(true);
        const timer = setTimeout(() => {
            searchInputRef.current?.focus();
            navigation.setParams({ openSearch: undefined });
        }, 250);
        return () => clearTimeout(timer);
    }, [route.params?.openSearch, navigation]));


  const openMealImage = async (uri) => {
    if (!uri) return;
    try {
      const info = await FileSystem.getInfoAsync(uri);
      if (!info.exists) {
        Alert.alert(t.errorTitle, t.imageUnavailable);
        return;
      }
      setSelectedImage(uri);
    } catch {
      Alert.alert(t.errorTitle, t.imageUnavailable);
    }
  };

  const { colors } = useSettings();

  const width = usePaneWidth();
  const isMobile = width <= 768;

  // Midnight refresh check
  useEffect(() => {
    const timer = setInterval(() => {
      const current = new Date();
      if (current.getDate() !== now.getDate()) {
        setNow(current);
      }
    }, 60000); // Check every minute

    const subscription = AppState.addEventListener('change', nextAppState => {
      if (nextAppState === 'active') {
        const current = new Date();
        if (current.getDate() !== now.getDate()) {
          setNow(current);
        }
      }
    });

    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [now]);

  useEffect(() => {
    // In local mode, we always subscribe immediately
    const unsub = subscribeToMeals(useLocalStorage, (fetched) => {
      // Ensure dateObj is present
      const sanitized = fetched.map(m => ({
        ...m,
        dateObj: m.dateObj || new Date(m.timestamp)
      }));
      setMeals(sanitized);
      setLoading(false);
    });

    return () => unsub();
  }, [useLocalStorage]);

  useEffect(() => {
    if (!isSearching) return;
    const focusTimer = setTimeout(() => searchInputRef.current?.focus(), 100);
    return () => clearTimeout(focusTimer);
  }, [isSearching]);

  const closeSearch = useCallback(() => {
    setSearchQuery('');
    setIsSearching(false);
    navigation.setParams({ searchAll: undefined });
    Keyboard.dismiss();
  }, [navigation]);

  // Open today by default; the dashboard latest-meal link can open the last recorded day.
  useEffect(() => {
      if (!historyVisible) return;
      if (scrollRef.current && sections?.length > 0) {
        try {
          scrollRef.current.scrollToLocation({
            sectionIndex: 0,
            itemIndex: 0,
            viewOffset: 10 + header.height,
            animated: false
          });
        } catch (e) {
          // Fallback if section 0 is not yet rendered or empty
          console.log('Scroll error:', e);
        }
      }

      if (meals.length > 0) {
        const todayKey = dateToKey(new Date());
        const hasToday = meals.some(m => dateToKey(m.dateObj) === todayKey);

        if (hasToday) {
          // Keep other days expanded if they were? No user said "others collapsed"
          setExpandedDays({ [todayKey]: true });

          const todayMeals = meals
            .filter(m => dateToKey(m.dateObj) === todayKey)
            .sort((a, b) => b.dateObj - a.dateObj);

          if (todayMeals.length > 0) {
            const lastCatId = getMealCategoryId(todayMeals[0].dateObj);
            setExpandedCategories({ [`${todayKey}_${lastCatId}`]: true });
          }
        } else if (route.params?.openLatestMeal || paneVisible) {
          const lastMeal = getLatestMeal(meals);
          if (lastMeal) {
            const date = lastMeal.dateObj || new Date(lastMeal.timestamp);
            const dateKey = dateToKey(date);
            setExpandedDays({ [dateKey]: true });
            setExpandedCategories({ [`${dateKey}_${getMealCategoryId(date)}`]: true });
          }
        }
      }
      if (!loading && route.params?.openLatestMeal) {
        navigation.setParams({ openLatestMeal: undefined });
      }
    }, [historyVisible, paneVisible, meals, loading, route.params?.openLatestMeal, navigation, getMealCategoryId]);

  const searchIndex = useMemo(() => [
    ...buildFoodSearchIndex(meals, 'history'),
    ...(searchAll ? buildFoodSearchIndex(searchFavorites, 'favorite') : []),
  ], [meals, searchFavorites, searchAll]);

  const searchResults = useMemo(() => foodSearchResults(searchIndex, deferredSearchQuery, showUniqueHistorySearchResults),
    [deferredSearchQuery, searchIndex, showUniqueHistorySearchResults]);

  const sections = useMemo(() => {
    if (isSearching) return searchResults.length ? [{ dateKey: '__search__', data: searchResults }] : [];

    const groups = new Map();

    for (const meal of meals) {
      const key = dateToKey(meal.dateObj);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(meal);
    }

    const sortedKeys = Array.from(groups.keys()).sort((a, b) => (a < b ? 1 : -1));

    return sortedKeys.map((dateKey) => {
      const items = groups.get(dateKey) || [];

      const totals = items.reduce(
        (acc, m) => {
          acc.calories += Number(m.calories) || 0;
          acc.protein += Number(m.protein) || 0;
          acc.carbs += Number(m.carbs) || 0;
          acc.fat += Number(m.fat) || 0;
          return acc;
        },
        { calories: 0, protein: 0, carbs: 0, fat: 0 }
      );

      return {
        dateKey,
        title: isMobile ? formatDateLabelShort(dateKeyToDate(dateKey), t, language, now) : formatDateLabelLong(dateKeyToDate(dateKey), t, language, now),
        totals,
        data: items, // SectionList's actual data is the full list of meals for that day
        allItems: items,
      };
    });
  }, [meals, isMobile, t, language, now, isSearching, searchResults]);

  const toggleDay = (dateKey) => {
    setExpandedDays((prev) => ({ ...prev, [dateKey]: !prev[dateKey] }));
  };

  const toggleCategory = (dateKey, categoryId) => {
    const key = `${dateKey}_${categoryId}`;
    setExpandedCategories((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const repeatMealInLog = async (item, weightG = null) => {
    blurSearchInput();
    try {
      const originalWeight = Number(item.weight_g);
      const shouldScale = Number(weightG) > 0 && originalWeight > 0;
      const ratio = shouldScale ? Number(weightG) / originalWeight : 1;
      await createMeal({
        name: item.name,
        calories: shouldScale ? Math.round(Number(item.calories || 0) * ratio) : Number(item.calories || 0),
        protein: shouldScale ? Math.round(Number(item.protein || 0) * ratio * 10) / 10 : Number(item.protein || 0),
        carbs: shouldScale ? Math.round(Number(item.carbs || 0) * ratio * 10) / 10 : Number(item.carbs || 0),
        fat: shouldScale ? Math.round(Number(item.fat || 0) * ratio * 10) / 10 : Number(item.fat || 0),
        weight_g: Number(weightG) > 0 ? Number(weightG) : Number(item.weight_g || 0),
        imageUri: item.imageUri,
        confidence: Number(item.confidence ?? 1),
        timestamp: new Date().toISOString(),
      }, useLocalStorage);
      Alert.alert(t.addedToLog || '✅', t.addedToLogMsg || item.name);
    } catch (e) {
      Alert.alert(t.errorTitle, e.message || t.errorTitle);
    }
  };

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.bg }]}>
        <ActivityIndicator color={colors.accent} />
        <Text style={[styles.muted, { color: colors.muted }]}>{t.loading}</Text>
      </View>
    );
  }

  return (

    <SafeAreaView style={[styles.container, { backgroundColor: colors.bg }]} edges={['right', 'left', 'top']}>
      <DialogSurface onLayout={header.onLayout} material="glass" style={[[styles.headerBlock, { flexDirection: 'row', justifyContent: 'center', alignItems: 'center' }], header.overlap]}>
        <DialogSurface as={Pressable}
          accessibilityLabel={isSearching ? (t.close || 'Zavrieť') : (t.searchFood || 'Hľadať jedlo')}
          style={({ pressed }) => [styles.headerIcon, { left: 16, backgroundColor: colors.card, borderColor: colors.border }, pressed && { opacity: 0.7 }]}
          onPress={() => isSearching ? closeSearch() : setIsSearching(true)}
        >
          <Ionicons name={isSearching ? 'close' : 'search'} size={22} color={colors.text} />
        </DialogSurface>
        {isSearching ? (
          <TextInput
            ref={searchInputRef}
            selectTextOnFocus
            onFocus={selectSearchText}
            onPressIn={selectSearchText}
            value={searchQuery}
            onChangeText={changeSearchQuery}
            placeholder={searchAll ? t.searchAllPlaceholder : t.searchHistoryPlaceholder}
            placeholderTextColor={colors.muted}
            style={[styles.searchInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
            returnKeyType="search"
            autoCorrect={false}
            autoCapitalize="none"
          />
        ) : (
          <Text style={[styles.headerTitle, { color: colors.text }]}>{t.historyTitle}</Text>
        )}
        <AddFoodButton screen="history" colors={colors} t={t} onManual={() => setAddOpen(true)}
          onCamera={() => setCameraContext({ timestamp: Date.now(), returnScreen: 'History', saveDestination: 'diary' })} />
      </DialogSurface>

      <SectionList
        ref={scrollRef}
        sections={sections}
        keyExtractor={(item) => `${item._searchSource || 'history'}:${item.id}`}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 1 + header.height, paddingBottom: 100 }}
        indicatorStyle={theme === 'light' ? 'black' : 'white'}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) => {
          if (isSearching) return null;

          const isDayExpanded = expandedDays[section.dateKey] === true;
          const totals = section.totals;

          return (
            <View style={styles.sectionContainer}>
              <Pressable
                onPress={() => toggleDay(section.dateKey)}
                style={[styles.sectionHeader, { borderBottomColor: colors.border }]}
              >
                <View style={styles.sectionLeftGroup}>
                  <Ionicons
                    name={isDayExpanded ? 'chevron-up' : 'chevron-down'}
                    size={20}
                    color={colors.accent}
                    style={{ marginRight: 8 }}
                  />
                  <View>
                    <Text style={[styles.sectionTitle, { color: colors.accent }]}>{section.title}</Text>

                    {/* Progress Bar (Width 100px = 100% of Daily Goal) */}
                    <View style={{
                      height: 7,
                      width: 100, // This fixed width represents the Daily Goal
                      backgroundColor: 'rgba(59, 130, 246, 0.3)', // Blue: The Goal Track
                      marginTop: 6,
                      borderRadius: 3.5,
                      overflow: 'visible',
                      position: 'relative',
                    }}>
                      {/* Orange Calorie Fill (Can exceed 100%) */}
                      <View style={{
                        position: 'absolute',
                        left: 0,
                        top: 0,
                        bottom: 0,
                        backgroundColor: colors.calories,
                        borderRadius: 3.5,
                        width: `${Math.min((totals.calories / (dailyGoal || 1)) * 100, 150)}%`
                      }} />

                      {/* Blue Goal Limit Marker (Visible when exceeded) */}
                      <View style={{
                        position: 'absolute',
                        left: '100%', // At exactly 100% of goal
                        top: 0,
                        bottom: 0,
                        width: 2,
                        backgroundColor: '#3B82F6', // Solid Blue
                        marginLeft: -1, // Center on the line
                        zIndex: 10, // Ensure it sits ON TOP of the orange bar
                      }} />
                    </View>
                  </View>
                </View>

                <View style={[styles.sectionRightGroup, { minWidth: 80 }]}>
                  <Text style={[styles.sectionKcal, { color: colors.calories }]}>{Math.round(totals.calories).toLocaleString()} kcal</Text>
                  <Text style={[styles.sectionMacros, { color: colors.muted }]}>{`${t.macroShortP}: ${Math.round(totals.protein)}g ${t.macroShortC}: ${Math.round(totals.carbs)}g ${t.macroShortF}: ${Math.round(totals.fat)}g`}</Text>
                </View>
              </Pressable>

              {isDayExpanded && (
                <View style={{ marginTop: 5 }}>
                  {[...MEAL_CATEGORIES].reverse().map(cat => {
                    const catId = cat.id;
                    const catLabel = t[cat.labelKey]; // Just label for display

                    // Filter using ID logic
                    const catMeals = section.allItems.filter(m => getMealCategoryId(m.dateObj) === catId);

                    if (catMeals.length === 0) return null;

                    const isCatExpanded = expandedCategories[`${section.dateKey}_${catId}`] === true;
                    const catTotals = catMeals.reduce((totals, meal) => {
                      totals.calories += Number(meal.calories) || 0;
                      totals.protein += Number(meal.protein) || 0;
                      totals.carbs += Number(meal.carbs) || 0;
                      totals.fat += Number(meal.fat) || 0;
                      return totals;
                    }, { calories: 0, protein: 0, carbs: 0, fat: 0 });

                    return (
                      <View key={cat.id} style={styles.categoryBlock}>
                        <Pressable
                          onPress={() => toggleCategory(section.dateKey, catId)}
                          style={styles.categoryHeader}
                        >
                          <View style={styles.categoryLeftGroup}>
                            <Ionicons
                              name={isCatExpanded ? 'chevron-up' : 'chevron-down'}
                              size={14}
                              color={colors.muted}
                              style={{ marginRight: 6 }}
                            />
                            <Text style={[styles.categoryLabel, { color: colors.muted }]}>
                              {catLabel} <Text style={{ fontSize: 13, fontWeight: '400', opacity: 0.7 }}>({catMeals.length})</Text>
                            </Text>
                          </View>

                          <View style={{ alignItems: 'flex-end', flexShrink: 1 }}>
                            <Text style={{ fontWeight: '800', fontSize: 14, color: colors.calories }}>{Math.round(catTotals.calories).toLocaleString()} KCAL</Text>
                            <Text numberOfLines={1} style={[styles.sectionMacros, { color: colors.muted }]}>{`${t.macroShortP}: ${Math.round(catTotals.protein)}g ${t.macroShortC}: ${Math.round(catTotals.carbs)}g ${t.macroShortF}: ${Math.round(catTotals.fat)}g`}</Text>
                          </View>
                        </Pressable>

                        {isCatExpanded && (
                          <View style={{ gap: 8, marginTop: 4 }}>
                            {catMeals
                              .sort((a, b) => (a.dateObj > b.dateObj ? -1 : 1))
                              .map(item => (
                                <MealItem
                                  key={item.id}
                                  item={item}
                                  t={t}
                                  colors={colors}
                                  onEdit={() => {
                                    setEditMeal(item);
                                    setEditOpen(true);
                                  }}
                                  onRepeat={() => repeatMealInLog(item)}
                                  onRepeatLongPress={() => {
                                    Keyboard.dismiss();
                                    setRepeatMeal(item);
                                    setWeightDialogOpen(true);
                                  }}
                                  onFavorite={async () => {
                                    try {
                                      await addFavorite(item);
                                      Alert.alert(t.addedToFavorites || '❤️', t.addedToFavoritesMsg || item.name);
                                    } catch (e) {
                                      Alert.alert(t.errorTitle, e.message || t.errorTitle);
                                    }
                                  }}
                                  onDelete={async () => {
                                    Alert.alert(t.deleteMealTitle, t.deleteMealMsg, [
                                      { text: t.cancel, style: 'cancel' },
                                      {
                                        text: t.delete,
                                        style: 'destructive',
                                        onPress: async () => {
                                          try {
                                            await deleteMeal(item.id, useLocalStorage);
                                          } catch (e) {
                                            const friendly = { title: t.errorTitle, message: e.message || t.errorTitle };
                                            Alert.alert(friendly.title, friendly.message);
                                          }
                                        },
                                      },
                                    ]);
                                  }}
                                  onImagePress={() => openMealImage(item.imageUri)}
                                  showImage={showImagesInHistory}
                                />
                              ))}
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          );
        }}
        renderItem={({ item }) => {
          if (!isSearching) return null;
          return (
            <View style={{ marginBottom: 8 }}>
              {searchAll && <Text style={{ color: colors.muted, fontSize: 11, marginBottom: 3 }}>{item._searchSource === 'favorite' ? t.favoritesTitle : t.historyTitle}</Text>}
              <MealItem
                item={item}
                t={t}
                colors={colors}
                onEdit={() => {
                  setEditMeal(item);
                  setEditOpen(true);
                }}
                onRepeat={() => repeatMealInLog(item)}
                onRepeatLongPress={() => {
                  Keyboard.dismiss();
                  setRepeatMeal(item);
                  setWeightDialogOpen(true);
                }}
                onFavorite={item._searchSource === 'favorite' ? undefined : async () => {
                  try {
                    await addFavorite(item);
                    Alert.alert(t.addedToFavorites || '❤️', t.addedToFavoritesMsg || item.name);
                  } catch (e) {
                    Alert.alert(t.errorTitle, e.message || t.errorTitle);
                  }
                }}
                onDelete={() => {
                  Alert.alert(item._searchSource === 'favorite' ? t.removeFavoriteTitle : t.deleteMealTitle, item._searchSource === 'favorite' ? t.removeFavoriteMsg : t.deleteMealMsg, [
                    { text: t.cancel, style: 'cancel' },
                    {
                      text: t.delete,
                      style: 'destructive',
                      onPress: async () => {
                        try {
                          if (item._searchSource === 'favorite') await removeFavorite(item.id);
                          else await deleteMeal(item.id, useLocalStorage);
                        } catch (e) {
                          Alert.alert(t.errorTitle, e.message || t.errorTitle);
                        }
                      },
                    },
                  ]);
                }}
                onImagePress={() => openMealImage(item.imageUri)}
                showImage={showImagesInHistory}
              />
            </View>
          );
        }}
        ListEmptyComponent={
          <View style={styles.center}>
            <Text style={[styles.muted, { color: colors.muted }]}>{isSearching ? (t.noSearchResults || 'Nenašli sa žiadne jedlá.') : t.emptyHistory}</Text>
          </View>
        }
      />

      <MealEditDialog
        visible={editOpen}
        initialMeal={editMeal}
        categories={editMeal?._searchSource === 'favorite' ? foodCategories : []}
        imageStorageFolder={editMeal?._searchSource === 'favorite' ? 'favorite_images' : 'meal_photos'}
        analysisFlow={cameraContext?.reanalyzing ? <ScannerScreen navigation={navigation} route={route}
          cameraContext={cameraContext} onCameraFlowClose={() => setCameraContext(null)} /> : null}
        onReanalyze={draft => {
          const original = editMeal;
          setCameraContext({ timestamp: Date.now(), imageUri: draft.imageUri, returnScreen: 'History', saveDestination: original?._searchSource === 'favorite' ? 'favorites' : 'diary', reanalyzing: true,
            onAnalysisSave: async result => {
              const patch = reanalyzedMealPatch(draft, result);
              if (original?._searchSource === 'favorite') await updateFavorite(original.id, patch);
              else await updateMeal(original.id, patch);
              setEditMeal({ ...original, ...patch });
            },
          });
        }}
        colors={colors}
        onCancel={() => {
          setEditOpen(false);
          setEditMeal(null);
        }}
        onSave={async (patch) => {
          try {
            // Delete old image if removed
            if (editMeal?.imageUri && patch.imageUri === null) {
              try {
                const favoriteImageUris = await getFavoriteImageUris();
                if (!favoriteImageUris.includes(editMeal.imageUri)) {
                  await FileSystem.deleteAsync(editMeal.imageUri, { idempotent: true });
                }
              } catch (err) {
                console.warn('Failed to delete old image', err);
              }
            }

            if (editMeal?._searchSource === 'favorite') {
              const { timestamp, ...favoritePatch } = patch;
              await updateFavorite(editMeal.id, favoritePatch);
            } else {
              await updateMeal(editMeal.id, {
                ...patch,
                confidence: Number(editMeal?.confidence ?? 0.5),
              }, useLocalStorage);
            }
            setEditOpen(false);
            setEditMeal(null);
          } catch (e) {
            const friendly = { title: t.errorTitle, message: e.message || t.errorTitle };
            Alert.alert(friendly.title, friendly.message);
          }
        }}
      />

      <WeightDialog
        visible={weightDialogOpen}
        colors={colors}
        onCancel={() => {
          setWeightDialogOpen(false);
          setRepeatMeal(null);
        }}
        onConfirm={(grams) => {
          setWeightDialogOpen(false);
          if (repeatMeal && grams && grams > 0) repeatMealInLog(repeatMeal, grams);
          setRepeatMeal(null);
        }}
      />

      {/* Add Meal Dialog */}
      <MealEditDialog
        visible={addOpen}
        mode="add"
        colors={colors}
        onCancel={() => setAddOpen(false)}
        onSave={async (mealData) => {
          try {
            await createMeal({
              ...mealData,
              confidence: 1.0, // Manual entry is 100% confident
            }, useLocalStorage);
            setAddOpen(false);
          } catch (e) {
            const friendly = { title: t.errorTitle, message: e.message || t.errorTitle };
            Alert.alert(friendly.title, friendly.message);
          }
        }}
      />

      {/* Full Screen Image Modal */}
      {/* Full Screen Image Zoom Viewer */}
      <ImageView
        images={[{ uri: selectedImage }]}
        imageIndex={0}
        visible={!!selectedImage}
        onRequestClose={() => setSelectedImage(null)}
        swipeToCloseEnabled={true}
        doubleTapToZoomEnabled={true}
        backgroundColor={colors.bg}
        HeaderComponent={({ imageIndex }) => (
          <View style={{ alignItems: 'flex-end', paddingHorizontal: 16, paddingTop: insets.top + 12 }}>
            <Pressable
              onPress={() => setSelectedImage(null)}
              style={({ pressed }) => ({
                minWidth: 44,
                minHeight: 44,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: colors.card,
                borderRadius: 20,
                borderWidth: 1,
                borderColor: colors.border,
                opacity: pressed ? 0.7 : 1
              })}
            >
              <Ionicons name="close" size={24} color={colors.text} />
            </Pressable>
          </View>
        )}
      />

      {cameraContext && !cameraContext.reanalyzing && <ScannerScreen navigation={navigation} route={route}
        cameraContext={cameraContext} onCameraFlowClose={() => setCameraContext(null)} />}
    </SafeAreaView>
  );
}

const MealItem = ({ item, colors, t, onEdit, onRepeat, onRepeatLongPress, onDelete, onFavorite, onImagePress, showImage }) => {
  const [mealDate = '', mealTime = ''] = mealDateTime(item).split(' ');
  const actions = [
    ...(onFavorite ? [{ key: 'favorite', label: t.favoritesTitle, icon: 'heart-outline', color: '#A22A64', onPress: onFavorite }] : []),
    { key: 'delete', label: t.delete, icon: 'trash-outline', color: '#C52736', onPress: onDelete },
  ];
  return (
  <MealSwipeActions actions={actions}>
  <DialogSurface as={Pressable} material="regular"
    accessibilityRole="button"
    accessibilityActions={Platform.OS === 'ios' ? actions.map(({ key, label }) => ({ name: key, label })) : undefined}
    onAccessibilityAction={event => actions.find(action => action.key === event.nativeEvent.actionName)?.onPress()}
    accessibilityLabel={t.editMealTitle || 'Upraviť jedlo'}
    onPress={onEdit}
    style={({ pressed }) => [styles.itemCard, { backgroundColor: colors.card, borderColor: colors.border }, pressed && styles.itemCardPressed]}
  >
    <View style={{ width: 72, height: 96, alignItems: 'center', justifyContent: 'space-between' }}>
      <Text numberOfLines={1} style={{ width: 56, textAlign: 'left', fontSize: 12, lineHeight: 16, fontWeight: '600', color: colors.muted }}>{mealTime}</Text>
      {showImage && item.imageUri ? (
        <Pressable onPress={onImagePress}>
          <Image source={{ uri: item.imageUri }} style={{ width: 56, height: 56, borderRadius: 2, backgroundColor: colors.border }} />
        </Pressable>
      ) : <View style={{ height: 56 }} />}
      <Text numberOfLines={1} style={{ fontSize: 12, lineHeight: 16, color: colors.muted }}>{mealDate}</Text>
    </View>
    <View style={{ flex: 1, gap: 4 }}>
      <Text style={[styles.itemName, { color: colors.text }]}>{item.name || t.unknownFood}</Text>
      <View style={styles.itemValuesContainer}>
        <Text style={[styles.itemKcal, { color: colors.calories }]}>{Math.round(Number(item.calories || 0))} kcal</Text>
        <Text style={[styles.itemMacrosText, { color: colors.muted }]}>
          {t.macroShortP}: {Math.round(Number(item.protein || 0))}g • {t.macroShortC}: {Math.round(Number(item.carbs || 0))}g • {t.macroShortF}: {Math.round(Number(item.fat || 0))}g
          {item.weight_g ? ` • ${item.weight_g}g` : ''}
        </Text>
      </View>
    </View>

    <View style={styles.itemActions}>
      {Platform.OS !== 'ios' && onFavorite && (
        <Pressable
          style={({ pressed }) => [styles.miniAction, styles.favoriteAction, pressed && styles.actionBtnPressed]}
          onPress={onFavorite}
        >
          <Ionicons name="heart-outline" size={16} color="rgba(239, 68, 123, 0.8)" />
        </Pressable>
      )}
      <DialogSurface as={Pressable}
        accessibilityLabel={t.repeatMeal || 'Opakovať jedlo'}
        style={({ pressed }) => [styles.miniAction, styles.repeatAction, Platform.OS === 'ios' && styles.iosPlusAction, pressed && styles.actionBtnPressed]}
        onPress={onRepeat}
        onLongPress={onRepeatLongPress}
      >
        <Ionicons name="add" size={Platform.OS === 'ios' ? 26 : 18} color={colors.accent} />
        <View pointerEvents="none" style={{ position: 'absolute', right: Platform.OS === 'ios' ? 5 : 2, bottom: Platform.OS === 'ios' ? 4 : 1, flexDirection: 'row', alignItems: 'center', gap: 1 }}>
          <Ionicons name="chevron-down" size={8} color={colors.accent} style={{ transform: [{ translateY: 2 }, { translateX: 1 }] }} />
          <Text style={{ color: colors.accent, fontSize: 8, lineHeight: 10, fontWeight: '700' }}>g</Text>
        </View>
      </DialogSurface>
      {Platform.OS !== 'ios' && <Pressable
        style={({ pressed }) => [styles.miniAction, styles.deleteAction, pressed && styles.actionBtnPressed]}
        onPress={onDelete}
      >
        <Ionicons name="trash-outline" size={16} color="rgba(239, 68, 68, 0.7)" />
      </Pressable>}
    </View>
  </DialogSurface>
    </MealSwipeActions>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  muted: {
    fontSize: 14,
  },
  headerBlock: {
    height: 68,
    paddingHorizontal: 16,
    paddingVertical: 0,
    alignItems: 'center',
  },
  headerTitle: { ...typography.screenTitle,
    textAlign: 'center',
    marginLeft: 52, marginRight: 80,
  },
  headerIcon: {
    position: 'absolute',
    top: 16,
    padding: 7,
    borderRadius: 20,
    borderWidth: 1,
  },
  searchInput: {
    position: 'absolute',
    left: 58,
    right: 86,
    top: 13,
    height: 42,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 16,
  },
  sectionContainer: {
    marginBottom: 6, // Reduced from 20
  },
  sectionHeader: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'flex-start', // Align top so macros wrap nicely below
    justifyContent: 'space-between',
    backgroundColor: 'transparent',
  },
  sectionLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  sectionRightGroup: {
    alignItems: 'flex-end',
  },
  sectionTitle: { ...typography.sectionTitle,
    },
  categoryBlock: {
    marginVertical: 3,
  },
  categoryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  categoryLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  categoryLabel: {
    fontSize: 14,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  sectionMacros: {
    fontSize: 11, // Smaller macros
    fontWeight: '500',
    marginTop: 2,
  },
  sectionKcal: {
    fontWeight: '900',
    fontSize: 18,
  },
  itemCard: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  itemCardPressed: {
    opacity: 0.82,
  },
  itemName: { ...typography.itemTitle,
    },
  itemValuesContainer: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 2,
  },
  itemKcal: {
    fontWeight: '800',
    fontSize: 15,
  },
  itemMacrosText: {
    fontSize: 12,
    fontWeight: '500',
  },
  itemActions: {
    flexDirection: 'column',
    gap: 8,
  },
  iosPlusAction: { width: 44, height: 44, borderRadius: 13 },
  miniAction: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.04)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  deleteAction: {
    borderColor: 'rgba(239, 68, 68, 0.2)',
    backgroundColor: 'rgba(239, 68, 68, 0.05)',
  },
  favoriteAction: {
    borderColor: 'rgba(239, 68, 123, 0.2)',
    backgroundColor: 'rgba(239, 68, 123, 0.05)',
  },
  repeatAction: {
    borderColor: 'rgba(45, 212, 191, 0.3)',
    backgroundColor: 'rgba(45, 212, 191, 0.08)',
  },
  actionBtnPressed: {
    transform: [{ scale: 0.95 }],
    opacity: 0.7,
  },
});
