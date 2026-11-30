import { AlertTriangle, Download, FileUp, Loader2 } from 'lucide-react'
import { useRef, useState, type ChangeEvent } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { downloadBlob, exportFileName } from '@/lib/download'
import { countPl } from '@/lib/plural'
import {
  SEATING_FILE_MAX_SIZE,
  SeatingFileError,
  buildSeatingBackup,
  parseSeatingBackup,
  type SeatingBackup,
} from '@/lib/seatingBackup'
import { fetchSeatingPlan, importSeatingPlan } from '@/lib/seatingApi'
import type { SeatedGuest } from '@/types/seating'

type SeatingBackupControlsProps = {
  eventId: string
  eventName: string
  // Niezapisany układ - kopia i import działają na zapisanym planie.
  dirty: boolean
  guests: readonly SeatedGuest[]
  onImported: () => Promise<void> | void
  onError: (message: string | null) => void
  onNotice: (message: string | null) => void
}

type PendingImport = {
  fileName: string
  backup: SeatingBackup
  foreign: boolean
  // Miejsca do przywrócenia (z innego wydarzenia - żadne).
  seats: SeatingBackup['seats']
  // Osoby z kopii, których nie ma już na liście gości.
  missing: string[]
}

const formatDate = (iso: string) => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? null
    : date.toLocaleString('pl-PL', { dateStyle: 'medium', timeStyle: 'short' })
}

// Kopia zapasowa planu sali: pobranie JSON i przywrócenie z pliku.
export function SeatingBackupControls({
  eventId,
  eventName,
  dirty,
  guests,
  onImported,
  onError,
  onNotice,
}: SeatingBackupControlsProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [exporting, setExporting] = useState(false)
  const [pending, setPending] = useState<PendingImport | null>(null)
  const dirtyHint = dirty ? 'Najpierw zapisz albo odrzuć zmiany układu.' : undefined

  const handleExport = async () => {
    if (exporting) return
    setExporting(true)
    onError(null)
    try {
      const plan = await fetchSeatingPlan(eventId)
      if (!plan) throw new Error('Seating plan not available')
      const backup = buildSeatingBackup(plan, { id: eventId, name: eventName })
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
      downloadBlob(blob, exportFileName('plan-stolow', eventName, 'json'))
    } catch (err) {
      console.error('Seating export error:', err)
      onError('Nie udało się pobrać kopii planu.')
    } finally {
      setExporting(false)
    }
  }

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    onError(null)
    onNotice(null)

    if (file.size > SEATING_FILE_MAX_SIZE) {
      onError('Plik jest za duży (maksymalnie 2 MB).')
      return
    }

    try {
      const backup = parseSeatingBackup(await file.text())
      const foreign = backup.event.id !== eventId
      const known = new Set(guests.map((guest) => guest.id))
      const seats = foreign ? [] : backup.seats
      const missing = seats
        .filter((seat) => !known.has(seat.guest_id))
        .map((seat) => seat.guest_name || 'Osoba bez imienia')
      setPending({ fileName: file.name, backup, foreign, seats, missing })
    } catch (err) {
      console.error('Seating backup read error:', err)
      onError(err instanceof SeatingFileError ? err.message : 'Nie udało się odczytać pliku.')
    }
  }

  const handleImport = async () => {
    if (!pending) return
    const result = await importSeatingPlan(eventId, { ...pending.backup, seats: pending.seats })
    await onImported()
    onNotice(
      pending.foreign
        ? 'Wczytano układ sali z innego wydarzenia. Usadź gości od nowa.'
        : `Plan przywrócony. Posadzono: ${countPl(result.seated, 'osobę', 'osoby', 'osób')}` +
            (result.skipped > 0
              ? `, pominięto ${countPl(result.skipped, 'miejsce', 'miejsca', 'miejsc')} z kopii.`
              : '.')
    )
  }

  const currentSeated = guests.filter((guest) => guest.table_id).length
  const exportedAt = pending ? formatDate(pending.backup.exported_at) : null

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={dirty || exporting}
        title={dirtyHint ?? 'Pobierz kopię zapisanego planu (JSON)'}
        onClick={() => void handleExport()}
      >
        {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
        Kopia
      </Button>
      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => void handleFile(event)}
      />
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={dirty}
        title={dirtyHint ?? 'Przywróć plan z kopii (JSON)'}
        onClick={() => inputRef.current?.click()}
      >
        <FileUp className="size-4" />
        Przywróć
      </Button>

      <ConfirmDialog
        open={pending !== null}
        title="Przywrócić plan z kopii?"
        description="Obecny plan sali zostanie zastąpiony planem z pliku. Tej operacji nie można cofnąć - jeśli chcesz, najpierw pobierz kopię obecnego planu."
        confirmLabel="Zastąp plan"
        destructive
        errorMessage="Nie udało się przywrócić planu. Obecny plan nie został zmieniony."
        onOpenChange={(open) => !open && setPending(null)}
        onConfirm={handleImport}
      >
        {pending && (
          <div className="mt-4 flex flex-col gap-3 text-sm">
            <ul className="flex flex-col gap-1">
              <li>
                <span className="text-muted-foreground">Plik:</span> {pending.fileName}
              </li>
              <li>
                <span className="text-muted-foreground">Wydarzenie:</span> {pending.backup.event.name}
                {exportedAt ? `, kopia z ${exportedAt}` : ''}
              </li>
              <li>
                {countPl(pending.backup.tables.length, 'stół', 'stoły', 'stołów')},{' '}
                {countPl(pending.backup.landmarks.length, 'element', 'elementy', 'elementów')} tła
                {pending.foreign ? '' : `, ${countPl(pending.seats.length, 'zajęte miejsce', 'zajęte miejsca', 'zajętych miejsc')}`}
              </li>
              {currentSeated > 0 && (
                <li>Obecnie posadzonych: {currentSeated} - ich miejsca zostaną zastąpione.</li>
              )}
            </ul>

            {pending.foreign && (
              <p className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                Plik pochodzi z innego wydarzenia - przeniesiony zostanie tylko układ sali, bez miejsc gości.
              </p>
            )}

            {pending.missing.length > 0 && (
              <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
                <p>
                  {pending.missing.length === 1
                    ? 'Tej osoby z kopii nie ma już na liście gości - nie zostanie posadzona:'
                    : `${countPl(pending.missing.length, 'osoba', 'osoby', 'osób')} z kopii nie ma już na liście gości - nie zostaną posadzone:`}
                </p>
                <p className="mt-1 max-h-24 overflow-y-auto">{pending.missing.join(', ')}</p>
              </div>
            )}
          </div>
        )}
      </ConfirmDialog>
    </>
  )
}
