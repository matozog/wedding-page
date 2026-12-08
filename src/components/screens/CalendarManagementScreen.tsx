import { CalendarManagementPanel } from '@/components/calendar/CalendarManagementPanel'
import { ManagementLayout } from '@/components/layout/ManagementLayout'
import { ROUTES } from '@/lib/routes'

type CalendarManagementScreenProps = {
  eventId: string
  eventName: string
  eventStartsAt: string | null
  nickname: string
  // Kalendarz jest tylko dla ADMIN - EDITOR widzi kartę "Brak dostępu".
  canView: boolean
  error: string | null
  onLogout: () => void
}

export function CalendarManagementScreen({
  eventId,
  eventName,
  eventStartsAt,
  nickname,
  canView,
  error,
  onLogout,
}: CalendarManagementScreenProps) {
  return (
    <ManagementLayout
      eventName={eventName}
      nickname={nickname}
      canView={canView}
      error={error}
      breadcrumbs={[{ label: 'Zarządzanie', to: ROUTES.management }, { label: 'Kalendarz' }]}
      onLogout={onLogout}
    >
      <CalendarManagementPanel eventId={eventId} eventName={eventName} eventStartsAt={eventStartsAt} />
    </ManagementLayout>
  )
}
