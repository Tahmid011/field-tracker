import React, { useState } from 'react';
import {
  Image, Pressable, StyleSheet, Text, TextInput, View,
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

export function Badge({ label, success = false }: { label: string; success?: boolean }) {
  return <View style={[styles.badge, success && { backgroundColor: colors.greenTint }]}>
    <Text style={[styles.badgeText, success && { color: colors.green }]}>{label}</Text>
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

export function Field({ label, icon, ...input }: TextInputProps & { label: string; icon: IconName }) {
  const [focused, setFocused] = useState(false);
  return <View style={{ gap: space.sm }}>
    <Text style={type.label}>{label}</Text>
    <View style={[styles.inputRow, focused && { borderColor: colors.primary }]}>
      <Icon name={icon} color={focused ? colors.primary : colors.muted} size={20} />
      <TextInput {...input} style={styles.input} accessibilityLabel={label} autoCapitalize="none" autoCorrect={false}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        selectionColor={colors.primary} placeholderTextColor={colors.muted} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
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
