import type {
  BlogComment,
  BlogPerson,
  BlogReactionKind,
  BlogReactions,
  BlogThread,
  BlogThreadInput,
} from '../types/blog'
import { NO_REACTIONS } from '../types/blog'
import type { TablesInsert } from '../types/database'
import { getErrorCode, getErrorMessage } from './eventApi'
import { supabase } from './supabase'

// Blog. Odczyt - członkowie wydarzenia (RPC get_blog_threads /
// get_blog_comments z licznikami reakcji). Wątki: dodawanie i edycja
// bezpośrednio na tabeli, usuwanie przez RPC (baza wybiera: usunięcie albo
// ukrycie treści, gdy pod wątkiem są komentarze innych osób). Komentarze:
// dodawanie, edycja i usuwanie na tabeli. Reakcje: RPC.
// Zapis bez uprawnień nie zwraca błędu, tylko 0 wierszy.

// Kod błędu: wpis zmienił się w międzyczasie (albo brak uprawnień).
export const STALE_BLOG_CODE = 'STALE_BLOG'

const staleError = () =>
  Object.assign(new Error('Wpis zmienił się w międzyczasie albo nie masz już do niego dostępu.'), {
    code: STALE_BLOG_CODE,
  })

// Komunikat dla użytkownika - z bazy dla znanych błędów (limity, usunięty
// wątek, zakończone wydarzenie), inaczej ogólny.
export const describeBlogError = (err: unknown, fallback: string) => {
  const code = getErrorCode(err)

  if (code === STALE_BLOG_CODE || code === 'PT400' || code === 'PT403' || code === 'PT404') {
    return getErrorMessage(err) ?? fallback
  }

  // RLS odrzuciło zapis - sekcję wyłączono albo wydarzenie zakończono po
  // wczytaniu strony.
  if (code === '42501') {
    return 'Nie można teraz pisać na blogu - sekcja jest wyłączona albo wydarzenie zakończone. Odśwież stronę.'
  }

  // Ta sama reakcja zapisana równolegle (np. w drugiej karcie).
  if (code === '23505') {
    return 'Reakcja zmieniła się w międzyczasie - widok jest już odświeżony.'
  }

  return fallback
}

// --- odczyt (RPC) -----------------------------------------------------------

type ReactionsJson = { heart: number; up: number; down: number; mine: BlogReactionKind[] }

type ThreadJson = {
  id: string
  title: string | null
  body: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
  created_by: string | null
  author_name: string | null
  comment_count: number
  reactions: ReactionsJson
}

type CommentJson = {
  id: string
  thread_id: string
  body: string
  created_at: string
  updated_at: string
  created_by: string | null
  author_name: string | null
  reactions: ReactionsJson
}

const toPerson = (id: string | null, displayName: string | null | undefined): BlogPerson | null =>
  id ? { id, displayName: displayName ?? null } : null

const toReactions = (json: ReactionsJson | null | undefined): BlogReactions =>
  json ? { heart: json.heart, up: json.up, down: json.down, mine: json.mine ?? [] } : NO_REACTIONS

const fromThreadJson = (row: ThreadJson): BlogThread => ({
  id: row.id,
  title: row.title,
  body: row.body,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at,
  author: toPerson(row.created_by, row.author_name),
  commentCount: row.comment_count,
  reactions: toReactions(row.reactions),
})

const fromCommentJson = (row: CommentJson): BlogComment => ({
  id: row.id,
  threadId: row.thread_id,
  body: row.body,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  author: toPerson(row.created_by, row.author_name),
  reactions: toReactions(row.reactions),
})

// Kursor następnej strony - ostatni otrzymany wątek.
export type BlogCursor = { createdAt: string; id: string }

// Wątki od najnowszych; before - starsze od podanego (następna strona).
export const fetchBlogThreads = async (
  eventId: string,
  limit: number,
  before?: BlogCursor
): Promise<BlogThread[]> => {
  const { data, error } = await supabase.rpc('get_blog_threads', {
    p_event_id: eventId,
    p_limit: limit,
    ...(before && { p_before_created_at: before.createdAt, p_before_id: before.id }),
  })

  if (error) {
    throw error
  }

  return ((data ?? []) as unknown as ThreadJson[]).map(fromThreadJson)
}

export const fetchBlogComments = async (threadId: string): Promise<BlogComment[]> => {
  const { data, error } = await supabase.rpc('get_blog_comments', { p_thread_id: threadId })

  if (error) {
    throw error
  }

  return ((data ?? []) as unknown as CommentJson[]).map(fromCommentJson)
}

// --- wątki --------------------------------------------------------------------

const THREAD_FIELDS =
  'id, title, body, created_at, updated_at, deleted_at, created_by, ' +
  'author:profiles!event_blog_threads_created_by_fkey(display_name)'

type ThreadRow = {
  id: string
  title: string | null
  body: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
  created_by: string | null
  author: { display_name: string | null } | null
}

// Zapis zwraca sam wątek - liczniki uzupełnia wywołujący.
const fromThreadRow = (
  row: ThreadRow,
  { commentCount, reactions }: Pick<BlogThread, 'commentCount' | 'reactions'>
): BlogThread => ({
  id: row.id,
  title: row.title,
  body: row.body,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at,
  author: toPerson(row.created_by, row.author?.display_name),
  commentCount,
  reactions,
})

export const addBlogThread = async (eventId: string, input: BlogThreadInput): Promise<BlogThread> => {
  const { data, error } = await supabase
    .from('event_blog_threads')
    .insert({ event_id: eventId, title: input.title, body: input.body })
    .select(THREAD_FIELDS)
    .overrideTypes<ThreadRow[], { merge: false }>()

  if (error) {
    throw error
  }

  const row = data[0]

  if (!row) {
    throw staleError()
  }

  return fromThreadRow(row, { commentCount: 0, reactions: NO_REACTIONS })
}

// thread.updatedAt - wersja, którą edytował użytkownik. Gdy ktoś zmienił
// wątek w międzyczasie, zapis nie przejdzie (STALE_BLOG_CODE).
export const updateBlogThread = async (thread: BlogThread, input: BlogThreadInput): Promise<BlogThread> => {
  const { data, error } = await supabase
    .from('event_blog_threads')
    .update({ title: input.title, body: input.body })
    .eq('id', thread.id)
    .eq('updated_at', thread.updatedAt)
    .select(THREAD_FIELDS)
    .overrideTypes<ThreadRow[], { merge: false }>()

  if (error) {
    throw error
  }

  const row = data[0]

  if (!row) {
    throw staleError()
  }

  return fromThreadRow(row, { commentCount: thread.commentCount, reactions: thread.reactions })
}

// 'deleted' - wątek zniknął z komentarzami; 'hidden' - treść usunięta,
// komentarze innych osób zostały.
export type BlogThreadDeleteResult = 'deleted' | 'hidden'

export const deleteBlogThread = async (threadId: string): Promise<BlogThreadDeleteResult> => {
  const { data, error } = await supabase.rpc('delete_blog_thread', { p_thread_id: threadId })

  if (error) {
    throw error
  }

  return data === 'hidden' ? 'hidden' : 'deleted'
}

// --- komentarze ---------------------------------------------------------------

const COMMENT_FIELDS =
  'id, thread_id, body, created_at, updated_at, created_by, ' +
  'author:profiles!event_blog_comments_created_by_fkey(display_name)'

type CommentRow = {
  id: string
  thread_id: string
  body: string
  created_at: string
  updated_at: string
  created_by: string | null
  author: { display_name: string | null } | null
}

const fromCommentRow = (row: CommentRow, reactions: BlogReactions): BlogComment => ({
  id: row.id,
  threadId: row.thread_id,
  body: row.body,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  author: toPerson(row.created_by, row.author?.display_name),
  reactions,
})

export const addBlogComment = async (threadId: string, body: string): Promise<BlogComment> => {
  const { data, error } = await supabase
    .from('event_blog_comments')
    // event_id ustawia trigger z wątku (klient nie ma prawa do tej kolumny),
    // typ wygenerowany z bazy wymaga go, bo kolumna jest NOT NULL bez default.
    .insert({ thread_id: threadId, body } as TablesInsert<'event_blog_comments'>)
    .select(COMMENT_FIELDS)
    .overrideTypes<CommentRow[], { merge: false }>()

  if (error) {
    throw error
  }

  const row = data[0]

  if (!row) {
    throw staleError()
  }

  return fromCommentRow(row, NO_REACTIONS)
}

export const updateBlogComment = async (comment: BlogComment, body: string): Promise<BlogComment> => {
  const { data, error } = await supabase
    .from('event_blog_comments')
    .update({ body })
    .eq('id', comment.id)
    .eq('updated_at', comment.updatedAt)
    .select(COMMENT_FIELDS)
    .overrideTypes<CommentRow[], { merge: false }>()

  if (error) {
    throw error
  }

  const row = data[0]

  if (!row) {
    throw staleError()
  }

  return fromCommentRow(row, comment.reactions)
}

export const deleteBlogComment = async (commentId: string) => {
  const { data, error } = await supabase.from('event_blog_comments').delete().eq('id', commentId).select('id')

  if (error) {
    throw error
  }

  if (data.length === 0) {
    throw staleError()
  }
}

// --- reakcje ------------------------------------------------------------------

// Dodaje albo cofa reakcję (łapka w górę zastępuje łapkę w dół i odwrotnie).
// Zwraca nowe liczniki wpisu.
export const toggleBlogReaction = async (
  target: { threadId: string } | { commentId: string },
  kind: BlogReactionKind
): Promise<BlogReactions> => {
  const { data, error } = await supabase.rpc('toggle_blog_reaction', {
    p_thread_id: 'threadId' in target ? target.threadId : (null as unknown as string),
    p_comment_id: 'commentId' in target ? target.commentId : (null as unknown as string),
    p_kind: kind,
  })

  if (error) {
    throw error
  }

  return toReactions(data as unknown as ReactionsJson)
}
