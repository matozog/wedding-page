import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchAttendanceRequests } from '../lib/attendanceApi'
import type { AttendanceRequest } from '../types/attendance'

// Zgłoszenia obecności wydarzenia (panel ADMIN / EDITOR). enabled false -
// nie pobieramy (brak uprawnień). Akcje wywołują ekran, potem reload().
export function useAttendanceRequests(eventId: string, enabled = true) {
  const [requests, setRequests] = useState<AttendanceRequest[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const loadIdRef = useRef(0)

  const reload = useCallback(async () => {
    if (!enabled) return
    const loadId = ++loadIdRef.current
    setLoading(true)
    setFailed(false)

    try {
      const data = await fetchAttendanceRequests(eventId)
      if (loadId === loadIdRef.current) setRequests(data)
    } catch (err) {
      console.error('Attendance requests error:', err)
      if (loadId === loadIdRef.current) setFailed(true)
    } finally {
      if (loadId === loadIdRef.current) setLoading(false)
    }
  }, [eventId, enabled])

  useEffect(() => {
    void reload()
  }, [reload])

  return { requests, loading, failed, reload }
}
