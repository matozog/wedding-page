import type { ReactNode } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { countPl, pluralPl } from '@/lib/plural'
import { cn } from '@/lib/utils'
import {
  AGE_GROUP_OPTIONS,
  ATTENDANCE_OPTIONS,
  GUEST_EMAIL_PATTERN,
  GUEST_LIMITS,
  groupInviterValue,
  guestDisplayName,
  companionInviterValue,
  type GuestGroup,
} from '@/types/guest'
import { useCompanions } from './companionsContext'
import { NEW_GROUP_VALUE, type GuestFormLayout, type GuestFormValues } from './guestFormModel'
import { useInviterOptions } from './inviterOptionsContext'

// -----------------------------------------------------------------------------
// Pola
// -----------------------------------------------------------------------------
type FieldProps = {
  form: UseFormReturn<GuestFormValues>
  idPrefix: string
  layout: GuestFormLayout
}

type FieldShellProps = {
  id: string
  label: string
  error?: string
  layout: GuestFormLayout
  className?: string
  children: ReactNode
}

// W wierszu tabeli etykieta jest tylko dla czytników ekranu (nagłówek
// kolumny pełni jej rolę wizualnie).
function FieldShell({ id, label, error, layout, className, children }: FieldShellProps) {
  return (
    <div className={cn('flex min-w-0 flex-col', layout === 'stacked' && 'gap-1.5', className)}>
      <label htmlFor={id} className={layout === 'row' ? 'sr-only' : 'text-sm font-medium'}>
        {label}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className="mt-1 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

const fieldA11y = (id: string, error?: string) => ({
  id,
  'aria-invalid': error ? true : undefined,
  'aria-describedby': error ? `${id}-error` : undefined,
})

const inputSize = (layout: GuestFormLayout) => (layout === 'row' ? 'h-9' : undefined)

export function FirstNameField({ form, idPrefix, layout }: FieldProps) {
  const id = `${idPrefix}-first-name`
  const error = form.formState.errors.first_name?.message

  return (
    <FieldShell id={id} label="Imię" error={error} layout={layout}>
      <Input
        {...fieldA11y(id, error)}
        className={cn(inputSize(layout), error && 'border-destructive')}
        autoComplete="off"
        {...form.register('first_name', {
          maxLength: { value: GUEST_LIMITS.name, message: `Maksymalnie ${GUEST_LIMITS.name} znaków.` },
          validate: (value, values) =>
            values.is_plus_one || value.trim() !== '' || 'Podaj imię (lub zaznacz osobę towarzyszącą).',
        })}
      />
    </FieldShell>
  )
}

export function LastNameField({ form, idPrefix, layout }: FieldProps) {
  const id = `${idPrefix}-last-name`
  const error = form.formState.errors.last_name?.message

  return (
    <FieldShell id={id} label="Nazwisko" error={error} layout={layout}>
      <Input
        {...fieldA11y(id, error)}
        className={cn(inputSize(layout), error && 'border-destructive')}
        autoComplete="off"
        {...form.register('last_name', {
          maxLength: { value: GUEST_LIMITS.name, message: `Maksymalnie ${GUEST_LIMITS.name} znaków.` },
        })}
      />
    </FieldShell>
  )
}

export function AddressField({
  form,
  idPrefix,
  layout,
  groupAddress,
}: FieldProps & { groupAddress: string | null }) {
  const id = `${idPrefix}-address`
  const error = form.formState.errors.address?.message

  return (
    <FieldShell id={id} label="Adres" error={error} layout={layout}>
      <Input
        {...fieldA11y(id, error)}
        className={cn(inputSize(layout), error && 'border-destructive')}
        placeholder={groupAddress ? `Adres grupy: ${groupAddress}` : undefined}
        autoComplete="off"
        {...form.register('address', {
          maxLength: { value: GUEST_LIMITS.address, message: `Maksymalnie ${GUEST_LIMITS.address} znaków.` },
        })}
      />
      {layout === 'stacked' && groupAddress && (
        <p className="text-xs text-muted-foreground">Puste pole = adres grupy.</p>
      )}
    </FieldShell>
  )
}

export function PhoneField({ form, idPrefix, layout }: FieldProps) {
  const id = `${idPrefix}-phone`
  const error = form.formState.errors.phone?.message

  return (
    <FieldShell id={id} label="Telefon" error={error} layout={layout}>
      <Input
        {...fieldA11y(id, error)}
        type="tel"
        inputMode="tel"
        className={cn(inputSize(layout), error && 'border-destructive')}
        autoComplete="off"
        {...form.register('phone', {
          maxLength: { value: GUEST_LIMITS.phone, message: `Maksymalnie ${GUEST_LIMITS.phone} znaków.` },
          pattern: { value: /^[0-9+()\-\s]*$/, message: 'Dozwolone cyfry, spacje i znaki + ( ) -' },
        })}
      />
    </FieldShell>
  )
}

// E-mail - pod przyszłe zaproszenia i przypomnienia. W tabeli nie ma
// własnej kolumny, edytuje się go w drugim wierszu edycji / w panelu.
export function EmailField({ form, idPrefix, layout }: FieldProps) {
  const id = `${idPrefix}-email`
  const error = form.formState.errors.email?.message

  return (
    <FieldShell id={id} label="E-mail" error={error} layout="stacked" className={layout === 'row' ? 'w-64' : undefined}>
      <Input
        {...fieldA11y(id, error)}
        type="email"
        inputMode="email"
        className={cn(inputSize(layout), error && 'border-destructive')}
        autoComplete="off"
        spellCheck={false}
        {...form.register('email', {
          maxLength: { value: GUEST_LIMITS.email, message: `Maksymalnie ${GUEST_LIMITS.email} znaków.` },
          validate: (value) =>
            value.trim() === '' || GUEST_EMAIL_PATTERN.test(value.trim()) || 'Podaj poprawny adres e-mail.',
        })}
      />
    </FieldShell>
  )
}

// Wybór "od kogo" - osoby oznaczone jako zapraszające (bez edytowanej
// osoby) i "Wspólny".
export function InviterField({ form, idPrefix, layout, guestId }: FieldProps & { guestId: string | null }) {
  const id = `${idPrefix}-inviter`
  const inviters = useInviterOptions()

  return (
    <FieldShell id={id} label="Od kogo" layout={layout}>
      <NativeSelect id={id} className={inputSize(layout)} {...form.register('inviter')}>
        <option value="">—</option>
        {inviters.options
          .filter(({ value }) => value !== guestId)
          .map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
      </NativeSelect>
    </FieldShell>
  )
}

// Oznaczenie osoby, od której mogą być inni goście. Odznaczenie osoby z
// przypisanymi gośćmi zdejmuje im "od kogo" (robi to baza) - uprzedzamy.
export function InviterFlagField({ form, idPrefix, guestId }: FieldProps & { guestId: string | null }) {
  const id = `${idPrefix}-is-inviter`
  const inviters = useInviterOptions()
  const invitedCount = guestId ? inviters.countOf(guestId) : 0
  const losing = invitedCount > 0 && !form.watch('is_inviter')

  return (
    <div className="flex flex-col gap-1 self-end py-2">
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="checkbox"
          className="size-4 rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-describedby={losing ? `${id}-warning` : undefined}
          {...form.register('is_inviter')}
        />
        <label htmlFor={id} className="text-sm">
          Osoba zapraszająca
        </label>
      </div>
      {losing && (
        <p id={`${id}-warning`} className="text-xs text-destructive">
          Po zapisie {countPl(invitedCount, 'osoba', 'osoby', 'osób')}{' '}
          {pluralPl(invitedCount, 'straci', 'stracą', 'straci')} przypisanie „od kogo”.
        </p>
      )}
    </div>
  )
}

export function AttendanceField({ form, idPrefix, layout }: FieldProps) {
  const id = `${idPrefix}-attendance`

  return (
    <FieldShell id={id} label="Obecność" layout={layout}>
      <NativeSelect id={id} className={inputSize(layout)} {...form.register('attendance')}>
        {ATTENDANCE_OPTIONS.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </NativeSelect>
    </FieldShell>
  )
}

export function AgeGroupField({ form, idPrefix, layout }: FieldProps) {
  const id = `${idPrefix}-age-group`

  return (
    <FieldShell id={id} label="Wiek" layout="stacked" className={layout === 'row' ? 'w-36' : undefined}>
      <NativeSelect id={id} className={inputSize(layout)} {...form.register('age_group')}>
        {AGE_GROUP_OPTIONS.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </NativeSelect>
    </FieldShell>
  )
}

export function PlusOneField({ form, idPrefix }: FieldProps) {
  const id = `${idPrefix}-plus-one`

  return (
    <div className="flex items-center gap-2 self-end py-2">
      <input
        id={id}
        type="checkbox"
        className="size-4 rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        {...form.register('is_plus_one', { deps: ['first_name'] })}
      />
      <label htmlFor={id} className="text-sm">
        Osoba towarzysząca
      </label>
    </div>
  )
}

const companionCollator = new Intl.Collator('pl', { sensitivity: 'base' })

// "Towarzyszy osobie" - wiąże osobę towarzyszącą z gościem (pary przy
// stołach). Do wyboru goście bez osoby towarzyszącej, którzy sami nie są
// osobą towarzyszącą. Gość, który ma już swoją osobę towarzyszącą, nie może
// zostać czyjąś (bez łańcuchów - pilnuje tego też baza).
export function CompanionField({
  form,
  idPrefix,
  layout,
  guestId,
}: FieldProps & { guestId: string | null }) {
  const id = `${idPrefix}-companion-of`
  const { guests, companionOf } = useCompanions()
  const ownCompanion = guestId ? companionOf(guestId) : null
  const current = form.watch('companion_of')

  if (ownCompanion) {
    return (
      <FieldShell id={id} label="Towarzyszy osobie" layout="stacked" className={layout === 'row' ? 'w-56' : undefined}>
        <p id={id} className="py-2 text-sm text-muted-foreground">
          Ma osobę towarzyszącą: {guestDisplayName(ownCompanion)}
        </p>
      </FieldShell>
    )
  }

  const options = guests
    .filter(
      (guest) =>
        guest.id !== guestId &&
        !guest.companion_of_guest_id &&
        (guest.id === current || !companionOf(guest.id) || companionOf(guest.id)?.id === guestId)
    )
    .map((guest) => ({ value: guest.id, label: guestDisplayName(guest) }))
    .sort((a, b) => companionCollator.compare(a.label, b.label))

  // Wybrana osoba podpowiada resztę: osoba towarzysząca, ta sama grupa i
  // "od kogo" (gdy jeszcze puste).
  const registration = form.register('companion_of', {
    onChange: (event: { target: { value: string } }) => {
      const main = guests.find((guest) => guest.id === event.target.value)
      if (!main) return
      form.setValue('is_plus_one', true, { shouldDirty: true })
      // Imię nie jest już wymagane - zdejmuje ewentualny błąd "Podaj imię".
      if (form.formState.errors.first_name) void form.trigger('first_name')
      if (!form.getValues('group_id') && main.group_id) {
        form.setValue('group_id', main.group_id, { shouldDirty: true })
      }
      if (!form.getValues('inviter')) {
        const inviter = companionInviterValue(main)
        if (inviter && inviter !== guestId) form.setValue('inviter', inviter, { shouldDirty: true })
      }
    },
  })

  return (
    <FieldShell id={id} label="Towarzyszy osobie" layout="stacked" className={layout === 'row' ? 'w-56' : undefined}>
      <NativeSelect id={id} className={inputSize(layout)} {...registration}>
        <option value="">—</option>
        {options.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </NativeSelect>
    </FieldShell>
  )
}

export function GroupField({
  form,
  idPrefix,
  layout,
  groups,
  showLabel = layout === 'stacked',
}: FieldProps & { groups: readonly GuestGroup[]; showLabel?: boolean }) {
  const id = `${idPrefix}-group`
  const newNameId = `${idPrefix}-new-group`
  const isNew = form.watch('group_id') === NEW_GROUP_VALUE
  const newNameError = form.formState.errors.new_group_name?.message

  // Gość w grupie przejmuje jej domyślne "od kogo", jeśli nie wybrano innego.
  const groupRegistration = form.register('group_id', {
    onChange: (event: { target: { value: string } }) => {
      const group = groups.find((item) => item.id === event.target.value)
      const groupInviter = group ? groupInviterValue(group) : ''
      if (groupInviter && !form.getValues('inviter')) {
        form.setValue('inviter', groupInviter, { shouldDirty: true })
      }
    },
  })

  return (
    <div className={cn('flex min-w-0 gap-2', layout === 'stacked' ? 'flex-col' : 'flex-wrap items-end')}>
      <FieldShell
        id={id}
        label="Grupa"
        layout={showLabel ? 'stacked' : 'row'}
        className={layout === 'row' ? 'w-48' : undefined}
      >
        <NativeSelect id={id} className={inputSize(layout)} {...groupRegistration}>
          <option value="">Bez grupy</option>
          {groups.map((group) => (
            <option key={group.id} value={group.id}>
              {group.name}
            </option>
          ))}
          <option value={NEW_GROUP_VALUE}>+ Nowa grupa…</option>
        </NativeSelect>
      </FieldShell>
      {isNew && (
        <FieldShell
          id={newNameId}
          label="Nazwa nowej grupy"
          error={newNameError}
          layout={showLabel ? 'stacked' : 'row'}
          className={layout === 'row' ? 'w-48' : undefined}
        >
          <Input
            {...fieldA11y(newNameId, newNameError)}
            className={cn(inputSize(layout), newNameError && 'border-destructive')}
            placeholder="np. Kowalscy"
            autoComplete="off"
            {...form.register('new_group_name', {
              validate: (value, values) =>
                values.group_id !== NEW_GROUP_VALUE ||
                (value.trim() !== '' && value.trim().length <= GUEST_LIMITS.groupName) ||
                'Podaj nazwę grupy.',
            })}
          />
        </FieldShell>
      )}
    </div>
  )
}

// Potrzeby gościa - nocleg i transport (np. dla organizacji hotelu i busa).
function FlagField({
  form,
  idPrefix,
  name,
  label,
}: FieldProps & { name: 'needs_accommodation' | 'needs_transport'; label: string }) {
  const id = `${idPrefix}-${name}`

  return (
    <div className="flex items-center gap-2 self-end py-2">
      <input
        id={id}
        type="checkbox"
        className="size-4 rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        {...form.register(name)}
      />
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
    </div>
  )
}

export const AccommodationField = (props: FieldProps) => (
  <FlagField {...props} name="needs_accommodation" label="Nocleg" />
)

export const TransportField = (props: FieldProps) => (
  <FlagField {...props} name="needs_transport" label="Transport" />
)

// Notatki - dowolne informacje o gościu (dieta, alergie, uwagi dla sali...).
export function NotesField({ form, idPrefix, layout }: FieldProps) {
  const id = `${idPrefix}-notes`
  const error = form.formState.errors.notes?.message

  return (
    <FieldShell
      id={id}
      label="Notatki"
      error={error}
      layout="stacked"
      className={layout === 'row' ? 'min-w-64 flex-1' : undefined}
    >
      <textarea
        {...fieldA11y(id, error)}
        rows={layout === 'row' ? 1 : 3}
        placeholder="np. dieta, alergie, uwagi"
        className={cn(
          'flex w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          layout === 'row' && 'min-h-9 py-1.5',
          error && 'border-destructive'
        )}
        {...form.register('notes', {
          maxLength: { value: GUEST_LIMITS.notes, message: `Maksymalnie ${GUEST_LIMITS.notes} znaków.` },
        })}
      />
    </FieldShell>
  )
}
