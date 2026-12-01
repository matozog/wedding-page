import { createContext, useContext } from 'react'
import { buildCompanions, type Companions, type Guest } from '@/types/guest'

// Pary (osoba towarzysząca - gość) bieżącej listy: oznaczenia w tabeli i
// kartach, wybór w formularzu. guests - cała lista (formularz wybiera z niej
// gościa, któremu ktoś towarzyszy).
export type CompanionsValue = Companions<Guest> & { guests: readonly Guest[] }

export const buildCompanionsValue = (guests: readonly Guest[]): CompanionsValue => ({
  ...buildCompanions(guests),
  guests,
})

export const CompanionsContext = createContext<CompanionsValue>(buildCompanionsValue([]))

export const useCompanions = () => useContext(CompanionsContext)

// Szybkie dodanie osoby towarzyszącej - tylko gość bez pary.
export const useCanAddCompanion = (guest: Pick<Guest, 'id'>) => !useCompanions().partnerOf(guest.id)
