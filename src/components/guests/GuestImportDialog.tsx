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
import { Checkbox } from '@/components/ui/checkbox'
import { ErrorMessage } from '@/components/ui/ErrorMessage'
import { getErrorCode } from '@/lib/eventApi'
import { fetchGuestList, importGuests } from '@/lib/guestsApi'
import { GuestFileError, planGuestImport, skippedGuestIds, type GuestImportPlan } from '@/lib/guestSpreadsheet'
import { readGuestFile } from '@/lib/guestXlsx'
import { countPl } from '@/lib/plural'

const MAX_FILE_SIZE = 5 * 1024 * 1024
const SHOWN_ERRORS = 50
const SHOWN_CHANGED = 10

const dateTimeFormat = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' })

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
  // full - wszystkie wiersze z pliku; withoutChanged - plan policzony od nowa
  // bez gości zmienionych po eksporcie (domyślny wybór).
  | { kind: 'preview'; fileName: string; full: GuestImportPlan; withoutChanged: GuestImportPlan }

export function GuestImportDialog({ open, eventId, onOpenChange, onImported }: GuestImportDialogProps) {
  const id = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [step, setStep] = useState<Step>({ kind: 'pick' })
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // Goście zmienieni w aplikacji po eksporcie pliku: domyślnie pomijani.
  const [overwriteChanged, setOverwriteChanged] = useState(false)
  const busyRef = useRef(false)

  const reset = () => {
    setStep({ kind: 'pick' })
    setError(null)
    setOverwriteChanged(false)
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
      const ctx = { eventId, guests: current.guests, groups: current.groups }
      const full = planGuestImport(sheets, ctx)
      const withoutChanged =
        full.changedSinceExport.length > 0
          ? planGuestImport(sheets, ctx, { skipIds: skippedGuestIds(full) })
          : full
      setOverwriteChanged(false)
      setStep({ kind: 'preview', fileName: file.name, full, withoutChanged })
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

  const fullPlan = step.kind === 'preview' ? step.full : null
  // Plan, który zostanie wysłany - z gośćmi zmienionymi po eksporcie albo bez.
  const plan = step.kind === 'preview' ? (overwriteChanged ? step.full : step.withoutChanged) : null
  const changedSinceExport = fullPlan?.changedSinceExport ?? []
  const skipped = overwriteChanged ? 0 : changedSinceExport.length
  const updated = plan?.updated ?? 0
  const changes = plan ? plan.created + updated : 0
  const canImport = plan !== null && plan.errors.length === 0 && changes > 0
  // Błędy, które pojawiają się dopiero po pominięciu zmienionych gości (np.
  // "Od kogo" wskazuje pominiętą osobę).
  const skipCausesErrors = skipped > 0 && fullPlan !== null && plan !== null && plan.errors.length > fullPlan.errors.length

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
      setError(
        getErrorCode(err) === 'PT409'
          ? 'Ktoś zmienił listę gości w trakcie importu. Nic nie zostało zapisane - wczytaj plik ponownie, żeby zobaczyć aktualne różnice.'
          : 'Import nie powiódł się, lista gości nie została zmieniona. Spróbuj ponownie.'
      )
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
                  <span className="block text-xl font-semibold">{updated}</span> zmienionych
                </li>
                <li className="rounded-md border px-2 py-2">
                  <span className="block text-xl font-semibold">{plan.unchanged}</span> bez zmian
                </li>
              </ul>

              {skipped > 0 && (
                <p className="text-sm text-muted-foreground">
                  Pominiętych: {skipped} (zmienieni w aplikacji po eksporcie).
                </p>
              )}

              {changedSinceExport.length > 0 && plan.exportedAt && (
                <div className="flex flex-col gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <p className="flex gap-2">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>
                      {countPl(changedSinceExport.length, 'gościa', 'gości', 'gości')} zmieniono w aplikacji po
                      eksporcie pliku ({dateTimeFormat.format(plan.exportedAt)}). Import przywróciłby ich dane z
                      pliku i cofnął te zmiany.
                    </span>
                  </p>
                  <ul className="ml-6 list-disc">
                    {changedSinceExport.slice(0, SHOWN_CHANGED).map((item) => (
                      <li key={item.key}>
                        {item.name} <span className="text-amber-800/80">(wiersz {item.row})</span>
                      </li>
                    ))}
                  </ul>
                  {changedSinceExport.length > SHOWN_CHANGED && (
                    <p className="ml-6 text-xs">…i {changedSinceExport.length - SHOWN_CHANGED} więcej.</p>
                  )}
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={overwriteChanged}
                      disabled={saving}
                      onChange={(event) => setOverwriteChanged(event.target.checked)}
                    />
                    Nadpisz także tych gości danymi z pliku
                  </label>
                </div>
              )}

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
                  {skipCausesErrors && (
                    <p className="mt-1 text-sm text-destructive">
                      Część błędów wynika z pominięcia gości zmienionych po eksporcie - zaznacz „Nadpisz także tych
                      gości danymi z pliku” albo popraw plik.
                    </p>
                  )}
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
