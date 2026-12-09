import {
  AlertTriangle,
  Armchair,
  Eye,
  EyeOff,
  Loader2,
  Maximize,
  RefreshCw,
  RotateCw,
  Save,
  Settings2,
  SlidersHorizontal,
  Undo2,
  UserMinus,
  UserPen,
  Users,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AttendanceBadge } from '@/components/guests/AttendanceBadge'
import { GuestEditSheet } from '@/components/guests/GuestEditSheet'
import { buildCompanionsValue, CompanionsContext } from '@/components/guests/companionsContext'
import { InviterOptionsContext } from '@/components/guests/inviterOptionsContext'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ErrorMessage } from '@/components/ui/ErrorMessage'
import { NativeSelect } from '@/components/ui/native-select'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { isNewId, useSeatingEditor } from '@/hooks/useSeatingEditor'
import { useThemeColors } from '@/hooks/useThemeColors'
import { getErrorCode } from '@/lib/eventApi'
import { ATTENDANCE_COLORS, NEUTRAL_SEAT_COLOR, paletteColor } from '@/lib/seatingColors'
import { neighbourSeats } from '@/lib/seatingGeometry'
import type { SeatPlacement, UnseatedGuest } from '@/lib/seatingApi'
import { groupSeatOrder } from '@/lib/seatingGroupPlacement'
import { countPl } from '@/lib/plural'
import { cn } from '@/lib/utils'
import {
  ATTENDANCE_LABELS,
  ATTENDANCE_OPTIONS,
  buildInviterOptions,
  guestDisplayName,
  guestInviterValue,
  keepPairsTogether,
} from '@/types/guest'
import { SHAPE_OPTIONS, seatKey, type SeatedGuest, type SeatingShape } from '@/types/seating'
import { LandmarkSettingsForm } from './LandmarkSettingsForm'
import { RoomSizeDialog } from './RoomSizeDialog'
import { SeatingBackupControls } from './SeatingBackupControls'
import { SeatingCanvas, type CanvasFocus, type SeatVisual } from './SeatingCanvas'
import { SeatingGuestList } from './SeatingGuestList'
import { TableSettingsForm } from './TableSettingsForm'

type ColorMode = 'group' | 'attendance' | 'inviter'

// Arkusze widoku na telefon (i pełnego ekranu): lista gości, opcje planu,
// ustawienia zaznaczonego stołu / elementu.
type OpenSheet = 'guests' | 'more' | 'settings'

const LANDMARK_PRESETS: readonly { label: string; width: number; height: number }[] = [
  { label: 'Parkiet', width: 600, height: 400 },
  { label: 'Wejście', width: 200, height: 60 },
  { label: 'Scena', width: 400, height: 200 },
  { label: 'Zespół / DJ', width: 300, height: 150 },
  { label: 'Bufet', width: 300, height: 100 },
  { label: 'Bar', width: 250, height: 100 },
  { label: 'Tort', width: 120, height: 120 },
  { label: 'Inny element', width: 200, height: 200 },
]

const initials = (guest: SeatedGuest) => {
  const letters = [guest.first_name, guest.last_name]
    .map((part) => part?.trim().charAt(0) ?? '')
    .join('')
    .toUpperCase()
  return letters || (guest.is_plus_one ? '+1' : '?')
}

// Posadzony gość, jego para bez miejsca i sąsiad, którego trzeba by
// przesadzić do nieusadzonych, żeby para usiadła obok.
type PendingPairMove = {
  guest: SeatedGuest
  partner: SeatedGuest
  neighbour: SeatedGuest
  tableId: string
  seatNumber: number
  // komunikaty z pierwszego kroku (np. zamiana miejsc)
  messages: string[]
}

// Grupa sadzana przy stole, przy którym brakuje miejsc dla wszystkich.
type PendingGroupSeat = {
  groupName: string
  tableName: string
  placements: SeatPlacement[]
  left: SeatedGuest[]
}

const collator = new Intl.Collator('pl', { sensitivity: 'base' })
const AGE_ORDER = { ADULT: 0, CHILD: 1, INFANT: 2 } as const

const normalizeAngle =(value: number) => (((value % 360) + 360) % 360) % 360

type SeatingEditorPanelProps = {
  eventId: string
  eventName: string
  // Niezapisany układ - ekran pyta przed wylogowaniem.
  onDirtyChange?: (dirty: boolean) => void
}

export function SeatingEditorPanel({ eventId, eventName, onDirtyChange }: SeatingEditorPanelProps) {
  const editor = useSeatingEditor(eventId)
  const {
    draft,
    dirty,
    isPublished,
    guests,
    groups,
    loading,
    error,
    inactiveTables,
    updateTable,
    updateLandmark,
  } = editor
  const colors = useThemeColors()
  // Tablet i większe ekrany - widok z panelem bocznym; telefon - plan z
  // paskiem akcji i arkuszami.
  const isDesktop = useMediaQuery('(min-width: 768px)')

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedSeat, setSelectedSeat] = useState<{ tableId: string; seatNumber: number } | null>(null)
  const [colorMode, setColorMode] = useState<ColorMode>('group')
  const [highlightedGroupId, setHighlightedGroupId] = useState<string | null>(null)
  const [focus, setFocus] = useState<CanvasFocus | null>(null)
  const [roomDialog, setRoomDialog] = useState(false)
  const [editedGuestId, setEditedGuestId] = useState<string | null>(null)
  // Posadzenie gościa sadza obok jego parę (osobę towarzyszącą / gościa,
  // któremu towarzyszy), jeśli ta nie ma jeszcze miejsca.
  const [seatPairs, setSeatPairs] = useState(true)
  // Gość wybrany z listy bez wskazanego krzesła - następne stuknięcie
  // krzesła go sadza (zamiast przeciągania, którego nie ma na dotyku).
  const [placingGuestId, setPlacingGuestId] = useState<string | null>(null)
  // Grupa (rodzina) czekająca na stuknięcie krzesła - siada od niego obok siebie.
  const [placingGroupId, setPlacingGroupId] = useState<string | null>(null)
  const [pendingGroupSeat, setPendingGroupSeat] = useState<PendingGroupSeat | null>(null)
  // Gość bez miejsca wskazany na zajęte krzesło - osoba z krzesła trafiłaby
  // do nieusadzonych, więc najpierw pytamy (łatwo trafić palcem nie tam).
  const [pendingSwap, setPendingSwap] = useState<{
    guest: SeatedGuest
    occupant: SeatedGuest
    tableId: string
    seatNumber: number
  } | null>(null)
  const [openSheet, setOpenSheet] = useState<OpenSheet | null>(null)

  const [saving, setSaving] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [pendingUnseat, setPendingUnseat] = useState<UnseatedGuest[] | null>(null)
  const [publishing, setPublishing] = useState(false)
  // Ktoś zapisał układ po jego wczytaniu - zapis odrzucony (PT409). Wybór:
  // wczytać aktualny plan albo nadpisać (overwrite przy kolejnym zapisie).
  const [layoutConflict, setLayoutConflict] = useState(false)
  const [overwrite, setOverwrite] = useState(false)
  // Informacja po zmianie miejsc (np. ktoś trafił do nieusadzonych).
  const [notice, setNotice] = useState<string | null>(null)
  // Link kliknięty przy niezapisanym układzie - czeka na potwierdzenie.
  const [pendingLink, setPendingLink] = useState<HTMLAnchorElement | null>(null)
  // Para bez wolnego krzesła obok - pytanie, czy przesadzić sąsiada.
  const [pendingPairMove, setPendingPairMove] = useState<PendingPairMove | null>(null)
  const pairMoveDoneRef = useRef(false)
  const allowLinkRef = useRef(false)
  // Edycja gościa w arkuszu - zamknięcie z niezapisanymi zmianami pyta.
  const guestDirtyRef = useRef(false)
  const [confirmCloseGuest, setConfirmCloseGuest] = useState(false)

  // Niezapisany układ - ostrzeżenie przy zamknięciu karty.
  useEffect(() => {
    if (!dirty) return
    const handler = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [dirty])

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  // Linki aplikacji (ścieżka, "Strona wydarzenia") zmieniają widok bez
  // przeładowania - beforeunload ich nie łapie. BrowserRouter nie ma
  // useBlocker, więc przechwytujemy kliknięcie przed obsługą routera.
  useEffect(() => {
    if (!dirty) return
    const handler = (event: MouseEvent) => {
      if (allowLinkRef.current) return
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (!(link instanceof HTMLAnchorElement) || link.target === '_blank' || link.origin !== window.location.origin) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      setPendingLink(link)
    }
    document.addEventListener('click', handler, true)
    return () => document.removeEventListener('click', handler, true)
  }, [dirty])

  const inviterOptions = useMemo(() => buildInviterOptions(guests), [guests])
  // SeatedGuest to Guest z miejscem - partnerOf zwraca też table_id / seat_number.
  const companions = useMemo(() => buildCompanionsValue(guests), [guests])
  const partnerOf = useCallback(
    (guestId: string) => companions.partnerOf(guestId) as SeatedGuest | null,
    [companions]
  )
  const tablesById = useMemo(() => new Map(draft.tables.map((table) => [table.id, table])), [draft.tables])
  const groupsById = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups])
  const tableNames = useMemo(() => new Map(draft.tables.map((table) => [table.id, table.name])), [draft.tables])
  const guestBySeat = useMemo(() => {
    const map = new Map<string, SeatedGuest>()
    for (const guest of guests) {
      if (guest.table_id && guest.seat_number) map.set(seatKey(guest.table_id, guest.seat_number), guest)
    }
    return map
  }, [guests])

  // Pary, które siedzą osobno (inny stół albo nie obok siebie) - ostrzeżenie
  // na liście gości. Stoły czekające na zapis pomijamy (numery z bazy).
  const pairsApart = useMemo(() => {
    const apart = new Set<string>()
    for (const guest of guests) {
      const partner = partnerOf(guest.id)
      if (!partner || !guest.table_id || !guest.seat_number || !partner.table_id || !partner.seat_number) continue
      const table = tablesById.get(guest.table_id)
      const together =
        guest.table_id === partner.table_id &&
        (!table || inactiveTables.has(table.id) || neighbourSeats(table, guest.seat_number).includes(partner.seat_number))
      if (!together) apart.add(guest.id)
    }
    return apart
  }, [guests, inactiveTables, partnerOf, tablesById])

  const colorOf = useCallback(
    (guest: SeatedGuest) => {
      if (colorMode === 'attendance') return ATTENDANCE_COLORS[guest.attendance]
      if (colorMode === 'inviter') {
        const value = guestInviterValue(guest)
        return value ? paletteColor(value) : NEUTRAL_SEAT_COLOR
      }
      return guest.group_id ? paletteColor(guest.group_id) : NEUTRAL_SEAT_COLOR
    },
    [colorMode]
  )

  const seatVisual = useCallback(
    (tableId: string, seatNumber: number): SeatVisual => {
      const guest = guestBySeat.get(seatKey(tableId, seatNumber))
      if (!guest) {
        return { fill: colors.card, title: `Wolne miejsce ${seatNumber}`, dimmed: highlightedGroupId !== null }
      }
      const group = guest.group_id ? groupsById.get(guest.group_id) : null
      const partner = partnerOf(guest.id)
      return {
        fill: colorOf(guest),
        dot: colorMode === 'attendance' ? null : ATTENDANCE_COLORS[guest.attendance],
        label: initials(guest),
        title: [
          `${seatNumber}. ${guestDisplayName(guest)}`,
          ATTENDANCE_LABELS[guest.attendance],
          group?.name,
          partner && `para: ${guestDisplayName(partner)}`,
        ]
          .filter(Boolean)
          .join(' · '),
        dimmed: highlightedGroupId !== null && guest.group_id !== highlightedGroupId,
      }
    },
    [colorMode, colorOf, colors.card, groupsById, guestBySeat, highlightedGroupId, partnerOf]
  )

  const selectedTable = draft.tables.find((table) => table.id === selectedId) ?? null
  const selectedLandmark = draft.landmarks.find((item) => item.id === selectedId) ?? null
  // Wybrane krzesło przestaje obowiązywać, gdy stołu nie ma (usunięty,
  // odrzucony szkic) albo czeka na zapis układu.
  const activeSeat =
    selectedSeat && tableNames.has(selectedSeat.tableId) && !inactiveTables.has(selectedSeat.tableId)
      ? selectedSeat
      : null
  const seatOccupant = activeSeat ? (guestBySeat.get(seatKey(activeSeat.tableId, activeSeat.seatNumber)) ?? null) : null
  const editedGuest = guests.find((guest) => guest.id === editedGuestId) ?? null
  const placingGuest = guests.find((guest) => guest.id === placingGuestId) ?? null
  // Osoby z grupy do posadzenia: bez miejsca, bez tych, które odmówiły.
  // Dorośli przed dziećmi, pary obok siebie.
  const groupMembersToSeat = (groupId: string) =>
    keepPairsTogether(
      guests
        .filter((guest) => guest.group_id === groupId && !guest.table_id && guest.attendance !== 'DECLINED')
        .sort(
          (a, b) =>
            AGE_ORDER[a.age_group] - AGE_ORDER[b.age_group] || collator.compare(guestDisplayName(a), guestDisplayName(b))
        )
    )
  const placingGroup = groups.find((group) => group.id === placingGroupId) ?? null
  const placingLabel = placingGuest
    ? guestDisplayName(placingGuest)
    : placingGroup
      ? `${placingGroup.name} (${countPl(groupMembersToSeat(placingGroup.id).length, 'osoba', 'osoby', 'osób')})`
      : null
  const cancelPlacing = () => {
    setPlacingGuestId(null)
    setPlacingGroupId(null)
  }
  const unseatedCount = guests.filter((guest) => !guest.table_id).length
  const seatedCountAt = (tableId: string) => guests.filter((guest) => guest.table_id === tableId).length
  const seatedTotal = guests.filter((guest) => guest.table_id).length
  const capacityTotal = draft.tables.reduce((sum, table) => sum + table.capacity, 0)

  // --- akcje ------------------------------------------------------------------
  // Zajęte miejsce = zamiana. Gdy nowa osoba nie miała miejsca, poprzednia
  // trafia do nieusadzonych - mówimy o tym wprost.
  //
  // Z włączonym "Sadzaj pary razem" para gościa bez miejsca siada na
  // najbliższym wolnym krześle obok (ten sam stół). Gdy obok wszystko zajęte,
  // pytamy, czy przesadzić sąsiada do nieusadzonych - bez zgody para czeka
  // na liście.
  const runAssign = async (guestId: string, tableId: string | null, seatNumber: number | null) => {
    setActionError(null)
    setNotice(null)
    const guest = guests.find((item) => item.id === guestId)
    const occupant = tableId && seatNumber ? guestBySeat.get(seatKey(tableId, seatNumber)) : undefined
    const messages: string[] = []
    try {
      await editor.assign(guestId, tableId, seatNumber)
      if (guest && occupant && occupant.id !== guest.id) {
        messages.push(
          guest.table_id
            ? `${guestDisplayName(occupant)} i ${guestDisplayName(guest)} zamienili się miejscami.`
            : `${guestDisplayName(occupant)} trafia do nieusadzonych - miejsce zajmuje ${guestDisplayName(guest)}.`
        )
      }
    } catch (err) {
      console.error(err)
      setActionError('Nie udało się zmienić miejsca. Odświeżyliśmy listę gości.')
      return false
    }

    const partner = guest ? partnerOf(guest.id) : null
    const table = tableId ? tablesById.get(tableId) : undefined
    if (seatPairs && guest && partner && !partner.table_id && table && seatNumber && partner.id !== occupant?.id) {
      // Zajęte krzesła stołu po przesadzeniu gościa (zamiana: osoba z
      // krzesła trafia na jego poprzednie miejsce przy tym stole).
      const seatedAfter = new Map<number, SeatedGuest>()
      for (const item of guests) {
        if (item.table_id === table.id && item.seat_number && item.id !== guest.id && item.id !== occupant?.id) {
          seatedAfter.set(item.seat_number, item)
        }
      }
      seatedAfter.set(seatNumber, guest)
      if (occupant && guest.table_id === table.id && guest.seat_number) seatedAfter.set(guest.seat_number, occupant)
      const neighbours = neighbourSeats(table, seatNumber)
      const free = neighbours.find((number) => !seatedAfter.has(number))

      if (!free) {
        // Najchętniej przesadzamy kogoś, kto nie siedzi obok własnej pary.
        const candidates = neighbours
          .map((number) => ({ number, person: seatedAfter.get(number) }))
          .filter((item): item is { number: number; person: SeatedGuest } => Boolean(item.person))
        const sitsWithPartner = (person: SeatedGuest, number: number) => {
          const other = partnerOf(person.id)
          return Boolean(
            other && other.table_id === table.id && other.seat_number && neighbourSeats(table, number).includes(other.seat_number)
          )
        }
        const target =
          candidates.find(({ person, number }) => !sitsWithPartner(person, number)) ?? candidates[0]

        if (target) {
          setNotice(messages.length > 0 ? messages.join(' ') : null)
          pairMoveDoneRef.current = false
          setPendingPairMove({
            guest,
            partner,
            neighbour: target.person,
            tableId: table.id,
            seatNumber: target.number,
            messages,
          })
          return true
        }
        messages.push(`Brak miejsca obok - ${guestDisplayName(partner)} czeka na liście.`)
      } else {
        try {
          await editor.assign(partner.id, table.id, free)
          messages.push(`Obok, na miejscu ${free}, siada ${guestDisplayName(partner)}.`)
        } catch (err) {
          console.error(err)
          setActionError(`Nie udało się posadzić obok: ${guestDisplayName(partner)}. Odświeżyliśmy listę gości.`)
        }
      }
    }

    setNotice(messages.length > 0 ? messages.join(' ') : null)
    return true
  }

  const handleSelect = (id: string | null) => {
    setSelectedId(id)
    if (id) setSelectedSeat(null)
  }

  const commitGroupSeat = async ({ groupName, tableName, placements, left }: PendingGroupSeat) => {
    setActionError(null)
    setNotice(null)
    try {
      await editor.assignMany(placements)
      setNotice(
        [
          `${groupName}: ${countPl(placements.length, 'osoba siada', 'osoby siadają', 'osób siada')} przy stole „${tableName}”.`,
          left.length > 0 && `Bez miejsca zostaje: ${left.map(guestDisplayName).join(', ')}.`,
        ]
          .filter(Boolean)
          .join(' ')
      )
    } catch (err) {
      console.error(err)
      setActionError(
        getErrorCode(err) === 'PT409'
          ? 'Ktoś w międzyczasie zajął któreś z tych miejsc. Odświeżyliśmy listę gości - spróbuj ponownie.'
          : 'Nie udało się posadzić grupy. Odświeżyliśmy listę gości.'
      )
    }
  }

  // Grupa od wskazanego krzesła - kolejne wolne miejsca obok siebie.
  const placeGroup = (groupId: string, tableId: string, seatNumber: number) => {
    setPlacingGroupId(null)
    const table = tablesById.get(tableId)
    const group = groupsById.get(groupId)
    if (!table || !group) return
    const members = groupMembersToSeat(groupId)
    if (members.length === 0) return
    const occupied = new Set(
      guests.flatMap((guest) => (guest.table_id === tableId && guest.seat_number ? [guest.seat_number] : []))
    )
    const seats = groupSeatOrder(table, seatNumber, occupied, members.length)
    if (seats.length === 0) {
      setNotice(null)
      setActionError(`Przy stole „${table.name}” nie ma wolnych miejsc.`)
      return
    }
    const pending: PendingGroupSeat = {
      groupName: group.name,
      tableName: table.name,
      placements: seats.map((number, index) => ({ guestId: members[index].id, tableId, seatNumber: number })),
      left: members.slice(seats.length),
    }
    if (pending.left.length > 0) setPendingGroupSeat(pending)
    else void commitGroupSeat(pending)
  }

  const handleSeatGroup = (groupId: string) => {
    setActionError(null)
    setOpenSheet(null)
    setPlacingGuestId(null)
    setSelectedId(null)
    // Wybrane krzesło - grupa siada od razu, od niego.
    if (activeSeat) {
      setSelectedSeat(null)
      placeGroup(groupId, activeSeat.tableId, activeSeat.seatNumber)
      return
    }
    setPlacingGroupId(groupId)
  }

  const handleSeatClick = (tableId: string, seatNumber: number) => {
    setSelectedId(null)
    if (placingGroupId) {
      placeGroup(placingGroupId, tableId, seatNumber)
      return
    }
    if (placingGuestId) {
      const guestId = placingGuestId
      setPlacingGuestId(null)
      const guest = guests.find((item) => item.id === guestId)
      const occupant = guestBySeat.get(seatKey(tableId, seatNumber))
      if (guest && occupant && occupant.id !== guest.id) {
        setPendingSwap({ guest, occupant, tableId, seatNumber })
        return
      }
      void runAssign(guestId, tableId, seatNumber)
      return
    }
    setSelectedSeat({ tableId, seatNumber })
  }

  const handleGuestClick = (guest: SeatedGuest) => {
    if (activeSeat) {
      // Po przypisaniu krzesło nie jest już wybrane - kolejne kliknięcie
      // gościa nie podmieni osoby, którą właśnie posadzono.
      void runAssign(guest.id, activeSeat.tableId, activeSeat.seatNumber).then((ok) => {
        if (ok) setSelectedSeat(null)
      })
      setOpenSheet(null)
      return
    }
    if (guest.table_id && guest.seat_number) {
      setPlacingGuestId(null)
      setSelectedSeat({ tableId: guest.table_id, seatNumber: guest.seat_number })
      setFocus({ tableId: guest.table_id, seatNumber: guest.seat_number, nonce: Date.now() })
      setOpenSheet(null)
      return
    }
    // Gość bez miejsca - czeka na stuknięcie krzesła.
    setSelectedId(null)
    setPlacingGroupId(null)
    setPlacingGuestId(guest.id)
    setOpenSheet(null)
  }

  const handleDiscard = () => {
    editor.discard()
    setLayoutConflict(false)
  }

  const handleAddTable = (shape: SeatingShape) => {
    const id = editor.addTable(shape)
    handleSelect(id)
    setOpenSheet(null)
  }

  const handleAddLandmark = (index: number) => {
    const preset = LANDMARK_PRESETS[index]
    if (!preset) return
    handleSelect(editor.addLandmark(preset.label, preset.width, preset.height))
    setOpenSheet(null)
  }

  const showConflict = () => {
    setPendingUnseat(null)
    setOverwrite(false)
    setLayoutConflict(true)
  }

  const commitSave = async (force = overwrite) => {
    try {
      const result = await editor.saveLayout(false, force)
      if (selectedId && result.idMap.has(selectedId)) {
        setSelectedId(result.idMap.get(selectedId) ?? null)
      }
      setPendingUnseat(null)
      setOverwrite(false)
      setLayoutConflict(false)
    } catch (err) {
      if (getErrorCode(err) === 'PT409') {
        showConflict()
        return
      }
      throw err
    }
  }

  const loadCurrentLayout = async () => {
    setLayoutConflict(false)
    setOverwrite(false)
    setSelectedId(null)
    setSelectedSeat(null)
    await editor.reload()
  }

  // force - zapis mimo zmian innej osoby (po konflikcie).
  const handleSave = async (force = false) => {
    const names = draft.tables.map((table) => table.name.trim())
    if (names.some((name) => !name)) {
      setActionError('Każdy stół musi mieć nazwę.')
      return
    }
    if (new Set(names).size !== names.length) {
      setActionError('Nazwy stołów muszą być różne.')
      return
    }

    setSaving(true)
    setActionError(null)
    setLayoutConflict(false)
    setOverwrite(force)
    try {
      const dry = await editor.saveLayout(true, force)
      if (dry.unseated.length > 0) {
        setPendingUnseat(dry.unseated)
        return
      }
      await commitSave(force)
    } catch (err) {
      console.error(err)
      if (getErrorCode(err) === 'PT409') showConflict()
      else setActionError('Nie udało się zapisać układu.')
    } finally {
      setSaving(false)
    }
  }

  const handlePublish = async (published: boolean) => {
    setPublishing(true)
    setActionError(null)
    try {
      await editor.publish(published)
    } catch (err) {
      console.error(err)
      setActionError(published ? 'Nie udało się opublikować planu.' : 'Nie udało się ukryć planu.')
    } finally {
      setPublishing(false)
    }
  }

  // --- render -----------------------------------------------------------------
  if (error) {
    return (
      <div className="flex flex-col items-center gap-3 py-8" role="alert">
        <ErrorMessage message={error} />
        <Button type="button" variant="outline" onClick={() => void editor.reload()}>
          <RefreshCw className="size-4" />
          Spróbuj ponownie
        </Button>
      </div>
    )
  }

  if (loading && draft.tables.length === 0 && guests.length === 0) {
    return (
      <p className="flex items-center justify-center gap-2 py-10 text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        Wczytywanie planu sali…
      </p>
    )
  }

  const colorLegend =
    colorMode === 'attendance' ? (
      <span className="inline-flex flex-wrap gap-x-3 gap-y-1">
        {ATTENDANCE_OPTIONS.map((option) => (
          <span key={option.value} className="inline-flex items-center gap-1">
            <span className="size-2.5 rounded-full" style={{ background: ATTENDANCE_COLORS[option.value] }} aria-hidden="true" />
            {option.label}
          </span>
        ))}
      </span>
    ) : (
      <>Kolor krzesła = {colorMode === 'group' ? 'grupa' : 'osoba zapraszająca'}, kropka = obecność. </>
    )

  const colorModeSelect = (className: string) => (
    <NativeSelect
      aria-label="Koloruj krzesła według"
      className={className}
      value={colorMode}
      onChange={(event) => setColorMode(event.target.value as ColorMode)}
    >
      <option value="group">Kolor: grupa</option>
      <option value="attendance">Kolor: obecność</option>
      <option value="inviter">Kolor: od kogo</option>
    </NativeSelect>
  )

  const landmarkSelect = (className: string) => (
    <NativeSelect
      aria-label="Dodaj element tła"
      className={className}
      value=""
      onChange={(event) => handleAddLandmark(Number(event.target.value))}
    >
      <option value="" disabled>
        Dodaj element tła…
      </option>
      {LANDMARK_PRESETS.map((preset, index) => (
        <option key={preset.label} value={index}>
          {preset.label}
        </option>
      ))}
    </NativeSelect>
  )

  const seatPairsSwitch = (
    <div className="flex flex-col gap-1">
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={seatPairs} onCheckedChange={setSeatPairs} aria-describedby="seat-pairs-hint" />
        Sadzaj pary razem
      </label>
      <p id="seat-pairs-hint" className="text-xs text-muted-foreground">
        Osoba towarzysząca bez miejsca siada obok posadzonego gościa (i odwrotnie).
      </p>
    </div>
  )

  const backupControls = (
    <SeatingBackupControls
      eventId={eventId}
      eventName={eventName}
      dirty={dirty}
      guests={guests}
      onImported={() => {
        setSelectedId(null)
        setSelectedSeat(null)
        setOpenSheet(null)
        return editor.reload()
      }}
      onError={setActionError}
      onNotice={setNotice}
    />
  )

  const tableSettings = selectedTable && (
    <>
      <TableSettingsForm
        key={`${selectedTable.id}|${selectedTable.name}|${selectedTable.shape}|${selectedTable.capacity}|${JSON.stringify(selectedTable.seat_config)}`}
        table={selectedTable}
        otherNames={new Set(draft.tables.filter((table) => table.id !== selectedTable.id).map((table) => table.name))}
        seatedCount={seatedCountAt(selectedTable.id)}
        onApply={(patch) => updateTable(selectedTable.id, patch)}
        onRotate={() => updateTable(selectedTable.id, { rotation: normalizeAngle(selectedTable.rotation + 90) })}
        onDelete={() => {
          editor.removeTable(selectedTable.id)
          setSelectedId(null)
          setOpenSheet(null)
        }}
      />
      {inactiveTables.has(selectedTable.id) && (
        <p className="mt-3 text-xs text-muted-foreground">Zapisz układ, aby usadzać gości przy tym stole.</p>
      )}
    </>
  )

  const landmarkSettings = selectedLandmark && (
    <LandmarkSettingsForm
      key={`${selectedLandmark.id}|${selectedLandmark.width}|${selectedLandmark.height}|${selectedLandmark.label}`}
      landmark={selectedLandmark}
      onApply={(patch) => updateLandmark(selectedLandmark.id, patch)}
      onRotate={() => updateLandmark(selectedLandmark.id, { rotation: normalizeAngle(selectedLandmark.rotation + 90) })}
      onDelete={() => {
        editor.removeLandmark(selectedLandmark.id)
        setSelectedId(null)
        setOpenSheet(null)
      }}
    />
  )

  const saveButton = (
    <Button type="button" size="sm" disabled={!dirty || saving} onClick={() => void handleSave(overwrite)}>
      {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
      Zapisz{isDesktop ? ' układ' : ''}
    </Button>
  )

  // compact - sama ikona (wąski pasek na telefonie).
  const dirtyBadge = (compact: boolean) =>
    dirty && (
      <span
        role="status"
        title="Niezapisane zmiany"
        className={cn(
          'inline-flex shrink-0 items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 font-medium text-amber-900',
          compact ? 'size-9 justify-center' : 'px-2.5 py-1.5 text-sm'
        )}
      >
        <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
        <span className={cn(compact && 'sr-only')}>Niezapisane zmiany</span>
      </span>
    )

  // Pasek akcji na telefonie (pod planem) i na pełnym ekranie (nad planem).
  const actionBar = (
    <div className="flex items-center gap-2">
      <Button type="button" size="sm" variant="outline" onClick={() => setOpenSheet('guests')}>
        <Users className="size-4" />
        Goście
        {unseatedCount > 0 && (
          <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground" aria-label={`${unseatedCount} bez miejsca`}>
            {unseatedCount}
          </span>
        )}
      </Button>
      <Button type="button" size="icon" variant="outline" className="size-9" aria-label="Opcje planu" onClick={() => setOpenSheet('more')}>
        <SlidersHorizontal className="size-4" />
      </Button>
      <div className="ml-auto flex items-center gap-1.5">
        {dirtyBadge(true)}
        <Button type="button" size="icon" variant="ghost" className="size-9" aria-label="Odrzuć zmiany" disabled={!dirty || saving} onClick={handleDiscard}>
          <Undo2 className="size-4" />
        </Button>
        {saveButton}
      </div>
    </div>
  )

  const hasMessages = Boolean(actionError || layoutConflict || notice)
  const messages = (
    <>
      {actionError && <ErrorMessage message={actionError} />}
      {layoutConflict && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 sm:flex-row sm:items-center"
        >
          <p className="flex flex-1 gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              Ktoś zapisał plan sali po tym, jak go wczytano. Twoje zmiany nie zostały zapisane. Wczytaj aktualny plan
              (Twoje niezapisane zmiany przepadną) albo nadpisz zmiany drugiej osoby swoją wersją.
            </span>
          </p>
          <div className="flex shrink-0 gap-2">
            <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void loadCurrentLayout()}>
              <RefreshCw className="size-4" />
              Wczytaj aktualny
            </Button>
            <Button type="button" size="sm" variant="destructive" disabled={saving} onClick={() => void handleSave(true)}>
              <Save className="size-4" />
              Nadpisz
            </Button>
          </div>
        </div>
      )}
      <p className="text-sm text-foreground empty:hidden" aria-live="polite">
        {notice}
      </p>
    </>
  )

  // Pasek zaznaczenia na planie (telefon i pełny ekran) - zamiast panelu bocznego.
  const selectionBar = (placingLabel || selectedTable || selectedLandmark || activeSeat) && (
    <div
      className={cn(
        'absolute bottom-2 left-2 flex flex-col gap-2 rounded-lg border bg-background/95 p-2 text-sm shadow-md',
        // telefon: przyciski planu są u góry, pasek zaznaczenia na całą szerokość
        isDesktop ? 'right-14' : 'right-2'
      )}
    >
      {placingLabel ? (
        <div className="flex items-center gap-2">
          <Armchair className="size-4 shrink-0 text-primary" aria-hidden="true" />
          <p className="min-w-0 flex-1" role="status">
            Stuknij krzesło dla: <span className="font-medium">{placingLabel}</span>
          </p>
          <Button type="button" size="sm" variant="ghost" onClick={cancelPlacing}>
            Anuluj
          </Button>
        </div>
      ) : selectedTable || selectedLandmark ? (
        <div className="flex items-center gap-1.5">
          <p className="min-w-0 flex-1 truncate font-medium">
            {selectedTable ? `Stół: ${selectedTable.name}` : `Element: ${selectedLandmark?.label}`}
          </p>
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="size-9"
            aria-label="Ustawienia"
            title="Ustawienia"
            onClick={() => setOpenSheet('settings')}
          >
            <Settings2 className="size-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="size-9"
            aria-label="Obróć o 90°"
            onClick={() => {
              if (selectedTable) updateTable(selectedTable.id, { rotation: normalizeAngle(selectedTable.rotation + 90) })
              else if (selectedLandmark)
                updateLandmark(selectedLandmark.id, { rotation: normalizeAngle(selectedLandmark.rotation + 90) })
            }}
          >
            <RotateCw className="size-4" />
          </Button>
          <Button type="button" size="icon" variant="ghost" className="size-9" aria-label="Odznacz" onClick={() => setSelectedId(null)}>
            <X className="size-4" />
          </Button>
        </div>
      ) : activeSeat ? (
        <>
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate">
              <span className="font-medium">
                {tableNames.get(activeSeat.tableId)} · miejsce {activeSeat.seatNumber}
              </span>
              {' - '}
              {seatOccupant ? guestDisplayName(seatOccupant) : 'wolne'}
            </p>
            <Button type="button" size="icon" variant="ghost" className="size-9" aria-label="Zamknij" onClick={() => setSelectedSeat(null)}>
              <X className="size-4" />
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button type="button" size="sm" variant={seatOccupant ? 'outline' : 'default'} onClick={() => setOpenSheet('guests')}>
              <Users className="size-4" />
              {seatOccupant ? 'Zamień' : 'Posadź gościa'}
            </Button>
            {seatOccupant && (
              <>
                <Button type="button" size="sm" variant="outline" onClick={() => void runAssign(seatOccupant.id, null, null)}>
                  <UserMinus className="size-4" />
                  Zwolnij
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setEditedGuestId(seatOccupant.id)}>
                  <UserPen className="size-4" />
                  Dane
                </Button>
              </>
            )}
          </div>
        </>
      ) : null}
    </div>
  )

  const canvas = (
    <SeatingCanvas
      room={draft.room}
      tables={draft.tables}
      landmarks={draft.landmarks}
      seatVisual={seatVisual}
      selectedId={selectedId}
      selectedSeat={activeSeat ? seatKey(activeSeat.tableId, activeSeat.seatNumber) : null}
      inactiveTables={inactiveTables}
      editable
      fit="contain"
      controlsAt={isDesktop ? 'bottom' : 'top'}
      wheelZoom={isDesktop}
      showGrid
      focus={focus}
      ariaLabel={`Plan sali: ${countPl(draft.tables.length, 'stół', 'stoły', 'stołów')}, ${seatedTotal} z ${capacityTotal} miejsc zajętych`}
      className={isDesktop ? 'min-h-0 flex-1' : 'h-[62svh] min-h-80'}
      onSelect={handleSelect}
      onTableChange={updateTable}
      onLandmarkChange={updateLandmark}
      onSeatClick={handleSeatClick}
      onGuestDrop={(guestId, tableId, seatNumber) => void runAssign(guestId, tableId, seatNumber)}
      onInactiveTableDrop={(tableId) => {
        setNotice(null)
        setActionError(
          `${tableNames.get(tableId) ?? 'Ten stół'} nie jest jeszcze zapisany. Kliknij „Zapisz układ”, aby usadzać przy nim gości.`
        )
      }}
      overlay={({ fullscreen }) => (
        <>
          {fullscreen && (
            <div className="absolute inset-x-2 top-[max(0.5rem,env(safe-area-inset-top))] flex flex-col gap-2">
              <div className="rounded-lg border bg-background/95 p-2 shadow-md">{actionBar}</div>
              {hasMessages && (
                <div
                  className={cn(
                    'flex max-h-[30svh] flex-col gap-2 overflow-y-auto rounded-lg border bg-background/95 p-2 shadow-md',
                    !isDesktop && 'mr-12'
                  )}
                >
                  {messages}
                </div>
              )}
            </div>
          )}
          {(!isDesktop || fullscreen) && selectionBar}
        </>
      )}
    />
  )

  const sheetSide = isDesktop ? 'right' : 'bottom'
  // Telefon: fokus na arkuszu, nie na pierwszym polu - bez wysuwania
  // klawiatury przy każdym otwarciu.
  const sheetAutoFocus = (event: Event) => {
    if (isDesktop) return
    event.preventDefault()
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
  }

  return (
    <InviterOptionsContext value={inviterOptions}>
      <CompanionsContext value={companions}>
        <section aria-labelledby="seating-title" className="flex flex-col gap-3 md:min-h-0 md:flex-1">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 id="seating-title" className="font-serif text-3xl leading-tight text-foreground">
              Plan sali
            </h1>
            <p className="text-sm text-muted-foreground">
              {countPl(draft.tables.length, 'stół', 'stoły', 'stołów')} · {seatedTotal}/{capacityTotal} miejsc zajętych
            </p>
            <label className="ml-auto flex items-center gap-2 text-sm">
              <Switch
                checked={isPublished}
                disabled={publishing}
                aria-busy={publishing}
                onCheckedChange={(next) => void handlePublish(next)}
                aria-label="Plan widoczny dla gości"
              />
              {isPublished ? (
                <span className="inline-flex items-center gap-1">
                  <Eye className="size-4" aria-hidden="true" /> Opublikowany
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <EyeOff className="size-4" aria-hidden="true" /> Ukryty przed gośćmi
                </span>
              )}
            </label>
          </div>

          {isPublished && dirty && (
            <p className="text-xs text-muted-foreground">Goście widzą ostatnio zapisany układ.</p>
          )}

          {!isDesktop ? (
            <>
              {messages}
              {canvas}
              <p className="text-xs text-muted-foreground">
                {colorLegend} Stuknij stół, aby go zaznaczyć, i przeciągnij, aby przesunąć. Stuknij krzesło, aby kogoś
                posadzić. Dwa palce przybliżają plan, a przycisk w rogu otwiera go na pełnym ekranie.
              </p>
              <div className="sticky bottom-0 z-10 -mx-4 border-t bg-background/95 px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur sm:-mx-6 sm:px-6">
                {actionBar}
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-2">
                <span className="px-1 text-sm text-muted-foreground">Dodaj stół:</span>
                {SHAPE_OPTIONS.map((option) => (
                  <Button key={option.value} type="button" size="sm" variant="outline" onClick={() => handleAddTable(option.value)}>
                    {option.label}
                  </Button>
                ))}
                {landmarkSelect('h-9 w-44')}
                <Button type="button" size="sm" variant="ghost" onClick={() => setRoomDialog(true)}>
                  <Maximize className="size-4" />
                  Sala {draft.room.width / 100}×{draft.room.height / 100} m
                </Button>
                {backupControls}

                <div className="ml-auto flex items-center gap-2">
                  {colorModeSelect('h-9 w-48')}
                  {dirtyBadge(false)}
                  <Button type="button" size="sm" variant="ghost" disabled={!dirty || saving} onClick={handleDiscard}>
                    <Undo2 className="size-4" />
                    Odrzuć
                  </Button>
                  {saveButton}
                </div>
              </div>

              {messages}

              <div className="grid min-h-[560px] flex-1 grid-cols-[minmax(0,1fr)_18rem] gap-3 md:min-h-0 lg:grid-cols-[minmax(0,1fr)_22rem]">
                <div className="flex min-h-0 flex-col gap-2">
                  {canvas}
                  <p className="text-xs text-muted-foreground">
                    {colorLegend} Przeciągaj stoły, obracaj uchwytem albo klawiszem R, strzałki przesuwają zaznaczony
                    element. Kółko myszy przybliża plan.
                  </p>
                </div>

                <aside className="flex min-h-0 flex-col gap-3 rounded-xl border bg-card p-3" aria-label="Ustawienia planu">
                  {placingLabel ? (
                    <div className="flex flex-col gap-2 rounded-md bg-primary/10 p-2 text-sm" role="status">
                      <p>
                        Kliknij krzesło dla: <span className="font-medium">{placingLabel}</span>
                        {placingGroup && ' - grupa usiądzie obok siebie od tego miejsca.'}
                      </p>
                      <Button type="button" size="sm" variant="ghost" className="self-start" onClick={cancelPlacing}>
                        Anuluj
                      </Button>
                    </div>
                  ) : selectedTable ? (
                    <div>
                      <h2 className="mb-3 font-medium text-foreground">
                        Stół: {selectedTable.name}
                        {isNewId(selectedTable.id) && <span className="ml-2 text-xs font-normal text-muted-foreground">(nowy)</span>}
                      </h2>
                      {tableSettings}
                    </div>
                  ) : selectedLandmark ? (
                    <div>
                      <h2 className="mb-3 font-medium text-foreground">Element: {selectedLandmark.label}</h2>
                      {landmarkSettings}
                    </div>
                  ) : activeSeat ? (
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="font-medium text-foreground">
                          {tableNames.get(activeSeat.tableId)} · miejsce {activeSeat.seatNumber}
                        </h2>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedSeat(null)}>
                          Zamknij
                        </Button>
                      </div>
                      {seatOccupant ? (
                        <>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{guestDisplayName(seatOccupant)}</span>
                            <AttendanceBadge value={seatOccupant.attendance} />
                          </div>
                          {seatOccupant.group_id && (
                            <p className="text-xs text-muted-foreground">Grupa: {groupsById.get(seatOccupant.group_id)?.name}</p>
                          )}
                          <div className="flex flex-wrap gap-2">
                            <Button type="button" size="sm" variant="outline" onClick={() => setEditedGuestId(seatOccupant.id)}>
                              <UserPen className="size-4" />
                              Edytuj dane
                            </Button>
                            <Button type="button" size="sm" variant="outline" onClick={() => void runAssign(seatOccupant.id, null, null)}>
                              <UserMinus className="size-4" />
                              Zwolnij miejsce
                            </Button>
                          </div>
                        </>
                      ) : (
                        <p className="text-sm text-muted-foreground">Wolne miejsce.</p>
                      )}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Zaznacz stół, aby zmienić jego ustawienia, albo kliknij krzesło, aby kogoś posadzić. Gości możesz też
                      przeciągać z listy na krzesła albo kliknąć gościa, a potem krzesło.
                    </p>
                  )}

                  <div className="border-t" />

                  {seatPairsSwitch}

                  <SeatingGuestList
                    guests={guests}
                    partnerOf={partnerOf}
                    pairsApart={pairsApart}
                    groups={groups}
                    tableNames={tableNames}
                    colorOf={colorOf}
                    highlightedGroupId={highlightedGroupId}
                    seatSelected={activeSeat !== null}
                    canDrag
                    onGuestClick={handleGuestClick}
                    onHighlightGroup={setHighlightedGroupId}
                    onSeatGroup={handleSeatGroup}
                  />
                </aside>
              </div>
            </>
          )}
        </section>

        <Sheet open={openSheet === 'guests'} onOpenChange={(open) => !open && setOpenSheet(null)}>
          <SheetContent side={sheetSide} closeLabel="Zamknij listę gości" onOpenAutoFocus={sheetAutoFocus} className={cn('pt-12', sheetSide === 'bottom' ? 'h-[85svh]' : 'w-[min(24rem,calc(100%-3rem))]')} aria-describedby={undefined}>
            <SheetTitle className="sr-only">{activeSeat ? 'Posadź gościa' : 'Goście'}</SheetTitle>
            <SeatingGuestList
              guests={guests}
              partnerOf={partnerOf}
              pairsApart={pairsApart}
              groups={groups}
              tableNames={tableNames}
              colorOf={colorOf}
              highlightedGroupId={highlightedGroupId}
              seatSelected={activeSeat !== null}
              canDrag={false}
              onGuestClick={handleGuestClick}
              onHighlightGroup={setHighlightedGroupId}
                    onSeatGroup={handleSeatGroup}
            />
          </SheetContent>
        </Sheet>

        <Sheet open={openSheet === 'more'} onOpenChange={(open) => !open && setOpenSheet(null)}>
          <SheetContent side={sheetSide} closeLabel="Zamknij opcje planu" className="gap-4 overflow-y-auto" onOpenAutoFocus={sheetAutoFocus}>
            <SheetTitle>Opcje planu</SheetTitle>
            <SheetDescription className="sr-only">Dodawanie stołów i elementów, wymiary sali, kolory i kopia zapasowa.</SheetDescription>
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">Dodaj stół</span>
              <div className="flex flex-wrap gap-2">
                {SHAPE_OPTIONS.map((option) => (
                  <Button key={option.value} type="button" size="sm" variant="outline" onClick={() => handleAddTable(option.value)}>
                    {option.label}
                  </Button>
                ))}
              </div>
            </div>
            {landmarkSelect('h-10 w-full')}
            <Button
              type="button"
              variant="outline"
              className="justify-start"
              onClick={() => {
                setOpenSheet(null)
                setRoomDialog(true)
              }}
            >
              <Maximize className="size-4" />
              Wymiary sali: {draft.room.width / 100}×{draft.room.height / 100} m
            </Button>
            {colorModeSelect('h-10 w-full')}
            <p className="text-xs text-muted-foreground">{colorLegend}</p>
            {seatPairsSwitch}
            <div className="flex flex-col gap-1 border-t pt-3">
              <span className="text-sm font-medium">Kopia zapasowa</span>
              <div className="flex flex-wrap gap-2">{backupControls}</div>
            </div>
          </SheetContent>
        </Sheet>

        <Sheet
          open={openSheet === 'settings' && Boolean(selectedTable || selectedLandmark)}
          onOpenChange={(open) => !open && setOpenSheet(null)}
        >
          <SheetContent side={sheetSide} closeLabel="Zamknij ustawienia" className="overflow-y-auto" aria-describedby={undefined} onOpenAutoFocus={sheetAutoFocus}>
            <SheetTitle className="mb-3 pr-8 font-sans text-base font-medium">
              {selectedTable ? `Stół: ${selectedTable.name}` : `Element: ${selectedLandmark?.label ?? ''}`}
              {selectedTable && isNewId(selectedTable.id) && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">(nowy)</span>
              )}
            </SheetTitle>
            {selectedTable ? tableSettings : landmarkSettings}
          </SheetContent>
        </Sheet>

        {roomDialog && <RoomSizeDialog room={draft.room} onClose={() => setRoomDialog(false)} onApply={editor.setRoom} />}

        {editedGuest && (
          <GuestEditSheet
            key={editedGuest.id}
            guest={editedGuest}
            defaultGroupId={editedGuest.group_id}
            groups={groups}
            onCancel={() => {
              if (guestDirtyRef.current) setConfirmCloseGuest(true)
              else setEditedGuestId(null)
            }}
            onDirtyChange={(value) => {
              guestDirtyRef.current = value
            }}
            onCreateGroup={editor.createGroup}
            onSave={async (input, expectedVersion) => {
              await editor.saveGuest(editedGuest.id, input, expectedVersion)
              guestDirtyRef.current = false
              setEditedGuestId(null)
            }}
          />
        )}

        <ConfirmDialog
          open={pendingGroupSeat !== null}
          title="Za mało wolnych miejsc"
          description={
            pendingGroupSeat
              ? `${pendingGroupSeat.groupName} to ${countPl(pendingGroupSeat.placements.length + pendingGroupSeat.left.length, 'osoba', 'osoby', 'osób')}, a przy stole „${pendingGroupSeat.tableName}” wolnych miejsc jest ${pendingGroupSeat.placements.length}. Posadzić ${countPl(pendingGroupSeat.placements.length, 'osobę', 'osoby', 'osób')}, a resztę zostawić na liście?`
              : ''
          }
          confirmLabel={`Posadź ${pendingGroupSeat?.placements.length ?? ''}`}
          onOpenChange={(open) => !open && setPendingGroupSeat(null)}
          onConfirm={async () => {
            if (pendingGroupSeat) await commitGroupSeat(pendingGroupSeat)
          }}
        >
          {pendingGroupSeat && (
            <p className="mt-3 text-sm">
              Bez miejsca zostanie: {pendingGroupSeat.left.map(guestDisplayName).join(', ')}
            </p>
          )}
        </ConfirmDialog>

        <ConfirmDialog
          open={pendingSwap !== null}
          title="To miejsce jest zajęte"
          description={
            pendingSwap
              ? `${tableNames.get(pendingSwap.tableId) ?? 'Stół'} · miejsce ${pendingSwap.seatNumber}: siedzi tu ${guestDisplayName(pendingSwap.occupant)}. Posadzić tu ${guestDisplayName(pendingSwap.guest)}? ${guestDisplayName(pendingSwap.occupant)} trafi do nieusadzonych.`
              : ''
          }
          confirmLabel="Posadź tutaj"
          onOpenChange={(open) => !open && setPendingSwap(null)}
          onConfirm={async () => {
            if (pendingSwap) await runAssign(pendingSwap.guest.id, pendingSwap.tableId, pendingSwap.seatNumber)
          }}
        />

        <ConfirmDialog
          open={confirmCloseGuest}
          title="Porzucić zmiany?"
          description="Dane gościa mają niezapisane zmiany."
          confirmLabel="Porzuć zmiany"
          destructive
          onOpenChange={(open) => !open && setConfirmCloseGuest(false)}
          onConfirm={() => {
            guestDirtyRef.current = false
            setEditedGuestId(null)
          }}
        />

        <ConfirmDialog
          open={pendingPairMove !== null}
          title="Przesadzić osobę obok?"
          description={
            pendingPairMove
              ? `Przy osobie ${guestDisplayName(pendingPairMove.guest)} nie ma wolnego miejsca. Na miejscu ${pendingPairMove.seatNumber} siedzi ${guestDisplayName(pendingPairMove.neighbour)}. Przesadzić tę osobę do nieusadzonych, żeby obok usiadła para: ${guestDisplayName(pendingPairMove.partner)}?`
              : ''
          }
          confirmLabel="Przesadź"
          errorMessage="Nie udało się przesadzić. Odświeżyliśmy listę gości."
          onOpenChange={(open) => {
            if (open) return
            if (pendingPairMove && !pairMoveDoneRef.current) {
              setNotice(
                [
                  ...pendingPairMove.messages,
                  `${guestDisplayName(pendingPairMove.partner)} czeka na liście - obok nie ma wolnego miejsca.`,
                ].join(' ')
              )
            }
            pairMoveDoneRef.current = false
            setPendingPairMove(null)
          }}
          onConfirm={async () => {
            if (!pendingPairMove) return
            const { partner, neighbour, tableId, seatNumber, messages } = pendingPairMove
            await editor.assign(partner.id, tableId, seatNumber)
            pairMoveDoneRef.current = true
            setNotice(
              [
                ...messages,
                `${guestDisplayName(neighbour)} trafia do nieusadzonych - obok, na miejscu ${seatNumber}, siada ${guestDisplayName(partner)}.`,
              ].join(' ')
            )
          }}
        />

        <ConfirmDialog
          open={pendingLink !== null}
          title="Opuścić edytor?"
          description="Układ sali ma niezapisane zmiany. Po wyjściu przepadną."
          confirmLabel="Wyjdź bez zapisu"
          destructive
          onOpenChange={(open) => !open && setPendingLink(null)}
          onConfirm={() => {
            const link = pendingLink
            setPendingLink(null)
            if (!link) return
            allowLinkRef.current = true
            link.click()
            allowLinkRef.current = false
          }}
        />

        <ConfirmDialog
          open={pendingUnseat !== null}
          title="Zapisać układ?"
          description={`${countPl(pendingUnseat?.length ?? 0, 'osoba straci', 'osoby stracą', 'osób straci')} miejsce (usunięty stół albo mniej miejsc) i trafi do nieusadzonych.`}
          confirmLabel="Zapisz i przenieś"
          errorMessage="Nie udało się zapisać układu."
          onOpenChange={(open) => {
            if (open) return
            setPendingUnseat(null)
            setOverwrite(false)
          }}
          onConfirm={() => commitSave()}
        >
          <ul className="mt-3 max-h-60 list-disc overflow-y-auto pl-5 text-sm">
            {pendingUnseat?.map((item) => (
              <li key={item.guest_id}>
                {item.guest_name} <span className="text-muted-foreground">({item.table_name})</span>
              </li>
            ))}
          </ul>
        </ConfirmDialog>
      </CompanionsContext>
    </InviterOptionsContext>
  )
}
