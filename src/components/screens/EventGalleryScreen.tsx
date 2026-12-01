import { Loader2, Share2, X } from 'lucide-react'
import { Fragment, lazy, Suspense, useMemo, useState } from 'react'
import { AttendanceStatusDialog } from '@/components/attendance/AttendanceStatusDialog'
import { AboutCoupleSection } from '@/components/sections/AboutCoupleSection'
import { AttendanceSection } from '@/components/sections/AttendanceSection'
import { BlogSection } from '@/components/sections/BlogSection'
import { ContactSection } from '@/components/sections/ContactSection'
import { LocationMapSection } from '@/components/sections/LocationMapSection'
import { ShoppingListSection } from '@/components/sections/ShoppingListSection'
import { WeddingScheduleSection } from '@/components/sections/WeddingScheduleSection'
import { SiteFooter } from '@/components/layout/SiteFooter'
import type { SectionNavAction, SectionNavLink } from '@/components/layout/SectionNav'
import { SiteHeader } from '@/components/layout/SiteHeader'
import { PhotoGallery } from '@/components/photos/PhotoGallery'
import { ShareEventDialog } from '@/components/share/ShareEventDialog'
import { Button } from '@/components/ui/button'
import { ErrorMessage } from '@/components/ui/ErrorMessage'
import { SECTION_IDS, SECTION_NAV_ITEMS } from '@/config/navigation'
import { useMyAttendance } from '@/hooks/useMyAttendance'
import { useSeatingPlan } from '@/hooks/useSeatingPlan'
import { sectionOrder, type EventPage, type EventSectionKey } from '@/types/eventPage'
import type { Photo } from '@/types/photo'

// Plan sali (Konva) w osobnym pliku - pobierany tylko, gdy sekcja jest na stronie.
const SeatingPlanSection = lazy(() =>
  import('@/components/sections/SeatingPlanSection').then((module) => ({ default: module.SeatingPlanSection }))
)

type EventGalleryScreenProps = {
  eventName: string
  nickname: string
  userId: string | null
  // ADMIN / EDITOR / super admin - edycja wszystkich pozycji listy zakupów.
  isOrganizer: boolean
  // Zmiana wymusza ponowne pobranie listy zakupów (np. po zmianie pseudonimu).
  listRefreshKey: number
  // Konfiguracja strony (sekcje, treści) - null do wczytania.
  page: EventPage | null
  pageError: string | null
  // Wydarzenie nie istnieje albo użytkownik stracił do niego dostęp.
  pageNotFound: boolean
  onRetryPage: () => void
  onLeaveEvent: () => void
  photos: Photo[]
  loadingPhotos: boolean
  uploading: boolean
  uploadProgress: number
  error: string | null
  // Zamknięcie komunikatu błędu.
  onDismissError: () => void
  navLinks?: readonly SectionNavLink[]
  // Link do udostępnienia wydarzenia; brak - użytkownik nie może udostępniać.
  getShareLink?: () => Promise<string>
  describeShareError?: (err: unknown) => string
  canDeletePhoto: (photo: Photo) => boolean
  getPhotoUrl: (path: string) => Promise<string | null>
  onUpload: (files: File[]) => void
  onDeletePhoto: (photo: Photo) => Promise<void>
  onLogout: () => void
}

// Sekcja jest na stronie, gdy jest włączona w konfiguracji i ma treść
// (np. plan bez punktów nie jest pokazywany). Plan sali - gdy jest
// opublikowany i ma stoły (organizator widzi też nieopublikowany podgląd).
const visibleSections = (
  page: EventPage | null,
  hasSeatingPlan: boolean,
  canRequestAttendance: boolean
): ReadonlySet<EventSectionKey> => {
  if (!page) return new Set()

  const about = page.sections.couple
  const hasContent: Record<EventSectionKey, boolean> = {
    gallery: true,
    couple: Boolean(about?.content_title || about?.content_body || page.facts.length > 0 || page.photos.length > 0),
    seating: hasSeatingPlan,
    // pusta lista też jest pokazywana - goście ją wypełniają
    shopping: true,
    // tylko do czasu potwierdzenia i nie w zakończonym wydarzeniu
    attendance: canRequestAttendance,
    // pusty blog też jest pokazywany - goście zakładają wątki
    blog: true,
    schedule: page.schedule.length > 0,
    location: page.locations.length > 0,
    contact: page.contacts.length > 0,
    footer: true,
  }

  const keys = Object.keys(hasContent) as EventSectionKey[]
  return new Set(keys.filter((key) => page.sections[key]?.is_visible && hasContent[key]))
}

export function EventGalleryScreen({
  eventName,
  nickname,
  userId,
  isOrganizer,
  listRefreshKey,
  page,
  pageError,
  pageNotFound,
  onRetryPage,
  onLeaveEvent,
  photos,
  loadingPhotos,
  uploading,
  uploadProgress,
  error,
  onDismissError,
  navLinks,
  getShareLink,
  describeShareError,
  canDeletePhoto,
  getPhotoUrl,
  onUpload,
  onDeletePhoto,
  onLogout,
}: EventGalleryScreenProps) {
  const seatingEnabled = page?.sections.seating?.is_visible ? page.event.id : null
  const { plan: seatingPlan, failed: seatingFailed, retry: retrySeating } = useSeatingPlan(seatingEnabled)
  // Błąd pobrania też pokazuje sekcję (z komunikatem) - inaczej wyglądałby
  // jak brak planu.
  const hasSeatingPlan = (seatingPlan !== null && seatingPlan.tables.length > 0) || seatingFailed
  const myAttendance = useMyAttendance(page?.event.id ?? null)
  const attendanceStatus = myAttendance.attendance?.status ?? null
  // Zakończone wydarzenie: bez nowych potwierdzeń obecności, a sekcje
  // edytowane przez gości (lista zakupów) tylko do podglądu.
  const eventClosed = Boolean(page?.event.closed_at)
  const canRequestAttendance = !eventClosed && (attendanceStatus === 'NONE' || attendanceStatus === 'PENDING')
  const [attendanceOpen, setAttendanceOpen] = useState(false)
  const visible = useMemo(
    () => visibleSections(page, hasSeatingPlan, canRequestAttendance),
    [page, hasSeatingPlan, canRequestAttendance]
  )
  const aboutPhotos = useMemo(() => page?.photos.filter((photo) => photo.section === 'couple') ?? [], [page])
  // Kolejność sekcji ustawia admin w konfiguracji wydarzenia (stopka osobno).
  const order = useMemo(() => (page ? sectionOrder(page.sections) : []), [page])
  const navItems = useMemo(
    () =>
      order
        .filter((key) => visible.has(key))
        .flatMap((key) => SECTION_NAV_ITEMS.filter((item) => item.key === key))
        .map((item) => ({
          ...item,
          label: page?.sections[item.key]?.nav_label ?? item.label,
        })),
    [order, page, visible]
  )
  const [shareOpen, setShareOpen] = useState(false)
  const navActions = useMemo<SectionNavAction[] | undefined>(
    () =>
      getShareLink
        ? [{ key: 'share', label: 'Udostępnij wydarzenie', icon: Share2, onSelect: () => setShareOpen(true) }]
        : undefined,
    [getShareLink]
  )


  const renderSection = (page: EventPage, key: EventSectionKey) => {
    switch (key) {
      case 'gallery':
        return (
          <PhotoGallery
            header={page.sections.gallery}
            emptyText={page.sections.gallery.content_body}
            photos={photos}
            loading={loadingPhotos}
            getPhotoUrl={getPhotoUrl}
            canDeletePhoto={canDeletePhoto}
            onDeletePhoto={onDeletePhoto}
          />
        )
      case 'couple':
        return <AboutCoupleSection config={page.sections.couple} facts={page.facts} photos={aboutPhotos} />
      case 'schedule':
        return <WeddingScheduleSection header={page.sections.schedule} items={page.schedule} />
      case 'seating':
        return seatingFailed ? (
          <section
            id={SECTION_IDS.seating}
            className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-14"
            role="alert"
          >
            <ErrorMessage message="Nie udało się wczytać planu sali." />
            <Button type="button" variant="outline" onClick={retrySeating}>
              Spróbuj ponownie
            </Button>
          </section>
        ) : seatingPlan ? (
          <Suspense fallback={null}>
            <SeatingPlanSection
              header={page.sections.seating}
              hint={page.sections.seating.content_body}
              plan={seatingPlan}
            />
          </Suspense>
        ) : null
      case 'shopping':
        return (
          <ShoppingListSection
            eventId={page.event.id}
            header={page.sections.shopping}
            emptyText={page.sections.shopping.content_body}
            userId={userId}
            isOrganizer={isOrganizer}
            readOnly={eventClosed}
            refreshKey={listRefreshKey}
          />
        )
      case 'blog':
        return (
          <BlogSection
            eventId={page.event.id}
            header={page.sections.blog}
            emptyText={page.sections.blog.content_body}
            userId={userId}
            isOrganizer={isOrganizer}
            readOnly={eventClosed}
            refreshKey={listRefreshKey}
          />
        )
      case 'attendance':
        return attendanceStatus === 'NONE' || attendanceStatus === 'PENDING' ? (
          <AttendanceSection
            header={page.sections.attendance}
            pendingText={page.sections.attendance.content_body}
            status={attendanceStatus}
            sending={myAttendance.sending}
            error={myAttendance.error}
            onRequest={() => void myAttendance.request()}
            onCancel={() => void myAttendance.cancelRequest()}
          />
        ) : null
      case 'location':
        return <LocationMapSection header={page.sections.location} locations={page.locations} />
      case 'contact':
        return <ContactSection header={page.sections.contact} contacts={page.contacts} />
      default:
        return null
    }
  }

  return (
    <div className="min-h-svh bg-background">
      <SiteHeader
        eventName={eventName}
        nickname={nickname}
        uploading={uploading}
        uploadProgress={uploadProgress}
        navItems={navItems}
        canUpload={visible.has('gallery')}
        navLinks={navLinks}
        navActions={navActions}
        onUpload={onUpload}
        onLogout={onLogout}
        onShowAttendance={attendanceStatus === 'CONFIRMED' ? () => setAttendanceOpen(true) : undefined}
      />

      {page ? (
        order
          .filter((key) => visible.has(key))
          .map((key) => <Fragment key={key}>{renderSection(page, key)}</Fragment>)
      ) : pageNotFound ? (
        <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-24 text-center">
          <p className="font-serif text-2xl text-foreground">Nie masz dostępu do tego wydarzenia</p>
          <p className="text-sm text-muted-foreground">Mogło zostać usunięte albo usunięto Cię z listy uczestników.</p>
          <Button type="button" onClick={onLeaveEvent}>
            Wpisz kod ponownie
          </Button>
        </div>
      ) : pageError ? (
        <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-24">
          <ErrorMessage message={pageError} />
          <Button type="button" variant="outline" onClick={onRetryPage}>
            Spróbuj ponownie
          </Button>
        </div>
      ) : (
        <div className="flex items-center justify-center gap-2 py-24 text-muted-foreground" role="status">
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          Wczytywanie strony…
        </div>
      )}

      {visible.has('footer') && <SiteFooter eventName={eventName} message={page?.sections.footer.content_body ?? null} />}

      <AttendanceStatusDialog
        open={attendanceOpen && attendanceStatus === 'CONFIRMED'}
        onOpenChange={setAttendanceOpen}
        guestName={myAttendance.attendance?.guestName ?? null}
        closed={eventClosed}
        onWithdraw={myAttendance.withdraw}
      />

      {getShareLink && (
        <ShareEventDialog
          key={page?.event.id}
          open={shareOpen}
          onOpenChange={setShareOpen}
          eventName={eventName}
          getLink={getShareLink}
          describeError={describeShareError}
        />
      )}

      {error && (
        <div
          role="alert"
          className="fixed bottom-4 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-start gap-2 rounded-lg border border-destructive/40 bg-background p-1 shadow-lg"
        >
          <div className="min-w-0 flex-1">
            <ErrorMessage message={error} />
          </div>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-8 shrink-0"
            onClick={onDismissError}
            aria-label="Zamknij komunikat"
            title="Zamknij"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  )
}
