// One JSON line per log call. Lines always carry requestId when the logger came from a request
// child, so a request can be grepped end to end.

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export type LogFields = Record<string, unknown>

export type LogEntry = { level: LogLevel; time: string; msg: string } & LogFields

export type Logger = {
  debug: (msg: string, fields?: LogFields) => void
  info: (msg: string, fields?: LogFields) => void
  warn: (msg: string, fields?: LogFields) => void
  error: (msg: string, fields?: LogFields) => void
  // The returned logger merges `fields` into every entry it writes.
  child: (fields: LogFields) => Logger
}

export type LoggerOptions = {
  write?: (line: string) => void
  base?: LogFields
  now?: () => Date
}

const serializeError = (error: Error): LogFields => ({
  name: error.name,
  message: error.message,
  stack: error.stack,
})

// Error values at the top level of fields are expanded so the stack survives JSON.stringify.
const serializeFields = (fields: LogFields): LogFields => {
  const serialized: LogFields = {}
  for (const [key, value] of Object.entries(fields)) {
    serialized[key] = value instanceof Error ? serializeError(value) : value
  }
  return serialized
}

const createCoreLogger = (opts: {
  emit: (entry: LogEntry) => void
  base: LogFields
  now: () => Date
}): Logger => {
  const line =
    (level: LogLevel) =>
    (msg: string, fields?: LogFields): void => {
      opts.emit({
        level,
        time: opts.now().toISOString(),
        msg,
        ...serializeFields(opts.base),
        ...serializeFields(fields ?? {}),
      })
    }

  return {
    debug: line('debug'),
    info: line('info'),
    warn: line('warn'),
    error: line('error'),
    child: (fields) =>
      createCoreLogger({ ...opts, base: { ...opts.base, ...serializeFields(fields) } }),
  }
}

const writeToStdout = (line: string): void => {
  process.stdout.write(line)
}

export const createLogger = (opts: LoggerOptions = {}): Logger => {
  const write = opts.write ?? writeToStdout
  const now = opts.now ?? (() => new Date())

  return createCoreLogger({
    base: opts.base ?? {},
    now,
    emit: (entry) => {
      write(`${JSON.stringify(entry)}\n`)
    },
  })
}

export const createSilentLogger = (): Logger => createLogger({ write: () => {} })

// Test double: keeps every entry in memory. Children share the same `entries` array.
export const createCapturingLogger = (): Logger & { entries: LogEntry[] } => {
  const entries: LogEntry[] = []
  const logger = createCoreLogger({
    base: {},
    now: () => new Date(),
    emit: (entry) => {
      entries.push(entry)
    },
  })

  return { ...logger, entries }
}
