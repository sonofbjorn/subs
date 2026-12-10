import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import sql from 'mssql'

export interface Migration {
  version: string
  name: string
  sql: string
}

export interface MigrationTransaction {
  execute(sqlText: string, params?: Record<string, unknown>): Promise<void>
}

export interface MigrationExecutor {
  ensureSchemaVersions(): Promise<void>
  getAppliedVersions(): Promise<string[]>
  transaction<T>(work: (tx: MigrationTransaction) => Promise<T>): Promise<T>
}

export interface RunOptions {
  dryRun?: boolean
}

export const SCHEMA_VERSIONS_DDL = `
IF OBJECT_ID(N'dbo.SchemaVersions', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.SchemaVersions (
    Version NVARCHAR(20) NOT NULL CONSTRAINT PK_SchemaVersions PRIMARY KEY,
    AppliedAt DATETIME2 NOT NULL CONSTRAINT DF_SchemaVersions_AppliedAt DEFAULT SYSUTCDATETIME()
  );
END;
`

const RECORD_MIGRATION_SQL = `
INSERT INTO dbo.SchemaVersions (Version) VALUES (@version);
`

export function planMigrations(migrations: Migration[], appliedVersions: string[]): Migration[] {
  const applied = new Set(appliedVersions)
  const seen = new Set<string>()
  const sorted = [...migrations].sort((a, b) => a.version.localeCompare(b.version))

  for (const migration of sorted) {
    if (seen.has(migration.version)) {
      throw new Error(`Duplicate migration version: ${migration.version}`)
    }
    seen.add(migration.version)
  }

  return sorted.filter(migration => !applied.has(migration.version))
}

export async function runMigrations(
  executor: MigrationExecutor,
  migrations: Migration[],
  options: RunOptions = {},
): Promise<Migration[]> {
  await executor.ensureSchemaVersions()
  const applied = await executor.getAppliedVersions()
  const pending = planMigrations(migrations, applied)

  if (options.dryRun) {
    return pending
  }

  for (const migration of pending) {
    await executor.transaction(async tx => {
      await tx.execute(migration.sql)
      await tx.execute(RECORD_MIGRATION_SQL, { version: migration.version })
    })
  }

  return pending
}

export async function loadMigrations(directory: string): Promise<Migration[]> {
  const files = (await readdir(directory))
    .filter(file => /^\d+_.+\.sql$/.test(file))
    .sort((a, b) => a.localeCompare(b))

  return Promise.all(
    files.map(async file => ({
      version: file.split('_')[0],
      name: file,
      sql: await readFile(path.join(directory, file), 'utf8'),
    })),
  )
}

export class MssqlExecutor implements MigrationExecutor {
  private readonly pool: sql.ConnectionPool

  constructor(connectionString: string) {
    this.pool = new sql.ConnectionPool(connectionString)
  }

  async connect(): Promise<void> {
    await this.pool.connect()
  }

  async close(): Promise<void> {
    await this.pool.close()
  }

  async ensureSchemaVersions(): Promise<void> {
    await this.pool.request().query(SCHEMA_VERSIONS_DDL)
  }

  async getAppliedVersions(): Promise<string[]> {
    const result = await this.pool.request().query<{ Version: string }>(
      'SELECT Version FROM dbo.SchemaVersions ORDER BY Version',
    )
    return result.recordset.map(row => row.Version)
  }

  async transaction<T>(work: (tx: MigrationTransaction) => Promise<T>): Promise<T> {
    const transaction = new sql.Transaction(this.pool)
    await transaction.begin()
    try {
      const result = await work({
        execute: async (sqlText, params) => {
          const request = new sql.Request(transaction)
          for (const [name, value] of Object.entries(params ?? {})) {
            request.input(name, value)
          }
          await request.query(sqlText)
        },
      })
      await transaction.commit()
      return result
    } catch (error) {
      await transaction.rollback()
      throw error
    }
  }
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2))
  const dryRun = args.has('--dry-run')
  const connectionString = process.env.SQL_CONNECTION_STRING

  if (!connectionString) {
    console.error(
      'SQL_CONNECTION_STRING is not set. Add it to api/local.settings.json, export it, or use the pipeline secret.',
    )
    process.exitCode = 1
    return
  }

  const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'migrations')
  const migrations = await loadMigrations(directory)
  const executor = new MssqlExecutor(connectionString)

  try {
    await executor.connect()
    const pending = await runMigrations(executor, migrations, { dryRun })

    if (pending.length === 0) {
      console.log('No pending migrations.')
    } else {
      const verb = dryRun ? 'Would apply' : 'Applied'
      for (const migration of pending) {
        console.log(`${verb} ${migration.version} (${migration.name})`)
      }
    }
  } finally {
    await executor.close()
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href

if (invokedDirectly) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
