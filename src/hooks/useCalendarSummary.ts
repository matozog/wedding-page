import { useEffect, useState } from 'react'
import { fetchCalendarData } from '../lib/calendarApi'
import { computeCalendarSummary, type CalendarSummary } from '../lib/calendarDates'
import { todayIso } from '../lib/money'

// Podsumowanie na kafelek "Kalendarz" w panelu zarządzania (tylko ADMIN).
// Błąd tylko logujemy - kafelek działa jako link także bez podsumowania.
export function useCalendarSummary(eventId: string | null, enabled: boolean) {
  const [summary, setSummary] = useState<CalendarSummary | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!eventId || !enabled) {
      return
    }

    let cancelled = false

    fetchCalendarData(eventId)
      .then(({ entries, expenses }) => {
        if (!cancelled) setSummary(computeCalendarSummary(entries, expenses, todayIso()))
      })
      .catch((err) => {
        console.error('Calendar summary error:', err)
        if (!cancelled) setFailed(true)
      })

    return () => {
      cancelled = true
    }
  }, [eventId, enabled])

  return { summary, failed }
}
