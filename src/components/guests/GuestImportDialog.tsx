import { AlertTriangle, FileUp, Loader2, Upload } from 'lucide-react'
import { useId, useRef, useState, type ChangeEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ErrorMessage } from '@/components/ui/ErrorMessage'
import { fetchGuestList, importGuests } from '@/lib/guestsApi'
import { GuestFileError, planGuestImport, type GuestImportPlan } from '@/lib/guestSpreadsheet'
import { readGuestFile } from '@/lib/guestXlsx'
import { countPl } from '@/lib/plural'

const MAX_FILE_SIZE = 5 * 1024 * 1024
const SHOWN_ERRORS = 50

type GuestImportDialogProps = {
  open: boolean
  eventId: string
  onOpenChange: (open: boolean) => void
  // Po imporcie - odświeżenie listy.
  onImported: () => Promise<void> | void
}

type Step =
  | { kind: 'pick' }
  | { kind: 'reading'; fileName: string }
  | { kind: 'preview'; fileName: string; plan: GuestImportPlan }

export function GuestImportDialog({ open, eventId, onOpenChange, onImported }: GuestImportDialogProps) {
  const id = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [step, setStep] = useState<Step>({ kind: 'pick' })
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const busyRef = useRef(false)

  const reset = () => {
    setStep({ kind: 'pick' })
    setError(null)
    if (inputRef.current) inputRef.current.value = ''
  }

  const handleOpenChange = (next: boolean) => {
    if (saving) return
    if (!next) reset()
    onOpenChange(next)
  }

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return

    setError(null)
    if (file.size > MAX_FILE_SIZE) {
      setError('Plik jest za duży (maksymalnie 5 MB).')
      event.target.value = ''
      return
    }

    setStep({ kind: 'reading', fileName: file.name })
    try {
      // Porównujemy z aktualnym stanem bazy, nie z listą wczytaną wcześniej.
      const [sheets, current] = await Promise.all([readGuestFile(file), fetchGuestList(eventId)])
      const plan = planGuestImport(sheets, { eventId, guests: current.guests, groups: current.groups })
      setStep({ kind: 'preview', fileName: file.name, plan })
    } catch (err) {
      console.error('Guest import read error:', err)
      setStep({ kind: 'pick' })
      setError(
        err instanceof GuestFileError
          ? err.message
          : 'Nie udało się odczytać pliku. Sprawdź, czy to plik Excel (XLSX).'
      )
    } finally {
      event.target.value = ''
    }
  }

  const plan = step.kind === 'preview' ? step.plan : null
  const changes = plan ? plan.created + plan.updated : 0
  const canImport = plan !== null && plan.errors.length === 0 && changes > 0

  const handleImport = async () => {
    if (!plan || !canImport || busyRef.current) return
    busyRef.current = true
    setSaving(true)
    setError(null)

    try {
      await importGuests(eventId, plan.payload)
      await onImported()
      reset()
      onOpenChange(false)
    } catch (err) {
      console.error('Guest import error:', err)
      setError('Import nie powiódł się, lista gości nie została zmieniona. Spróbuj ponownie.')
    } finally {
      busyRef.current = false
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import listy gości</DialogTitle>
          <DialogDescription>
            Wczytaj plik XLSX wyeksportowany z listy (albo pusty szablon). Wiersze z ID zaktualizują gości,
            wiersze bez ID dodadzą nowych. Nikt nie zostanie usunięty.
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 flex flex-col gap-3">
          <input
            ref={inputRef}
            id={`${id}-file`}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            onChange={(event) => void handleFile(event)}
          />
          <Button
            type="button"
            variant="outline"
            className="self-start"
            disabled={step.kind === 'reading' || saving}
            onClick={() => inputRef.current?.click()}
          >
            {step.kind === 'reading' ? <Loader2 className="size-4 animate-spin" /> : <FileUp className="size-4" />}
            {step.kind === 'pick' ? 'Wybierz plik XLSX' : 'Wybierz inny plik'}
          </Button>
          {step.kind !== 'pick' && (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {step.kind === 'reading' ? `Wczytywanie: ${step.fileName}…` : `Plik: ${step.fileName}`}
            </p>
          )}

          {plan && (
            <div className="flex flex-col gap-3" aria-live="polite">
              {plan.foreignFile && (
                <p className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>
                    Plik pochodzi z innego wydarzenia
                    {plan.fileEventName ? ` („${plan.fileEventName}”)` : ''}. Wszyscy goście zostaną dodani jako nowi.
                  </span>
                </p>
              )}

              <ul className="grid grid-cols-3 gap-2 text-center text-sm">
                <li className="rounded-md border px-2 py-2">
                  <span className="block text-xl font-semibold">{plan.created}</span> nowych
                </li>
                <li className="rounded-md border px-2 py-2">
                  <span className="block text-xl font-semibold">{plan.updated}</span> zmienionych
                </li>
                <li className="rounded-md border px-2 py-2">
                  <span className="block text-xl font-semibold">{plan.unchanged}</span> bez zmian
                </li>
              </ul>

              {plan.newGroups.length > 0 && (
                <p className="text-sm">
                  Nowe grupy ({plan.newGroups.length}): {plan.newGroups.join(', ')}
                </p>
              )}

              {plan.errors.length > 0 ? (
                <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2" role="alert">
                  <p className="text-sm font-medium text-destructive">
                    {countPl(plan.errors.length, 'błąd', 'błędy', 'błędów')} w pliku. Popraw je i wczytaj plik
                    ponownie, nic nie zostało zapisane.
                  </p>
                  <ul className="mt-2 max-h-48 list-none overflow-y-auto text-sm">
                    {plan.errors.slice(0, SHOWN_ERRORS).map((item, index) => (
                      <li key={`${item.row}-${index}`}>
                        <span className="font-medium">Wiersz {item.row}:</span> {item.message}
                      </li>
                    ))}
                  </ul>
                  {plan.errors.length > SHOWN_ERRORS && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      …i {plan.errors.length - SHOWN_ERRORS} więcej.
                    </p>
                  )}
                </div>
              ) : changes === 0 ? (
                <p className="text-sm text-muted-foreground">Plik nie wprowadza żadnych zmian.</p>
              ) : null}
            </div>
          )}

          {error && (
            <div role="alert">
              <ErrorMessage message={error} />
            </div>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={() => handleOpenChange(false)}>
            Anuluj
          </Button>
          <Button type="button" disabled={!canImport || saving} aria-busy={saving} onClick={() => void handleImport()}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
            {canImport ? `Importuj (${changes})` : 'Importuj'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
