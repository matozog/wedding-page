import { useCallback, useEffect, useRef, useState } from 'react'
import {
  STALE_GUEST_CODE,
  deleteGuest,
  deleteGuestGroup,
  fetchGroupMembers,
  fetchGuestList,
  insertGuest,
  insertGuestGroup,
  updateGuest,
  updateGuestGroup,
} from '../lib/guestsApi'
import { getErrorCode } from '../lib/eventApi'
import type { Guest, GuestGroup, GuestGroupInput, GuestInput } from '../types/guest'

// Lista gości i grup wydarzenia. Zapis aktualizuje stan lokalny wierszem
// zwróconym przez bazę (bez ponownego pobierania całej listy). Błędy zapisu
// są rzucane dalej - obsługuje je formularz / okno, w którym zaszły.
//
// Kilka osób może edytować listę naraz: edycja gościa zapisuje się tylko,
// gdy nikt go w międzyczasie nie zmienił (STALE_GUEST_CODE), a lista
// odświeża się po cichu po powrocie do karty - chyba że refreshPaused
// (np. trwa edycja wiersza).
export function useGuests(eventId: string | null, { refreshPaused = false }: { refreshPaused?: boolean } = {}) {
  const [guests, setGuests] = useState<Guest[]>([])
  const [groups, setGroups] = useState<GuestGroup[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Numer ostatniego pobrania - odpowiedź starszego (np. dla poprzedniego
  // wydarzenia) nie nadpisuje stanu.
  const loadIdRef = useRef(0)

  const load = useCallback(async () => {
    if (!eventId) {
      return
    }

    const loadId = ++loadIdRef.current
    setLoading(true)
    setError(null)

    try {
      const data = await fetchGuestList(eventId)
      if (loadId !== loadIdRef.current) return
      setGuests(data.guests)
      setGroups(data.groups)
    } catch (err) {
      if (loadId !== loadIdRef.current) return
      console.error('Guest list error:', err)
      setError('Nie udało się pobrać listy gości.')
    } finally {
      if (loadId === loadIdRef.current) setLoading(false)
    }
  }, [eventId])

  useEffect(() => {
    void load()
  }, [load])

  // Ciche odświeżenie - lista zostaje na ekranie (bez wskaźnika ładowania),
  // błąd tylko w konsoli.
  const refresh = useCallback(async () => {
    if (!eventId) {
      return
    }

    const loadId = ++loadIdRef.current

    try {
      const data = await fetchGuestList(eventId)
      if (loadId !== loadIdRef.current) return
      setGuests(data.guests)
      setGroups(data.groups)
    } catch (err) {
      console.error('Guest list refresh error:', err)
    } finally {
      // Przerwane pełne pobranie nie zostawi wiecznego "ładowania".
      if (loadId === loadIdRef.current) setLoading(false)
    }
  }, [eventId])

  const refreshPausedRef = useRef(refreshPaused)
  useEffect(() => {
    refreshPausedRef.current = refreshPaused
  }, [refreshPaused])

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && !refreshPausedRef.current) {
        void refresh()
      }
    }

    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [refresh])

  const requireEventId = useCallback(() => {
    if (!eventId) {
      throw new Error('Brak wydarzenia.')
    }
    return eventId
  }, [eventId])

  const addGuest = useCallback(
    async (input: GuestInput) => {
      const guest = await insertGuest(requireEventId(), input)
      setGuests((current) => [...current, guest])
      return guest
    },
    [requireEventId]
  )

  // Osoba przestała być zapraszającą albo zniknęła - baza zdjęła odwołania
  // do niej (goście i domyślne "od kogo" grup), lokalnie robimy to samo.
  // Ci goście mają w bazie nową wersję (details_updated_at), więc potem
  // ciche odświeżenie - inaczej ich edycja kończyłaby się konfliktem.
  const releaseInviter = useCallback(
    (id: string) => {
      setGuests((current) =>
        current.map((item) =>
          item.invited_by_guest_id === id ? { ...item, invited_by_guest_id: null } : item
        )
      )
      setGroups((current) =>
        current.map((item) =>
          item.default_inviter_id === id ? { ...item, default_inviter_id: null } : item
        )
      )
      void refresh()
    },
    [refresh]
  )

  // expectedVersion - details_updated_at gościa z chwili otwarcia edycji.
  const editGuest = useCallback(
    async (id: string, input: GuestInput, expectedVersion: string) => {
      const wasInviter = guests.find((item) => item.id === id)?.is_inviter ?? false

      try {
        const guest = await updateGuest(id, input, expectedVersion)
        setGuests((current) => current.map((item) => (item.id === id ? guest : item)))
        if (wasInviter && !guest.is_inviter) releaseInviter(id)
        return guest
      } catch (err) {
        // Pokazujemy aktualny stan (zmiany drugiej osoby).
        if (getErrorCode(err) === STALE_GUEST_CODE) void refresh()
        throw err
      }
    },
    [guests, refresh, releaseInviter]
  )

  // Usunięty gość z osobą towarzyszącą - baza zdejmuje jej powiązanie (nowa
  // wersja wiersza), więc lokalnie to samo i ciche odświeżenie.
  const removeGuest = useCallback(
    async (id: string) => {
      const wasInviter = guests.find((item) => item.id === id)?.is_inviter ?? false
      const hadCompanion = guests.some((item) => item.companion_of_guest_id === id)
      await deleteGuest(id)
      setGuests((current) =>
        current
          .filter((item) => item.id !== id)
          .map((item) => (item.companion_of_guest_id === id ? { ...item, companion_of_guest_id: null } : item))
      )
      if (wasInviter) releaseInviter(id)
      else if (hadCompanion) void refresh()
    },
    [guests, refresh, releaseInviter]
  )

  const addGroup = useCallback(
    async (input: GuestGroupInput) => {
      const group = await insertGuestGroup(requireEventId(), input)
      setGroups((current) => [...current, group])
      return group
    },
    [requireEventId]
  )

  // applyToMembers: "od kogo" grupy trafia też do osób, które już w niej są
  // (baza robi to w tej samej transakcji co zapis grupy).
  const editGroup = useCallback(
    async (id: string, input: GuestGroupInput, applyToMembers = false) => {
      const group = await updateGuestGroup(id, input, applyToMembers)
      setGroups((current) => current.map((item) => (item.id === id ? group : item)))

      if (applyToMembers) {
        // Zapis już się udał - nieudany odczyt osób nie jest błędem zapisu,
        // wtedy po prostu pobieramy całą listę od nowa.
        try {
          const members = await fetchGroupMembers(id)
          const byId = new Map(members.map((guest) => [guest.id, guest]))
          setGuests((current) => current.map((item) => byId.get(item.id) ?? item))
        } catch (err) {
          console.error('Group members refresh error:', err)
          void load()
        }
      }

      return group
    },
    [load]
  )

  // Usunięcie grupy zmienia w bazie osoby z grupy (group_id albo "od kogo"
  // po usuniętych zapraszających) - lokalnie to samo, potem ciche
  // odświeżenie po ich nowe wersje.
  const removeGroup = useCallback(
    async (id: string, withGuests: boolean) => {
      await deleteGuestGroup(id, withGuests)
      setGroups((current) => current.filter((item) => item.id !== id))
      setGuests((current) =>
        withGuests
          ? current.filter((item) => item.group_id !== id)
          : current.map((item) => (item.group_id === id ? { ...item, group_id: null } : item))
      )
      void refresh()
    },
    [refresh]
  )

  return {
    guests,
    groups,
    loading,
    error,
    reload: load,
    addGuest,
    editGuest,
    removeGuest,
    addGroup,
    editGroup,
    removeGroup,
  }
}
