import type { Guest, GuestGroup } from '../types/guest'
import { downloadBlob, exportFileName } from './download'
import {
  GUEST_COLUMNS,
  GUEST_SHEET,
  INFO_SHEET,
  guestExportRow,
  infoSheetRows,
  type CellValue,
  type ExportGuest,
  type ParsedSheets,
} from './guestSpreadsheet'

// Zapis i odczyt plików XLSX. Biblioteki ładujemy dopiero przy eksporcie /
// imporcie (osobne chunki, główny bundle bez zmian).

type ExportOptions = {
  eventId: string
  eventName: string
  // Kolejność wierszy = kolejność listy. Pusta lista = sam szablon.
  guests: readonly ExportGuest[]
  // Wszyscy goście (do nazw "od kogo" - także spoza eksportowanych).
  allGuests: readonly Guest[]
  groups: readonly GuestGroup[]
  tableNames: ReadonlyMap<string, string>
  template?: boolean
}

export const exportGuestsXlsx = async ({
  eventId,
  eventName,
  guests,
  allGuests,
  groups,
  tableNames,
  template = false,
}: ExportOptions) => {
  const { default: writeXlsxFile } = await import('write-excel-file/browser')

  const ctx = {
    groupsById: new Map(groups.map((group) => [group.id, group])),
    guestsById: new Map(allGuests.map((guest) => [guest.id, guest])),
    tableNames,
  }

  const header = GUEST_COLUMNS.map(({ title }) => ({
    value: title,
    fontWeight: 'bold' as const,
  }))
  const rows = guests.map((guest) => {
    const row = guestExportRow(guest, ctx)
    return GUEST_COLUMNS.map(({ key }) => toCell(row[key]))
  })
  const info = infoSheetRows({ eventId, eventName, exportedAt: new Date() }).map((row) =>
    row.map((value, index) => ({ ...toCell(value), ...(index === 0 ? { fontWeight: 'bold' as const } : {}) }))
  )

  const blob = await writeXlsxFile([
    {
      sheet: GUEST_SHEET,
      data: [header, ...rows],
      columns: GUEST_COLUMNS.map(({ width }) => ({ width })),
      stickyRowsCount: 1,
    },
    {
      sheet: INFO_SHEET,
      data: info,
      columns: [{ width: 16 }, { width: 60 }],
    },
  ]).toBlob()

  downloadBlob(blob, exportFileName(template ? 'goscie-szablon' : 'goscie', eventName, 'xlsx'))
}

const toCell = (value: CellValue) => {
  if (value === null || value === '') return { value: undefined }
  if (value instanceof Date) return { value, type: Date, format: 'yyyy-mm-dd hh:mm' }
  if (typeof value === 'number') return { value, type: Number }
  if (typeof value === 'boolean') return { value, type: Boolean }
  return { value, type: String }
}

export const readGuestFile = async (file: File): Promise<ParsedSheets> => {
  const { default: readXlsxFile } = await import('read-excel-file/browser')
  const sheets = await readXlsxFile(file, { trim: false })
  return sheets.map(({ sheet, data }) => ({ name: sheet, rows: data }))
}
