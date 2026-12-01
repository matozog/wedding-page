import { useId, useRef } from 'react'
import { useForm } from 'react-hook-form'
import { FormField } from '@/components/expenses/formField'
import { fieldAria, textareaClass } from '@/components/expenses/formFieldProps'
import { Button } from '@/components/ui/button'
import { ErrorMessage } from '@/components/ui/ErrorMessage'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { BLOG_LIMITS, type BlogThread, type BlogThreadInput } from '@/types/blog'

type FormValues = {
  title: string
  body: string
}

type BlogThreadFormProps = {
  // Edycja istniejącego wątku; brak - nowy wątek.
  thread?: BlogThread
  submitLabel: string
  // Rzuca błąd z komunikatem dla użytkownika.
  onSubmit: (input: BlogThreadInput) => Promise<void>
  describeError: (err: unknown) => string
  onCancel?: () => void
  autoFocus?: boolean
  className?: string
}

// Formularz wątku bloga - nowy wątek i edycja.
export function BlogThreadForm({
  thread,
  submitLabel,
  onSubmit,
  describeError,
  onCancel,
  autoFocus = false,
  className,
}: BlogThreadFormProps) {
  const id = useId()
  const busyRef = useRef(false)
  // Walidacja dopiero przy wysłaniu (potem na bieżąco) - jak w liście
  // zakupów: "Anuluj" nie przesuwa przycisków przez błąd po utracie fokusu.
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: { title: thread?.title ?? '', body: thread?.body ?? '' },
    mode: 'onSubmit',
    reValidateMode: 'onChange',
  })

  const submit = handleSubmit(async (values) => {
    if (busyRef.current) return
    busyRef.current = true

    try {
      await onSubmit({ title: values.title.trim(), body: values.body.trim() })
    } catch (err) {
      console.error(err)
      setError('root', { message: describeError(err) })
    } finally {
      busyRef.current = false
    }
  })

  const titleId = `${id}-title`
  const bodyId = `${id}-body`

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className={cn('flex flex-col gap-4', className)}>
      <FormField id={titleId} label="Tytuł" error={errors.title?.message}>
        <Input
          id={titleId}
          type="text"
          autoComplete="off"
          autoFocus={autoFocus}
          className="aria-invalid:border-destructive"
          {...fieldAria(titleId, errors.title?.message)}
          {...register('title', {
            validate: (value) => value.trim() !== '' || 'Wpisz tytuł.',
            maxLength: { value: BLOG_LIMITS.title, message: `Maksymalnie ${BLOG_LIMITS.title} znaków.` },
          })}
        />
      </FormField>

      <FormField id={bodyId} label="Treść" error={errors.body?.message}>
        <textarea
          id={bodyId}
          rows={5}
          className={textareaClass}
          {...fieldAria(bodyId, errors.body?.message)}
          {...register('body', {
            validate: (value) => value.trim() !== '' || 'Wpisz treść.',
            maxLength: { value: BLOG_LIMITS.body, message: `Maksymalnie ${BLOG_LIMITS.body} znaków.` },
          })}
        />
      </FormField>

      {errors.root?.message && (
        <div role="alert">
          <ErrorMessage message={errors.root.message} />
        </div>
      )}

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        {onCancel && (
          <Button type="button" variant="outline" disabled={isSubmitting} onClick={onCancel}>
            Anuluj
          </Button>
        )}
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Zapisywanie…' : submitLabel}
        </Button>
      </div>
    </form>
  )
}
