import React, { useState } from 'react';
import {
  ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View,
  type StyleProp, type TextInputProps, type ViewStyle,
} from 'react-native';
import { colors, radius, space, type } from './theme';

const icons = {
  home: require('../../assets/ui/home.png'),
  clock: require('../../assets/ui/clock.png'),
  store: require('../../assets/ui/store.png'),
  chat: require('../../assets/ui/chat.png'),
  notice: require('../../assets/ui/notice.png'),
  bell: require('../../assets/ui/bell.png'),
  logout: require('../../assets/ui/logout.png'),
  team: require('../../assets/ui/team.png'),
  pin: require('../../assets/ui/pin.png'),
  more: require('../../assets/ui/more.png'),
  gps: require('../../assets/ui/gps.png'),
  mail: require('../../assets/ui/mail.png'),
  lock: require('../../assets/ui/lock.png'),
  arrow: require('../../assets/ui/arrow.png'),
  calendar: require('../../assets/ui/calendar.png'),
  check: require('../../assets/ui/check.png'),
  search: require('../../assets/ui/search.png'),
  plus: require('../../assets/ui/plus.png'),
  edit: require('../../assets/ui/edit.png'),
  chevron: require('../../assets/ui/chevron.png'),
  camera: require('../../assets/ui/camera.png'),
  photo: require('../../assets/ui/photo.png'),
};
export type IconName = keyof typeof icons;

export function Icon({ name, size = 22, color = colors.primary }: { name: IconName; size?: number; color?: string }) {
  return <Image source={icons[name]} accessible={false} style={{ width: size, height: size, tintColor: color }} />;
}

export function Brand() {
  return <View style={styles.brand}>
    <View style={styles.mark}><Icon name="pin" size={26} color={colors.card} /></View>
    <Text style={styles.wordmark}>Field<Text style={{ color: colors.primary }}>Track</Text></Text>
  </View>;
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Badge({ label, success, neutral, danger }: {
  label: string; success?: boolean; neutral?: boolean; danger?: boolean;
}) {
  const backgroundColor = danger ? colors.redTint : neutral ? colors.canvas : success ? colors.greenTint : colors.tint;
  const color = danger ? colors.red : neutral ? colors.muted : success ? colors.green : colors.primary;
  return <View style={[styles.badge, { backgroundColor }]}>
    <Text style={[styles.badgeText, { color }]}>{label}</Text>
  </View>;
}

export function Feedback({ children, tone = 'info' }: {
  children: string; tone?: 'loading' | 'error' | 'success' | 'info';
}) {
  const error = tone === 'error';
  const success = tone === 'success';
  return <View style={[styles.feedback, error && { backgroundColor: colors.redTint }, success && { backgroundColor: colors.greenTint }]}>
    {tone === 'loading' && <ActivityIndicator color={colors.primary} />}
    {success && <Icon name="check" size={18} color={colors.green} />}
    <Text accessibilityRole={error ? 'alert' : undefined} accessibilityLiveRegion="polite"
      style={[type.body, { flex: 1 }, error && type.error, success && { color: colors.green }]}>{children}</Text>
  </View>;
}

export function FilterChip({ label, selected, onPress, disabled = false }: {
  label: string; selected: boolean; onPress: () => void; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress}
    style={[styles.chip, selected && { backgroundColor: colors.tint, borderColor: colors.primary }]}>
    <Text style={selected ? type.link : type.label}>{label}</Text>
  </Pressable>;
}

export function Person({ name, employeeId, children }: { name: string; employeeId?: string | null; children?: React.ReactNode }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  return <View style={styles.person}>
    <View style={styles.avatar}><Text style={type.link}>{initials}</Text></View>
    <View style={{ flex: 1 }}>
      <Text style={type.heading}>{name}</Text>
      <Text style={type.caption}>{employeeId ? `ID · ${employeeId}` : 'ID unavailable'}</Text>
    </View>
    {children}
  </View>;
}

export function Detail({ label, value }: { label: string; value: string }) {
  return <View style={styles.detail}>
    <Text style={type.caption}>{label}</Text>
    <Text selectable style={styles.value}>{value}</Text>
  </View>;
}

export function Action({ label, icon, onPress, disabled, secondary }: {
  label: string; icon?: IconName; onPress: () => void; disabled?: boolean; secondary?: boolean;
}) {
  const color = disabled ? colors.muted : secondary ? colors.primary : colors.card;
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [
      styles.action, secondary && styles.secondary, pressed && { backgroundColor: secondary ? '#FFEDD5' : colors.pressed },
      disabled && { backgroundColor: colors.border, borderColor: colors.border },
    ]}>
    {icon && <Icon name={icon} color={color} size={20} />}
    <Text style={[styles.actionText, { color }]}>{label}</Text>
  </Pressable>;
}

export function Field({ label, icon, ...input }: TextInputProps & { label: string; icon?: IconName }) {
  const [focused, setFocused] = useState(false);
  return <View style={{ gap: space.sm }}>
    <Text style={type.label}>{label}</Text>
    <View style={[styles.inputRow, focused && { borderColor: colors.primary }]}>
      {icon && <Icon name={icon} color={focused ? colors.primary : colors.muted} size={20} />}
      <TextInput accessibilityLabel={label} autoCapitalize="none" autoCorrect={false} {...input}
        style={[styles.input, input.multiline && styles.multiline, input.editable === false && { color: colors.muted }, input.style]}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        selectionColor={colors.primary} placeholderTextColor={colors.muted} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  feedback: { flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: colors.tint,
    borderRadius: radius.sm, padding: space.md },
  person: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  avatar: { width: 42, height: 42, borderRadius: radius.pill, backgroundColor: colors.tint,
    justifyContent: 'center', alignItems: 'center' },
  chip: { minHeight: 48, paddingHorizontal: space.md, justifyContent: 'center', borderWidth: 1,
    backgroundColor: colors.card, borderColor: colors.border, borderRadius: radius.pill },
  detail: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: space.md },
  value: { ...type.label, flexShrink: 1, textAlign: 'right' },
  multiline: { minHeight: 88, paddingVertical: space.md, textAlignVertical: 'top' },
  brand: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  mark: { backgroundColor: colors.primary, width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  wordmark: { color: colors.text, fontSize: 23, fontWeight: '900', letterSpacing: -0.8 },
  card: { padding: space.lg, gap: space.md, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border,
    borderRadius: radius.lg, boxShadow: '0 2px 5px rgba(31, 41, 55, 0.04)' },
  badge: { borderRadius: radius.pill, backgroundColor: colors.tint, paddingHorizontal: 10, paddingVertical: space.xs },
  badgeText: { color: colors.primary, fontSize: 12, fontWeight: '700' },
  action: { minHeight: 50, paddingVertical: space.md, paddingHorizontal: space.lg, flexDirection: 'row', gap: space.sm,
    justifyContent: 'center', alignItems: 'center', borderRadius: radius.md, backgroundColor: colors.primary },
  actionText: { fontSize: 16, fontWeight: '700', flexShrink: 1, textAlign: 'center' },
  secondary: { backgroundColor: colors.tint, borderWidth: 1, borderColor: '#FED7AA' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md,
    borderRadius: radius.md, borderWidth: 1.5, borderColor: '#9CA3AF', backgroundColor: colors.card },
  input: { flex: 1, minHeight: 50, fontSize: 16, paddingHorizontal: 0, color: colors.text },
});
