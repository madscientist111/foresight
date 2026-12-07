import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Invariant "Only Recompute writes assignments and changes" (LLD): enforced by who imports the writers.
const API_DIR = fileURLToPath(new URL('../..', import.meta.url))

const WRITER_MODULES = ['policy_assignments.queries', 'assignment_changes.queries']
const WRITER_NAME = /^(insert|update|delete)/

const listTsFiles = (dir: string): string[] =>
  !existsSync(dir)
    ? []
    : readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : listTsFiles(path)
        return entry.name.endsWith('.ts') ? [path] : []
      })

const posix = (path: string): string => path.split(sep).join('/')

const exportedWriters = (module: string): string[] => {
  const source = readFileSync(join(API_DIR, 'src/db/queries', `${module}.ts`), 'utf8')
  return [...source.matchAll(/export const (\w+)/g)]
    .map((match) => match[1] ?? '')
    .filter((name) => WRITER_NAME.test(name))
}

type ImportOf = { file: string; names: string[] | 'namespace'; from: string }

const importsOf = (file: string): ImportOf[] => {
  const source = readFileSync(file, 'utf8')
  const named = [
    ...source.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g),
  ].map((match) => ({
    file,
    names: (match[1] ?? '')
      .split(',')
      .map(
        (part) =>
          part
            .trim()
            .replace(/^type\s+/, '')
            .split(/\s+as\s+/)[0] ?? '',
      )
      .filter((name) => name !== ''),
    from: match[2] ?? '',
  }))
  const namespaces = [...source.matchAll(/import\s+\*\s+as\s+\w+\s+from\s*['"]([^'"]+)['"]/g)].map(
    (match): ImportOf => ({ file, names: 'namespace', from: match[1] ?? '' }),
  )
  return [...named, ...namespaces]
}

// Production code, the seed, fixtures, shared test helpers and scripts. Tests that exercise a writer
// directly (its own query test) are not code paths that could write outside Recompute.
const scannedFiles = (): string[] =>
  [
    ...listTsFiles(join(API_DIR, 'src')),
    ...listTsFiles(join(API_DIR, 'test/fixtures')),
    ...listTsFiles(join(API_DIR, 'test/helpers')),
    ...listTsFiles(join(API_DIR, 'scripts')),
  ].map(posix)

const isRecompute = (file: string): boolean =>
  posix(relative(API_DIR, file)).startsWith('src/recompute/')

const isDefiningModule = (file: string): boolean =>
  WRITER_MODULES.some((module) => file.endsWith(`/src/db/queries/${module}.ts`))

describe('import boundary: only src/recompute writes assignments and change rows', () => {
  it('finds the writers it guards', () => {
    for (const module of WRITER_MODULES) expect(exportedWriters(module).length).toBeGreaterThan(0)
  })

  it('no file outside src/recompute imports a writer of policy_assignments or assignment_changes', () => {
    const offenders = scannedFiles()
      .filter((file) => !isRecompute(file) && !isDefiningModule(file))
      .flatMap(importsOf)
      .flatMap((entry) => {
        const module = WRITER_MODULES.find((name) => entry.from.includes(name))
        if (module === undefined) return []
        const writers = exportedWriters(module)
        const used =
          entry.names === 'namespace'
            ? ['* (namespace)']
            : entry.names.filter((name) => writers.includes(name))
        return used.map((name) => `${posix(relative(API_DIR, entry.file))} imports ${name}`)
      })

    expect(offenders).toEqual([])
  })

  it('no file outside src/db imports the policy_assignments or assignment_changes tables', () => {
    const offenders = scannedFiles()
      .filter((file) => !posix(relative(API_DIR, file)).startsWith('src/db/'))
      .flatMap(importsOf)
      .filter((entry) => /db\/schema/.test(entry.from))
      .flatMap((entry) =>
        entry.names === 'namespace'
          ? []
          : entry.names
              .filter((name) => name === 'policyAssignments' || name === 'assignmentChanges')
              .map((name) => `${posix(relative(API_DIR, entry.file))} imports ${name}`),
      )

    // test/helpers/rows.ts builds raw rows for the constraint tests only; it predates Recompute.
    expect(offenders.filter((line) => !line.startsWith('test/helpers/rows.ts'))).toEqual([])
  })
})
