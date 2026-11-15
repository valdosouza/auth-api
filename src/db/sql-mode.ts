/**
 * O modo da sessão da casa (PADROES_BANCO §11 regra 11 (e); D-NE172…D-NE175), reescrito na auth-api a partir do núcleo
 * `fiscal-api/src/db/pool.ts` — a auth-api não depende do pacote fiscal (ficha do AUTH.E2.P1 §5: o núcleo é que vai consumir a
 * auth-api, nunca o contrário).
 *
 *  - `STRICT_ALL_TABLES` SOMADO ao modo do servidor (sem ele o motor trunca o texto maior que a coluna antes do CHECK);
 *  - `NO_BACKSLASH_ESCAPES` e `ANSI_QUOTES` RECUSADOS (quebram o escape do driver nos parâmetros e o sentido das aspas) — a sessão os
 *    retira, junto dos modos combinados que os trazem; o servidor que os tem no modo GLOBAL não sobe.
 *
 * CÓPIA GÊMEA (parecer do guardião, 2026-11-15): o núcleo `fiscal-api/src/db/` tem a mesma peça. Até virar biblioteca comum
 * (candidata `setes-db`, Futuro da árvore da auth-api), toda mudança aqui muda lá no MESMO passo, e vice-versa.
 */
export const REQUIRED_SQL_MODE = 'STRICT_ALL_TABLES'

export const FORBIDDEN_SQL_MODES = Object.freeze(['NO_BACKSLASH_ESCAPES', 'ANSI_QUOTES'] as const)

/** O que o SET da sessão retira do modo herdado: os proibidos e os combinados do MariaDB que os reativam. */
export const SQL_MODES_STRIPPED_FROM_SESSION = Object.freeze([
  'NO_BACKSLASH_ESCAPES', 'ANSI_QUOTES', 'ANSI', 'ORACLE', 'MSSQL', 'POSTGRESQL', 'DB2', 'MAXDB',
] as const)

const strippedInheritedMode = SQL_MODES_STRIPPED_FROM_SESSION.reduce(
  (expr, item) => `REPLACE(${expr}, ',${item},', ',')`, `CONCAT(',', @@SESSION.sql_mode, ',')`)

/** O comando que toda conexão nova (pool e executor) roda: herdado sem os proibidos + o estrito. */
export const STRICT_SESSION_SQL =
  `SET SESSION sql_mode = CONCAT_WS(',', NULLIF(TRIM(BOTH ',' FROM ${strippedInheritedMode}), ''), '${REQUIRED_SQL_MODE}')`

function items(sqlMode: string): string[] {
  return String(sqlMode ?? '').split(',').map(m => m.trim().toUpperCase()).filter(Boolean)
}

export function sqlModeIsStrict(sqlMode: string): boolean {
  return items(sqlMode).includes(REQUIRED_SQL_MODE)
}

export function forbiddenSqlModesIn(sqlMode: string): string[] {
  const list = items(sqlMode)
  return FORBIDDEN_SQL_MODES.filter(f => list.includes(f))
}

/** Estrito presente E nenhum proibido — os dois problemas numa mensagem só. */
export function assertSqlModeOfHouse(sqlMode: string, who: string): void {
  const problems: string[] = []
  if (!sqlModeIsStrict(sqlMode)) problems.push(`a casa exige ${REQUIRED_SQL_MODE} (sem ele o motor trunca o texto maior que a coluna)`)
  const bad = forbiddenSqlModesIn(sqlMode)
  if (bad.length) problems.push(`traz ${bad.join(' e ')} — a casa o recusa (quebra o escape do driver e o sentido das aspas)`)
  if (problems.length) throw new Error(`Modo da sessão ${who} é '${sqlMode || 'vazio'}': ${problems.join('; ')}`)
}

/** O servidor com modo proibido no GLOBAL não sobe (D-NE174). */
export function assertServerSqlModeClean(globalMode: string, who: string): void {
  const bad = forbiddenSqlModesIn(globalMode)
  if (bad.length) {
    throw new Error(`O sql_mode GLOBAL do servidor (${who}) é '${globalMode}': traz ${bad.join(' e ')} — tire do servidor antes de subir (D-NE174)`)
  }
}
