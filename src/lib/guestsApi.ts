import {
  GUEST_GROUP_SELECT_FIELDS,
  GUEST_SELECT_FIELDS,
  type Guest,
  type GuestGroup,
  type GuestGroupInput,
  type GuestInput,
} from '../types/guest'
import type { Json } from '../types/database'
import type { ExportGuest, ImportGroupPayload, ImportGuestPayload } from './guestSpreadsheet'
import { supabase } from './supabase'

// Lista gości jest dostępna tylko dla ADMIN i EDITOR wydarzenia, zapis
// tylko dla ADMIN - pilnuje tego RLS. Zapis bez uprawnień nie zwraca błędu,
// tylko 0 wierszy, stąd sprawdzanie zwróconych rekordów.

const NO_ROWS_MESSAGE = 'Zmiana nie została zapisana (brak uprawnień lub wpis już nie istnieje).'

const requireRow = <T>(rows: T[] | null): T => {
  const row = rows?.[0]

  if (!row) {
    throw new Error(NO_ROWS_MESSAGE)
  }

  return row
}

export const fetchGuestList = async (
  eventId: string
): Promise<{ guests: Guest[]; groups: GuestGroup[] }> => {
  const [guestsResult, groupsResult] = await Promise.all([
    supabase.from('guests').select(GUEST_SELECT_FIELDS).eq('event_id', eventId),
    supabase.from('guest_groups').select(GUEST_GROUP_SELECT_FIELDS).eq('event_id', eventId),
  ])

  if (guestsResult.error) {
    throw guestsResult.error
  }

  if (groupsResult.error) {
    throw groupsResult.error
  }

  return { guests: guestsResult.data ?? [], groups: groupsResult.data ?? [] }
}

// Podsumowanie na kafelek panelu zarządzania - tylko statusy i wiek.
export const fetchGuestSummary = async (
  eventId: string
): Promise<Pick<Guest, 'attendance' | 'age_group'>[]> => {
  const { data, error } = await supabase
    .from('guests')
    .select('attendance, age_group')
    .eq('event_id', eventId)

  if (error) {
    throw error
  }

  return data ?? []
}

// Przypisanego konta (user_id) nie zapisujemy z formularza - nawet gdy
// ktoś przekaże cały wiersz gościa zamiast GuestInput.
const withoutUserId = (input: GuestInput) => {
  const payload: GuestInput & { user_id?: unknown } = { ...input }
  delete payload.user_id
  return payload as GuestInput
}

export const insertGuest = async (eventId: string, input: GuestInput): Promise<Guest> => {
  const { data, error } = await supabase
    .from('guests')
    .insert({ ...withoutUserId(input), event_id: eventId })
    .select(GUEST_SELECT_FIELDS)

  if (error) {
    throw error
  }

  return requireRow(data)
}

// Ktoś zmienił gościa po otwarciu edycji (albo go usunął).
export const STALE_GUEST_CODE = 'STALE_GUEST'

const staleGuestError = () =>
  Object.assign(new Error('Ktoś zmienił tego gościa w międzyczasie albo go usunął.'), {
    code: STALE_GUEST_CODE,
  })

// expectedVersion - details_updated_at gościa z chwili otwarcia edycji. Gdy
// ktoś zmienił go w międzyczasie, zapis nie przejdzie (STALE_GUEST_CODE),
// zamiast po cichu nadpisać jego zmiany.
export const updateGuest = async (
  id: string,
  input: GuestInput,
  expectedVersion: string
): Promise<Guest> => {
  const { data, error } = await supabase
    .from('guests')
    .update(withoutUserId(input))
    .eq('id', id)
    .eq('details_updated_at', expectedVersion)
    .select(GUEST_SELECT_FIELDS)

  if (error) {
    throw error
  }

  const row = data?.[0]

  if (!row) {
    // 0 wierszy: zmieniony / usunięty - albo brak uprawnień.
    const { data: exists } = await supabase.from('guests').select('id').eq('id', id).maybeSingle()
    throw exists ? staleGuestError() : new Error(NO_ROWS_MESSAGE)
  }

  return row
}

export const deleteGuest = async (id: string): Promise<void> => {
  const { data, error } = await supabase.from('guests').delete().eq('id', id).select('id')

  if (error) {
    throw error
  }

  requireRow(data)
}

export const insertGuestGroup = async (
  eventId: string,
  input: GuestGroupInput
): Promise<GuestGroup> => {
  const { data, error } = await supabase
    .from('guest_groups')
    .insert({ ...input, event_id: eventId })
    .select(GUEST_GROUP_SELECT_FIELDS)

  if (error) {
    throw error
  }

  return requireRow(data)
}

// Grupa i (opcjonalnie) "od kogo" jej osób w jednej transakcji - osoby
// dostają "od kogo" grupy, poza samą osobą zapraszającą (nie może wskazać
// siebie). Bez uprawnień / gdy grupy nie ma - błąd PT404 z bazy.
export const updateGuestGroup = async (
  id: string,
  input: GuestGroupInput,
  applyToMembers: boolean
): Promise<GuestGroup> => {
  const { data, error } = await supabase
    .rpc('update_guest_group', {
      p_group_id: id,
      p_name: input.name,
      p_address: input.address ?? undefined,
      p_default_inviter_id: input.default_inviter_id ?? undefined,
      p_default_invited_jointly: input.default_invited_jointly,
      p_apply_to_members: applyToMembers,
    })
    .select(GUEST_GROUP_SELECT_FIELDS)
    .single()

  if (error) {
    throw error
  }

  return data
}

// Aktualne wiersze osób z grupy (np. po przeniesieniu na nie "od kogo").
export const fetchGroupMembers = async (groupId: string): Promise<Guest[]> => {
  const { data, error } = await supabase
    .from('guests')
    .select(GUEST_SELECT_FIELDS)
    .eq('group_id', groupId)

  if (error) {
    throw error
  }

  return data ?? []
}

// Grupa razem z osobami (opcjonalnie) w jednej transakcji. Bez osób - goście
// zostają na liście, bez grupy (FK on delete set null).
export const deleteGuestGroup = async (id: string, deleteGuests: boolean): Promise<void> => {
  const { error } = await supabase.rpc('delete_guest_group', {
    p_group_id: id,
    p_delete_guests: deleteGuests,
  })

  if (error) {
    throw error
  }
}

// Dane do eksportu XLSX: goście z miejscem przy stole i nazwy stołów.
export const fetchGuestExportData = async (
  eventId: string
): Promise<{ guests: ExportGuest[]; groups: GuestGroup[]; tableNames: Map<string, string> }> => {
  const [guestsResult, groupsResult, tablesResult] = await Promise.all([
    supabase.from('guests').select(`${GUEST_SELECT_FIELDS}, table_id, seat_number`).eq('event_id', eventId),
    supabase.from('guest_groups').select(GUEST_GROUP_SELECT_FIELDS).eq('event_id', eventId),
    supabase.from('seating_tables').select('id, name').eq('event_id', eventId),
  ])

  if (guestsResult.error) throw guestsResult.error
  if (groupsResult.error) throw groupsResult.error
  if (tablesResult.error) throw tablesResult.error

  return {
    guests: guestsResult.data ?? [],
    groups: groupsResult.data ?? [],
    tableNames: new Map((tablesResult.data ?? []).map((table) => [table.id, table.name])),
  }
}

export type GuestImportResult = { created: number; updated: number; groups_created: number }

// Import XLSX w jednej transakcji (import_guests). Nic nie usuwa.
export const importGuests = async (
  eventId: string,
  payload: { groups: ImportGroupPayload[]; guests: ImportGuestPayload[] }
): Promise<GuestImportResult> => {
  const { data, error } = await supabase.rpc('import_guests', {
    p_event_id: eventId,
    p_groups: payload.groups as unknown as Json,
    p_guests: payload.guests as unknown as Json,
  })

  if (error) {
    throw error
  }

  return data as unknown as GuestImportResult
}
