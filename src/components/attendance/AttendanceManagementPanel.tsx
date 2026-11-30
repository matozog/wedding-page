import { Link2Off, Loader2, RefreshCw, Sparkles, UserCheck, X } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ErrorMessage } from '@/components/ui/ErrorMessage'
import { useAttendanceRequests } from '@/hooks/useAttendanceRequests'
import { useGuests } from '@/hooks/useGuests'
import {
  assignAttendance,
  describeAttendanceError,
  dismissAttendanceRequest,
  unlinkGuestProfile,
} from '@/lib/attendanceApi'
import { countPl } from '@/lib/plural'
import { ROUTES } from '@/lib/routes'
import { cn } from '@/lib/utils'
import type { AttendanceRequest, AttendanceRequestState } from '@/types/attendance'
import { guestDisplayName } from '@/types/guest'
import { AssignGuestDialog } from './AssignGuestDialog'
import { suggestGuest } from './guestMatch'

type AttendanceManagementPanelProps = {
  eventId: string
  // ADMIN (i super admin) - przypisuje, odpina, odrzuca. EDITOR - podgląd.
  canEdit: boolean
}

const TABS: readonly { state: AttendanceRequestState; label: string; empty: string }[] = [
  { state: 'PENDING', label: 'Oczekujące', empty: 'Brak zgłoszeń czekających na przypisanie.' },
  { state: 'LINKED', label: 'Przypisane', empty: 'Nikt nie jest jeszcze przypisany do gościa.' },
  { state: 'WITHDRAWN', label: 'Wycofane', empty: 'Nikt nie wycofał potwierdzenia.' },
]

const dateFormat = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const formatDate = (iso: string | null) => (iso ? dateFormat.format(new Date(iso)) : null)

type PendingConfirm =
  | { kind: 'reject' | 'dismiss'; request: AttendanceRequest }
  | { kind: 'unlink'; request: AttendanceRequest & { guestId: string } }

// Lista zgłoszeń obecności: przypisanie konta do gościa (podpowiedź jednym
// kliknięciem albo wybór z listy), odpinanie, odrzucanie i zamykanie
// wycofanych.
export function AttendanceManagementPanel({ eventId, canEdit }: AttendanceManagementPanelProps) {
  const { requests, loading, failed, reload } = useAttendanceRequests(eventId)
  const guestList = useGuests(eventId)
  const [tab, setTab] = useState<AttendanceRequestState>('PENDING')
  const [assigning, setAssigning] = useState<AttendanceRequest | null>(null)
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null)
  const [quickBusy, setQuickBusy] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const linkedTo = useMemo(
    () =>
      new Map(
        (requests ?? [])
          .filter((request) => request.state === 'LINKED' && request.guestId)
          .map((request) => [request.guestId as string, request.displayName ?? 'Bez nazwy'])
      ),
    [requests]
  )
  const linkedIds = useMemo(() => new Set(linkedTo.keys()), [linkedTo])
  const counts = useMemo(() => {
    const result: Record<AttendanceRequestState, number> = { PENDING: 0, LINKED: 0, WITHDRAWN: 0 }
    for (const request of requests ?? []) result[request.state] += 1
    return result
  }, [requests])
  const rows = (requests ?? []).filter((request) => request.state === tab)

  const refreshAll = async () => {
    await Promise.all([reload(), guestList.reload()])
  }

  const assign = async (request: AttendanceRequest, guestId: string, alsoConfirm: string[]) => {
    await assignAttendance(eventId, request.userId, guestId, alsoConfirm)
    await refreshAll()
  }

  // Przypisanie podpowiedzi jednym kliknięciem.
  const quickAssign = async (request: AttendanceRequest, guestId: string) => {
    if (quickBusy) return
    setQuickBusy(request.userId)
    setActionError(null)
    try {
      await assign(request, guestId, [])
    } catch (err) {
      console.error(err)
      setActionError(describeAttendanceError(err, 'Nie udało się przypisać gościa. Spróbuj ponownie.'))
      void refreshAll()
    } finally {
      setQuickBusy(null)
    }
  }

  const runConfirm = async () => {
    if (!confirm) return
    if (confirm.kind === 'unlink') {
      await unlinkGuestProfile(confirm.request.guestId)
    } else {
      await dismissAttendanceRequest(eventId, confirm.request.userId)
    }
    await refreshAll()
  }

  const accountLabel = (request: AttendanceRequest) => (
    <>
      <span className="font-medium text-foreground">{request.displayName ?? 'Bez nazwy'}</span>
      <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
        {request.isAnonymous ? 'pseudonim' : 'Google'}
      </span>
    </>
  )

  const renderActions = (request: AttendanceRequest): ReactNode => {
    if (!canEdit) return null

    if (request.state === 'PENDING') {
      const suggestion = suggestGuest(request.displayName, guestList.guests, linkedIds)
      return (
        <>
          {suggestion && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={quickBusy !== null}
              aria-busy={quickBusy === request.userId}
              onClick={() => void quickAssign(request, suggestion.id)}
            >
              {quickBusy === request.userId ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="size-4" aria-hidden="true" />
              )}
              Przypisz: {guestDisplayName(suggestion)}
            </Button>
          )}
          <Button type="button" variant={suggestion ? 'ghost' : 'outline'} size="sm" onClick={() => setAssigning(request)}>
            <UserCheck className="size-4" aria-hidden="true" />
            Wybierz gościa…
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 text-destructive"
            aria-label={`Odrzuć zgłoszenie: ${request.displayName ?? 'bez nazwy'}`}
            title="Odrzuć zgłoszenie"
            onClick={() => setConfirm({ kind: 'reject', request })}
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </>
      )
    }

    if (request.state === 'LINKED' && request.guestId) {
      const guestId = request.guestId
      return (
        <Button type="button" variant="outline" size="sm" onClick={() => setConfirm({ kind: 'unlink', request: { ...request, guestId } })}>
          <Link2Off className="size-4" aria-hidden="true" />
          Odepnij
        </Button>
      )
    }

    return (
      <Button type="button" variant="outline" size="sm" onClick={() => setConfirm({ kind: 'dismiss', request })}>
        <X className="size-4" aria-hidden="true" />
        Zamknij
      </Button>
    )
  }

  const confirmCopy = confirm
    ? confirm.kind === 'unlink'
      ? {
          title: 'Odpiąć konto od gościa?',
          description: `Konto „${confirm.request.displayName ?? 'Bez nazwy'}” przestanie być przypisane do: ${confirm.request.guestName ?? 'gościa'}. Zgłoszenie wróci do oczekujących, a status obecności gościa się nie zmieni.`,
          label: 'Odepnij',
        }
      : confirm.kind === 'reject'
        ? {
            title: 'Odrzucić zgłoszenie?',
            description: `Zgłoszenie „${confirm.request.displayName ?? 'Bez nazwy'}” zniknie z listy, a ta osoba znowu zobaczy przycisk „Potwierdź obecność”.`,
            label: 'Odrzuć',
          }
        : {
            title: 'Zamknąć wycofanie?',
            description: `Informacja, że „${confirm.request.displayName ?? 'Bez nazwy'}” wycofał(a) potwierdzenie, zniknie z listy.`,
            label: 'Zamknij',
          }
    : null

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl text-foreground">Potwierdzenia obecności</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Goście potwierdzają obecność przyciskiem na stronie wydarzenia. Przypisz każde zgłoszenie do osoby z{' '}
            <Link to={ROUTES.managementGuests} className="underline underline-offset-2 hover:text-foreground">
              listy gości
            </Link>
            {canEdit ? '.' : ' (przypisuje administrator wydarzenia).'}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void refreshAll()} disabled={loading}>
          <RefreshCw className={cn('size-4', loading && 'animate-spin')} aria-hidden="true" />
          Odśwież
        </Button>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Rodzaj zgłoszeń">
        {TABS.map((item) => (
          <Button
            key={item.state}
            type="button"
            size="sm"
            variant={tab === item.state ? 'default' : 'outline'}
            aria-pressed={tab === item.state}
            onClick={() => setTab(item.state)}
          >
            {item.label} ({counts[item.state]})
          </Button>
        ))}
      </div>

      {(failed || guestList.error) && (
        <div role="alert">
          <ErrorMessage
            message={failed ? 'Nie udało się pobrać zgłoszeń.' : 'Nie udało się pobrać listy gości - podpowiedzi i wybór gościa są niedostępne.'}
          />
        </div>
      )}
      {actionError && (
        <div role="alert">
          <ErrorMessage message={actionError} />
        </div>
      )}

      {requests === null ? (
        !failed && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Wczytywanie…
          </p>
        )
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          {TABS.find((item) => item.state === tab)?.empty}
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {rows.map((request) => (
            <li key={request.userId} className="flex flex-wrap items-center gap-3 p-3 sm:p-4">
              <div className="min-w-0 flex-1 basis-56">
                <p className="truncate text-sm">
                  {accountLabel(request)}
                  {request.state === 'LINKED' && (
                    <span className="text-muted-foreground"> → {request.guestName}</span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {request.state === 'WITHDRAWN'
                    ? `wycofano ${formatDate(request.withdrawnAt) ?? ''}`
                    : request.requestedAt
                      ? `wysłano ${formatDate(request.requestedAt)}`
                      : 'przypisano bez zgłoszenia'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">{renderActions(request)}</div>
            </li>
          ))}
        </ul>
      )}

      {counts.PENDING > 0 && tab !== 'PENDING' && (
        <p className="text-sm text-muted-foreground">
          {countPl(counts.PENDING, 'zgłoszenie czeka', 'zgłoszenia czekają', 'zgłoszeń czeka')} na przypisanie.
        </p>
      )}

      {assigning && (
        <AssignGuestDialog
          request={assigning}
          guests={guestList.guests}
          groups={guestList.groups}
          linkedTo={linkedTo}
          suggestedGuestId={suggestGuest(assigning.displayName, guestList.guests, linkedIds)?.id ?? null}
          onClose={() => setAssigning(null)}
          onAssign={(guestId, alsoConfirm) => assign(assigning, guestId, alsoConfirm)}
        />
      )}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirmCopy?.title ?? ''}
        description={confirmCopy?.description ?? ''}
        confirmLabel={confirmCopy?.label ?? ''}
        destructive={confirm?.kind !== 'dismiss'}
        onConfirm={runConfirm}
      />
    </div>
  )
}
