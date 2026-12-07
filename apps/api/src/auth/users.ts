import type { Auth } from './auth.js'

/**
 * The only way users are made: public sign-up is disabled, so the seed and the fixtures go
 * through better-auth's own adapter and password hasher. The account link is what makes
 * `sign-in/email` work for the created user.
 */
export const createAuthUser = async (
  auth: Auth,
  spec: { email: string; name: string; password: string },
): Promise<{ id: string; email: string }> => {
  const ctx = await auth.$context
  const user = await ctx.internalAdapter.createUser(
    {
      email: spec.email.toLowerCase(),
      name: spec.name,
      emailVerified: true,
    },
    { method: 'email-password' },
  )
  await ctx.internalAdapter.linkAccount({
    userId: user.id,
    providerId: 'credential',
    accountId: user.id,
    password: await ctx.password.hash(spec.password),
  })
  return { id: user.id, email: user.email }
}
