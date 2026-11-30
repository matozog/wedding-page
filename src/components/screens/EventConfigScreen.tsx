import { EventConfigPanel } from '@/components/eventConfig/EventConfigPanel'
import { ManagementLayout } from '@/components/layout/ManagementLayout'
import { useEventPage } from '@/hooks/useEventPage'
import { ROUTES } from '@/lib/routes'
import type { AppTheme } from '@/config/themes'
import type { EventPreview } from '@/types/event'
import { OrganizerGate, type OrganizerAccess } from './OrganizerGate'

type EventConfigScreenProps = {
  eventId: string
  access: OrganizerAccess
  currentEventId: string | null
  onOpenPage: (event: EventPreview) => void
  onEventChanged: (eventId: string, event: EventPreview | null) => void
  onThemeSaved: (eventId: string, theme: AppTheme) => void
}

// /events/:eventId - konfiguracja dowolnego wydarzenia z panelu organizatora
// (super admin). Admin wydarzenia konfiguruje je w zarządzaniu
// (EventSettingsScreen).
export function EventConfigScreen(props: EventConfigScreenProps) {
  return (
    <OrganizerGate access={props.access}>
      <EventConfigContent {...props} />
    </OrganizerGate>
  )
}

function EventConfigContent({
  eventId,
  access,
  currentEventId,
  onOpenPage,
  onEventChanged,
  onThemeSaved,
}: EventConfigScreenProps) {
  const state = useEventPage(eventId)

  return (
    <ManagementLayout
      eventName="Panel organizatora"
      nickname={access.accountLabel}
      canView
      error={access.error}
      breadcrumbs={[{ label: 'Wydarzenia', to: ROUTES.events }, { label: state.page?.event.name ?? 'Wydarzenie' }]}
      showEventLink={currentEventId !== null}
      showEventsLink={false}
      onLogout={access.onLogout}
    >
      <EventConfigPanel
        eventId={eventId}
        state={state}
        backLink={{ to: ROUTES.events, label: 'Wróć do listy wydarzeń' }}
        onOpenPage={onOpenPage}
        onEventChanged={onEventChanged}
        onThemeSaved={onThemeSaved}
      />
    </ManagementLayout>
  )
}
