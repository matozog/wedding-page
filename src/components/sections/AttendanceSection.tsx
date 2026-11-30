import { Check, Clock, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { ErrorMessage } from '@/components/ui/ErrorMessage'
import { SECTION_IDS } from '@/config/navigation'
import type { SectionHeader } from '@/types/eventPage'
import { SectionHeading } from './SectionHeading'

type AttendanceSectionProps = {
  header: SectionHeader
  // Tekst po wysłaniu zgłoszenia (content_body sekcji).
  pendingText: string | null
  // Po potwierdzeniu przez admina sekcja znika ze strony (zostaje plakietka
  // w nagłówku), dlatego tylko dwa stany.
  status: 'NONE' | 'PENDING'
  sending: boolean
  error: string | null
  onRequest: () => void
  onCancel: () => void
}

// Potwierdzenie obecności: przycisk, a po wysłaniu - zablokowany stan
// "czeka na potwierdzenie" z możliwością wycofania zgłoszenia.
export function AttendanceSection({
  header,
  pendingText,
  status,
  sending,
  error,
  onRequest,
  onCancel,
}: AttendanceSectionProps) {
  return (
    <section id={SECTION_IDS.attendance} className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-16 lg:px-8">
      <SectionHeading {...header} />

      <Card className="mx-auto max-w-md border-border/80 bg-card/80">
        <CardContent className="flex flex-col items-center gap-3 pt-6 text-center">
          <div aria-live="polite" className="flex flex-col items-center gap-3">
            {status === 'PENDING' ? (
              <>
                <p className="inline-flex items-center gap-2 rounded-full bg-amber-100 px-4 py-2 text-sm font-medium text-amber-900">
                  <Clock className="size-4" aria-hidden="true" />
                  Czeka na potwierdzenie organizatorów
                </p>
                {pendingText && <p className="whitespace-pre-line text-sm text-muted-foreground">{pendingText}</p>}
              </>
            ) : (
              <Button type="button" size="lg" onClick={onRequest} aria-busy={sending}>
                {sending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Check className="size-4" aria-hidden="true" />
                )}
                Potwierdź obecność
              </Button>
            )}
          </div>
          {status === 'PENDING' && (
            <button
              type="button"
              onClick={onCancel}
              aria-busy={sending}
              className="rounded-sm text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Wycofaj zgłoszenie
            </button>
          )}
          {error && (
            <div role="alert">
              <ErrorMessage message={error} />
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  )
}
