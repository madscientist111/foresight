import { calendarDateIn } from '../lib/clock.js'
import type { Logger } from '../lib/logger.js'

// Every company is checked this often: a nightly run is a catch-up, so an hour of slack after
// midnight costs nothing, and a tick that finds nobody behind does no database work beyond a scan.
export const NIGHTLY_INTERVAL_MS = 15 * 60 * 1000

export type NightlyCompany = { companyId: string; timezone: string; lastRunDate: string | null }

export type SchedulerDeps = {
  now: () => Date
  listCompanies: () => Promise<NightlyCompany[]>
  runNightly: (companyId: string, date: string) => Promise<unknown>
  logger: Logger
  intervalMs?: number
}

/**
 * Runs the nightly catch-up for every company whose last run is behind its own local day. One pass
 * is a `tick`; `start` repeats it on a timer, so a restart or a missed midnight repairs itself.
 */
export const createNightlyScheduler = (deps: SchedulerDeps) => {
  const intervalMs = deps.intervalMs ?? NIGHTLY_INTERVAL_MS

  let timer: ReturnType<typeof setInterval> | undefined
  // A tick that overlaps the previous one would see stale `lastRunDate`s and run twice.
  let running = false

  const tick = async (): Promise<number> => {
    if (running) return 0
    running = true

    let calls = 0
    try {
      for (const company of await deps.listCompanies()) {
        const local = calendarDateIn(deps.now(), company.timezone)
        if (company.lastRunDate !== null && company.lastRunDate >= local) continue

        calls += 1
        try {
          await deps.runNightly(company.companyId, local)
        } catch (err) {
          // One company's failure must not stop the others; the next tick picks it up again.
          deps.logger.error('nightly run failed', { companyId: company.companyId, err })
        }
      }
    } finally {
      running = false
    }

    return calls
  }

  const safeTick = (): void => {
    // The timer cannot await, so a failure to list companies is logged instead of thrown.
    void tick().catch((err: unknown) => {
      deps.logger.error('nightly tick failed', { err })
    })
  }

  /** Runs one tick immediately, then one per interval; a second start is a programming error. */
  const start = (): void => {
    if (timer !== undefined) throw new Error('Nightly scheduler is already running')

    safeTick()
    timer = setInterval(safeTick, intervalMs)
  }

  const stop = (): void => {
    if (timer === undefined) return

    clearInterval(timer)
    timer = undefined
  }

  return { tick, start, stop }
}
