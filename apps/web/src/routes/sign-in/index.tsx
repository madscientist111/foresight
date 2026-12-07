import { useState } from 'react'
import { useForm } from '@tanstack/react-form'
import { useQueryClient } from '@tanstack/react-query'
import { Navigate, useNavigate, useSearchParams } from 'react-router'
import { ErrorNote } from '@/components/error-note'
import { FullPageSpinner } from '@/components/full-page-spinner'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { isApiError } from '@/lib/api'
import { signIn } from '@/lib/auth'
import { useMe } from '@/lib/session'

// Only a path on this site: "/people?x=1" yes, "//evil.example" or "https://..." no.
const safeNext = (next: string | null) =>
  next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/'

const required =
  (label: string) =>
  ({ value }: { value: string }) =>
    value.trim() ? undefined : `Enter your ${label.toLowerCase()}.`

export const SignInPage = () => {
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const me = useMe()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [failure, setFailure] = useState<unknown>(null)

  const form = useForm({
    defaultValues: { email: '', password: '' },
    onSubmit: async ({ value }) => {
      setFailure(null)
      try {
        await signIn(value.email.trim(), value.password)
        queryClient.clear()
        await navigate(next, { replace: true })
      } catch (error) {
        setFailure(error)
      }
    },
  })

  if (me.data) return <Navigate to={next} replace />
  if (me.isLoading) return <FullPageSpinner />

  const wrongPassword = isApiError(failure) && failure.code === 'invalid_credentials'

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="flex flex-col items-center gap-1 text-center">
          <span className="text-[28px] leading-none font-bold tracking-tight text-primary">
            Foresight
          </span>
          <span className="text-sm text-muted-foreground">
            Policies for every person, on any date
          </span>
        </div>
        <section className="rounded-xl border bg-card p-5 shadow-sm md:p-6">
          <h1 className="mb-5 text-[22px] font-semibold">Sign in</h1>
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              void form.handleSubmit()
            }}
          >
            <FieldGroup>
              <form.Field name="email" validators={{ onSubmit: required('Email') }}>
                {(field) => (
                  <Field data-invalid={field.state.meta.errors.length > 0 ? true : undefined}>
                    <FieldLabel htmlFor="sign-in-email">Email</FieldLabel>
                    <Input
                      id="sign-in-email"
                      type="email"
                      autoComplete="username"
                      className="h-10"
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                      aria-invalid={field.state.meta.errors.length > 0 ? true : undefined}
                    />
                    {field.state.meta.errors.length > 0 ? (
                      <FieldError>{field.state.meta.errors.join(' ')}</FieldError>
                    ) : null}
                  </Field>
                )}
              </form.Field>
              <form.Field name="password" validators={{ onSubmit: required('Password') }}>
                {(field) => (
                  <Field data-invalid={field.state.meta.errors.length > 0 ? true : undefined}>
                    <FieldLabel htmlFor="sign-in-password">Password</FieldLabel>
                    <Input
                      id="sign-in-password"
                      type="password"
                      autoComplete="current-password"
                      className="h-10"
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                      aria-invalid={field.state.meta.errors.length > 0 ? true : undefined}
                    />
                    {field.state.meta.errors.length > 0 ? (
                      <FieldError>{field.state.meta.errors.join(' ')}</FieldError>
                    ) : null}
                  </Field>
                )}
              </form.Field>
              {failure ? (
                wrongPassword ? (
                  <p
                    role="alert"
                    className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2.5 text-sm font-medium text-danger-foreground"
                  >
                    Email or password is wrong.
                  </p>
                ) : (
                  <ErrorNote error={failure} variant="inline" />
                )
              ) : null}
              <form.Subscribe selector={(state) => state.isSubmitting}>
                {(submitting) => (
                  <Button type="submit" className="h-10 w-full" disabled={submitting}>
                    {submitting ? <Spinner /> : null}
                    Sign in
                  </Button>
                )}
              </form.Subscribe>
            </FieldGroup>
          </form>
        </section>
        <p className="text-center text-xs text-muted-foreground">
          Demo: hr@acme.test / foresight-demo
        </p>
      </div>
    </main>
  )
}
