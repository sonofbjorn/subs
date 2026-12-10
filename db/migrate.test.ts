import { describe, it, expect } from 'vitest'
import {
  planMigrations,
  runMigrations,
  type Migration,
  type MigrationExecutor,
  type MigrationTransaction,
} from './migrate'

function migration(version: string): Migration {
  return { version, name: `${version}_test.sql`, sql: `SELECT '${version}'` }
}

class FakeExecutor implements MigrationExecutor {
  applied: string[] = []
  executed: string[] = []
  failWhenSqlContains?: string

  async ensureSchemaVersions(): Promise<void> {
    // no-op
  }

  async getAppliedVersions(): Promise<string[]> {
    return [...this.applied]
  }

  async transaction<T>(work: (tx: MigrationTransaction) => Promise<T>): Promise<T> {
    const staged: string[] = []
    let stagedVersion: string | undefined

    const tx: MigrationTransaction = {
      execute: async (sqlText, params) => {
        if (this.failWhenSqlContains && sqlText.includes(this.failWhenSqlContains)) {
          throw new Error('forced failure')
        }
        staged.push(sqlText)
        if (params?.version) {
          stagedVersion = String(params.version)
        }
      },
    }

    const result = await work(tx)
    this.executed.push(...staged)
    if (stagedVersion) {
      this.applied.push(stagedVersion)
    }
    return result
  }
}

describe('planMigrations', () => {
  it('sorts by version and skips applied migrations', () => {
    const pending = planMigrations([migration('003'), migration('001'), migration('002')], ['001'])
    expect(pending.map(item => item.version)).toEqual(['002', '003'])
  })

  it('rejects duplicate versions', () => {
    expect(() => planMigrations([migration('001'), migration('001')], [])).toThrow('Duplicate migration version')
  })
})

describe('runMigrations', () => {
  it('applies pending migrations once and records versions', async () => {
    const executor = new FakeExecutor()
    const migrations = [migration('001'), migration('002')]

    await runMigrations(executor, migrations)
    expect(executor.applied).toEqual(['001', '002'])

    const secondRun = await runMigrations(executor, migrations)
    expect(secondRun).toEqual([])
    expect(executor.applied).toEqual(['001', '002'])
  })

  it('reports pending migrations in dry-run without applying them', async () => {
    const executor = new FakeExecutor()
    const pending = await runMigrations(executor, [migration('001')], { dryRun: true })

    expect(pending.map(item => item.version)).toEqual(['001'])
    expect(executor.applied).toEqual([])
    expect(executor.executed).toEqual([])
  })

  it('rolls back a failing migration and does not record it', async () => {
    const executor = new FakeExecutor()
    executor.failWhenSqlContains = 'SELECT \'002\''

    await expect(runMigrations(executor, [migration('001'), migration('002')])).rejects.toThrow('forced failure')

    expect(executor.applied).toEqual(['001'])
    expect(executor.executed.some(statement => statement.includes("SELECT '002'"))).toBe(false)
  })
})
