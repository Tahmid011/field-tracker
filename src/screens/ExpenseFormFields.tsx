import React, { useState } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';
import { entryCategories, transportTypes } from '../types/expense';
import { stayNights, switchCategory, type ExpenseForm } from '../services/expenseForm';
import { Detail, Field, Icon } from '../ui/controls';
import { colors, radius, space, type } from '../ui/theme';
import { CategoryChips, row } from './ExpenseList';

export default function ExpenseFormFields({ form, change, locked }: {
  form: ExpenseForm; change: (next: ExpenseForm) => void; locked: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const stay = !form.legacy && form.category === 'Accommodation';
  const route = !form.legacy && form.category === 'Transportation';
  const nights = stay ? stayNights(form.checkIn, form.checkOut) : 0;
  function field(key: 'day' | 'from' | 'to' | 'title' | 'location' | 'checkIn' | 'checkOut' | 'merchant', label: string) {
    const date = key === 'day' || key === 'checkIn' || key === 'checkOut';
    return <Field key={key} label={label} value={form[key]} editable={!locked}
      icon={date ? 'calendar' : undefined} placeholder={date ? 'YYYY-MM-DD' : undefined}
      maxLength={date ? 10 : key === 'from' || key === 'to' ? 58 : 120}
      onChangeText={text => change({ ...form, [key]: text })} />;
  }
  return <>
    <Text style={type.label}>Category</Text>
    <View style={row}><CategoryChips selected={form.category} disabled={locked}
      options={form.legacy ? undefined : entryCategories}
      choose={category => { setExpanded(false); change(switchCategory(form, category)); }} /></View>
    {field('day', 'Expense date · Dhaka')}
    {route ? <>
      {field('from', 'From')}
      {field('to', 'To')}
      <Text style={type.label}>Transport type</Text>
      <View style={{ borderWidth: 1, borderColor: expanded ? colors.primary : colors.border, borderRadius: radius.md }}>
        <Pressable accessibilityRole="button" accessibilityLabel={'Transport type · ' + (form.transportType || 'Select')}
          accessibilityState={{ disabled: locked, expanded }} disabled={locked}
          onPress={() => { Keyboard.dismiss(); setExpanded(!expanded); }}
          style={{ flexDirection: 'row', alignItems: 'center', padding: space.md, minHeight: 50 }}>
          <Text style={[form.transportType ? type.label : type.body, { flex: 1 }]}>{form.transportType || 'Select transport type'}</Text>
          <View style={{ transform: [{ rotate: expanded ? '270deg' : '90deg' }] }}><Icon name="chevron" size={18} /></View>
        </Pressable>
        {expanded && !locked && transportTypes.map(transportType => {
          const selected = transportType === form.transportType;
          return <Pressable key={transportType} accessibilityRole="button" accessibilityState={{ selected }}
            style={{ minHeight: 48, padding: space.md, borderTopWidth: 1, borderColor: colors.border,
              backgroundColor: selected ? colors.tint : colors.card }}
            onPress={() => { change({ ...form, transportType }); setExpanded(false); }}>
            <Text style={selected ? type.link : type.body}>{transportType}</Text>
          </Pressable>;
        })}
      </View>
    </> : stay ? <>
      {field('title', 'Hotel or accommodation name')}
      {field('location', 'Location')}
      {field('checkIn', 'Check-in date')}
      {field('checkOut', 'Check-out date')}
      <Detail label="Total nights" value={nights ? String(nights) : '—'} />
      {!nights && form.checkIn.length === 10 && form.checkOut.length === 10 &&
        <Text accessibilityRole="alert" style={type.error}>Enter valid dates with check-out after check-in.</Text>}
    </> : field('title', form.legacy ? 'Title / purpose' : 'Expense title')}
    <Field label={stay ? 'Total amount · BDT (৳)' : 'Amount · BDT (৳)'} value={form.amount} placeholder="0.00"
      keyboardType="decimal-pad" editable={!locked} onChangeText={amount => change({ ...form, amount })} />
    <Field label="Description" value={form.description} multiline maxLength={1000} editable={!locked}
      style={{ maxHeight: 140 }} onChangeText={description => change({ ...form, description })} />
    {form.legacy && field('merchant', 'Merchant / vendor (optional)')}
  </>;
}
