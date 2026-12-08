import type { CalendarEntry, CalendarExpense } from '../types/calendar'
import { EXPENSE_STATUS_LABELS } from '../types/expense'
import { expenseRemaining } from './calendarDates'
import { addDaysIso, formatPln } from './money'

// Eksport wpisów kalendarza przygotowań do kalendarzy zewnętrznych:
//   * link "Dodaj do Google Calendar" dla jednego wpisu (bez API Google,
//     bez uprawnień - użytkownik zapisuje wpis u siebie),
//   * plik .ics ze wszystkimi wpisami (Google, Apple, Outlook).
// Czas wpisów jest lokalny dla wydarzenia - eksportujemy go jako Europe/Warsaw.
// Zmiany wpisu po eksporcie nie synchronizują się same.

export const CALENDAR_TIME_ZONE = 'Europe/Warsaw'

// Wpis bez godziny końca trwa godzinę.
const DEFAULT_DURATION_MINUTES = 60

const compactDate = (iso: string) => iso.replace(/-/g, '')
const compactTime = (time: string) => time.slice(0, 8).replace(/:/g, '').padEnd(6, '0')

const addMinutes = (time: string, minutes: number) => {
  const [hours, mins] = time.split(':').map(Number)
  const total = hours * 60 + mins + minutes
  // Koniec po północy - przycinamy do 23:59, wpis zostaje w swoim dniu.
  const clamped = Math.min(total, 23 * 60 + 59)
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}:00`
}

type EntryRange = { allDay: boolean; start: string; end: string }

// Daty w formacie iCal / Google: całodniowy "RRRRMMDD" (koniec = następny
// dzień, wyłącznie), z godziną "RRRRMMDDTGGMMSS" (czas lokalny).
const entryRange = (entry: CalendarEntry): EntryRange => {
  if (!entry.start_time) {
    return { allDay: true, start: compactDate(entry.entry_date), end: compactDate(addDaysIso(entry.entry_date, 1)) }
  }

  const end = entry.end_time ?? addMinutes(entry.start_time, DEFAULT_DURATION_MINUTES)
  const day = compactDate(entry.entry_date)
  return { allDay: false, start: `${day}T${compactTime(entry.start_time)}`, end: `${day}T${compactTime(end)}` }
}

// Opis wpisu z informacją o powiązanym wydatku.
const entryDetails = (entry: CalendarEntry, expense: CalendarExpense | undefined, eventName: string) => {
  const lines: string[] = []
  if (entry.description) lines.push(entry.description)
  if (expense) {
    const remaining = expenseRemaining(expense)
    lines.push(
      `Wydatek: ${expense.title} – ${formatPln(expense.total_amount)} (${EXPENSE_STATUS_LABELS[expense.status]}` +
        (remaining > 0 && remaining !== expense.total_amount ? `, do zapłaty ${formatPln(remaining)}` : '') +
        ')'
    )
  }
  lines.push(`Przygotowania: ${eventName}`)
  return lines.join('\n\n')
}

export const googleCalendarUrl = (
  entry: CalendarEntry,
  expense: CalendarExpense | undefined,
  eventName: string
) => {
  const range = entryRange(entry)
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: entry.title,
    dates: `${range.start}/${range.end}`,
    details: entryDetails(entry, expense, eventName),
  })
  if (!range.allDay) params.set('ctz', CALENDAR_TIME_ZONE)
  if (entry.location) params.set('location', entry.location)

  return `https://calendar.google.com/calendar/render?${params.toString()}`
}

// --- iCalendar (RFC 5545) ---------------------------------------------------------

const escapeText = (text: string) =>
  text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')

const encoder = new TextEncoder()

// Linie dłuższe niż 75 bajtów zawijamy (kontynuacja zaczyna się spacją),
// nie rozcinając znaków UTF-8.
const foldLine = (line: string) => {
  const parts: string[] = []
  let current = ''
  let bytes = 0
  let limit = 75

  for (const char of line) {
    const size = encoder.encode(char).length
    if (bytes + size > limit) {
      parts.push(current)
      current = ''
      bytes = 0
      limit = 74 // spacja na początku kontynuacji
    }
    current += char
    bytes += size
  }
  parts.push(current)
  return parts.join('\r\n ')
}

// Strefa Europe/Warsaw (CET/CEST, reguły UE) - część programów wymaga
// definicji VTIMEZONE dla TZID.
const WARSAW_TIMEZONE = [
  'BEGIN:VTIMEZONE',
  `TZID:${CALENDAR_TIME_ZONE}`,
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'TZNAME:CEST',
  'DTSTART:19700329T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'TZNAME:CET',
  'DTSTART:19701025T030000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
]

const utcStamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

export const buildIcs = (
  entries: readonly CalendarEntry[],
  expensesById: ReadonlyMap<string, CalendarExpense>,
  eventName: string,
  now = new Date()
) => {
  const stamp = utcStamp(now)
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//wedding-page//Kalendarz przygotowan//PL',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(`Przygotowania: ${eventName}`)}`,
    `X-WR-TIMEZONE:${CALENDAR_TIME_ZONE}`,
    ...WARSAW_TIMEZONE,
  ]

  for (const entry of entries) {
    const range = entryRange(entry)
    const expense = entry.expense_id ? expensesById.get(entry.expense_id) : undefined
    lines.push(
      'BEGIN:VEVENT',
      // Stały UID - ponowny import aktualizuje wpis zamiast go dublować
      // (Apple / Outlook; Google przy imporcie pliku też go używa).
      `UID:${entry.id}@wedding-page`,
      `DTSTAMP:${stamp}`,
      range.allDay ? `DTSTART;VALUE=DATE:${range.start}` : `DTSTART;TZID=${CALENDAR_TIME_ZONE}:${range.start}`,
      range.allDay ? `DTEND;VALUE=DATE:${range.end}` : `DTEND;TZID=${CALENDAR_TIME_ZONE}:${range.end}`,
      `SUMMARY:${escapeText(entry.title)}`,
      `DESCRIPTION:${escapeText(entryDetails(entry, expense, eventName))}`,
      ...(entry.location ? [`LOCATION:${escapeText(entry.location)}`] : []),
      'STATUS:CONFIRMED',
      'END:VEVENT'
    )
  }

  lines.push('END:VCALENDAR')
  return lines.map(foldLine).join('\r\n') + '\r\n'
}
