import type { ReactNode } from 'react'
import { ChevronLeftIcon } from 'lucide-react'
import { Link } from 'react-router'

type PageHeaderProps = {
  title: string
  meta?: ReactNode
  actions?: ReactNode
  back?: { to: string; label: string }
}

/** The page's only h1, with an optional back link, a chip row and actions on the right. */
export const PageHeader = ({ title, meta, actions, back }: PageHeaderProps) => (
  <header className="mb-5 flex flex-col gap-3 md:mb-6">
    {back ? (
      <Link
        to={back.to}
        className="inline-flex h-9 w-fit items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeftIcon className="size-4" aria-hidden="true" />
        {back.label}
      </Link>
    ) : null}
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-2">
        <h1 className="text-[22px] leading-tight font-semibold break-words md:text-[26px]">
          {title}
        </h1>
        {meta ? <div className="flex flex-wrap items-center gap-2">{meta}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  </header>
)
