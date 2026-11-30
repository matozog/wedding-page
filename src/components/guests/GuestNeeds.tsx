import { BedDouble, Bus, StickyNote } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Guest } from '@/types/guest'

type GuestNeedsProps = {
  guest: Pick<Guest, 'needs_accommodation' | 'needs_transport'>
  className?: string
}

const chipClass =
  'inline-flex w-fit items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground'

// Nocleg / transport - znaczniki przy gościu (tabela i karty).
export function GuestNeeds({ guest, className }: GuestNeedsProps) {
  if (!guest.needs_accommodation && !guest.needs_transport) return null

  return (
    <span className={cn('flex flex-wrap gap-1', className)}>
      {guest.needs_accommodation && (
        <span className={chipClass}>
          <BedDouble className="size-3.5" aria-hidden="true" />
          nocleg
        </span>
      )}
      {guest.needs_transport && (
        <span className={chipClass}>
          <Bus className="size-3.5" aria-hidden="true" />
          transport
        </span>
      )}
    </span>
  )
}

// Notatki - w tabeli skrócone do jednej linii (całość w podpowiedzi),
// na karcie w całości.
export function GuestNotes({
  notes,
  clamp = false,
  className,
}: {
  notes: string | null
  clamp?: boolean
  className?: string
}) {
  if (!notes) return null

  return (
    <span
      className={cn('flex min-w-0 items-start gap-1 text-xs text-muted-foreground', className)}
      title={clamp ? notes : undefined}
    >
      <StickyNote className="mt-0.5 size-3.5 shrink-0" aria-label="Notatki" />
      <span className={cn(clamp ? 'truncate' : 'whitespace-pre-line break-words')}>{notes}</span>
    </span>
  )
}
