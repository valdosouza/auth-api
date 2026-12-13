import fs from 'fs'
import path from 'path'
import type { Pool } from 'mysql2/promise'
import { splitStatements } from 'setes-db/migrations'
import { MIGRATIONS_DIR } from '../db/migrations'
import { CUTOVER_TABLE } from './with-access-write'

/**
 * A SONDA DO FATO DA JANELA no boot (auth-api:AUTH.E2.P4, mudança 2; PADROES_BANCO §11 regra 15). O `_migrations` prova que a 003 RODOU,
 * não que o fato continua lá (`DROP TRIGGER` por quem tem ALL, dump `--skip-triggers`, restauração). O serviço NÃO sobe sem:
 *   - a linha `id = 1` de `tb_access_write_cutover` (o valor pode ser NULL — é o estado de antes da janela);
 *   - os três gatilhos da 003 pelo NOME, na tabela certa, BEFORE, no evento certo e com o CORPO da migration, normalizado
 *     (`normalizeTriggerBody`), em `information_schema.TRIGGERS` filtrado por `EVENT_OBJECT_SCHEMA` (no MariaDB 10.4 o `TRIGGER_SCHEMA`
 *     varre todos os bancos). A conta do serviço tem ALL no `auth_api`, que inclui o TRIGGER que o `information_schema` pede para mostrá-los;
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

/** Os gatilhos que a 003 CRIA — a lista é a própria migration (uma fonte só). */
export function cutoverTriggerSpecs(dir: string = MIGRATIONS_DIR): CutoverTriggerSpec[] {
  return splitStatements(fs.readFileSync(path.join(dir, CUTOVER_MIGRATION_FILE), 'utf8'))
    .map(s => /^CREATE TRIGGER `(trg_\w+)` BEFORE (INSERT|UPDATE|DELETE) ON `(\w+)`\s+FOR EACH ROW\s+([\s\S]+)$/.exec(s))
    .filter((m): m is RegExpExecArray => !!m)
    .map(m => Object.freeze({ name: m[1], table: m[3], event: m[2] as CutoverTriggerSpec['event'], body: normalizeTriggerBody(m[4]) }))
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
    throw new Error(`Fato da janela de escrita do acesso incompleto — ${problems.join('; ')} — reaplique a migration 003 `
      + '(sem ela os escritores de acesso não têm a cerca da PADROES §11 regra 10; confira também o privilégio TRIGGER da conta do serviço)')
  }
  return `fato da janela: linha id = 1, ${CUTOVER_CHECKS.length} CHECKs e 3 gatilhos conferidos`
}
