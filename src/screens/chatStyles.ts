import { StyleSheet } from 'react-native';

export const chatStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f2f5fa' },
  content: { padding: 16, gap: 12, paddingBottom: 28 },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, padding: 14, gap: 8 },
  heading: { color: '#0e1932', fontSize: 22, fontWeight: '800' },
  title: { color: '#0e1932', fontSize: 16, fontWeight: '800' },
  text: { color: '#27364b', fontSize: 14, lineHeight: 20 },
  muted: { color: '#526480', fontSize: 13, lineHeight: 18 },
  error: { color: '#a4262c', fontSize: 13, lineHeight: 18 },
  input: { backgroundColor: '#fff', color: '#1b2b41', borderColor: '#cbd5e1', borderWidth: 1, borderRadius: 8, padding: 10 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  divider: { borderBottomWidth: 1, borderColor: '#e2e8f0', paddingBottom: 9, marginBottom: 2 },
  badge: { color: '#1745a4', backgroundColor: '#e0ebff', fontWeight: '800', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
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
