import { useCallback, useEffect, useRef, useState } from 'react'
import {
  describeAttendanceError,
  fetchMyAttendance,
  requestAttendance,
  withdrawMyAttendance,
} from '../lib/attendanceApi'
import type { MyAttendance } from '../types/attendance'

type State = { eventId: string | null; value: MyAttendance | null; failed: boolean }

// Potwierdzenie obecności zalogowanej osoby na stronie wydarzenia. eventId
// null - nie pobieramy (strona jeszcze się wczytuje). Stan odświeża się po
// powrocie na kartę - admin mógł w tym czasie przypisać albo odpiąć konto.
export function useMyAttendance(eventId: string | null) {
  const [state, setState] = useState<State>({ eventId: null, value: null, failed: false })
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sendingRef = useRef(false)
  // Zwiększenie wymusza ponowne pobranie.
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!eventId) return
    let cancelled = false

    fetchMyAttendance(eventId)
      .then((value) => {
        if (!cancelled) setState({ eventId, value, failed: false })
      })
      .catch((err: unknown) => {
        console.error('Attendance error:', err)
        // Poprzedni stan zostaje - nieudane odświeżenie nie chowa plakietki.
        if (!cancelled) {
          setState((current) => ({ eventId, value: current.eventId === eventId ? current.value : null, failed: true }))
        }
      })

    return () => {
      cancelled = true
    }
  }, [eventId, attempt])

  useEffect(() => {
    if (!eventId) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') setAttempt((value) => value + 1)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [eventId])

  const run = useCallback(
    async (action: (id: string) => Promise<MyAttendance>, fallback: string) => {
      if (!eventId || sendingRef.current) return
      sendingRef.current = true
      setSending(true)
      setError(null)

      try {
        const value = await action(eventId)
        setState({ eventId, value, failed: false })
      } catch (err) {
        console.error(err)
        setError(describeAttendanceError(err, fallback))
        // Stan mógł się zmienić (np. admin zakończył wydarzenie).
        setAttempt((value) => value + 1)
      } finally {
        sendingRef.current = false
        setSending(false)
      }
    },
    [eventId]
  )

  const request = useCallback(
    () =>
      run(async (id) => {
        const status = await requestAttendance(id)
        // CONFIRMED - admin przypisał konto wcześniej; nazwę gościa dociągamy.
        return status === 'CONFIRMED' ? fetchMyAttendance(id) : { status, guestName: null }
      }, 'Nie udało się wysłać potwierdzenia. Spróbuj ponownie.'),
    [run]
  )

  const cancelRequest = useCallback(
    () =>
      run(async (id) => {
        await withdrawMyAttendance(id)
        return { status: 'NONE', guestName: null }
      }, 'Nie udało się wycofać zgłoszenia. Spróbuj ponownie.'),
    [run]
  )

  // Wycofanie potwierdzenia z okna plakietki - rzuca błąd, okno pokazuje go
  // u siebie.
  const withdraw = useCallback(async () => {
    if (!eventId) return
    await withdrawMyAttendance(eventId)
    setState({ eventId, value: { status: 'NONE', guestName: null }, failed: false })
  }, [eventId])

  const current = state.eventId === eventId ? state : null
  return {
    attendance: current?.value ?? null,
    failed: current?.failed ?? false,
    sending,
    error,
    request,
    cancelRequest,
    withdraw,
  }
}
