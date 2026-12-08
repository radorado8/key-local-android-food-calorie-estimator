import DialogSurface, { DialogBackdrop } from './DialogSurface';
import { typography } from '../theme/palette';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  Platform,
  Image,
  Animated,
  Keyboard,
  useWindowDimensions,
  ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import DateTimePicker from '@react-native-community/datetimepicker';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTranslation } from '../hooks/useTranslation';

function toNumber(v) {
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

export default function MealEditDialog({ visible, initialMeal, onCancel, onSave, colors, mode = 'edit', categories = [], imageStorageFolder = 'meal_photos', onReanalyze, analysisFlow }) {
  const { height: windowHeight } = useWindowDimensions();
  const editorScrollRef = useRef(null);

  const [keyboardFrame, setKeyboardFrame] = useState(null);
  const keyboardOverlap = keyboardFrame?.height > 0
    ? Math.max(0, windowHeight - keyboardFrame.screenY) : 0;
  // iOS can draw the floating accessory above the reported keyboard frame.
  const keyboardInset = keyboardOverlap > 0 ? keyboardOverlap + 52 : 0;

  useEffect(() => {
    if (Platform.OS !== 'ios' || !visible) {
      setKeyboardFrame(null);
      return;
    }
    setKeyboardFrame(Keyboard.metrics() ?? null);
    const update = event => {
      Keyboard.scheduleLayoutAnimation(event);
      setKeyboardFrame(event.endCoordinates);
    };
    const change = Keyboard.addListener('keyboardWillChangeFrame', update);
    const show = Keyboard.addListener('keyboardDidShow', update);
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboardFrame(null));
    return () => { change.remove(); show.remove(); hide.remove(); };
  }, [visible]);

  const t = useTranslation();
  const insets = useSafeAreaInsets();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [name, setName] = useState('');
  const [calories, setCalories] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fat, setFat] = useState('');
  const [weightG, setWeightG] = useState('');
  const [imageUri, setImageUri] = useState(null);
  const [savingImage, setSavingImage] = useState(false);
  const savingImageRef = useRef(false);
  const [showCamera, setShowCamera] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraFlash, setCameraFlash] = useState('off');
  const [capturingPhoto, setCapturingPhoto] = useState(false);

  // Date state for 'add' mode
  const [date, setDate] = useState(new Date());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [categoryId, setCategoryId] = useState(null);
  const [showCategoryPicker, setShowCategoryPicker] = useState(false);

  const nameRef = useRef(null);
  const imagePickerBusyRef = useRef(false);
  const editCameraRef = useRef(null);
  const imageSelectionSessionRef = useRef(0);
  const editorVisibleRef = useRef(visible);
  editorVisibleRef.current = visible;
  const translateY = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    ++imageSelectionSessionRef.current;
    setShowCamera(false);
    setCapturingPhoto(false);
    setShowCategoryPicker(false);
    if (!visible) return;

    setName(String(initialMeal?.name || ''));
    setCalories(String(initialMeal?.calories ?? (mode === 'add' ? '0' : '')));
    setProtein(String(initialMeal?.protein ?? (mode === 'add' ? '0' : '')));
    setCarbs(String(initialMeal?.carbs ?? (mode === 'add' ? '0' : '')));
    setFat(String(initialMeal?.fat ?? (mode === 'add' ? '0' : '')));
    setWeightG(String(initialMeal?.weight_g ?? (mode === 'add' ? '0' : '')));
    setImageUri(initialMeal?.imageUri || null);
    setCategoryId(initialMeal?.categoryId || null);
    setShowDatePicker(false);
    translateY.setValue(0);

    if (initialMeal?.timestamp) {
      const ts = initialMeal.timestamp;
      // Handle Firestore Timestamp (has toDate) or ISO string/number
      const d = ts.toDate ? ts.toDate() : new Date(ts);
      if (!isNaN(d.getTime())) {
        setDate(d);
      } else {
        setDate(new Date());
      }
    } else if (mode === 'add') {
      setDate(new Date()); // Reset to now
    }

    const focusTimeout = setTimeout(() => {
      try {
        if (!analysisFlow) nameRef.current?.focus?.();
      } catch {
        // ignore
      }
    }, 250);

    if (Platform.OS === 'ios') return () => clearTimeout(focusTimeout);

    const onKeyboardShow = (e) => {
      const keyboardHeight = e.endCoordinates.height;
      // Move dialog up by half of keyboard height
      Animated.timing(translateY, {
        toValue: -keyboardHeight / 2,
        duration: 150,
        useNativeDriver: true,
      }).start();
    };

    const onKeyboardHide = () => {
        Animated.timing(translateY, {
        toValue: 0,
        duration: 150,
        useNativeDriver: true,
      }).start();
    };

    const subShow = Keyboard.addListener('keyboardDidShow', onKeyboardShow);
    const subHide = Keyboard.addListener('keyboardDidHide', onKeyboardHide);

    return () => {
      clearTimeout(focusTimeout);
      subShow.remove();
      subHide.remove();
    };
  }, [visible, initialMeal]);

  const parsed = useMemo(() => {
    return {
      name: String(name || '').trim(),
      calories: toNumber(calories),
      protein: toNumber(protein),
      carbs: toNumber(carbs),
      fat: toNumber(fat),
      weight_g: toNumber(weightG),
      timestamp: date.toISOString(),
      imageUri: imageUri,
      categoryId: categoryId || null,
    };
  }, [name, calories, protein, carbs, fat, weightG, date, mode, imageUri, categoryId]);

  const valid =
    parsed.name.length > 0 &&
    parsed.name.length <= 100 &&
    [parsed.calories, parsed.protein, parsed.carbs, parsed.fat, parsed.weight_g].every((n) => Number.isFinite(n));

  const currentColors = colors || {
    bg: '#0B0F14',
    modalBg: '#161B22',
    card: 'rgba(255,255,255,0.06)',
    text: '#FFFFFF',
    muted: 'rgba(255,255,255,0.7)',
    accent: '#2DD4BF',
    border: 'rgba(255,255,255,0.1)',
    elemBg: 'rgba(255,255,255,0.06)',
    elemBorder: 'rgba(255,255,255,0.12)',
  };

  const saveSelectedImage = async (uri) => {
    const folder = `${FileSystem.documentDirectory}${imageStorageFolder}/`;
    await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
    const processed = await manipulateAsync(uri, [{ resize: { width: 800 } }], {
      compress: 0.75,
      format: SaveFormat.JPEG,
    });
    const destination = `${folder}${imageStorageFolder === 'favorite_images' ? 'favorite' : 'meal'}_${Date.now()}.jpg`;
    await FileSystem.moveAsync({ from: processed.uri, to: destination });
    setImageUri(destination);
  };

  const chooseImage = async (source) => {
    if (!editorVisibleRef.current || imagePickerBusyRef.current) return;
    const session = imageSelectionSessionRef.current;
    const isCurrent = () => editorVisibleRef.current && session === imageSelectionSessionRef.current;
    imagePickerBusyRef.current = true;
    try {
      // The editor autofocuses its text input. Dismiss the iOS keyboard before
      // presenting UIImagePickerController on top of the editor modal.
      Keyboard.dismiss();
      if (Platform.OS === 'ios') {
        await new Promise(resolve => setTimeout(resolve, 300));
      }

      if (!isCurrent()) return;
      if (source === 'camera') {
        let permission = cameraPermission;
        if (!permission?.granted) permission = await requestCameraPermission();
        if (!isCurrent()) return;
        if (!permission?.granted) {
          Alert.alert(t.errorTitle || 'Error', t.cameraPermissionMissing || 'Camera permission is required.');
          return;
        }
        setCameraFlash('off');
        setCameraReady(false);
        setShowCamera(true);
        return;
      }

      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!isCurrent()) return;
      if (permission.status !== 'granted') {
        Alert.alert(t.errorTitle || 'Error', t.galleryError || 'Photo library permission is required.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
      if (isCurrent() && !result.canceled && result.assets?.[0]?.uri) await saveSelectedImage(result.assets[0].uri);
    } catch (error) {
      console.error('Meal image selection failed', error);
      Alert.alert(t.errorTitle || 'Error', error?.message || t.galleryError || 'Could not open the camera or photo library.');
    } finally {
      imagePickerBusyRef.current = false;
    }
  };

  const captureEditPhoto = async () => {
    if (!editCameraRef.current || !cameraReady || capturingPhoto) return;
    setCapturingPhoto(true);
    try {
      const photo = await editCameraRef.current.takePictureAsync({ quality: 0.8, shutterSound: false });
      if (!photo?.uri) throw new Error(t.captureError || 'The photo could not be captured.');
      setShowCamera(false);
      await saveSelectedImage(photo.uri);
    } catch (error) {
      Alert.alert(t.errorTitle || 'Error', error?.message || t.captureError || 'The photo could not be saved.');
    } finally {
      setCapturingPhoto(false);
    }
  };

  const removeImage = () => Alert.alert(t.removeMealPhoto, t.removeMealPhotoConfirm, [
    { text: t.cancel, style: 'cancel' },
    { text: t.delete, style: 'destructive', onPress: () => setImageUri(null) },
  ]);

  const saveImageToGallery = async () => {
    if (!imageUri || savingImageRef.current) return;
    savingImageRef.current = true;
    setSavingImage(true);
    let temporaryUri;
    try {
      const MediaLibrary = await import('expo-media-library/legacy');
      // Scoped storage permits adding photos without reading the user's gallery.
      if (Platform.OS === 'ios' || (Platform.OS === 'android' && Number(Platform.Version) < 29)) {
        const permission = await MediaLibrary.requestPermissionsAsync(true, ['photo']);
        if (!permission.granted) { Alert.alert(t.errorTitle, t.saveMealPhotoPermission); return; }
      }
      const photo = await manipulateAsync(imageUri, [], { compress: 1, format: SaveFormat.JPEG });
      temporaryUri = photo.uri;
      await MediaLibrary.saveToLibraryAsync(temporaryUri);
      Alert.alert(t.success, t.saveMealPhotoSuccess);
    } catch (error) {
      Alert.alert(t.errorTitle, t.saveMealPhotoError);
    } finally {
      if (temporaryUri && temporaryUri !== imageUri) await FileSystem.deleteAsync(temporaryUri, { idempotent: true }).catch(() => {});
      savingImageRef.current = false;
      setSavingImage(false);
    }
  };

  const cameraView = (
    <View style={[styles.cameraOverlay, Platform.OS === 'android' ? { flex: 1 } : StyleSheet.absoluteFill]} collapsable={false}>
      <SafeAreaProvider style={{ flex: 1 }}>
            <CameraView
              ref={editCameraRef}
              style={{ flex: 1 }}
              facing="back"
              flash={cameraFlash}
              onCameraReady={() => setCameraReady(true)}
              onMountError={event => {
                setShowCamera(false);
                Alert.alert(t.errorTitle || 'Error', event?.message || t.captureError || 'Could not open the camera.');
              }}
            />
            <SafeAreaView edges={['top', 'left', 'right']} pointerEvents="box-none" style={styles.cameraTopBar}>
            <Pressable
              onPress={() => setShowCamera(false)}
              style={styles.cameraClose}
              accessibilityRole="button"
              accessibilityLabel={t.cancel}
              testID="editor-camera-cancel"
              hitSlop={8}
            >
              <Ionicons name="close" size={26} color="#fff" />
            </Pressable>
            </SafeAreaView>
            <View style={[styles.editCameraControls, { bottom: Math.max(insets.bottom, 20) + 24 }]}>
              <Pressable onPress={() => setCameraFlash(value => value === 'off' ? 'on' : 'off')} style={styles.cameraFlashButton}>
                <Ionicons name={cameraFlash === 'on' ? 'flash' : 'flash-off'} size={22} color="#fff" />
              </Pressable>
              <Pressable
                onPress={captureEditPhoto}
                disabled={capturingPhoto || !cameraReady}
                style={[styles.cameraShutter, (capturingPhoto || !cameraReady) && { opacity: 0.5 }]}
                accessibilityRole="button"
                accessibilityLabel={t.cameraShort || 'Take photo'}
                testID="editor-camera-shutter"
              >
                <View style={styles.cameraShutterInner} />
              </Pressable>
              <View style={styles.cameraControlSpacer} />
            </View>
      </SafeAreaProvider>
          </View>
  );

  const editorActions = (
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" style={({ pressed }) => [styles.btn, { backgroundColor: currentColors.elemBg, borderColor: currentColors.elemBorder, borderWidth: 1 }, pressed && styles.btnPressed]} onPress={onCancel}>
        <Text style={[styles.btnGhostText, { color: currentColors.text }]}>{t.cancel}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={!valid}
        style={({ pressed }) => [styles.btn, { backgroundColor: currentColors.accent }, pressed && styles.btnPressed, !valid && styles.btnDisabled]}
        onPress={() => onSave(parsed)}
      >
        <Text style={[styles.btnPrimaryText, { color: currentColors.onAccent }]}>
          {mode === 'add' ? t.add : t.save}
        </Text>
      </Pressable>
    </View>
  );

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => showCamera ? setShowCamera(false) : onCancel()} statusBarTranslucent={true}>
      <DialogBackdrop style={styles.modalFill}>
        <View style={[styles.backdrop, Platform.OS === 'ios' && { marginBottom: showCamera ? 0 : keyboardInset }]}>
        <DialogSurface as={Animated.View} style={[styles.card, { backgroundColor: currentColors.modalBg || (currentColors.card === 'rgba(255,255,255,0.06)' ? '#161B22' : currentColors.card), borderColor: currentColors.border, transform: [{ translateY }] }]}>
          <ScrollView
            ref={editorScrollRef}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator
            indicatorStyle={['#FFFFFF', '#F3F6FA'].includes(currentColors.text) ? 'white' : 'black'}
            onLayout={() => editorScrollRef.current?.flashScrollIndicators()}
            style={Platform.OS === 'ios' ? styles.editorScroll : undefined}>
            {(imageUri) && (
              <View style={{ marginBottom: 4 }}>
                <Image
                  source={{ uri: imageUri }}
                  style={{ width: '100%', height: 156, paddingRight: 52, borderRadius: 12, backgroundColor: currentColors.elemBg }}
                  resizeMode="contain"
                />
                <View style={styles.photoTools}>
                  <Pressable onPress={removeImage} accessibilityLabel={t.removeMealPhoto} style={styles.photoTool}>
                    <Ionicons name="trash-outline" size={20} color="#FF7B7B" />
                  </Pressable>
                  <Pressable onPress={saveImageToGallery} disabled={savingImage} accessibilityLabel={t.saveMealPhoto}
                    style={[styles.photoTool, savingImage && { opacity: 0.5 }]}>
                    <Ionicons name="download-outline" size={20} color="#FFFFFF" />
                  </Pressable>
                  {onReanalyze && <Pressable onPress={() => { Keyboard.dismiss(); onReanalyze({ ...parsed, imageUri }); }}
                    accessibilityLabel={t.reanalyzeMealPhoto} style={styles.photoTool}>
                    <Ionicons name="sparkles-outline" size={20} color="#FFFFFF" />
                  </Pressable>}
                </View>
              </View>
            )}

            <View style={styles.imageActions}>
              <Pressable onPress={() => chooseImage('camera')} style={[styles.imageButton, { backgroundColor: currentColors.elemBg, borderColor: currentColors.elemBorder }]}>
                <Ionicons name="camera-outline" size={18} color={currentColors.accent} />
                <Text style={{ color: currentColors.text, fontWeight: '700' }}>{t.cameraShort || 'Fotoaparát'}</Text>
              </Pressable>
              <Pressable onPress={() => chooseImage('gallery')} style={[styles.imageButton, { backgroundColor: currentColors.elemBg, borderColor: currentColors.elemBorder }]}>
                <Ionicons name="images-outline" size={18} color={currentColors.accent} />
                <Text style={{ color: currentColors.text, fontWeight: '700' }}>{t.galleryShort || 'Galéria'}</Text>
              </Pressable>
            </View>

            <Text style={[styles.title, { color: currentColors.text }]}>
              {mode === 'add' ? t.addMealTitle : t.editMealTitle}
            </Text>

            {(mode === 'add' || mode === 'edit') && (
              <View style={{ marginBottom: 8 }}>
                <Text style={[styles.label, { color: currentColors.muted, marginBottom: 4 }]}>{t.dateLabel || 'Date & Time'}</Text>

                {(
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Pressable
                      onPress={() => { Keyboard.dismiss(); setShowDatePicker('date'); }}
                      style={[styles.input, { flex: 1, backgroundColor: currentColors.elemBg, borderColor: currentColors.elemBorder, paddingVertical: 8, alignItems: 'center' }]}
                    >
                      <Text style={{ color: currentColors.text, fontWeight: '700' }}>
                        {date.toLocaleDateString()}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => { Keyboard.dismiss(); setShowDatePicker('time'); }}
                      style={[styles.input, { flex: 1, backgroundColor: currentColors.elemBg, borderColor: currentColors.elemBorder, paddingVertical: 8, alignItems: 'center' }]}
                    >
                      <Text style={{ color: currentColors.text, fontWeight: '700' }}>
                        {date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </Text>
                    </Pressable>

                    {Platform.OS === 'android' && !!showDatePicker && (
                      <DateTimePicker
                        value={date}
                        mode={showDatePicker} // 'date' or 'time'
                        display="default"
                        is24Hour={true}
                        onChange={(event, selectedDate) => {
                          setShowDatePicker(false);
                          if (selectedDate) {
                            // Merge existing date/time with selected part
                            const newDate = new Date(date);
                            if (showDatePicker === 'date') {
                              newDate.setFullYear(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate());
                            } else {
                              newDate.setHours(selectedDate.getHours(), selectedDate.getMinutes());
                            }
                            setDate(newDate);
                          }
                        }}
                      />
                    )}
                  </View>
                )}
                {Platform.OS === 'ios' && !!showDatePicker && (
                  <View style={{ backgroundColor: currentColors.elemBg, borderColor: currentColors.elemBorder, borderWidth: 1, borderRadius: 12, marginTop: 8, padding: 8 }}>
                    <DateTimePicker
                      value={date}
                      mode={showDatePicker}
                      display="spinner"
                      themeVariant={['#FFFFFF', '#F3F6FA'].includes(currentColors.text) ? 'dark' : 'light'}
                      textColor={currentColors.text}
                      style={{ width: '100%' }}
                      onChange={(_event, selectedDate) => {
                        if (!selectedDate) return;
                        setDate(previous => {
                          const next = new Date(previous);
                          if (showDatePicker === 'date') {
                            next.setFullYear(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate());
                          } else {
                            next.setHours(selectedDate.getHours(), selectedDate.getMinutes());
                          }
                          return next;
                        });
                      }}
                    />
                    <Pressable onPress={() => setShowDatePicker(false)} style={[styles.btn, { backgroundColor: currentColors.elemBg }]}>
                      <Text style={{ color: currentColors.accent, fontWeight: '700' }}>{t.confirm}</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            )}

            <Text style={[styles.label, { color: currentColors.muted }]}>{t.nameLabel}</Text>
            <TextInput selectTextOnFocus
              returnKeyType={Platform.OS === 'ios' ? 'done' : undefined}
              submitBehavior={Platform.OS === 'ios' ? 'blurAndSubmit' : undefined}
              ref={nameRef}
              value={name}
              onChangeText={setName}
              style={[styles.input, { backgroundColor: currentColors.elemBg, borderColor: currentColors.elemBorder, color: currentColors.text }]}
              placeholder={t.mealNamePlaceholder}
              placeholderTextColor={currentColors.muted}
            />

            <View style={styles.grid}>
              <View style={styles.gridItem}>
                <Text style={[styles.label, { color: currentColors.muted }]}>{t.calories}</Text>
                <TextInput selectTextOnFocus value={calories} onChangeText={setCalories} keyboardType="numeric" inputMode="numeric" style={[styles.input, { backgroundColor: currentColors.elemBg, borderColor: currentColors.elemBorder, color: currentColors.text }]} />
              </View>
              <View style={styles.gridItem}>
                <Text style={[styles.label, { color: currentColors.muted }]}>{t.protein} (g)</Text>
                <TextInput selectTextOnFocus value={protein} onChangeText={setProtein} keyboardType="numeric" inputMode="numeric" style={[styles.input, { backgroundColor: currentColors.elemBg, borderColor: currentColors.elemBorder, color: currentColors.text }]} />
              </View>
              <View style={styles.gridItem}>
                <Text style={[styles.label, { color: currentColors.muted }]}>{t.carbs} (g)</Text>
                <TextInput selectTextOnFocus value={carbs} onChangeText={setCarbs} keyboardType="numeric" inputMode="numeric" style={[styles.input, { backgroundColor: currentColors.elemBg, borderColor: currentColors.elemBorder, color: currentColors.text }]} />
              </View>
              <View style={styles.gridItem}>
                <Text style={[styles.label, { color: currentColors.muted }]}>{t.fat} (g)</Text>
                <TextInput selectTextOnFocus value={fat} onChangeText={setFat} keyboardType="numeric" inputMode="numeric" style={[styles.input, { backgroundColor: currentColors.elemBg, borderColor: currentColors.elemBorder, color: currentColors.text }]} />
              </View>
              <View style={styles.gridItem}>
                <Text style={[styles.label, { color: currentColors.muted }]}>{t.weightLabel} (g)</Text>
                <TextInput selectTextOnFocus value={weightG} onChangeText={setWeightG} keyboardType="numeric" inputMode="numeric" style={[styles.input, { backgroundColor: currentColors.elemBg, borderColor: currentColors.elemBorder, color: currentColors.text }]} />
              </View>
              {categories.length > 0 && (
                <View style={styles.gridItem}>
                  <Text style={[styles.label, { color: currentColors.muted }]}>{t.categoryLabel || 'Kategória'}</Text>
                  <Pressable
                    onPress={() => setShowCategoryPicker(true)}
                    style={[styles.input, { backgroundColor: currentColors.elemBg, borderColor: currentColors.elemBorder, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}
                  >
                    <Text style={{ color: categoryId ? currentColors.text : currentColors.muted, fontWeight: '700', fontSize: 13 }}>
                      {categoryId ? (categories.find(c => c.id === categoryId)?.label || '—') : (t.noCategory || 'Žiadna')}
                    </Text>
                    <Ionicons name="chevron-down" size={14} color={currentColors.muted} />
                  </Pressable>
                </View>
              )}
            </View>

            {Platform.OS !== 'ios' && editorActions}
          </ScrollView>
          {Platform.OS === 'ios' && editorActions}
        </DialogSurface>
        </View>

        {visible && showCamera && (Platform.OS === 'android' ? (
          <Modal visible transparent={false} animationType="slide" hardwareAccelerated onRequestClose={() => setShowCamera(false)}>
            {cameraView}
          </Modal>
        ) : cameraView)}
      </DialogBackdrop>

      {/* Category Picker Modal */}
      {showCategoryPicker && (
        <Modal visible={true} transparent animationType="fade" onRequestClose={() => setShowCategoryPicker(false)}>
          <DialogBackdrop as={Pressable} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 20 }} onPress={() => setShowCategoryPicker(false)}>
            <DialogSurface style={{ backgroundColor: currentColors.modalBg || (currentColors.card === 'rgba(255,255,255,0.06)' ? '#161B22' : currentColors.card), borderRadius: 16, borderWidth: 1, borderColor: currentColors.border, maxHeight: '60%' }}>
              <ScrollView bounces={false}>
                <Pressable
                  style={{ padding: 16, borderBottomWidth: 1, borderBottomColor: currentColors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
                  onPress={() => { setCategoryId(null); setShowCategoryPicker(false); }}
                >
                  <Text style={{ color: !categoryId ? currentColors.accent : currentColors.text, fontWeight: '600', fontSize: 16 }}>{t.noCategory || 'Žiadna kategória'}</Text>
                  {!categoryId && <Ionicons name="checkmark" size={20} color={currentColors.accent} />}
                </Pressable>
                {categories.map(c => (
                  <Pressable
                    key={c.id}
                    style={{ padding: 16, borderBottomWidth: 1, borderBottomColor: currentColors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
                    onPress={() => { setCategoryId(c.id); setShowCategoryPicker(false); }}
                  >
                    <Text style={{ color: categoryId === c.id ? currentColors.accent : currentColors.text, fontWeight: '600', fontSize: 16 }}>{c.label}</Text>
                    {categoryId === c.id && <Ionicons name="checkmark" size={20} color={currentColors.accent} />}
                  </Pressable>
                ))}
              </ScrollView>
            </DialogSurface>
          </DialogBackdrop>
        </Modal>
      )}
      {analysisFlow}
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalFill: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' },
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  editorScroll: { flexGrow: 0, flexShrink: 1 },
  card: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '90%',
    backgroundColor: '#0B0F14',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    gap: 6,
  },
  title: { ...typography.sectionTitle,
    color: 'white',
    marginBottom: 4,
  },
  label: { ...typography.sectionTitle,
    color: 'rgba(255,255,255,0.75)',
    },
  input: {
    width: '100%',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    color: 'white',
    fontWeight: '800',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  photoTools: { position: 'absolute', top: 6, right: 6, gap: 4 },
  photoTool: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.75)', borderRadius: 22, borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' },
  imageActions: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  imageButton: {
    flex: 1,
    minHeight: 42,
    borderWidth: 1,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 7,
  },
  gridItem: {
    width: '48%',
    gap: 2,
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  btn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPrimary: {
    backgroundColor: '#2DD4BF',
  },
  btnPrimaryText: {
    color: '#000',
    fontWeight: '900',
  },
  btnGhost: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  btnGhostText: {
    color: 'rgba(255,255,255,0.85)',
    fontWeight: '800',
  },
  btnPressed: {
    transform: [{ translateY: 1 }, { scale: 0.99 }],
    opacity: 0.96,
  },
  btnDisabled: {
    opacity: 0.4,
  },
  hint: {
    marginTop: 6,
    color: 'rgba(255,255,255,0.55)',
    fontSize: 12,
  },
  cameraOverlay: {
    zIndex: 100,
    elevation: 100,
    backgroundColor: '#000',
  },
  cameraTopBar: {
    position: 'absolute',
    zIndex: 2,
    elevation: 2,
    top: 0,
    left: 0,
    right: 0,
    paddingTop: 12,
    paddingHorizontal: 18,
    alignItems: 'flex-start',
  },
  cameraClose: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  editCameraControls: {
    position: 'absolute',
    zIndex: 2,
    elevation: 2,
    left: 0,
    right: 0,
    paddingHorizontal: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cameraFlashButton: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  cameraShutter: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.28)',
  },
  cameraShutterInner: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#fff',
  },
  cameraControlSpacer: {
    width: 52,
    height: 52,
  },
});
