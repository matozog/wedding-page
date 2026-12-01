import {
  AGE_GROUP_LABELS,
  AGE_GROUP_OPTIONS,
  ATTENDANCE_LABELS,
  ATTENDANCE_OPTIONS,
  GUEST_EMAIL_PATTERN,
  GUEST_LIMITS,
  guestDisplayName,
  type Attendance,
  type Guest,
  type GuestAgeGroup,
  type GuestGroup,
} from '../types/guest'

// -----------------------------------------------------------------------------
// Lista gości w XLSX - kolumny, wiersze eksportu i parsowanie importu.
// Czysta logika (bez biblioteki XLSX i bez Supabase), komórki jako proste
// wartości: string | number | boolean | Date | null.
//
// Arkusz "Goście" - jeden wiersz na osobę. Kolumna ID wiąże wiersz z gościem
// przy ponownym imporcie. Arkusz "Informacje" - format, wersja i wydarzenie
// (import z innego wydarzenia ignoruje ID i dodaje wszystkich jako nowych).
// -----------------------------------------------------------------------------

export const GUEST_SHEET = 'Goście'
export const INFO_SHEET = 'Informacje'
export const GUEST_FILE_FORMAT = 'wedding-page/guests'
export const GUEST_FILE_VERSION = 1
export const IMPORT_MAX_ROWS = 2000

export const JOINT_LABEL = 'Wspólny'
const YES = 'tak'
const NO = 'nie'

export type CellValue = string | number | boolean | Date | null

export type GuestColumnKey =
  | 'group'
  | 'first_name'
  | 'last_name'
  | 'attendance'
  | 'age_group'
  | 'is_plus_one'
  | 'companion_of'
  | 'is_inviter'
  | 'inviter'
  | 'phone'
  | 'email'
  | 'address'
  | 'needs_accommodation'
  | 'needs_transport'
  | 'notes'
  | 'table'
  | 'seat'
  | 'id'

// Kolejność = kolejność kolumn w pliku. width - szerokość w znakach.
export const GUEST_COLUMNS: readonly { key: GuestColumnKey; title: string; width: number }[] = [
  { key: 'group', title: 'Grupa', width: 22 },
  { key: 'first_name', title: 'Imię', width: 16 },
  { key: 'last_name', title: 'Nazwisko', width: 18 },
  { key: 'attendance', title: 'Obecność', width: 18 },
  { key: 'age_group', title: 'Wiek', width: 11 },
  { key: 'is_plus_one', title: 'Osoba towarzysząca', width: 12 },
  { key: 'companion_of', title: 'Towarzyszy osobie', width: 20 },
  { key: 'is_inviter', title: 'Zapraszający', width: 12 },
  { key: 'inviter', title: 'Od kogo', width: 20 },
  { key: 'phone', title: 'Telefon', width: 16 },
  { key: 'email', title: 'E-mail', width: 26 },
  { key: 'address', title: 'Adres', width: 34 },
  { key: 'needs_accommodation', title: 'Nocleg', width: 9 },
  { key: 'needs_transport', title: 'Transport', width: 10 },
  { key: 'notes', title: 'Notatki', width: 40 },
  { key: 'table', title: 'Stół', width: 14 },
  { key: 'seat', title: 'Miejsce', width: 9 },
  { key: 'id', title: 'ID (nie zmieniaj)', width: 38 },
]

// -----------------------------------------------------------------------------
// Eksport
// -----------------------------------------------------------------------------
export type ExportGuest = Guest & { table_id: string | null; seat_number: number | null }

type ExportContext = {
  groupsById: ReadonlyMap<string, GuestGroup>
  guestsById: ReadonlyMap<string, Pick<Guest, 'first_name' | 'last_name' | 'is_plus_one'>>
  tableNames: ReadonlyMap<string, string>
}

const yesNo = (value: boolean) => (value ? YES : NO)

export const guestExportRow = (guest: ExportGuest, ctx: ExportContext): Record<GuestColumnKey, CellValue> => {
  const group = guest.group_id ? ctx.groupsById.get(guest.group_id) : undefined
  const inviter = guest.invited_by_guest_id ? ctx.guestsById.get(guest.invited_by_guest_id) : undefined
  const companionOf = guest.companion_of_guest_id ? ctx.guestsById.get(guest.companion_of_guest_id) : undefined

  return {
    group: group?.name ?? null,
    first_name: guest.first_name,
    last_name: guest.last_name,
    attendance: ATTENDANCE_LABELS[guest.attendance],
    age_group: AGE_GROUP_LABELS[guest.age_group],
    is_plus_one: yesNo(guest.is_plus_one),
    companion_of: companionOf ? guestDisplayName(companionOf) : null,
    is_inviter: yesNo(guest.is_inviter),
    inviter: guest.invited_jointly ? JOINT_LABEL : inviter ? guestDisplayName(inviter) : null,
    phone: guest.phone,
    email: guest.email,
    // Adres osoby, a bez niego adres grupy (import zapisze go z powrotem
    // jako dziedziczony, gdy jest równy adresowi grupy).
    address: guest.address ?? group?.address ?? null,
    needs_accommodation: yesNo(guest.needs_accommodation),
    needs_transport: yesNo(guest.needs_transport),
    notes: guest.notes,
    table: guest.table_id ? (ctx.tableNames.get(guest.table_id) ?? null) : null,
    seat: guest.table_id && guest.seat_number ? guest.seat_number : null,
    id: guest.id,
  }
}

export type GuestFileInfo = {
  eventId: string
  eventName: string
  exportedAt: Date
}

export const infoSheetRows = (info: GuestFileInfo): CellValue[][] => [
  ['Format', GUEST_FILE_FORMAT],
  ['Wersja', GUEST_FILE_VERSION],
  ['Wydarzenie', info.eventName],
  ['ID wydarzenia', info.eventId],
  ['Data eksportu', info.exportedAt],
  [],
  ['Import', 'Wiersz z ID aktualizuje gościa, wiersz bez ID dodaje nowego. Goście spoza pliku zostają bez zmian.'],
  ['', 'Kolumny Stół i Miejsce są tylko informacyjne - plan stołów przywraca się z kopii JSON w edytorze planu.'],
  ['', 'Kolumna Towarzyszy osobie jest tylko informacyjna - pary ustawia się na liście gości.'],
  ['', `Obecność: ${ATTENDANCE_OPTIONS.map(({ label }) => label).join(', ')}.`],
  ['', `Wiek: ${AGE_GROUP_OPTIONS.map(({ label }) => label).join(', ')}. Pola tak/nie: „tak” albo puste.`],
  ['', `Od kogo: imię i nazwisko osoby oznaczonej jako zapraszający albo „${JOINT_LABEL}”.`],
]

// -----------------------------------------------------------------------------
// Import - parsowanie i porównanie z aktualną listą
// -----------------------------------------------------------------------------
export type ImportGroupPayload = { key: string; name: string }

export type ImportGuestPayload = {
  id: string | null
  key: string
  group_id: string | null
  group_key: string | null
  inviter_id: string | null
  inviter_key: string | null
  invited_jointly: boolean
  first_name: string | null
  last_name: string | null
  attendance: Attendance
  age_group: GuestAgeGroup
  is_plus_one: boolean
  is_inviter: boolean
  phone: string | null
  email: string | null
  address: string | null
  needs_accommodation: boolean
  needs_transport: boolean
  notes: string | null
  // Aktualizacja: wersja gościa z chwili podglądu - zmiana w międzyczasie
  // wycofuje cały import (PT409).
  expected_details_updated_at?: string
}

export type ImportRowError = { row: number; message: string }

export type GuestImportPlan = {
  // Plik z innego wydarzenia - ID pominięte, wszyscy dodani jako nowi.
  foreignFile: boolean
  fileEventName: string | null
  errors: ImportRowError[]
  created: number
  updated: number
  unchanged: number
  newGroups: string[]
  // Data eksportu z arkusza informacji (null - brak, np. szablon / własny plik).
  exportedAt: Date | null
  // Zmienione wiersze, których gości ktoś zmienił w aplikacji po eksporcie
  // pliku - import cofnąłby te zmiany. Wliczone w updated.
  changedSinceExport: ChangedSinceExport[]
  // Do RPC import_guests - tylko nowe i zmienione wiersze.
  payload: { groups: ImportGroupPayload[]; guests: ImportGuestPayload[] }
}

// key = ID gościa (zmienione wiersze zawsze mają ID).
export type ChangedSinceExport = { row: number; key: string; name: string; changedAt: string }

// ID gości do pominięcia (domyślnie: zmienieni po eksporcie). Plan liczy się
// wtedy od nowa (planGuestImport z skipIds), a nie przez wycięcie wierszy z
// gotowego planu - inne wiersze mogą zależeć od pominiętych (np. "Od kogo"
// wskazuje osobę, która zapraszającą zostaje dopiero w pliku).
export const skippedGuestIds = (plan: GuestImportPlan): ReadonlySet<string> =>
  new Set(plan.changedSinceExport.map((item) => item.key))

export type ParsedSheets = { name: string; rows: CellValue[][] }[]

const normalizeKey = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pl')

const cellText = (value: CellValue | undefined): string => {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'boolean') return value ? YES : NO
  return String(value).trim()
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PHONE_PATTERN = /^[0-9+()\-\s]*$/

const TRUE_VALUES = new Set(['tak', 't', 'x', '1', 'true', 'yes', 'y', 'prawda'])
const FALSE_VALUES = new Set(['', 'nie', 'n', '0', 'false', 'no', 'fałsz', '-'])

const headerKeyOf = (title: string): GuestColumnKey | null => {
  const normalized = normalizeKey(title).replace(/\s*\(.*\)$/, '')
  const column = GUEST_COLUMNS.find(
    (item) => normalizeKey(item.title).replace(/\s*\(.*\)$/, '') === normalized
  )
  return column?.key ?? null
}

const attendanceByLabel = new Map<string, Attendance>(
  ATTENDANCE_OPTIONS.flatMap(({ value, label }) => [
    [normalizeKey(label), value],
    [normalizeKey(value), value],
  ])
)

const ageGroupByLabel = new Map<string, GuestAgeGroup>(
  AGE_GROUP_OPTIONS.flatMap(({ value, label }) => [
    [normalizeKey(label), value],
    [normalizeKey(value), value],
  ])
)

const readInfo = (sheets: ParsedSheets) => {
  const sheet = sheets.find((item) => normalizeKey(item.name) === normalizeKey(INFO_SHEET))
  if (!sheet) return null

  const values = new Map(sheet.rows.map((row) => [normalizeKey(cellText(row[0])), row[1] ?? null]))
  if (cellText(values.get('format') ?? null) !== GUEST_FILE_FORMAT) return null

  return {
    version: Number(values.get('wersja')),
    eventId: cellText(values.get('id wydarzenia') ?? null),
    eventName: cellText(values.get('wydarzenie') ?? null) || null,
    exportedAt: cellDate(values.get('data eksportu') ?? null),
  }
}

// Data z komórki: Date albo liczba seryjna Excela (dni od 1899-12-30, UTC).
const cellDate = (value: CellValue | null): Date | null => {
  const date =
    value instanceof Date
      ? value
      : typeof value === 'number'
        ? new Date(Math.round((value - 25569) * 86400000))
        : null
  return date && !Number.isNaN(date.getTime()) ? date : null
}

type ParsedRow = {
  row: number
  id: string | null
  groupName: string | null
  first_name: string | null
  last_name: string | null
  attendance: Attendance
  age_group: GuestAgeGroup
  is_plus_one: boolean
  is_inviter: boolean
  inviter: string
  phone: string | null
  email: string | null
  address: string | null
  needs_accommodation: boolean
  needs_transport: boolean
  notes: string | null
}

export class GuestFileError extends Error {}

type ImportContext = {
  eventId: string
  guests: readonly Guest[]
  groups: readonly GuestGroup[]
}

type ImportOptions = {
  // Wiersze tych gości zostają jak w bazie: bez zapisu, a "Od kogo" innych
  // wierszy widzi ich stan z bazy (np. czy są zapraszającymi).
  skipIds?: ReadonlySet<string>
}

export const planGuestImport = (
  sheets: ParsedSheets,
  ctx: ImportContext,
  { skipIds }: ImportOptions = {}
): GuestImportPlan => {
  const info = readInfo(sheets)

  if (info && info.version > GUEST_FILE_VERSION) {
    throw new GuestFileError('Plik pochodzi z nowszej wersji aplikacji. Odśwież stronę i spróbuj ponownie.')
  }

  const sheet =
    sheets.find((item) => normalizeKey(item.name) === normalizeKey(GUEST_SHEET)) ??
    sheets.find((item) => normalizeKey(item.name) !== normalizeKey(INFO_SHEET))

  if (!sheet) {
    throw new GuestFileError('W pliku nie ma arkusza z listą gości.')
  }

  // Nagłówek - pierwszy niepusty wiersz.
  const headerIndex = sheet.rows.findIndex((row) => row.some((cell) => cellText(cell) !== ''))
  const header = headerIndex >= 0 ? sheet.rows[headerIndex] : []
  const columnIndex = new Map<GuestColumnKey, number>()
  header.forEach((cell, index) => {
    const key = headerKeyOf(cellText(cell))
    if (key && !columnIndex.has(key)) columnIndex.set(key, index)
  })

  if (!columnIndex.has('first_name')) {
    throw new GuestFileError(`Nie znaleziono kolumny „Imię”. Pobierz szablon i uzupełnij go.`)
  }

  // Plik z innego wydarzenia - ID pomijamy, wszyscy są nowi. Plik bez
  // arkusza informacji (np. własny) - ID używamy tylko, gdy pasują do gości.
  const foreignFile = info !== null && info.eventId !== ctx.eventId
  const guestsById = new Map(ctx.guests.map((guest) => [guest.id, guest]))
  const errors: ImportRowError[] = []
  const parsed: ParsedRow[] = []

  const dataRows = sheet.rows.slice(headerIndex + 1)
  if (dataRows.length > IMPORT_MAX_ROWS) {
    throw new GuestFileError(`Plik może mieć najwyżej ${IMPORT_MAX_ROWS} wierszy.`)
  }

  dataRows.forEach((cells, offset) => {
    const row = headerIndex + offset + 2
    const get = (key: GuestColumnKey) => {
      const index = columnIndex.get(key)
      return index === undefined ? '' : cellText(cells[index])
    }

    if (
      GUEST_COLUMNS.every(
        ({ key }) => key === 'id' || key === 'seat' || key === 'table' || key === 'companion_of' || get(key) === ''
      )
    ) {
      return
    }

    const rowErrors: string[] = []
    const text = (key: GuestColumnKey, label: string, max: number) => {
      const value = get(key)
      if (value.length > max) rowErrors.push(`${label}: maksymalnie ${max} znaków.`)
      return value === '' ? null : value
    }
    const flag = (key: GuestColumnKey, label: string) => {
      const value = normalizeKey(get(key))
      if (TRUE_VALUES.has(value)) return true
      if (!FALSE_VALUES.has(value)) rowErrors.push(`${label}: wpisz „tak” albo zostaw puste.`)
      return false
    }

    const attendanceText = normalizeKey(get('attendance'))
    const attendance = attendanceText === '' ? 'UNKNOWN' : attendanceByLabel.get(attendanceText)
    if (!attendance) rowErrors.push(`Obecność: nieznana wartość „${get('attendance')}”.`)

    const ageText = normalizeKey(get('age_group'))
    const ageGroup = ageText === '' ? 'ADULT' : ageGroupByLabel.get(ageText)
    if (!ageGroup) rowErrors.push(`Wiek: nieznana wartość „${get('age_group')}”.`)

    const isPlusOne = flag('is_plus_one', 'Osoba towarzysząca')
    const firstName = text('first_name', 'Imię', GUEST_LIMITS.name)
    if (!firstName && !isPlusOne) rowErrors.push('Podaj imię (albo oznacz osobę towarzyszącą).')

    const phone = text('phone', 'Telefon', GUEST_LIMITS.phone)
    if (phone && !PHONE_PATTERN.test(phone)) rowErrors.push('Telefon: dozwolone cyfry, spacje i znaki + ( ) -')

    const email = text('email', 'E-mail', GUEST_LIMITS.email)?.toLowerCase() ?? null
    if (email && !GUEST_EMAIL_PATTERN.test(email)) rowErrors.push('E-mail: niepoprawny adres.')

    const notesRaw = get('notes')
    const notes = notesRaw === '' ? null : notesRaw
    if (notes && notes.length > GUEST_LIMITS.notes) {
      rowErrors.push(`Notatki: maksymalnie ${GUEST_LIMITS.notes} znaków.`)
    }

    const idText = get('id')
    const id =
      foreignFile || idText === '' || (!info && !guestsById.has(idText)) ? null : idText
    if (id && !UUID_PATTERN.test(id)) rowErrors.push('ID: niepoprawna wartość (nie zmieniaj tej kolumny).')

    const result: ParsedRow = {
      row,
      id,
      groupName: text('group', 'Grupa', GUEST_LIMITS.groupName),
      first_name: firstName,
      last_name: text('last_name', 'Nazwisko', GUEST_LIMITS.name),
      attendance: attendance ?? 'UNKNOWN',
      age_group: ageGroup ?? 'ADULT',
      is_plus_one: isPlusOne,
      is_inviter: flag('is_inviter', 'Zapraszający'),
      inviter: get('inviter'),
      phone,
      email,
      address: text('address', 'Adres', GUEST_LIMITS.address),
      needs_accommodation: flag('needs_accommodation', 'Nocleg'),
      needs_transport: flag('needs_transport', 'Transport'),
      notes,
    }

    rowErrors.forEach((message) => errors.push({ row, message }))
    parsed.push(result)
  })

  // --- ID ---------------------------------------------------------------------
  const seenIds = new Map<string, number>()
  for (const item of parsed) {
    if (!item.id || !UUID_PATTERN.test(item.id)) continue
    if (!guestsById.has(item.id)) {
      errors.push({
        row: item.row,
        message: 'Nie ma już gościa o tym ID (mógł zostać usunięty). Wyczyść komórkę ID, aby dodać go jako nowego.',
      })
    }
    const earlier = seenIds.get(item.id)
    if (earlier !== undefined) {
      errors.push({ row: item.row, message: `To samo ID co w wierszu ${earlier}.` })
    }
    seenIds.set(item.id, item.row)
  }

  // Pominięci goście zostają jak w bazie - dalej tylko wiersze do zapisu.
  const rows = skipIds?.size ? parsed.filter((item) => !(item.id && skipIds.has(item.id))) : parsed

  // --- grupy ------------------------------------------------------------------
  const existingGroups = new Map<string, GuestGroup[]>()
  for (const group of ctx.groups) {
    const key = normalizeKey(group.name)
    existingGroups.set(key, [...(existingGroups.get(key) ?? []), group])
  }
  const newGroups = new Map<string, ImportGroupPayload>()
  const groupRef = (item: ParsedRow): { group_id: string | null; group_key: string | null; group: GuestGroup | null } => {
    if (!item.groupName) return { group_id: null, group_key: null, group: null }
    const key = normalizeKey(item.groupName)
    const matches = existingGroups.get(key) ?? []
    if (matches.length > 1) {
      errors.push({ row: item.row, message: `Grupa „${item.groupName}”: kilka grup ma tę nazwę - zmień nazwę jednej z nich.` })
      return { group_id: null, group_key: null, group: null }
    }
    if (matches.length === 1) return { group_id: matches[0].id, group_key: null, group: matches[0] }
    let created = newGroups.get(key)
    if (!created) {
      created = { key: `g${newGroups.size + 1}`, name: item.groupName }
      newGroups.set(key, created)
    }
    return { group_id: null, group_key: created.key, group: null }
  }

  // --- osoby zapraszające (stan po imporcie) ----------------------------------
  const inFile = new Set(rows.map((item) => item.id).filter((id): id is string => id !== null))
  const rowKey = (item: ParsedRow) => item.id ?? `r${item.row}`
  const inviters = new Map<string, { id: string | null; key: string }[]>()
  const addInviter = (name: string, ref: { id: string | null; key: string }) => {
    const key = normalizeKey(name)
    inviters.set(key, [...(inviters.get(key) ?? []), ref])
  }
  for (const guest of ctx.guests) {
    if (guest.is_inviter && !inFile.has(guest.id)) {
      addInviter(guestDisplayName(guest), { id: guest.id, key: guest.id })
    }
  }
  for (const item of rows) {
    if (item.is_inviter) {
      addInviter(guestDisplayName(item), { id: item.id, key: rowKey(item) })
    }
  }

  // --- wiersze do zapisu ------------------------------------------------------
  const payloadGuests: ImportGuestPayload[] = []
  let created = 0
  let updated = 0
  let unchanged = 0
  const changedSinceExport: ChangedSinceExport[] = []
  const exportedAt = !foreignFile ? (info?.exportedAt ?? null) : null

  for (const item of rows) {
    const { group_id, group_key, group } = groupRef(item)

    let inviterId: string | null = null
    let inviterKey: string | null = null
    let jointly = false
    if (item.inviter !== '') {
      if (normalizeKey(item.inviter) === normalizeKey(JOINT_LABEL)) {
        jointly = true
      } else {
        const matches = inviters.get(normalizeKey(item.inviter)) ?? []
        if (matches.length === 0) {
          errors.push({
            row: item.row,
            message: `Od kogo: nie ma osoby zapraszającej „${item.inviter}” (oznacz ją w kolumnie Zapraszający).`,
          })
        } else if (matches.length > 1) {
          errors.push({ row: item.row, message: `Od kogo: kilka osób zapraszających nazywa się „${item.inviter}”.` })
        } else if (matches[0].key === rowKey(item)) {
          errors.push({ row: item.row, message: 'Od kogo: osoba nie może zapraszać samej siebie.' })
        } else if (matches[0].id) {
          inviterId = matches[0].id
        } else {
          inviterKey = matches[0].key
        }
      }
    }

    // Adres równy adresowi grupy = dziedziczony z grupy.
    const address = group && item.address && group.address === item.address ? null : item.address

    const payload: ImportGuestPayload = {
      id: item.id,
      key: rowKey(item),
      group_id,
      group_key,
      inviter_id: inviterId,
      inviter_key: inviterKey,
      invited_jointly: jointly,
      first_name: item.first_name,
      last_name: item.last_name,
      attendance: item.attendance,
      age_group: item.age_group,
      is_plus_one: item.is_plus_one,
      is_inviter: item.is_inviter,
      phone: item.phone,
      email: item.email,
      address,
      needs_accommodation: item.needs_accommodation,
      needs_transport: item.needs_transport,
      notes: item.notes,
    }

    const current = item.id ? guestsById.get(item.id) : undefined
    if (!current) {
      created += 1
      payloadGuests.push(payload)
    } else if (isSameGuest(current, payload)) {
      unchanged += 1
    } else {
      updated += 1
      payloadGuests.push({ ...payload, expected_details_updated_at: current.details_updated_at })
      if (exportedAt && new Date(current.details_updated_at).getTime() > exportedAt.getTime()) {
        changedSinceExport.push({
          row: item.row,
          key: payload.key,
          name: guestDisplayName(current),
          changedAt: current.details_updated_at,
        })
      }
    }
  }

  errors.sort((a, b) => a.row - b.row)

  return {
    foreignFile,
    fileEventName: info?.eventName ?? null,
    errors,
    created,
    updated,
    unchanged,
    newGroups: [...newGroups.values()].map((group) => group.name),
    exportedAt,
    changedSinceExport,
    payload: { groups: [...newGroups.values()], guests: payloadGuests },
  }
}

const isSameGuest = (guest: Guest, row: ImportGuestPayload) =>
  row.group_key === null &&
  row.inviter_key === null &&
  guest.group_id === row.group_id &&
  guest.invited_by_guest_id === row.inviter_id &&
  guest.invited_jointly === row.invited_jointly &&
  guest.first_name === row.first_name &&
  guest.last_name === row.last_name &&
  guest.attendance === row.attendance &&
  guest.age_group === row.age_group &&
  guest.is_plus_one === row.is_plus_one &&
  guest.is_inviter === row.is_inviter &&
  guest.phone === row.phone &&
  guest.email === row.email &&
  guest.address === row.address &&
  guest.needs_accommodation === row.needs_accommodation &&
  guest.needs_transport === row.needs_transport &&
  guest.notes === row.notes
