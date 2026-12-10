import { describe, it, expect } from 'vitest'
import {
  createGameSchema,
  createPlayerSchema,
  createTeamSchema,
  injurySubSchema,
  updatePlayerSchema,
  updateRosterSchema,
} from './schemas'

const ids = Array.from({ length: 6 }, (_, i) => `00000000-0000-4000-8000-00000000000${i}`)

describe('team schemas', () => {
  it('accepts a name and trims whitespace', () => {
    expect(createTeamSchema.parse({ name: '  Wildcats  ' }).name).toBe('Wildcats')
  })

  it('rejects an empty or whitespace-only name', () => {
    expect(createTeamSchema.safeParse({ name: '' }).success).toBe(false)
    expect(createTeamSchema.safeParse({ name: '   ' }).success).toBe(false)
  })
})

describe('player schemas', () => {
  it('accepts a 0 and 99 jersey number', () => {
    expect(createPlayerSchema.safeParse({ name: 'Ava', number: 0 }).success).toBe(true)
    expect(createPlayerSchema.safeParse({ name: 'Ava', number: 99 }).success).toBe(true)
  })

  it('rejects negative and three-digit jersey numbers', () => {
    expect(createPlayerSchema.safeParse({ name: 'Ava', number: -1 }).success).toBe(false)
    expect(createPlayerSchema.safeParse({ name: 'Ava', number: 100 }).success).toBe(false)
    expect(createPlayerSchema.safeParse({ name: 'Ava', number: 1.5 }).success).toBe(false)
  })

  it('rejects an empty player name', () => {
    expect(createPlayerSchema.safeParse({ name: '  ' }).success).toBe(false)
  })

  it('allows clearing a jersey number with null', () => {
    expect(updatePlayerSchema.safeParse({ number: null }).success).toBe(true)
  })

  it('rejects an empty update', () => {
    expect(updatePlayerSchema.safeParse({}).success).toBe(false)
  })
})

describe('game schemas', () => {
  const valid = {
    name: 'Season Opener',
    activePlayerIds: ids,
    structure: 'QUARTERS' as const,
    durationMinutes: 10,
    substitutionIntervalMinutes: 5,
    maxConsecutiveShifts: 2,
  }

  it('accepts a valid game', () => {
    expect(createGameSchema.safeParse(valid).success).toBe(true)
  })

  it('rejects fewer than five active players', () => {
    expect(createGameSchema.safeParse({ ...valid, activePlayerIds: ids.slice(0, 4) }).success).toBe(false)
    expect(updateRosterSchema.safeParse({ activePlayerIds: ids.slice(0, 4) }).success).toBe(false)
  })

  it('rejects a substitution interval longer than the segment', () => {
    const result = createGameSchema.safeParse({ ...valid, durationMinutes: 5, substitutionIntervalMinutes: 6 })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.some(issue => issue.path.includes('substitutionIntervalMinutes'))).toBe(true)
    }
  })

  it('rejects unknown structures and out-of-range durations', () => {
    expect(createGameSchema.safeParse({ ...valid, structure: 'PERIODS' }).success).toBe(false)
    expect(createGameSchema.safeParse({ ...valid, durationMinutes: 4 }).success).toBe(false)
    expect(createGameSchema.safeParse({ ...valid, durationMinutes: 31 }).success).toBe(false)
  })
})

describe('injury sub schema', () => {
  it('accepts distinct players', () => {
    expect(
      injurySubSchema.safeParse({ shiftId: ids[0], playerOutId: ids[1], playerInId: ids[2] }).success,
    ).toBe(true)
  })

  it('rejects the same player in and out', () => {
    expect(
      injurySubSchema.safeParse({ shiftId: ids[0], playerOutId: ids[1], playerInId: ids[1] }).success,
    ).toBe(false)
  })
})
