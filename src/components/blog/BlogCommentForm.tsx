import { useId, useRef } from 'react'
import { useForm } from 'react-hook-form'
import { fieldAria, textareaClass } from '@/components/expenses/formFieldProps'
import { Button } from '@/components/ui/button'
import { ErrorMessage } from '@/components/ui/ErrorMessage'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { BLOG_LIMITS } from '@/types/blog'

type FormValues = {
  body: string
}

type BlogCommentFormProps = {
  // Edycja - dotychczasowa treść; brak - nowy komentarz.
  initialBody?: string
  label: string
  submitLabel: string
  // Rzuca błąd z komunikatem dla użytkownika.
  onSubmit: (body: string) => Promise<void>
  describeError: (err: unknown) => string
  onCancel?: () => void
  autoFocus?: boolean
  className?: string
}

// Formularz komentarza - nowy komentarz pod wątkiem i edycja.
export function BlogCommentForm({
  initialBody,
  label,
  submitLabel,
  onSubmit,
  describeError,
  onCancel,
  autoFocus = false,
  className,
}: BlogCommentFormProps) {
  const id = useId()
  const busyRef = useRef(false)
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: { body: initialBody ?? '' },
    mode: 'onSubmit',
    reValidateMode: 'onChange',
  })

  const submit = handleSubmit(async (values) => {
    if (busyRef.current) return
    busyRef.current = true

    try {
      await onSubmit(values.body.trim())
      if (initialBody === undefined) reset({ body: '' })
    } catch (err) {
      console.error(err)
      setError('root', { message: describeError(err) })
    } finally {
      busyRef.current = false
    }
  })

  const bodyId = `${id}-body`
  const error = errors.body?.message

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className={cn('flex flex-col gap-2', className)}>
      <Label htmlFor={bodyId} className="sr-only">
        {label}
      </Label>
      <textarea
        id={bodyId}
        rows={2}
        placeholder={initialBody === undefined ? 'Napisz komentarz…' : undefined}
        autoFocus={autoFocus}
        className={textareaClass}
        {...fieldAria(bodyId, error)}
        {...register('body', {
          validate: (value) => value.trim() !== '' || 'Wpisz treść komentarza.',
          maxLength: { value: BLOG_LIMITS.comment, message: `Maksymalnie ${BLOG_LIMITS.comment} znaków.` },
        })}
      />
      {error && (
        <p id={`${bodyId}-error`} className="text-xs text-destructive">
          {error}
        </p>
      )}

      {errors.root?.message && (
        <div role="alert">
          <ErrorMessage message={errors.root.message} />
        </div>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onCancel && (
          <Button type="button" size="sm" variant="outline" disabled={isSubmitting} onClick={onCancel}>
            Anuluj
          </Button>
        )}
        <Button type="submit" size="sm" disabled={isSubmitting}>
          {isSubmitting ? 'Zapisywanie…' : submitLabel}
        </Button>
      </div>
    </form>
  )
}
