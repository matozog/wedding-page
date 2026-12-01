import type { EventSectionKey } from '@/types/eventPage'

// Identyfikatory sekcji strony wydarzenia. Komponenty sekcji używają ich
// jako atrybutu id, a menu jako celu przewijania.
export const SECTION_IDS = {
  gallery: 'galeria',
  couple: 'para',
  schedule: 'plan-dnia',
  seating: 'plan-sali',
  shopping: 'lista-zakupow',
  attendance: 'obecnosc',
  blog: 'blog',
  location: 'mapa',
  contact: 'kontakt',
} as const

export type SectionId = (typeof SECTION_IDS)[keyof typeof SECTION_IDS]

// Kolejność w menu i na stronie ustawia admin (event_sections.position) -
// tu tylko identyfikatory i domyślne nazwy. key - sekcja w
// konfiguracji wydarzenia (ukryte sekcje znikają też z menu), label -
// nazwa w menu, gdy wydarzenie nie ma własnej (nav_label).
export const SECTION_NAV_ITEMS: readonly { key: EventSectionKey; id: SectionId; label: string }[] = [
  { key: 'gallery', id: SECTION_IDS.gallery, label: 'Galeria' },
  { key: 'couple', id: SECTION_IDS.couple, label: 'O nas' },
  { key: 'schedule', id: SECTION_IDS.schedule, label: 'Plan' },
  { key: 'seating', id: SECTION_IDS.seating, label: 'Plan sali' },
  { key: 'shopping', id: SECTION_IDS.shopping, label: 'Lista zakupów' },
  { key: 'attendance', id: SECTION_IDS.attendance, label: 'Obecność' },
  { key: 'blog', id: SECTION_IDS.blog, label: 'Blog' },
  { key: 'location', id: SECTION_IDS.location, label: 'Dojazd' },
  { key: 'contact', id: SECTION_IDS.contact, label: 'Kontakt' },
]
