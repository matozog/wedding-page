import { Loader2, Lock, Plus } from 'lucide-react'
import { useRef, useState } from 'react'
import { BlogThreadCard } from '@/components/blog/BlogThreadCard'
import { BlogThreadForm } from '@/components/blog/BlogThreadForm'
import { isAuthor } from '@/components/blog/blogFormat'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ErrorMessage } from '@/components/ui/ErrorMessage'
import { SECTION_IDS } from '@/config/navigation'
import { useBlog } from '@/hooks/useBlog'
import { getErrorCode } from '@/lib/eventApi'
import { describeBlogError, STALE_BLOG_CODE } from '@/lib/blogApi'
import { countPl } from '@/lib/plural'
import type { BlogReactionKind, BlogThread } from '@/types/blog'
import type { SectionHeader } from '@/types/eventPage'
import { SectionHeading } from './SectionHeading'

type BlogSectionProps = {
  eventId: string
  header: SectionHeader
  emptyText: string | null
  userId: string | null
  isOrganizer: boolean
  // Wydarzenie zakończone - blog tylko do podglądu.
  readOnly?: boolean
  // Zmiana (np. nowy pseudonim) odświeża wątki.
  refreshKey?: unknown
}

// Opis w oknie usuwania - co stanie się z komentarzami (baza decyduje tak
// samo: delete_blog_thread).
const deleteDescription = (thread: BlogThread, userId: string | null) => {
  if (thread.deletedAt) {
    return 'Pozostałość po usuniętym wątku zniknie razem ze wszystkimi komentarzami.'
  }

  if (!isAuthor(thread.author, userId)) {
    return thread.commentCount > 0
      ? `„${thread.title}” zniknie dla wszystkich razem z komentarzami (${thread.commentCount}).`
      : `„${thread.title}” zniknie dla wszystkich.`
  }

  return thread.commentCount > 0
    ? `Jeśli inne osoby skomentowały „${thread.title}”, ich komentarze zostaną, a zamiast tytułu i treści pojawi się informacja o usunięciu wątku. Inaczej wątek zniknie całkowicie.`
    : `„${thread.title}” zniknie dla wszystkich.`
}

// Blog na stronie wydarzenia - uczestnicy zakładają wątki, komentują
// i reagują.
export function BlogSection({
  eventId,
  header,
  emptyText,
  userId,
  isOrganizer,
  readOnly = false,
  refreshKey,
}: BlogSectionProps) {
  const blog = useBlog(eventId, refreshKey)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<BlogThread | null>(null)
  const [deleting, setDeleting] = useState<BlogThread | null>(null)
  // wątki z zapisywaną reakcją
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [error, setError] = useState<string | null>(null)
  const [moreError, setMoreError] = useState(false)
  const busyRef = useRef(new Set<string>())
  const { threads } = blog
  // Komentarze rozwiniętych wątków odświeżają się razem z listą.
  const [reloadCount, setReloadCount] = useState(0)

  // Blokada podwójnego kliknięcia osobno dla każdego wątku - reakcja pod
  // innym wątkiem nie czeka na poprzednią (stan React aktualizuje się
  // z opóźnieniem, stąd ref).
  const react = async (threadId: string, kind: BlogReactionKind) => {
    if (busyRef.current.has(threadId)) return
    busyRef.current.add(threadId)
    setPendingIds(new Set(busyRef.current))
    setError(null)

    try {
      await blog.toggleReaction(threadId, kind)
    } catch (err) {
      console.error(err)
      setError(describeBlogError(err, 'Nie udało się zapisać reakcji.'))
    } finally {
      busyRef.current.delete(threadId)
      setPendingIds(new Set(busyRef.current))
    }
  }

  const loadMore = async () => {
    setMoreError(false)
    try {
      await blog.loadMore()
    } catch (err) {
      console.error(err)
      setMoreError(true)
    }
  }

  const retry = () => {
    blog.reload()
    setReloadCount((value) => value + 1)
  }

  return (
    <section id={SECTION_IDS.blog} className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-16 lg:px-8">
      <SectionHeading {...header} />

      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        {readOnly ? (
          <p className="flex items-center justify-center gap-2 text-center text-sm text-muted-foreground" role="note">
            <Lock className="size-4 shrink-0" aria-hidden="true" />
            Wydarzenie zakończone - blog tylko do podglądu.
          </p>
        ) : adding ? (
          <Card className="border-border/80 bg-card/80">
            <CardContent className="pt-6">
              <BlogThreadForm
                autoFocus
                submitLabel="Opublikuj"
                describeError={(err) => describeBlogError(err, 'Nie udało się dodać wątku.')}
                onCancel={() => setAdding(false)}
                onSubmit={async (input) => {
                  await blog.add(input)
                  setAdding(false)
                }}
              />
            </CardContent>
          </Card>
        ) : (
          <div className="flex justify-center">
            <Button type="button" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden="true" />
              Nowy wątek
            </Button>
          </div>
        )}

        {blog.failed && threads.length === 0 ? (
          <div className="flex flex-col items-center gap-4" role="alert">
            <ErrorMessage message="Nie udało się wczytać bloga." />
            <Button type="button" variant="outline" onClick={retry}>
              Spróbuj ponownie
            </Button>
          </div>
        ) : blog.loading ? (
          <div className="flex items-center justify-center gap-2 py-6 text-muted-foreground" role="status">
            <Loader2 className="size-5 animate-spin" aria-hidden="true" />
            Wczytywanie wątków…
          </div>
        ) : threads.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{emptyText ?? 'Nie ma jeszcze żadnego wątku.'}</p>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {countPl(threads.length, 'wątek', 'wątki', 'wątków')}
              {blog.hasMore && ' (są starsze)'}
            </p>

            {blog.failed && (
              <div className="flex flex-wrap items-center gap-3" role="alert">
                <div className="min-w-0 flex-1">
                  <ErrorMessage message="Nie udało się odświeżyć bloga - może być nieaktualny." />
                </div>
                <Button type="button" variant="outline" size="sm" onClick={retry}>
                  Spróbuj ponownie
                </Button>
              </div>
            )}

            {error && (
              <div role="alert">
                <ErrorMessage message={error} />
              </div>
            )}

            <ul className="flex flex-col gap-4">
              {threads.map((thread) => (
                <BlogThreadCard
                  key={thread.id}
                  thread={thread}
                  userId={userId}
                  isOrganizer={isOrganizer}
                  readOnly={readOnly}
                  pending={pendingIds.has(thread.id)}
                  refreshKey={`${String(refreshKey)}:${reloadCount}`}
                  onReact={(kind) => void react(thread.id, kind)}
                  onEdit={() => setEditing(thread)}
                  onDelete={() => setDeleting(thread)}
                  onCommentCount={blog.setCommentCount}
                />
              ))}
            </ul>

            {blog.hasMore && (
              <div className="flex flex-col items-center gap-3 pt-2">
                {moreError && <ErrorMessage message="Nie udało się wczytać starszych wątków." />}
                <Button type="button" variant="outline" disabled={blog.loadingMore} onClick={() => void loadMore()}>
                  {blog.loadingMore ? 'Wczytywanie…' : 'Pokaż starsze wątki'}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-h-[calc(100svh-2rem)] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edytuj wątek</DialogTitle>
            <DialogDescription>Zmiany zobaczą wszyscy uczestnicy, a przy wątku pojawi się data edycji.</DialogDescription>
          </DialogHeader>
          {editing && (
            <BlogThreadForm
              key={editing.id}
              className="mt-4"
              thread={editing}
              submitLabel="Zapisz"
              describeError={(err) =>
                getErrorCode(err) === STALE_BLOG_CODE
                  ? 'Ktoś zmienił ten wątek w międzyczasie (albo go usunął). Blog jest już odświeżony - zamknij okno i otwórz edycję ponownie.'
                  : describeBlogError(err, 'Nie udało się zapisać wątku.')
              }
              onCancel={() => setEditing(null)}
              onSubmit={async (input) => {
                await blog.update(editing, input)
                setEditing(null)
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        title="Usunąć wątek?"
        description={deleting ? deleteDescription(deleting, userId) : ''}
        confirmLabel="Usuń"
        destructive
        errorMessage="Nie udało się usunąć wątku. Odśwież stronę i spróbuj ponownie."
        onOpenChange={(open) => !open && setDeleting(null)}
        onConfirm={async () => {
          if (deleting) await blog.remove(deleting)
        }}
      />
    </section>
  )
}
