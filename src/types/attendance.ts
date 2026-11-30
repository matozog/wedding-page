// Stan potwierdzenia obecności zalogowanej osoby (get_my_attendance):
// NONE - brak zgłoszenia (albo wycofane), PENDING - czeka na admina,
// CONFIRMED - admin przypisał konto do gościa z listy.
export type MyAttendanceStatus = 'NONE' | 'PENDING' | 'CONFIRMED'

export type MyAttendance = {
  status: MyAttendanceStatus
  // Gość z listy, do którego przypisano konto (tylko CONFIRMED).
  guestName: string | null
}

// Zgłoszenie w panelu (list_attendance_requests): PENDING - czeka na
// przypisanie, LINKED - konto przypisane do gościa, WITHDRAWN - gość wycofał
// potwierdzenie (do zamknięcia przez admina).
export type AttendanceRequestState = 'PENDING' | 'LINKED' | 'WITHDRAWN'

export type AttendanceRequest = {
  userId: string
  displayName: string | null
  isAnonymous: boolean
  state: AttendanceRequestState
  requestedAt: string | null
  withdrawnAt: string | null
  guestId: string | null
  guestName: string | null
}
