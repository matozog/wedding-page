import { GuestManagementPanel } from '@/components/guests/GuestManagementPanel'
import { ManagementLayout } from '@/components/layout/ManagementLayout'
import { ROUTES } from '@/lib/routes'

type GuestsManagementScreenProps = {
  eventId: string
  eventName: string
  nickname: string
  canView: boolean
  canEdit: boolean
  // tylko ADMIN - usuwanie gości i grup
  canDelete: boolean
  // tylko ADMIN - eksport i import XLSX (ograniczenie tylko w UI)
  canTransfer: boolean
  error: string | null
  onLogout: () => void
}

export function GuestsManagementScreen({
  eventId,
  eventName,
  nickname,
  canView,
  canEdit,
  canDelete,
  canTransfer,
  error,
  onLogout,
}: GuestsManagementScreenProps) {
  return (
    <ManagementLayout
      eventName={eventName}
      nickname={nickname}
      canView={canView}
      error={error}
      breadcrumbs={[{ label: 'Zarządzanie', to: ROUTES.management }, { label: 'Goście' }]}
      fillViewport
      onLogout={onLogout}
    >
      <GuestManagementPanel
        eventId={eventId}
        eventName={eventName}
        canEdit={canEdit}
        canDelete={canDelete}
        canTransfer={canTransfer}
      />
    </ManagementLayout>
  )
}
