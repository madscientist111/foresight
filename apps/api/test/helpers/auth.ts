import type { TestApp } from './app.js'

/** The base URL the test auth is built with; better-auth's CSRF check trusts this origin. */
export const TEST_ORIGIN = 'http://localhost:8787'

/** `name=value` pairs from every Set-Cookie the response sent, joined into one Cookie header. */
const cookieHeaderOf = (headers: Headers): string =>
  headers
    .getSetCookie()
    .map((setCookie) => setCookie.split(';')[0] ?? '')
    .filter((pair) => pair !== '')
    .join('; ')

/**
 * Signs in through the real better-auth endpoint and returns the Cookie header value to replay.
 * Throws on anything but 200, with the status and body in the message.
 */
export const signIn = async (
  app: TestApp['app'],
  email: string,
  password: string,
): Promise<string> => {
  const res = await app.request('/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: TEST_ORIGIN },
    body: JSON.stringify({ email, password }),
  })

  if (res.status !== 200) {
    throw new Error(`sign-in for ${email} failed: ${res.status} ${await res.text()}`)
  }

  const cookie = cookieHeaderOf(res.headers)
  if (cookie === '') throw new Error(`sign-in for ${email} returned no Set-Cookie`)
  return cookie
}

/** A fetch-like caller for the app that carries the session cookie and the trusted origin. */
export const asUser =
  (app: TestApp['app'], cookie: string) =>
  (path: string, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers)
    headers.set('cookie', cookie)
    if (!headers.has('origin')) headers.set('origin', TEST_ORIGIN)
    return Promise.resolve(app.request(path, { ...init, headers }))
  }
