import type { BlogPerson } from '@/types/blog'

const dateTimeFormat = new Intl.DateTimeFormat('pl-PL', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

// "1 grudnia 2026 o 14:05" - pełna data pod wątkiem / komentarzem.
export const formatBlogDate = (iso: string) => dateTimeFormat.format(new Date(iso))

// Treść zmieniona po dodaniu (baza ustawia updated_at = created_at przy
// dodaniu i przesuwa je tylko przy zmianie tytułu / treści).
export const isEdited = (entry: { createdAt: string; updatedAt: string }) =>
  Date.parse(entry.updatedAt) > Date.parse(entry.createdAt)

// Nazwa autora. Profil bez nazwy, niewidoczny albo usunięte konto - "Gość".
export const personName = (person: BlogPerson | null, userId: string | null) =>
  userId !== null && person?.id === userId ? 'Ty' : person?.displayName?.trim() || 'Gość'

export const isAuthor = (person: BlogPerson | null, userId: string | null) =>
  userId !== null && person?.id === userId
