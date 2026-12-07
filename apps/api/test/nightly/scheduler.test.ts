import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCapturingLogger, createSilentLogger } from '../../src/lib/logger.js'
import { createNightlyScheduler, NIGHTLY_INTERVAL_MS } from '../../src/nightly/index.js'

type FakeCompany = { companyId: string; timezone: string; lastRunDate: string | null }

type RanCall = { companyId: string; date: string }

/** Runs instead of the real nightly work, so a case can throw or wait inside one company's run. */
type RunBehaviour = (companyId: string, date: string) => Promise<void> | void

/**
 * A fake database of companies: `listCompanies` hands out copies, `runNightly` records the call and
 * moves that company's last run date forward, exactly like the real service would.
 */
const createFakeWorld = (companies: readonly FakeCompany[], behaviour?: RunBehaviour) => {
  let instant = new Date('2026-12-07T09:00:00Z')
  const calls: RanCall[] = []
  const store = companies.map((company) => ({ ...company }))

  const listCompanies = async (): Promise<FakeCompany[]> => store.map((company) => ({ ...company }))

  const runNightly = async (companyId: string, date: string): Promise<void> => {
    calls.push({ companyId, date })
    await behaviour?.(companyId, date)
    const company = store.find((candidate) => candidate.companyId === companyId)
    if (company !== undefined) company.lastRunDate = date
  }

  return {
    calls,
    listCompanies,
    runNightly,
    now: () => instant,
    setInstant: (next: Date): void => {
      instant = next
    },
    lastRunDateOf: (companyId: string): string | null =>
      store.find((company) => company.companyId === companyId)?.lastRunDate ?? null,
  }
}

const schedulerFor = (world: ReturnType<typeof createFakeWorld>) =>
  createNightlyScheduler({
    now: world.now,
    listCompanies: world.listCompanies,
    runNightly: world.runNightly,
    logger: createSilentLogger(),
  })

/** The scheduler starts an async tick from a sync `start()`; this lets its promise chain finish. */
const flush = async (rounds = 20): Promise<void> => {
  for (let index = 0; index < rounds; index += 1) {
    await Promise.resolve()
  }
}

const describeCall = (call: RanCall): string => `${call.companyId}@${call.date}`

describe('nightly scheduler', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs a company once its local date moved on, and only once', async () => {
    // 09:00Z is 01:00 in Los Angeles (still 12-07) and 18:00 in Tokyo (already 12-07).
    const world = createFakeWorld([
      { companyId: 'a', timezone: 'America/Los_Angeles', lastRunDate: '2026-12-06' },
      { companyId: 'b', timezone: 'Asia/Tokyo', lastRunDate: '2026-12-07' },
    ])
    const scheduler = schedulerFor(world)

    expect(await scheduler.tick()).toBe(1)
    expect(world.calls.map(describeCall)).toEqual(['a@2026-12-07'])

    // The same instant again: no local date moved, so there is nothing to run.
    expect(await scheduler.tick()).toBe(0)
    expect(world.calls.map(describeCall)).toEqual(['a@2026-12-07'])
  })

  it('runs a company that has never run for its local today', async () => {
    // 20:00Z is already 12-08 in Tokyo, so "today" has to be read in the company's timezone.
    const world = createFakeWorld([{ companyId: 'c', timezone: 'Asia/Tokyo', lastRunDate: null }])
    world.setInstant(new Date('2026-12-07T20:00:00Z'))
    const scheduler = schedulerFor(world)

    expect(await scheduler.tick()).toBe(1)
    expect(world.calls.map(describeCall)).toEqual(['c@2026-12-08'])
    expect(world.lastRunDateOf('c')).toBe('2026-12-08')
  })

  it('returns 0 and does nothing while an earlier tick is still running', async () => {
    let open: (() => void) | undefined
    const slowRun = new Promise<void>((resolve) => {
      open = resolve
    })
    const world = createFakeWorld(
      [{ companyId: 'a', timezone: 'America/Los_Angeles', lastRunDate: '2026-12-06' }],
      () => slowRun,
    )
    const scheduler = schedulerFor(world)

    const first = scheduler.tick()
    await flush()
    expect(world.calls.map(describeCall)).toEqual(['a@2026-12-07'])

    expect(await scheduler.tick()).toBe(0)
    expect(world.calls.map(describeCall)).toEqual(['a@2026-12-07'])

    open?.()
    expect(await first).toBe(1)
  })

  it('start() runs a tick at once, then one per interval, until stop()', async () => {
    vi.useFakeTimers()
    const world = createFakeWorld([
      { companyId: 'a', timezone: 'America/Los_Angeles', lastRunDate: '2026-12-06' },
      { companyId: 'b', timezone: 'Asia/Tokyo', lastRunDate: '2026-12-07' },
    ])
    const scheduler = schedulerFor(world)

    scheduler.start()
    await flush()
    expect(world.calls.map(describeCall)).toEqual(['a@2026-12-07'])

    expect(() => scheduler.start()).toThrow(Error)

    world.setInstant(new Date('2026-12-08T09:00:00Z'))
    await vi.advanceTimersByTimeAsync(NIGHTLY_INTERVAL_MS)
    await flush()
    // a moved on to 12-08; Tokyo reaches 12-08 at the same time, so b catches up as well.
    expect(world.calls.map(describeCall)).toEqual(['a@2026-12-07', 'a@2026-12-08', 'b@2026-12-08'])

    scheduler.stop()
    world.setInstant(new Date('2026-12-10T09:00:00Z'))
    await vi.advanceTimersByTimeAsync(NIGHTLY_INTERVAL_MS * 3)
    await flush()
    expect(world.calls.map(describeCall)).toHaveLength(3)
  })

  it('logs one company failure and still runs the rest', async () => {
    const logger = createCapturingLogger()
    const world = createFakeWorld(
      [
        { companyId: 'a', timezone: 'America/Los_Angeles', lastRunDate: '2026-12-06' },
        { companyId: 'b', timezone: 'Asia/Tokyo', lastRunDate: '2026-12-06' },
      ],
      (companyId) => {
        if (companyId === 'a') throw new Error('nightly exploded')
      },
    )
    const scheduler = createNightlyScheduler({
      now: world.now,
      listCompanies: world.listCompanies,
      runNightly: world.runNightly,
      logger,
    })

    await scheduler.tick()

    // Both companies were attempted in order, and the broken one did not stop the next.
    expect(world.calls.map(describeCall)).toEqual(['a@2026-12-07', 'b@2026-12-07'])
    expect(world.lastRunDateOf('b')).toBe('2026-12-07')
    expect(logger.entries.filter((entry) => entry.level === 'error')).toContainEqual(
      expect.objectContaining({ level: 'error', msg: 'nightly run failed', companyId: 'a' }),
    )
  })
})
