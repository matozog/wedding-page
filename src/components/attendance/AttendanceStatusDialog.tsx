import { CircleCheck } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

type AttendanceStatusDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  guestName: string | null
  // Wydarzenie zakończone - potwierdzenia nie można już zmienić.
  closed: boolean
  // Rzuca błąd przy niepowodzeniu (pokazywany w oknie potwierdzenia).
  onWithdraw: () => Promise<void>
}

// Szczegóły potwierdzonej obecności (po kliknięciu plakietki w nagłówku)
// i wycofanie potwierdzenia.
export function AttendanceStatusDialog({ open, onOpenChange, guestName, closed, onWithdraw }: AttendanceStatusDialogProps) {
  const [confirmOpen, setConfirmOpen] = useState(false)

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CircleCheck className="size-5 text-emerald-600" aria-hidden="true" />
              Twoja obecność jest potwierdzona
            </DialogTitle>
            <DialogDescription>
              {guestName ? (
                <>
                  Organizatorzy potwierdzili Cię jako <span className="font-medium text-foreground">{guestName}</span>.
                  Do zobaczenia!
                </>
              ) : (
                'Organizatorzy potwierdzili Twoją obecność. Do zobaczenia!'
              )}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {closed
              ? 'Wydarzenie jest zakończone - potwierdzenia nie można już zmienić.'
              : 'Zmiana planów? Możesz wycofać potwierdzenie - organizatorzy zobaczą to w panelu.'}
          </p>
          <DialogFooter>
            {!closed && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  onOpenChange(false)
                  setConfirmOpen(true)
                }}
              >
                Wycofaj potwierdzenie
              </Button>
            )}
            <Button type="button" onClick={() => onOpenChange(false)}>
              Zamknij
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Wycofać potwierdzenie obecności?"
        description="Organizatorzy zobaczą, że wycofujesz potwierdzenie. Jeśli zmienisz zdanie, możesz potwierdzić obecność ponownie."
        confirmLabel="Wycofaj"
        destructive
        errorMessage="Nie udało się wycofać potwierdzenia. Spróbuj ponownie."
        onConfirm={onWithdraw}
      />
    </>
  )
}
