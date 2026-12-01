import { Heart, ThumbsDown, ThumbsUp, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { BlogReactionKind, BlogReactions as Reactions } from '@/types/blog'

const KINDS: readonly { kind: BlogReactionKind; label: string; Icon: LucideIcon; activeClass: string }[] = [
  { kind: 'heart', label: 'Serduszko', Icon: Heart, activeClass: 'text-rose-600 [&_svg]:fill-current' },
  { kind: 'up', label: 'Łapka w górę', Icon: ThumbsUp, activeClass: 'text-primary [&_svg]:fill-current' },
  { kind: 'down', label: 'Łapka w dół', Icon: ThumbsDown, activeClass: 'text-primary [&_svg]:fill-current' },
]

type BlogReactionsProps = {
  reactions: Reactions
  // Czego dotyczą - do etykiet przycisków (np. "wątek „Nocleg”").
  targetLabel: string
  // Bez przycisków (zakończone wydarzenie, usunięty wątek) - same liczniki.
  readOnly?: boolean
  pending?: boolean
  onToggle: (kind: BlogReactionKind) => void
  size?: 'sm' | 'xs'
}

// Serduszko i łapki z licznikami. Kliknięcie dodaje albo cofa reakcję;
// łapka w górę zastępuje łapkę w dół (i odwrotnie).
export function BlogReactions({
  reactions,
  targetLabel,
  readOnly = false,
  pending = false,
  onToggle,
  size = 'sm',
}: BlogReactionsProps) {
  const iconClass = size === 'sm' ? 'size-4' : 'size-3.5'

  if (readOnly) {
    const shown = KINDS.filter(({ kind }) => reactions[kind] > 0)
    if (shown.length === 0) return null

    return (
      <ul className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground" aria-label="Reakcje">
        {shown.map(({ kind, label, Icon }) => (
          <li key={kind} className="inline-flex items-center gap-1">
            <Icon className={iconClass} aria-hidden="true" />
            <span className="sr-only">{label}:</span>
            {reactions[kind]}
          </li>
        ))}
      </ul>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`Reakcje: ${targetLabel}`}>
      {KINDS.map(({ kind, label, Icon, activeClass }) => {
        const active = reactions.mine.includes(kind)
        const count = reactions[kind]

        return (
          <button
            key={kind}
            type="button"
            aria-pressed={active}
            aria-label={`${label} (${count})`}
            title={label}
            disabled={pending}
            onClick={() => onToggle(kind)}
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2.5 text-xs font-medium text-muted-foreground transition-colors',
              'hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60',
              size === 'sm' ? 'h-8' : 'h-7',
              active && cn('border-current bg-muted', activeClass)
            )}
          >
            <Icon className={iconClass} aria-hidden="true" />
            <span aria-hidden="true">{count}</span>
          </button>
        )
      })}
    </div>
  )
}
