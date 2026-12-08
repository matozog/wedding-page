import { describeDistance, formatLongDate } from '@/lib/calendarDates'
import type { CalendarEntry, CalendarExpense } from '@/types/calendar'
import { CalendarEntryCard } from './CalendarEntryCard'

type CalendarAgendaListProps = {
  entries: readonly CalendarEntry[]
  expensesById: ReadonlyMap<string, CalendarExpense>
  eventName: string
  today: string
  emptyMessage: string
  busyId: string | null
  onToggleDone: (entry: CalendarEntry, done: boolean) => void
  onEdit: (entry: CalendarEntry) => void
  onDelete: (entry: CalendarEntry) => void
}

// Lista wpisów w kolejności dat - na telefonie najwygodniejszy widok.
export function CalendarAgendaList({
  entries,
  expensesById,
  eventName,
  today,
  emptyMessage,
  busyId,
  onToggleDone,
  onEdit,
  onDelete,
}: CalendarAgendaListProps) {
  if (entries.length === 0) {
    return <p className="rounded-xl border bg-card py-10 text-center text-muted-foreground">{emptyMessage}</p>
  }

  return (
    <ul className="flex flex-col gap-3">
      {entries.map((entry) => (
        <li key={entry.id}>
          <CalendarEntryCard
            entry={entry}
            expense={entry.expense_id ? expensesById.get(entry.expense_id) : undefined}
            eventName={eventName}
            dateLabel={`${formatLongDate(entry.entry_date)} · ${describeDistance(entry.entry_date, today)}`}
            busy={busyId === entry.id}
            onToggleDone={onToggleDone}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        </li>
      ))}
    </ul>
  )
}
