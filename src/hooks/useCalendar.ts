import { useCallback, useEffect, useRef, useState } from 'react'
import {
  deleteCalendarEntry,
  fetchCalendarData,
  insertCalendarEntry,
  updateCalendarEntry,
} from '../lib/calendarApi'
import { compareEntries } from '../lib/calendarDates'
import type { CalendarEntry, CalendarEntryInput, CalendarExpense } from '../types/calendar'

const sortEntries = (entries: CalendarEntry[]) => [...entries].sort(compareEntries)

// Wpisy kalendarza przygotowań i wydatki do powiązania. Zapis aktualizuje
// stan lokalny wierszem zwróconym przez bazę. Błędy zapisu są rzucane dalej -
// obsługuje je formularz / okno, w którym zaszły.
export function useCalendar(eventId: string | null) {
  const [entries, setEntries] = useState<CalendarEntry[]>([])
  const [expenses, setExpenses] = useState<CalendarExpense[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Numer ostatniego pobrania - odpowiedź starszego nie nadpisuje stanu.
  const loadIdRef = useRef(0)

  const load = useCallback(async () => {
    if (!eventId) {
      return
    }

    const loadId = ++loadIdRef.current
    setLoading(true)
    setError(null)

    try {
      const data = await fetchCalendarData(eventId)
      if (loadId !== loadIdRef.current) return
      setEntries(sortEntries(data.entries))
      setExpenses(data.expenses)
    } catch (err) {
      if (loadId !== loadIdRef.current) return
      console.error('Calendar error:', err)
      setError('Nie udało się pobrać kalendarza.')
    } finally {
      if (loadId === loadIdRef.current) setLoading(false)
    }
  }, [eventId])

  useEffect(() => {
    void load()
  }, [load])

  const addEntry = useCallback(
    async (input: CalendarEntryInput) => {
      if (!eventId) {
        throw new Error('Brak wydarzenia.')
      }
      const entry = await insertCalendarEntry(eventId, input)
      setEntries((current) => sortEntries([...current, entry]))
      return entry
    },
    [eventId]
  )

  const editEntry = useCallback(async (id: string, input: Partial<CalendarEntryInput>) => {
    const entry = await updateCalendarEntry(id, input)
    setEntries((current) => sortEntries(current.map((item) => (item.id === id ? entry : item))))
    return entry
  }, [])

  const removeEntry = useCallback(async (id: string) => {
    await deleteCalendarEntry(id)
    setEntries((current) => current.filter((item) => item.id !== id))
  }, [])

  return { entries, expenses, loading, error, reload: load, addEntry, editEntry, removeEntry }
}
