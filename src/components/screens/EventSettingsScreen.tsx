import { EventConfigPanel, type EventPageState } from '@/components/eventConfig/EventConfigPanel'
import { ManagementLayout } from '@/components/layout/ManagementLayout'
import { ROUTES } from '@/lib/routes'
import type { AppTheme } from '@/config/themes'
import type { EventPreview } from '@/types/event'

type EventSettingsScreenProps = {
  eventId: string
  eventName: string
  nickname: string
  // ADMIN wydarzenia (także super admin). EDITOR nie widzi konfiguracji.
  canView: boolean
  error: string | null
  // Strona wybranego wydarzenia z App - zmiany od razu widać na stronie.
  pageState: EventPageState
  onOpenPage: (event: EventPreview) => void
  onEventChanged: (eventId: string, event: EventPreview | null) => void
  onThemeSaved: (eventId: string, theme: AppTheme) => void
  onLogout: () => void
}

// /management/config - konfiguracja wybranego wydarzenia dla jego admina.
export function EventSettingsScreen({
  eventId,
  eventName,
  nickname,
  canView,
  error,
  pageState,
  onOpenPage,
  onEventChanged,
  onThemeSaved,
  onLogout,
}: EventSettingsScreenProps) {
  return (
    <ManagementLayout
      eventName={eventName}
      nickname={nickname}
      canView={canView}
      error={error}
      breadcrumbs={[{ label: 'Zarządzanie', to: ROUTES.management }, { label: 'Konfiguracja strony' }]}
      onLogout={onLogout}
    >
      <EventConfigPanel
        eventId={eventId}
        state={pageState}
        backLink={{ to: ROUTES.management, label: 'Wróć do zarządzania' }}
        onOpenPage={onOpenPage}
        onEventChanged={onEventChanged}
        onThemeSaved={onThemeSaved}
      />
    </ManagementLayout>
  )
}
