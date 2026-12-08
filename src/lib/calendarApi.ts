import {
  CALENDAR_ENTRY_SELECT_FIELDS,
  CALENDAR_EXPENSE_SELECT_FIELDS,
  type CalendarEntry,
  type CalendarEntryInput,
  type CalendarExpense,
} from '../types/calendar'
import { supabase } from './supabase'

// Kalendarz przygotowań jest dostępny tylko dla ADMIN wydarzenia - pilnuje
// tego RLS (tak jak przy wydatkach). Zmiana bez uprawnień nie zwraca błędu,
// tylko 0 wierszy, stąd sprawdzanie zwróconych rekordów.

const NO_ROWS_MESSAGE = 'Zmiana nie została zapisana (brak uprawnień lub wpis już nie istnieje).'

const requireRow = <T>(rows: T[] | null): T => {
  const row = rows?.[0]

  if (!row) {
    throw new Error(NO_ROWS_MESSAGE)
  }

  return row
}

// Wpisy i wydatki wydarzenia (do wyboru powiązanego wydatku i pokazania
// jego kwoty / statusu).
export const fetchCalendarData = async (
  eventId: string
): Promise<{ entries: CalendarEntry[]; expenses: CalendarExpense[] }> => {
  const [entriesResult, expensesResult] = await Promise.all([
    supabase
      .from('calendar_entries')
      .select(CALENDAR_ENTRY_SELECT_FIELDS)
      .eq('event_id', eventId)
      .order('entry_date')
      .order('start_time', { nullsFirst: true }),
    supabase.from('expenses').select(CALENDAR_EXPENSE_SELECT_FIELDS).eq('event_id', eventId).order('title'),
  ])

  if (entriesResult.error) {
    throw entriesResult.error
  }

  if (expensesResult.error) {
    throw expensesResult.error
  }

  return { entries: entriesResult.data ?? [], expenses: expensesResult.data ?? [] }
}

export const insertCalendarEntry = async (eventId: string, input: CalendarEntryInput): Promise<CalendarEntry> => {
  const { data, error } = await supabase
    .from('calendar_entries')
    .insert({ ...input, event_id: eventId })
    .select(CALENDAR_ENTRY_SELECT_FIELDS)

  if (error) {
    throw error
  }

  return requireRow(data)
}

export const updateCalendarEntry = async (
  id: string,
  input: Partial<CalendarEntryInput>
): Promise<CalendarEntry> => {
  const { data, error } = await supabase
    .from('calendar_entries')
    .update(input)
    .eq('id', id)
    .select(CALENDAR_ENTRY_SELECT_FIELDS)

  if (error) {
    throw error
  }

  return requireRow(data)
}

export const deleteCalendarEntry = async (id: string): Promise<void> => {
  const { data, error } = await supabase.from('calendar_entries').delete().eq('id', id).select('id')

  if (error) {
    throw error
  }

  requireRow(data)
}
