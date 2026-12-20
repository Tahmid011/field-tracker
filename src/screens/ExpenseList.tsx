import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { Profile } from '../types/account';
import { categories, type Expense, type ExpenseFilter } from '../types/expense';
import { timestamp } from '../services/attendanceReport';
import { accumulate, newSummary, taka, type ExpenseSummary } from '../services/expenseReport';
import { expenseHistory, expensePage, type Cursor } from '../services/expenses';
import { Action, Badge, Card, Detail, Feedback, FilterChip } from '../ui/controls';
import { colors, space, type } from '../ui/theme';

export const row = { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm } as const;
export const offline = 'Could not load confirmed expenses. Check your connection and account access, then retry.';

export function CategoryChips({ selected, choose, disabled }: {
  selected: string; choose: (value: Expense['category']) => void; disabled?: boolean;
}) {
  return <>{categories.map(value => <FilterChip key={value} label={value} selected={selected === value}
    disabled={disabled} onPress={() => choose(value)} />)}</>;
}

function Summary({ summary }: { summary: ExpenseSummary }) {
  const [group, setGroup] = useState('Category');
  const [shown, setShown] = useState(10);
  const entries = group === 'Employee'
    ? Array.from(summary.employees, ([uid, person]) => [person.name + ' · ' + person.id, person, uid] as const)
    : Array.from(group === 'Category' ? summary.categories : summary.days, ([label, total]) => [label, total, label] as const);
  return <Card style={{ backgroundColor: colors.tint }}>
    <Text style={type.label}>Total submitted · {summary.count} entries</Text>
    <Text style={[type.title, { color: colors.primary }]}>{taka(summary.amount)}</Text>
    <View style={row}>{['Category', 'Employee', 'Day'].map(label =>
      <FilterChip key={label} selected={label === group} label={label} onPress={() => { setGroup(label); setShown(10); }} />)}</View>
    {entries.slice(0, shown).map(([label, total, key]) =>
      <Detail key={key} label={label} value={taka(total.amount) + ' · ' + total.count} />)}
    {entries.length > shown && <Action secondary label="Show more totals" onPress={() => setShown(n => n + 20)} />}
  </Card>;
}

function Details({ item }: { item: Expense }) {
  return <>
    <Text style={type.link}>{item.day} · {item.category} · {taka(item.amountPoisha)}</Text>
    <Text style={type.heading}>{item.title}</Text>
    <Text style={type.body}>{item.description}</Text>
    {!!item.merchant && <Text style={type.body}>Vendor · {item.merchant}</Text>}
    <Text style={type.caption}>Version {item.version} · {timestamp(item.updatedAt).text} Dhaka</Text>
  </>;
}

function RecordCard({ profile, item, correct }: { profile: Profile; item: Expense; correct?: (item: Expense) => void }) {
  const [history, setHistory] = useState<Expense[]>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  async function view() {
    if (history) { setHistory(undefined); return; }
    setLoading(true); setError(false);
    try { setHistory(await expenseHistory(profile, item)); }
    catch { setError(true); }
    finally { setLoading(false); }
  }
  return <Card>
    {profile.role === 'admin' && <Text style={type.label}>{item.employeeName} · {item.employeeId || item.employeeUid}</Text>}
    <Details item={item} />
    <Text style={type.caption}>Submitted {timestamp(item.createdAt).text} Dhaka</Text>
    <Text selectable style={type.caption}>Ref · {item.id}</Text>
    {item.version > 1 && <>
      <Badge label="Corrected" />
      <Action secondary disabled={loading} label={loading ? 'Loading history…' : history ? 'Hide history' : 'View correction history'}
        onPress={() => void view()} />
      {error && <Feedback tone="error">{offline}</Feedback>}
      {history?.map(version => <View key={version.version} style={{ gap: space.xs, backgroundColor: colors.tint, padding: space.md }}>
        <Details item={version} />
      </View>)}
    </>}
    {correct && <Action secondary label="Correct expense" icon="edit" onPress={() => correct(item)} />}
  </Card>;
}

export default function ExpenseList({ profile, filter, correct }: {
  profile: Profile; filter: ExpenseFilter; correct?: (item: Expense) => void;
}) {
  const [summary, setSummary] = useState<ExpenseSummary>();
  const [page, setPage] = useState<{ rows: Expense[]; next: Cursor }>();
  const [cursors, setCursors] = useState<Cursor[]>([undefined]);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    async function load() {
      setError(false); setPage(undefined); setLoading('Loading expenses…');
      const first = await expensePage(profile, filter, cursors[cursors.length - 1]);
      if (!live) return;
      setPage(first);
      if (profile.role === 'admin' && cursors.length === 1) {
        setSummary(undefined);
        const totals = newSummary();
        let chunk = first;
        while (live) {
          chunk.rows.forEach(item => accumulate(totals, item));
          if (!chunk.next) break;
          setLoading('Calculating totals · ' + totals.count + ' entries checked');
          chunk = await expensePage(profile, filter, chunk.next, 250);
        }
        if (live) setSummary(totals);
      }
      if (live) setLoading('');
    }
    void load().catch(() => { if (live) { setError(true); setLoading(''); setPage(undefined); } });
    return () => { live = false; };
  }, [profile, filter, cursors, retry]);

  return <>
    {error ? <Card><Feedback tone="error">{offline}</Feedback>
      <Action secondary label="Retry loading" onPress={() => setRetry(n => n + 1)} /></Card>
      : !!loading && <Feedback tone="loading">{loading}</Feedback>}
    {!error && summary && <Summary summary={summary} />}
    {page && <>
      {!page.rows.length && <Feedback>{cursors.length === 1 ? 'No submitted expenses for this selection.' : 'End of expenses.'}</Feedback>}
      {page.rows.map(item => <RecordCard key={item.id} profile={profile} item={item} correct={correct} />)}
      {(page.next || cursors.length > 1) && <Card>
        <Text style={type.caption}>Page {cursors.length}</Text>
        {page.next && <Action disabled={!!loading} label="Next page" onPress={() => setCursors([...cursors, page.next])} />}
        {cursors.length > 1 && <Action secondary label="Previous page" onPress={() => setCursors(cursors.slice(0, -1))} />}
      </Card>}
    </>}
  </>;
}
