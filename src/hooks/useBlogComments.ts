import { useCallback, useEffect, useState } from 'react'
import {
  addBlogComment,
  deleteBlogComment,
  fetchBlogComments,
  toggleBlogReaction,
  updateBlogComment,
} from '../lib/blogApi'
import type { BlogComment, BlogReactionKind } from '../types/blog'

type State = {
  threadId: string | null
  comments: BlogComment[]
  loaded: boolean
  failed: boolean
}

const EMPTY: State = { threadId: null, comments: [], loaded: false, failed: false }

// Komentarze jednego wątku - pobierane dopiero po rozwinięciu (threadId
// null - zwinięte). refreshKey - zmiana wymusza pobranie (np. odświeżenie
// listy wątków). Akcje rzucają błędy - komunikat pokazuje wywołujący.
export function useBlogComments(threadId: string | null, refreshKey?: unknown) {
  const [state, setState] = useState<State>(EMPTY)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!threadId) return
    let cancelled = false

    fetchBlogComments(threadId)
      .then((comments) => {
        if (!cancelled) setState({ threadId, comments, loaded: true, failed: false })
      })
      .catch((err: unknown) => {
        console.error('Blog comments error:', err)
        if (!cancelled) {
          setState((current) =>
            current.threadId === threadId ? { ...current, failed: true } : { ...EMPTY, threadId, failed: true }
          )
        }
      })

    return () => {
      cancelled = true
    }
  }, [threadId, attempt, refreshKey])

  const reload = useCallback(() => setAttempt((value) => value + 1), [])

  // Powrót do karty - komentarze innych osób (jak lista wątków).
  useEffect(() => {
    if (!threadId) return

    const onVisibility = () => {
      if (document.visibilityState === 'visible') reload()
    }

    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [threadId, reload])

  const current = state.threadId === threadId ? state : EMPTY

  const replace = useCallback((comment: BlogComment) => {
    setState((s) => ({ ...s, comments: s.comments.map((existing) => (existing.id === comment.id ? comment : existing)) }))
  }, [])

  const withReloadOnError = useCallback(
    async <T,>(action: () => Promise<T>): Promise<T> => {
      try {
        return await action()
      } catch (err) {
        reload()
        throw err
      }
    },
    [reload]
  )

  const add = useCallback(
    async (body: string) => {
      const id = threadId
      if (!id) return

      const comment = await addBlogComment(id, body)
      setState((s) => (s.threadId === id ? { ...s, comments: [...s.comments, comment] } : s))
    },
    [threadId]
  )

  const update = useCallback(
    (comment: BlogComment, body: string) =>
      withReloadOnError(async () => replace(await updateBlogComment(comment, body))),
    [replace, withReloadOnError]
  )

  const remove = useCallback(
    (commentId: string) =>
      withReloadOnError(async () => {
        await deleteBlogComment(commentId)
        setState((s) => ({ ...s, comments: s.comments.filter((comment) => comment.id !== commentId) }))
      }),
    [withReloadOnError]
  )

  const toggleReaction = useCallback(
    (comment: BlogComment, kind: BlogReactionKind) =>
      withReloadOnError(async () => {
        const reactions = await toggleBlogReaction({ commentId: comment.id }, kind)
        setState((s) => ({
          ...s,
          comments: s.comments.map((existing) => (existing.id === comment.id ? { ...existing, reactions } : existing)),
        }))
      }),
    [withReloadOnError]
  )

  return {
    comments: current.comments,
    loaded: current.loaded,
    loading: Boolean(threadId) && !current.loaded && !current.failed,
    failed: current.failed,
    reload,
    add,
    update,
    remove,
    toggleReaction,
  }
}
