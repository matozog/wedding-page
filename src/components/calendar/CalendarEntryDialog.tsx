import { useId, useRef } from 'react'
import { useForm } from 'react-hook-form'
import { FormField } from '@/components/expenses/formField'
import { fieldAria, textareaClass } from '@/components/expenses/formFieldProps'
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
import { NativeSelect } from '@/components/ui/native-select'
import { formatTime } from '@/lib/calendarDates'
import { formatPln } from '@/lib/money'
import { CALENDAR_LIMITS, type CalendarEntry, type CalendarEntryInput, type CalendarExpense } from '@/types/calendar'
import { EXPENSE_STATUS_LABELS } from '@/types/expense'

type CalendarEntryFormValues = {
  title: string
  entryDate: string
  startTime: string
  endTime: string
  location: string
  description: string
  expenseId: string
  done: boolean
}

type CalendarEntryDialogProps = {
  // null = nowy wpis
  entry: CalendarEntry | null
  // Data podpowiadana dla nowego wpisu (wybrany dzień w kalendarzu).
  defaultDate: string
  expenses: readonly CalendarExpense[]
  onClose: () => void
  onSave: (input: CalendarEntryInput) => Promise<void>
}

// Montowany tylko na czas edycji - wartości początkowe biorą się z wpisu.
export function CalendarEntryDialog({ entry, defaultDate, expenses, onClose, onSave }: CalendarEntryDialogProps) {
  const id = useId()
  const busyRef = useRef(false)
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CalendarEntryFormValues>({
    defaultValues: {
      title: entry?.title ?? '',
      entryDate: entry?.entry_date ?? defaultDate,
      startTime: entry?.start_time ? formatTime(entry.start_time) : '',
      endTime: entry?.end_time ? formatTime(entry.end_time) : '',
      location: entry?.location ?? '',
      description: entry?.description ?? '',
      expenseId: entry?.expense_id ?? '',
      done: entry?.done ?? false,
    },
    mode: 'onTouched',
  })

  const onSubmit = handleSubmit(async (values) => {
    if (busyRef.current) return
    busyRef.current = true

    try {
      const startTime = values.startTime || null
      await onSave({
        title: values.title.trim(),
        entry_date: values.entryDate,
        start_time: startTime,
        end_time: startTime ? values.endTime || null : null,
        location: values.location.trim() || null,
        description: values.description.trim() || null,
        expense_id: values.expenseId || null,
        done: values.done,
      })
      onClose()
    } catch (err) {
      console.error(err)
      setError('root', { message: 'Nie udało się zapisać wpisu.' })
    } finally {
      busyRef.current = false
    }
  })

  const fieldId = (name: keyof CalendarEntryFormValues) => `${id}-${name}`
  const fieldErrors = {
    title: errors.title?.message,
    entryDate: errors.entryDate?.message,
    endTime: errors.endTime?.message,
    location: errors.location?.message,
    description: errors.description?.message,
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !isSubmitting && onClose()}>
      <DialogContent className="max-h-[calc(100svh-2rem)] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{entry ? 'Edycja wpisu' : 'Nowy wpis w kalendarzu'}</DialogTitle>
          <DialogDescription>
            Bez godziny wpis trwa cały dzień. Pola z gwiazdką są wymagane.
          </DialogDescription>
        </DialogHeader>

        <form noValidate onSubmit={(event) => void onSubmit(event)} className="mt-6 flex flex-col gap-4">
          <FormField id={fieldId('title')} label="Nazwa *" error={fieldErrors.title}>
            <Input
              id={fieldId('title')}
              placeholder="np. Zakup obrączek"
              autoComplete="off"
              className="aria-invalid:border-destructive"
              {...fieldAria(fieldId('title'), fieldErrors.title)}
              {...register('title', {
                validate: (value) => value.trim() !== '' || 'Podaj nazwę wpisu.',
                maxLength: {
                  value: CALENDAR_LIMITS.title,
                  message: `Maksymalnie ${CALENDAR_LIMITS.title} znaków.`,
                },
              })}
            />
          </FormField>

          <div className="grid gap-4 sm:grid-cols-3">
            <FormField id={fieldId('entryDate')} label="Data *" error={fieldErrors.entryDate}>
              <Input
                id={fieldId('entryDate')}
                type="date"
                className="aria-invalid:border-destructive"
                {...fieldAria(fieldId('entryDate'), fieldErrors.entryDate)}
                {...register('entryDate', { required: 'Podaj datę.' })}
              />
            </FormField>

            <FormField id={fieldId('startTime')} label="Od godziny">
              <Input id={fieldId('startTime')} type="time" {...register('startTime')} />
            </FormField>

            <FormField id={fieldId('endTime')} label="Do godziny" error={fieldErrors.endTime}>
              <Input
                id={fieldId('endTime')}
                type="time"
                className="aria-invalid:border-destructive"
                {...fieldAria(fieldId('endTime'), fieldErrors.endTime)}
                {...register('endTime', {
                  deps: ['startTime'],
                  validate: (value, values) => {
                    if (!value) return true
                    if (!values.startTime) return 'Podaj też godzinę rozpoczęcia.'
                    return value > values.startTime || 'Koniec musi być po rozpoczęciu.'
                  },
                })}
              />
            </FormField>
          </div>

          <FormField id={fieldId('location')} label="Miejsce" error={fieldErrors.location}>
            <Input
              id={fieldId('location')}
              placeholder="np. Jubiler, ul. Długa 5, Kraków"
              autoComplete="off"
              className="aria-invalid:border-destructive"
              {...fieldAria(fieldId('location'), fieldErrors.location)}
              {...register('location', {
                maxLength: {
                  value: CALENDAR_LIMITS.location,
                  message: `Maksymalnie ${CALENDAR_LIMITS.location} znaków.`,
                },
              })}
            />
          </FormField>

          <FormField id={fieldId('description')} label="Opis" error={fieldErrors.description}>
            <textarea
              id={fieldId('description')}
              rows={3}
              className={textareaClass}
              {...fieldAria(fieldId('description'), fieldErrors.description)}
              {...register('description', {
                maxLength: {
                  value: CALENDAR_LIMITS.description,
                  message: `Maksymalnie ${CALENDAR_LIMITS.description} znaków.`,
                },
              })}
            />
          </FormField>

          <FormField
            id={fieldId('expenseId')}
            label="Potrzebne środki (wydatek)"
            hint="Kwota i status opłacenia pochodzą z wydatku. Nowy wydatek dodasz w zakładce „Wydatki”."
          >
            <NativeSelect
              id={fieldId('expenseId')}
              aria-describedby={`${fieldId('expenseId')}-hint`}
              {...register('expenseId')}
            >
              <option value="">Bez wydatku</option>
              {expenses.map((expense) => (
                <option key={expense.id} value={expense.id}>
                  {expense.title} – {formatPln(expense.total_amount)} ({EXPENSE_STATUS_LABELS[expense.status]})
                </option>
              ))}
            </NativeSelect>
          </FormField>

          {entry && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox {...register('done')} />
              Zrobione
            </label>
          )}

          {errors.root?.message && (
            <div role="alert">
              <ErrorMessage message={errors.root.message} />
            </div>
          )}

          <DialogFooter className="mt-2">
            <Button type="button" variant="outline" disabled={isSubmitting} onClick={onClose}>
              Anuluj
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {entry ? 'Zapisz' : 'Dodaj wpis'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
