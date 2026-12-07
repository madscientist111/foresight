import { createAuthClient } from 'better-auth/react'
import { organizationClient } from 'better-auth/client/plugins'
import { makeApiError } from './api'

// The better-auth client; its default base path `/api/auth` on the page origin is the API's.
export const authClient = createAuthClient({ plugins: [organizationClient()] })

type AuthFailure = { code?: string | undefined; message?: string | undefined; status: number }

// better-auth answers `{ data, error }`; turn an error into the same shape the fetch wrapper
// throws, so ErrorNote and the forms handle both alike.
const toApiError = (error: AuthFailure) =>
  makeApiError({
    title: error.message ?? 'Sign-in failed',
    status: error.status,
    code:
      error.code === 'INVALID_EMAIL_OR_PASSWORD'
        ? 'invalid_credentials'
        : (error.code?.toLowerCase() ?? `http_${error.status}`),
    requestId: null,
  })

export const signIn = async (email: string, password: string) => {
  const { error } = await authClient.signIn.email({ email, password })
  if (error) throw toApiError(error)
}

export const signOut = async () => {
  const { error } = await authClient.signOut()
  if (error) throw toApiError(error)
}

export type CompanyOption = { id: string; name: string }

export const listCompanies = async (): Promise<CompanyOption[]> => {
  const { data, error } = await authClient.organization.list()
  if (error) throw toApiError(error)
  return (data ?? []).map((org) => ({ id: org.id, name: org.name }))
}

export const switchCompany = async (organizationId: string) => {
  const { error } = await authClient.organization.setActive({ organizationId })
  if (error) throw toApiError(error)
}
