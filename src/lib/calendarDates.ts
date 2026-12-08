import type { CalendarEntry, CalendarExpense } from '../types/calendar'
import { addDaysIso, todayIso } from './money'

// Daty kalendarza jako "RRRR-MM-DD" (kolumna date), bez stref czasowych.
// Miesiące numerowane od 0 jak w Date.

export const MONTH_NAMES = [
  'Styczeń',
  'Luty',
  'Marzec',
  'Kwiecień',
  'Maj',
  'Czerwiec',
  'Lipiec',
  'Sierpień',
  'Wrzesień',
  'Październik',
  'Listopad',
  'Grudzień',
] as const

// Tydzień od poniedziałku.
export const WEEKDAY_SHORT = ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd'] as const
export const WEEKDAY_NAMES = [
  'poniedziałek',
  'wtorek',
  'środa',
  'czwartek',
  'piątek',
  'sobota',
  'niedziela',
] as const

export type MonthRef = { year: number; month: number }

export const isoDate = (year: number, month: number, day: number) => todayIso(new Date(year, month, day))

export const parseIsoDate = (iso: string) => {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(year, month - 1, day)
}

export const monthOf = (iso: string): MonthRef => {
  const date = parseIsoDate(iso)
  return { year: date.getFullYear(), month: date.getMonth() }
}

export const shiftMonth = ({ year, month }: MonthRef, delta: number): MonthRef => {
  const date = new Date(year, month + delta, 1)
  return { year: date.getFullYear(), month: date.getMonth() }
}

// 0 = poniedziałek ... 6 = niedziela
export const weekdayIndex = (iso: string) => (parseIsoDate(iso).getDay() + 6) % 7

// Dni siatki miesiąca: pełne tygodnie od poniedziałku przed 1. dniem do
// niedzieli po ostatnim (4-6 tygodni).
export const monthGridDays = ({ year, month }: MonthRef): string[] => {
  const first = isoDate(year, month, 1)
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const leading = weekdayIndex(first)
  const weeks = Math.ceil((leading + daysInMonth) / 7)

  return Array.from({ length: weeks * 7 }, (_, index) => isoDate(year, month, index - leading + 1))
}

export const isInMonth = (iso: string, { year, month }: MonthRef) => {
  const date = parseIsoDate(iso)
  return date.getFullYear() === year && date.getMonth() === month
}

export const daysBetween = (fromIso: string, toIso: string) =>
  Math.round((parseIsoDate(toIso).getTime() - parseIsoDate(fromIso).getTime()) / 86_400_000)

// "dziś", "jutro", "za 12 dni", "3 dni temu"
export const describeDistance = (iso: string, today: string) => {
  const days = daysBetween(today, iso)
  if (days === 0) return 'dziś'
  if (days === 1) return 'jutro'
  if (days === -1) return 'wczoraj'
  return days > 0 ? `za ${days} dni` : `${-days} dni temu`
}

// "GG:MM:SS" -> "GG:MM"
export const formatTime = (time: string) => time.slice(0, 5)

export const formatEntryTime = (entry: Pick<CalendarEntry, 'start_time' | 'end_time'>) => {
  if (!entry.start_time) return 'Cały dzień'
  return entry.end_time
    ? `${formatTime(entry.start_time)}–${formatTime(entry.end_time)}`
    : formatTime(entry.start_time)
}

const longDateFormat = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' })

// "środa, 10 marca 2027"
export const formatLongDate = (iso: string) => `${WEEKDAY_NAMES[weekdayIndex(iso)]}, ${longDateFormat.format(parseIsoDate(iso))}`

// Wpisy w dniu: najpierw całodniowe, potem wg godziny, potem nazwy.
export const compareEntries = (a: CalendarEntry, b: CalendarEntry) =>
  a.entry_date.localeCompare(b.entry_date) ||
  (a.start_time ?? '').localeCompare(b.start_time ?? '') ||
  a.title.localeCompare(b.title, 'pl')

export const groupByDate = (entries: readonly CalendarEntry[]) => {
  const map = new Map<string, CalendarEntry[]>()
  for (const entry of entries) {
    const list = map.get(entry.entry_date)
    if (list) list.push(entry)
    else map.set(entry.entry_date, [entry])
  }
  return map
}

// Kwota do zapłaty z powiązanego wydatku (po odjęciu zadatku).
export const expenseRemaining = (expense: Pick<CalendarExpense, 'status' | 'total_amount' | 'deposit_amount'>) => {
  if (expense.status === 'PAID') return 0
  if (expense.status === 'DEPOSIT_PAID') return expense.total_amount - (expense.deposit_amount ?? 0)
  return expense.total_amount
}

export const CALENDAR_UPCOMING_DAYS = 30

export type CalendarSummary = {
  // najbliższy niezrobiony wpis od dziś
  next: Pick<CalendarEntry, 'title' | 'entry_date'> | null
  // niezrobione wpisy w najbliższych 30 dniach
  upcomingCount: number
  // do zapłaty z wydatków powiązanych z tymi wpisami (każdy wydatek raz)
  upcomingToPay: number
  // niezrobione wpisy z datą w przeszłości
  overdueCount: number
}

export const computeCalendarSummary = (
  entries: readonly CalendarEntry[],
  expenses: readonly CalendarExpense[],
  today: string
): CalendarSummary => {
  const horizon = addDaysIso(today, CALENDAR_UPCOMING_DAYS)
  const open = entries.filter((entry) => !entry.done).sort(compareEntries)
  const upcoming = open.filter((entry) => entry.entry_date >= today && entry.entry_date <= horizon)
  const expensesById = new Map(expenses.map((expense) => [expense.id, expense]))
  const linked = new Set(upcoming.map((entry) => entry.expense_id).filter((id): id is string => id !== null))

  return {
    next: open.find((entry) => entry.entry_date >= today) ?? null,
    upcomingCount: upcoming.length,
    upcomingToPay: [...linked].reduce((sum, id) => {
      const expense = expensesById.get(id)
      return sum + (expense ? expenseRemaining(expense) : 0)
    }, 0),
    overdueCount: open.filter((entry) => entry.entry_date < today).length,
  }
}
