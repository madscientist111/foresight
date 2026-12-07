import { isApiError } from './api'

// design.md section 8: one plain sentence per Problem Details code. `showDetail` marks the codes
// whose server `detail` names a rule or field in words and is shown under the sentence.

type Copy = { message: string; showDetail: boolean }

const COPY: Record<string, Copy> = {
  unauthenticated: { message: 'Your session has ended. Sign in again.', showDetail: false },
  no_active_company: { message: 'Pick a company to continue.', showDetail: false },
  forbidden: { message: "You don't have access to this. Ask an HR admin.", showDetail: false },
  not_found: { message: "We couldn't find that. It may have been removed.", showDetail: false },
  no_employee_record: {
    message: "Your login isn't linked to an employee record in this company.",
    showDetail: false,
  },
  validation_error: { message: 'Some fields need fixing.', showDetail: false },
  invalid_json: { message: "That request didn't go through. Try again.", showDetail: false },
  bad_request: { message: "That request didn't go through. Try again.", showDetail: false },
  duplicate: { message: 'That name or email is already in use.', showDetail: false },
  overlap: {
    message: 'These dates overlap dates that are already set. Change the dates and try again.',
    showDetail: false,
  },
  override_conflict: {
    message: 'This person already has an HR setting for this policy or category on these dates.',
    showDetail: false,
  },
  version_conflict: {
    message:
      'Someone saved a newer version of this rule while you were editing. Reload it, then make your change again.',
    showDetail: false,
  },
  stale_preview: {
    message:
      'This preview is out of date: something changed since you opened it. Here is a fresh one; check it and confirm again.',
    showDetail: false,
  },
  policy_in_use: {
    message:
      'This policy is still used by a rule, an HR setting or a company default. End those first.',
    showDetail: false,
  },
  priority_required: {
    message:
      'This rule ties with another rule for some people and nothing decides between them. Give this rule a priority.',
    showDetail: true,
  },
  invalid_rule: { message: 'Some conditions need fixing.', showDetail: false },
  two_policies_one_category: {
    message: 'A person can have only one policy in this category. Pick one.',
    showDetail: false,
  },
  block_on_one_category: {
    message:
      "Everyone needs exactly one policy in this category, so it can't be removed. Set a different one instead.",
    showDetail: false,
  },
  default_on_many_category: {
    message: 'Company defaults are only for categories where each person has exactly one policy.',
    showDetail: false,
  },
  policy_not_in_category: {
    message: 'That policy belongs to another category.',
    showDetail: false,
  },
  unknown_reference: {
    message: 'Something you picked no longer exists. Reload and pick again.',
    showDetail: false,
  },
  invalid_range: { message: 'The end date must be after the start date.', showDetail: false },
  manager_cycle: {
    message: 'That manager reports to this person, directly or further up. Pick another manager.',
    showDetail: false,
  },
  not_employed: { message: "This person isn't employed on that date.", showDetail: false },
  group_archived: {
    message: 'This group is archived, so nobody can be added to it.',
    showDetail: false,
  },
  date_in_future: { message: "That date hasn't happened yet.", showDetail: false },
  internal_error: {
    message:
      'Something went wrong on our side. Try again; if it keeps happening, send us the reference below.',
    showDetail: false,
  },
  network_error: {
    message: "Can't reach Foresight. Check your connection and try again.",
    showDetail: false,
  },
  invalid_credentials: { message: 'Email or password is wrong.', showDetail: false },
}

const FALLBACK: Copy = {
  message: 'Something went wrong. Try again; if it keeps happening, send us the reference below.',
  showDetail: false,
}

export const errorCopy = (code: string): Copy => COPY[code] ?? FALLBACK

/** The copy for any thrown value: non-API errors read as an internal error. */
export const errorCopyFor = (error: unknown): Copy =>
  isApiError(error) ? errorCopy(error.code) : errorCopy('internal_error')

/**
 * Field errors for a form: `errors[].path` such as `body.attributes.country` with the prefix
 * `body.attributes` becomes `{ country: message }`. Paths outside the prefix are left out.
 */
export const fieldErrorsFor = (error: unknown, prefix = 'body'): Record<string, string> => {
  if (!isApiError(error)) return {}
  const head = prefix ? `${prefix}.` : ''
  const result: Record<string, string> = {}
  for (const item of error.errors) {
    if (head && !item.path.startsWith(head)) continue
    const key = item.path.slice(head.length)
    if (key && !(key in result)) result[key] = item.message
  }
  return result
}
