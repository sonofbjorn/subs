import sql from 'mssql'
import {
  computeTimelineState,
  generateLineups,
  generateLineupsForDurations,
  type CreateGameInput,
  type Game,
  type InjurySubInput,
  type Position,
  type PositionConfig,
  type Segment,
  type Shift,
  type ShiftSplit,
  type UpdateRosterInput,
} from '@subs/shared'
import { getPool, requestFor, withTransaction } from '../lib/db'
import { ApiError } from '../lib/errors'
import { mapGame, mapSegment, mapShift, mapShiftSplit } from '../lib/mappers'

type Target = sql.ConnectionPool | sql.Transaction

export interface GameState {
  game: Game
  segments: Segment[]
  shifts: Shift[]
  shiftSplits: ShiftSplit[]
}

interface TeamPlayer {
  id: string
  isArchived: boolean
  position?: Position
}

interface PlannedShift {
  id: string
  gameId: string
  segmentId: string
  startMinute: number
  endMinute: number
  lineupJson: string
  status: 'PENDING' | 'CURRENT' | 'COMPLETED'
}

const GAME_COLUMNS = `
  Id AS id, TeamId AS teamId, Name AS name, ActivePlayerIdsJson AS activePlayerIdsJson,
  InjuredPlayerIdsJson AS injuredPlayerIdsJson, Structure AS structure, DurationMinutes AS durationMinutes,
  SubstitutionIntervalMinutes AS substitutionIntervalMinutes, MaxConsecutiveShifts AS maxConsecutiveShifts,
  Status AS status, CreatedAt AS createdAt, UpdatedAt AS updatedAt,
  StartedAt AS startedAt, CompletedAt AS completedAt,
  LineupTemplateJson AS lineupTemplateJson, LineupPriority AS lineupPriority
`

export async function getGameState(target: Target, gameId: string): Promise<GameState> {
  const gameResult = await requestFor(target)
    .input('gameId', sql.UniqueIdentifier, gameId)
    .query(`SELECT ${GAME_COLUMNS} FROM dbo.Games WHERE Id = @gameId`)

  if (!gameResult.recordset[0]) {
    throw ApiError.notFound('Game')
  }

  const segmentsResult = await requestFor(target)
    .input('gameId', sql.UniqueIdentifier, gameId)
    .query(`
      SELECT Id AS id, GameId AS gameId, Number AS number, Label AS label, Status AS status
      FROM dbo.Segments
      WHERE GameId = @gameId
      ORDER BY Number
    `)

  const shiftsResult = await requestFor(target)
    .input('gameId', sql.UniqueIdentifier, gameId)
    .query(`
      SELECT s.Id AS id, s.GameId AS gameId, s.SegmentId AS segmentId, s.StartMinute AS startMinute,
             s.EndMinute AS endMinute, s.LineupJson AS lineupJson, s.Status AS status
      FROM dbo.Shifts s
      INNER JOIN dbo.Segments seg ON seg.Id = s.SegmentId
      WHERE s.GameId = @gameId
      ORDER BY seg.Number, s.StartMinute
    `)

  const splitsResult = await requestFor(target)
    .input('gameId', sql.UniqueIdentifier, gameId)
    .query(`
      SELECT ss.Id AS id, ss.ShiftId AS shiftId, ss.Minute AS minute,
             ss.PlayerOutId AS playerOutId, ss.PlayerInId AS playerInId
      FROM dbo.ShiftSplits ss
      INNER JOIN dbo.Shifts s ON s.Id = ss.ShiftId
      WHERE s.GameId = @gameId
      ORDER BY ss.ShiftId, ss.Minute
    `)

  return {
    game: mapGame(gameResult.recordset[0]),
    segments: segmentsResult.recordset.map(mapSegment),
    shifts: shiftsResult.recordset.map(mapShift),
    shiftSplits: splitsResult.recordset.map(mapShiftSplit),
  }
}

async function getTeamPlayers(teamId: string): Promise<Map<string, TeamPlayer>> {
  const pool = await getPool()
  const result = await requestFor(pool)
    .input('teamId', sql.UniqueIdentifier, teamId)
    .query('SELECT Id AS id, Position AS position, IsArchived AS isArchived FROM dbo.Players WHERE TeamId = @teamId')

  return new Map(
    result.recordset.map((row: { id: string; position: string | null; isArchived: boolean }) => [
      String(row.id),
      {
        id: String(row.id),
        isArchived: Boolean(row.isArchived),
        position: row.position === 'G' || row.position === 'F' || row.position === 'C' ? row.position : undefined,
      },
    ]),
  )
}

function positionMapFor(playerMap: Map<string, TeamPlayer>): Map<string, Position | undefined> {
  return new Map([...playerMap.values()].map(player => [player.id, player.position]))
}

/**
 * Builds the solver config for one generation pass, or `undefined` when the game has
 * no template. Returning `undefined` (rather than a config with `template: undefined`)
 * is what keeps the no-template case byte-identical to the position-blind algorithm.
 */
function buildPositionConfig(
  game: Pick<Game, 'lineupTemplate' | 'lineupPriority'>,
  playerMap: Map<string, TeamPlayer>,
  phase: PositionConfig['phase'],
): PositionConfig | undefined {
  if (!game.lineupTemplate) return undefined
  return {
    positions: positionMapFor(playerMap),
    template: game.lineupTemplate,
    priority: game.lineupPriority ?? 'BALANCED',
    phase,
  }
}

function validateActivePlayers(playerMap: Map<string, TeamPlayer>, activePlayerIds: string[]): void {
  const missing = activePlayerIds.filter(id => !playerMap.has(id))
  if (missing.length > 0) {
    throw ApiError.validation('Some players do not belong to this team', {
      activePlayerIds: 'Every active player must belong to the team',
    })
  }

  const archived = activePlayerIds.filter(id => playerMap.get(id)?.isArchived)
  if (archived.length > 0) {
    throw ApiError.validation('Archived players cannot be active', {
      activePlayerIds: 'Unarchive or remove archived players before starting a game',
    })
  }
}

function buildSegments(gameId: string, structure: Game['structure']): Segment[] {
  const count = structure === 'HALVES' ? 2 : 4
  return Array.from({ length: count }, (_, index) => ({
    id: crypto.randomUUID(),
    gameId,
    number: index + 1,
    label: structure === 'HALVES' ? `H${index + 1}` : `Q${index + 1}`,
    status: 'PENDING',
  }))
}

function buildShifts(
  gameId: string,
  segments: Segment[],
  lineups: ReturnType<typeof generateLineups>,
): PlannedShift[] {
  const shifts: PlannedShift[] = []

  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index]
    const segmentLineups = lineups[index]
    let minute = 0

    for (const shift of segmentLineups.shifts) {
      shifts.push({
        id: crypto.randomUUID(),
        gameId,
        segmentId: segment.id,
        startMinute: minute,
        endMinute: minute + shift.shiftDuration,
        lineupJson: JSON.stringify(shift.lineup),
        status: 'PENDING',
      })
      minute += shift.shiftDuration
    }
  }

  return shifts
}

async function insertShift(transaction: sql.Transaction, shift: PlannedShift): Promise<void> {
  await requestFor(transaction)
    .input('id', sql.UniqueIdentifier, shift.id)
    .input('gameId', sql.UniqueIdentifier, shift.gameId)
    .input('segmentId', sql.UniqueIdentifier, shift.segmentId)
    .input('startMinute', sql.Int, shift.startMinute)
    .input('endMinute', sql.Int, shift.endMinute)
    .input('lineupJson', sql.NVarChar(sql.MAX), shift.lineupJson)
    .input('status', sql.NVarChar(20), shift.status)
    .query(`
      INSERT INTO dbo.Shifts (Id, GameId, SegmentId, StartMinute, EndMinute, LineupJson, Status)
      VALUES (@id, @gameId, @segmentId, @startMinute, @endMinute, @lineupJson, @status)
    `)
}

async function insertSegments(transaction: sql.Transaction, segments: Segment[]): Promise<void> {
  for (const segment of segments) {
    await requestFor(transaction)
      .input('id', sql.UniqueIdentifier, segment.id)
      .input('gameId', sql.UniqueIdentifier, segment.gameId)
      .input('number', sql.Int, segment.number)
      .input('label', sql.NVarChar(20), segment.label)
      .input('status', sql.NVarChar(20), segment.status)
      .query(`
        INSERT INTO dbo.Segments (Id, GameId, Number, Label, Status)
        VALUES (@id, @gameId, @number, @label, @status)
      `)
  }
}

async function touchGame(target: Target, gameId: string): Promise<void> {
  await requestFor(target)
    .input('gameId', sql.UniqueIdentifier, gameId)
    .query('UPDATE dbo.Games SET UpdatedAt = SYSUTCDATETIME() WHERE Id = @gameId')
}

export async function createGame(teamId: string, input: CreateGameInput): Promise<GameState> {
  const playerMap = await getTeamPlayers(teamId)
  if (playerMap.size === 0) {
    throw ApiError.notFound('Team')
  }
  validateActivePlayers(playerMap, input.activePlayerIds)

  const pool = await getPool()
  const gameId = crypto.randomUUID()
  const segments = buildSegments(gameId, input.structure)
  const positionConfig = buildPositionConfig(input, playerMap, 'create')
  const lineups = generateLineups(
    input.activePlayerIds,
    segments.length,
    input.durationMinutes,
    input.substitutionIntervalMinutes,
    undefined,
    input.maxConsecutiveShifts,
    undefined,
    positionConfig,
  )
  const shifts = buildShifts(gameId, segments, lineups)

  return withTransaction(pool, async transaction => {
    await requestFor(transaction)
      .input('id', sql.UniqueIdentifier, gameId)
      .input('teamId', sql.UniqueIdentifier, teamId)
      .input('name', sql.NVarChar(200), input.name)
      .input('activePlayerIdsJson', sql.NVarChar(sql.MAX), JSON.stringify(input.activePlayerIds))
      .input('injuredPlayerIdsJson', sql.NVarChar(sql.MAX), JSON.stringify([]))
      .input('structure', sql.NVarChar(20), input.structure)
      .input('durationMinutes', sql.Int, input.durationMinutes)
      .input('substitutionIntervalMinutes', sql.Int, input.substitutionIntervalMinutes)
      .input('maxConsecutiveShifts', sql.Int, input.maxConsecutiveShifts)
      .input(
        'lineupTemplateJson',
        sql.NVarChar(sql.MAX),
        input.lineupTemplate ? JSON.stringify(input.lineupTemplate) : null,
      )
      .input('lineupPriority', sql.NVarChar(20), input.lineupPriority ?? null)
      .query(`
        INSERT INTO dbo.Games (Id, TeamId, Name, ActivePlayerIdsJson, InjuredPlayerIdsJson, Structure,
                               DurationMinutes, SubstitutionIntervalMinutes, MaxConsecutiveShifts, Status,
                               LineupTemplateJson, LineupPriority)
        VALUES (@id, @teamId, @name, @activePlayerIdsJson, @injuredPlayerIdsJson, @structure,
                @durationMinutes, @substitutionIntervalMinutes, @maxConsecutiveShifts, N'DRAFT',
                @lineupTemplateJson, @lineupPriority)
      `)

    await insertSegments(transaction, segments)
    for (const shift of shifts) {
      await insertShift(transaction, shift)
    }

    return getGameState(transaction, gameId)
  })
}

export async function reshuffleGame(gameId: string): Promise<GameState> {
  const pool = await getPool()

  return withTransaction(pool, async transaction => {
    const state = await getGameState(transaction, gameId)
    if (state.game.status !== 'DRAFT') {
      throw ApiError.conflict('Only draft games can be reshuffled')
    }

    const playerMap = await getTeamPlayers(state.game.teamId)
    const positionConfig = buildPositionConfig(state.game, playerMap, 'midgame')
    const lineups = generateLineups(
      state.game.activePlayerIds,
      state.segments.length,
      state.game.durationMinutes,
      state.game.substitutionIntervalMinutes,
      undefined,
      state.game.maxConsecutiveShifts,
      undefined,
      positionConfig,
    )
    const shifts = buildShifts(gameId, state.segments, lineups)

    await requestFor(transaction).input('gameId', sql.UniqueIdentifier, gameId).query('DELETE FROM dbo.Shifts WHERE GameId = @gameId')
    for (const shift of shifts) {
      await insertShift(transaction, shift)
    }
    await touchGame(transaction, gameId)

    return getGameState(transaction, gameId)
  })
}

export async function startGame(gameId: string): Promise<GameState> {
  const pool = await getPool()

  return withTransaction(pool, async transaction => {
    const state = await getGameState(transaction, gameId)
    if (state.game.status === 'COMPLETED') {
      throw ApiError.conflict('Completed games cannot be restarted')
    }

    if (state.game.status === 'DRAFT') {
      await requestFor(transaction)
        .input('gameId', sql.UniqueIdentifier, gameId)
        .query(`
          UPDATE dbo.Games
          SET Status = N'ACTIVE', StartedAt = COALESCE(StartedAt, SYSUTCDATETIME()),
              UpdatedAt = SYSUTCDATETIME()
          WHERE Id = @gameId
        `)

      const firstSegment = state.segments[0]
      if (firstSegment) {
        await setSegmentStatus(transaction, firstSegment.id, 'IN_PROGRESS')
        const firstShift = state.shifts.find(shift => shift.segmentId === firstSegment.id)
        if (firstShift) {
          await setShiftStatus(transaction, firstShift.id, 'CURRENT')
        }
      }
    } else if (!state.shifts.some(shift => shift.status === 'CURRENT')) {
      const firstPending = state.shifts.find(shift => shift.status === 'PENDING')
      if (firstPending) {
        await setSegmentStatus(transaction, firstPending.segmentId, 'IN_PROGRESS')
        await setShiftStatus(transaction, firstPending.id, 'CURRENT')
      }
    }

    await touchGame(transaction, gameId)
    return getGameState(transaction, gameId)
  })
}

export async function advanceShift(gameId: string): Promise<GameState> {
  const pool = await getPool()

  return withTransaction(pool, async transaction => {
    const state = await getGameState(transaction, gameId)
    if (state.game.status !== 'ACTIVE') {
      throw ApiError.conflict('Only active games can advance')
    }

    const current = state.shifts.find(shift => shift.status === 'CURRENT')
    if (!current) {
      throw ApiError.conflict('There is no current shift to complete')
    }

    await setShiftStatus(transaction, current.id, 'COMPLETED')

    const segmentShifts = state.shifts
      .filter(shift => shift.segmentId === current.segmentId)
      .sort((a, b) => a.startMinute - b.startMinute)
    const currentIndex = segmentShifts.findIndex(shift => shift.id === current.id)

    if (currentIndex < segmentShifts.length - 1) {
      await setShiftStatus(transaction, segmentShifts[currentIndex + 1].id, 'CURRENT')
    } else {
      await setSegmentStatus(transaction, current.segmentId, 'COMPLETED')
      const segmentIndex = state.segments.findIndex(segment => segment.id === current.segmentId)
      const nextSegment = state.segments[segmentIndex + 1]

      if (nextSegment) {
        await setSegmentStatus(transaction, nextSegment.id, 'IN_PROGRESS')
        const nextShift = state.shifts.find(shift => shift.segmentId === nextSegment.id)
        if (nextShift) {
          await setShiftStatus(transaction, nextShift.id, 'CURRENT')
        }
      } else {
        await requestFor(transaction)
          .input('gameId', sql.UniqueIdentifier, gameId)
          .query(`
            UPDATE dbo.Games
            SET Status = N'COMPLETED', CompletedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
            WHERE Id = @gameId
          `)
      }
    }

    await touchGame(transaction, gameId)
    return getGameState(transaction, gameId)
  })
}

export async function uncompleteShift(gameId: string): Promise<GameState> {
  const pool = await getPool()

  return withTransaction(pool, async transaction => {
    const state = await getGameState(transaction, gameId)
    const segmentOrder = new Map(state.segments.map(segment => [segment.id, segment.number]))
    const completed = state.shifts
      .filter(shift => shift.status === 'COMPLETED')
      .sort((a, b) => {
        const segmentDiff = (segmentOrder.get(a.segmentId) ?? 0) - (segmentOrder.get(b.segmentId) ?? 0)
        return segmentDiff !== 0 ? segmentDiff : a.startMinute - b.startMinute
      })

    const lastCompleted = completed[completed.length - 1]
    if (!lastCompleted) {
      throw ApiError.conflict('There are no completed shifts to undo')
    }

    const current = state.shifts.find(shift => shift.status === 'CURRENT')
    if (current) {
      await setShiftStatus(transaction, current.id, 'PENDING')
    }
    await setShiftStatus(transaction, lastCompleted.id, 'CURRENT')

    const lastSegment = state.segments.find(segment => segment.id === lastCompleted.segmentId)
    if (lastSegment?.status === 'COMPLETED') {
      await setSegmentStatus(transaction, lastSegment.id, 'IN_PROGRESS')
    }

    if (current && current.segmentId !== lastCompleted.segmentId) {
      const oldSegment = state.segments.find(segment => segment.id === current.segmentId)
      if (oldSegment?.status === 'IN_PROGRESS') {
        const anyCompleted = state.shifts.some(
          shift => shift.segmentId === oldSegment.id && shift.status === 'COMPLETED',
        )
        if (!anyCompleted) {
          await setSegmentStatus(transaction, oldSegment.id, 'PENDING')
        }
      }
    }

    if (state.game.status === 'COMPLETED') {
      await requestFor(transaction)
        .input('gameId', sql.UniqueIdentifier, gameId)
        .query(`
          UPDATE dbo.Games
          SET Status = N'ACTIVE', CompletedAt = NULL, UpdatedAt = SYSUTCDATETIME()
          WHERE Id = @gameId
        `)
    }

    await touchGame(transaction, gameId)
    return getGameState(transaction, gameId)
  })
}

export async function injurySub(gameId: string, input: InjurySubInput): Promise<GameState> {
  const pool = await getPool()

  return withTransaction(pool, async transaction => {
    const state = await getGameState(transaction, gameId)
    if (state.game.status !== 'ACTIVE') {
      throw ApiError.conflict('Injury substitutions require an active game')
    }

    const shift = state.shifts.find(candidate => candidate.id === input.shiftId)
    if (!shift || shift.status !== 'CURRENT') {
      throw ApiError.conflict('Injury substitutions require the current shift')
    }

    const currentLineup: string[] = JSON.parse(shift.lineupJson)
    if (!currentLineup.includes(input.playerOutId)) {
      throw ApiError.validation('The injured player is not on court', {
        playerOutId: 'Choose a player who is currently on court',
      })
    }
    if (currentLineup.includes(input.playerInId)) {
      throw ApiError.validation('The replacement is already on court', {
        playerInId: 'Choose a player from the bench',
      })
    }
    if (!state.game.activePlayerIds.includes(input.playerInId)) {
      throw ApiError.validation('The replacement is not on the active roster', {
        playerInId: 'Choose an active player',
      })
    }
    if (state.game.injuredPlayerIds.includes(input.playerInId)) {
      throw ApiError.validation('The replacement is injured', {
        playerInId: 'Choose a healthy player',
      })
    }

    const newActive = state.game.activePlayerIds.filter(id => id !== input.playerOutId)
    if (!newActive.includes(input.playerInId)) {
      newActive.push(input.playerInId)
    }
    const newInjured = state.game.injuredPlayerIds.filter(id => id !== input.playerInId)
    if (!newInjured.includes(input.playerOutId)) {
      newInjured.push(input.playerOutId)
    }
    const updatedLineup = currentLineup.map(id => (id === input.playerOutId ? input.playerInId : id))

    await requestFor(transaction)
      .input('gameId', sql.UniqueIdentifier, gameId)
      .input('activePlayerIdsJson', sql.NVarChar(sql.MAX), JSON.stringify(newActive))
      .input('injuredPlayerIdsJson', sql.NVarChar(sql.MAX), JSON.stringify(newInjured))
      .query(`
        UPDATE dbo.Games
        SET ActivePlayerIdsJson = @activePlayerIdsJson, InjuredPlayerIdsJson = @injuredPlayerIdsJson,
            UpdatedAt = SYSUTCDATETIME()
        WHERE Id = @gameId
      `)

    await requestFor(transaction)
      .input('shiftId', sql.UniqueIdentifier, shift.id)
      .input('lineupJson', sql.NVarChar(sql.MAX), JSON.stringify(updatedLineup))
      .query('UPDATE dbo.Shifts SET LineupJson = @lineupJson WHERE Id = @shiftId')

    const splitMinute = (shift.startMinute + shift.endMinute) / 2
    await requestFor(transaction)
      .input('id', sql.UniqueIdentifier, crypto.randomUUID())
      .input('shiftId', sql.UniqueIdentifier, shift.id)
      .input('minute', sql.Decimal(6, 2), splitMinute)
      .input('playerOutId', sql.UniqueIdentifier, input.playerOutId)
      .input('playerInId', sql.UniqueIdentifier, input.playerInId)
      .query(`
        INSERT INTO dbo.ShiftSplits (Id, ShiftId, Minute, PlayerOutId, PlayerInId)
        VALUES (@id, @shiftId, @minute, @playerOutId, @playerInId)
      `)

    const targets = futureShifts(state, shift.id)
    if (targets.length > 0) {
      const completedIds = new Set(state.shifts.filter(candidate => candidate.status === 'COMPLETED').map(candidate => candidate.id))
      const existingPlaytime = new Map<string, number>()
      const shiftDuration = shift.endMinute - shift.startMinute

      for (const candidate of state.shifts) {
        const lineup: string[] = JSON.parse(candidate.lineupJson)
        const duration = candidate.endMinute - candidate.startMinute

        if (candidate.id === shift.id) {
          for (const playerId of currentLineup) {
            if (playerId === input.playerOutId) {
              existingPlaytime.set(playerId, (existingPlaytime.get(playerId) ?? 0) + splitMinute)
            } else {
              existingPlaytime.set(playerId, (existingPlaytime.get(playerId) ?? 0) + duration)
            }
          }
          existingPlaytime.set(input.playerInId, (existingPlaytime.get(input.playerInId) ?? 0) + (shiftDuration - splitMinute))
        } else if (completedIds.has(candidate.id)) {
          for (const playerId of lineup) {
            existingPlaytime.set(playerId, (existingPlaytime.get(playerId) ?? 0) + duration)
          }
        }
      }

      for (const playerId of newActive) {
        if (!existingPlaytime.has(playerId)) existingPlaytime.set(playerId, 0)
      }

      const stateLineups = chronologicalLineups(state, shift.id, updatedLineup)
      const existingState = computeTimelineState(newActive, stateLineups)
      const playerMap = await getTeamPlayers(state.game.teamId)
      const positionConfig = buildPositionConfig(state.game, playerMap, 'midgame')
      const generated = generateLineupsForDurations(
        newActive,
        targets.map(target => target.endMinute - target.startMinute),
        existingPlaytime,
        state.game.maxConsecutiveShifts,
        existingState,
        undefined,
        positionConfig,
      )

      for (let index = 0; index < targets.length; index++) {
        if (!generated[index]) continue
        await requestFor(transaction)
          .input('shiftId', sql.UniqueIdentifier, targets[index].id)
          .input('lineupJson', sql.NVarChar(sql.MAX), JSON.stringify(generated[index]))
          .query('UPDATE dbo.Shifts SET LineupJson = @lineupJson WHERE Id = @shiftId')
      }
    }

    await touchGame(transaction, gameId)
    return getGameState(transaction, gameId)
  })
}

export async function updateActiveRoster(gameId: string, input: UpdateRosterInput): Promise<GameState> {
  const pool = await getPool()

  return withTransaction(pool, async transaction => {
    const state = await getGameState(transaction, gameId)

    if (state.game.status === 'DRAFT') {
      const draftPlayers = await getTeamPlayers(state.game.teamId)
      validateActivePlayers(draftPlayers, input.activePlayerIds)

      const positionConfig = buildPositionConfig(state.game, draftPlayers, 'midgame')
      const lineups = generateLineups(
        input.activePlayerIds,
        state.segments.length,
        state.game.durationMinutes,
        state.game.substitutionIntervalMinutes,
        undefined,
        state.game.maxConsecutiveShifts,
        undefined,
        positionConfig,
      )
      const shifts = buildShifts(gameId, state.segments, lineups)

      await requestFor(transaction)
        .input('gameId', sql.UniqueIdentifier, gameId)
        .input('activePlayerIdsJson', sql.NVarChar(sql.MAX), JSON.stringify(input.activePlayerIds))
        .query(`
          UPDATE dbo.Games
          SET ActivePlayerIdsJson = @activePlayerIdsJson, InjuredPlayerIdsJson = N'[]',
              UpdatedAt = SYSUTCDATETIME()
          WHERE Id = @gameId
        `)
      await requestFor(transaction).input('gameId', sql.UniqueIdentifier, gameId).query('DELETE FROM dbo.Shifts WHERE GameId = @gameId')
      for (const shift of shifts) {
        await insertShift(transaction, shift)
      }
      await touchGame(transaction, gameId)
      return getGameState(transaction, gameId)
    }

    if (state.game.status !== 'ACTIVE') {
      throw ApiError.conflict('Only draft or active games can change rosters')
    }

    const playerMap = await getTeamPlayers(state.game.teamId)
    validateActivePlayers(playerMap, input.activePlayerIds)

    const current = state.shifts.find(shift => shift.status === 'CURRENT')
    if (!current) {
      throw ApiError.conflict('There is no current shift to recalculate from')
    }

    await requestFor(transaction)
      .input('gameId', sql.UniqueIdentifier, gameId)
      .input('activePlayerIdsJson', sql.NVarChar(sql.MAX), JSON.stringify(input.activePlayerIds))
      .query(`
        UPDATE dbo.Games
        SET ActivePlayerIdsJson = @activePlayerIdsJson, InjuredPlayerIdsJson = N'[]',
            UpdatedAt = SYSUTCDATETIME()
        WHERE Id = @gameId
      `)

    const targets = futureShifts(state, current.id)
    if (targets.length > 0) {
      const completedIds = new Set(state.shifts.filter(candidate => candidate.status === 'COMPLETED').map(candidate => candidate.id))
      const existingPlaytime = new Map<string, number>()

      for (const candidate of state.shifts) {
        if (!completedIds.has(candidate.id)) continue
        const lineup: string[] = JSON.parse(candidate.lineupJson)
        const duration = candidate.endMinute - candidate.startMinute
        for (const playerId of lineup) {
          existingPlaytime.set(playerId, (existingPlaytime.get(playerId) ?? 0) + duration)
        }
      }

      for (const split of state.shiftSplits) {
        if (!completedIds.has(split.shiftId)) continue
        const candidate = state.shifts.find(shift => shift.id === split.shiftId)
        if (!candidate) continue
        const duration = candidate.endMinute - candidate.startMinute
        const existingOut = existingPlaytime.get(split.playerOutId) ?? 0
        existingPlaytime.set(split.playerOutId, existingOut - duration + split.minute)
        const existingIn = existingPlaytime.get(split.playerInId) ?? 0
        existingPlaytime.set(split.playerInId, existingIn + (duration - split.minute))
      }

      for (const playerId of input.activePlayerIds) {
        if (!existingPlaytime.has(playerId)) existingPlaytime.set(playerId, 0)
      }

      const stateLineups = chronologicalLineups(state, current.id, JSON.parse(current.lineupJson) as string[])
      const existingState = computeTimelineState(input.activePlayerIds, stateLineups)
      const positionConfig = buildPositionConfig(state.game, playerMap, 'midgame')
      const generated = generateLineupsForDurations(
        input.activePlayerIds,
        targets.map(target => target.endMinute - target.startMinute),
        existingPlaytime,
        state.game.maxConsecutiveShifts,
        existingState,
        undefined,
        positionConfig,
      )

      for (let index = 0; index < targets.length; index++) {
        if (!generated[index]) continue
        await requestFor(transaction)
          .input('shiftId', sql.UniqueIdentifier, targets[index].id)
          .input('lineupJson', sql.NVarChar(sql.MAX), JSON.stringify(generated[index]))
          .query('UPDATE dbo.Shifts SET LineupJson = @lineupJson WHERE Id = @shiftId')
      }
    }

    await touchGame(transaction, gameId)
    return getGameState(transaction, gameId)
  })
}

function futureShifts(state: GameState, currentShiftId: string): Shift[] {
  const sortedSegments = [...state.segments].sort((a, b) => a.number - b.number)
  const current = state.shifts.find(shift => shift.id === currentShiftId)
  if (!current) return []

  const currentSegmentIndex = sortedSegments.findIndex(segment => segment.id === current.segmentId)
  const currentSegmentShifts = state.shifts
    .filter(shift => shift.segmentId === current.segmentId)
    .sort((a, b) => a.startMinute - b.startMinute)
  const currentIndex = currentSegmentShifts.findIndex(shift => shift.id === current.id)

  const targets: Shift[] = []
  for (let index = currentSegmentIndex; index < sortedSegments.length; index++) {
    const segmentShifts = state.shifts
      .filter(shift => shift.segmentId === sortedSegments[index].id)
      .sort((a, b) => a.startMinute - b.startMinute)
    const start = index === currentSegmentIndex ? currentIndex + 1 : 0
    targets.push(...segmentShifts.slice(start))
  }

  return targets
}

function chronologicalLineups(state: GameState, currentShiftId: string, currentLineup: string[]): string[][] {
  const lineups: string[][] = []
  for (const shift of state.shifts) {
    if (shift.status === 'COMPLETED') {
      lineups.push(JSON.parse(shift.lineupJson) as string[])
    } else if (shift.id === currentShiftId) {
      lineups.push(currentLineup)
    }
  }
  return lineups
}

async function setShiftStatus(target: Target, shiftId: string, status: Shift['status']): Promise<void> {
  await requestFor(target)
    .input('shiftId', sql.UniqueIdentifier, shiftId)
    .input('status', sql.NVarChar(20), status)
    .query('UPDATE dbo.Shifts SET Status = @status WHERE Id = @shiftId')
}

async function setSegmentStatus(target: Target, segmentId: string, status: Segment['status']): Promise<void> {
  await requestFor(target)
    .input('segmentId', sql.UniqueIdentifier, segmentId)
    .input('status', sql.NVarChar(20), status)
    .query('UPDATE dbo.Segments SET Status = @status WHERE Id = @segmentId')
}
