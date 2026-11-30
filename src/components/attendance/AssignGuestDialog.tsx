import { Loader2, Search } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ErrorMessage } from '@/components/ui/ErrorMessage'
import { Input } from '@/components/ui/input'
import { describeAttendanceError } from '@/lib/attendanceApi'
import { cn } from '@/lib/utils'
import type { AttendanceRequest } from '@/types/attendance'
import { guestDisplayName, type Guest, type GuestGroup } from '@/types/guest'
import { normalizeName } from './guestMatch'

type AssignFormValues = {
  guestId: string
  // Pozostałe osoby z grupy wybranego gościa, które też dostają "Pewna obecność".
  alsoConfirm: string[]
}

type AssignGuestDialogProps = {
  request: AttendanceRequest
  guests: readonly Guest[]
  groups: readonly GuestGroup[]
  // gość -> nazwa konta, do którego jest przypisany
  linkedTo: ReadonlyMap<string, string>
  suggestedGuestId: string | null
  onClose: () => void
  onAssign: (guestId: string, alsoConfirm: string[]) => Promise<void>
}

const collator = new Intl.Collator('pl', { sensitivity: 'base' })

// Wybór gościa z listy dla zgłoszenia obecności: wyszukiwarka, lista
// (przypisani wyszarzeni) i opcjonalnie potwierdzenie reszty grupy.
export function AssignGuestDialog({
  request,
  guests,
  groups,
  linkedTo,
  suggestedGuestId,
  onClose,
  onAssign,
}: AssignGuestDialogProps) {
  const id = useId()
  const [query, setQuery] = useState('')
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<AssignFormValues>({
    defaultValues: { guestId: suggestedGuestId ?? '', alsoConfirm: [] },
  })
  const guestId = watch('guestId')
  const groupNames = useMemo(() => new Map(groups.map((group) => [group.id, group.name])), [groups])

  const sorted = useMemo(
    () =>
      [...guests].sort(
        (a, b) =>
          collator.compare(a.last_name ?? '', b.last_name ?? '') ||
          collator.compare(a.first_name ?? '', b.first_name ?? '')
      ),
    [guests]
  )
  const visible = useMemo(() => {
    const words = normalizeName(query).split(' ').filter(Boolean)
    if (words.length === 0) return sorted
    return sorted.filter((guest) => {
      const haystack = normalizeName(
        [guestDisplayName(guest), guest.group_id ? groupNames.get(guest.group_id) : ''].join(' ')
      )
      return words.every((word) => haystack.includes(word))
    })
  }, [sorted, query, groupNames])

  const selected = guests.find((guest) => guest.id === guestId) ?? null
  const householdOthers = selected?.group_id
    ? sorted.filter(
        (guest) => guest.group_id === selected.group_id && guest.id !== selected.id && guest.attendance !== 'CONFIRMED'
      )
    : []

  const onSubmit = handleSubmit(async (values) => {
    if (!values.guestId) {
      setError('guestId', { message: 'Wybierz gościa z listy.' })
      return
    }
    try {
      const allowed = new Set(householdOthers.map((guest) => guest.id))
      await onAssign(
        values.guestId,
        values.alsoConfirm.filter((value) => allowed.has(value))
      )
      onClose()
    } catch (err) {
      console.error(err)
      setError('root', { message: describeAttendanceError(err, 'Nie udało się przypisać gościa. Spróbuj ponownie.') })
    }
  })

  const accountName = request.displayName ?? 'Bez nazwy'

  return (
    <Dialog open onOpenChange={(open) => !open && !isSubmitting && onClose()}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Przypisz do gościa</DialogTitle>
          <DialogDescription>
            Konto <span className="font-medium text-foreground">{accountName}</span> zostanie przypisane do wybranej
            osoby z listy gości, a jej obecność oznaczona jako pewna.
          </DialogDescription>
        </DialogHeader>

        <form noValidate onSubmit={(e) => void onSubmit(e)} className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Szukaj po imieniu, nazwisku lub grupie"
              aria-label="Szukaj gościa"
              className="pl-8"
            />
          </div>

          <fieldset className="min-h-0 flex-1" aria-describedby={errors.guestId ? `${id}-guest-error` : undefined}>
            <legend className="sr-only">Gość</legend>
            <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">
              {visible.length === 0 && (
                <li className="p-3 text-sm text-muted-foreground">Brak gości pasujących do wyszukiwania.</li>
              )}
              {visible.map((guest) => {
                const owner = linkedTo.get(guest.id)
                const takenByOther = owner !== undefined
                const inputId = `${id}-guest-${guest.id}`
                return (
                  <li key={guest.id}>
                    <label
                      htmlFor={inputId}
                      className={cn(
                        'flex items-center gap-3 px-3 py-2 text-sm',
                        takenByOther ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-accent/40',
                        guestId === guest.id && 'bg-accent/60'
                      )}
                    >
                      <input
                        id={inputId}
                        type="radio"
                        value={guest.id}
                        disabled={takenByOther}
                        className="size-4 accent-primary"
                        {...register('guestId', {
                          onChange: () => setValue('alsoConfirm', []),
                        })}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-foreground">
                          {guestDisplayName(guest)}
                          {guest.id === suggestedGuestId && (
                            <span className="ml-2 text-xs font-normal text-primary">podpowiedź</span>
                          )}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {[
                            guest.group_id ? groupNames.get(guest.group_id) : null,
                            takenByOther ? `przypisany: ${owner}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ') || ' '}
                        </span>
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
            {errors.guestId?.message && (
              <p id={`${id}-guest-error`} className="mt-1 text-sm text-destructive">
                {errors.guestId.message}
              </p>
            )}
          </fieldset>

          {householdOthers.length > 0 && (
            <fieldset className="flex flex-col gap-2 rounded-md border p-3">
              <legend className="px-1 text-sm font-medium text-foreground">Potwierdź też obecność osób z grupy</legend>
              {householdOthers.map((guest) => (
                <label key={guest.id} className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox value={guest.id} {...register('alsoConfirm')} />
                  {guestDisplayName(guest)}
                </label>
              ))}
              <p className="text-xs text-muted-foreground">Bez przypisywania konta - tylko status „Pewna obecność”.</p>
            </fieldset>
          )}

          {errors.root?.message && (
            <div role="alert">
              <ErrorMessage message={errors.root.message} />
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={isSubmitting} onClick={onClose}>
              Anuluj
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              Przypisz
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
