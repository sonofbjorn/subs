import { z } from 'zod'

export const idSchema = z.string().uuid()
export const isoDateSchema = z.string().datetime({ offset: true })

export const teamNameSchema = z.string().trim().min(1, 'Team name is required').max(200)

export const positionSchema = z.enum(['G', 'F', 'C'])
export const lineupPrioritySchema = z.enum(['BALANCED', 'EQUAL_TIME', 'TEMPLATE'])

/** A lineup is always exactly five slots — one per player on court. */
export const lineupTemplateSchema = z.array(positionSchema).length(5)

export const createTeamSchema = z.object({
  name: teamNameSchema,
})

export const updateTeamSchema = z
  .object({
    name: teamNameSchema.optional(),
    defaultLineupTemplate: lineupTemplateSchema.nullable().optional(),
    defaultLineupPriority: lineupPrioritySchema.nullable().optional(),
  })
  .refine(value => Object.keys(value).length > 0, { message: 'No fields to update' })

export const playerNameSchema = z.string().trim().min(1, 'Player name is required').max(100)

export const jerseyNumberSchema = z.number().int().min(0).max(99)

export const createPlayerSchema = z.object({
  name: playerNameSchema,
  number: jerseyNumberSchema.optional(),
  position: positionSchema.optional(),
})

export const updatePlayerSchema = z
  .object({
    name: playerNameSchema.optional(),
    number: jerseyNumberSchema.nullable().optional(),
    position: positionSchema.nullable().optional(),
    isArchived: z.boolean().optional(),
  })
  .refine(value => Object.keys(value).length > 0, { message: 'No fields to update' })

export const gameStructureSchema = z.enum(['HALVES', 'QUARTERS'])

export const createGameSchema = z
  .object({
    name: z.string().trim().min(1, 'Game name is required').max(200),
    activePlayerIds: z.array(idSchema).min(5, 'Select at least five active players'),
    structure: gameStructureSchema,
    durationMinutes: z.number().int().min(5).max(30),
    substitutionIntervalMinutes: z.number().int().min(1).max(10),
    maxConsecutiveShifts: z.number().int().min(1).max(5).default(2),
    lineupTemplate: lineupTemplateSchema.optional(),
    lineupPriority: lineupPrioritySchema.optional(),
  })
  .refine(
    value => value.substitutionIntervalMinutes <= value.durationMinutes,
    {
      path: ['substitutionIntervalMinutes'],
      message: 'Substitution interval cannot exceed segment duration',
    },
  )

export const updateRosterSchema = z.object({
  activePlayerIds: z.array(idSchema).min(5, 'Select at least five active players'),
})

export const injurySubSchema = z
  .object({
    shiftId: idSchema,
    playerOutId: idSchema,
    playerInId: idSchema,
  })
  .refine(value => value.playerOutId !== value.playerInId, {
    path: ['playerInId'],
    message: 'Replacement must be a different player',
  })

export const idParamsSchema = z.object({ id: idSchema })
export const gameIdParamsSchema = z.object({ id: idSchema })

export type CreateTeamInput = z.infer<typeof createTeamSchema>
export type UpdateTeamInput = z.infer<typeof updateTeamSchema>
export type CreatePlayerInput = z.infer<typeof createPlayerSchema>
export type UpdatePlayerInput = z.infer<typeof updatePlayerSchema>
export type CreateGameInput = z.infer<typeof createGameSchema>
export type UpdateRosterInput = z.infer<typeof updateRosterSchema>
export type InjurySubInput = z.infer<typeof injurySubSchema>
