import { CalendarDays, ChevronRight, LayoutGrid, Settings2, ShoppingBasket, UserCheck, Users, Wallet } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { ManagementLayout } from '@/components/layout/ManagementLayout'
import { useAttendanceRequests } from '@/hooks/useAttendanceRequests'
import { useCalendarSummary } from '@/hooks/useCalendarSummary'
import { useExpenseSummary } from '@/hooks/useExpenseSummary'
import { useGuestSummary } from '@/hooks/useGuestSummary'
import { useShoppingSummary } from '@/hooks/useShoppingSummary'
import { describeDistance } from '@/lib/calendarDates'
import { formatPlnShort, todayIso } from '@/lib/money'
import { countPl } from '@/lib/plural'
import { ROUTES } from '@/lib/routes'

// Kafelek działa jako link także bez podsumowania.
const SUMMARY_ERROR = 'Nie udało się wczytać podsumowania.'

type ManagementScreenProps = {
  eventId: string
  eventName: string
  nickname: string
  canView: boolean
  // tylko ADMIN - wydatki i konfiguracja strony
  canManage: boolean
  error: string | null
  onLogout: () => void
}

function ManagementTile({
  to,
  icon,
  title,
  description,
  summary,
}: {
  to: string
  icon: ReactNode
  title: string
  description: string
  summary: ReactNode
}) {
  return (
    <Link
      to={to}
      className="group flex flex-col gap-3 rounded-xl border bg-card p-5 shadow-sm transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
          {icon}
        </span>
        <h2 className="flex-1 font-serif text-2xl text-foreground">{title}</h2>
        <ChevronRight
          className="size-5 text-muted-foreground transition-transform group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </div>
      <p className="text-sm text-muted-foreground">{description}</p>
      <p className="text-sm font-medium text-foreground">{summary}</p>
    </Link>
  )
}

// Strona główna zarządzania - kafelki prowadzące do kolejnych modułów.
export function ManagementScreen({
  eventId,
  eventName,
  nickname,
  canView,
  canManage,
  error,
  onLogout,
}: ManagementScreenProps) {
  const { stats, failed } = useGuestSummary(eventId, canView)
  const expenses = useExpenseSummary(eventId, canManage)
  const shopping = useShoppingSummary(eventId, canView)
  const attendance = useAttendanceRequests(eventId, canView)
  const calendar = useCalendarSummary(eventId, canManage)

  const guestSummary = stats
    ? `${countPl(stats.all.total, 'osoba', 'osoby', 'osób')} na liście · ${stats.expected.total} spodziewanych`
    : failed
      ? SUMMARY_ERROR
      : 'Wczytywanie…'

  const expenseSummary = expenses.stats
    ? expenses.stats.count === 0
      ? 'Brak wydatków'
      : [
          `${formatPlnShort(expenses.stats.paid)} z ${formatPlnShort(expenses.stats.total)} opłacone`,
          expenses.stats.overdue.count > 0 && `${expenses.stats.overdue.count} po terminie`,
        ]
          .filter(Boolean)
          .join(' · ')
    : expenses.failed
      ? SUMMARY_ERROR
      : 'Wczytywanie…'

  const shoppingSummary = shopping.summary
    ? [
        shopping.summary.count === 0
          ? 'Lista jest pusta'
          : `${countPl(shopping.summary.count, 'pozycja', 'pozycje', 'pozycji')} · ${shopping.summary.free} bez osoby`,
        shopping.summary.eventClosed && 'tylko do podglądu',
      ]
        .filter(Boolean)
        .join(' · ')
    : SUMMARY_ERROR

  // Kafelek tylko przy sekcji włączonej na stronie. Gdy podsumowanie się nie
  // wczytało, zostaje jako link (panel sam sprawdzi sekcję).
  const showShopping = shopping.summary ? shopping.summary.sectionVisible : shopping.failed

  const attendanceCounts = attendance.requests
    ? {
        pending: attendance.requests.filter((request) => request.state === 'PENDING').length,
        linked: attendance.requests.filter((request) => request.state === 'LINKED').length,
        withdrawn: attendance.requests.filter((request) => request.state === 'WITHDRAWN').length,
      }
    : null
  const attendanceSummary = attendanceCounts
    ? [
        attendanceCounts.pending > 0
          ? countPl(attendanceCounts.pending, 'oczekujące', 'oczekujące', 'oczekujących')
          : 'Brak oczekujących',
        `${attendanceCounts.linked} przypisanych`,
        attendanceCounts.withdrawn > 0 && `${attendanceCounts.withdrawn} wycofanych`,
      ]
        .filter(Boolean)
        .join(' · ')
    : attendance.failed
      ? SUMMARY_ERROR
      : 'Wczytywanie…'

  const calendarSummary = calendar.summary
    ? calendar.summary.next
      ? [
          `Najbliższe: ${calendar.summary.next.title} · ${describeDistance(calendar.summary.next.entry_date, todayIso())}`,
          calendar.summary.upcomingToPay > 0 && `${formatPlnShort(calendar.summary.upcomingToPay)} w 30 dni`,
          calendar.summary.overdueCount > 0 && `${calendar.summary.overdueCount} zaległe`,
        ]
          .filter(Boolean)
          .join(' · ')
      : calendar.summary.overdueCount > 0
        ? `${calendar.summary.overdueCount} zaległe`
        : 'Nic zaplanowanego'
    : calendar.failed
      ? SUMMARY_ERROR
      : 'Wczytywanie…'

  return (
    <ManagementLayout
      eventName={eventName}
      nickname={nickname}
      canView={canView}
      error={error}
      breadcrumbs={[{ label: 'Zarządzanie' }]}
      onLogout={onLogout}
    >
      <h1 className="font-serif text-3xl text-foreground">Zarządzanie</h1>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <ManagementTile
          to={ROUTES.managementGuests}
          icon={<Users className="size-5" aria-hidden="true" />}
          title="Goście"
          description="Lista gości, grupy (rodziny) i przewidywana obecność."
          summary={guestSummary}
        />
        <ManagementTile
          to={ROUTES.managementAttendance}
          icon={<UserCheck className="size-5" aria-hidden="true" />}
          title="Potwierdzenia"
          description="Zgłoszenia obecności od gości i przypisanie ich do osób z listy."
          summary={attendanceSummary}
        />
        <ManagementTile
          to={ROUTES.managementSeating}
          icon={<LayoutGrid className="size-5" aria-hidden="true" />}
          title="Plan sali"
          description="Układ stołów, usadzanie gości i publikacja planu na stronie."
          summary="Przejdź do edytora"
        />
        {showShopping && (
          <ManagementTile
            to={ROUTES.managementShopping}
            icon={<ShoppingBasket className="size-5" aria-hidden="true" />}
            title="Lista zakupów"
            description="Co trzeba kupić lub przynieść i kto się tym zajmuje."
            summary={shoppingSummary}
          />
        )}
        {canManage && (
          <ManagementTile
            to={ROUTES.managementExpenses}
            icon={<Wallet className="size-5" aria-hidden="true" />}
            title="Wydatki"
            description="Koszty, zadatki i terminy płatności, budżet wg kategorii."
            summary={expenseSummary}
          />
        )}
        {canManage && (
          <ManagementTile
            to={ROUTES.managementCalendar}
            icon={<CalendarDays className="size-5" aria-hidden="true" />}
            title="Kalendarz"
            description="Przygotowania przed wydarzeniem: zakupy, spotkania, sesje i potrzebne środki."
            summary={calendarSummary}
          />
        )}
        {canManage && (
          <ManagementTile
            to={ROUTES.managementConfig}
            icon={<Settings2 className="size-5" aria-hidden="true" />}
            title="Konfiguracja strony"
            description="Nazwa, data, kod dostępu, wygląd i treści sekcji strony wydarzenia."
            summary="Przejdź do ustawień"
          />
        )}
      </div>
    </ManagementLayout>
  )
}
