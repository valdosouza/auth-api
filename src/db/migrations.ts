import fs from 'fs'
import path from 'path'
import mysql, { Connection } from 'mysql2/promise'
import { logger } from '../log'
import { AuthDbConfig, assertAuthDbName } from './config'
import { STRICT_SESSION_SQL, assertSqlModeOfHouse, assertServerSqlModeClean, forbiddenSqlModesIn } from './sql-mode'

/**
 * Executor de migrations do banco `auth_api` (PADROES_BANCO §11 regras 2 e 14), molde do núcleo `fiscal-api/src/db/migrations.ts`:
 *  - `_migrations (project, version)` com namespace `auth-api`;
 *  - trava nomeada `<banco>:migrations` (duas instâncias sobem juntas);
 *  - conexão PRÓPRIA na sessão estrita da casa, conferida antes e depois de cada arquivo (D-NE173);
 *  - versão repetida nos arquivos, nome de arquivo fora do padrão ou versão aplicada com OUTRO nome = falha alta (regra 14).
 *
 * CÓPIA GÊMEA (parecer do guardião, 2026-11-15): o núcleo `fiscal-api/src/db/` tem a mesma peça. Até virar biblioteca comum
 * (candidata `setes-db`, Futuro da árvore da auth-api), toda mudança aqui muda lá no MESMO passo, e vice-versa.
 */
export const MIGRATIONS_PROJECT = 'auth-api'
/** Resolve igual de src/db (tsx) e dist/db (node). */
export const MIGRATIONS_DIR = path.resolve(__dirname, '..', '..', 'src', 'migrations', 'sql')

const FILE_RE = /^(\d{3})_([a-z0-9_]+)\.sql$/

export interface MigrationFile { version: string; name: string; file: string }

/** Os arquivos da pasta, em ordem, validados (padrão `NNN_nome.sql`, versão única). */
export function listMigrationFiles(dir: string = MIGRATIONS_DIR, names?: string[]): MigrationFile[] {
  const all = names ?? (fs.existsSync(dir) ? fs.readdirSync(dir) : null)
  if (!all) throw new Error(`Pasta de migrations inexistente: ${dir}`)
  const out: MigrationFile[] = []
  const seen = new Map<string, string>()
  for (const file of all.filter(f => f.endsWith('.sql')).sort()) {
    const m = FILE_RE.exec(file)
    if (!m) throw new Error(`Migration com nome fora do padrão NNN_nome.sql: ${file}`)
    const [, version, name] = m
    const other = seen.get(version)
    if (other) throw new Error(`Versão de migration repetida ${version}: ${other} e ${file} — numerar conferindo o main (PADROES_BANCO §11.14)`)
    seen.set(version, file)
    out.push({ version, name, file })
  }
  return out
}

/** Corte de comandos (regra do setes-api e do núcleo): tira comentário de linha e corta em linha que termina com ';'. */
export function splitStatements(sql: string): string[] {
  sql = sql.replace(/--[^\n]*\n/g, '\n')
  const out: string[] = []
  let cur = ''
  let inBlock = false
  for (const line of sql.split('\n')) {
    const t = line.trim().toUpperCase()
    if (t === 'BEGIN') inBlock = true
    if (t === 'END;') inBlock = false
    cur += line + '\n'
    if (!inBlock && line.trim().endsWith(';')) {
      const s = cur.trim().replace(/;$/, '').trim()
      if (s) out.push(s)
      cur = ''
    }
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/** Cada versão aplicada tem de ser a do arquivo, com o MESMO nome (regra 14). */
export function assertAppliedMatchFiles(applied: { version: string; name: string }[], files: MigrationFile[]): void {
  const byVersion = new Map(files.map(f => [f.version, f]))
  for (const a of applied) {
    const f = byVersion.get(String(a.version))
    if (!f) throw new Error(`O banco tem a migration ${a.version}_${a.name}, que este código não conhece — banco à frente do código; não sobe`)
    if (f.name !== a.name) throw new Error(`A migration ${a.version} foi aplicada como '${a.name}' e o arquivo é '${f.name}' — nome trocado; não sobe`)
  }
}

export const MIGRATIONS_TABLE_DDL = `CREATE TABLE IF NOT EXISTS \`_migrations\` (
  \`project\`    VARCHAR(40)  NOT NULL COMMENT 'Namespace do dono das migrations (auth-api)',
  \`version\`    VARCHAR(10)  NOT NULL COMMENT 'Número do arquivo NNN',
  \`name\`       VARCHAR(255) NOT NULL COMMENT 'Nome do arquivo sem o número',
  \`applied_at\` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT 'Instante UTC da aplicação',
  PRIMARY KEY (\`project\`, \`version\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Migrations aplicadas no banco da auth-api'`

/** Cria o banco se faltar, garante `_migrations` e aplica o que falta. Devolve o que aplicou. */
export async function runMigrations(cfg: AuthDbConfig, dir: string = MIGRATIONS_DIR): Promise<string[]> {
  assertAuthDbName(cfg.database)
  const files = listMigrationFiles(dir)
  const conn: Connection = await mysql.createConnection({ host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, timezone: 'Z' })
  const applied: string[] = []
  const lock = `${cfg.database}:migrations`
  try {
    await conn.query(`SET time_zone = '+00:00'`)
    const [inherited] = await conn.query<any[]>(`SELECT @@SESSION.sql_mode AS m`)
    const inheritedBad = forbiddenSqlModesIn(String(inherited[0]?.m ?? ''))
    if (inheritedBad.length) throw new Error(`O sql_mode herdado pelo executor traz ${inheritedBad.join(' e ')} — nada aplicado (D-NE174/D-NE175)`)
    await conn.query(STRICT_SESSION_SQL)
    const [mode] = await conn.query<any[]>(`SELECT @@SESSION.sql_mode AS m, @@GLOBAL.sql_mode AS g`)
    assertSqlModeOfHouse(String(mode[0]?.m ?? ''), 'do executor de migrations (nada aplicado)')
    assertServerSqlModeClean(String(mode[0]?.g ?? ''), 'no executor de migrations — nada aplicado')
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${cfg.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
    await conn.query(`USE \`${cfg.database}\``)
    const [got] = await conn.query<any[]>(`SELECT GET_LOCK(?, 60) AS ok`, [lock])
    if (Number(got[0]?.ok) !== 1) throw new Error('Outra instância está aplicando migrations há mais de 60 s — abortado')
    try {
      await conn.query(MIGRATIONS_TABLE_DDL)
      const [rows] = await conn.query<any[]>(`SELECT version, name FROM \`_migrations\` WHERE project = ?`, [MIGRATIONS_PROJECT])
      assertAppliedMatchFiles(rows.map(r => ({ version: String(r.version), name: String(r.name) })), files)
      const done = new Set(rows.map(r => String(r.version)))
      for (const m of files) {
        if (done.has(m.version)) continue
        const sql = fs.readFileSync(path.join(dir, m.file), 'utf8')
        for (const st of splitStatements(sql)) await conn.query(st)
        const [after] = await conn.query<any[]>(`SELECT @@SESSION.sql_mode AS m`)
        assertSqlModeOfHouse(String(after[0]?.m ?? ''), `do executor depois de ${m.file} (não registrada — D-NE173)`)
        await conn.query(`INSERT INTO \`_migrations\` (project, version, name) VALUES (?, ?, ?)`, [MIGRATIONS_PROJECT, m.version, m.name])
        applied.push(`${MIGRATIONS_PROJECT}/${m.version}_${m.name}`)
        logger.info(`Migration aplicada: ${m.version} - ${m.name}`, { database: cfg.database })
      }
    } finally {
      await conn.query(`SELECT RELEASE_LOCK(?)`, [lock])
    }
  } finally {
    await conn.end()
  }
  return applied
}
