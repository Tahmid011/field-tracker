import { StyleSheet } from 'react-native';

export const colors = {
  primary: '#C2410C', accent: '#EA580C', tint: '#FFF7ED', pressed: '#9A3412',
  text: '#1F2937', muted: '#526073', canvas: '#F9FAFB', card: '#FFFFFF', border: '#E5E7EB',
  green: '#087349', greenTint: '#E7F7EF', red: '#B42318', redTint: '#FEF3F2',
};
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24 };
export const radius = { sm: 10, md: 14, lg: 20, pill: 100 };
export const type = StyleSheet.create({
  title: { fontSize: 26, fontWeight: '800', letterSpacing: -0.6, color: colors.text },
  heading: { fontSize: 18, fontWeight: '700', letterSpacing: -0.25, color: colors.text },
  label: { fontSize: 14, fontWeight: '600', color: colors.text },
  body: { fontSize: 14, lineHeight: 21, color: colors.muted },
  caption: { fontSize: 13, lineHeight: 18, color: colors.muted },
  link: { fontSize: 14, fontWeight: '700', color: colors.primary },
  error: { fontSize: 14, lineHeight: 20, color: colors.red },
});
