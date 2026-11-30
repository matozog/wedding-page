import { Monitor, Smartphone } from 'lucide-react'
import { useRef, useState } from 'react'
import { PreviewFrame } from '@/components/PreviewFrame'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { themeStyle } from '@/lib/themeColors'
import type { EventPage, EventSectionKey } from '@/types/eventPage'
import { SectionPreview } from './SectionPreview'

// Szerokości podglądu: typowy telefon i laptop.
const DEVICES = [
  { key: 'phone', label: 'Telefon', icon: Smartphone, width: 390 },
  { key: 'desktop', label: 'Komputer', icon: Monitor, width: 1280 },
] as const

type DeviceKey = (typeof DEVICES)[number]['key']

export type SectionPreviewState = {
  section: EventSectionKey
  label: string
  // Strona z niezapisanymi zmianami sekcji.
  page: EventPage
  // Informacja pod tytułem, np. że sekcja jest ukryta.
  notes: string[]
}

type SectionPreviewDialogProps = {
  preview: SectionPreviewState | null
  onClose: () => void
}

// Podgląd edytowanej sekcji w motywie wydarzenia, z przełącznikiem
// telefon / komputer (zapamiętany do zamknięcia konfiguracji).
export function SectionPreviewDialog({ preview, onClose }: SectionPreviewDialogProps) {
  const [device, setDevice] = useState<DeviceKey>('phone')
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const width = DEVICES.find((item) => item.key === device)?.width ?? DEVICES[0].width

  return (
    <Dialog open={preview !== null} onOpenChange={(open) => !open && onClose()}>
      {preview && (
        <DialogContent
          className="flex h-[calc(100svh-2rem)] max-w-6xl flex-col gap-4 p-4 sm:p-6"
          // Okno otwiera przycisk w formularzu (nie DialogTrigger) - fokus
          // wraca na niego ręcznie.
          onOpenAutoFocus={() => {
            returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          }}
          onCloseAutoFocus={(event) => {
            if (!returnFocusRef.current?.isConnected) return
            event.preventDefault()
            returnFocusRef.current.focus()
          }}
        >
          <DialogHeader className="pr-8">
            <DialogTitle>Podgląd: {preview.label}</DialogTitle>
            <DialogDescription>
              Tak sekcja będzie wyglądać po zapisaniu. Niezapisane zmiany z formularza są już widoczne.
            </DialogDescription>
            {preview.notes.map((note) => (
              <p key={note} className="text-sm text-foreground">
                {note}
              </p>
            ))}
          </DialogHeader>

          <div role="group" aria-label="Rozmiar ekranu" className="flex gap-2">
            {DEVICES.map(({ key, label, icon: Icon }) => (
              <Button
                key={key}
                type="button"
                size="sm"
                variant={device === key ? 'default' : 'outline'}
                aria-pressed={device === key}
                onClick={() => setDevice(key)}
              >
                <Icon className="size-4" aria-hidden="true" />
                {label}
              </Button>
            ))}
          </div>

          <div className="min-h-0 flex-1">
            <PreviewFrame
              label={`Podgląd sekcji ${preview.label} (${device === 'phone' ? 'telefon' : 'komputer'})`}
              width={width}
              dataTheme={preview.page.event.theme}
              rootStyle={themeStyle({ key: preview.page.event.theme, colors: preview.page.event.theme_colors })}
            >
              <SectionPreview page={preview.page} section={preview.section} />
            </PreviewFrame>
          </div>
        </DialogContent>
      )}
    </Dialog>
  )
}
