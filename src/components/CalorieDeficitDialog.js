import React, { useState } from 'react';
import { Modal, KeyboardAvoidingView, Platform, ScrollView, Pressable, Switch, Text, TextInput, View } from 'react-native';
import DialogSurface, { DialogBackdrop } from './DialogSurface';
import { useSettings } from '../state/SettingsContext';
import { useTranslation } from '../hooks/useTranslation';
import { calorieDeficitEquivalent } from '../utils/dailyCalorieGoal';

export default function CalorieDeficitDialog({ colors, onClose }) {
  const t = useTranslation();
  const { calorieDeficit, subtractCalorieDeficit, saveCalorieDeficit, baseDailyGoal } = useSettings();
  const [draft, setDraft] = useState(String(calorieDeficit));
  const [subtract, setSubtract] = useState(subtractCalorieDeficit);
  const amount = /^\d+$/.test(draft.trim()) ? Number(draft.trim()) : NaN;
  const valid = Number.isSafeInteger(amount) && amount >= 0 && amount <= 10000;
  const apply = subtract;
  const tooLarge = apply && valid && amount >= baseDailyGoal;
  const result = valid ? calorieDeficitEquivalent(amount) : null;
  const text = { color: colors.text };
  return <Modal transparent animationType="fade" onRequestClose={onClose}>
    <DialogBackdrop as={KeyboardAvoidingView} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, justifyContent: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.55)' }}>
      <DialogSurface style={{ width: '100%', maxWidth: 480, alignSelf: 'center', maxHeight: '90%', borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.modalBg, overflow: 'hidden' }}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, gap: 16 }}>
          <Text accessibilityRole="header" style={[text, { fontSize: 20, fontWeight: '700' }]}>{t.deficitCalculator}</Text>
          <Text style={text}>{t.deficitDailyInput}</Text>
          <TextInput accessibilityLabel={t.deficitDailyInput} value={draft} onChangeText={setDraft} keyboardType="number-pad" selectTextOnFocus maxLength={5} style={[text, { fontSize: 18, padding: 12, borderWidth: 1, borderColor: colors.elemBorder, backgroundColor: colors.elemBg, borderRadius: 10 }]} />
          {!valid && <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{t.deficitInvalid}</Text>}
          {result && <View style={{ gap: 12 }}>
            {['daily', 'weekly', 'monthly'].map(period => <View key={period} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
              <Text style={[text, { flex: 1 }]}>{t[`deficit_${period}`]}</Text>
              <Text style={[text, { fontWeight: '700' }]}>{result[period].toLocaleString(undefined, { maximumFractionDigits: 1 })} g</Text>
            </View>)}
          </View>}
          <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 17 }}>{t.deficitExplanation}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text style={[text, { flex: 1, fontWeight: '600' }]}>{t.deficitSubtract}</Text>
            <Switch accessibilityLabel={t.deficitSubtract} accessibilityState={{ checked: apply }} value={apply} onValueChange={setSubtract} trackColor={{ true: colors.accent, false: colors.border }} />
          </View>
          {apply && valid && !tooLarge && <Text style={text}>{t.dailyGoalLabel}: {baseDailyGoal.toLocaleString()} − {amount.toLocaleString()} = {(baseDailyGoal - amount).toLocaleString()} kcal</Text>}
          {tooLarge && <Text style={{ color: colors.danger }}>{t.deficitTooLarge}</Text>}
          <View style={{ flexDirection: 'row', gap: 12 }}>
            {[{ label: t.cancel, action: onClose }, { label: t.save, action: () => { saveCalorieDeficit(amount, apply); onClose(); }, primary: true }].map(button => <Pressable key={button.label} accessibilityRole="button" disabled={button.primary && (!valid || tooLarge)} onPress={button.action} style={{ flex: 1, minHeight: 46, justifyContent: 'center', alignItems: 'center', borderRadius: 10, borderWidth: 1, borderColor: colors.elemBorder, backgroundColor: button.primary ? colors.accent : colors.elemBg, opacity: button.primary && (!valid || tooLarge) ? 0.4 : 1 }}>
              <Text style={{ color: button.primary ? colors.onAccent : colors.text, fontWeight: '700' }}>{button.label}</Text>
            </Pressable>)}
          </View>
        </ScrollView>
      </DialogSurface>
    </DialogBackdrop>
  </Modal>;
}
