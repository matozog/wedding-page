import { Download, FileSpreadsheet, Loader2 } from 'lucide-react'
import { useId, useRef } from 'react'
import { useForm } from 'react-hook-form'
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
import { fetchGuestExportData } from '@/lib/guestsApi'
import type { ExportGuest } from '@/lib/guestSpreadsheet'
import { exportGuestsXlsx } from '@/lib/guestXlsx'

type ExportScope = 'all' | 'filtered'

type GuestExportDialogProps = {
  open: boolean
  eventId: string
  eventName: string
  // Id gości w kolejności widoku (wszyscy / po filtrach).
  allIds: readonly string[]
  filteredIds: readonly string[]
  hasFilters: boolean
  onOpenChange: (open: boolean) => void
}

// Kolejność jak na liście; goście dodani w międzyczasie (spoza listy) na końcu.
const orderBy = (guests: ExportGuest[], ids: readonly string[], appendRest: boolean) => {
  const byId = new Map(guests.map((guest) => [guest.id, guest]))
  const ordered = ids.map((id) => byId.get(id)).filter((guest): guest is ExportGuest => guest !== undefined)
  if (!appendRest) return ordered
  const listed = new Set(ids)
  return [...ordered, ...guests.filter((guest) => !listed.has(guest.id))]
}

export function GuestExportDialog({
  open,
  eventId,
  eventName,
  allIds,
  filteredIds,
  hasFilters,
  onOpenChange,
}: GuestExportDialogProps) {
  const id = useId()
  const busyRef = useRef(false)
  const form = useForm<{ scope: ExportScope }>({ defaultValues: { scope: 'all' } })
  const { isSubmitting, errors } = form.formState

  const runExport = async (scope: ExportScope | 'template') => {
    if (busyRef.current) return
    busyRef.current = true
    form.clearErrors('root')

    try {
      const data = await fetchGuestExportData(eventId)
      const guests =
        scope === 'template'
          ? []
          : scope === 'filtered' && hasFilters
            ? orderBy(data.guests, filteredIds, false)
            : orderBy(data.guests, allIds, true)

      await exportGuestsXlsx({
        eventId,
        eventName,
        guests,
        allGuests: data.guests,
        groups: data.groups,
        tableNames: data.tableNames,
        template: scope === 'template',
      })
      onOpenChange(false)
    } catch (err) {
      console.error('Guest export error:', err)
      form.setError('root', { message: 'Nie udało się przygotować pliku. Spróbuj ponownie.' })
    } finally {
      busyRef.current = false
    }
  }

  const submit = form.handleSubmit(({ scope }) => runExport(scope))

  const handleOpenChange = (next: boolean) => {
    if (isSubmitting) return
    if (next) form.reset({ scope: 'all' })
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Eksport listy gości</DialogTitle>
          <DialogDescription>
            Plik Excel (XLSX) z danymi gości. Zawiera dane osobowe, więc przekazuj go tylko zaufanym osobom.
          </DialogDescription>
        </DialogHeader>

        <form id={`${id}-form`} noValidate onSubmit={(event) => void submit(event)} className="mt-4">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">Kogo wyeksportować?</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" value="all" className="size-4 accent-primary" {...form.register('scope')} />
              Wszystkich gości ({allIds.length})
            </label>
            <label className={`flex items-center gap-2 text-sm ${hasFilters ? '' : 'text-muted-foreground'}`}>
              <input
                type="radio"
                value="filtered"
                disabled={!hasFilters}
                className="size-4 accent-primary"
                {...form.register('scope')}
              />
              Tylko widocznych po filtrach ({hasFilters ? filteredIds.length : 'brak filtrów'})
            </label>
          </fieldset>
          <p className="mt-3 text-xs text-muted-foreground">
            Plik można poprawić w Excelu i wczytać z powrotem przyciskiem „Importuj”.
          </p>
        </form>

        {errors.root?.message && (
          <div className="mt-4" role="alert">
            <ErrorMessage message={errors.root.message} />
          </div>
        )}

        <DialogFooter className="sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            disabled={isSubmitting}
            onClick={() => void form.handleSubmit(() => runExport('template'))()}
          >
            <FileSpreadsheet className="size-4" />
            Pusty szablon
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button type="button" variant="outline" disabled={isSubmitting} onClick={() => handleOpenChange(false)}>
              Anuluj
            </Button>
            <Button type="submit" form={`${id}-form`} disabled={isSubmitting} aria-busy={isSubmitting}>
              {isSubmitting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
              Pobierz XLSX
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
