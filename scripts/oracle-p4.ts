// O ORÁCULO do AUTH.E2.P4 (D-AU30, mudança 12): a cópia gêmea dos escritores de acesso faz o MESMO que a origem no setes-api? Fora da suíte
// e do build (o `tsconfig.build.json` só compila `src/`; o jest só olha `src/`), rodado à mão, só LÊ o código do setes-api:
//   npx tsx --tsconfig D:\projetos\setes-api\tsconfig.json scripts/oracle-p4.ts --setes-api D:\projetos\setes-api
// O que faz:
//   1. confere o commit do setes-api; se não for `aa94dc0`, lista o diff dos arquivos dos escritores (ficha §1) e PARA se algum mudou —
//      no `src/server.ts` o escritor é só a linha do boot das estruturais (o resto do arquivo é de outros passos);
//   2. cria duas cópias gêmeas com o MESMO dado de partida — A (`auth_api_adv_p4_<tag>_or_a*`) e B (`…_or_b*`): central falso (a ESTRUTURA
//      das tabelas do `setes_central`, as views reescritas), dois clientes falsos e, na B, o banco da casa com o fato gravado e as procedures;
//   3. carrega os escritores do setes-api com o `pool` dele trocado ANTES do import por um que reescreve `setes_central` e os schemas de
//      cliente para a cópia A (conta administrativa); o logger e o aviso do convite dele viram dublês (sem efeito no import, sem e-mail);
//   4. roda a MESMA lista de entradas (uma por escritor da ficha §1) dos dois lados — os da auth-api na cópia B;
//   5. compara as linhas das tabelas tocadas (registro, vínculo, licença e concessão), com os instantes (`*_at`) reduzidos a "preenchido";
//   6. apaga as cópias (o nome conferido por expressão antes do DROP).
// Conta: a administrativa da suíte ao vivo (`AUTH_LIVE_ADMIN_USER`/`AUTH_LIVE_ADMIN_PASSWORD`) — nunca escreve fora de `auth_api_adv*`.
import 'dotenv/config'
import crypto from 'crypto'
import path from 'path'
import { execFileSync } from 'child_process'
import mysql from 'mysql2/promise'

const BASE_COMMIT = 'aa94dc0'
/** Os arquivos dos escritores da ficha §1 (setes-api `src/`). `server.ts` só pela linha do boot das estruturais. */
const WRITER_FILES = [
  'src/shared/user/index.ts', 'src/modules/users/users.service.ts', 'src/modules/users/users.repository.ts', 'src/shared/user/invite.ts',
  'src/modules/privileges/privileges.repository.ts', 'src/modules/privileges/privileges.service.ts',
  'src/modules/interfaces/interfaces.repository.ts', 'src/modules/interfaces/interfaces.service.ts',
  'src/shared/institution-interfaces/index.ts', 'src/modules/institutions/institutions.service.ts',
  'src/shared/auth/privilege-catalog.ts', 'src/shared/auth/delegable-interfaces.ts', 'src/shared/auth/privileges.ts',
]
const SERVER_WRITER_LINE = /grantStructuralInterfacesToActive/

/** As diferenças ESPERADAS (ficha §6 mudança 12) — ficam fora da comparação, cada uma com o motivo. */
const EXPECTED_DIFFERENCES = [
  'a pessoa e o ator (tb_entity, tb_user, tb_mailing, tb_entity_has_mailing): a auth-api não os grava (D-AU5) — a cópia B os recebe antes, como o setes-api faria',
  'o par CONFIGURAR por config (D-AU29): fica no setes-api — nenhuma entrada mexe em config',
  'a credencial: o setes-api grava tb_user.password*, a auth-api tb_user_credential (D-AU5) — fora das tabelas comparadas',
  'o código do erro: onde a origem recusa SEM código (400/404 sem `code` na resposta), a auth-api manda VALIDATION_FAILED/NOT_FOUND — '
    + 'aditivo, mesmo status e mesma mensagem (ADDITIVE_CODES)',
  'o admitUser em DUAS chamadas (D-AU33): a 1ª com e-mail novo dá 409 ACTOR_REQUIRED, a 2ª grava — a entrada da B faz as duas',
  'FORA do oráculo, com o motivo: o onboarding (cria o estabelecimento, que a auth-api não grava — a D-UC22 é provada no users.test) e a '
    + 'porta delegada da licença (sem par no setes-api @ aa94dc0 fora do serviço do Super — provada no license.test)',
]

/** Onde a origem lança o HttpError SEM código (a resposta sai sem `code`), a cópia põe o do catálogo pelo status — aditivo. */
const ADDITIVE_CODES: Record<number, string> = { 400: 'VALIDATION_FAILED', 404: 'NOT_FOUND' }

const COMPARED = {
  central: ['tb_privilege', 'tb_interface', 'tb_interface_has_privilege', 'tb_institution_has_user'],
  client: ['tb_institution_has_interface', 'tb_user_has_privilege'],
}
const CLIENT_TABLES = ['tb_institution_has_interface', 'tb_user_has_privilege', 'tb_module', 'tb_module_has_interface']

function fail(msg: string): never {
  console.error(`ORÁCULO PAROU: ${msg}`)
  process.exit(1)
}

function argValue(name: string): string {
  const i = process.argv.indexOf(name)
  const v = i >= 0 ? process.argv[i + 1] : undefined
  if (!v) fail(`falta ${name} <pasta>`)
  return v
}

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' })
}

/** (1) O setes-api andou? Lista o diff dos escritores e PARA se algum mudou. */
function checkWriters(repo: string): { head: string; notes: string[] } {
  const head = git(repo, 'rev-parse', '--short', 'HEAD').trim()
  const notes: string[] = []
  if (head.startsWith(BASE_COMMIT)) return { head, notes }
  const stat = git(repo, 'diff', '--stat', `${BASE_COMMIT}..HEAD`, '--', ...WRITER_FILES, 'src/server.ts').trim()
  console.log(`setes-api em ${head} (base ${BASE_COMMIT}); diff dos arquivos dos escritores:\n${stat || '  (nenhum)'}`)
  const changed = git(repo, 'diff', '--name-only', `${BASE_COMMIT}..HEAD`, '--', ...WRITER_FILES).trim()
  if (changed) fail(`escritores mudaram no setes-api desde ${BASE_COMMIT} — a cópia gêmea segue o que mudou lá (achado):\n${changed}`)
  const lines = (rev: string) => git(repo, 'show', `${rev}:src/server.ts`).split('\n').filter(l => SERVER_WRITER_LINE.test(l)).map(l => l.trim())
  const before = lines(BASE_COMMIT), after = lines('HEAD')
  if (JSON.stringify(before) !== JSON.stringify(after)) fail(`a linha do boot das estruturais mudou no src/server.ts:\n- ${before.join('\n- ')}\n+ ${after.join('\n+ ')}`)
  if (stat) notes.push(`src/server.ts mudou desde ${BASE_COMMIT} fora do escritor (a linha do boot das estruturais é a mesma: ${after.length} linha(s))`)
  return { head, notes }
}

const NOW = '2026-12-12 10:00:00'
const P = { INSERIR: 1, ALTERAR: 2, EXCLUIR: 3, VISUALIZAR: 6 }

interface Copy { central: string; cli1: string; cli7: string; house?: string; schema1: string; schema7: string }

async function main(): Promise<void> {
  const setesApi = path.resolve(argValue('--setes-api'))
  const { head, notes } = checkWriters(setesApi)
  const authHead = git(path.resolve(__dirname, '..'), 'rev-parse', '--short', 'HEAD').trim()
  const authDirty = git(path.resolve(__dirname, '..'), 'status', '--porcelain').trim().split('\n').filter(Boolean).length

  for (const k of Object.keys(process.env)) if (k.startsWith('SMTP_')) delete process.env[k]   // nenhum e-mail real, dos dois lados
  process.env.NODE_ENV = 'test'
  const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
  if (!admin.user) fail('AUTH_LIVE_ADMIN_USER ausente no .env')
  const host = process.env.DB_HOST ?? '127.0.0.1'
  const port = Number(process.env.DB_PORT ?? 3306)
  const tag = crypto.randomBytes(3).toString('hex')
  const pre = `auth_api_adv_p4_${tag}_or`
  const A: Copy = { central: `${pre}_a_central`, cli1: `${pre}_a_cli1`, cli7: `${pre}_a_cli7`, schema1: 'setes_oraclesetes', schema7: 'setes_oracleacme' }
  const B: Copy = { central: `${pre}_b_central`, cli1: `${pre}_b_cli1`, cli7: `${pre}_b_cli7`, house: `${pre}_b`, schema1: `${pre}_b_cli1`, schema7: `${pre}_b_cli7` }
  const all = [A.central, A.cli1, A.cli7, B.central, B.cli1, B.cli7, B.house!]
  const root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true, charset: 'utf8mb4', multipleStatements: false })
  const [[me]] = await root.query<any[]>('SELECT CURRENT_USER() AS u')
  const q = (sql: string, params: unknown[] = []) => root.query<any[]>(sql, params).then(r => r[0])

  const pools: { end(): Promise<void> }[] = []
  try {
    // ── (2) as cópias ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
    const centralTables = (await q(`SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'setes_central' AND TABLE_TYPE = 'BASE TABLE'`)).map((r: any) => r.t)
    const centralViews = (await q(`SELECT TABLE_NAME AS t FROM information_schema.VIEWS WHERE TABLE_SCHEMA = 'setes_central'`)).map((r: any) => r.t)
    for (const c of [A, B]) {
      for (const db of [c.central, c.cli1, c.cli7]) await q(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`)
      for (const t of centralTables) await q(`CREATE TABLE \`${c.central}\`.\`${t}\` LIKE \`setes_central\`.\`${t}\``)   // só a ESTRUTURA
      for (const v of centralViews) {
        const [[row]] = await root.query<any[]>(`SHOW CREATE VIEW \`setes_central\`.\`${v}\``)
        const body = String(row['Create View']).replace(/^CREATE .*?VIEW `[^`]+`(\.`[^`]+`)? AS /s, '').split('`setes_central`').join(`\`${c.central}\``)
        await q(`CREATE VIEW \`${c.central}\`.\`${v}\` AS ${body}`)
      }
      for (const db of [c.cli1, c.cli7]) for (const t of CLIENT_TABLES) await q(`CREATE TABLE \`${db}\`.\`${t}\` LIKE \`setes_setes\`.\`${t}\``)
    }
    const { runMigrations } = require('../src/db/migrations') as typeof import('../src/db/migrations')
    const { installTenantWriters } = require('../src/ops/tenant-writers') as typeof import('../src/ops/tenant-writers')
    await runMigrations({ host, port, user: admin.user, password: admin.password, database: B.house! })
    await installTenantWriters(root, { house: B.house!, definer: String(me.u), allowDisposable: true })
    await q(`UPDATE \`${B.house}\`.tb_access_write_cutover SET cutover_at = UTC_TIMESTAMP() WHERE id = 1`)   // o ATO, na cópia

    // o MESMO dado de partida nas duas cópias
    for (const c of [A, B]) {
      const C = (t: string) => `\`${c.central}\`.\`${t}\``
      for (const [id, name] of [[1, 'Setes'], [7, 'Acme'], [101, 'Super'], [130, 'Admin Acme'], [40, 'Ana'], [50, 'Leo'], [131, 'Nova']] as const) {
        if (id === 131 && c === A) continue   // o setes-api cria a pessoa nova; a auth-api a recebe pronta (D-AU33)
        await q(`INSERT INTO ${C('tb_entity')} (id, name_company, nick_trade, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, [id, name, name, NOW, NOW])
      }
      await q(`INSERT INTO ${C('tb_institution')} (id, schema_name, source_kind, active, deleted) VALUES (1, ?, 'W', 'S', 'N'), (7, ?, 'W', 'S', 'N')`, [c.schema1, c.schema7])
      const people: [number, string, boolean][] = [[101, 'super@or.test', true], [130, 'admin@or.test', true], [40, 'ana@or.test', true], [50, 'leo@or.test', true]]
      if (c === B) people.push([131, 'nova@or.test', false])
      for (const [id, email, hasPassword] of people) {
        await q(`INSERT INTO ${C('tb_user')} (id, active, created_at, updated_at${c === A && hasPassword ? ', password, password_set_at, password_author_role' : ''})
          VALUES (?, 'S', ?, ?${c === A && hasPassword ? ", '827CCB0EEA8A706C4C34A16891F84E7B', UTC_TIMESTAMP(), 'A'" : ''})`, [id, NOW, NOW])
        await q(`INSERT INTO ${C('tb_mailing')} (id, email, created_at, updated_at) VALUES (?, ?, ?, ?)`, [id, email, NOW, NOW])
        await q(`INSERT INTO ${C('tb_entity_has_mailing')} (tb_entity_id, tb_mailing_id, tb_mailing_group_id, created_at, updated_at) VALUES (?, ?, 2, ?, ?)`, [id, id, NOW, NOW])
        if (c === B && hasPassword) {
          await q(`INSERT INTO \`${B.house}\`.tb_user_credential (tb_user_id, login_email, password_hash, created_at) VALUES (?, ?, '827CCB0EEA8A706C4C34A16891F84E7B', UTC_TIMESTAMP())`, [id, email])
        }
      }
      await q(`INSERT INTO ${C('tb_institution_has_user')} (tb_institution_id, tb_user_id, kind, active, created_at, updated_at)
        VALUES (1, 101, 'super', 'S', ?, ?), (7, 130, 'admin', 'S', ?, ?), (7, 40, 'user', 'S', ?, ?), (1, 50, 'user', 'S', ?, ?)`, Array(8).fill(NOW))
      // + um verbo de id alto: o id do verbo novo (MAX+1) cai longe dos ids que o código dos produtos consome
      for (const [name, id] of [...Object.entries(P), ['RESERVA_ORACULO', 90] as const]) await q(`INSERT INTO ${C('tb_privilege')} (id, description, created_at, updated_at, deleted) VALUES (?, ?, ?, ?, 'N')`, [id, name, NOW, NOW])
      const ifaces: [number, string, string, number[]][] = [
        [10, 'customers', 'Cadastros', [P.INSERIR, P.ALTERAR, P.EXCLUIR, P.VISUALIZAR]], [12, 'report-x', 'Relatórios', [P.EXCLUIR]],
        [41, 'institution-interfaces', 'Super', [P.ALTERAR, P.VISUALIZAR]],
        [20, 'users', 'Administração', [P.ALTERAR, P.VISUALIZAR]], [21, 'modules', 'Administração', [P.VISUALIZAR]],
        [22, 'interface-configs', 'Administração', [P.VISUALIZAR]], [23, 'establishment', 'Administração', [P.VISUALIZAR]],
        [24, 'interface-fields', 'Administração', [P.VISUALIZAR]], [25, 'general-configs', 'Administração', [P.VISUALIZAR]],
      ]
      for (const [id, key, group, privs] of ifaces) {
        await q(`INSERT INTO ${C('tb_interface')} (id, group_default, i18n_key, description, kind, created_at, updated_at, deleted) VALUES (?, ?, ?, ?, 'T', ?, ?, 'N')`, [id, group, key, key, NOW, NOW])
        for (const p of privs) await q(`INSERT INTO ${C('tb_interface_has_privilege')} (tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted) VALUES (?, ?, 'S', ?, ?, 'N')`, [id, p, NOW, NOW])
      }
      for (const [db, inst, list] of [[c.cli1, 1, [10, 41]], [c.cli7, 7, [10, 23]]] as const) {
        for (const iface of list) await q(`INSERT INTO \`${db}\`.tb_institution_has_interface (tb_institution_id, tb_interface_id, active, created_at, updated_at, deleted) VALUES (?, ?, 'S', ?, ?, 'N')`, [inst, iface, NOW, NOW])
      }
    }

    // ── (3) o setes-api com o pool trocado ANTES do import ───────────────────────────────────────────────────────────────────────────
    const map: Record<string, string> = { setes_central: A.central, [A.schema1]: A.cli1, [A.schema7]: A.cli7 }
    const re = new RegExp(`\\b(${Object.keys(map).join('|')})\\b`, 'g')
    // reescreve e RECUSA o que sobrar: um `setes_*` não mapeado no SQL do setes-api iria ao banco REAL (gate socrático 2026-12-13)
    const rwText = (text: string): string => {
      const out = text.replace(re, m => map[m])
      const leak = /\bsetes_[a-z0-9_]+/i.exec(out)
      if (leak) throw new Error(`ORÁCULO: SQL do setes-api com schema não mapeado (${leak[0]}) — recusado antes do banco`)
      return out
    }
    const rw = (sql: any): any => typeof sql === 'string' ? rwText(sql) : sql && typeof sql.sql === 'string' ? { ...sql, sql: rwText(sql.sql) } : sql
    const realA = mysql.createPool({ host, port, user: admin.user, password: admin.password, database: A.central, connectionLimit: 5, decimalNumbers: true, timezone: 'Z' })
    realA.on('connection', (c: any) => { c.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ'); c.query(`SET time_zone = '+00:00'`) })
    pools.push(realA)
    const wrapConn = (c: any) => new Proxy(c, { get(t, p) {
      if (p === 'query' || p === 'execute') return (s: any, ...a: any[]) => t[p](rw(s), ...a)
      const v = t[p]; return typeof v === 'function' ? v.bind(t) : v
    } })
    const fakePool: any = new Proxy(realA as any, { get(t, p) {
      if (p === 'query' || p === 'execute') return (s: any, ...a: any[]) => t[p](rw(s), ...a)
      if (p === 'getConnection') return async () => wrapConn(await t.getConnection())
      const v = t[p]; return typeof v === 'function' ? v.bind(t) : v
    } })
    const inject = (rel: string, exports: Record<string, unknown>) => {
      const file = path.join(setesApi, 'src', ...rel.split('/'))
      require.cache[file] = { id: file, filename: file, loaded: true, exports: { __esModule: true, ...exports } } as any
    }
    const quiet = { info: () => undefined, warn: () => undefined, error: (m: string, meta?: unknown) => console.error(`[setes-api] ${m}`, meta ?? '') }
    inject('shared/db/connection.ts', { default: fakePool, getConnection: async (s: string) => { const c = await fakePool.getConnection(); await c.query(`USE \`${rw(s)}\``); return c } })
    inject('shared/logger/logger.ts', { default: quiet })
    const setesNotices: string[] = []
    inject('shared/user/invite-notice.ts', {
      notifyInvite: (userId: number, institutionId: number) => { setesNotices.push(`${userId}:${institutionId}`) },
      waitForPendingInviteNotices: async () => undefined,
    })
    let S: any
    try {
      S = {
        users: require(path.join(setesApi, 'src/modules/users/users.service.ts')),
        privileges: require(path.join(setesApi, 'src/modules/privileges/privileges.service.ts')),
        interfaces: require(path.join(setesApi, 'src/modules/interfaces/interfaces.service.ts')),
        license: require(path.join(setesApi, 'src/shared/institution-interfaces/index.ts')),
      }
    } catch (err) {
      fail(`o carregamento dos escritores do setes-api falhou (achado — não se contorna com cópia): ${err instanceof Error ? err.message : err}`)
    }
    // a troca PEGOU? (re-gate 2026-12-13: conferir pela própria chave do cache seria circular) — (a) o connection.ts do setes-api aparece UMA
    // vez no cache, e é o dublê; (b) uma LEITURA pelo código do setes-api acha o estabelecimento que só existe na cópia A (no central real o
    // schema `setes_oracleacme` não existe). Falhou qualquer um: para antes da 1ª escrita.
    const connEntries = Object.keys(require.cache).filter(k => /[\\/]setes-api[\\/]src[\\/]shared[\\/]db[\\/]connection\.ts$/i.test(k))
    if (connEntries.length !== 1 || (require.cache[connEntries[0]] as any).exports.default !== fakePool) {
      fail(`o pool do setes-api NÃO foi trocado com certeza (entradas do connection.ts no cache: ${JSON.stringify(connEntries)}) — nada foi escrito`)
    }
    const probe = await S.license.getInstitutionSchemaName(7)
    if (probe !== A.schema7) fail(`a leitura pelo setes-api não caiu na cópia A (schema do 7: ${JSON.stringify(probe)}) — nada foi escrito`)

    // ── a auth-api na cópia B ───────────────────────────────────────────────────────────────────────────────────────────────────────
    Object.assign(process.env, { DB_HOST: host, DB_PORT: String(port), DB_USER: admin.user, DB_PASSWORD: admin.password, AUTH_DB_NAME: B.house, AUTH_CENTRAL_DB: B.central })
    const conn = require('../src/db/connection') as typeof import('../src/db/connection')
    conn.setPool(null)
    pools.push({ end: () => conn.endPool() })
    // o mailer da auth-api vira dublê ANTES de quem o importa (as exportações compiladas não se reatribuem)
    const authNotices: string[] = []
    const mailerFile = require.resolve('../src/mail/mailer')
    const realMailer = require(mailerFile)
    require.cache[mailerFile] = { id: mailerFile, filename: mailerFile, loaded: true,
      exports: { ...realMailer, __esModule: true, sendMail: async (msg: { to: string }) => { authNotices.push(msg.to) } } } as any
    const { setRegistryDeclaration } = require('../src/registry/declaration') as typeof import('../src/registry/declaration')
    const { TEST_DECLARATION } = require('../src/__tests__/fixtures/registry-declaration') as typeof import('../src/__tests__/fixtures/registry-declaration')
    setRegistryDeclaration(TEST_DECLARATION)
    const Bu = require('../src/users/users.service') as typeof import('../src/users/users.service')
    const Bp = require('../src/user-privilege/user-privilege') as typeof import('../src/user-privilege/user-privilege')
    const Br = { ...require('../src/registry/privileges'), ...require('../src/registry/interfaces') } as typeof import('../src/registry/privileges') & typeof import('../src/registry/interfaces')
    const Bl = require('../src/license/license') as typeof import('../src/license/license')
    const { waitForPendingInviteNotices } = require('../src/link/invite-notice') as typeof import('../src/link/invite-notice')

    // ── (4) as entradas — uma por escritor da ficha §1 ───────────────────────────────────────────────────────────────────────────────
    const scope = (c: Copy, who: 'super' | 'admin7') => who === 'super'
      ? { isSuper: true, institutionId: 1, schemaName: c.schema1, userId: 101 }
      : { isSuper: false, institutionId: 7, schemaName: c.schema7, userId: 130 }
    const iface = { description: 'Oráculo', i18nKey: 'oracle-screen', kind: 'T' as const, groupDefault: 'Cadastros', position: null }
    type Step = { name: string; a: () => Promise<unknown>; b: () => Promise<unknown> }
    const steps: Step[] = [
      { name: 'createUser / admitUser — e-mail novo: credencial + vínculo ACEITO (o ator 131 nasce no setes-api; na B, pronto)',
        a: () => S.users.createUser(scope(A, 'admin7'), { nameCompany: 'Nova', nickTrade: 'Nova', email: 'nova@or.test', password: 'Frase longa e boa 9', active: 'S', kind: 'user' }),
        b: async () => {
          const first = await Bu.admitByEmail(scope(B, 'admin7') as any, { email: 'nova@or.test' }).catch((e: any) => e.code)
          if (first !== 'ACTOR_REQUIRED') throw new Error(`1ª chamada: esperava ACTOR_REQUIRED, veio ${JSON.stringify(first)}`)
          return Bu.admitActor(scope(B, 'admin7') as any, { userId: 131, email: 'nova@or.test', password: 'Frase longa e boa 9', kind: 'user' })
        } },
      { name: 'createUser / admitUser — e-mail que já é login: CONVITE pendente (inviteToInstitution) + aviso',
        a: () => S.users.createUser(scope(A, 'admin7'), { nameCompany: 'Leo', nickTrade: 'Leo', email: 'leo@or.test', active: 'S' }),
        b: () => Bu.admitByEmail(scope(B, 'admin7') as any, { email: 'leo@or.test' }) },
      { name: 'updateUserCascade / editUser — o "ativo" do vínculo (N e de volta S)',
        a: async () => {
          await S.users.editUser(scope(A, 'admin7'), 40, { nameCompany: 'Ana', nickTrade: 'Ana', email: 'ana@or.test', active: 'N' })
          await S.users.editUser(scope(A, 'admin7'), 131, { nameCompany: 'Nova', nickTrade: 'Nova', email: 'nova@or.test', active: 'N' })
          return S.users.editUser(scope(A, 'admin7'), 40, { nameCompany: 'Ana', nickTrade: 'Ana', email: 'ana@or.test', active: 'S' })
        },
        b: async () => {
          await Bu.editUser(scope(B, 'admin7') as any, 40, { active: 'N' })
          await Bu.editUser(scope(B, 'admin7') as any, 131, { active: 'N' })
          return Bu.editUser(scope(B, 'admin7') as any, 40, { active: 'S' })
        } },
      { name: 'saveUserPrivileges + setUserPrivileges — verbo leva o VISUALIZAR; a lista é a autoridade; vazia desliga',
        a: async () => {
          await S.users.saveUserPrivileges(scope(A, 'admin7'), 40, 10, [P.INSERIR], null)
          await S.users.saveUserPrivileges(scope(A, 'admin7'), 40, 10, [P.ALTERAR, P.EXCLUIR], null)
          await S.users.saveUserPrivileges(scope(A, 'admin7'), 130, 10, [P.INSERIR], null)
          return S.users.saveUserPrivileges(scope(A, 'admin7'), 130, 10, [], null)
        },
        b: async () => {
          await Bp.saveUserPrivileges(scope(B, 'admin7') as any, 40, 10, [P.INSERIR], null)
          await Bp.saveUserPrivileges(scope(B, 'admin7') as any, 40, 10, [P.ALTERAR, P.EXCLUIR], null)
          await Bp.saveUserPrivileges(scope(B, 'admin7') as any, 130, 10, [P.INSERIR], null)
          return Bp.saveUserPrivileges(scope(B, 'admin7') as any, 130, 10, [], null)
        } },
      { name: 'saveUserPrivileges — a tela do Super delegável, pelo Super, a usuário da Setes (D-PV11)',
        a: () => S.users.saveUserPrivileges(scope(A, 'super'), 50, 41, [P.ALTERAR], 1),
        b: () => Bp.saveUserPrivileges(scope(B, 'super') as any, 50, 41, [P.ALTERAR], 1) },
      { name: 'setInstitutionLinks — o Super sincroniza os vínculos (novo = convite; fora da lista: pendente retirado, aceito inativa)',
        a: async () => {
          await S.users.saveInstitutionLinks(scope(A, 'super'), 40, [{ institutionId: 7, kind: 'user' }, { institutionId: 1, kind: 'admin' }])
          return S.users.saveInstitutionLinks(scope(A, 'super'), 50, [{ institutionId: 7, kind: 'user' }])
        },
        b: async () => {
          await Bu.saveInstitutionLinks(scope(B, 'super') as any, 40, [{ institutionId: 7, kind: 'user' }, { institutionId: 1, kind: 'admin' }])
          return Bu.saveInstitutionLinks(scope(B, 'super') as any, 50, [{ institutionId: 7, kind: 'user' }])
        } },
      { name: 'withdrawInvite — o Super retira o convite pendente de 40 em 1',
        a: () => S.users.withdrawUserInvite(scope(A, 'super'), 40, 1),
        b: () => Bu.withdrawUserInvite(scope(B, 'super') as any, 40, 1) },
      { name: 'privileges.repository — criar, renomear e excluir (soft) um verbo',
        a: async () => {
          const { id } = await S.privileges.createPrivilege('ORACULO')
          await S.privileges.editPrivilege(id, 'ORACULO2')
          const other = await S.privileges.createPrivilege('ORACULO_X')
          return S.privileges.removePrivilege(other.id)
        },
        b: async () => {
          const { id } = await Br.createPrivilege('ORACULO')
          await Br.editPrivilege(id, 'ORACULO2')
          const other = await Br.createPrivilege('ORACULO_X')
          return Br.removePrivilege(other.id)
        } },
      { name: 'interfaces.repository — criar com pares, editar trocando os pares (syncInterfacePrivileges), excluir (soft)',
        a: async () => {
          const { id } = await S.interfaces.createInterface(iface, [P.INSERIR, P.VISUALIZAR])
          await S.interfaces.editInterface(id, { ...iface, description: 'Oráculo 2' }, [P.ALTERAR, P.VISUALIZAR])
          const other = await S.interfaces.createInterface({ ...iface, i18nKey: 'oracle-gone' }, [P.VISUALIZAR])
          return S.interfaces.removeInterface(other.id)
        },
        b: async () => {
          const { id } = await Br.createInterface(iface, [P.INSERIR, P.VISUALIZAR])
          await Br.editInterface(id, { ...iface, description: 'Oráculo 2' }, [P.ALTERAR, P.VISUALIZAR])
          const other = await Br.createInterface({ ...iface, i18nKey: 'oracle-gone' }, [P.VISUALIZAR])
          return Br.removeInterface(other.id)
        } },
      { name: 'ensureStructuralInterfaces — as estruturais do estabelecimento 7 (idempotente, duas vezes)',
        a: async () => { await S.license.ensureStructuralInterfaces(A.schema7, 7); return S.license.ensureStructuralInterfaces(A.schema7, 7) },
        b: async () => { await Bl.grantStructuralInterfaces(7); return Bl.grantStructuralInterfaces(7) } },
      { name: 'setInstitutionInterfaceLink — liga a 12 e desliga a 10 no estabelecimento 7',
        a: async () => { await S.license.setInstitutionInterfaceLink(A.schema7, 7, 12, true); return S.license.setInstitutionInterfaceLink(A.schema7, 7, 10, false) },
        b: async () => { await Bl.setInstitutionInterface(7, 12, true); return Bl.setInstitutionInterface(7, 10, false) } },
      { name: 'grantStructuralInterfacesToActive — o boot: as estruturais de TODO estabelecimento ativo',
        a: () => S.license.grantStructuralInterfacesToActive(),
        b: () => Bl.grantStructuralInterfacesToActive((conn as any).default) },
      // ── as RECUSAS (gate adversarial 2026-12-13: a cópia gêmea não pode virar aceite onde a origem recusa) ──
      { name: 'RECUSA: admin cria com perfil super (A-PV/kind)',
        a: () => S.users.createUser(scope(A, 'admin7'), { nameCompany: 'X', nickTrade: 'X', email: 'x@or.test', password: 'Frase longa e boa 9', active: 'S', kind: 'super' }),
        b: () => Bu.admitByEmail(scope(B, 'admin7') as any, { email: 'x@or.test', kind: 'super' }) },
      { name: 'RECUSA: admin usa o e-mail de uma conta de super (D-UC17/D-UC20)',
        a: () => S.users.createUser(scope(A, 'admin7'), { nameCompany: 'S', nickTrade: 'S', email: 'super@or.test', active: 'S' }),
        b: () => Bu.admitByEmail(scope(B, 'admin7') as any, { email: 'super@or.test' }) },
      { name: 'RECUSA: admin convida login existente com perfil admin (A-UC3)',
        a: () => S.users.createUser(scope(A, 'admin7'), { nameCompany: 'Leo', nickTrade: 'Leo', email: 'leo@or.test', active: 'S', kind: 'admin' }),
        b: () => Bu.admitByEmail(scope(B, 'admin7') as any, { email: 'leo@or.test', kind: 'admin' }) },
      { name: 'RECUSA: admin concede a tela do Super delegável (D-PV11)',
        a: () => S.users.saveUserPrivileges(scope(A, 'admin7'), 40, 41, [P.ALTERAR], null),
        b: () => Bp.saveUserPrivileges(scope(B, 'admin7') as any, 40, 41, [P.ALTERAR], null) },
      { name: 'RECUSA: tela do perfil admin por privilégio (D-PV5)',
        a: () => S.users.saveUserPrivileges(scope(A, 'admin7'), 40, 20, [P.VISUALIZAR], null),
        b: () => Bp.saveUserPrivileges(scope(B, 'admin7') as any, 40, 20, [P.VISUALIZAR], null) },
      { name: 'RECUSA: o cadastro ativa o vínculo PENDENTE (A-UC8)',
        a: () => S.users.editUser(scope(A, 'admin7'), 50, { nameCompany: 'Leo', nickTrade: 'Leo', email: 'leo@or.test', active: 'S' }),
        b: () => Bu.editUser(scope(B, 'admin7') as any, 50, { active: 'S' }) },
      { name: 'RECUSA: a 1ª senha de quem já tem credencial (D-PV48)',
        a: () => S.users.editUser(scope(A, 'admin7'), 40, { nameCompany: 'Ana', nickTrade: 'Ana', email: 'ana@or.test', password: 'Outra frase boa 7' }),
        b: () => Bu.editUser(scope(B, 'admin7') as any, 40, { password: 'Outra frase boa 7', email: 'ana@or.test' }) },
      { name: 'RECUSA: retirar convite que não está pendente (D-UC15)',
        a: () => S.users.withdrawUserInvite(scope(A, 'super'), 40, 7),
        b: () => Bu.withdrawUserInvite(scope(B, 'super') as any, 40, 7) },
      { name: 'RECUSA: admin edita a conta do super (D-PV12)',
        a: () => S.users.editUser(scope(A, 'admin7'), 101, { nameCompany: 'Super', nickTrade: 'Super', email: 'super@or.test', active: 'N' }),
        b: () => Bu.editUser(scope(B, 'admin7') as any, 101, { active: 'N' }) },
    ]
    // o desfecho compara sucesso, STATUS e CÓDIGO (um 403 contra um 409 é diferença — gate adversarial)
    const outcome = async (f: () => Promise<unknown>) => f().then(r => ({ ok: true, status: 200, code: null as string | null, r }),
      (e: any) => ({ ok: false, status: e?.statusCode ?? 500, code: e?.code ?? null, r: String(e?.message ?? e).slice(0, 160) }))
    const log: string[] = []
    for (const s of steps) {
      const [ra, rb] = [await outcome(s.a), await outcome(s.b)]
      const additive = !ra.ok && ra.code === null && ADDITIVE_CODES[ra.status] === rb.code   // diferença LISTADA (EXPECTED_DIFFERENCES)
      // na recusa, a MENSAGEM também (re-gate: dois 404 por motivos diferentes não são o mesmo desfecho)
      const same = ra.ok === rb.ok && ra.status === rb.status && (ra.ok || ((ra.code === rb.code || additive) && ra.r === rb.r))
      log.push(`${same ? 'mesmo desfecho' : 'DESFECHO DIFERENTE'} · ${s.name}\n      setes-api: ${JSON.stringify(ra)}\n      auth-api: ${JSON.stringify(rb)}`)
    }
    await waitForPendingInviteNotices()

    // ── (5) a comparação ────────────────────────────────────────────────────────────────────────────────────────────────────────────
    const snapshot = async (db: string, t: string) => {
      const rows = await q(`SELECT * FROM \`${db}\`.\`${t}\``)
      // instantes reduzidos a "preenchido", mas a IGUALDADE convite = aceite fica (a regra do "criador" — A-UC7; gate adversarial)
      return rows.map((r: any) => ({ ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, /_at$/.test(k) ? (v === null ? null : '<preenchido>') : v])),
        ...('invited_at' in r ? { inviteEqualsAccept: r.invited_at !== null && r.invited_at === r.accepted_at } : {}) }))
        .map((r: any) => JSON.stringify(r)).sort()
    }
    const diffs: string[] = []
    let compared = 0
    const compare = async (label: string, a: string, b: string, t: string) => {
      const [ra, rb] = [await snapshot(a, t), await snapshot(b, t)]
      compared += Math.max(ra.length, rb.length)
      const onlyA = ra.filter((x: string) => !rb.includes(x)), onlyB = rb.filter((x: string) => !ra.includes(x))
      if (onlyA.length || onlyB.length) diffs.push(`${label}.${t}:\n${onlyA.map((x: string) => `      só setes-api: ${x}`).join('\n')}\n${onlyB.map((x: string) => `      só auth-api:  ${x}`).join('\n')}`)
    }
    for (const t of COMPARED.central) await compare('central', A.central, B.central, t)
    for (const t of COMPARED.client) { await compare('cliente 1', A.cli1, B.cli1, t); await compare('cliente 7', A.cli7, B.cli7, t) }

    console.log(`\nORÁCULO AUTH.E2.P4 — ${new Date().toISOString()}`)
    console.log(`setes-api ${head} (base ${BASE_COMMIT}) · auth-api ${authHead}${authDirty ? ` + ${authDirty} entrada(s) sem commit` : ''}`)
    for (const n of notes) console.log(`nota: ${n}`)
    console.log(`\nentradas (${steps.length}):\n  ${log.join('\n  ')}`)
    // os avisos entram no veredito: o do setes-api (ator:estabelecimento) vira o e-mail de login semeado
    const seededEmail: Record<number, string> = { 101: 'super@or.test', 130: 'admin@or.test', 40: 'ana@or.test', 50: 'leo@or.test', 131: 'nova@or.test' }
    const noticesA = setesNotices.map(n => seededEmail[Number(n.split(':')[0])] ?? n).sort(), noticesB = [...authNotices].sort()
    const noticesSame = JSON.stringify(noticesA) === JSON.stringify(noticesB)
    console.log(`\navisos de convite (${noticesSame ? 'iguais' : 'DIFERENTES'}): setes-api ${JSON.stringify(noticesA)} · auth-api ${JSON.stringify(noticesB)}`)
    console.log(`\ndiferenças esperadas (fora da comparação):\n  - ${EXPECTED_DIFFERENCES.join('\n  - ')}`)
    console.log(`\nlinhas comparadas: ${compared} em ${COMPARED.central.length} tabelas do central e ${COMPARED.client.length} de cada cliente (instantes *_at reduzidos a "preenchido")`)
    console.log(diffs.length === 0 ? 'RESULTADO: nenhuma diferença fora da lista' : `RESULTADO: ${diffs.length} diferença(s) — ACHADO:\n  ${diffs.join('\n  ')}`)
    process.exitCode = diffs.length === 0 && noticesSame && log.every(l => l.startsWith('mesmo')) ? 0 : 1
  } finally {
    for (const p of pools) await p.end().catch(() => undefined)
    for (const db of all) {
      if (!/^auth_api_adv_p4_[0-9a-f]{6}_or_[ab](_central|_cli1|_cli7)?$/.test(db)) throw new Error(`recusa apagar ${db}`)
      await root.query(`DROP DATABASE IF EXISTS \`${db}\``)
    }
    await root.end()
  }
}

main().catch(err => { console.error(err instanceof Error ? err.stack : err); process.exit(1) })
