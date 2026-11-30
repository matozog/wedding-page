import { AttendanceManagementPanel } from '@/components/attendance/AttendanceManagementPanel'
import { ManagementLayout } from '@/components/layout/ManagementLayout'
import { ROUTES } from '@/lib/routes'

type AttendanceManagementScreenProps = {
  eventId: string
  eventName: string
  nickname: string
  // ADMIN i EDITOR (podgląd).
  canView: boolean
  // ADMIN - przypisywanie, odpinanie, odrzucanie (baza sprawdza to samo).
  canEdit: boolean
  error: string | null
  onLogout: () => void
}

export function AttendanceManagementScreen({
  eventId,
  eventName,
  nickname,
  canView,
  canEdit,
  error,
  onLogout,
}: AttendanceManagementScreenProps) {
  return (
    <ManagementLayout
      eventName={eventName}
      nickname={nickname}
      canView={canView}
      error={error}
      breadcrumbs={[{ label: 'Zarządzanie', to: ROUTES.management }, { label: 'Potwierdzenia' }]}
      onLogout={onLogout}
    >
      <AttendanceManagementPanel key={eventId} eventId={eventId} canEdit={canEdit} />
    </ManagementLayout>
  )
}
