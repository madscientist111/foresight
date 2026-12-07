import { v7 } from 'uuid'

// UUIDv7 keeps an internal sequence, so ids created in the same millisecond still sort ascending.
export const uuidv7 = (): string => v7()
