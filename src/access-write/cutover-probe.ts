import fs from 'fs'
import path from 'path'
import type { Pool } from 'mysql2/promise'
import { splitStatements } from 'setes-db/migrations'
import { MIGRATIONS_DIR, listMigrationFiles } from '../db/migrations'
import { CUTOVER_TABLE } from './with-access-write'

/**
 * A SONDA DO FATO DA JANELA no boot (auth-api:AUTH.E2.P4, mudança 2; PADROES_BANCO §11 regra 15). O `_migrations` prova que a 003 RODOU,
 * não que o fato continua lá (`DROP TRIGGER` por quem tem ALL, dump `--skip-triggers`, restauração). O serviço NÃO sobe sem:
 *   - a linha `id = 1` de `tb_access_write_cutover` (o valor pode ser NULL — é o estado de antes da janela);
 *   - os três gatilhos do fato pelo NOME, na tabela certa, BEFORE, no evento certo e com o CORPO da ÚLTIMA migration que cria cada um
 *     (a 003 os criou; a 004 os refaz pela conta de migração — AUTH.E2.P7.T7), normalizado (`normalizeTriggerBody`), em
 *     `information_schema.TRIGGERS` filtrado por `EVENT_OBJECT_SCHEMA` (no MariaDB 10.4 o `TRIGGER_SCHEMA` varre todos os bancos). O
 *     `information_schema` só os mostra a quem tem TRIGGER: o boot roda a sonda pela conta de MIGRAÇÃO (`src/boot.ts`), não pela do serviço;
 *     lista vazia = recusa (falha fechada, nunca "conferido");
 *   - os dois CHECKs da 003 pelo nome (`ck_access_write_cutover_id`, `ck_access_write_cutover_deleted`).
 */
export const CUTOVER_MIGRATION_FILE = '003_access_write_cutover.sql'
export const CUTOVER_CHECKS = Object.freeze(['ck_access_write_cutover_deleted', 'ck_access_write_cutover_id'])

export type CutoverTriggerSpec = Readonly<{ name: string; table: string; event: 'INSERT' | 'UPDATE' | 'DELETE'; body: string }>

/**
 * O corpo de um gatilho na forma COMPARÁVEL: comentários fora de literais saem, espaços fora de literais viram UM espaço, pontas aparadas,
 * `;` final fora; literais intactos.
 * Origem: `setes-api src/migrations/f2a-freeze-triggers.ts:54-89` @ `aa94dc0` (a MESMA regra no setes-api e na nfse-api — PADROES §11
 * regra 15, gates do delta da Rodada 4 da F2a). Cópia, não import: a auth-api não lê a pasta irmã.
 */
export function normalizeTriggerBody(sql: string): string {
  let out = ''
  let quote: string | null = null
  let space = false
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]
    if (quote) {
      out += ch
      if (ch === quote) {
        if (sql[i + 1] === quote) out += sql[++i]                     // aspas dobradas = a própria aspa
        else quote = null
      } else if (ch === '\\' && quote !== '`' && i + 1 < sql.length) {
        out += sql[++i]
      }
      continue
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2)
      i = end < 0 ? sql.length : end + 1
      space = true
      continue
    }
    if ((ch === '-' && sql[i + 1] === '-' && (i + 2 >= sql.length || /\s/.test(sql[i + 2]))) || ch === '#') {
      const end = sql.indexOf('\n', i)
      i = end < 0 ? sql.length : end
      space = true
      continue
    }
    if (/\s/.test(ch)) { space = true; continue }
    if (space && out.length) out += ' '
    space = false
    out += ch
    if (ch === "'" || ch === '"' || ch === '`') quote = ch
  }
  return out.replace(/;$/, '').trim()
}

/** Os gatilhos da tabela que a migration `file` CRIA, cada um com o corpo da ÚLTIMA migration que o cria; a ordem é a de `file`. */
export function migrationTriggerSpecs(table: string, file: string, dir: string = MIGRATIONS_DIR): CutoverTriggerSpec[] {
  const parse = (f: string): CutoverTriggerSpec[] => splitStatements(fs.readFileSync(path.join(dir, f), 'utf8'))
    .map(s => /^CREATE TRIGGER `(trg_\w+)` BEFORE (INSERT|UPDATE|DELETE) ON `(\w+)`\s+FOR EACH ROW\s+([\s\S]+)$/.exec(s))
    .filter((m): m is RegExpExecArray => !!m && m[3] === table)
    .map(m => Object.freeze({ name: m[1], table: m[3], event: m[2] as CutoverTriggerSpec['event'], body: normalizeTriggerBody(m[4]) }))
  const latest = new Map<string, CutoverTriggerSpec>()
  for (const f of listMigrationFiles(dir)) for (const t of parse(f.file)) latest.set(t.name, t)
  return parse(file).map(t => latest.get(t.name) ?? t)
}

/**
 * Os gatilhos do fato — a lista são as próprias migrations (uma fonte só): os que a 003 CRIA, cada um com o corpo da ÚLTIMA migration que o
 * cria (AUTH.E2.P7.T7: a 004 os refaz pela conta de migração, com a lista positiva). A ordem é a da 003.
 */
export function cutoverTriggerSpecs(dir: string = MIGRATIONS_DIR): CutoverTriggerSpec[] {
  return migrationTriggerSpecs(CUTOVER_TABLE, CUTOVER_MIGRATION_FILE, dir)
}

/**
 * Os gatilhos (nome, tabela, BEFORE, evento e corpo normalizado) e os CHECKs (pelo nome) de UMA tabela, no banco `schema` — PADROES §11
 * regra 15: quem depende do gatilho o confere. O `information_schema` só os mostra a quem tem TRIGGER: lista vazia = recusa.
 */
export async function tableGuardProblems(q: Pick<Pool, 'query'>, schema: string, table: string, specs: readonly CutoverTriggerSpec[],
  checks: readonly string[]): Promise<string[]> {
  const problems: string[] = []
  const [trg] = await q.query<any[]>(
    `SELECT TRIGGER_NAME AS name, EVENT_OBJECT_TABLE AS tbl, EVENT_MANIPULATION AS ev, ACTION_TIMING AS timing, ACTION_STATEMENT AS body
       FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = ? AND EVENT_OBJECT_TABLE = ?`, [schema, table])
  const found = new Map<string, any>((trg as any[]).map(r => [String(r.name), r]))
  for (const t of specs) {
    const r = found.get(t.name)
    if (!r) { problems.push(`${t.name} ausente`); continue }
    if (String(r.tbl) !== t.table || String(r.ev).toUpperCase() !== t.event || String(r.timing).toUpperCase() !== 'BEFORE') {
      problems.push(`${t.name} diferente (${r.timing} ${r.ev} em ${r.tbl})`)
    } else if (normalizeTriggerBody(String(r.body ?? '')) !== t.body) {
      problems.push(`${t.name} diferente (o corpo não é o da migration)`)
    }
  }
  const [ck] = await q.query<any[]>(
    `SELECT CONSTRAINT_NAME AS name FROM information_schema.TABLE_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_TYPE = 'CHECK'`, [schema, table])
  const have = new Set((ck as any[]).map(r => String(r.name)))
  for (const c of checks) if (!have.has(c)) problems.push(`${c} ausente`)
  return problems
}

type Q = Pick<Pool, 'query'>

/** O que FALTA (ou está diferente) no banco conectado. Vazio = o fato está instalado como a 003 manda. */
export async function accessWriteCutoverProblems(q: Q, specs: CutoverTriggerSpec[] = cutoverTriggerSpecs()): Promise<string[]> {
  const problems: string[] = []
  if (specs.length !== 3) problems.push(`a 003 deveria criar 3 gatilhos (achou ${specs.length})`)
  let rowOk = false
  try {
    const [rows] = await q.query<any[]>(`SELECT \`id\` FROM \`${CUTOVER_TABLE}\` WHERE \`id\` = 1`)
    rowOk = (rows as any[]).length === 1
  } catch (err) {
    problems.push(`${CUTOVER_TABLE} ilegível (${String((err as any)?.code ?? (err as any)?.errno ?? 'erro')})`)
  }
  if (!rowOk && !problems.length) problems.push(`${CUTOVER_TABLE} sem a linha id = 1`)
  const [trg] = await q.query<any[]>(
    `SELECT TRIGGER_NAME AS name, EVENT_OBJECT_TABLE AS tbl, EVENT_MANIPULATION AS ev, ACTION_TIMING AS timing, ACTION_STATEMENT AS body
       FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = DATABASE() AND EVENT_OBJECT_TABLE = ?`, [CUTOVER_TABLE])
  const found = new Map<string, any>((trg as any[]).map(r => [String(r.name), r]))
  for (const t of specs) {
    const r = found.get(t.name)
    if (!r) { problems.push(`${t.name} ausente`); continue }
    if (String(r.tbl) !== t.table || String(r.ev).toUpperCase() !== t.event || String(r.timing).toUpperCase() !== 'BEFORE') {
      problems.push(`${t.name} diferente (${r.timing} ${r.ev} em ${r.tbl})`)
    } else if (normalizeTriggerBody(String(r.body ?? '')) !== t.body) {
      problems.push(`${t.name} diferente (o corpo não é o da migration)`)
    }
  }
  const [ck] = await q.query<any[]>(
    `SELECT CONSTRAINT_NAME AS name FROM information_schema.TABLE_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_TYPE = 'CHECK'`, [CUTOVER_TABLE])
  const checks = new Set((ck as any[]).map(r => String(r.name)))
  for (const c of CUTOVER_CHECKS) if (!checks.has(c)) problems.push(`${c} ausente`)
  return problems
}

/** Boot: faltando qualquer peça do fato, o serviço não sobe. */
export async function assertAccessWriteCutoverInstalled(q: Q): Promise<string> {
  const problems = await accessWriteCutoverProblems(q)
  if (problems.length) {
    throw new Error(`Fato da janela de escrita do acesso incompleto — ${problems.join('; ')} — reaplique as migrations 003 e 004 `
      + '(sem elas os escritores de acesso não têm a cerca da PADROES §11 regra 10; confira também o privilégio TRIGGER da conta de migração)')
  }
  return `fato da janela: linha id = 1, ${CUTOVER_CHECKS.length} CHECKs e 3 gatilhos conferidos`
}
