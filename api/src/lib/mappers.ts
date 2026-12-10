import type { Game, Player, Segment, Shift, ShiftSplit, Team } from '@subs/shared'

export type Row = Record<string, unknown>

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value ?? '')
}

function parseIds(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
  if (typeof value !== 'string' || value.length === 0) return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

export function mapTeam(row: Row): Team {
  return {
    id: String(row.id),
    name: String(row.name),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

export function mapPlayer(row: Row): Player {
  return {
    id: String(row.id),
    teamId: String(row.teamId),
    name: String(row.name),
    number: row.number === null || row.number === undefined ? undefined : Number(row.number),
    isArchived: Boolean(row.isArchived),
    updatedAt: iso(row.updatedAt),
  }
}

export function mapGame(row: Row): Game {
  return {
    id: String(row.id),
    teamId: String(row.teamId),
    name: String(row.name),
    activePlayerIds: parseIds(row.activePlayerIdsJson ?? row.activePlayerIds),
    injuredPlayerIds: parseIds(row.injuredPlayerIdsJson ?? row.injuredPlayerIds),
    structure: String(row.structure) as Game['structure'],
    durationMinutes: Number(row.durationMinutes),
    substitutionIntervalMinutes: Number(row.substitutionIntervalMinutes),
    maxConsecutiveShifts: Number(row.maxConsecutiveShifts),
    status: String(row.status) as Game['status'],
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

export function mapSegment(row: Row): Segment {
  return {
    id: String(row.id),
    gameId: String(row.gameId),
    number: Number(row.number),
    label: String(row.label),
    status: String(row.status) as Segment['status'],
  }
}

export function mapShift(row: Row): Shift {
  return {
    id: String(row.id),
    gameId: String(row.gameId),
    segmentId: String(row.segmentId),
    startMinute: Number(row.startMinute),
    endMinute: Number(row.endMinute),
    lineupJson: String(row.lineupJson),
    status: String(row.status) as Shift['status'],
  }
}

export function mapShiftSplit(row: Row): ShiftSplit {
  return {
    id: String(row.id),
    shiftId: String(row.shiftId),
    minute: Number(row.minute),
    playerOutId: String(row.playerOutId),
    playerInId: String(row.playerInId),
  }
}
