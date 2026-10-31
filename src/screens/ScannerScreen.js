import DialogSurface, { DialogBackdrop } from '../components/DialogSurface';
import ChoiceBox from '../components/ChoiceBox';
import { addFavorite } from '../api/favoritesService';
import { scaleFavoriteByWeight } from '../api/weightAnalysis';
import { MAX_ANALYSIS_PHOTOS } from '../api/photoInput';
import { dashboardButtonHeights, latestMealFitsInitially } from '../utils/dashboardLayout';
import LatestMealBar from '../components/LatestMealBar';
import { getLatestMeal } from '../utils/latestMeal';
import { typography } from '../theme/palette';
import { useNativeTabBottomInset } from '../navigation/PaneWidthContext';
import React, { useRef, useState, useEffect, useLayoutEffect, useCallback } from 'react';
import {
  Alert,
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  BackHandler,
  ScrollView,
  AppState,
  Animated,
  TextInput,
  KeyboardAvoidingView,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets, SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { CameraView, useCameraPermissions } from 'expo-camera';
import AnalysisLoader from '../components/AnalysisLoader';
import DailySummary from '../components/DailySummary';
import WeightDialog from '../components/WeightDialog';
import { useSettings } from '../state/SettingsContext';
import { analyzeFood, analyzeFoodDescriptionInput, getFriendlyError } from '../api/backend';
import NutritionResultCard from '../components/NutritionResultCard';
import { subscribeToMeals, createMeal } from '../api/mealService';
import { getAppConfig } from '../config/appConfig';
import { useTranslation } from '../hooks/useTranslation';
import { RecordingPresets, useAudioRecorder, requestRecordingPermissionsAsync, setAudioModeAsync } from 'expo-audio';
import { Ionicons } from '@expo/vector-icons';

const MAX_RECORDING_DURATION_MS = 30_000;
const ANALYSIS_IMAGE_MAX_WIDTH = 1024;
const ANALYSIS_IMAGE_COMPRESSION = 0.75;
const MIN_ANALYSIS_DISPLAY_MS = 900;

async function keepAnalysisVisible(startedAt) {
  const remaining = MIN_ANALYSIS_DISPLAY_MS - (Date.now() - startedAt);
  if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
}

// Keep the image passed to JavaScript and Gemini bounded. Camera and gallery
// originals can be several megabytes; passing them straight to Base64 duplicates
// their memory use and makes the upload needlessly large.
async function prepareImageForAnalysis(asset) {
  if (!asset?.uri) throw new Error('Chýba fotografia na analýzu.');

  const optimized = await manipulateAsync(
    asset.uri,
    [{ resize: { width: ANALYSIS_IMAGE_MAX_WIDTH } }],
    {
      compress: ANALYSIS_IMAGE_COMPRESSION,
      format: SaveFormat.JPEG,
      base64: true,
    }
  );

  if (!optimized.base64) throw new Error('Nepodarilo sa pripraviť fotografiu na analýzu.');

  return {
    ...asset,
    uri: optimized.uri,
    width: optimized.width,
    height: optimized.height,
    mimeType: 'image/jpeg',
    base64: optimized.base64,
  };
}

function PhotoFlowSurface({ embedded, onClose, children }) {
  return embedded ? <Modal visible animationType="none" onRequestClose={onClose}>{children}</Modal> : children;
}

export default function ScannerScreen({ navigation, route, cameraContext = null, onCameraFlowClose }) {
  const cameraOnly = !!cameraContext;
  const t = useTranslation();
  const { galleryPhotoReviewEnabled, dailyGoal, aiModel, reasoningLevel, aiProvider, claudeVoiceProvider, language, theme, useLocalStorage, saveFoodImages, autoSaveEnabled, autoSaveSeconds, burnedCalories, estimatedBurnedCalories, expenditureEstimateEnabled, healthConnectEnabled } = useSettings();
  const insets = useSafeAreaInsets();
  const nativeTabBottomInset = useNativeTabBottomInset();
  const audioRecordingRef = useRef(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingDurationMillis, setRecordingDurationMillis] = useState(0);

  // Track handled actions
  const lastActionTimestampRef = useRef(0);

  const { colors, showLatestMeal, setShowLatestMeal, hydrated } = useSettings();
  const { fontScale } = useWindowDimensions();
  const [dashboardHeight, setDashboardHeight] = useState(0);
  const [dashboardParts, setDashboardParts] = useState({});
  const measureDashboardPart = (key, height) => setDashboardParts(previous =>
    Math.abs((previous[key] || 0) - height) < 1 ? previous : { ...previous, [key]: height });
  const [latestMeal, setLatestMeal] = useState(null);
  const measuredDashboard = dashboardParts.summary > 0;
  const latestMealFixedHeight = dashboardParts.latest || 88 * Math.max(1, fontScale);
  // Keep the latest meal visible whenever the user enabled it. On smaller
  // displays the dashboard remains scrollable instead of hiding this panel.
  const latestMealVisible = showLatestMeal === true && !!latestMeal;
  const dashboardSizes = dashboardButtonHeights(
    Math.max(0, dashboardHeight - nativeTabBottomInset),
    dashboardParts.summary + (latestMealVisible ? latestMealFixedHeight : 0),
    latestMealVisible,
    fontScale
  );
  useEffect(() => {
    if (!hydrated || showLatestMeal !== null || !measuredDashboard || !dashboardHeight) return;
    setShowLatestMeal(latestMealFitsInitially(Math.max(0, dashboardHeight - nativeTabBottomInset), dashboardParts.summary, fontScale));
  }, [hydrated, showLatestMeal, measuredDashboard, dashboardHeight, nativeTabBottomInset, dashboardParts.summary, fontScale, setShowLatestMeal]);

  const didLongPressRef = useRef(false);
  const [weightDialogOpen, setWeightDialogOpen] = useState(false);
  const [weightDialogAction, setWeightDialogAction] = useState(null); // 'gallery' | 'camera'

  const [status, setStatus] = useState('idle'); // idle | analyzing | result
  const [result, setResult] = useState(null);
  const [saving, setSaving] = useState(false);
  const [todayMealCount, setTodayMealCount] = useState(0);
  const [todayCalories, setTodayCalories] = useState(0);
  const [capturedUri, setCapturedUri] = useState(null);
  const [analysisInput, setAnalysisInput] = useState(null);
  const [showFoodInput, setShowFoodInput] = useState(false);
  const [foodDescription, setFoodDescription] = useState('');
  const foodInputRef = useRef(null);
  const recordingPulse = useRef(new Animated.Value(0.45)).current;
  const recordingLimitReachedRef = useRef(false);
  const finishVoiceRecordingRef = useRef(null);
  const finishingVoiceRef = useRef(false);
  const startingVoiceRef = useRef(false);
  const recordingStartedAtRef = useRef(0);

  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY, status => {
    // Native recording can stop at the 30-second limit before the JS timer runs.
    if (status.isFinished && audioRecordingRef.current && Date.now() - recordingStartedAtRef.current >= MAX_RECORDING_DURATION_MS - 250 && !finishingVoiceRef.current && !recordingLimitReachedRef.current) {
      recordingLimitReachedRef.current = true;
      finishVoiceRecordingRef.current?.();
    }
  });

  const stopRecording = useCallback(async () => {
    const recording = audioRecordingRef.current;
    if (!recording) return null;

    try {
      const status = recording.getStatus();
      if (status.isRecording) await recording.stop();
      const uri = recording.uri;
      const audio = uri ? { uri, mimeType: 'audio/mp4' } : null;
      return audio;
    } finally {
      audioRecordingRef.current = null;
      setIsRecording(false);
      setRecordingDurationMillis(0);
    }
  }, []);

  useEffect(() => navigation.addListener('blur', () => {
    if (!audioRecordingRef.current) return;
    recordingLimitReachedRef.current = true;
    stopRecording()
      .then(() => setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }))
      .catch(() => {});
  }), [navigation, stopRecording]);

  const pickingRef = useRef(false);

  // Built-in Camera state
  const cameraRef = useRef(null);
  const analysisActiveRef = useRef(false);
  const [showCamera, setShowCamera] = useState(false);
  const [saveDestination, setSaveDestination] = useState('diary');
  const [favoriteListId, setFavoriteListId] = useState('default');
  const [weightReference, setWeightReference] = useState(null);
  const photoOriginRef = useRef(null);
  const returnToPhotoOrigin = async () => {
    if (cameraOnly) {
      if (Platform.OS === 'ios') await new Promise(resolve => setTimeout(resolve, 400));
      onCameraFlowClose?.();
      return;
    }
    const origin = photoOriginRef.current;
    photoOriginRef.current = null;
    if (origin && ['Favorites', 'History'].includes(origin)) {
      // Finish dismissing the camera/review modal before changing tabs on iOS.
      if (Platform.OS === 'ios') await new Promise(resolve => setTimeout(resolve, 400));
      navigation.navigate(origin);
    }
  };
  const cancelPhotoReview = () => {
    setShowPhotoReview(false); setPhotoDraft([]); setPhotoDescription('');
    returnToPhotoOrigin();
  };
  const cancelCamera = async () => {
    shutterOpacity.stopAnimation();
    shutterOpacity.setValue(0);
    setShowCamera(false);
    if (photoDraft.length) {
      if (Platform.OS === 'ios') await new Promise(resolve => setTimeout(resolve, 400));
      setShowPhotoReview(true);
    } else returnToPhotoOrigin();
  };
  const [photoDraft, setPhotoDraft] = useState([]);
  const [photoDescription, setPhotoDescription] = useState('');
  const [showPhotoReview, setShowPhotoReview] = useState(false);
  const [photoDraftWeight, setPhotoDraftWeight] = useState(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [cameraDraftMode, setCameraDraftMode] = useState(false);
  const [facing, setFacing] = useState('back');
  const [flash, setFlash] = useState('off');
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [weightForCamera, setWeightForCamera] = useState(null);

  const shutterOpacity = useRef(new Animated.Value(0)).current;
  const { DAILY_ANALYSIS_LIMIT } = getAppConfig();

  useEffect(() => {
    if (isRecording) {
      const animation = Animated.loop(Animated.sequence([
        Animated.timing(recordingPulse, { toValue: 1, duration: 550, useNativeDriver: true }),
        Animated.timing(recordingPulse, { toValue: 0.35, duration: 550, useNativeDriver: true }),
      ]));
      animation.start();
      return () => animation.stop();
    }
    recordingPulse.setValue(0.45);
  }, [isRecording, recordingPulse]);

  useEffect(() => {
    if (!isRecording) {
      recordingLimitReachedRef.current = false;
      return;
    }

    const updateDuration = async () => {
      const status = await audioRecordingRef.current?.getStatus();
      const duration = status?.durationMillis || 0;
      setRecordingDurationMillis(duration);
      if (duration >= MAX_RECORDING_DURATION_MS && !recordingLimitReachedRef.current) {
        recordingLimitReachedRef.current = true;
        await finishVoiceRecordingRef.current?.();
      }
    };
    updateDuration().catch(() => {});
    const timer = setInterval(() => updateDuration().catch(() => {}), 150);
    return () => clearInterval(timer);
  }, [isRecording, stopRecording]);

  // A list-hosted camera never changes the selected tab or renders the dashboard.
  useEffect(() => {
    if (cameraContext) {
      if (lastActionTimestampRef.current === cameraContext.timestamp) return;
      lastActionTimestampRef.current = cameraContext.timestamp;
      const startFlow = async () => {
        if (cameraContext.imageUri) {
          const photo = await prepareImageForAnalysis({ uri: cameraContext.imageUri });
          setSaveDestination(cameraContext.saveDestination || 'diary');
          setPhotoDraft([photo]); setPhotoDraftWeight(null); setPhotoDescription('');
          if (Platform.OS === 'ios') await new Promise(resolve => setTimeout(resolve, 400));
          setShowPhotoReview(true);
        } else await takePhoto(null, false, cameraContext);
      };
      startFlow().catch(error => {
        const friendly = getFriendlyError(error, t);
        Alert.alert(friendly.title, friendly.message);
        returnToPhotoOrigin();
      });
      return;
    }
    if (route.params?.action && route.params?.timestamp) {
      const { action, timestamp } = route.params;

      if (lastActionTimestampRef.current === timestamp) return;
      lastActionTimestampRef.current = timestamp;

      // Small delay to ensure mount/navigation stability
      setTimeout(() => {
        if (action === 'camera') {
          takePhoto(null, false, { saveDestination: route.params.saveDestination || 'diary', favoriteListId: route.params.favoriteListId || 'default', weightReference: route.params.weightReference || null, returnScreen: route.params.returnScreen || null });
          navigation.setParams({ action: undefined, timestamp: undefined, saveDestination: undefined, favoriteListId: undefined, weightReference: undefined, returnScreen: undefined });
        } else if (action === 'camera_weight') {
          openWeightDialog('camera');
        }
      }, 600);
    }
  }, [route.params, cameraContext]);

  // Midnight refresh check
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      const current = new Date();
      if (current.getDate() !== now.getDate()) {
        setNow(current);
      }
    }, 60000);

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

  const galleryResultHandlerRef = useRef({ reviewEnabled: galleryPhotoReviewEnabled });

  // Check for pending ImagePicker results (handles activity recreation)
  useEffect(() => {
    const checkPending = async () => {
      try {
        const pendingResult = await ImagePicker.getPendingResultAsync();
        if (pendingResult && pendingResult.assets?.[0]) {
          const photos = [];
          for (const asset of pendingResult.assets.slice(0, MAX_ANALYSIS_PHOTOS)) photos.push(await prepareImageForAnalysis(asset));
          if (photos.length === 1 && !galleryResultHandlerRef.current.reviewEnabled) {
            await galleryResultHandlerRef.current.analyze(photos[0], null);
            return;
          }
          setPhotoDraft(photos); setPhotoDescription(''); setPhotoDraftWeight(null); setShowPhotoReview(true);
        }
      } catch (err) {
        // Ignore - no pending result
      }
    };

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        checkPending();
      }
    });

    // Also check on mount
    checkPending();

    return () => sub.remove();
  }, []);

  useEffect(() => {
    return subscribeToMeals(useLocalStorage, (meals) => {
      const today = new Date(); // Re-evaluated when 'now' triggers re-run
      today.setHours(0, 0, 0, 0);

      const todayMeals = (meals || []).filter(m => {
        const d = m.dateObj || (m.timestamp ? new Date(m.timestamp) : new Date());
        const dCopy = new Date(d);
        dCopy.setHours(0, 0, 0, 0);
        return dCopy.getTime() === today.getTime();
      });

      setLatestMeal(getLatestMeal(meals));
      setTodayMealCount(todayMeals.length);
      const cals = todayMeals.reduce((sum, m) => sum + (Number(m.calories) || 0), 0);
      setTodayCalories(cals);
    });
  }, [useLocalStorage, now]); // Re-subscribe when day changes to force re-calc

  useLayoutEffect(() => {
    if (cameraOnly) return;
    if (status !== 'idle') {
      navigation.setOptions({
        tabBarStyle: { display: 'none' },
      });
    } else {
      // Restore explicit styles because 'undefined' overwrites default screenOptions with nothing
      navigation.setOptions({
        tabBarStyle: {
          backgroundColor: colors.tabBg,
          borderTopColor: colors.border,
          height: 60 + (Platform.OS === 'android' ? Math.max(insets.bottom, 10) : insets.bottom),
          paddingBottom: Platform.OS === 'android' ? Math.max(insets.bottom, 10) : insets.bottom,
          display: 'flex',
        },
      });
    }
  }, [status, navigation, colors, insets, cameraOnly]);


  useEffect(() => {
    const onBackPress = () => {
      if (status === 'result' || status === 'analyzing') {
        setStatus('idle');
        setResult(null);
        setCapturedUri(null);
        analysisActiveRef.current = false;
        abortControllerRef.current?.abort();
        returnToPhotoOrigin();
        return true;
      }
      return false;
    };

    const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => subscription.remove();
  }, [status]);

  const checkLimit = () => {
    if (todayMealCount >= DAILY_ANALYSIS_LIMIT) {
      Alert.alert(
        t.analyzeLimitTitle,
        t.analyzeLimitMsg.replace('70', DAILY_ANALYSIS_LIMIT)
      );
      return false;
    }
    return true;
  };

  const openFoodInput = () => {
    setSaveDestination('diary'); setWeightReference(null);
    setFoodDescription('');
    setShowFoodInput(true);
    setTimeout(() => foodInputRef.current?.focus(), 250);
  };

  const closeFoodInput = () => {
    setShowFoodInput(false);
    setFoodDescription('');
  };

  const startVoiceRecording = async () => {
    if (isRecording || audioRecordingRef.current || startingVoiceRef.current || finishingVoiceRef.current || !checkLimit()) return;
    if (!isRecording && aiProvider === 'claude' && claudeVoiceProvider === 'none') {
      Alert.alert('Claude', t.aiVoiceHint);
      return;
    }
    startingVoiceRef.current = true;
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (permission.status !== 'granted') {
        Alert.alert(t.errorTitle || 'Chyba', t.microphonePermissionMissing || 'Povoľ prístup k mikrofónu a skús znova.');
        return;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        shouldRouteThroughEarpiece: false,
      });
      const recording = audioRecorder;
      await recording.prepareToRecordAsync();
      recordingStartedAtRef.current = Date.now();
      recording.record({ forDuration: 30 });
      audioRecordingRef.current = recording;
      recordingLimitReachedRef.current = false;
      setRecordingDurationMillis(0);
      setIsRecording(true);
    } catch (err) {
      Alert.alert(t.errorTitle || 'Chyba', err?.message || 'Nahrávanie sa nepodarilo spustiť.');
    } finally {
      startingVoiceRef.current = false;
    }
  };

  const analyzeFoodInput = async (audioOverride = null) => {
    if (!checkLimit()) return;
    const audio = audioOverride?.uri ? audioOverride : null;

    const description = audio?.uri ? '' : foodDescription.trim();
    if (!description && !audio?.uri) return;
    if (!audio?.uri) setFoodDescription('');

    const analysisId = Date.now().toString();
    currentAnalysisIdRef.current = analysisId;
    if (abortControllerRef.current) abortControllerRef.current.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const analysisStartedAt = Date.now();

    setSaveDestination('diary'); setWeightReference(null);
    setShowFoodInput(false);
    setCapturedUri(null);
    setAnalysisInput(audio?.uri
      ? { type: 'audio' }
      : { type: 'text', text: description });
    setStatus('analyzing');
    setIsRetrying(false);
    setResult(null);
    analysisActiveRef.current = true;

    try {
      const needsInlineAudio = aiProvider === 'gemini' || (aiProvider === 'claude' && claudeVoiceProvider === 'gemini');
      const audioBase64 = audio?.uri && needsInlineAudio
        ? await FileSystem.readAsStringAsync(audio.uri, { encoding: 'base64' })
        : null;
      const data = await analyzeFoodDescriptionInput({
        aiProvider,
        claudeVoiceProvider,
        audioUri: audio?.uri,
        text: description,
        audioBase64,
        audioMimeType: audio?.mimeType,
        language,
        aiModel,
        reasoningLevel,
        signal: controller.signal,
      });
      if (currentAnalysisIdRef.current !== analysisId || !analysisActiveRef.current) return;
      await keepAnalysisVisible(analysisStartedAt);
      if (currentAnalysisIdRef.current !== analysisId || !analysisActiveRef.current) return;
      setResult(data);
      setStatus('result');
    } catch (err) {
      if (currentAnalysisIdRef.current !== analysisId || !analysisActiveRef.current) return;
      if (err.name === 'AbortError' || err.message === 'Aborted') return;
      await keepAnalysisVisible(analysisStartedAt);
      if (currentAnalysisIdRef.current !== analysisId || !analysisActiveRef.current) return;
      setStatus('idle');
      analysisActiveRef.current = false;
      const friendly = getFriendlyError(err, t);
      Alert.alert(friendly.title, friendly.message);
    }
  };

  const finishVoiceRecording = async () => {
    if (finishingVoiceRef.current || !audioRecordingRef.current) return;
    finishingVoiceRef.current = true;
    try {
      const audio = await stopRecording();
      if (!audio?.uri) throw new Error(t.audioMissing || 'Nahrávku sa nepodarilo uložiť.');
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      await analyzeFoodInput(audio);
    } catch (error) {
      Alert.alert(t.errorTitle || 'Chyba', error?.message || t.audioMissing || 'Nahrávanie sa nepodarilo dokončiť.');
    } finally {
      finishingVoiceRef.current = false;
    }
  };
  finishVoiceRecordingRef.current = finishVoiceRecording;

  const ensurePermissions = async (action) => {
    try {
      if (action === 'camera') {
        const { status: currentStatus } = await ImagePicker.getCameraPermissionsAsync();
        if (currentStatus !== 'granted') {
          const { status: requestStatus } = await ImagePicker.requestCameraPermissionsAsync();
          if (requestStatus !== 'granted') throw new Error(t.cameraPermissionMissing);
        }
      } else {
        const { status: currentStatus } = await ImagePicker.getMediaLibraryPermissionsAsync();
        if (currentStatus !== 'granted') {
          const { status: requestStatus } = await ImagePicker.requestMediaLibraryPermissionsAsync();
          if (requestStatus !== 'granted') throw new Error(t.cameraPermissionMissing);
        }
      }
    } catch (err) {
      console.error('Permission Error:', err);
      throw new Error(`Chyba povolení: ${err.message}`);
    }
  };

  const [isRetrying, setIsRetrying] = useState(false);

  // Track active analysis ID to prevent race conditions
  const currentAnalysisIdRef = useRef(null);
  const abortControllerRef = useRef(null); // Controller for network cancellation

  const analyzePickedImage = async (asset, weightG, extraPhotos = [], description = '') => {
    if (!asset?.base64) {
      throw new Error('Chýba base64 obrázka (ImagePicker).');
    }

    // Generate unique ID for this session
    const analysisId = Date.now().toString();
    currentAnalysisIdRef.current = analysisId;

    // Create new abort controller
    if (abortControllerRef.current) {
      abortControllerRef.current.abort(); // Abort any previous
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const mimeType = asset.mimeType || 'image/jpeg';

    setCapturedUri(asset.uri);
    setAnalysisInput(null);
    setStatus('analyzing');
    setIsRetrying(false);
    setResult(null);
    analysisActiveRef.current = true;

    let attempts = 0;
    const maxAttempts = 2; // Try once, then retry once

    while (attempts < maxAttempts) {
      attempts++;
      try {
        const data = await analyzeFood({
          aiProvider,
          base64Data: asset.base64,
          mimeType,
          images: [asset, ...extraPhotos].map(photo => ({ base64Data: photo.base64, mimeType: photo.mimeType || 'image/jpeg' })),
          text: description,
          weightReference,
          aiModel,
        reasoningLevel,
          weightG,
          language,
          signal: controller.signal // Pass signal
        });

        // Race condition check: Ensure this is still the active analysis
        if (currentAnalysisIdRef.current !== analysisId || !analysisActiveRef.current) {
          console.log('Analysis cancelled or superseded, ignoring result.');
          return;
        }

        setResult(data);
        setStatus('result');
        return; // Success, exit function
      } catch (err) {
        // Race condition check OR Abort check
        if (currentAnalysisIdRef.current !== analysisId || !analysisActiveRef.current) return;

        // If aborted, stop
        if (err.name === 'AbortError' || err.message === 'Aborted') {
          console.log('Analysis aborted.');
          return;
        }

        // Check if we should retry
        const isJsonError = err.message && (err.message.includes('JSON Parse error') || err.message.includes('Unexpected token'));
        const isNetworkError = err.message && (err.message.includes('Network') || err.message.includes('fetch') || err.message.includes('Empty response'));

        if ((isJsonError || isNetworkError) && attempts < maxAttempts) {
          console.log(`Attempt ${attempts} failed, retrying... Error: ${err.message}`);
          setIsRetrying(true);
          // Wait a bit before retrying
          await new Promise(r => setTimeout(r, 1500));

          // Re-check after wait
          if (currentAnalysisIdRef.current !== analysisId || !analysisActiveRef.current) return;
          continue; // Retry loop
        }

        // If we ran out of attempts or it's a fatal error
        setStatus('idle');
        setResult(null);
        setCapturedUri(null);
        setIsRetrying(false);
        throw err; // Re-throw to be caught by calling function which clears pickingRef
      }
    }
  };

  galleryResultHandlerRef.current = { reviewEnabled: galleryPhotoReviewEnabled, analyze: analyzePickedImage };

  const pickFromGallery = async (weightG = null, append = false) => {
    if (!append) { setSaveDestination('diary'); setFavoriteListId('default'); setWeightReference(null); }
    if (append && photoDraft.length >= MAX_ANALYSIS_PHOTOS) return;
    if (!checkLimit()) return;
    if (pickingRef.current) return;

    let timeoutId;
    try {
      pickingRef.current = true;
      timeoutId = setTimeout(() => {
        if (pickingRef.current) pickingRef.current = false;
      }, 15000);

      await ensurePermissions('gallery');

      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: MAX_ANALYSIS_PHOTOS - (append ? photoDraft.length : 0),
        quality: 0.5,
        base64: false, // More stable to read manually
      });

      if (!res.canceled && res.assets?.[0]) {
        const photos = [];
        for (const asset of res.assets.slice(0, MAX_ANALYSIS_PHOTOS - (append ? photoDraft.length : 0))) {
          photos.push(await prepareImageForAnalysis(asset));
        }
        if (!append && photos.length === 1 && !galleryPhotoReviewEnabled) {
          await analyzePickedImage(photos[0], weightG);
          return;
        }
        setPhotoDraft(previous => append ? [...previous, ...photos].slice(0, MAX_ANALYSIS_PHOTOS) : photos);
        if (!append) { setPhotoDescription(''); setPhotoDraftWeight(weightG); }
        setShowPhotoReview(true);
      }
    } catch (err) {
      // Handle ActivityResultLauncher error (occurs after Android config changes)
      const errMsg = String(err?.message || err || '');
      if (errMsg.includes('ActivityResultLauncher') || errMsg.includes('unregistered')) {
        Alert.alert(
          t.restartRequiredTitle || 'Reštart potrebný',
          t.restartRequiredMessage || 'Prosím, reštartujte aplikáciu a skúste znova.',
          [{ text: 'OK' }]
        );
      } else {
        // Re-throw other errors
        console.error('Gallery error:', err);
        Alert.alert(t.error || 'Chyba', errMsg);
      }
    } finally {
      clearTimeout(timeoutId);
      pickingRef.current = false;
    }
  };

  const takePhoto = async (weightG = null, append = false, context = null) => {
    if (!append) photoOriginRef.current = context?.returnScreen || null;
    if (append && photoDraft.length >= MAX_ANALYSIS_PHOTOS) return;
    if (!checkLimit()) { returnToPhotoOrigin(); return; }
    setWeightForCamera(weightG);

    if (!cameraPermission?.granted) {
      const res = await requestCameraPermission();
      if (!res.granted) {
        Alert.alert('Chyba', t.cameraPermissionMissing);
        returnToPhotoOrigin();
        return;
      }
    }

    if (!append) {
      setSaveDestination(context?.saveDestination || 'diary');
      setFavoriteListId(context?.favoriteListId || 'default');
      setWeightReference(context?.weightReference || null);
      setPhotoDraft([]); setPhotoDescription(''); setPhotoDraftWeight(weightG);
    }
    setCameraDraftMode(append);
    setShowPhotoReview(false);
    if (append && Platform.OS === 'ios') await new Promise(resolve => setTimeout(resolve, 400));
    shutterOpacity.stopAnimation();
    shutterOpacity.setValue(0);
    setShowCamera(true);
  };



  const handleCapture = async (review = false) => {
    if (!cameraRef.current || pickingRef.current) return;

    try {
      pickingRef.current = true;

      // Gentle Shutter Animation (No waiting)
      Animated.sequence([
        Animated.timing(shutterOpacity, { toValue: 1, duration: 20, useNativeDriver: true }),
        Animated.timing(shutterOpacity, { toValue: 0, duration: 100, useNativeDriver: true })
      ]).start();

      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.5,
        shutterSound: false,
      });

      setShowCamera(false);

      const asset = await prepareImageForAnalysis(photo);
      if (review || cameraDraftMode) {
        if (Platform.OS === 'ios') await new Promise(resolve => setTimeout(resolve, 400));
        setPhotoDraft(previous => [...previous, asset].slice(0, MAX_ANALYSIS_PHOTOS));
        setShowPhotoReview(true);
      } else {
        if (cameraOnly && Platform.OS === 'ios') await new Promise(resolve => setTimeout(resolve, 400));
        await analyzePickedImage(asset, weightForCamera);
      }

    } catch (err) {
      console.error('Capture Error:', err);
      const friendly = getFriendlyError(err, t);
      Alert.alert(friendly.title, friendly.message);
      setShowCamera(false);
    } finally {
      pickingRef.current = false;
      setWeightForCamera(null);
    }
  };

  // ... (weight dialog handlers unchanged from original logic scope, keeping them embedded if needed or assuming they follow) ...
  const openWeightDialog = (action) => {
    setWeightDialogAction(action);
    setWeightDialogOpen(true);
  };

  const closeWeightDialog = () => {
    setWeightDialogOpen(false);
    setWeightDialogAction(null);
  };

  const handleWeightConfirm = async (weightG) => {
    const action = weightDialogAction;
    closeWeightDialog();
    setTimeout(async () => {
      try {
        if (action === 'camera') {
          await takePhoto(weightG);
        } else {
          await pickFromGallery(weightG);
        }
      } catch (err) {
        const friendly = getFriendlyError(err, t);
        Alert.alert(friendly.title, friendly.message);
      }
    }, 150);
  };

  const makeActionHandlers = (action) => ({
    onLongPress: () => {
      didLongPressRef.current = true;
      openWeightDialog(action);
    },
    delayLongPress: 600,
    onPress: async () => {
      if (didLongPressRef.current) {
        didLongPressRef.current = false;
        return;
      }
      try {
        if (action === 'camera') {
          await takePhoto(null);
        } else {
          await pickFromGallery(null);
        }
      } catch (err) {
        const friendly = getFriendlyError(err, t);
        Alert.alert(friendly.title, friendly.message);
      }
    },
  });

  // Conditionally render exclusive screens
  if (status === 'analyzing') {
    return (
      <PhotoFlowSurface embedded={cameraOnly} onClose={() => { abortControllerRef.current?.abort(); analysisActiveRef.current = false; setStatus('idle'); returnToPhotoOrigin(); }}>
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.bg }]}>
        <View style={styles.centerContainer}>
          <AnalysisLoader
            imageUri={capturedUri}
            inputType={analysisInput?.type}
            inputText={analysisInput?.text}
            t={t}
            isRetrying={isRetrying}
            onCancel={() => {
              // Abort network request immediately
              if (abortControllerRef.current) {
                abortControllerRef.current.abort();
              }
              analysisActiveRef.current = false;
              setStatus('idle');
              setCapturedUri(null);
              setAnalysisInput(null);
              setIsRetrying(false);
              // Force clear lock just in case
              pickingRef.current = false;
              returnToPhotoOrigin();
            }}
          />
        </View>
      </SafeAreaView>
      </PhotoFlowSurface>
    );
  }

  if (status === 'result' && result) {
    return (
      <PhotoFlowSurface embedded={cameraOnly} onClose={() => { abortControllerRef.current?.abort(); analysisActiveRef.current = false; setStatus('idle'); returnToPhotoOrigin(); }}>
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.bg }]}>
        <ScrollView contentContainerStyle={styles.container}>
          <NutritionResultCard
            data={result}
            imageUri={capturedUri}
            todayCalories={todayCalories}
            dailyGoal={dailyGoal}
            saving={saving}
            theme={theme}
            colors={colors}
            saveLabel={cameraContext?.onAnalysisSave ? t.save : saveDestination === 'favorites' ? t.photoFavorites : t.saveToLog}
            onChange={next => setResult(weightReference && next.weight_g !== result.weight_g && Number(next.weight_g) > 0 ? { ...next, ...scaleFavoriteByWeight(weightReference, next) } : next)}
            autoSaveEnabled={autoSaveEnabled && !cameraContext?.onAnalysisSave}
            autoSaveSeconds={autoSaveSeconds}
            onReset={() => {
              setStatus('idle');
              setResult(null);
              setCapturedUri(null);
              returnToPhotoOrigin();
            }}
            onSave={async () => {
              try {
                setSaving(true);

                if (cameraContext?.onAnalysisSave) {
                  await cameraContext.onAnalysisSave(result);
                  setStatus('idle'); setResult(null); setCapturedUri(null);
                  returnToPhotoOrigin();
                  return;
                }

                let finalImageUri = null;
                if (capturedUri && saveFoodImages) {
                  const dir = FileSystem.documentDirectory + 'meal_photos/';
                  const dirInfo = await FileSystem.getInfoAsync(dir);
                  if (!dirInfo.exists) {
                    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
                  }

                  // Resize and compress
                  const manipulated = await manipulateAsync(
                    capturedUri,
                    [{ resize: { width: 600 } }],
                    { compress: 0.7, format: SaveFormat.JPEG }
                  );

                  const filename = `meal_${Date.now()}.jpg`;
                  const permPath = dir + filename;

                  await FileSystem.moveAsync({
                    from: manipulated.uri,
                    to: permPath
                  });
                  finalImageUri = permPath;
                }

                const meal = {
                  name: String(result.name || '').trim() || 'Jedlo',
                  calories: Math.round(Number(result.calories)),
                  protein: Math.round(Number(result.protein)),
                  carbs: Math.round(Number(result.carbs)),
                  fat: Math.round(Number(result.fat)),
                  weight_g: Number(result.weight_g),
                  confidence: Number(result.confidence ?? 0.5),
                  imageUri: finalImageUri,
                };
                if (saveDestination === 'favorites') await addFavorite(meal, favoriteListId);
                else await createMeal(meal, useLocalStorage);
                setStatus('idle');
                setResult(null);
                setCapturedUri(null);
                returnToPhotoOrigin();
              } catch (err) {
                const friendly = getFriendlyError(err, { operation: 'create_meal' });
                Alert.alert(friendly.title, friendly.message);
              } finally {
                setSaving(false);
              }
            }}
          />
        </ScrollView>
      </SafeAreaView>
      </PhotoFlowSurface>
    );
  }



  // Idle state (Dashboard)
  return (
    <SafeAreaView style={cameraOnly ? { position: 'absolute', width: 0, height: 0 } : [styles.safe, { backgroundColor: colors.bg }]} edges={['right', 'left', 'top']}>
      {!cameraOnly && <ScrollView style={{ flex: 1, minHeight: 0 }} onLayout={event => setDashboardHeight(event.nativeEvent.layout.height)} contentContainerStyle={[styles.dashboardContainer, { paddingBottom: 4 + nativeTabBottomInset }]} scrollIndicatorInsets={{ bottom: nativeTabBottomInset }} indicatorStyle={theme === 'light' ? 'black' : 'white'}>
        <View onLayout={event => measureDashboardPart('summary', event.nativeEvent.layout.height)} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <DailySummary
            latestMeal={latestMeal}
            dailyGoal={dailyGoal}
            burnedCalories={burnedCalories}
            estimatedBurnedCalories={estimatedBurnedCalories}
            expenditureEstimateEnabled={expenditureEstimateEnabled}
            healthConnectEnabled={healthConnectEnabled}
            colors={colors}
            useLocalStorage={useLocalStorage}
            onPress={() => navigation.navigate('History')}
          />
        </View>

        {latestMealVisible && <View onLayout={event => measureDashboardPart('latest', event.nativeEvent.layout.height)}><LatestMealBar meal={latestMeal} colors={colors} onPress={() => navigation.navigate('History', { openLatestMeal: Date.now() })} /></View>}

        <View style={styles.entryActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isRecording ? t.stopRecording : t.addFoodVoice}
            style={({ pressed }) => [styles.sectionFrame, styles.entryButton, {
              height: dashboardSizes.text,
              backgroundColor: isRecording ? colors.danger : colors.btn,
              borderColor: isRecording ? colors.danger : colors.border,
            }, pressed && styles.sectionFramePressed]}
            onPress={isRecording ? finishVoiceRecording : startVoiceRecording}
          >
            <View style={[styles.voiceLabel, styles.voiceRecordingLabel]}>
              <Ionicons name={isRecording ? 'stop' : 'mic'} size={20} color={isRecording ? colors.onAccent : colors.btnText} />
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65} style={[styles.sectionTitle, { flexShrink: 1, color: isRecording ? colors.onAccent : colors.btnText, textTransform: 'none' }]}>
                {isRecording ? t.voiceStop : t.addFoodVoice}
              </Text>
            </View>
            {isRecording && <View style={styles.voiceActivity} accessibilityLabel={t.recording}>
              {[0.5, 0.85, 0.65, 1, 0.55].map((bar, index) =>
                <Animated.View key={index} style={[styles.waveBar, { height: 13 * bar, opacity: recordingPulse, backgroundColor: colors.onAccent }]} />)}
              <Text style={[styles.voiceTimer, { color: colors.onAccent }]}>
                {`${Math.min(30, Math.floor(recordingDurationMillis / 1000))} / 30 s`}
              </Text>
            </View>}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [styles.sectionFrame, styles.entryButton, { height: dashboardSizes.text, backgroundColor: colors.btn, borderColor: colors.border }, pressed && styles.sectionFramePressed]}
            onPress={openFoodInput}
          >
            <View style={styles.voiceLabel}>
              <Ionicons name="create-outline" size={20} color={colors.btnText} />
              <Text style={[styles.sectionTitle, { color: colors.btnText, textTransform: 'none' }]}>{t.addFoodText}</Text>
            </View>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.homeSearch}
            accessibilityHint={t.homeSearchHint}
            style={({ pressed }) => [styles.sectionFrame, styles.entryButton, { height: dashboardSizes.text, backgroundColor: colors.btn, borderColor: colors.border }, pressed && styles.sectionFramePressed]}
            onPress={() => navigation.navigate('Favorites', { openSearch: Date.now() })}
            onLongPress={() => navigation.navigate('History', { openSearch: Date.now() })}
          >
            <Text numberOfLines={1} style={{ marginBottom: 3, fontSize: 9, lineHeight: 11, height: 11, flexShrink: 0, color: colors.btnText, opacity: 0.8, textAlign: 'center' }}>{t.homeSearchTap}</Text>
            <View style={styles.voiceLabel}>
              <Ionicons name="search" size={20} color={colors.btnText} />
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.sectionTitle, { color: colors.btnText, textTransform: 'none', flexShrink: 1 }]}>{t.homeSearch}</Text>
            </View>
            <Text numberOfLines={1} style={{ marginTop: 3, fontSize: 9, lineHeight: 11, height: 11, flexShrink: 0, color: colors.btnText, opacity: 0.8, textAlign: 'center' }}>
              {t.homeSearchHold}
            </Text>
          </Pressable>
        </View>

        <View style={styles.actions}>
          <Pressable
            style={({ pressed }) => [styles.bigBtn, { height: dashboardSizes.actions, backgroundColor: colors.btn, borderColor: colors.border }, pressed && styles.bigBtnPressed]}
            {...makeActionHandlers('gallery')}
          >
            <Text style={[styles.hint, { color: colors.btnText }]}>{t.holdToWeigh}</Text>
            <View style={styles.voiceLabel}>
              <Ionicons name="images-outline" size={20} color={colors.btnText} />
              <Text style={[styles.bigBtnText, { color: colors.btnText }]}>{t.galleryShort}</Text>
            </View>
          </Pressable>

          <Pressable
            style={({ pressed }) => [styles.bigBtn, { height: dashboardSizes.actions, backgroundColor: colors.btn, borderColor: colors.border }, pressed && styles.bigBtnPressed]}
            {...makeActionHandlers('camera')}
          >
            <Text style={[styles.hint, { color: colors.btnText }]}>{t.holdToWeigh}</Text>
            <View style={styles.voiceLabel}>
              <Ionicons name="camera-outline" size={20} color={colors.btnText} />
              <Text style={[styles.bigBtnText, { color: colors.btnText }]}>{t.cameraShort}</Text>
            </View>
          </Pressable>
        </View>

      </ScrollView>}

      <Modal
        visible={showFoodInput}
        animationType="fade"
        transparent
        onRequestClose={closeFoodInput}
      >
        <DialogBackdrop as={KeyboardAvoidingView}
          style={styles.foodInputOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={closeFoodInput} />
          <DialogSurface style={[styles.foodInputDialog, { backgroundColor: colors.modalBg, borderColor: colors.border }]}>
            <Text style={[styles.foodInputTitle, { color: colors.text }]}>{t.addFoodText}</Text>
            <TextInput
              ref={foodInputRef}
              value={foodDescription}
              onChangeText={setFoodDescription}
              placeholder={t.foodDescriptionPlaceholder || 'napr. rožok s maslom'}
              placeholderTextColor={colors.muted}
              style={[styles.foodTextInput, { color: colors.text, borderColor: colors.border, backgroundColor: colors.bg }]}
              multiline
              returnKeyType="done"
              onSubmitEditing={analyzeFoodInput}
            />

            <View style={styles.foodInputActions}>
              <Pressable style={[styles.dialogButton, { borderColor: colors.border }]} onPress={closeFoodInput}>
                <Text style={[styles.dialogButtonText, { color: colors.muted }]}>{t.cancel}</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.dialogButton,
                  styles.dialogConfirmButton,
                  { backgroundColor: colors.accent, opacity: foodDescription.trim() ? 1 : 0.45 },
                  pressed && styles.bigBtnPressed,
                ]}
                disabled={!foodDescription.trim()}
                onPress={analyzeFoodInput}
              >
                <Text style={[styles.dialogButtonText, { color: colors.onAccent }]}>{t.confirm}</Text>
              </Pressable>
            </View>
          </DialogSurface>
        </DialogBackdrop>
      </Modal>

      <Modal
        visible={showCamera}
        animationType="slide"
        transparent={false}
        presentationStyle="fullScreen"
        hardwareAccelerated
        onRequestClose={cancelCamera}
      >
        <View style={styles.cameraOverlay} collapsable={false}>
          <CameraView
            ref={cameraRef}
            style={styles.camera}
            facing={facing}
            flash={flash}
          />
          {Platform.OS === 'ios' && <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: 'black', opacity: shutterOpacity, zIndex: 1 }
            ]}
          />}
          <Pressable onPress={() => handleCapture(true)} disabled={photoDraft.length >= 4}
            style={{ position: 'absolute', zIndex: 2, elevation: 2, bottom: 205, alignSelf: 'center', backgroundColor: 'rgba(0,0,0,0.75)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.9)', paddingHorizontal: 24, paddingVertical: 14, borderRadius: 24 }}>
            <Text style={{ color: 'white', fontWeight: '700', fontSize: 16 }}>{t.photoMultipleButton}</Text>
          </Pressable>
          <View style={styles.cameraControls}>
            <Pressable
              style={styles.camBtnSecondary}
              onPress={cancelCamera}
              testID="camera-cancel"
            >
              <Text style={styles.camBtnText}>{t.cancel}</Text>
            </Pressable>

            <Pressable
              style={styles.camBtnMain}
              testID="camera-shutter"
              accessibilityRole="button"
              accessibilityLabel={t.cameraShort || 'Take photo'}
              onPress={() => handleCapture()}
            >
              <View style={styles.camBtnInner} />
            </Pressable>

            <Pressable
              style={styles.camBtnSecondary}
              onPress={() => setFlash(f => f === 'off' ? 'on' : 'off')}
            >
              <Text style={styles.camBtnText}>{flash === 'on' ? t.flashOn : t.flashOff}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal visible={showPhotoReview} animationType="slide" transparent={false}
        onRequestClose={() => { if (!photoBusy) cancelPhotoReview(); }}>
        <SafeAreaView edges={['left', 'right', 'bottom']} style={{ flex: 1, backgroundColor: colors.bg, paddingTop: Math.max(insets.top, 48) }}>
          <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, gap: 16, flexGrow: 1 }}>
              <Text style={{ color: colors.text, fontSize: 22, fontWeight: '700' }}>{t.photoAnalysisTitle} ({photoDraft.length}/4)</Text>
              <Text style={{ color: colors.muted }}>{weightReference ? `${weightReference.name} · ${t.photoWeightHint}` : t.photoAnalysisHint}</Text>
              <Text style={{ color: colors.muted }}>{t.photoSaveDestination}</Text>
              <ChoiceBox value={saveDestination} onChange={setSaveDestination} colors={colors} disabled={photoBusy || !!cameraContext?.onAnalysisSave}
                label={t.photoSaveDestination} options={[
                  { value: 'diary', label: t.photoDiary, icon: 'journal-outline' },
                  { value: 'favorites', label: t.photoFavorites, icon: 'heart-outline' },
                ]} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                {photoDraft.map((photo, index) => <View key={photo.uri + index} style={{ width: '46%' }}>
                  <Image source={{ uri: photo.uri }} style={{ width: '100%', height: 150, borderRadius: 12 }} />
                  <Pressable disabled={photoBusy} onPress={() => setPhotoDraft(previous => previous.filter((_, i) => i !== index))}
                    accessibilityLabel={t.photoRemove + ' ' + (index + 1)} style={{ paddingVertical: 10 }}>
                    <Text style={{ color: colors.danger, textAlign: 'center' }}>{t.photoRemove} {index + 1}</Text>
                  </Pressable>
                </View>)}
              </View>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <Pressable disabled={photoBusy || photoDraft.length >= 4} onPress={() => takePhoto(photoDraftWeight, true)}
                  style={{ flex: 1, padding: 16, borderRadius: 12, backgroundColor: colors.btn, opacity: photoDraft.length >= 4 ? 0.4 : 1 }}>
                  <Text style={{ color: colors.btnText, textAlign: 'center' }}>{t.cameraShort} +</Text>
                </Pressable>
                <Pressable disabled={photoBusy || photoDraft.length >= 4} onPress={() => pickFromGallery(photoDraftWeight, true)}
                  style={{ flex: 1, padding: 16, borderRadius: 12, backgroundColor: colors.btn, opacity: photoDraft.length >= 4 ? 0.4 : 1 }}>
                  <Text style={{ color: colors.btnText, textAlign: 'center' }}>{t.galleryShort} +</Text>
                </Pressable>
              </View>
              <TextInput value={photoDescription} onChangeText={setPhotoDescription} multiline maxLength={2000}
                editable={!photoBusy} placeholder={t.photoDescriptionPlaceholder} placeholderTextColor={colors.muted}
                style={{ minHeight: 100, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.border, color: colors.text, textAlignVertical: 'top' }} />
              <View style={{ flexDirection: 'row', gap: 12, marginTop: 'auto' }}>
                <Pressable disabled={photoBusy} onPress={cancelPhotoReview}
                  style={{ flex: 1, padding: 18, borderRadius: 12, borderWidth: 1, borderColor: colors.border }}>
                  <Text style={{ color: colors.text, textAlign: 'center' }}>{t.cancel}</Text>
                </Pressable>
                <Pressable disabled={photoBusy || !photoDraft.length} onPress={async () => {
                  if (photoBusy || pickingRef.current || !photoDraft.length || !checkLimit()) return;
                  setPhotoBusy(true); pickingRef.current = true;
                  setShowPhotoReview(false);
                  try {
                    if (cameraOnly && Platform.OS === 'ios') await new Promise(resolve => setTimeout(resolve, 400));
                    await analyzePickedImage(photoDraft[0], photoDraftWeight, photoDraft.slice(1), photoDescription.trim());
                    setPhotoDraft([]); setPhotoDescription('');
                  } catch (error) {
                    const friendly = getFriendlyError(error, t);
                    Alert.alert(friendly.title, friendly.message); setShowPhotoReview(true);
                  } finally { setPhotoBusy(false); pickingRef.current = false; }
                }} style={{ flex: 1, padding: 18, borderRadius: 12, backgroundColor: colors.btn, opacity: !photoDraft.length ? 0.4 : 1 }}>
                  <Text style={{ color: colors.btnText, textAlign: 'center', fontWeight: '700' }}>{t.confirm}</Text>
                </Pressable>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      <WeightDialog
        visible={weightDialogOpen}
        colors={colors}
        onCancel={closeWeightDialog}
        onConfirm={handleWeightConfirm}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  container: {
    padding: 16,
    paddingBottom: 100,
    gap: 12,
  },
  dashboardContainer: {
    flexGrow: 1,
    padding: 16,
    paddingBottom: 4,
    gap: 6,
    justifyContent: 'flex-start',
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
  },
  card: {
    width: '100%',
    paddingHorizontal: 16,
    paddingVertical: 4,
    borderRadius: 18,
    borderWidth: 1,
  },
  actions: {
    marginTop: 1,
    flexDirection: 'row',
    gap: 12,
  },
  entryActions: {
    width: '100%',
    flexDirection: 'row',
    gap: 12,
  },
  sectionFrame: {
    width: '100%',
    paddingVertical: 12, // Increased slightly for better click area/visual weight if full width
    paddingHorizontal: 20,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  entryButton: {
    flex: 1,
    width: 'auto',
    minWidth: 0,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  voiceLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  voiceActivity: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  voiceRecordingLabel: {
    width: '100%',
    minWidth: 0,
  },
  voiceTimer: {
    flexShrink: 1,
    marginLeft: 4,
    fontSize: 11,
    fontWeight: '700',
  },
  sectionFramePressed: {
    opacity: 0.82,
    transform: [{ scale: 0.99 }],
  },
  sectionTitle: { ...typography.sectionTitle,
    // Matches other headers
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  // sectionLine removed
  bigBtn: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
  },
  bigBtnPressed: {
    transform: [{ translateY: 1 }, { scale: 0.98 }],
    opacity: 0.96,
  },
  hint: {
    fontSize: 12,
    color: 'rgba(0,0,0,0.55)',
    fontWeight: '600',
  },
  analyzingTitle: {
    color: 'white',
    fontWeight: '900',
    fontSize: 16,
  },
  analyzingDesc: {
    color: 'rgba(255,255,255,0.7)',
    marginTop: 4,
  },
  bigBtnText: {
    fontSize: 16,
    fontWeight: '800',
  },
  cameraOverlay: {
    flex: 1,
    backgroundColor: 'black',
    zIndex: 999,
  },
  camera: {
    flex: 1,
  },
  cameraControls: {
    position: 'absolute',
    zIndex: 2,
    elevation: 2,
    bottom: 80,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  camBtnMain: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: 'rgba(255,255,255,0.3)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 4,
    borderColor: 'white',
  },
  camBtnInner: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'white',
  },
  camBtnSecondary: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.5)',
    minWidth: 90,
    alignItems: 'center',
  },
  camBtnText: {
    color: 'white',
    fontWeight: '700',
    fontSize: 14,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  foodInputOverlay: {
    flex: 1,
    justifyContent: 'center',
    padding: 20,
    backgroundColor: 'rgba(0,0,0,0.48)',
  },
  foodInputDialog: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    gap: 16,
    elevation: 10,
  },
  foodInputTitle: {
    fontSize: 20,
    fontWeight: '800',
  },
  foodTextInput: {
    minHeight: 94,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    textAlignVertical: 'top',
  },
  waveBar: {
    width: 4,
    borderRadius: 2,
  },
  foodInputActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  dialogButton: {
    flex: 1,
    minHeight: 46,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  dialogConfirmButton: {
    borderWidth: 0,
  },
  dialogButtonText: {
    fontSize: 15,
    fontWeight: '800',
  },
});
