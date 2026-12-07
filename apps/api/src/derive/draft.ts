import type { IsoDate } from '../lib/dates.js'
import { spliceRange } from '../define/splice.js'
import type { DateRange, SplicePiece } from '../define/splice.js'
import type { ConditionGroup, RuleVersion } from '../resolver/types.js'
import type { CompanyContext } from './types.js'

// The id a rule that has not been saved yet previews under: it sorts after every real UUIDv7, so a
// new rule never wins a tie-break against a live one while HR is still editing it.
export const NEW_RULE_ID = 'ffffffff-ffff-7fff-bfff-ffffffffffff'

// The id the edited (or brand new) version carries in the previewed context. IT IS NOT STORED:
// the write re-splices and inserts real rows.
export const DRAFT_VERSION_ID = 'draft'

export type DraftVersion = {
  validFrom: IsoDate
  validTo: IsoDate | null
  priority: number | null
  policies: { policyId: string; categoryId: string }[]
  groups: ConditionGroup[]
}

export type RuleEdit =
  | { kind: 'version'; ruleId: string; ruleName: string; draft: DraftVersion }
  | { kind: 'end'; ruleId: string; validTo: IsoDate }

type RuleVersionRow = RuleVersion & { id: string }

const asRow = (version: RuleVersion): RuleVersionRow => ({ ...version, id: version.ruleVersionId })

// The days the edit takes over: a new version's own range, or everything from the end date on.
const rangeOf = (edit: RuleEdit): DateRange =>
  edit.kind === 'version'
    ? { validFrom: edit.draft.validFrom, validTo: edit.draft.validTo }
    : { validFrom: edit.validTo, validTo: null }

// A piece keeps the content of the version it was cut from and only differs by id and range.
const pieceVersion = (piece: SplicePiece<RuleVersionRow>): RuleVersion => ({
  ruleId: piece.source.ruleId,
  ruleVersionId: `${piece.source.ruleVersionId}:${piece.part}`,
  ruleName: piece.source.ruleName,
  version: piece.source.version,
  validFrom: piece.validFrom,
  validTo: piece.validTo,
  priority: piece.source.priority,
  policies: piece.source.policies,
  groups: piece.source.groups,
})

const nextVersionNumber = (ctx: CompanyContext, ruleId: string): number =>
  ctx.ruleVersions
    .filter((version) => version.ruleId === ruleId)
    .reduce((highest, version) => Math.max(highest, version.version), 0) + 1

const draftVersion = (
  edit: Extract<RuleEdit, { kind: 'version' }>,
  version: number,
): RuleVersion => ({
  ruleId: edit.ruleId,
  ruleVersionId: DRAFT_VERSION_ID,
  ruleName: edit.ruleName,
  version,
  validFrom: edit.draft.validFrom,
  validTo: edit.draft.validTo,
  priority: edit.draft.priority,
  policies: edit.draft.policies,
  groups: edit.draft.groups,
})

/**
 * The company as it would be after the edit, for a preview to resolve against: every version the
 * edit's range overlaps is replaced by its head and tail pieces, and a version edit appends the
 * draft as its newest version. The input context is never mutated.
 */
export const withDraftRule = (ctx: CompanyContext, edit: RuleEdit): CompanyContext => {
  const rows = ctx.ruleVersions.filter((version) => version.ruleId === edit.ruleId).map(asRow)
  const splice = spliceRange(rows, rangeOf(edit))
  const superseded = new Set(splice.supersede.map((row) => row.id))
  const kept = ctx.ruleVersions.filter(
    (version) => !(version.ruleId === edit.ruleId && superseded.has(version.ruleVersionId)),
  )
  const appended =
    edit.kind === 'version' ? [draftVersion(edit, nextVersionNumber(ctx, edit.ruleId))] : []

  return {
    categories: ctx.categories,
    defaults: ctx.defaults,
    ruleVersions: [...kept, ...splice.pieces.map(pieceVersion), ...appended],
  }
}
