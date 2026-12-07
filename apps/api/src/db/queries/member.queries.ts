import { and, asc, eq } from 'drizzle-orm'
import type { Role } from '../../api/context.js'
import { uuidv7 } from '../../lib/uuid.js'
import { member } from '../schema/index.js'
import type { Executor } from '../types.js'
import { touch } from './helpers.js'

/** A better-auth membership: one user's role in one company. */
export type Member = typeof member.$inferSelect

export const insertMember = async (
  ex: Executor,
  companyId: string,
  row: { userId: string; role: Role; now: Date },
): Promise<Member> => {
  const rows = await ex
    .insert(member)
    .values({
      id: uuidv7(),
      organizationId: companyId,
      userId: row.userId,
      role: row.role,
      createdAt: row.now,
      updatedAt: row.now,
    })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getMember = async (
  ex: Executor,
  companyId: string,
  userId: string,
): Promise<Member | undefined> => {
  const rows = await ex
    .select()
    .from(member)
    .where(and(eq(member.organizationId, companyId), eq(member.userId, userId)))
    .limit(1)
  return rows[0]
}

export const updateMemberRole = async (
  ex: Executor,
  companyId: string,
  userId: string,
  role: Role,
  now: Date,
): Promise<void> => {
  await ex
    .update(member)
    .set(touch({ role }, now))
    .where(and(eq(member.organizationId, companyId), eq(member.userId, userId)))
}

/**
 * Deliberately not company-scoped: a new session needs the user's company before one is known.
 * `member.created_at` is set by the caller, so the oldest membership is the first one inserted.
 */
export const getOldestMembershipForUser = async (
  ex: Executor,
  userId: string,
): Promise<Member | undefined> => {
  const rows = await ex
    .select()
    .from(member)
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt), asc(member.id))
    .limit(1)
  return rows[0]
}

export const memberQueries = {
  insertMember,
  getMember,
  updateMemberRole,
  getOldestMembershipForUser,
}
