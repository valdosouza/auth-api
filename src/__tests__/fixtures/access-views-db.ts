// A MONTAGEM COMUM dos descartáveis das views do veredito (auth-api:AUTH.E2.P5, ficha §5): nunca `setes_central` nem `setes_*` reais.
//   - central falso `auth_api_adv_<prefixo>_<tag>_central`: a ESTRUTURA (`CREATE TABLE … LIKE setes_central.<t>`) de toda tabela que a
//     auth-api lê lá (`CENTRAL_READS`) e das que o texto das views lê;
//   - a casa `auth_api_adv_<prefixo>_<tag>` pelas migrations (a credencial mora aqui);
//   - o cliente falso `…_cli` com a ESTRUTURA de `setes_setes` (licença, concessão, menu);
//   - `applyViews()` aplica o TEXTO da auth-api (`auth-api/access-views`): o central na etapa window (catálogo, vínculo, par) e o cliente
//     qualificado — a conta administrativa da suíte é a DEFINER.
// `drop()` só apaga os três nomes desta montagem (conferidos pelo padrão).
import crypto from 'crypto'
import mysql, { Connection } from 'mysql2/promise'
import type { AuthDbConfig } from '../../db/config'
import { runMigrations } from '../../db/migrations'
import { CENTRAL_READS } from '../../login/central-readiness'
import { centralViewStatements, tenantViewStatements, type CentralStage } from '../../access-views'
import { ensureInterfaceVendorOnly } from './interface-vendor-only'

export const CENTRAL_TABLES: readonly string[] = Object.freeze([...new Set([
  ...Object.keys(CENTRAL_READS).filter(t => !t.startsWith('vw_')),
  'tb_user', 'tb_entity', 'tb_institution', 'tb_institution_has_user', 'tb_interface', 'tb_interface_has_privilege', 'tb_privilege',
  'tb_interface_has_config', 'tb_interface_has_field',
])])
export const CLIENT_TABLES: readonly string[] = Object.freeze(['tb_institution_has_interface', 'tb_user_has_privilege', 'tb_module', 'tb_module_has_interface'])

export interface AccessDb {
  root: Connection
  central: string
  auth: string
  cli: string
  admin: { user: string; password: string }
  host: string
  port: number
  cfg(database: string): AuthDbConfig
  /** `` `central`.`t` `` */
  C(t: string): string
  rows(sql: string, params?: unknown[]): Promise<any[]>
  applyViews(stage?: CentralStage | 'all'): Promise<void>
  drop(): Promise<void>
}

export async function createAccessDb(prefix: string): Promise<AccessDb> {
  if (!/^[a-z0-9]{1,12}$/.test(prefix)) throw new Error(`prefixo inválido: ${prefix}`)
  const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env')
  const host = process.env.DB_HOST ?? '127.0.0.1'
  const port = Number(process.env.DB_PORT ?? 3306)
  const tag = crypto.randomBytes(3).toString('hex')
  const auth = `auth_api_adv_${prefix}_${tag}`
  const central = `${auth}_central`
  const cli = `${auth}_cli`
  const mine = new RegExp(`^auth_api_adv_${prefix}_[0-9a-f]{6}(_central|_cli)?$`)
  const root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true, charset: 'utf8mb4' })
  await root.query(`SET time_zone = '+00:00'`)
  const cfg = (database: string): AuthDbConfig => ({ host, port, user: admin.user, password: admin.password, database })
  const C = (t: string) => `\`${central}\`.\`${t}\``
  const rows = async (sql: string, params: unknown[] = []) => (await root.query<any[]>(sql, params))[0] as any[]

  await root.query(`CREATE DATABASE \`${central}\` CHARACTER SET utf8mb4`)
  for (const t of CENTRAL_TABLES) await root.query(`CREATE TABLE ${C(t)} LIKE \`setes_central\`.\`${t}\``)
  await ensureInterfaceVendorOnly(root, central)   // a forma final do script central 89 (auth-api:AUTH.E4.P1)
  await root.query(`CREATE DATABASE \`${cli}\` CHARACTER SET utf8mb4`)
  for (const t of CLIENT_TABLES) await root.query(`CREATE TABLE \`${cli}\`.\`${t}\` LIKE \`setes_setes\`.\`${t}\``)
  await runMigrations(cfg(auth))

  return {
    root, central, auth, cli, admin, host, port, cfg, C, rows,
    async applyViews(stage: CentralStage | 'all' = 'all') {
      const central_ = stage === 'all' ? centralViewStatements({ central, auth, stage: 'window' })
        : centralViewStatements({ central, auth, stage })
      for (const s of central_) await root.query(s)
      if (stage === 'all') for (const s of tenantViewStatements({ central, tenant: cli })) await root.query(s)
    },
    async drop() {
      for (const db of [auth, central, cli]) {
        if (!mine.test(db)) throw new Error(`recusa apagar ${db}`)
        await root.query(`DROP DATABASE IF EXISTS \`${db}\``)
      }
      await root.end()
    },
  }
}

/** As linhas que seguram o veredito (`now` fixo): o que cada teste ao vivo precisa para começar. */
export const NOW = '2026-12-13 10:00:00'

export async function seedInstitution(db: AccessDb, id: number, schema: string, name = `Inst${id}`): Promise<void> {
  await db.root.query(`INSERT INTO ${db.C('tb_entity')} (id, name_company, nick_trade, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, [id, name, name, NOW, NOW])
  await db.root.query(`INSERT INTO ${db.C('tb_institution')} (id, schema_name, source_kind, active, deleted) VALUES (?, ?, 'W', 'S', 'N')`, [id, schema])
}

export async function seedUser(db: AccessDb, id: number, opts: { credential?: boolean; passwordSetAt?: string | null } = {}): Promise<void> {
  await db.root.query(`INSERT INTO ${db.C('tb_entity')} (id, name_company, nick_trade, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, [id, `U${id}`, `U${id}`, NOW, NOW])
  await db.root.query(`INSERT INTO ${db.C('tb_user')} (id, active, created_at, updated_at) VALUES (?, 'S', ?, ?)`, [id, NOW, NOW])
  if (opts.credential !== false) {
    await db.root.query(`INSERT INTO \`${db.auth}\`.tb_user_credential (tb_user_id, login_email, password_hash, password_set_at, created_at)
      VALUES (?, ?, ?, ?, ?)`, [id, `u${id}@teste.com`, 'a'.repeat(32), opts.passwordSetAt ?? null, NOW])
  }
}

export async function seedLink(db: AccessDb, institutionId: number, userId: number, kind: string): Promise<void> {
  await db.root.query(`INSERT INTO ${db.C('tb_institution_has_user')} (tb_institution_id, tb_user_id, kind, active, created_at, updated_at)
    VALUES (?, ?, ?, 'S', ?, ?)`, [institutionId, userId, kind, NOW, NOW])
}
