import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Text, View } from 'react-native';
import type { Profile } from '../types/account';
import type { Expense, ExpenseRequest } from '../types/expense';
import { attendanceDay } from '../services/attendance';
import { taka, validDay } from '../services/expenseReport';
import { blankExpense, buildExpense, editExpense, reviewPending } from '../services/expenseForm';
import { expenseRequest, pendingExpense, sendExpense, todayTotal } from '../services/expenses';
import { Action, Card, Feedback, Field, FilterChip } from '../ui/controls';
import { colors, type } from '../ui/theme';
import ExpenseList, { offline, row } from './ExpenseList';
import ExpenseFormFields from './ExpenseFormFields';

export default function EmployeeExpenses({ profile, toTop }: { profile: Profile; toTop: () => void }) {
  const today = attendanceDay();
  const [input, setInput] = useState(today);
  const [selected, setSelected] = useState(today);
  const [refresh, setRefresh] = useState(0);
  const [total, setTotal] = useState<number | null>();
  const [form, setForm] = useState(() => blankExpense(today));
  const [original, setOriginal] = useState<Expense>();
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState<ExpenseRequest | null>();
  const [reviewing, setReviewing] = useState(false);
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
    if (reviewing) return;
    let live = true;
    setLoadError(false);
    void pendingExpense(profile).then(saved => {
      if (!live) return;
      setPending(saved);
      if (saved) { setForm(editExpense(saved)); setReviewing(false); setEditing(true); }
    }, () => { if (live) setLoadError(true); });
    return () => { live = false; };
  }, [profile, refresh, reviewing]);

  function open(item?: Expense) {
    setForm(item ? editExpense(item) : blankExpense(selected || today));
    setOriginal(item); setEditing(true); setError(''); setSuccess(''); toTop();
  }
  function select(day: string) {
    setSelected(day); setInput(day || today); setRefresh(n => n + 1);
  }
  const correction = !!(original || pending?.version);
  const retry = !!pending && !reviewing;
  const locked = busy || retry;
  async function submit() {
    if (sending.current) return;
    Keyboard.dismiss();
    let request = pending;
    if (!request || reviewing) {
      const result = buildExpense(form, today);
      if ('error' in result) { setError(result.error); return; }
      request = pending ? { ...result.fields, id: pending.id, requestId: pending.requestId, version: pending.version }
        : expenseRequest(result.fields, original);
    }
    const { day } = request;
    sending.current = true; setBusy(true); setSuccess(''); setError('');
    try {
      await sendExpense(profile, request);
      setReviewing(false);
      setSuccess((correction ? 'Correction recorded · ' : 'Expense submitted · ') + taka(request.amountPoisha));
      setPending(null); setEditing(false); setOriginal(undefined); select(day); toTop();
    } catch (e) {
      const { code, details } = e as { code?: string; details?: { reason?: string } };
      setReviewing(false);
      if (code === 'functions/failed-precondition' && details?.reason === 'expense-form-required' &&
          !request.version && !request.details) {
        setForm(reviewPending(request)); setReviewing(true); toTop();
      } else if (code === 'functions/aborted' || code === 'functions/already-exists') {
        setPending(null); setEditing(false); setOriginal(undefined); select(day);
        setError('This record changed. Review its latest version before making another correction.');
      } else if (code === 'functions/invalid-argument') {
        setPending(null);
        if (request.version && !original) {
          setEditing(false); select(day);
          setError('Correction rejected. Reopen the saved expense to correct it.');
        } else setError('The server rejected these fields. Check the dates, amount and category details.');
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
      {retry && <Feedback>Awaiting confirmation. Retry this exact submission before starting another.</Feedback>}
      {reviewing && pending && <>
        <Feedback>This older submission was never recorded. Review the category and complete the new fields before submitting.</Feedback>
        <Text style={type.caption}>Original · {pending.category} · {pending.title}{pending.merchant && ' · ' + pending.merchant}</Text>
      </>}
      <ExpenseFormFields form={form} locked={locked} change={next => { setForm(next); setError(''); }} />
      {!!error && <Feedback tone="error">{error}</Feedback>}
      {busy && <Feedback tone="loading">Waiting for server confirmation…</Feedback>}
      <Action label={retry ? 'Retry submission' : correction ? 'Submit correction' : 'Submit expense'}
        disabled={busy} onPress={() => void submit()} />
      {!locked && !pending && <Action secondary label="Cancel" onPress={() => { setEditing(false); setError(''); }} />}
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
