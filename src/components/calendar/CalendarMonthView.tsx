import { Heart } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent } from 'react'
import { addDaysIso } from '@/lib/money'
import {
  WEEKDAY_SHORT,
  formatLongDate,
  isInMonth,
  monthGridDays,
  parseIsoDate,
  weekdayIndex,
  type MonthRef,
} from '@/lib/calendarDates'
import { countPl } from '@/lib/plural'
import { cn } from '@/lib/utils'
import type { CalendarEntry } from '@/types/calendar'

type CalendarMonthViewProps = {
  month: MonthRef
  entriesByDate: ReadonlyMap<string, CalendarEntry[]>
  selectedDate: string
  today: string
  mainEventDate: string | null
  mainEventName: string
  onSelectDate: (date: string) => void
}

const MAX_TITLES = 2

// Siatka miesiąca (tydzień od poniedziałku). Dzień to przycisk wybierający
// datę - wpisy wybranego dnia pokazuje panel pod / obok siatki. Strzałki
// przesuwają wybór o dzień / tydzień (także do sąsiedniego miesiąca),
// Home / End - początek / koniec tygodnia.
export function CalendarMonthView({
  month,
  entriesByDate,
  selectedDate,
  today,
  mainEventDate,
  mainEventName,
  onSelectDate,
}: CalendarMonthViewProps) {
  const gridRef = useRef<HTMLDivElement>(null)
  // Fokus przenosimy tylko po nawigacji klawiaturą, nie po kliknięciu
  // czy zmianie miesiąca przyciskami.
  const focusAfterKeyRef = useRef(false)
  const days = monthGridDays(month)

  useEffect(() => {
    if (!focusAfterKeyRef.current) return
    focusAfterKeyRef.current = false
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${selectedDate}"]`)?.focus()
  }, [selectedDate, month])

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
      Home: -weekdayIndex(selectedDate),
      End: 6 - weekdayIndex(selectedDate),
    }
    const step = steps[event.key]
    if (step === undefined) return

    event.preventDefault()
    focusAfterKeyRef.current = true
    onSelectDate(addDaysIso(selectedDate, step))
  }

  // Wybrany dzień spoza siatki (np. po zmianie miesiąca) - Tab trafia na 1.
  const focusableDate = days.includes(selectedDate) && isInMonth(selectedDate, month)
    ? selectedDate
    : days.find((day) => isInMonth(day, month))

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="grid grid-cols-7 border-b bg-muted/40 text-center text-xs font-medium text-muted-foreground" aria-hidden="true">
        {WEEKDAY_SHORT.map((day) => (
          <span key={day} className="py-2">
            {day}
          </span>
        ))}
      </div>

      <div ref={gridRef} className="grid grid-cols-7" onKeyDown={handleKeyDown}>
        {days.map((day, index) => {
          const entries = entriesByDate.get(day) ?? []
          const inMonth = isInMonth(day, month)
          const isSelected = day === selectedDate
          const isToday = day === today
          const isMainEvent = day === mainEventDate
          const openCount = entries.filter((entry) => !entry.done).length
          const label = [
            formatLongDate(day),
            isToday && 'dziś',
            isMainEvent && mainEventName,
            entries.length > 0 ? countPl(entries.length, 'wpis', 'wpisy', 'wpisów') : 'brak wpisów',
            entries.length > 0 && openCount === 0 && 'wszystkie zrobione',
          ]
            .filter(Boolean)
            .join(', ')

          return (
            <button
              key={day}
              type="button"
              data-date={day}
              tabIndex={day === focusableDate ? 0 : -1}
              aria-label={label}
              aria-pressed={isSelected}
              aria-current={isToday ? 'date' : undefined}
              onClick={() => onSelectDate(day)}
              className={cn(
                'relative flex min-h-14 flex-col items-stretch gap-1 border-b border-r p-1 text-left transition-colors sm:min-h-24 sm:p-1.5',
                'hover:bg-accent/60 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                index % 7 === 6 && 'border-r-0',
                index >= days.length - 7 && 'border-b-0',
                !inMonth && 'bg-muted/30 text-muted-foreground',
                isSelected && 'bg-primary/10',
                isMainEvent && 'bg-primary/15'
              )}
            >
              <span className="flex items-center justify-between gap-1">
                <span
                  className={cn(
                    'flex size-6 items-center justify-center rounded-full text-xs sm:text-sm',
                    isToday && 'bg-primary font-semibold text-primary-foreground',
                    isSelected && !isToday && 'ring-2 ring-primary'
                  )}
                >
                  {parseIsoDate(day).getDate()}
                </span>
                {isMainEvent && <Heart className="size-3.5 fill-primary text-primary" aria-hidden="true" />}
              </span>

              {/* wąski ekran: kropki */}
              {entries.length > 0 && (
                <span className="flex flex-wrap gap-0.5 px-0.5 sm:hidden" aria-hidden="true">
                  {entries.slice(0, 4).map((entry) => (
                    <span
                      key={entry.id}
                      className={cn('size-1.5 rounded-full', entry.done ? 'bg-muted-foreground/50' : 'bg-primary')}
                    />
                  ))}
                </span>
              )}

              {/* szerszy ekran: nazwy */}
              <span className="hidden flex-col gap-0.5 sm:flex" aria-hidden="true">
                {isMainEvent && (
                  <span className="truncate rounded bg-primary px-1 py-0.5 text-[11px] font-medium text-primary-foreground">
                    {mainEventName}
                  </span>
                )}
                {entries.slice(0, MAX_TITLES).map((entry) => (
                  <span
                    key={entry.id}
                    className={cn(
                      'truncate rounded px-1 py-0.5 text-[11px]',
                      entry.done ? 'bg-muted text-muted-foreground line-through' : 'bg-primary/15 text-foreground'
                    )}
                  >
                    {entry.title}
                  </span>
                ))}
                {entries.length > MAX_TITLES && (
                  <span className="px-1 text-[11px] text-muted-foreground">+{entries.length - MAX_TITLES} więcej</span>
                )}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
