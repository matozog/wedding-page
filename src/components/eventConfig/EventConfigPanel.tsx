import { Loader2 } from 'lucide-react'
import { useCallback, type Dispatch, type SetStateAction } from 'react'
import { Link } from 'react-router'
import { GeneralSettings } from '@/components/eventConfig/GeneralSettings'
import { SectionsSettings } from '@/components/eventConfig/SectionsSettings'
import { SettingsCard } from '@/components/eventConfig/fields'
import { EventThemePreview } from '@/components/eventConfig/ThemePreviews'
import { ThemeSettings } from '@/components/eventConfig/ThemeSettings'
import { Button } from '@/components/ui/button'
import { ErrorMessage } from '@/components/ui/ErrorMessage'
import { setEventTheme } from '@/lib/eventPageApi'
import type { AppTheme } from '@/config/themes'
import type { EventPreview } from '@/types/event'
import type { EventPage } from '@/types/eventPage'

// Stan strony wydarzenia (useEventPage) - ekran decyduje, skąd go bierze.
export type EventPageState = {
  page: EventPage | null
  setPage: Dispatch<SetStateAction<EventPage | null>>
  loading: boolean
  error: string | null
  notFound: boolean
  reload: () => Promise<void>
}

type EventConfigPanelProps = {
  eventId: string
  state: EventPageState
  // Dokąd wrócić, gdy wydarzenia nie ma (lista wydarzeń / zarządzanie).
  backLink: { to: string; label: string }
  onOpenPage: (event: EventPreview) => void
  onEventChanged: (eventId: string, event: EventPreview | null) => void
  onThemeSaved: (eventId: string, theme: AppTheme) => void
}

// Konfiguracja jednego wydarzenia: ogólne, wygląd, sekcje strony. Wspólna dla
// panelu organizatora (/events/:id) i zarządzania wydarzeniem
// (/management/config). Zapisy autoryzuje baza (ADMIN wydarzenia albo super
// admin).
export function EventConfigPanel({
  eventId,
  state,
  backLink,
  onOpenPage,
  onEventChanged,
  onThemeSaved,
}: EventConfigPanelProps) {
  const { page, setPage, loading, error, notFound, reload } = state

  const update = useCallback(
    (change: (current: EventPage) => EventPage) => setPage((current) => (current ? change(current) : current)),
    [setPage]
  )

  const preview = (current: EventPage): EventPreview => ({
    id: current.event.id,
    name: current.event.name,
    startsAt: current.event.starts_at,
  })

  if (page) {
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <h1 className="font-serif text-3xl text-foreground">{page.event.name}</h1>

        <SettingsCard id="event-general" title="Ogólne">
          <GeneralSettings
            key={page.event.id}
            event={page.event}
            onSaved={(name, startsAt) => {
              update((current) => ({ ...current, event: { ...current.event, name, starts_at: startsAt } }))
              onEventChanged(eventId, { id: eventId, name, startsAt })
            }}
            onGuestSharingSaved={(enabled) =>
              update((current) => ({ ...current, event: { ...current.event, guest_sharing_enabled: enabled } }))
            }
            onClosedSaved={(closedAt) =>
              update((current) => ({ ...current, event: { ...current.event, closed_at: closedAt } }))
            }
            onOpenPage={() => onOpenPage(preview(page))}
          />
        </SettingsCard>

        <SettingsCard
          id="event-theme"
          title="Wygląd"
          description="Kolory strony wydarzenia i jego panelu zarządzania: zestaw i opcjonalnie własne kolory. Panel organizatora używa motywu wybranego wydarzenia."
        >
          <ThemeSettings
            key={page.event.id}
            theme={{ key: page.event.theme, colors: page.event.theme_colors }}
            preview={<EventThemePreview eventName={page.event.name} />}
            onSave={(theme) => setEventTheme(eventId, theme)}
            onSaved={(theme) => {
              update((current) => ({
                ...current,
                event: { ...current.event, theme: theme.key, theme_colors: theme.colors },
              }))
              onThemeSaved(eventId, theme)
            }}
          />
        </SettingsCard>

        <SettingsCard
          id="event-sections"
          title="Sekcje strony"
          description="Ukryte sekcje znikają ze strony i z menu. Zmiana widoczności zapisuje się od razu."
        >
          <SectionsSettings page={page} onChange={update} />
        </SettingsCard>
      </div>
    )
  }

  if (loading) {
    return (
      <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        Wczytywanie wydarzenia…
      </p>
    )
  }

  if (notFound) {
    return (
      <div className="mx-auto mt-10 flex max-w-md flex-col items-center gap-4 text-center">
        <h1 className="font-serif text-2xl text-foreground">Nie znaleziono wydarzenia</h1>
        <p className="text-sm text-muted-foreground">Mogło zostać usunięte.</p>
        <Button asChild>
          <Link to={backLink.to}>{backLink.label}</Link>
        </Button>
      </div>
    )
  }

  return (
    <div role="alert" className="flex flex-col items-start gap-3">
      <ErrorMessage message={error} />
      <Button type="button" variant="outline" onClick={() => void reload()}>
        Spróbuj ponownie
      </Button>
    </div>
  )
}
