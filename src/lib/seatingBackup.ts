import {
  SEATING_LIMITS,
  SHAPE_OPTIONS,
  type SeatAssignment,
  type SeatingLandmark,
  type SeatingPlan,
  type SeatingRoom,
  type SeatingTable,
} from '../types/seating'

// -----------------------------------------------------------------------------
// Kopia zapasowa planu sali (JSON). Import zastępuje cały plan
// (import_seating_plan). Miejsca wiążą się z gośćmi po ID - przywracamy je
// tylko w tym samym wydarzeniu; z innego wydarzenia przenosi się sam układ.
// -----------------------------------------------------------------------------

export const SEATING_FILE_FORMAT = 'wedding-page/seating-plan'
export const SEATING_FILE_VERSION = 1
export const SEATING_FILE_MAX_SIZE = 2 * 1024 * 1024

export type SeatingBackup = {
  format: typeof SEATING_FILE_FORMAT
  version: number
  exported_at: string
  event: { id: string; name: string }
  room: SeatingRoom
  tables: SeatingTable[]
  landmarks: Omit<SeatingLandmark, 'id'>[]
  seats: SeatAssignment[]
}

export const buildSeatingBackup = (
  plan: SeatingPlan,
  event: { id: string; name: string },
  exportedAt = new Date()
): SeatingBackup => ({
  format: SEATING_FILE_FORMAT,
  version: SEATING_FILE_VERSION,
  exported_at: exportedAt.toISOString(),
  event,
  room: plan.room,
  tables: plan.tables,
  landmarks: plan.landmarks.map(({ label, x, y, width, height, rotation }) => ({
    label,
    x,
    y,
    width,
    height,
    rotation,
  })),
  seats: plan.seats,
})

export class SeatingFileError extends Error {}

type Obj = Record<string, unknown>

const isObject = (value: unknown): value is Obj =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

const SHAPES = new Set<string>(SHAPE_OPTIONS.map(({ value }) => value))

const fail = (message = 'Plik nie jest poprawną kopią planu sali.'): never => {
  throw new SeatingFileError(message)
}

// Walidacja kształtu pliku. Wartości (limity, nazwy, pojemności) sprawdza
// dodatkowo baza przy imporcie.
export const parseSeatingBackup = (text: string): SeatingBackup => {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return fail('Plik nie jest poprawnym plikiem JSON.')
  }

  if (!isObject(data) || data.format !== SEATING_FILE_FORMAT) return fail()
  if (!isNumber(data.version)) return fail()
  if (data.version > SEATING_FILE_VERSION) {
    return fail('Plik pochodzi z nowszej wersji aplikacji. Odśwież stronę i spróbuj ponownie.')
  }

  const { event, room, tables, landmarks, seats } = data
  if (!isObject(event) || typeof event.id !== 'string' || typeof event.name !== 'string') return fail()
  if (!isObject(room) || !isNumber(room.width) || !isNumber(room.height)) return fail()
  if (!Array.isArray(tables) || !Array.isArray(landmarks) || !Array.isArray(seats)) return fail()

  if (tables.length > SEATING_LIMITS.tables) {
    return fail(`Plan może mieć najwyżej ${SEATING_LIMITS.tables} stołów.`)
  }
  if (landmarks.length > SEATING_LIMITS.landmarks) {
    return fail(`Plan może mieć najwyżej ${SEATING_LIMITS.landmarks} elementów tła.`)
  }

  const parsedTables = tables.map((table): SeatingTable => {
    if (
      !isObject(table) ||
      typeof table.id !== 'string' ||
      typeof table.name !== 'string' ||
      typeof table.shape !== 'string' ||
      !SHAPES.has(table.shape) ||
      !isNumber(table.capacity) ||
      !isNumber(table.x) ||
      !isNumber(table.y)
    ) {
      return fail()
    }
    return {
      id: table.id,
      name: table.name,
      shape: table.shape as SeatingTable['shape'],
      capacity: table.capacity,
      x: table.x,
      y: table.y,
      rotation: isNumber(table.rotation) ? table.rotation : 0,
      seat_config: isObject(table.seat_config) ? (table.seat_config as SeatingTable['seat_config']) : {},
    }
  })

  if (new Set(parsedTables.map((table) => table.id)).size !== parsedTables.length) return fail()

  const parsedLandmarks = landmarks.map((landmark) => {
    if (
      !isObject(landmark) ||
      typeof landmark.label !== 'string' ||
      !isNumber(landmark.x) ||
      !isNumber(landmark.y) ||
      !isNumber(landmark.width) ||
      !isNumber(landmark.height)
    ) {
      return fail()
    }
    return {
      label: landmark.label,
      x: landmark.x,
      y: landmark.y,
      width: landmark.width,
      height: landmark.height,
      rotation: isNumber(landmark.rotation) ? landmark.rotation : 0,
    }
  })

  const parsedSeats = seats.map((seat): SeatAssignment => {
    if (
      !isObject(seat) ||
      typeof seat.table_id !== 'string' ||
      !isNumber(seat.seat_number) ||
      typeof seat.guest_id !== 'string'
    ) {
      return fail()
    }
    return {
      table_id: seat.table_id,
      seat_number: seat.seat_number,
      guest_id: seat.guest_id,
      guest_name: typeof seat.guest_name === 'string' ? seat.guest_name : '',
    }
  })

  return {
    format: SEATING_FILE_FORMAT,
    version: data.version,
    exported_at: typeof data.exported_at === 'string' ? data.exported_at : '',
    event: { id: event.id, name: event.name },
    room: { width: room.width, height: room.height },
    tables: parsedTables,
    landmarks: parsedLandmarks,
    seats: parsedSeats,
  }
}
