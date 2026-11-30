import type {
  AttendanceRequest,
  AttendanceRequestState,
  MyAttendance,
  MyAttendanceStatus,
} from '../types/attendance'
import { getErrorCode, getErrorMessage } from './eventApi'
import { supabase } from './supabase'

// Potwierdzanie obecności. Gość: własne zgłoszenie i stan (RPC na
// auth.uid()). Panel: lista zgłoszeń (ADMIN / EDITOR), przypisanie,
// odpięcie i odrzucenie (ADMIN) - uprawnienia sprawdza baza.

const MY_STATUSES: readonly MyAttendanceStatus[] = ['NONE', 'PENDING', 'CONFIRMED']
const REQUEST_STATES: readonly AttendanceRequestState[] = ['PENDING', 'LINKED', 'WITHDRAWN']

const toMyStatus = (value: string | null | undefined): MyAttendanceStatus =>
  MY_STATUSES.find((status) => status === value) ?? 'NONE'

// Komunikat dla użytkownika - z bazy dla znanych błędów (są po polsku),
// inaczej ogólny.
export const describeAttendanceError = (err: unknown, fallback: string) => {
  const code = getErrorCode(err)

  if (code === 'PT400' || code === 'PT403' || code === 'PT404' || code === 'PT409') {
    return getErrorMessage(err) ?? fallback
  }

  return fallback
}

export const fetchMyAttendance = async (eventId: string): Promise<MyAttendance> => {
  const { data, error } = await supabase.rpc('get_my_attendance', { p_event_id: eventId })

  if (error) {
    throw error
  }

  const row = data?.[0]
  return { status: toMyStatus(row?.status), guestName: row?.guest_name ?? null }
}

// Zwraca nowy stan (PENDING albo CONFIRMED, gdy admin już przypisał konto).
export const requestAttendance = async (eventId: string): Promise<MyAttendanceStatus> => {
  const { data, error } = await supabase.rpc('request_attendance', { p_event_id: eventId })

  if (error) {
    throw error
  }

  return toMyStatus(data)
}

export const withdrawMyAttendance = async (eventId: string) => {
  const { error } = await supabase.rpc('withdraw_my_attendance', { p_event_id: eventId })

  if (error) {
    throw error
  }
}

export const fetchAttendanceRequests = async (eventId: string): Promise<AttendanceRequest[]> => {
  const { data, error } = await supabase.rpc('list_attendance_requests', { p_event_id: eventId })

  if (error) {
    throw error
  }

  return (data ?? []).map((row) => ({
    userId: row.user_id,
    displayName: row.display_name,
    isAnonymous: row.is_anonymous,
    state: REQUEST_STATES.find((state) => state === row.state) ?? 'PENDING',
    requestedAt: row.requested_at,
    withdrawnAt: row.withdrawn_at,
    guestId: row.guest_id,
    guestName: row.guest_name,
  }))
}

// alsoConfirm - pozostałe osoby z tej samej grupy, które też dostają
// "Pewna obecność" (bez przypisania konta).
export const assignAttendance = async (
  eventId: string,
  userId: string,
  guestId: string,
  alsoConfirm: readonly string[] = []
) => {
  const { error } = await supabase.rpc('assign_attendance', {
    p_event_id: eventId,
    p_user_id: userId,
    p_guest_id: guestId,
    p_also_confirm: alsoConfirm.length > 0 ? [...alsoConfirm] : undefined,
  })

  if (error) {
    throw error
  }
}

export const unlinkGuestProfile = async (guestId: string) => {
  const { error } = await supabase.rpc('unlink_guest_profile', { p_guest_id: guestId })

  if (error) {
    throw error
  }
}

// Odrzucenie oczekującego zgłoszenia albo zamknięcie wycofanego.
export const dismissAttendanceRequest = async (eventId: string, userId: string) => {
  const { error } = await supabase.rpc('dismiss_attendance_request', {
    p_event_id: eventId,
    p_user_id: userId,
  })

  if (error) {
    throw error
  }
}
