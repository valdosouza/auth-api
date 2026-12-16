/// <reference types="jest" />
// auth-api:AUTH.E2.P7 (re-gates R-A2 e R-S6; ficha §9, mudança 8) — as GUARDAS do ato da janela, uma a uma, sem banco: uma conexão FALSA
// responde às consultas da (a) com um estado são, que passa sem problema nem aviso; cada caso tira UMA coisa do estado e a guarda dela
// aparece como problema — o teste morde se a guarda sair do código. E as conferências depois de gravar, que o ao vivo não sabota: a
// sobra depois da (b), as linhas afetadas da (g), o par que ficou na (h), o fato relido na (i); e as peças da leitura (a regra 18 (b) do
// PADROES §11, a crase, o retrato em UTF-16, o `.env` do script).
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  windowPreconditions, grantProblems, stoppedNote, removeDerivedPairs, pairsLeftProblems, writeWindowFact, openSessionProblems, readGrantLines,
  parseGrants, privilegesOn, hasPrivilege, readRetrato, envFileProblem, ENV_FILE_FORBIDDEN, migrationAccountGrants, ownerWindowGrants,
  serviceHouseGrant, viewDefinerStatements, accountSql, PRODUCTION_ACCOUNTS, TENANT_FREEZE_SPECS, TENANT_FREEZE_BODY, TENANT_WRITE_TABLES,
  type Account, type WindowAccounts, type WindowActOptions, type WindowConnections,
} from '../ops/window-act'
import { PRIVILEGE_ID } from '../registry/registry-guard'

const AUTH = 'auth_api_adv_t'
const CENTRAL = `${AUTH}_central`
const CLI = `${AUTH}_cli`
const ADMIN: Account = { user: 'setes', host: '%' }
const EXEC: Account = { user: 'auth_api_adv_exec', host: '%' }
const SYNC: Account = { user: 'auth_api_adv_sync', host: '%' }
const API: Account = { user: 'auth_api_adv_api', host: '%' }
const MIGRATION = PRODUCTION_ACCOUNTS.migration
const OWNER = PRODUCTION_ACCOUNTS.owner
const ACCOUNTS: WindowAccounts = { ...PRODUCTION_ACCOUNTS, service: EXEC, viewDefiner: ADMIN, setesMigration: ADMIN, setesSync: SYNC, setesApi: API }
const KEY = 'adv-p7t-vendas'
const tick = (a: Account) => `\`${a.user}\`@\`${a.host}\``

interface Fake {
  me: { admin: string; setes: string; auth: string }
  adminGrants: string[]
  users: Account[]
  grants: Record<string, string[]>
  createUser: Record<string, string>
  sessions: Record<string, number>
  inst: { id: number; s: string; live: number }[]
  schemata: string[]
  triggers: Record<string, Record<string, unknown>[]>
  tables: Record<string, string[]>
  keys: string[]
  derived: { id: number; k: string }[]
  fact: Record<string, unknown>[]
  updates: { affectedRows: number }[]
  asked: string[]
}

function healthy(): Fake {
  return {
    me: { admin: 'setes@%', setes: 'setes@%', auth: 'auth_api_migration@%' },
    adminGrants: [`GRANT ALL PRIVILEGES ON *.* TO ${tick(ADMIN)} IDENTIFIED BY PASSWORD '*00' WITH GRANT OPTION`],
    users: [ADMIN, EXEC, MIGRATION, OWNER, SYNC, API],
    grants: {
      [accountSql(ADMIN)]: [`GRANT ALL PRIVILEGES ON *.* TO ${tick(ADMIN)} WITH GRANT OPTION`],
      [accountSql(MIGRATION)]: [`GRANT USAGE ON *.* TO ${tick(MIGRATION)}`, ...migrationAccountGrants(false)],
      [accountSql(EXEC)]: [`GRANT USAGE ON *.* TO ${tick(EXEC)}`, `GRANT SELECT, INSERT, UPDATE, DELETE ON \`auth\\_api\\_adv%\`.* TO ${tick(EXEC)}`],
      [accountSql(SYNC)]: [`GRANT USAGE ON *.* TO ${tick(SYNC)}`, `GRANT SELECT, INSERT, UPDATE ON \`auth\\_api\\_adv%\`.* TO ${tick(SYNC)}`],
      [accountSql(API)]: [`GRANT USAGE ON *.* TO ${tick(API)}`, `GRANT SELECT ON \`auth\\_api\\_adv%\`.* TO ${tick(API)}`],
      [accountSql(OWNER)]: [`GRANT USAGE ON *.* TO ${tick(OWNER)}`],
    },
    createUser: { [accountSql(OWNER)]: `CREATE USER ${tick(OWNER)} IDENTIFIED BY PASSWORD '*00' ACCOUNT LOCK` },
    sessions: {},
    inst: [{ id: 7, s: CLI, live: 1 }],
    schemata: [CLI],
    triggers: { [CLI]: TENANT_FREEZE_SPECS.map(s => ({ t: s.name, tbl: s.table, timing: 'BEFORE', ev: s.event, body: TENANT_FREEZE_BODY })) },
    tables: { [CLI]: [...TENANT_WRITE_TABLES] },
    keys: [KEY],
    derived: [{ id: 40, k: KEY }],
    fact: [{ f: null }],
    updates: [],
    asked: [],
  }
}

/** As três conexões, sobre o mesmo estado; consulta que o caso não previu falha alto. */
function conns(f: Fake): WindowConnections {
  const make = (who: 'admin' | 'setes' | 'auth') => ({
    query: async (sql: string, params: any[] = []): Promise<any> => {
      const s = sql.replace(/\s+/g, ' ').trim()
      f.asked.push(`${who}: ${s}`)
      if (s === 'SELECT CURRENT_USER() AS u') return [[{ u: f.me[who] }]]
      if (s.startsWith('UPDATE ')) return [f.updates.shift() ?? { affectedRows: 0 }]
      if (s === 'SHOW GRANTS') return [f.adminGrants.map(g => ({ g }))]
      let m = /^SHOW GRANTS FOR (.+)$/.exec(s)
      if (m) {
        const g = f.grants[m[1]]
        if (!g) throw Object.assign(new Error(`a conta ${m[1]} não existe`), { code: 'ER_NONEXISTING_GRANT' })
        return [g.map(x => ({ g: x }))]
      }
      m = /^SHOW CREATE USER (.+)$/.exec(s)
      if (m) {
        if (!f.createUser[m[1]]) throw new Error(`a conta ${m[1]} não existe`)
        return [[{ c: f.createUser[m[1]] }]]
      }
      if (s.includes('FROM mysql.user')) return [f.users.filter(u => (params[0] as string[]).includes(u.user) || u.user === '' || u.user.includes('@'))]
      if (s.includes('information_schema.PROCESSLIST')) return [[{ n: f.sessions[String(params[0])] ?? 0 }]]
      if (s.includes('.tb_institution ORDER BY id')) return [f.inst]
      if (s.includes('information_schema.SCHEMATA')) return [(params[0] as string[]).filter(x => f.schemata.includes(x)).map(x => ({ s: x }))]
      if (s.includes('information_schema.TRIGGERS')) return [f.triggers[String(params[0])] ?? []]
      if (s.includes('information_schema.TABLES')) return [(f.tables[String(params[0])] ?? []).filter(t => (params[1] as string[]).includes(t)).map(t => ({ t }))]
      // o catálogo (`readCatalogFacts`): o par (tela, CONFIGURAR) vivo de uma tela com config — o derivado da D-AU29
      if (s.includes('AS interfaceKey')) return [f.derived.map(d => ({ interfaceKey: d.k, privilegeId: PRIVILEGE_ID.CONFIGURAR }))]
      if (s.includes('.tb_privilege WHERE')) return [[]]
      if (s.includes("i.kind = 'T'")) return [[]]
      if (s.includes('tb_interface_has_config')) return [f.derived.map(d => ({ k: d.k }))]
      if (s.startsWith('SELECT ihp.tb_interface_id AS id')) return [f.derived]
      if (s.startsWith('SELECT i.i18n_key AS k')) return [f.keys.map(k => ({ k }))]
      if (s.includes('tb_access_write_cutover')) return [f.fact]
      throw new Error(`consulta inesperada (${who}): ${s}`)
    },
  })
  return { admin: make('admin'), setesMigration: make('setes'), authMigration: make('auth') } as unknown as WindowConnections
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-p7-guards-'))
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
const write = (name: string, data: string | Buffer): string => { const file = path.join(dir, name); fs.writeFileSync(file, data); return file }

function dumpText(o: { dbs?: string[]; mig005In?: string; completed?: boolean } = {}): string {
  const lines = ['-- MariaDB dump 10.19']
  for (const d of o.dbs ?? [CENTRAL, AUTH, CLI]) {
    lines.push(`CREATE DATABASE /*!32312 IF NOT EXISTS*/ \`${d}\` /*!40100 DEFAULT CHARACTER SET utf8mb4 */;`, `USE \`${d}\`;`)
    if (d === (o.mig005In ?? AUTH)) lines.push("INSERT INTO `_migrations` VALUES ('auth-api','001','a','2026-12-15'),('auth-api','005','b','2026-12-15');")
  }
  if (o.completed !== false) lines.push('-- Dump completed on 2026-12-16 07:00:00')
  return `${lines.join('\n')}\n`
}
const retratoText = (accounts: Account[]): string => accounts.map(a => `GRANT USAGE ON *.* TO ${tick(a)}`).join('\n')
const DUMP = write('dump.sql', dumpText())
const RETRATO = write('retrato.txt', retratoText([EXEC, MIGRATION, OWNER, API, ADMIN, SYNC]))

const opts = (over: Partial<WindowActOptions> = {}): WindowActOptions => ({
  central: CENTRAL, auth: AUTH, dump: DUMP, retrato: RETRATO, setesApiStopped: true, apply: false, production: false, accounts: ACCOUNTS,
  expectedPairs: null, ...over,
})
async function pre(mut: (f: Fake) => void = () => undefined, over: Partial<WindowActOptions> = {}) {
  const f = healthy()
  mut(f)
  return windowPreconditions(conns(f), opts(over))
}

describe('a (a) com o estado são', () => {
  it('passa sem problema nem aviso, e devolve a data do dump', async () => {
    expect(await pre()).toEqual({ problems: [], warnings: [], dumpAt: '2026-12-16 07:00:00' })
    expect(await pre(() => undefined, { apply: true, expectedPairs: 1 })).toEqual({ problems: [], warnings: [], dumpAt: '2026-12-16 07:00:00' })
  })
})

describe('cada guarda da (a) morde (re-gates R-A2 e R-S6)', () => {
  it('os bancos em par, também na chamada direta da função (A1)', async () => {
    expect((await pre(() => undefined, { central: 'setes_central' })).problems).toEqual([expect.stringMatching(/^os bancos não formam par: setes_central × auth_api_adv_t /)])
    expect((await pre(() => undefined, { auth: 'auth_api' })).problems).toEqual([expect.stringMatching(/^os bancos não formam par: /)])
  })

  it('com os nomes reais, só as contas da produção (R-A5)', async () => {
    const r = await pre(() => undefined, { central: 'setes_central', auth: 'auth_api' })
    expect(r.problems).toEqual([
      'com os nomes reais, a conta service é a da produção (auth_api@%), não auth_api_adv_exec@%',
      'com os nomes reais, a conta viewDefiner é a da produção (auth_api_view_definer@localhost), não setes@%',
      'com os nomes reais, a conta setesApi é a da produção (setes_api@%), não auth_api_adv_api@%',
      'com os nomes reais, a conta setesMigration é a da produção (setes_migration@%), não setes@%',
      'com os nomes reais, a conta setesSync é a da produção (setes_sync@%), não auth_api_adv_sync@%',
    ])
  })

  it('em produção, para na P-37 (A17, S6)', async () => {
    expect((await pre(() => undefined, { production: true })).problems).toEqual([expect.stringMatching(/^em produção o ato espera a P-37: /)])
  })

  it('quem cada conexão é, e a administrativa com ALL e GRANT OPTION (S2)', async () => {
    expect((await pre(f => { f.me.auth = 'auth_api@%' })).problems).toEqual(['a conexão da migração da auth-api é auth_api@%, não auth_api_migration@%'])
    expect((await pre(f => { f.me.setes = 'auth_api_adv_sync@%' })).problems).toEqual(['a conexão da migração da casa é auth_api_adv_sync@%, não setes@%'])
    expect((await pre(f => { f.me.admin = 'auth_api_migration@%' })).problems).toEqual(['a conexão administrativa é auth_api_migration@%, uma conta do ato'])
    expect((await pre(f => { f.adminGrants = [`GRANT ALL PRIVILEGES ON *.* TO ${tick(ADMIN)}`] })).problems)
      .toEqual(['a conexão administrativa setes@% sem ALL PRIVILEGES … WITH GRANT OPTION no *.* (a (b), a (c) e a (f) a pedem)'])
  })

  it('a conta que falta; a linha anônima, com @ no nome ou a mais de uma conta do ato (A10)', async () => {
    expect((await pre(f => { f.users = f.users.filter(u => u !== SYNC) })).problems).toEqual(["a conta 'auth_api_adv_sync'@'%' não existe"])
    expect((await pre(f => { f.users.push({ user: '', host: 'localhost' }, { user: 'x@y', host: '%' }, { user: MIGRATION.user, host: 'localhost' }) })).problems).toEqual([
      "linha anônima ''@'localhost' sombreia as contas do ato (ops/grants.sql §4)",
      "conta com @ no nome: 'x@y'@'%' passaria pelas listas positivas",
      "linha 'auth_api_migration'@'localhost' ao lado da conta do ato com esse nome (ops/grants.sql §4)",
    ])
  })

  it('a migração da casa com TRIGGER e UPDATE COM CERTEZA: o nome exato esconde a curinga (regra 18 (b); R-A6)', async () => {
    const r = await pre(f => {
      f.grants[accountSql(ADMIN)] = [`GRANT ALL PRIVILEGES ON \`auth\\_api\\_adv%\`.* TO ${tick(ADMIN)}`, `GRANT SELECT ON \`${CENTRAL}\`.* TO ${tick(ADMIN)}`]
    })
    expect(r.problems).toEqual([`'setes'@'%' sem TRIGGER no ${CENTRAL} (os gatilhos do central)`, `'setes'@'%' sem UPDATE no registro do ${CENTRAL}`])
  })

  it('o conjunto inteiro da conta de migração (S4); a conta do serviço nos gêmeos: a linha estranha (A2)', async () => {
    expect((await pre(f => { f.grants[accountSql(MIGRATION)].push(`GRANT SELECT ON \`setes_central\`.* TO ${tick(MIGRATION)}`) })).problems)
      .toEqual(["'auth_api_migration'@'%': sobra `setes_central`.* SELECT (ops/grants.sql §1b)"])
    expect((await pre(f => { f.grants[accountSql(EXEC)].push(`GRANT \`papel\` TO ${tick(EXEC)}`) })).problems)
      .toEqual([`'auth_api_adv_exec'@'%': linha que a leitura não reconhece (papel, PROXY ou rotina?) — GRANT \`papel\` TO ${tick(EXEC)}`])
  })

  it('a conta-dona: travada, e sem a sobra que a (b) não tiraria (R-A7, R-S5)', async () => {
    expect((await pre(f => { f.grants[accountSql(OWNER)].push(`GRANT DELETE, EXECUTE ON \`${AUTH}\`.* TO ${tick(OWNER)}`) })).problems)
      .toEqual([`'auth_api_tenant_writer'@'localhost': sobra que a (b) não tira — \`${AUTH}\`.* DELETE`])
    expect((await pre(f => { f.createUser[accountSql(OWNER)] = `CREATE USER ${tick(OWNER)}` })).problems)
      .toEqual(["a conta-dona 'auth_api_tenant_writer'@'localhost' não está travada (ACCOUNT LOCK)"])
    expect((await pre(f => { delete f.createUser[accountSql(OWNER)] })).problems).toEqual(["a conta-dona 'auth_api_tenant_writer'@'localhost' não existe"])
  })

  it('a dona das views de verdade, se já existe: sem a sobra que a (b) não tiraria (R-A7)', async () => {
    const vd = PRODUCTION_ACCOUNTS.viewDefiner
    const target = viewDefinerStatements(CENTRAL, AUTH, vd).filter(s => s.startsWith('GRANT'))
    const r = await pre(f => {
      f.users.push(vd)
      f.grants[accountSql(vd)] = [...target, `GRANT SELECT (\`password\`) ON \`${CENTRAL}\`.\`tb_user\` TO ${tick(vd)}`]
    }, { accounts: { ...ACCOUNTS, viewDefiner: vd } })
    expect(r.problems).toEqual([`'auth_api_view_definer'@'localhost': sobra que a (b) não tira — \`${CENTRAL}\`.\`tb_user\` SELECT(active,deleted,id,password)`])
  })

  it('sessão aberta, porta no ar e a confirmação: aviso no ensaio, recusa no --vai (D-AU59, S14, R-S3)', async () => {
    const mut = (f: Fake) => { f.sessions[EXEC.user] = 2; f.sessions[API.user] = 1 }
    const o = { setesApiStopped: false, listeningPorts: [3004] }
    const want = [
      'falta --confirmo-setes-api-parado: o ato só corre com o setes-api parado',
      'a porta 3004 responde: o serviço dela segue no ar (D-AU59)',
      "1 sessão(ões) aberta(s) da 'auth_api_adv_api'@'%' (o setes-api, 3000): o serviço fica parado durante o ato (D-AU59)",
      "2 sessão(ões) aberta(s) da 'auth_api_adv_exec'@'%' (a auth-api, 3004): o serviço fica parado durante o ato (D-AU59)",
    ]
    const dry = await pre(mut, o)
    expect([dry.problems, dry.warnings]).toEqual([[], want])
    const go = await pre(mut, { ...o, apply: true, expectedPairs: 1 })
    expect([go.problems, go.warnings]).toEqual([want, []])
  })

  it('os gatilhos da 091 no cliente vivo: o que falta e o corpo diferente (D-AU60); no inativo, aviso', async () => {
    expect((await pre(f => { f.triggers[CLI].shift(); f.triggers[CLI][0] = { ...f.triggers[CLI][0], body: 'BEGIN END' } })).problems).toEqual([
      `${CLI}: sem ${TENANT_FREEZE_SPECS[0].name} (a 091 do setes-api)`,
      `${CLI}: ${TENANT_FREEZE_SPECS[1].name} diferente (o corpo não é o da 091) — a 091 do setes-api`,
    ])
    const r = await pre(f => { f.inst[0].live = 0 })
    expect([r.problems, r.warnings]).toEqual([[], []])
    const off = await pre(f => { f.inst[0].live = 0; f.triggers[CLI] = [] })
    expect([off.problems, off.warnings]).toEqual([[], [`${CLI} (inativo): 6 gatilho(s) da 091 ausente(s) ou diferente(s) — fora do recorte do runner (D-AU57)`]])
  })

  it('as estruturais já na (a): o schema que falta e a tabela que falta', async () => {
    expect((await pre(f => { f.tables[CLI] = ['tb_institution_has_interface'] })).problems).toEqual([`${CLI}: sem tb_user_has_privilege`])
    expect((await pre(f => { f.schemata = [] })).problems).toEqual([`estabelecimento 7: o schema ${CLI} não existe`])
  })

  it('o setes-api e o sync sem poder de desfazer o congelamento, no central e nos vivos (A19)', async () => {
    expect((await pre(f => { f.grants[accountSql(SYNC)].push(`GRANT TRIGGER ON \`auth\\_api\\_adv%\`.* TO ${tick(SYNC)}`) })).problems).toEqual([
      `'auth_api_adv_sync'@'%' com TRIGGER no ${CENTRAL}: desfaria o congelamento`,
      `'auth_api_adv_sync'@'%' com TRIGGER no ${CLI}: desfaria o congelamento`,
    ])
    expect((await pre(f => { f.grants[accountSql(API)].push(`GRANT DROP ON \`${CLI}\`.\`tb_user_has_privilege\` TO ${tick(API)}`) })).problems)
      .toEqual([`'auth_api_adv_api'@'%' com DROP no ${CLI}: desfaria o congelamento`])
    expect((await pre(f => { f.grants[accountSql(API)][0] += ' WITH GRANT OPTION' })).problems).toEqual(["'auth_api_adv_api'@'%': WITH GRANT OPTION em *.*"])
  })

  it('o catálogo com chave repetida: a (g) não deriva', async () => {
    expect((await pre(f => { f.keys.push(KEY) })).problems).toEqual([`o catálogo do ${CENTRAL} tem chave repetida ou fora da forma (${KEY}): a (g) não deriva`])
  })

  it('o --pares diferente do registro para já na (a), antes de gravar (R-A1)', async () => {
    expect((await pre(() => undefined, { expectedPairs: 1 })).problems).toEqual([])
    expect((await pre(() => undefined, { expectedPairs: 2 })).problems)
      .toEqual(['o --pares diz 2 e o registro tem 1 par(es) (tela, CONFIGURAR) derivado(s): ensaie de novo'])
  })

  it('o dump: a 005 do banco da casa, os bancos, o fim (A13, R-A11)', async () => {
    const only005Central = write('d-central.sql', dumpText({ mig005In: CENTRAL }))
    expect((await pre(() => undefined, { dump: only005Central })).problems).toEqual([`o dump ${only005Central} não tem a 005 no _migrations do ${AUTH} (tirado antes da B3?)`])
    const noCli = write('d-nocli.sql', dumpText({ dbs: [CENTRAL, AUTH] }))
    expect((await pre(() => undefined, { dump: noCli })).problems).toEqual([`o dump ${noCli} não traz ${CLI} (B1: --databases com o central, a casa e os schemas vivos)`])
    const cut = write('d-cut.sql', dumpText({ completed: false }))
    expect((await pre(() => undefined, { dump: cut })).problems).toEqual([`o dump ${cut} não terminou ("-- Dump completed on" ausente)`])
    expect((await pre(() => undefined, { dump: path.join(dir, 'nao-ha.sql') })).problems).toEqual([`o dump ${path.join(dir, 'nao-ha.sql')} não existe ou está vazio`])
  })

  it('o retrato: cada conta, em UTF-8 ou em UTF-16 (R-S8)', async () => {
    const all = [EXEC, MIGRATION, OWNER, API, ADMIN, SYNC]
    const utf16 = write('r16.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(retratoText(all), 'utf16le')]))
    expect((await pre(() => undefined, { retrato: utf16 })).problems).toEqual([])
    const bom8 = write('r8.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(retratoText(all), 'utf8')]))
    expect((await pre(() => undefined, { retrato: bom8 })).problems).toEqual([])
    const noApi = write('r-noapi.txt', retratoText(all.filter(a => a !== API)))
    expect((await pre(() => undefined, { retrato: noApi })).problems).toEqual([`o retrato ${noApi} não traz o SHOW GRANTS de 'auth_api_adv_api'@'%'`])
  })

  it('o fato: gravado ou sem a linha', async () => {
    expect((await pre(f => { f.fact = [{ f: '2026-12-16 08:00:00' }] })).problems).toEqual(['o fato da janela já foi gravado (2026-12-16 08:00:00): o ato já correu'])
    expect((await pre(f => { f.fact = [] })).problems).toEqual([`${AUTH}.tb_access_write_cutover sem a linha id = 1`])
  })
})

describe('as conferências depois de gravar (A6, R-A2)', () => {
  it('a (b): a sobra na conta-dona depois de aplicar', async () => {
    const f = healthy()
    f.grants[accountSql(EXEC)].push(serviceHouseGrant(AUTH, EXEC))
    f.grants[accountSql(OWNER)].push(...ownerWindowGrants(AUTH, OWNER))
    expect(await grantProblems(conns(f), opts())).toEqual([])
    f.grants[accountSql(OWNER)].push(`GRANT DELETE ON \`${AUTH}\`.* TO ${tick(OWNER)}`)
    expect(await grantProblems(conns(f), opts())).toEqual([
      `'auth_api_tenant_writer'@'localhost': falta \`${AUTH}\`.* EXECUTE`, `'auth_api_tenant_writer'@'localhost': sobra \`${AUTH}\`.* DELETE EXECUTE`,
    ])
  })

  it('a (g): as linhas afetadas', async () => {
    const f = healthy()
    f.updates = [{ affectedRows: 1 }, { affectedRows: 0 }]
    expect(await removeDerivedPairs(conns(f).setesMigration, CENTRAL, [{ interfaceId: 40 }])).toEqual([])
    expect(await removeDerivedPairs(conns(f).setesMigration, CENTRAL, [{ interfaceId: 40 }])).toEqual(['o UPDATE tirou 0 linha(s), não 1'])
    const asked = f.asked.length
    expect(await removeDerivedPairs(conns(f).setesMigration, CENTRAL, [])).toEqual([])
    expect(f.asked.length).toBe(asked)
  })

  it('a (h): o par derivado que segue vivo', async () => {
    const f = healthy()
    expect(await pairsLeftProblems(conns(f).setesMigration, CENTRAL)).toEqual([`o par ${KEY} × CONFIGURAR segue vivo`])
    f.derived = []
    expect(await pairsLeftProblems(conns(f).setesMigration, CENTRAL)).toEqual([])
  })

  it('a (h): a sessão que abriu durante o ato (R-A3)', async () => {
    const f = healthy()
    expect(await openSessionProblems(conns(f).admin, ACCOUNTS)).toEqual([])
    f.sessions[EXEC.user] = 1
    expect(await openSessionProblems(conns(f).admin, ACCOUNTS)).toEqual(["1 sessão(ões) aberta(s) da 'auth_api_adv_exec'@'%' (a auth-api, 3004): o serviço fica parado durante o ato (D-AU59)"])
  })

  it('a (i): as linhas afetadas e o fato relido', async () => {
    const f = healthy()
    f.updates = [{ affectedRows: 1 }]
    f.fact = [{ f: '2026-12-16 09:00:00' }]
    expect(await writeWindowFact(conns(f).authMigration, AUTH)).toEqual([])
    f.updates = [{ affectedRows: 0 }]
    f.fact = [{ f: null }]
    expect(await writeWindowFact(conns(f).authMigration, AUTH)).toEqual(['o fato não foi gravado (linhas 0, fato null)'])
    f.updates = [{ affectedRows: 1 }]
    expect(await writeWindowFact(conns(f).authMigration, AUTH)).toEqual(['o fato não foi gravado (linhas 1, fato null)'])
  })
})

describe('a parada no --vai: o que fica (re-gates R-A1, R-A4, R-S1, R-S2)', () => {
  const steps = (n: number) => ['(a)', '(b)', '(c)', '(d)', '(e)', '(f)', '(g)', '(h)'].slice(0, n).map(x => `${x} feito`)
  it('antes da credencial: o fato segue NULL e a re-execução refaz', () => {
    expect(stoppedNote(opts(), '(c)', '(c)', { steps: steps(2) }))
      .toBe('o --vai parou na (c), que já tinha começado a gravar (no todo ou em parte); o fato segue NULL; a re-execução refaz por cima')
  })
  it('depois da credencial copiada: a 3004 e a 3000 seguem paradas', () => {
    expect(stoppedNote(opts(), '(h)', '(g)', { steps: steps(7) })).toBe('o --vai parou na (h); o fato segue NULL; a re-execução refaz por cima; ' +
      'a credencial já foi copiada: a 3004 e a 3000 seguem PARADAS até a re-execução gravar o fato, ou até a volta pelo dump (D-AU59)')
  })
  it('na (i): o fato PODE ter sido gravado', () => {
    expect(stoppedNote(opts(), '(i)', '(i)', { steps: steps(8) })).toMatch(
      /^o --vai parou na \(i\), que já tinha começado a gravar \(no todo ou em parte\); o fato PODE ter sido gravado: leia-o antes de qualquer coisa \(SELECT cutover_at FROM `auth_api_adv_t`\.tb_access_write_cutover WHERE id = 1\); a credencial já foi copiada: /)
  })
})

describe('a leitura', () => {
  it('as linhas de banco não somam: a do nome exato esconde a curinga; sem ela, "sure" é a interseção (regra 18 (b); R-A6, S10)', () => {
    const g = parseGrants(['GRANT TRIGGER, DROP ON `setes\\_%`.* TO x', 'GRANT SELECT ON `setes_central`.* TO x'])
    expect([...privilegesOn(g, 'setes_central')].sort()).toEqual(['SELECT'])
    expect(hasPrivilege(g, 'TRIGGER', 'setes_central')).toBe(false)
    expect([...privilegesOn(g, 'setes_outro')].sort()).toEqual(['DROP', 'TRIGGER'])
    const two = parseGrants(['GRANT TRIGGER, SELECT ON `setes\\_%`.* TO x', 'GRANT SELECT ON `setes\\_c%`.* TO x'])
    expect([...privilegesOn(two, 'setes_central')].sort()).toEqual(['SELECT', 'TRIGGER'])
    expect([...privilegesOn(two, 'setes_central', undefined, 'sure')].sort()).toEqual(['SELECT'])
    expect(hasPrivilege(two, 'TRIGGER', 'setes_central')).toBe(false)
    expect(hasPrivilege(parseGrants(['GRANT ALL PRIVILEGES ON *.* TO x']), 'TRIGGER', 'setes_central')).toBe(true)
  })

  it('a crase: um nome de coluna com parêntese não esconde o privilégio seguinte (R-A9)', () => {
    const g = readGrantLines(['GRANT SELECT (`a(b`, `c`), DROP ON `setes_central`.`tb_x` TO `setes_api`@`%`'])
    expect([g.unknown, [...g.map.get('`setes_central`.`tb_x`')!.keys()].sort()]).toEqual([[], ['DROP', 'SELECT']])
    expect(privilegesOn(g.map, 'setes_central', '*').has('DROP')).toBe(true)
  })

  it('o retrato em UTF-16, em UTF-8 com BOM e sem BOM', () => {
    const text = 'GRANT USAGE ON *.* TO `auth_api`@`%`'
    expect(readRetrato(write('a16.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])))).toBe(text)
    expect(readRetrato(write('a8b.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)])))).toBe(text)
    expect(readRetrato(write('a8.txt', text))).toBe(text)
  })

  it('o .env do script: nenhuma conta de administração, nem a AUTH_LIVE_ADMIN_* da suíte (D-AU52; gate A7)', () => {
    expect(envFileProblem(['DB_HOST', 'DB_PORT', 'NODE_ENV', 'AUTH_DB_MIGRATION_USER', 'AUTH_DB_MIGRATION_PASSWORD'])).toBeNull()
    expect(envFileProblem(['DB_HOST', 'AUTH_LIVE_ADMIN_USER', 'AUTH_LIVE_ADMIN_PASSWORD']))
      .toBe('o .env da auth-api traz AUTH_LIVE_ADMIN_USER, AUTH_LIVE_ADMIN_PASSWORD: as contas de administração passam só ao processo (D-AU52) — tire-as do arquivo')
    for (const k of ENV_FILE_FORBIDDEN) expect(envFileProblem([k])).toContain(k)
  })
})
