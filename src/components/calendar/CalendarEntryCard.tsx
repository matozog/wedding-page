import { CalendarPlus, Clock, MapPin, Pencil, Trash2, Wallet } from 'lucide-react'
import { ExpenseStatusBadge } from '@/components/expenses/ExpenseStatusBadge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { expenseRemaining, formatEntryTime } from '@/lib/calendarDates'
import { googleCalendarUrl } from '@/lib/calendarExport'
import { formatPln } from '@/lib/money'
import { cn } from '@/lib/utils'
import type { CalendarEntry, CalendarExpense } from '@/types/calendar'

type CalendarEntryCardProps = {
  entry: CalendarEntry
  expense: CalendarExpense | undefined
  eventName: string
  // Data wpisu nad nazwą (lista nadchodzących); w panelu dnia zbędna.
  dateLabel?: string
  busy: boolean
  onToggleDone: (entry: CalendarEntry, done: boolean) => void
  onEdit: (entry: CalendarEntry) => void
  onDelete: (entry: CalendarEntry) => void
}

export function CalendarEntryCard({
  entry,
  expense,
  eventName,
  dateLabel,
  busy,
  onToggleDone,
  onEdit,
  onDelete,
}: CalendarEntryCardProps) {
  const remaining = expense ? expenseRemaining(expense) : 0
  const titleId = `calendar-entry-${entry.id}`

  return (
    <article aria-labelledby={titleId} className={cn('rounded-lg border bg-card p-4', entry.done && 'opacity-70')}>
      <div className="flex items-start gap-3">
        <span className="mt-1">
          <Checkbox
            checked={entry.done}
            disabled={busy}
            aria-label={entry.done ? `Oznacz „${entry.title}” jako niezrobione` : `Oznacz „${entry.title}” jako zrobione`}
            onChange={(event) => onToggleDone(entry, event.target.checked)}
          />
        </span>

        <div className="min-w-0 flex-1">
          {dateLabel && <p className="text-xs font-medium uppercase tracking-wide text-primary">{dateLabel}</p>}
          <h3 id={titleId} className={cn('font-medium text-foreground', entry.done && 'line-through')}>
            {entry.title}
          </h3>

          <ul className="mt-1 flex flex-col gap-1 text-sm text-muted-foreground">
            <li className="flex items-center gap-1.5">
              <Clock className="size-3.5 shrink-0" aria-hidden="true" />
              {formatEntryTime(entry)}
            </li>
            {entry.location && (
              <li className="flex items-center gap-1.5">
                <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="break-words">{entry.location}</span>
              </li>
            )}
            {expense && (
              <li className="flex items-start gap-1.5">
                <Wallet className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                  <span>
                    {expense.title}: {formatPln(expense.total_amount)}
                    {remaining > 0 && remaining !== expense.total_amount && `, do zapłaty ${formatPln(remaining)}`}
                  </span>
                  <ExpenseStatusBadge value={expense.status} />
                </span>
              </li>
            )}
          </ul>

          {entry.description && (
            <p className="mt-2 whitespace-pre-line break-words text-sm text-foreground">{entry.description}</p>
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap justify-end gap-1">
        <Button asChild variant="ghost" size="sm">
          <a href={googleCalendarUrl(entry, expense, eventName)} target="_blank" rel="noopener noreferrer">
            <CalendarPlus className="size-4" aria-hidden="true" />
            Dodaj do Google
            <span className="sr-only">(otwiera się w nowej karcie)</span>
          </a>
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => onEdit(entry)}>
          <Pencil className="size-4" aria-hidden="true" />
          Edytuj
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-9 text-destructive hover:text-destructive"
          disabled={busy}
          aria-label={`Usuń „${entry.title}”`}
          onClick={() => onDelete(entry)}
        >
          <Trash2 className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </article>
  )
}
