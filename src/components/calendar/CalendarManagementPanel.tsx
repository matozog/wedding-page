import { ChevronLeft, ChevronRight, Download, Heart, Plus, RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ErrorMessage } from '@/components/ui/ErrorMessage'
import { useCalendar } from '@/hooks/useCalendar'
import {
  CALENDAR_UPCOMING_DAYS,
  MONTH_NAMES,
  computeCalendarSummary,
  describeDistance,
  formatLongDate,
  groupByDate,
  monthOf,
  shiftMonth,
  type MonthRef,
} from '@/lib/calendarDates'
import { buildIcs } from '@/lib/calendarExport'
import { downloadBlob, exportFileName } from '@/lib/download'
import { formatPln, todayIso } from '@/lib/money'
import { countPl } from '@/lib/plural'
import { cn } from '@/lib/utils'
import type { CalendarEntry, CalendarEntryInput } from '@/types/calendar'
import { CalendarAgendaList } from './CalendarAgendaList'
import { CalendarEntryCard } from './CalendarEntryCard'
import { CalendarEntryDialog } from './CalendarEntryDialog'
import { CalendarMonthView } from './CalendarMonthView'
import { CalendarYearView } from './CalendarYearView'

type CalendarView = 'month' | 'year' | 'list'
type ListFilter = 'open' | 'all'

const VIEW_OPTIONS: readonly { value: CalendarView; label: string }[] = [
  { value: 'month', label: 'Miesiąc' },
  { value: 'year', label: 'Rok' },
  { value: 'list', label: 'Lista' },
]

type CalendarManagementPanelProps = {
  eventId: string
  eventName: string
  // events.starts_at - dzień głównego wydarzenia zaznaczony w kalendarzu
  eventStartsAt: string | null
}

// Segmentowany przełącznik (widok, filtr listy).
function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md border bg-background p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            'rounded px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            value === option.value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

// Kalendarz przygotowań - tylko ADMIN (RLS egzekwuje to samo w bazie).
export function CalendarManagementPanel({ eventId, eventName, eventStartsAt }: CalendarManagementPanelProps) {
  const { entries, expenses, loading, error, reload, addEntry, editEntry, removeEntry } = useCalendar(eventId)

  const today = useMemo(() => todayIso(), [])
  const mainEventDate = eventStartsAt ? todayIso(new Date(eventStartsAt)) : null

  const [view, setView] = useState<CalendarView>('month')
  const [month, setMonth] = useState<MonthRef>(() => monthOf(today))
  const [selectedDate, setSelectedDate] = useState(today)
  const [listFilter, setListFilter] = useState<ListFilter>('open')

  // undefined = zamknięte, null = nowy wpis
  const [entryDialog, setEntryDialog] = useState<CalendarEntry | null | undefined>(undefined)
  const [entryToDelete, setEntryToDelete] = useState<CalendarEntry | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const entriesByDate = useMemo(() => groupByDate(entries), [entries])
  const expensesById = useMemo(() => new Map(expenses.map((expense) => [expense.id, expense])), [expenses])
  const summary = useMemo(() => computeCalendarSummary(entries, expenses, today), [entries, expenses, today])
  const listEntries = useMemo(
    () => (listFilter === 'open' ? entries.filter((entry) => !entry.done) : entries),
    [entries, listFilter]
  )
  const selectedEntries = entriesByDate.get(selectedDate) ?? []
  const nextEntry = summary.next

  const selectDate = (date: string) => {
    setSelectedDate(date)
    setMonth(monthOf(date))
  }

  const openDateInMonth = (date: string) => {
    selectDate(date)
    setView('month')
  }

  const goToday = () => selectDate(today)

  const shift = (delta: number) => {
    const next = shiftMonth(month, view === 'year' ? delta * 12 : delta)
    setMonth(next)
  }

  const periodLabel = view === 'year' ? String(month.year) : `${MONTH_NAMES[month.month]} ${month.year}`

  const handleSave = async (input: CalendarEntryInput) => {
    if (entryDialog) {
      await editEntry(entryDialog.id, input)
    } else {
      const created = await addEntry(input)
      selectDate(created.entry_date)
    }
  }

  const handleToggleDone = async (entry: CalendarEntry, done: boolean) => {
    if (busyId) return
    setBusyId(entry.id)
    setActionError(null)
    try {
      await editEntry(entry.id, { done })
    } catch (err) {
      console.error(err)
      setActionError('Nie udało się zmienić stanu wpisu.')
    } finally {
      setBusyId(null)
    }
  }

  const handleExport = () => {
    const ics = buildIcs(entries, expensesById, eventName)
    downloadBlob(new Blob([ics], { type: 'text/calendar;charset=utf-8' }), exportFileName('kalendarz', eventName, 'ics'))
  }

  const cardActions = {
    onToggleDone: (entry: CalendarEntry, done: boolean) => void handleToggleDone(entry, done),
    onEdit: (entry: CalendarEntry) => setEntryDialog(entry),
    onDelete: setEntryToDelete,
  }

  return (
    <section aria-labelledby="calendar-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="calendar-title" className="font-serif text-3xl leading-tight text-foreground">
            Kalendarz przygotowań
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Sprawy do załatwienia przed wydarzeniem: zakupy, spotkania, sesje, przymiarki.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={entries.length === 0}
            onClick={handleExport}
          >
            <Download className="size-4" aria-hidden="true" />
            Eksport .ics
          </Button>
          <Button type="button" onClick={() => setEntryDialog(null)} disabled={loading && entries.length === 0}>
            <Plus className="size-4" aria-hidden="true" />
            Dodaj wpis
          </Button>
        </div>
      </div>

      {error ? (
        <div className="flex flex-col items-center gap-3 py-8" role="alert">
          <ErrorMessage message={error} />
          <Button type="button" variant="outline" onClick={() => void reload()}>
            <RefreshCw className="size-4" />
            Spróbuj ponownie
          </Button>
        </div>
      ) : loading && entries.length === 0 ? (
        <p className="py-10 text-center text-muted-foreground" aria-live="polite">
          Wczytywanie kalendarza…
        </p>
      ) : (
        <>
          <dl className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border bg-card p-4">
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">Najbliższe</dt>
              <dd className="mt-1 font-medium text-foreground">
                {nextEntry ? (
                  <button
                    type="button"
                    className="text-left hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => openDateInMonth(nextEntry.entry_date)}
                  >
                    {nextEntry.title}
                    <span className="block text-sm font-normal text-muted-foreground">
                      {describeDistance(nextEntry.entry_date, today)}
                    </span>
                  </button>
                ) : (
                  'Nic zaplanowanego'
                )}
              </dd>
            </div>
            <div className="rounded-xl border bg-card p-4">
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                W ciągu {CALENDAR_UPCOMING_DAYS} dni
              </dt>
              <dd className="mt-1 font-medium text-foreground">
                {countPl(summary.upcomingCount, 'wpis', 'wpisy', 'wpisów')}
                <span className="block text-sm font-normal text-muted-foreground">
                  {summary.upcomingToPay > 0 ? `do zapłaty ${formatPln(summary.upcomingToPay)}` : 'bez płatności'}
                </span>
              </dd>
            </div>
            <div className="rounded-xl border bg-card p-4">
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">Do wydarzenia</dt>
              <dd className="mt-1 font-medium text-foreground">
                {mainEventDate ? (
                  <>
                    {describeDistance(mainEventDate, today)}
                    <span className="block text-sm font-normal text-muted-foreground">{formatLongDate(mainEventDate)}</span>
                  </>
                ) : (
                  'Data nieustalona'
                )}
              </dd>
            </div>
          </dl>

          {summary.overdueCount > 0 && (
            <p className="text-sm text-destructive">
              {countPl(summary.overdueCount, 'wpis', 'wpisy', 'wpisów')} z minioną datą nie{' '}
              {summary.overdueCount === 1 ? 'jest oznaczony' : 'są oznaczone'} jako zrobione.
            </p>
          )}

          {actionError && (
            <div role="alert">
              <ErrorMessage message={actionError} />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl label="Widok kalendarza" options={VIEW_OPTIONS} value={view} onChange={setView} />

            {view === 'list' ? (
              <SegmentedControl
                label="Filtr listy"
                options={[
                  { value: 'open', label: 'Do zrobienia' },
                  { value: 'all', label: 'Wszystkie' },
                ]}
                value={listFilter}
                onChange={setListFilter}
              />
            ) : (
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-9"
                  aria-label={view === 'year' ? 'Poprzedni rok' : 'Poprzedni miesiąc'}
                  onClick={() => shift(-1)}
                >
                  <ChevronLeft className="size-4" />
                </Button>
                <h2 className="min-w-40 text-center font-serif text-xl text-foreground" aria-live="polite">
                  {periodLabel}
                </h2>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-9"
                  aria-label={view === 'year' ? 'Następny rok' : 'Następny miesiąc'}
                  onClick={() => shift(1)}
                >
                  <ChevronRight className="size-4" />
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={goToday}>
                  Dziś
                </Button>
              </div>
            )}
          </div>

          {view === 'month' && (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
              <CalendarMonthView
                month={month}
                entriesByDate={entriesByDate}
                selectedDate={selectedDate}
                today={today}
                mainEventDate={mainEventDate}
                mainEventName={eventName}
                onSelectDate={selectDate}
              />

              <section aria-labelledby="calendar-day-title" className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 id="calendar-day-title" className="font-medium text-foreground first-letter:uppercase">
                    {formatLongDate(selectedDate)}
                  </h2>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setEntryDialog(null)}
                    aria-label={`Dodaj wpis: ${formatLongDate(selectedDate)}`}
                  >
                    <Plus className="size-4" aria-hidden="true" />
                    Dodaj
                  </Button>
                </div>

                {selectedDate === mainEventDate && (
                  <p className="flex items-center gap-2 rounded-lg bg-primary/10 p-3 text-sm text-foreground">
                    <Heart className="size-4 shrink-0 fill-primary text-primary" aria-hidden="true" />
                    {eventName}
                  </p>
                )}

                {selectedEntries.length === 0 ? (
                  <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                    Brak wpisów w tym dniu.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {selectedEntries.map((entry) => (
                      <li key={entry.id}>
                        <CalendarEntryCard
                          entry={entry}
                          expense={entry.expense_id ? expensesById.get(entry.expense_id) : undefined}
                          eventName={eventName}
                          busy={busyId === entry.id}
                          {...cardActions}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}

          {view === 'year' && (
            <CalendarYearView
              year={month.year}
              entriesByDate={entriesByDate}
              today={today}
              mainEventDate={mainEventDate}
              mainEventName={eventName}
              onOpenDate={openDateInMonth}
            />
          )}

          {view === 'list' && (
            <CalendarAgendaList
              entries={listEntries}
              expensesById={expensesById}
              eventName={eventName}
              today={today}
              emptyMessage={
                entries.length === 0
                  ? 'Kalendarz jest pusty. Zacznij od „Dodaj wpis”.'
                  : 'Wszystko zrobione - brak otwartych wpisów.'
              }
              busyId={busyId}
              {...cardActions}
            />
          )}

          <p className="text-xs text-muted-foreground">
            „Dodaj do Google” zapisuje kopię wpisu w Twoim kalendarzu Google, a „Eksport .ics” pobiera wszystkie
            wpisy naraz. Późniejsze zmiany w aplikacji nie aktualizują się tam same.
          </p>
        </>
      )}

      {entryDialog !== undefined && (
        <CalendarEntryDialog
          entry={entryDialog}
          defaultDate={view === 'month' ? selectedDate : today}
          expenses={expenses}
          onClose={() => setEntryDialog(undefined)}
          onSave={handleSave}
        />
      )}

      <ConfirmDialog
        open={entryToDelete !== null}
        title="Usunąć wpis?"
        description={entryToDelete ? `„${entryToDelete.title}” zniknie z kalendarza. Powiązany wydatek zostaje.` : ''}
        confirmLabel="Usuń"
        destructive
        errorMessage="Nie udało się usunąć wpisu."
        onOpenChange={(open) => !open && setEntryToDelete(null)}
        onConfirm={async () => {
          if (entryToDelete) await removeEntry(entryToDelete.id)
        }}
      />
    </section>
  )
}
