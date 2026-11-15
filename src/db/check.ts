import type { Pool } from 'mysql2/promise'
import { assertAuthDbName } from './config'
import { MIGRATIONS_PROJECT, MigrationFile, assertAppliedMatchFiles } from './migrations'

/**
 * A conferência do banco no boot (AUTH.E2.P1.T1): a conexão está no banco PEDIDO (e ele é `auth_api` ou a cópia descartável), o banco
 * tem `_migrations` e ali estão TODAS as migrations deste código, com o mesmo nome, e nenhuma que ele não conheça. Qualquer diferença =
 * o serviço não sobe.
 */
export async function assertAuthDatabase(
  pool: Pick<Pool, 'query'>, expected: string, files: MigrationFile[],
): Promise<{ database: string; versions: string[] }> {
  assertAuthDbName(expected)
  const [cur] = await pool.query<any[]>('SELECT DATABASE() AS db')
  const database = String(cur[0]?.db ?? '')
  if (database !== expected) {
    throw new Error(`A conexão está no banco '${database || 'nenhum'}', não no '${expected}' — a auth-api só sobe no banco dela (D-AU4)`)
  }
  let rows: any[]
  try {
    [rows] = await pool.query<any[]>('SELECT version, name FROM `_migrations` WHERE project = ? ORDER BY version', [MIGRATIONS_PROJECT])
  } catch (err) {
    throw new Error(`O banco '${expected}' não tem _migrations legível (${err instanceof Error ? err.message : String(err)}) — rode as migrations`)
  }
  const applied = rows.map(r => ({ version: String(r.version), name: String(r.name) }))
  assertAppliedMatchFiles(applied, files)
  const have = new Set(applied.map(a => a.version))
  const missing = files.filter(f => !have.has(f.version)).map(f => f.file)
  if (missing.length) throw new Error(`O banco '${expected}' não tem as migrations ${missing.join(', ')} — não sobe`)
  return { database, versions: applied.map(a => a.version) }
}
