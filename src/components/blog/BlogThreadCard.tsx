import { ChevronDown, MessageCircle, Pencil, Trash2 } from 'lucide-react'
import { useCallback, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { pluralPl } from '@/lib/plural'
import { cn } from '@/lib/utils'
import type { BlogReactionKind, BlogThread } from '@/types/blog'
import { BlogComments } from './BlogComments'
import { BlogReactions } from './BlogReactions'
import { formatBlogDate, isAuthor, isEdited, personName } from './blogFormat'

type BlogThreadCardProps = {
  thread: BlogThread
  userId: string | null
  // ADMIN / EDITOR / super admin - usuwa cudze wątki i komentarze.
  isOrganizer: boolean
  // Wydarzenie zakończone - bez przycisków (baza i tak odrzuca zmiany).
  readOnly: boolean
  pending: boolean
  refreshKey?: unknown
  onReact: (kind: BlogReactionKind) => void
  onEdit: () => void
  onDelete: () => void
  onCommentCount: (threadId: string, count: number) => void
}

// Jeden wątek: tytuł, autor, daty, treść, reakcje, zwijane komentarze.
export function BlogThreadCard({
  thread,
  userId,
  isOrganizer,
  readOnly,
  pending,
  refreshKey,
  onReact,
  onEdit,
  onDelete,
  onCommentCount,
}: BlogThreadCardProps) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const deleted = thread.deletedAt !== null
  const mine = isAuthor(thread.author, userId)
  const canEdit = !readOnly && !deleted && mine
  // Autor - swój wątek; organizator - każdy (także pozostałość po usuniętym).
  const canDelete = !readOnly && ((mine && !deleted) || isOrganizer)
  const title = thread.title ?? 'Wątek usunięty'
  const commentsId = `${id}-comments`
  const handleCount = useCallback((count: number) => onCommentCount(thread.id, count), [onCommentCount, thread.id])

  return (
    <li>
      <article
        className={cn('rounded-xl border bg-card/80 p-4 sm:p-5', mine && !deleted && 'border-primary/40')}
        aria-labelledby={`${id}-title`}
      >
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            {deleted ? (
              <h3 id={`${id}-title`} className="text-base italic text-muted-foreground">
                Wątek usunięty przez autora
              </h3>
            ) : (
              <h3 id={`${id}-title`} className="break-words font-serif text-xl text-foreground">
                {thread.title}
              </h3>
            )}
            <p className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              {!deleted && <span className="font-semibold text-foreground">{personName(thread.author, userId)}</span>}
              <time dateTime={thread.createdAt}>{formatBlogDate(thread.createdAt)}</time>
              {!deleted && isEdited(thread) && (
                <span>
                  · edytowano <time dateTime={thread.updatedAt}>{formatBlogDate(thread.updatedAt)}</time>
                </span>
              )}
            </p>
          </div>

          {(canEdit || canDelete) && (
            <div className="flex shrink-0 items-center gap-1">
              {canEdit && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8"
                  disabled={pending}
                  onClick={onEdit}
                  aria-label={`Edytuj wątek: ${title}`}
                  title="Edytuj"
                >
                  <Pencil className="size-4" />
                </Button>
              )}
              {canDelete && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8 text-destructive hover:text-destructive"
                  disabled={pending}
                  onClick={onDelete}
                  aria-label={`Usuń wątek: ${title}`}
                  title="Usuń"
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </div>
          )}
        </div>

        {!deleted && <p className="mt-3 whitespace-pre-line break-words text-sm text-foreground">{thread.body}</p>}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {!deleted && (
            <BlogReactions
              reactions={thread.reactions}
              targetLabel={`wątek „${title}”`}
              readOnly={readOnly}
              pending={pending}
              onToggle={onReact}
            />
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="ml-auto"
            aria-expanded={expanded}
            aria-controls={commentsId}
            onClick={() => setExpanded((value) => !value)}
          >
            <MessageCircle className="size-4" aria-hidden="true" />
            {expanded
              ? 'Zwiń komentarze'
              : thread.commentCount > 0
                ? `${thread.commentCount} ${pluralPl(thread.commentCount, 'komentarz', 'komentarze', 'komentarzy')}`
                : readOnly || deleted
                  ? 'Brak komentarzy'
                  : 'Skomentuj'}
            <ChevronDown className={cn('size-4 transition-transform', expanded && 'rotate-180')} aria-hidden="true" />
          </Button>
        </div>

        {expanded && (
          <BlogComments
            id={commentsId}
            threadId={thread.id}
            threadTitle={title}
            threadDeleted={deleted}
            userId={userId}
            isOrganizer={isOrganizer}
            readOnly={readOnly}
            refreshKey={refreshKey}
            onCountChange={handleCount}
          />
        )}
      </article>
    </li>
  )
}
