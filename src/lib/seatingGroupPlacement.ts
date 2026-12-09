import { neighbourSeats, tableGeometry } from '@/lib/seatingGeometry'
import type { SeatingTable } from '@/types/seating'

// Kolejne wolne krzesła przy stole dla grupy (rodziny), zaczynając od
// wskazanego. Każde następne krzesło to wolny sąsiad poprzedniego (pary
// stojące obok siebie na liście siedzą obok siebie), a gdy sąsiadów brak -
// najbliższe wolne krzesło. Zajęte krzesła są pomijane, nikt nie jest
// przesadzany.
export const groupSeatOrder = (
  table: Pick<SeatingTable, 'shape' | 'capacity' | 'seat_config'>,
  startSeat: number,
  occupied: ReadonlySet<number>,
  count: number
): number[] => {
  const { seats } = tableGeometry(table.shape, table.capacity, table.seat_config)
  const position = new Map(seats.map((seat) => [seat.number, seat]))
  const free = new Set(seats.map((seat) => seat.number).filter((number) => !occupied.has(number)))
  if (free.size === 0 || count <= 0) return []

  const nearestFree = (from: number) => {
    const origin = position.get(from)
    let best: number | null = null
    let bestDistance = Infinity
    for (const number of free) {
      const seat = position.get(number)
      if (!origin || !seat) continue
      const distance = Math.hypot(seat.x - origin.x, seat.y - origin.y)
      if (distance < bestDistance || (distance === bestDistance && best !== null && number < best)) {
        best = number
        bestDistance = distance
      }
    }
    return best
  }

  const order: number[] = []
  let current: number | null = free.has(startSeat) ? startSeat : nearestFree(startSeat)
  while (current !== null && order.length < count) {
    order.push(current)
    free.delete(current)
    const last: number = current
    current = neighbourSeats(table, last).find((number) => free.has(number)) ?? nearestFree(last)
  }
  return order
}
