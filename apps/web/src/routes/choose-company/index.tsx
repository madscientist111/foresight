import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { BuildingIcon } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { EmptyState } from '@/components/empty-state'
import { ErrorNote } from '@/components/error-note'
import { LoadingBlock } from '@/components/loading-block'
import { Button } from '@/components/ui/button'
import { switchCompany } from '@/lib/auth'
import { useCompanies } from '@/lib/session'

/** Signed in, but the session has no company: pick one. */
export const ChooseCompanyPage = () => {
  const companies = useCompanies()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [failure, setFailure] = useState<unknown>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const choose = async (id: string) => {
    setFailure(null)
    setBusyId(id)
    try {
      await switchCompany(id)
      queryClient.clear()
      await navigate('/', { replace: true })
    } catch (error) {
      setFailure(error)
      setBusyId(null)
    }
  }

  const body = () => {
    if (companies.isLoading) return <LoadingBlock rows={2} />
    if (companies.error) {
      return (
        <div className="flex flex-col gap-3">
          <ErrorNote error={companies.error} onRetry={() => void companies.refetch()} />
          <Button asChild variant="outline" className="h-10">
            <Link to="/sign-in">Sign in again</Link>
          </Button>
        </div>
      )
    }
    const options = companies.data ?? []
    if (options.length === 0) {
      return (
        <EmptyState
          title="No companies yet"
          description="Your login is not a member of any company. Ask an HR admin to add you."
        />
      )
    }
    return (
      <ul className="flex flex-col gap-2">
        {options.map((company) => (
          <li key={company.id}>
            <Button
              type="button"
              variant="outline"
              className="h-12 w-full justify-start bg-card text-base"
              disabled={busyId !== null}
              onClick={() => void choose(company.id)}
            >
              <BuildingIcon aria-hidden="true" />
              {company.name}
            </Button>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <div className="flex w-full max-w-sm flex-col gap-4">
        <h1 className="text-[22px] font-semibold">Pick a company</h1>
        {failure ? <ErrorNote error={failure} variant="inline" /> : null}
        {body()}
      </div>
    </main>
  )
}
