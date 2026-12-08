import type { Database } from './database'
import type { Expense } from './expense'

type CalendarEntryRow = Database['public']['Tables']['calendar_entries']['Row']

// Wpis kalendarza przygotowań (np. zakup obrączek, sesja narzeczeńska).
// entry_date "RRRR-MM-DD", start_time / end_time "GG:MM:SS" bez strefy
// czasowej - czas lokalny wydarzenia.
export type CalendarEntry = Pick<
  CalendarEntryRow,
  | 'id'
  | 'title'
  | 'entry_date'
  | 'start_time'
  | 'end_time'
  | 'location'
  | 'description'
  | 'expense_id'
  | 'done'
  | 'created_at'
>

// Pola edytowane w panelu (event_id dokłada warstwa API).
export type CalendarEntryInput = Omit<CalendarEntry, 'id' | 'created_at'>

export const CALENDAR_ENTRY_SELECT_FIELDS =
  'id, title, entry_date, start_time, end_time, location, description, expense_id, done, created_at' as const

// Wydatek powiązany z wpisem - tylko to, co pokazuje kalendarz.
export type CalendarExpense = Pick<Expense, 'id' | 'title' | 'total_amount' | 'deposit_amount' | 'status'>

export const CALENDAR_EXPENSE_SELECT_FIELDS = 'id, title, total_amount, deposit_amount, status' as const

// Te same limity co w bazie (migracja 20261201120000_calendar_entries).
export const CALENDAR_LIMITS = {
  title: 120,
  location: 200,
  description: 2000,
} as const
