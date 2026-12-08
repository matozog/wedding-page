export const ROUTES = {
  home: '/',
  management: '/management',
  managementGuests: '/management/guests',
  managementExpenses: '/management/expenses',
  managementSeating: '/management/seating',
  managementShopping: '/management/shopping',
  managementAttendance: '/management/attendance',
  // Kalendarz przygotowań (tylko ADMIN wydarzenia).
  managementCalendar: '/management/calendar',
  // Konfiguracja wybranego wydarzenia (ADMIN wydarzenia i super admin).
  managementConfig: '/management/config',
  // Panel super admina - wszystkie wydarzenia. Dostępny także bez wybranego
  // wydarzenia (wejście bezpośrednio pod ten adres).
  events: '/events',
  // Konfiguracja dowolnego wydarzenia z panelu organizatora (super admin).
  eventConfig: '/events/:eventId',
} as const

export const eventConfigPath = (eventId: string) => `/events/${eventId}`
