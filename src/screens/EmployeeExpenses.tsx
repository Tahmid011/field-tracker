import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import type { Profile } from '../types/account';
import type { Category, Expense, ExpenseRequest } from '../types/expense';
import { attendanceDay } from '../services/attendance';
import { decimal, poisha, taka, validDay } from '../services/expenseReport';
import { expenseRequest, pendingExpense, sendExpense, todayTotal } from '../services/expenses';
import { Action, Card, Feedback, Field, FilterChip } from '../ui/controls';
import { colors, type } from '../ui/theme';
import ExpenseList, { CategoryChips, offline, row } from './ExpenseList';

const blank = (day: string) => ({ day, title: '', description: '', merchant: '', amount: '', category: 'Transportation' as Category });
function draft(item: Expense | ExpenseRequest) {
  const { day, title, description, merchant, category } = item;
  return { day, title, description, merchant, category, amount: decimal(item.amountPoisha) };
}

export default function EmployeeExpenses({ profile, toTop }: { profile: Profile; toTop: () => void }) {
  const today = attendanceDay();
  const [input, setInput] = useState(today);
  const [selected, setSelected] = useState(today);
  const [refresh, setRefresh] = useState(0);
  const [total, setTotal] = useState<number | null>();
  const [form, setForm] = useState(() => blank(today));
  const [original, setOriginal] = useState<Expense>();
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState<ExpenseRequest | null>();
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const sending = useRef(false);
  const filter = useMemo(() => ({ start: selected, end: selected || today, category: '' as const,
    employeeUid: profile.uid }), [selected, today, profile.uid]);

  useEffect(() => {
    let live = true;
    setTotal(undefined);
    void todayTotal(profile, today).then(n => { if (live) setTotal(n); }, () => { if (live) setTotal(null); });
    return () => { live = false; };
  }, [profile, today, refresh]);

  useEffect(() => {
    let live = true;
    setLoadError(false);
    void pendingExpense(profile).then(saved => {
      if (!live) return;
      setPending(saved);
      if (saved) { setForm(draft(saved)); setEditing(true); }
    }, () => { if (live) setLoadError(true); });
    return () => { live = false; };
  }, [profile, refresh]);

  function open(item?: Expense) {
    setForm(item ? draft(item) : blank(selected || today));
    setOriginal(item); setEditing(true); setError(''); setSuccess(''); toTop();
  }
  function select(day: string) {
    setSelected(day); setInput(day || today); setRefresh(n => n + 1);
  }
  const correction = !!(original || pending?.version);
  const locked = busy || !!pending;
  async function submit() {
    if (sending.current) return;
    const { day, amount, category, title, description, merchant } = form;
    const amountPoisha = poisha(amount);
    if (!pending && (!validDay(day, today) || !amountPoisha || !title.trim() || !description.trim())) {
      setError('Enter a valid date through today, a positive amount up to ৳99,999,999.99 with at most two decimals, a title and a description.');
      return;
    }
    const request = pending || expenseRequest({ day, amountPoisha, category, title, description, merchant }, original);
    sending.current = true; setBusy(true); setSuccess(''); setError('');
    try {
      await sendExpense(profile, request);
      setSuccess((correction ? 'Correction recorded · ' : 'Expense submitted · ') + taka(request.amountPoisha));
      setPending(null); setEditing(false); setOriginal(undefined); select(day); toTop();
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'functions/aborted' || code === 'functions/already-exists') {
        setPending(null); setEditing(false); setOriginal(undefined); select(day);
        setError('This record changed. Review its latest version before making another correction.');
      } else if (code === 'functions/invalid-argument') {
        setPending(null); setError('The server rejected these fields. Check the date, amount and text.');
      } else {
        setPending(request);
        setError('Could not confirm submission. Reconnect with the same account and retry safely.');
      }
    } finally { setBusy(false); sending.current = false; }
  }

  return <>
    <Card style={{ backgroundColor: colors.tint }}>
      <Text style={type.label}>Submitted today · {today} · Dhaka</Text>
      {total === null ? <Feedback tone="error">{offline}</Feedback> : total === undefined
        ? <Feedback tone="loading">Checking today’s total…</Feedback>
        : <Text style={[type.title, { color: colors.primary }]}>{taka(total)}</Text>}
      {loadError ? <><Feedback tone="error">Could not check for unfinished submissions.</Feedback>
        <Action label="Retry" onPress={() => setRefresh(n => n + 1)} /></> : pending === undefined
        ? <Feedback tone="loading">Checking submissions…</Feedback>
        : !editing && <Action label="Add expense" icon="plus" onPress={() => open()} />}
      {!!success && <Feedback tone="success">{success}</Feedback>}
      {!editing && !!error && <Feedback tone="error">{error}</Feedback>}
    </Card>
    {editing && <Card>
      <Text style={type.heading}>{correction ? 'Correct expense' : 'New expense'}</Text>
      {correction && <Feedback>Every correction keeps the original submission and all prior versions.</Feedback>}
      {pending && <Feedback>Awaiting confirmation. Retry this exact submission before starting another.</Feedback>}
      <Field label="Expense date · Dhaka" icon="calendar" value={form.day} placeholder="YYYY-MM-DD" maxLength={10}
        editable={!locked} onChangeText={day => setForm({ ...form, day })} />
      <Text style={type.label}>Category</Text>
      <View style={row}><CategoryChips selected={form.category} disabled={locked} choose={category => setForm({ ...form, category })} /></View>
      <Field label="Amount · BDT (৳)" value={form.amount} placeholder="0.00" keyboardType="decimal-pad"
        editable={!locked} onChangeText={amount => setForm({ ...form, amount })} />
      <Field label="Title / purpose" value={form.title} maxLength={120} editable={!locked} onChangeText={title => setForm({ ...form, title })} />
      <Field label="Detailed description" value={form.description} multiline maxLength={1000} editable={!locked}
        onChangeText={description => setForm({ ...form, description })} />
      <Field label="Merchant / vendor (optional)" value={form.merchant} maxLength={120} editable={!locked}
        onChangeText={merchant => setForm({ ...form, merchant })} />
      {!!error && <Feedback tone="error">{error}</Feedback>}
      {busy && <Feedback tone="loading">Waiting for server confirmation…</Feedback>}
      <Action label={pending ? 'Retry submission' : correction ? 'Submit correction' : 'Submit expense'}
        disabled={busy} onPress={() => void submit()} />
      {!locked && <Action secondary label="Cancel" onPress={() => { setEditing(false); setError(''); }} />}
    </Card>}
    <Card>
      <Text style={type.heading}>My expenses</Text>
      <View style={row}>
        <FilterChip label="Today" selected={selected === today} disabled={busy} onPress={() => select(today)} />
        <FilterChip label="Recent history" selected={!selected} disabled={busy} onPress={() => select('')} />
      </View>
      <Field label="View a day · Dhaka" icon="calendar" value={input} placeholder="YYYY-MM-DD" maxLength={10} onChangeText={setInput} />
      <Action secondary label="Show day" disabled={busy || !validDay(input, today)} onPress={() => select(input)} />
    </Card>
    <Text style={type.label}>{selected || 'Recent history · newest dates first'}</Text>
    <ExpenseList key={refresh} profile={profile} filter={filter} correct={!editing && pending === null && !loadError ? open : undefined} />
  </>;
}
