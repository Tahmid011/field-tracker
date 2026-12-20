import type { Profile } from '../types/account';
import type { AttendanceShift } from '../types/attendance';
import { attendanceTimeZone } from './attendance';

const dayMs = 86_400_000;
const wallClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: attendanceTimeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

// Treat day keys as calendar dates, independently of the phone's timezone.
function dayNumber(key: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return NaN;
  const date = new Date(key + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === key ? date.getTime() / dayMs : NaN;
}

export function offsetDay(key: string, delta: number) {
  return new Date((dayNumber(key) + delta) * dayMs).toISOString().slice(0, 10);
}

export function reportDays(start: string, end: string) {
  const count = dayNumber(end) - dayNumber(start) + 1;
  if (!Number.isInteger(count) || count < 1 || count > 90) return [];
  return Array.from({ length: count }, (_, i) => offsetDay(start, i));
}

type NumberCell = { format: 'date' | 'timestamp' | 'duration' | 'bdt'; value: number; text: string };
export type ReportCell = string | number | NumberCell;
export type ReportTable = {
  title: string;
  headings: string[];
  widths: number[];
  rows: Iterable<ReportCell[]>;
  total?: ReportCell[];
};

export function date(key: string): NumberCell {
  return { format: 'date', value: dayNumber(key) + 25569, text: key };
}

export function timestamp(at: AttendanceShift['checkInAt']): NumberCell {
  const parts = Object.fromEntries(wallClock.formatToParts(at.toDate()).map(p => [p.type, p.value]));
  const { year, month, day, hour, minute, second } = parts;
  const text = `${year}-${month}-${day} ${hour}:${minute}:${second}`;
  // Excel timestamps have no zone. Store Dhaka wall time as a numeric serial.
  const value = Date.UTC(+year, +month - 1, +day, +hour, +minute, +second) / dayMs + 25569;
  return { format: 'timestamp', value, text };
}

function duration(seconds: number): NumberCell {
  const text = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
  return { format: 'duration', value: seconds / 86400, text };
}

type Employee = { name: string; id: string; department: string; designation: string; shifts: Map<string, AttendanceShift> };
const identity = (person: Employee, shift?: AttendanceShift) => [
  shift?.employeeName || person.name, shift?.employeeId || person.id,
  shift?.department || person.department, shift?.designation || person.designation,
];

export function attendanceTables(days: string[], roster: Profile[], shifts: AttendanceShift[]): ReportTable[] {
  const people = new Map<string, Employee>();
  for (const member of roster) {
    people.set(member.uid, { name: member.displayName, id: member.employeeId ?? '', department: member.department ?? '',
      designation: member.designation ?? '', shifts: new Map() });
  }
  for (const shift of shifts) {
    // Historical records remain reportable even if a roster entry no longer exists.
    const person = people.get(shift.employeeUid) ?? {
      name: shift.employeeName || 'Unknown employee', id: shift.employeeId ?? '', department: shift.department ?? '',
      designation: shift.designation ?? '', shifts: new Map<string, AttendanceShift>(),
    };
    if (person.shifts.has(shift.day)) throw new Error('Duplicate employee shift. Check the attendance records before exporting.');
    if (shift.checkOutAt && (shift.workedSeconds == null || !Number.isSafeInteger(shift.workedSeconds) || shift.workedSeconds < 0)) {
      throw new Error('A completed shift is missing valid working hours. Review attendance before exporting.');
    }
    person.shifts.set(shift.day, shift);
    people.set(shift.employeeUid, person);
  }
  const sorted = [...people.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const count = sorted.length * days.length;
  if (count > 1_048_573) throw new Error('Too many rows. Select fewer days or one employee.');
  let completed = 0, open = 0, seconds = 0;
  const summaries = sorted.map(person => {
    let closed = 0, worked = 0;
    for (const shift of person.shifts.values()) {
      if (shift.checkOutAt) { closed++; worked += shift.workedSeconds!; }
    }
    const pending = person.shifts.size - closed;
    completed += closed;
    open += pending;
    seconds += worked;
    return [...identity(person), closed, pending, days.length - person.shifts.size, duration(worked)];
  });
  function* details() {
    const dates = days.map(date);
    for (const person of sorted) {
      for (const day of dates) {
        const shift = person.shifts.get(day.text);
        yield [...identity(person, shift), day, shift ? timestamp(shift.checkInAt) : '',
          shift?.checkOutAt ? timestamp(shift.checkOutAt) : '', shift?.checkOutAt ? duration(shift.workedSeconds!) : '',
          !shift ? 'No record' : shift.checkOutAt ? 'Checked out' : 'In progress'];
      }
    }
  }
  const missing = count - completed - open;
  const fields = ['Employee name', 'Employee ID', 'Department', 'Designation'];
  const widths = [32, 20, 25, 26];
  return [
    { title: 'Report Overview', headings: ['Attendance metric', 'Value'], widths: [34, 46],
      rows: [
        ['From', date(days[0])], ['Through', date(days[days.length - 1])], ['Time zone', attendanceTimeZone],
        ['Calendar days', days.length], ['Employees', sorted.length], ['Employee-days', count],
        ['Checked out', completed], ['In progress', open], ['No record', missing],
        ['Total working hours', duration(seconds)], ['Hours include', 'Completed shifts only'],
      ] },
    { title: 'Employee Summary', headings: [...fields, 'Checked out', 'In progress', 'No record', 'Working hours'],
      widths: [...widths, 18, 18, 18, 21], rows: summaries,
      total: ['Total', '', '', '', completed, open, missing, duration(seconds)] },
    { title: 'Attendance Details', headings: [...fields, 'Date', 'Check-in', 'Check-out', 'Working hours', 'Status'],
      widths: [...widths, 17, 25, 25, 21, 22], rows: details(),
      total: ['Total', '', '', '', '', '', '', duration(seconds), `${completed} checked out, ${open} in progress, ${missing} no record`] },
  ];
}
