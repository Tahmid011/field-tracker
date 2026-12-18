import { StyleSheet } from 'react-native';

import { colors, radius, space, type } from '../ui/theme';

export const chatStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.lg, gap: space.md, paddingBottom: 32 },
  card: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space.lg, gap: space.md },
  heading: type.title,
  title: { ...type.heading, fontSize: 16, flexShrink: 1 },
  text: { ...type.body, color: colors.text },
  muted: type.caption,
  error: type.error,
  input: { backgroundColor: colors.canvas, color: colors.text, borderColor: colors.border, borderWidth: 1,
    borderRadius: radius.lg, paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 48, fontSize: 16 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  grow: { flex: 1, gap: space.xs },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  divider: { borderTopWidth: 1, borderColor: colors.border, paddingTop: space.md, gap: space.sm },
  badge: { color: colors.card, backgroundColor: colors.primary, fontWeight: '700', textAlign: 'center',
    minWidth: 24, lineHeight: 24, paddingHorizontal: space.sm, borderRadius: radius.pill, overflow: 'hidden' },
  avatar: { width: 46, height: 46, borderRadius: radius.pill, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' },
  group: { borderRadius: radius.md, backgroundColor: colors.primary },
  tool: { minHeight: 48, minWidth: 48, paddingHorizontal: space.sm, borderRadius: radius.md,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs },
  player: { width: 238, maxWidth: '100%' },
  track: { height: 6, backgroundColor: colors.border, borderRadius: radius.pill, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.accent },
});

export const chatTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' });

export function chatError(failure: unknown) {
  const error = failure as { code?: string; message?: string } | null;
  if (error?.code === 'unavailable' || error?.code === 'functions/unavailable' || error?.code === 'functions/deadline-exceeded') {
    return 'Could not reach chat. Check your connection and try again.';
  }
  if (error?.code === 'permission-denied' || error?.code === 'functions/permission-denied') {
    return 'Your access changed or this action is unavailable to your role.';
  }
  return error?.message || 'Chat could not complete the action. Try again.';
}
