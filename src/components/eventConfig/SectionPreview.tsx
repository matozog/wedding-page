import { Plus } from 'lucide-react'
import { lazy, Suspense, useMemo } from 'react'
import { SiteFooter } from '@/components/layout/SiteFooter'
import { PhotoGallery } from '@/components/photos/PhotoGallery'
import { AboutCoupleSection } from '@/components/sections/AboutCoupleSection'
import { AttendanceSection } from '@/components/sections/AttendanceSection'
import { ContactSection } from '@/components/sections/ContactSection'
import { LocationMapSection } from '@/components/sections/LocationMapSection'
import { SectionHeading } from '@/components/sections/SectionHeading'
import { WeddingScheduleSection } from '@/components/sections/WeddingScheduleSection'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useSeatingPlan } from '@/hooks/useSeatingPlan'
import type { EventPage, EventSectionKey, SectionConfig } from '@/types/eventPage'

// Plan sali (Konva) w osobnym pliku - pobierany dopiero przy podglądzie.
const SeatingPlanSection = lazy(() =>
  import('@/components/sections/SeatingPlanSection').then((module) => ({ default: module.SeatingPlanSection }))
)

const NO_PHOTOS: never[] = []
const noPhotoUrl = async () => null
const cannotDelete = () => false
const noop = async () => {}

// Pusta lista zakupów jak w ShoppingListSection (bez pobierania pozycji).
function ShoppingListPreview({ config }: { config: SectionConfig }) {
  return (
    <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-16 lg:px-8">
      <SectionHeading {...config} />
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <div className="flex justify-center">
          <Button type="button" tabIndex={-1}>
            <Plus className="size-4" aria-hidden="true" />
            Dodaj produkt
          </Button>
        </div>
        <p className="py-6 text-center text-sm text-muted-foreground">{config.content_body ?? 'Lista jest pusta.'}</p>
      </div>
    </section>
  )
}

// Pusty blog jak w BlogSection (bez pobierania wątków).
function BlogPreview({ config }: { config: SectionConfig }) {
  return (
    <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-16 lg:px-8">
      <SectionHeading {...config} />
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <div className="flex justify-center">
          <Button type="button" tabIndex={-1}>
            <Plus className="size-4" aria-hidden="true" />
            Nowy wątek
          </Button>
        </div>
        <p className="py-6 text-center text-sm text-muted-foreground">
          {config.content_body ?? 'Nie ma jeszcze żadnego wątku.'}
        </p>
      </div>
    </section>
  )
}

// Plan sali z bazy (tylko odczyt); bez stołów - sam nagłówek i wskazówka.
function SeatingPreview({ eventId, config }: { eventId: string; config: SectionConfig }) {
  const { plan, failed } = useSeatingPlan(eventId)

  if (plan && plan.tables.length > 0) {
    return (
      <Suspense fallback={null}>
        <SeatingPlanSection header={config} hint={config.content_body} plan={plan} />
      </Suspense>
    )
  }

  return (
    <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-16 lg:px-8">
      <SectionHeading {...config} />
      <Card className="border-border/80 bg-card/80">
        <CardContent className="space-y-2 pt-6 text-center text-sm text-muted-foreground">
          {config.content_body && <p className="text-xs">{config.content_body}</p>}
          <p>{failed ? 'Nie udało się wczytać planu sali.' : 'Plan sali nie ma jeszcze stołów.'}</p>
        </CardContent>
      </Card>
    </section>
  )
}

// Jedna sekcja strony wydarzenia z podanej konfiguracji (także niezapisanej)
// - te same komponenty co na stronie gości.
export function SectionPreview({ page, section }: { page: EventPage; section: EventSectionKey }) {
  const config = page.sections[section]
  // Stabilna tablica - usePagePhotoUrls tworzy adresy przy każdej nowej.
  const aboutPhotos = useMemo(() => page.photos.filter((photo) => photo.section === 'couple'), [page.photos])

  switch (section) {
    case 'gallery':
      return (
        <PhotoGallery
          header={config}
          emptyText={config.content_body}
          photos={NO_PHOTOS}
          loading={false}
          getPhotoUrl={noPhotoUrl}
          canDeletePhoto={cannotDelete}
          onDeletePhoto={noop}
        />
      )
    case 'couple':
      return (
        <AboutCoupleSection
          config={config}
          facts={page.facts}
          photos={aboutPhotos}
        />
      )
    case 'schedule':
      return <WeddingScheduleSection header={config} items={page.schedule} />
    case 'seating':
      return <SeatingPreview eventId={page.event.id} config={config} />
    case 'shopping':
      return <ShoppingListPreview config={config} />
    case 'blog':
      return <BlogPreview config={config} />
    case 'attendance':
      return (
        <AttendanceSection
          header={config}
          pendingText={config.content_body}
          status="NONE"
          sending={false}
          error={null}
          onRequest={noop}
          onCancel={noop}
        />
      )
    case 'location':
      return <LocationMapSection header={config} locations={page.locations} />
    case 'contact':
      return <ContactSection header={config} contacts={page.contacts} />
    case 'footer':
      return <SiteFooter eventName={page.event.name} message={config.content_body} />
    default:
      return null
  }
}
