import { UserCheck } from 'lucide-react'
import { Link } from 'react-router'
import { ROUTES } from '@/lib/routes'
import type { Guest } from '@/types/guest'

// Gość sam potwierdził obecność i ma przypisane konto - odpięcie
// w Zarządzanie → Potwierdzenia.
export function LinkedAccountMark({ guest }: { guest: Pick<Guest, 'user_id'> }) {
  if (!guest.user_id) return null

  return (
    <Link
      to={ROUTES.managementAttendance}
      className="inline-flex items-center gap-1 rounded-sm text-xs text-emerald-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-emerald-400"
      title="Gość potwierdził obecność na stronie - przypisanie i odpięcie w zakładce Potwierdzenia"
    >
      <UserCheck className="size-3.5" aria-hidden="true" />
      potwierdził(a) na stronie
    </Link>
  )
}
