import { useCallback, useEffect, useRef, useState } from 'react'
import {
  addBlogThread,
  deleteBlogThread,
  fetchBlogThreads,
  toggleBlogReaction,
  updateBlogThread,
} from '../lib/blogApi'
import {
  BLOG_PAGE_SIZE,
  NO_REACTIONS,
  type BlogReactionKind,
  type BlogThread,
  type BlogThreadInput,
} from '../types/blog'

type State = {
  eventId: string | null
  threads: BlogThread[]
  // są starsze wątki do pobrania
  hasMore: boolean
  loaded: boolean
  failed: boolean
}

const EMPTY: State = { eventId: null, threads: [], hasMore: false, loaded: false, failed: false }

// Najwięcej wątków w jednym zapytaniu (limit get_blog_threads).
const MAX_PAGE = 50

// Wątki od najnowszych, aż do `count` (odświeżenie zachowuje doczytane
// strony). Pobieramy jeden więcej - hasMore tylko wtedy, gdy baza naprawdę
// ma starsze (przy równo `count` wątkach przycisk się nie pokazuje).
const fetchUpTo = async (eventId: string, count: number) => {
  const threads: BlogThread[] = []
  const wanted = count + 1

  for (;;) {
    const limit = Math.min(MAX_PAGE, wanted - threads.length)
    const last = threads.at(-1)
    const page = await fetchBlogThreads(eventId, limit, last && { createdAt: last.createdAt, id: last.id })
    threads.push(...page)

    if (page.length < limit || threads.length >= wanted) {
      return { threads: threads.slice(0, count), hasMore: threads.length > count }
    }
  }
}

// Blog wydarzenia (strona). eventId null - nie pobieramy (sekcja wyłączona).
// Bez realtime - wątki odświeżają się po zmianach i po powrocie do karty.
// refreshKey - zmiana wymusza pobranie (np. nowy pseudonim przy własnych
// wpisach). Akcje rzucają błędy - komunikat pokazuje wywołujący.
export function useBlog(eventId: string | null, refreshKey?: unknown) {
  const [state, setState] = useState<State>(EMPTY)
  const [attempt, setAttempt] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  // Ile wątków pobierać przy odświeżeniu (pierwsza strona + doczytane)
  // i dla którego wydarzenia ta liczba jest.
  const countRef = useRef(BLOG_PAGE_SIZE)
  const countEventRef = useRef<string | null>(null)

  useEffect(() => {
    if (!eventId) return
    let cancelled = false

    // Inne wydarzenie - od pierwszej strony (przed pobraniem, nie po nim).
    if (countEventRef.current !== eventId) {
      countEventRef.current = eventId
      countRef.current = BLOG_PAGE_SIZE
    }

    fetchUpTo(eventId, Math.max(BLOG_PAGE_SIZE, countRef.current))
      .then(({ threads, hasMore }) => {
        if (!cancelled) setState({ eventId, threads, hasMore, loaded: true, failed: false })
      })
      .catch((err: unknown) => {
        console.error('Blog error:', err)
        if (!cancelled) {
          setState((current) =>
            current.eventId === eventId ? { ...current, failed: true } : { ...EMPTY, eventId, failed: true }
          )
        }
      })

    return () => {
      cancelled = true
    }
  }, [eventId, attempt, refreshKey])

  const reload = useCallback(() => setAttempt((value) => value + 1), [])

  // Powrót do karty - zmiany innych osób.
  useEffect(() => {
    if (!eventId) return

    const onVisibility = () => {
      if (document.visibilityState === 'visible') reload()
    }

    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [eventId, reload])

  const current = state.eventId === eventId ? state : EMPTY

  const patchThread = useCallback((threadId: string, patch: (thread: BlogThread) => BlogThread) => {
    setState((s) => ({ ...s, threads: s.threads.map((thread) => (thread.id === threadId ? patch(thread) : thread)) }))
  }, [])

  // Zmiana nieudana z powodu cudzej zmiany - lista od razu się odświeża.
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

  const loadMore = useCallback(async () => {
    const id = eventId
    const last = current.threads.at(-1)
    if (!id || !last || loadingMore) return

    setLoadingMore(true)
    try {
      // jeden więcej - czy są jeszcze starsze
      const fetched = await fetchBlogThreads(id, BLOG_PAGE_SIZE + 1, { createdAt: last.createdAt, id: last.id })
      const page = fetched.slice(0, BLOG_PAGE_SIZE)
      setState((s) => {
        if (s.eventId !== id) return s
        const known = new Set(s.threads.map((thread) => thread.id))
        const threads = [...s.threads, ...page.filter((thread) => !known.has(thread.id))]
        countRef.current = threads.length
        return { ...s, threads, hasMore: fetched.length > BLOG_PAGE_SIZE }
      })
    } finally {
      setLoadingMore(false)
    }
  }, [eventId, current.threads, loadingMore])

  const add = useCallback(
    async (input: BlogThreadInput) => {
      const id = eventId
      if (!id) return

      const thread = await addBlogThread(id, input)
      setState((s) => (s.eventId === id ? { ...s, threads: [thread, ...s.threads] } : s))
      countRef.current += 1
      // Odświeżenie trwające w chwili dodawania przyniosłoby listę bez
      // nowego wątku - nowe pobranie anuluje je i jest ostatnim słowem.
      reload()
    },
    [eventId, reload]
  )

  const update = useCallback(
    (thread: BlogThread, input: BlogThreadInput) =>
      withReloadOnError(async () => {
        const saved = await updateBlogThread(thread, input)
        patchThread(thread.id, (existing) => ({ ...saved, commentCount: existing.commentCount, reactions: existing.reactions }))
      }),
    [patchThread, withReloadOnError]
  )

  // Wynik z bazy: wątek zniknął albo została po nim informacja i komentarze.
  const remove = useCallback(
    (thread: BlogThread) =>
      withReloadOnError(async () => {
        const result = await deleteBlogThread(thread.id)

        if (result === 'deleted') {
          setState((s) => ({ ...s, threads: s.threads.filter((existing) => existing.id !== thread.id) }))
        } else {
          patchThread(thread.id, (existing) => ({
            ...existing,
            title: null,
            body: null,
            deletedAt: existing.deletedAt ?? new Date().toISOString(),
            reactions: NO_REACTIONS,
          }))
        }

        return result
      }),
    [patchThread, withReloadOnError]
  )

  const toggleReaction = useCallback(
    (threadId: string, kind: BlogReactionKind) =>
      withReloadOnError(async () => {
        const reactions = await toggleBlogReaction({ threadId }, kind)
        patchThread(threadId, (thread) => ({ ...thread, reactions }))
      }),
    [patchThread, withReloadOnError]
  )

  // Komentarze wczytane pod wątkiem - aktualny licznik. Usunięty wątek
  // znika z bazy razem z ostatnim cudzym komentarzem - wtedy odświeżamy.
  const setCommentCount = useCallback(
    (threadId: string, count: number) => {
      const thread = current.threads.find((existing) => existing.id === threadId)
      if (!thread || thread.commentCount === count) return

      patchThread(threadId, (existing) => ({ ...existing, commentCount: count }))
      if (thread.deletedAt && count < thread.commentCount) reload()
    },
    [current.threads, patchThread, reload]
  )

  return {
    threads: current.threads,
    hasMore: current.hasMore,
    loaded: current.loaded,
    loading: Boolean(eventId) && !current.loaded && !current.failed,
    failed: current.failed,
    loadingMore,
    reload,
    loadMore,
    add,
    update,
    remove,
    toggleReaction,
    setCommentCount,
  }
}
