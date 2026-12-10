export type ISODateString = string

export interface Team {
  id: string
  name: string
  createdAt: ISODateString
  updatedAt?: ISODateString
}

export interface Player {
  id: string
  teamId: string
  name: string
  number?: number
  isArchived: boolean
  updatedAt?: ISODateString
}

export type GameStructure = 'HALVES' | 'QUARTERS'
export type GameStatus = 'DRAFT' | 'ACTIVE' | 'COMPLETED'

export interface Game {
  id: string
  teamId: string
  name: string
  activePlayerIds: string[]
  injuredPlayerIds: string[]
  structure: GameStructure
  durationMinutes: number
  substitutionIntervalMinutes: number
  maxConsecutiveShifts: number
  status: GameStatus
  createdAt: ISODateString
  updatedAt?: ISODateString
}

export type SegmentStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED'

export interface Segment {
  id: string
  gameId: string
  number: number
  label: string
  status: SegmentStatus
}

export type ShiftStatus = 'PENDING' | 'CURRENT' | 'COMPLETED'

export interface Shift {
  id: string
  gameId: string
  segmentId: string
  startMinute: number
  endMinute: number
  lineupJson: string
  status: ShiftStatus
}

export interface ShiftSplit {
  id: string
  shiftId: string
  minute: number
  playerOutId: string
  playerInId: string
}

export interface BootstrapData {
  teams: Team[]
  players: Player[]
  games: Game[]
  segments: Segment[]
  shifts: Shift[]
  shiftSplits: ShiftSplit[]
}
