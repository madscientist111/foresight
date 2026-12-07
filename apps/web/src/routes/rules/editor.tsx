import { useMemo, useRef, useState, type ReactNode } from 'react'
import {
  RuleDetailSchema,
  RuleFieldListSchema,
  RuleWriteResponseSchema,
  WorkLocationPageSchema,
  type RuleDetail,
  type RuleDraft,
  type RuleField,
  type RulePreviewBody,
} from '@foresight/contracts'
import { useForm, useStore } from '@tanstack/react-form'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeftIcon } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router'
import { ChangeChip } from '@/components/change-chip'
import { Chip } from '@/components/chip'
import { DateField } from '@/components/date-field'
import { ErrorNote } from '@/components/error-note'
import { LoadingBlock } from '@/components/loading-block'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { formatDate, formatRange } from '@/lib/format'
import { useLookups, type Lookups } from '@/lib/lookups'
import { queryKeys } from '@/lib/query-keys'
import { useToday } from '@/lib/session'
import { versionLabel } from '@/lib/vocabulary'
import {
  baseVersion,
  doubledCategory,
  draftOf,
  emptyRule,
  lastDayError,
  missingText,
  priorityError,
  ruleToForm,
} from './draft'
import { EndRuleDialog } from './end-rule-dialog'
import { GroupsEditor } from './groups-editor'
import { ImpactDialog } from './impact-dialog'
import { PolicyPicker } from './policy-picker'
import { PreviewPanel } from './preview-panel'
import { useRulePreview } from './use-rule-preview'

// U4 / U5: HR writes or edits a rule as chips, sees live what it would do, confirms on a screen
// that says "N people affected", and watches the update finish.

const PRIORITY_ID = 'rule-priority'
const ALL_LOCATIONS = { includeArchived: 'true', limit: 500 } as const
const BASE_COUNTRIES = ['US', 'GB', 'DE']

const Card = ({ title, children }: { title: string; children: ReactNode }) => (
  <section
    aria-label={title}
    className="flex min-w-0 flex-col gap-3.5 rounded-xl border bg-card p-4 md:p-5"
  >
    <h2 className="text-base font-semibold">{title}</h2>
    {children}
  </section>
)

/** "Version 1 · live since 1 Jan 2020", "Version 2 · ended 6 Dec 2026", "Version 3 · starts ...". */
const versionText = (
  version: { version: number; validFrom: string; validTo: string | null },
  today: string,
) => {
  const label = versionLabel(version.version)
  if (version.validFrom > today) return `${label} · starts ${formatDate(version.validFrom)}`
  if (version.validTo === null || version.validTo > today) {
    return `${label} · live since ${formatDate(version.validFrom)}`
  }
  return `${label} · ${formatRange(version.validFrom, version.validTo)}`
}

const categoryIdsOf = (policyIds: string[], lookups: Lookups) => [
  ...new Set(
    policyIds.flatMap((id) => {
      const policy = lookups.policies.get(id)
      return policy ? [policy.categoryId] : []
    }),
  ),
]

type EditorProps = {
  rule: RuleDetail | null
  today: string
  lookups: Lookups
  fields: RuleField[]
  countries: string[]
  reloadRule: () => Promise<RuleDetail | undefined>
}

const RuleEditor = ({ rule, today, lookups, fields, countries, reloadRule }: EditorProps) => {
  const navigate = useNavigate()
  // Built once: new defaults on every render would make the form reset itself in a loop.
  const [initial] = useState(() => (rule ? ruleToForm(rule, today) : emptyRule(today)))
  const form = useForm({ defaultValues: initial })
  const values = useStore(form.store, (state) => state.values)
  const isDirty = useStore(form.store, (state) => state.isDirty)

  // `latestVersion` as loaded is what the next save sends as `expectedVersion`.
  const [currentRule, setCurrentRule] = useState(rule)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [endOpen, setEndOpen] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const focusPriority = useRef(false)

  const ruleId = rule?.id
  const draft = useMemo(() => draftOf(values, lookups), [values, lookups])
  const body = useMemo<RulePreviewBody | null>(
    () => (draft ? (ruleId ? { ruleId, draft } : { draft }) : null),
    [draft, ruleId],
  )
  const { preview, refresh, previewedBody } = useRulePreview(body)
  const previewedDraft: RuleDraft | null =
    previewedBody && 'draft' in previewedBody ? previewedBody.draft : null

  const save = (fingerprint: string) => {
    if (!previewedDraft) return Promise.reject(new Error('No preview to confirm'))
    return currentRule
      ? api.post(
          `/rules/${currentRule.id}/versions`,
          { draft: previewedDraft, fingerprint, expectedVersion: currentRule.latestVersion },
          RuleWriteResponseSchema,
        )
      : api.post('/rules', { draft: previewedDraft, fingerprint }, RuleWriteResponseSchema)
  }

  const reload = async (keepChanges: boolean) => {
    const fresh = await reloadRule()
    if (!fresh) return
    setCurrentRule(fresh)
    if (!keepChanges) form.reset(ruleToForm(fresh, today))
  }

  const base = currentRule ? baseVersion(currentRule.versions, today) : undefined
  const categoryIds = categoryIdsOf(values.policyIds, lookups)
  const doubled = doubledCategory(values.policyIds, lookups)
  const canCheck = draft !== null && preview.isCurrent && !preview.isFetching
  const ruleName = values.name.trim() || 'New rule'

  const discard = () => (isDirty ? setDiscardOpen(true) : void navigate('/rules'))

  return (
    <form
      noValidate
      aria-label="Rule"
      onSubmit={(event) => {
        event.preventDefault()
        if (canCheck) setConfirmOpen(true)
      }}
    >
      <header className="mb-5 flex flex-col gap-3 md:mb-6">
        <Link
          to="/rules"
          className="inline-flex h-9 w-fit items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeftIcon className="size-4" aria-hidden="true" />
          Rules
        </Link>
        {categoryIds.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2" data-testid="rule-categories">
            {categoryIds.map((id) => (
              <Chip key={id} size="sm">
                {lookups.categories.get(id)?.name ?? 'A category'}
              </Chip>
            ))}
          </div>
        ) : null}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-2">
            <form.Field name="name">
              {(field) => (
                <h1 className="min-w-0">
                  <label htmlFor="rule-name" className="sr-only">
                    Rule name
                  </label>
                  <input
                    id="rule-name"
                    autoComplete="off"
                    placeholder="Name this rule"
                    maxLength={200}
                    value={field.state.value}
                    onChange={(event) => field.handleChange(event.target.value)}
                    onBlur={field.handleBlur}
                    aria-invalid={
                      field.state.meta.isTouched && field.state.value.trim() === ''
                        ? true
                        : undefined
                    }
                    className="w-full min-w-0 rounded-lg border border-transparent bg-transparent px-2 py-1 text-[22px] leading-tight font-semibold outline-none placeholder:text-muted-foreground hover:border-input focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-danger md:-ml-2 md:text-[26px]"
                  />
                </h1>
              )}
            </form.Field>
            <div className="flex flex-wrap items-center gap-2" data-testid="rule-versions">
              {currentRule ? (
                currentRule.versions
                  .toSorted((a, b) => a.validFrom.localeCompare(b.validFrom))
                  .map((version) => (
                    <Chip
                      key={version.id}
                      shape="square"
                      size="sm"
                      tone={version.id === base?.id ? 'success' : 'neutral'}
                    >
                      {versionText(version, today)}
                    </Chip>
                  ))
              ) : (
                <Chip shape="square" size="sm" tone="info">
                  New rule · draft
                </Chip>
              )}
              {currentRule && isDirty ? (
                <Chip shape="square" size="sm" tone="info">
                  New version · draft
                </Chip>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {currentRule && currentRule.status !== 'ended' ? (
              <Button
                type="button"
                variant="outline"
                className="h-10 md:h-9"
                onClick={() => setEndOpen(true)}
              >
                End rule
              </Button>
            ) : null}
            <Button type="button" variant="ghost" className="h-10 md:h-9" onClick={discard}>
              Discard
            </Button>
            <Button type="submit" className="h-10 md:h-9" disabled={!canCheck}>
              Check the impact
            </Button>
          </div>
        </div>
      </header>

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[999_1_640px] flex-col gap-5">
          <Card title="Gives">
            <form.Field name="policyIds">
              {(field) => (
                <PolicyPicker
                  value={field.state.value}
                  onChange={field.handleChange}
                  lookups={lookups}
                  invalid={doubled !== null}
                />
              )}
            </form.Field>
            {doubled ? (
              <p role="alert" className="text-[13px] text-danger-foreground">
                {`A person can have only one ${doubled} policy. Pick one.`}
              </p>
            ) : null}
          </Card>

          <form.Field name="groups">
            {(field) => (
              <GroupsEditor
                groups={field.state.value}
                onChange={field.handleChange}
                fields={fields}
                lookups={lookups}
                countries={countries}
              />
            )}
          </form.Field>

          <Card title="When">
            <div className="grid min-w-0 gap-4 md:grid-cols-2">
              <form.Field name="validFrom">
                {(field) => (
                  <DateField
                    id="rule-from"
                    label="From"
                    required
                    value={field.state.value}
                    onChange={field.handleChange}
                    error={field.state.value ? undefined : 'Pick the first day.'}
                  />
                )}
              </form.Field>
              <form.Field name="lastDay">
                {(field) => (
                  <div className="flex min-w-0 flex-col gap-1">
                    <DateField
                      id="rule-until"
                      label="Until (last day)"
                      value={field.state.value}
                      onChange={field.handleChange}
                      min={values.validFrom || undefined}
                      description="No end date"
                      error={lastDayError(values) ?? undefined}
                    />
                    {field.state.value ? (
                      <Button
                        type="button"
                        variant="link"
                        className="h-8 w-fit px-0"
                        onClick={() => field.handleChange('')}
                      >
                        Clear the end date
                      </Button>
                    ) : null}
                  </div>
                )}
              </form.Field>
              <form.Field name="priority">
                {(field) => {
                  const error = priorityError(field.state.value)
                  return (
                    <Field data-invalid={error ? true : undefined} className="min-w-0">
                      <FieldLabel htmlFor={PRIORITY_ID}>Priority</FieldLabel>
                      <Input
                        id={PRIORITY_ID}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        step={1}
                        placeholder="None"
                        className="h-10 w-full max-w-40 md:h-9"
                        value={field.state.value}
                        aria-invalid={error ? true : undefined}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                      <FieldDescription>
                        Only breaks ties between rules that match the same person; lower number
                        wins.
                      </FieldDescription>
                      {error ? <FieldError>{error}</FieldError> : null}
                    </Field>
                  )
                }}
              </form.Field>
            </div>
          </Card>
        </div>

        <aside className="flex min-w-0 flex-[1_1_340px] flex-col md:sticky md:top-4">
          <PreviewPanel
            missing={draft === null ? missingText(values) : null}
            data={preview.data}
            isFetching={preview.isFetching}
            error={preview.error}
            onRetry={preview.refetch}
            lookups={lookups}
          />
        </aside>
      </div>

      <ImpactDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Check the impact"
        chips={
          <>
            <Chip tone="info">{ruleName}</Chip>
            {base ? (
              <ChangeChip from={[versionLabel(base.version)]} to={['New version']} />
            ) : (
              <Chip>New rule</Chip>
            )}
            {previewedDraft ? (
              <Chip shape="square">{`from ${formatDate(previewedDraft.validFrom)}`}</Chip>
            ) : null}
          </>
        }
        preview={preview}
        save={save}
        lookups={lookups}
        onStale={refresh}
        onVersionConflict={
          currentRule
            ? {
                reload: () => void reload(false),
                keepChanges: () => void reload(true),
              }
            : undefined
        }
        onSetPriority={() => {
          focusPriority.current = true
          setConfirmOpen(false)
        }}
        focusOnClose={() => {
          if (!focusPriority.current) return false
          focusPriority.current = false
          document.getElementById(PRIORITY_ID)?.focus()
          return true
        }}
        onFinished={() => void navigate('/rules')}
      />

      {currentRule ? (
        <EndRuleDialog
          open={endOpen}
          onOpenChange={setEndOpen}
          ruleId={currentRule.id}
          ruleName={currentRule.name}
          today={today}
          lookups={lookups}
          onFinished={() => void navigate('/rules')}
        />
      ) : null}

      <Dialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <DialogContent className="w-[calc(100vw-32px)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Discard your changes?</DialogTitle>
            <DialogDescription>Nothing you changed here is saved.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-10 md:h-9"
              onClick={() => setDiscardOpen(false)}
            >
              Keep editing
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="h-10 md:h-9"
              onClick={() => void navigate('/rules')}
            >
              Discard
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  )
}

const countriesOf = (codes: string[]) => [...new Set([...BASE_COUNTRIES, ...codes])]

export const RuleEditorPage = () => {
  const { id } = useParams()
  const today = useToday()
  const { lookups, error: lookupsError } = useLookups()
  const fields = useQuery({
    queryKey: queryKeys.reference.ruleFields,
    queryFn: ({ signal }) => api.get('/rule-fields', RuleFieldListSchema, undefined, { signal }),
    staleTime: 5 * 60_000,
  })
  const locations = useQuery({
    queryKey: queryKeys.reference.workLocations({ includeArchived: true, limit: 500 }),
    queryFn: ({ signal }) =>
      api.get('/work-locations', WorkLocationPageSchema, ALL_LOCATIONS, { signal }),
    staleTime: 5 * 60_000,
  })
  const rule = useQuery({
    queryKey: queryKeys.rules.detail(id ?? ''),
    queryFn: ({ signal }) => api.get(`/rules/${id ?? ''}`, RuleDetailSchema, undefined, { signal }),
    enabled: Boolean(id),
  })

  const error = today.error ?? lookupsError ?? fields.error ?? locations.error ?? rule.error
  const ready =
    today.today !== undefined &&
    lookups !== undefined &&
    fields.data !== undefined &&
    locations.data !== undefined &&
    (id === undefined || rule.data !== undefined)

  if (error || !ready || !today.today || !lookups || !fields.data || !locations.data) {
    return (
      <>
        <PageHeader title={id ? 'Rule' : 'New rule'} back={{ to: '/rules', label: 'Rules' }} />
        {error ? (
          <ErrorNote
            error={error}
            onRetry={() => {
              void today.refetch()
              void fields.refetch()
              void locations.refetch()
              if (id) void rule.refetch()
            }}
          />
        ) : (
          <LoadingBlock rows={5} />
        )}
      </>
    )
  }

  // Keyed by the rule, so opening another rule starts a fresh form; the form is filled once
  // from what was loaded and a background refetch never moves it.
  return (
    <RuleEditor
      key={id ?? 'new'}
      rule={id ? (rule.data ?? null) : null}
      today={today.today}
      lookups={lookups}
      fields={fields.data}
      countries={countriesOf(locations.data.items.map((location) => location.country))}
      reloadRule={async () => (await rule.refetch()).data}
    />
  )
}
