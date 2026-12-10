import sql from 'mssql'
import type { CreateTeamInput, Team, UpdateTeamInput } from '@subs/shared'
import { getPool, requestFor } from '../lib/db'
import { ApiError } from '../lib/errors'
import { mapTeam } from '../lib/mappers'

const TEAM_COLUMNS = 'Id AS id, Name AS name, CreatedAt AS createdAt, UpdatedAt AS updatedAt'

export async function createTeam(input: CreateTeamInput): Promise<Team> {
  const pool = await getPool()
  const id = crypto.randomUUID()

  const result = await requestFor(pool)
    .input('id', sql.UniqueIdentifier, id)
    .input('name', sql.NVarChar(200), input.name)
    .query(`
      INSERT INTO dbo.Teams (Id, Name)
      OUTPUT ${TEAM_COLUMNS}
      VALUES (@id, @name)
    `)

  return mapTeam(result.recordset[0])
}

export async function updateTeam(id: string, input: UpdateTeamInput): Promise<Team> {
  const pool = await getPool()

  const result = await requestFor(pool)
    .input('id', sql.UniqueIdentifier, id)
    .input('name', sql.NVarChar(200), input.name)
    .query(`
      UPDATE dbo.Teams
      SET Name = @name, UpdatedAt = SYSUTCDATETIME()
      OUTPUT ${TEAM_COLUMNS}
      WHERE Id = @id
    `)

  if (!result.recordset[0]) {
    throw ApiError.notFound('Team')
  }

  return mapTeam(result.recordset[0])
}

export async function deleteTeam(id: string): Promise<void> {
  const pool = await getPool()
  const result = await requestFor(pool)
    .input('id', sql.UniqueIdentifier, id)
    .query('DELETE FROM dbo.Teams WHERE Id = @id')

  if (result.rowsAffected[0] === 0) {
    throw ApiError.notFound('Team')
  }
}

export async function getTeam(id: string): Promise<Team> {
  const pool = await getPool()
  const result = await requestFor(pool)
    .input('id', sql.UniqueIdentifier, id)
    .query(`SELECT ${TEAM_COLUMNS} FROM dbo.Teams WHERE Id = @id`)

  if (!result.recordset[0]) {
    throw ApiError.notFound('Team')
  }

  return mapTeam(result.recordset[0])
}
