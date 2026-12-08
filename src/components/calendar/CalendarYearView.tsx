import {
  MONTH_NAMES,
  WEEKDAY_SHORT,
  formatLongDate,
  isInMonth,
  monthGridDays,
  parseIsoDate,
} from '@/lib/calendarDates'
import { countPl } from '@/lib/plural'
import { cn } from '@/lib/utils'
import type { CalendarEntry } from '@/types/calendar'

type CalendarYearViewProps = {
  year: number
  entriesByDate: ReadonlyMap<string, CalendarEntry[]>
  today: string
  mainEventDate: string | null
  mainEventName: string
  // Przejście do widoku miesiąca z wybranym dniem.
  onOpenDate: (date: string) => void
}

// 12 mini-miesięcy. Przyciskami są tylko nazwy miesięcy i dni z wpisami
// (lub dzień wydarzenia) - reszta dni to zwykły tekst, żeby Tab nie
// przechodził przez 365 pól.
export function CalendarYearView({
  year,
  entriesByDate,
  today,
  mainEventDate,
  mainEventName,
  onOpenDate,
}: CalendarYearViewProps) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {MONTH_NAMES.map((name, month) => {
        const ref = { year, month }
        const days = monthGridDays(ref)
        const monthEntries = days
          .filter((day) => isInMonth(day, ref))
          .reduce((sum, day) => sum + (entriesByDate.get(day)?.length ?? 0), 0)

        return (
          <section key={name} className="rounded-xl border bg-card p-3" aria-label={`${name} ${year}`}>
            <button
              type="button"
              onClick={() => onOpenDate(`${year}-${String(month + 1).padStart(2, '0')}-01`)}
              className="flex w-full items-baseline justify-between rounded px-1 text-left hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="font-serif text-lg text-foreground">{name}</span>
              <span className="text-xs text-muted-foreground">
                {monthEntries > 0 ? countPl(monthEntries, 'wpis', 'wpisy', 'wpisów') : ''}
              </span>
            </button>

            <div className="mt-2 grid grid-cols-7 text-center text-[10px] text-muted-foreground" aria-hidden="true">
              {WEEKDAY_SHORT.map((day) => (
                <span key={day}>{day}</span>
              ))}
            </div>

            <div className="grid grid-cols-7 text-center text-xs">
              {days.map((day) => {
                if (!isInMonth(day, ref)) {
                  return <span key={day} aria-hidden="true" />
                }

                const entries = entriesByDate.get(day) ?? []
                const isMainEvent = day === mainEventDate
                const isToday = day === today
                const dayNumber = parseIsoDate(day).getDate()
                const cellClass = cn(
                  'mx-auto flex size-7 items-center justify-center rounded-full',
                  isToday && 'font-semibold underline underline-offset-2'
                )

                if (entries.length === 0 && !isMainEvent) {
                  return (
                    <span key={day} className={cn(cellClass, 'text-muted-foreground')}>
                      {dayNumber}
                    </span>
                  )
                }

                const allDone = entries.length > 0 && entries.every((entry) => entry.done)
                const label = [
                  formatLongDate(day),
                  isMainEvent && mainEventName,
                  entries.length > 0 && countPl(entries.length, 'wpis', 'wpisy', 'wpisów'),
                ]
                  .filter(Boolean)
                  .join(', ')

                return (
                  <button
                    key={day}
                    type="button"
                    aria-label={label}
                    title={entries.map((entry) => entry.title).join('\n') || mainEventName}
                    onClick={() => onOpenDate(day)}
                    className={cn(
                      cellClass,
                      'font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isMainEvent
                        ? 'bg-primary text-primary-foreground'
                        : allDone
                          ? 'bg-muted text-muted-foreground'
                          : 'bg-primary/20 text-foreground hover:bg-primary/30'
                    )}
                  >
                    {dayNumber}
                  </button>
                )
              })}
            </div>
          </section>
        )
      })}
    </div>
  )
}
