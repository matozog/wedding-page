import { Loader2, Pencil, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ErrorMessage } from '@/components/ui/ErrorMessage'
import { useBlogComments } from '@/hooks/useBlogComments'
import { getErrorCode } from '@/lib/eventApi'
import { describeBlogError, STALE_BLOG_CODE } from '@/lib/blogApi'
import type { BlogComment } from '@/types/blog'
import { BlogCommentForm } from './BlogCommentForm'
import { BlogReactions } from './BlogReactions'
import { formatBlogDate, isAuthor, isEdited, personName } from './blogFormat'

type BlogCommentsProps = {
  id: string
  threadId: string
  threadTitle: string
  // Wątek usunięty przez autora - komentarze zostają, nowych nie ma.
  threadDeleted: boolean
  userId: string | null
  isOrganizer: boolean
  readOnly: boolean
  refreshKey?: unknown
  // Liczba wczytanych komentarzy - licznik przy wątku.
  onCountChange: (count: number) => void
}

// Rozwinięte komentarze wątku: lista (od najstarszych), reakcje, edycja
// i usuwanie, formularz nowego komentarza.
export function BlogComments({
  id,
  threadId,
  threadTitle,
  threadDeleted,
  userId,
  isOrganizer,
  readOnly,
  refreshKey,
  onCountChange,
}: BlogCommentsProps) {
  const list = useBlogComments(threadId, refreshKey)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<BlogComment | null>(null)
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busyRef = useRef(false)
  const { comments, loaded } = list

  useEffect(() => {
    if (loaded) onCountChange(comments.length)
  }, [loaded, comments.length, onCountChange])

  const run = useCallback(async (commentId: string, action: () => Promise<void>, fallback: string) => {
    if (busyRef.current) return
    busyRef.current = true
    setPendingId(commentId)
    setError(null)

    try {
      await action()
    } catch (err) {
      console.error(err)
      setError(describeBlogError(err, fallback))
    } finally {
      busyRef.current = false
      setPendingId(null)
    }
  }, [])

  const canWrite = !readOnly && !threadDeleted

  return (
    <div id={id} className="mt-4 flex flex-col gap-4 border-t pt-4">
      {list.failed && comments.length === 0 ? (
        <div className="flex flex-col items-start gap-3" role="alert">
          <ErrorMessage message="Nie udało się wczytać komentarzy." />
          <Button type="button" size="sm" variant="outline" onClick={list.reload}>
            Spróbuj ponownie
          </Button>
        </div>
      ) : list.loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Wczytywanie komentarzy…
        </div>
      ) : comments.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nie ma jeszcze komentarzy.</p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label={`Komentarze: ${threadTitle}`}>
          {comments.map((comment) => {
            const mine = isAuthor(comment.author, userId)
            const canDelete = !readOnly && (mine || isOrganizer)
            const pending = pendingId === comment.id
            const editing = editingId === comment.id

            return (
              <li key={comment.id} className="rounded-lg bg-muted/50 p-3">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{personName(comment.author, userId)}</span>
                  <time dateTime={comment.createdAt}>{formatBlogDate(comment.createdAt)}</time>
                  {isEdited(comment) && (
                    <span>
                      · edytowano <time dateTime={comment.updatedAt}>{formatBlogDate(comment.updatedAt)}</time>
                    </span>
                  )}
                </div>

                {editing ? (
                  <BlogCommentForm
                    className="mt-2"
                    autoFocus
                    initialBody={comment.body}
                    label="Edytuj komentarz"
                    submitLabel="Zapisz"
                    describeError={(err) =>
                      getErrorCode(err) === STALE_BLOG_CODE
                        ? 'Ktoś zmienił ten komentarz w międzyczasie (albo go usunął). Komentarze są już odświeżone.'
                        : describeBlogError(err, 'Nie udało się zapisać komentarza.')
                    }
                    onCancel={() => setEditingId(null)}
                    onSubmit={async (body) => {
                      await list.update(comment, body)
                      setEditingId(null)
                    }}
                  />
                ) : (
                  <p className="mt-1 whitespace-pre-line break-words text-sm text-foreground">{comment.body}</p>
                )}

                {!editing && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <BlogReactions
                      size="xs"
                      reactions={comment.reactions}
                      targetLabel={`komentarz ${personName(comment.author, userId)}`}
                      readOnly={readOnly}
                      pending={pending}
                      onToggle={(kind) =>
                        void run(comment.id, () => list.toggleReaction(comment, kind), 'Nie udało się zapisać reakcji.')
                      }
                    />
                    {(mine && !readOnly) || canDelete ? (
                      <div className="ml-auto flex items-center gap-1">
                        {mine && !readOnly && (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="size-7"
                            disabled={pending}
                            onClick={() => setEditingId(comment.id)}
                            aria-label="Edytuj komentarz"
                            title="Edytuj"
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                        )}
                        {canDelete && (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="size-7 text-destructive hover:text-destructive"
                            disabled={pending}
                            onClick={() => setDeleting(comment)}
                            aria-label="Usuń komentarz"
                            title="Usuń"
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    ) : null}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {list.failed && comments.length > 0 && (
        <div role="alert">
          <ErrorMessage message="Nie udało się odświeżyć komentarzy - mogą być nieaktualne." />
        </div>
      )}

      {error && (
        <div role="alert">
          <ErrorMessage message={error} />
        </div>
      )}

      {canWrite ? (
        <BlogCommentForm
          label={`Nowy komentarz: ${threadTitle}`}
          submitLabel="Dodaj komentarz"
          describeError={(err) => describeBlogError(err, 'Nie udało się dodać komentarza.')}
          onSubmit={list.add}
        />
      ) : threadDeleted && !readOnly ? (
        <p className="text-xs text-muted-foreground">Wątek został usunięty - nie można dodawać komentarzy.</p>
      ) : null}

      <ConfirmDialog
        open={deleting !== null}
        title="Usunąć komentarz?"
        description={
          deleting && !isAuthor(deleting.author, userId)
            ? `Komentarz osoby ${personName(deleting.author, userId)} zniknie dla wszystkich.`
            : 'Komentarz zniknie dla wszystkich.'
        }
        confirmLabel="Usuń"
        destructive
        errorMessage="Nie udało się usunąć komentarza. Odśwież stronę i spróbuj ponownie."
        onOpenChange={(open) => !open && setDeleting(null)}
        onConfirm={async () => {
          if (deleting) await list.remove(deleting.id)
        }}
      />
    </div>
  )
}
