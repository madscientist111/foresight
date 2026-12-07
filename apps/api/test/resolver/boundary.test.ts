import { readFileSync, readdirSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The resolver and the derive input builders must stay pure: a pure module here means "imports only
// from the resolver itself (plus the date helpers) and from no framework, database or logger".
const SRC_DIR = fileURLToPath(new URL('../../src', import.meta.url))
const RESOLVER_DIR = join(SRC_DIR, 'resolver')
const DERIVE_DIR = join(SRC_DIR, 'derive')
const DATES_FILE = join(SRC_DIR, 'lib', 'dates.ts')
const DERIVE_LOAD_FILE = join(DERIVE_DIR, 'load.ts')
const DERIVE_INPUT_FILES = [join(DERIVE_DIR, 'build.ts'), join(DERIVE_DIR, 'types.ts')]
const FORBIDDEN_MARKERS = ['hono', 'drizzle', 'pg', 'pglite']

const SPECIFIER_PATTERNS: readonly RegExp[] = [
  // import ... from 'x' and export ... from 'x', including multi-line type imports
  /(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s*['"]([^'"]+)['"]/g,
  // side-effect import: import 'x'
  /(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g,
  // dynamic import: import('x')
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
]

// Every module specifier the source names, in first-seen order, without duplicates.
const extractSpecifiers = (source: string): string[] => {
  const found = SPECIFIER_PATTERNS.flatMap((pattern) =>
    [...source.matchAll(pattern)].map((match) => match[1] ?? ''),
  )

  return [...new Set(found.filter((specifier) => specifier !== ''))]
}

const listTsFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return listTsFiles(path)
    return entry.isFile() && entry.name.endsWith('.ts') ? [path] : []
  })

const isInside = (dir: string, target: string): boolean => {
  const path = relative(dir, target)
  return path !== '' && !path.startsWith('..') && !isAbsolute(path)
}

// TypeScript ESM writes './types.js' for './types.ts'; map it back so targets can be compared with real files.
const targetPath = (fromFile: string, specifier: string): string => {
  const mapped = specifier.endsWith('.js') ? `${specifier.slice(0, -3)}.ts` : specifier
  return resolve(dirname(fromFile), mapped)
}

const findOffenders = (
  file: string,
  source: string,
  isAllowedTarget: (target: string) => boolean,
): string[] =>
  extractSpecifiers(source).flatMap((specifier) => {
    const where = `${relative(SRC_DIR, file)} imports '${specifier}'`

    if (FORBIDDEN_MARKERS.some((marker) => specifier.includes(marker))) {
      return [`${where} (forbidden framework or database package)`]
    }

    if (!specifier.startsWith('.')) return [`${where} (bare package)`]

    if (!isAllowedTarget(targetPath(file, specifier))) {
      return [`${where} (outside the allowed folders)`]
    }

    return []
  })

const isAllowedResolverTarget = (target: string): boolean =>
  isInside(RESOLVER_DIR, target) || target === DATES_FILE

const isAllowedDeriveInputTarget = (target: string): boolean =>
  isInside(RESOLVER_DIR, target) ||
  target === DATES_FILE ||
  (isInside(DERIVE_DIR, target) && target !== DERIVE_LOAD_FILE)

describe('module boundary: src/resolver is pure', () => {
  it('imports only from src/resolver and src/lib/dates.ts (no framework, database or loader)', () => {
    const files = listTsFiles(RESOLVER_DIR)
    expect(files.length).toBeGreaterThan(0)

    const offenders = files.flatMap((file) =>
      findOffenders(file, readFileSync(file, 'utf8'), isAllowedResolverTarget),
    )

    expect(offenders).toEqual([])
  })
})

describe('module boundary: the derive input builders are pure', () => {
  it('build.ts and types.ts import only from src/resolver, src/lib/dates.ts and derive files other than load.ts', () => {
    const offenders = DERIVE_INPUT_FILES.flatMap((file) =>
      findOffenders(file, readFileSync(file, 'utf8'), isAllowedDeriveInputTarget),
    )

    expect(offenders).toEqual([])
  })
})

describe('module boundary: src/lib/dates.ts is pure', () => {
  it('imports only ./clock.js', () => {
    expect(extractSpecifiers(readFileSync(DATES_FILE, 'utf8'))).toEqual(['./clock.js'])
  })
})

describe('import scanner (sanity check for the boundary test itself)', () => {
  it('extracts a bare package from an inline import statement', () => {
    expect(extractSpecifiers("import { Hono } from 'hono'")).toEqual(['hono'])
  })

  it('extracts every form the boundary test relies on', () => {
    const source = [
      "import type { Condition } from './types.js'",
      "export type { Segment } from './types.js'",
      "import './side-effect.js'",
      "const lazy = () => import('../db/queries/policy.queries.js')",
    ].join('\n')

    expect(extractSpecifiers(source)).toEqual([
      './types.js',
      './side-effect.js',
      '../db/queries/policy.queries.js',
    ])
  })

  it('reports a bare package import as an offender', () => {
    const offenders = findOffenders(
      join(RESOLVER_DIR, 'fake.ts'),
      "import { Hono } from 'hono'",
      () => true,
    )

    expect(offenders).toEqual([
      "resolver/fake.ts imports 'hono' (forbidden framework or database package)",
    ])
  })

  it('reports a relative import that escapes the allowed folders', () => {
    const offenders = findOffenders(
      join(RESOLVER_DIR, 'fake.ts'),
      "import { db } from '../db/client.js'",
      isAllowedResolverTarget,
    )

    expect(offenders).toEqual([
      "resolver/fake.ts imports '../db/client.js' (outside the allowed folders)",
    ])
  })

  it('accepts a relative import that resolves inside the resolver folder', () => {
    const offenders = findOffenders(
      join(RESOLVER_DIR, 'fake.ts'),
      "import type { Condition } from './types.js'",
      isAllowedResolverTarget,
    )

    expect(offenders).toEqual([])
  })
})
