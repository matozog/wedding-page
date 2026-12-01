import { ArrowDown, ArrowUp, ChevronDown } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { describeSaveError } from '@/components/events/eventFormat'
import { Button } from '@/components/ui/button'
import { ErrorMessage } from '@/components/ui/ErrorMessage'
import { Switch } from '@/components/ui/switch'
import { setEventSectionOrder, setEventSectionVisibility } from '@/lib/eventPageApi'
import { cn } from '@/lib/utils'
import {
  EVENT_SECTIONS,
  moveSection,
  sectionOrder,
  withSectionOrder,
  type AboutFact,
  type EventContact,
  type EventLocation,
  type EventPage,
  type EventSectionKey,
  type ScheduleItem,
  type SectionTexts,
} from '@/types/eventPage'
import { AboutEditor } from './AboutEditor'
import { ContactsEditor } from './ContactsEditor'
import { LocationsEditor } from './LocationsEditor'
import { PagePhotosManager } from './PagePhotosManager'
import { ScheduleEditor } from './ScheduleEditor'
import { SectionPreviewDialog, type SectionPreviewState } from './SectionPreviewDialog'
import { ShoppingListEditor } from './ShoppingListEditor'
import { TextSectionEditor } from './TextSectionEditor'

type SectionsSettingsProps = {
  page: EventPage
  onChange: (update: (page: EventPage) => EventPage) => void
}

// Sekcja włączona, ale bez treści, nie jest pokazywana gościom.
const isEmpty = (page: EventPage, key: EventSectionKey) => {
  switch (key) {
    case 'schedule':
      return page.schedule.length === 0
    case 'location':
      return page.locations.length === 0
    case 'contact':
      return page.contacts.length === 0
    case 'couple': {
      const about = page.sections.couple
      return !about?.content_title && !about?.content_body && page.facts.length === 0 && page.photos.length === 0
    }
    default:
      return false
  }
}

const sectionLabel = (key: EventSectionKey) => EVENT_SECTIONS.find((item) => item.key === key)?.label ?? key

// Lista sekcji strony: widoczność (zapis od razu) i edycja treści.
export function SectionsSettings({ page, onChange }: SectionsSettingsProps) {
  const id = useId()
  const eventId = page.event.id
  const [expanded, setExpanded] = useState<EventSectionKey | null>(null)
  const [savingKey, setSavingKey] = useState<EventSectionKey | null>(null)
  // Przycisk przesunięcia, który ma dostać fokus po zmianie kolejności -
  // przeniesiony w DOM element traci fokus, a przycisk na brzegu listy
  // jest wyłączany.
  const [focusAfterMove, setFocusAfterMove] = useState<{ key: EventSectionKey; direction: -1 | 1 } | null>(null)
  // Blokada drugiego zapisu bez wyłączania kontrolek - wyłączony przełącznik
  // straciłby fokus klawiatury.
  const savingRef = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<SectionPreviewState | null>(null)
  const order = useMemo(() => sectionOrder(page.sections), [page.sections])
  const aboutPhotos = useMemo(() => page.photos.filter((photo) => photo.section === 'couple'), [page.photos])

  const toggleVisibility = async (key: EventSectionKey, visible: boolean) => {
    if (savingRef.current) return
    savingRef.current = true
    setSavingKey(key)
    setError(null)

    try {
      await setEventSectionVisibility(eventId, key, visible)
      onChange((current) => ({
        ...current,
        sections: { ...current.sections, [key]: { ...current.sections[key], is_visible: visible } },
      }))
    } catch (err) {
      console.error(err)
      setError(describeSaveError(err, 'Nie udało się zmienić widoczności sekcji.'))
    } finally {
      savingRef.current = false
      setSavingKey(null)
    }
  }

  const moveButtonId = (key: EventSectionKey, direction: -1 | 1) => `${id}-${key}-${direction < 0 ? 'up' : 'down'}`

  const move = async (key: EventSectionKey, direction: -1 | 1) => {
    const next = moveSection(order, key, direction)
    if (!next || savingRef.current) return
    savingRef.current = true
    setSavingKey(key)
    setError(null)

    try {
      await setEventSectionOrder(eventId, next)
      onChange((current) => ({ ...current, sections: withSectionOrder(current.sections, next) }))
      setFocusAfterMove({ key, direction })
    } catch (err) {
      console.error(err)
      setError(describeSaveError(err, 'Nie udało się zmienić kolejności sekcji.'))
    } finally {
      savingRef.current = false
      setSavingKey(null)
    }
  }

  useEffect(() => {
    if (!focusAfterMove) return
    const { key, direction } = focusAfterMove
    const index = order.indexOf(key)
    // Na brzegu listy fokus przechodzi na przycisk w drugą stronę.
    const atEdge = direction < 0 ? index === 0 : index === order.length - 1
    document.getElementById(moveButtonId(key, atEdge ? (-direction as -1 | 1) : direction))?.focus()
    setFocusAfterMove(null)
    // moveButtonId zależy tylko od id
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusAfterMove, order])

  // Zmiana strony po zapisie sekcji - ta sama dla podglądu (niezapisane
  // wartości formularza).
  const withTexts = (key: EventSectionKey, texts: SectionTexts) => (current: EventPage): EventPage => ({
    ...current,
    sections: { ...current.sections, [key]: { ...current.sections[key], ...texts } },
  })

  const openPreview = (key: EventSectionKey, apply: (current: EventPage) => EventPage) => {
    const next = apply(page)
    const notes = !next.sections[key].is_visible
      ? ['Sekcja jest ukryta - goście jej nie zobaczą.']
      : isEmpty(next, key)
        ? ['Sekcja nie ma treści - goście jej nie zobaczą.']
        : []
    if (key === 'gallery') notes.push('Podgląd pokazuje pustą galerię - zdjęcia dodają goście.')
    if (key === 'shopping') {
      notes.push('Podgląd pokazuje pustą listę - pozycje dodają goście.')
      if (next.event.closed_at) notes.push('Wydarzenie jest zakończone - lista jest tylko do podglądu.')
    }
    if (key === 'blog') {
      notes.push('Podgląd pokazuje pusty blog - wątki zakładają goście.')
      if (next.event.closed_at) notes.push('Wydarzenie jest zakończone - blog jest tylko do podglądu.')
    }
    if (key === 'attendance') {
      notes.push('Po wysłaniu zgłoszenia gość widzi zamiast przycisku stan "Czeka na potwierdzenie" i tekst poniżej.')
      if (next.event.closed_at) notes.push('Wydarzenie jest zakończone - goście nie widzą tej sekcji.')
    }
    setPreview({ section: key, label: sectionLabel(key), page: next, notes })
  }

  // Edytor sekcji z samymi tekstami (bez listy).
  const textHandlers = (key: EventSectionKey) => ({
    onSaved: (texts: SectionTexts) => onChange(withTexts(key, texts)),
    onPreview: (texts: SectionTexts) => openPreview(key, withTexts(key, texts)),
  })

  // Edytor sekcji z tekstami i listą (punkty planu, adresy, kontakty...).
  const listHandlers = <T,>(key: EventSectionKey, field: 'schedule' | 'locations' | 'contacts' | 'facts') => {
    const apply = (texts: SectionTexts, items: T[]) => (current: EventPage) => ({
      ...withTexts(key, texts)(current),
      [field]: items,
    })
    return {
      onSaved: (texts: SectionTexts, items: T[]) => onChange(apply(texts, items)),
      onPreview: (texts: SectionTexts, items: T[]) => openPreview(key, apply(texts, items)),
    }
  }

  const renderEditor = (key: EventSectionKey) => {
    const config = page.sections[key]

    switch (key) {
      case 'gallery':
        return (
          <TextSectionEditor
            eventId={eventId}
            section="gallery"
            config={config}
            withHeader
            navLabelPlaceholder="Galeria"
            bodyLabel="Tekst pustej galerii"
            bodyHint="Pokazywany, dopóki nikt nie doda zdjęcia."
            {...textHandlers('gallery')}
          />
        )
      case 'couple':
        return (
          <div className="flex flex-col gap-8">
            <AboutEditor
              eventId={eventId}
              config={config}
              facts={page.facts}
              {...listHandlers<AboutFact>('couple', 'facts')}
            />
            <div className="border-t pt-6">
              <PagePhotosManager
                eventId={eventId}
                photos={aboutPhotos}
                onChange={(photos) =>
                  onChange((current) => ({
                    ...current,
                    photos: [...current.photos.filter((photo) => photo.section !== 'couple'), ...photos],
                  }))
                }
              />
            </div>
          </div>
        )
      case 'schedule':
        return (
          <ScheduleEditor
            eventId={eventId}
            config={config}
            items={page.schedule}
            {...listHandlers<ScheduleItem>('schedule', 'schedule')}
          />
        )
      case 'location':
        return (
          <LocationsEditor
            eventId={eventId}
            config={config}
            locations={page.locations}
            {...listHandlers<EventLocation>('location', 'locations')}
          />
        )
      case 'contact':
        return (
          <ContactsEditor
            eventId={eventId}
            config={config}
            contacts={page.contacts}
            {...listHandlers<EventContact>('contact', 'contacts')}
          />
        )
      case 'seating':
        return (
          <TextSectionEditor
            eventId={eventId}
            section="seating"
            config={config}
            withHeader
            navLabelPlaceholder="Plan sali"
            bodyLabel="Wskazówka pod wyszukiwarką"
            bodyHint="Np. „Kliknij swoje miejsce, aby zobaczyć szczegóły.”. Układ stołów i gości ustawia organizator w Zarządzanie → Plan sali; goście widzą plan dopiero po jego opublikowaniu."
            {...textHandlers('seating')}
          />
        )
      case 'shopping':
        return <ShoppingListEditor eventId={eventId} config={config} {...textHandlers('shopping')} />
      case 'attendance':
        return (
          <TextSectionEditor
            eventId={eventId}
            section="attendance"
            config={config}
            withHeader
            navLabelPlaceholder="Obecność"
            bodyLabel="Tekst po wysłaniu zgłoszenia"
            bodyHint="Pokazywany gościowi, dopóki organizator nie przypisze go do osoby z listy gości (Zarządzanie, Potwierdzenia). Po potwierdzeniu sekcja znika, a w nagłówku pojawia się plakietka."
            {...textHandlers('attendance')}
          />
        )
      case 'blog':
        return (
          <TextSectionEditor
            eventId={eventId}
            section="blog"
            config={config}
            withHeader
            navLabelPlaceholder="Blog"
            bodyLabel="Tekst, gdy nie ma wątków"
            bodyHint="Wątki zakładają uczestnicy wydarzenia; inni je komentują i reagują (serduszko, łapki). Autor usuwa swój wątek - jeśli inni go skomentowali, zostają ich komentarze. Organizatorzy mogą usunąć każdy wątek i komentarz."
            {...textHandlers('blog')}
          />
        )
      case 'footer':
        return (
          <TextSectionEditor
            eventId={eventId}
            section="footer"
            config={config}
            withHeader={false}
            navLabelPlaceholder=""
            bodyLabel="Podziękowanie"
            bodyHint="Tekst pod nazwą wydarzenia w stopce strony."
            {...textHandlers('footer')}
          />
        )
      default:
        return null
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <div role="alert">
          <ErrorMessage message={error} />
        </div>
      )}

      <p className="text-sm text-muted-foreground">
        Kolejność na liście to kolejność sekcji na stronie i w menu. Stopka jest zawsze na końcu.
      </p>

      <ul className="flex flex-col divide-y rounded-lg border">
        {[...order, 'footer' as const].map((key) => {
          const config = page.sections[key]
          const meta = EVENT_SECTIONS.find((item) => item.key === key)
          if (!config || !meta) return null

          const { label, configurable } = meta
          const index = order.indexOf(key)
          const movable = index >= 0
          const visible = config.is_visible
          const isOpen = expanded === key
          const panelId = `${id}-${key}-panel`
          const empty = visible && isEmpty(page, key)

          return (
            <li key={key} className="p-3 sm:p-4">
              <div className="flex flex-wrap items-center gap-3">
                <Switch
                  checked={visible}
                  aria-busy={savingKey === key}
                  aria-label={`Pokaż sekcję: ${label}`}
                  onCheckedChange={(next) => void toggleVisibility(key, next)}
                />
                <div className="min-w-0 flex-1">
                  <p className={cn('font-medium text-foreground', !visible && 'text-muted-foreground')}>{label}</p>
                  <p className="text-xs text-muted-foreground" aria-live="polite">
                    {savingKey === key
                      ? 'Zapisywanie…'
                      : !visible
                        ? 'Ukryta'
                        : empty
                          ? 'Włączona, ale bez treści - goście jej nie zobaczą'
                          : configurable
                            ? 'Widoczna'
                            : 'Widoczna · treść na razie stała'}
                  </p>
                </div>
                {movable && (
                  <div className="flex items-center gap-1">
                    <Button
                      id={moveButtonId(key, -1)}
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      disabled={index === 0}
                      aria-busy={savingKey === key}
                      aria-label={`Przesuń wyżej: ${label}`}
                      title="Przesuń wyżej"
                      onClick={() => void move(key, -1)}
                    >
                      <ArrowUp className="size-4" aria-hidden="true" />
                    </Button>
                    <Button
                      id={moveButtonId(key, 1)}
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      disabled={index === order.length - 1}
                      aria-busy={savingKey === key}
                      aria-label={`Przesuń niżej: ${label}`}
                      title="Przesuń niżej"
                      onClick={() => void move(key, 1)}
                    >
                      <ArrowDown className="size-4" aria-hidden="true" />
                    </Button>
                  </div>
                )}
                {configurable && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setExpanded(isOpen ? null : key)}
                  >
                    Edytuj treść
                    <ChevronDown className={cn('size-4 transition-transform', isOpen && 'rotate-180')} aria-hidden="true" />
                  </Button>
                )}
              </div>

              {configurable && isOpen && (
                <div id={panelId} className="mt-4 border-t pt-4">
                  {renderEditor(key)}
                </div>
              )}
            </li>
          )
        })}
      </ul>

      <SectionPreviewDialog preview={preview} onClose={() => setPreview(null)} />
    </div>
  )
}
