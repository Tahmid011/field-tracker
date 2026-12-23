import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { Profile } from '../types/account';
import { categories, entryCategories, type Expense, type ExpenseFilter } from '../types/expense';
import { timestamp } from '../services/attendanceReport';
import { accumulate, newSummary, taka, type ExpenseSummary } from '../services/expenseReport';
import { categoryTotals, expenseHistory, expensePage, scanExpenses, type Cursor } from '../services/expenses';
import { Action, Badge, Card, Detail, Feedback, FilterChip } from '../ui/controls';
import { colors, radius, space, type } from '../ui/theme';

export const row = { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm } as const;
export const offline = 'Could not load confirmed expenses. Check your connection and account access, then retry.';

export function CategoryChips({ selected, choose, disabled, options = categories }: {
  selected: string; choose: (value: Expense['category']) => void; disabled?: boolean; options?: readonly Expense['category'][];
}) {
  return <>{options.map(value => <FilterChip key={value} label={value} selected={selected === value}
    disabled={disabled} onPress={() => choose(value)} />)}</>;
}

function Summary({ summary, profile, filter }: { summary: ExpenseSummary; profile: Profile; filter: ExpenseFilter }) {
  const [group, setGroup] = useState('');
  const [shown, setShown] = useState(10);
  const [expanded, setExpanded] = useState<ExpenseSummary>();
  const [loading, setLoading] = useState('');
  const [failed, setFailed] = useState(false);
  const totals = expanded ?? summary;
  const needRows = !!group && !expanded && summary.count > 0 && !summary.employees.size;
  useEffect(() => {
    if (!needRows) return;
    let live = true;
    setFailed(false);
    const result = newSummary();
    void scanExpenses(profile, filter, item => accumulate(result, item),
      () => { if (!live) throw new Error('Cancelled'); },
      n => setLoading('Calculating breakdown · ' + n + ' entries checked'))
      .then(() => { if (live) setExpanded(result); })
      .catch(() => { if (live) setFailed(true); })
      .finally(() => { if (live) setLoading(''); });
    return () => { live = false; };
  }, [needRows, profile, filter]);
  const entries = group === 'Employee'
    ? Array.from(totals.employees, ([uid, person]) => [person.name + ' · ' + person.id, person, uid] as const)
    : Array.from(totals.days, ([label, total]) => [label, total, label] as const);
  const historical = categories.filter(name => !entryCategories.some(current => current === name) && totals.categories.has(name));
  return <Card>
    <View style={{ backgroundColor: colors.tint, padding: space.md, borderRadius: radius.md }}>
      <Text style={type.label}>Total submitted</Text>
      <Text style={[type.title, { color: colors.primary }]}>{taka(totals.amount)}</Text>
    </View>
    <View style={row}>
      {[...entryCategories, ...historical, 'Total expense entries'].map(label => {
        const value = totals.categories.get(label);
        return <View key={label} style={{ flexGrow: 1, flexBasis: '46%', padding: space.md,
          backgroundColor: colors.canvas, borderRadius: radius.md, gap: space.xs }}>
          <Text style={type.caption}>{label}</Text>
          <Text style={type.heading} adjustsFontSizeToFit numberOfLines={1}>
            {label === 'Total expense entries' ? totals.count : taka(value?.amount ?? 0)}
          </Text>
          {value && <Text style={type.caption}>{value.count} {value.count === 1 ? 'entry' : 'entries'}</Text>}
        </View>;
      })}
    </View>
    <View style={row}>{['Employee', 'Day'].map(label =>
      <FilterChip key={label} selected={label === group} label={'By ' + label.toLowerCase()}
        onPress={() => { setGroup(group === label ? '' : label); setShown(10); }} />)}</View>
    {needRows && !!loading && <Feedback tone="loading">{loading}</Feedback>}
    {needRows && failed && <Feedback tone="error">{offline}</Feedback>}
    {!!group && <>
      {entries.slice(0, shown).map(([label, total, key]) =>
        <Detail key={key} label={label} value={taka(total.amount) + ' · ' + total.count} />)}
      {entries.length > shown && <Action secondary label="Show more totals" onPress={() => setShown(n => n + 20)} />}
    </>}
  </Card>;
}

function Details({ item, admin }: { item: Expense; admin: boolean }) {
  const details = item.details;
  return <>
    <Text style={type.link}>{item.day} · {item.category} · {taka(item.amountPoisha)}</Text>
    {admin && details?.kind === 'Transportation' ? <>
      <Detail label="From" value={details.from} />
      <Detail label="To" value={details.to} />
      <Detail label="Transport type" value={details.transportType} />
    </> : <Text style={type.heading}>{item.title}</Text>}
    {!admin && details?.kind === 'Transportation' && <Text style={type.label}>{details.transportType}</Text>}
    {details?.kind === 'Accommodation' && (admin ? <>
      <Detail label="Location" value={details.location} />
      <Detail label="Check-in" value={details.checkIn} />
      <Detail label="Check-out" value={details.checkOut} />
      <Detail label="Total nights" value={String(details.nights)} />
    </> : <>
      <Text style={type.label}>{details.location}</Text>
      <Text style={type.body}>{details.checkIn} → {details.checkOut} · {details.nights} {details.nights === 1 ? 'night' : 'nights'}</Text>
    </>)}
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
    {profile.role === 'admin' && <>
      <Text style={type.heading}>{item.employeeName} · {item.employeeId || item.employeeUid}</Text>
      <Text style={type.caption}>Department · {item.department || 'Unspecified'}</Text>
    </>}
    <Details item={item} admin={profile.role === 'admin'} />
    <Text style={type.caption}>Submitted {timestamp(item.createdAt).text} Dhaka</Text>
    <Text selectable style={type.caption}>Ref · {item.id}</Text>
    {item.version > 1 && <>
      <Badge label="Corrected" />
      <Action secondary disabled={loading} label={loading ? 'Loading history…' : history ? 'Hide history' : 'View correction history'}
        onPress={() => void view()} />
      {error && <Feedback tone="error">{offline}</Feedback>}
      {history?.map(version => <View key={version.version} style={{ gap: space.xs, backgroundColor: colors.tint, padding: space.md }}>
        <Details item={version} admin={profile.role === 'admin'} />
      </View>)}
    </>}
    {correct && <Action secondary label="Correct expense" icon="edit" onPress={() => correct(item)} />}
  </Card>;
}

export default function ExpenseList({ profile, filter, correct, children }: {
  profile: Profile; filter: ExpenseFilter; correct?: (item: Expense) => void; children?: React.ReactNode;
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
      if (profile.role === 'admin' && cursors.length === 1 && !summary) {
        setLoading('Calculating submitted totals…');
        const totals = first.next ? await categoryTotals(profile, filter) : newSummary();
        if (!first.next) first.rows.forEach(item => accumulate(totals, item));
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
    {!error && summary && <Summary summary={summary} profile={profile} filter={filter} />}
    {children}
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
