import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon, type IconName } from '../ui/controls';
import { colors, type } from '../ui/theme';
import type { Coworker } from '../types/chat';
import { chatStyles as styles } from './chatStyles';

export function Avatar({ name, group }: { name: string; group?: boolean }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase();
  return <View accessible={false} style={[styles.avatar, group && styles.group]}>
    {group ? <Icon name="team" color={colors.card} /> : <Text style={type.link}>{initials}</Text>}
  </View>;
}

export function Tool({ title, icon, compact, danger, filled, disabled, onPress }: {
  title: string; icon?: IconName; compact?: boolean; danger?: boolean; filled?: boolean; disabled?: boolean; onPress: () => void;
}) {
  const color = disabled ? colors.muted : filled ? colors.card : danger ? colors.red : colors.primary;
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!disabled }}
    disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.tool, {
      backgroundColor: disabled ? colors.border : filled ? colors.primary : danger ? colors.redTint : colors.tint,
      opacity: pressed ? 0.75 : 1,
    }]}>
    {icon && <Icon name={icon} color={color} size={20} />}
    {!compact && <Text style={[type.link, { color, flexShrink: 1, textAlign: 'center' }]}>{title}</Text>}
  </Pressable>;
}

export function Contact({ person, add, disabled, onPress }: {
  person: Coworker; add?: boolean; disabled: boolean; onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.line, { opacity: pressed || disabled ? 0.6 : 1, minHeight: 52 }]}>
    <Avatar name={person.displayName} />
    <View style={styles.grow}>
      <Text style={styles.title}>{person.displayName}</Text>
      {!!person.employeeId && <Text style={type.caption}>{person.employeeId}</Text>}
    </View>
    {add && <Text style={type.link}>Add</Text>}
    <Icon name={add ? 'plus' : 'chat'} size={20} />
  </Pressable>;
}

export function Progress({ value, label }: { value: number; label: string }) {
  const percent = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return <View style={styles.track} accessibilityRole="progressbar" accessibilityLabel={label}
    accessibilityValue={{ min: 0, now: percent, max: 100 }}>
    <View style={[styles.fill, { width: `${percent}%` }]} />
  </View>;
}
