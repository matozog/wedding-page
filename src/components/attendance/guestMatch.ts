import { guestDisplayName, type Guest } from '@/types/guest'

// Porównanie nazw bez wielkości liter, polskich znaków i nadmiarowych spacji.
export const normalizeName = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

const tokens = (value: string) => normalizeName(value).split(' ').filter(Boolean)

// Podpowiedź gościa dla nazwy konta (pseudonim albo imię z Google):
// najpierw pełne imię i nazwisko (w dowolnej kolejności), potem wszystkie
// słowa nazwy w imieniu i nazwisku gościa. Tylko gdy pasuje dokładnie jeden
// wolny gość - przy kilku Kowalskich admin wybiera sam.
export const suggestGuest = (displayName: string | null, guests: readonly Guest[], linkedGuestIds: ReadonlySet<string>) => {
  if (!displayName) return null
  const wanted = tokens(displayName)
  if (wanted.length === 0) return null

  const free = guests.filter((guest) => !linkedGuestIds.has(guest.id) && (guest.first_name || guest.last_name))
  const key = [...wanted].sort().join(' ')

  const exact = free.filter((guest) => [...tokens(guestDisplayName(guest))].sort().join(' ') === key)
  if (exact.length === 1) return exact[0]
  if (exact.length > 1) return null

  const partial = free.filter((guest) => {
    const own = tokens(guestDisplayName(guest))
    return wanted.every((word) => own.includes(word))
  })
  return partial.length === 1 ? partial[0] : null
}
