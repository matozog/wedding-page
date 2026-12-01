import type { Database } from './database'

// Blog (sekcja "blog") - wątki uczestników, komentarze i reakcje.

export type BlogReactionKind = Database['public']['Enums']['blog_reaction']

// Liczniki reakcji wpisu i reakcje zalogowanej osoby.
export type BlogReactions = {
  heart: number
  up: number
  down: number
  mine: BlogReactionKind[]
}

export const NO_REACTIONS: BlogReactions = { heart: 0, up: 0, down: 0, mine: [] }

export type BlogPerson = {
  id: string
  // null - osoba bez nazwy albo profil niewidoczny (np. opuściła wydarzenie)
  displayName: string | null
}

export type BlogThread = {
  id: string
  // null - wątek usunięty przez autora (zostały komentarze innych osób)
  title: string | null
  body: string | null
  createdAt: string
  // Ostatnia zmiana tytułu / treści (= createdAt, dopóki nie edytowano).
  // Także wersja do wykrywania równoczesnej edycji.
  updatedAt: string
  deletedAt: string | null
  // null - konto autora zostało usunięte
  author: BlogPerson | null
  commentCount: number
  reactions: BlogReactions
}

export type BlogComment = {
  id: string
  threadId: string
  body: string
  createdAt: string
  updatedAt: string
  author: BlogPerson | null
  reactions: BlogReactions
}

export type BlogThreadInput = {
  title: string
  body: string
}

// Takie same jak w bazie (20261201100100_blog).
export const BLOG_LIMITS = {
  title: 150,
  body: 5000,
  comment: 2000,
} as const

// Wątki pobierane naraz ("Pokaż starsze").
export const BLOG_PAGE_SIZE = 20
