/// <reference types="jest" />
// auth-api:AUTH.E2.P7.T10 (ficha §6 item 7) — o ATO DA JANELA sem banco: os argumentos (lista fechada), o dump com a 005, a leitura dos
// GRANT, e as CERCAS do texto: (1) as constantes de `src/ops/window-act.ts` são o mesmo texto das linhas da janela do `ops/grants.sql`
// (§1, §1b, §2d (d) e §2e, comentadas lá); (2) o §2e cobre EXATAMENTE cada tabela e coluna que o texto das views do central lê
// (`src/access-views/text.ts`), no central e no banco da casa, e nunca a senha antiga.
import fs from 'fs'
import path from 'path'
import {
  parseWindowActArgs, dumpHasMigration005, parseGrants, grantSignature, hasPrivilege, PRODUCTION_ACCOUNTS, TENANT_FREEZE_TRIGGERS,
  serviceHouseGrant, serviceHouseRevoke, ownerWindowGrants, viewDefinerStatements, migrationAccountGrants, serviceAccountGrants,
  VIEW_DEFINER_CENTRAL_READS, VIEW_DEFINER_CENTRAL_VIEWS, VIEW_DEFINER_AUTH_READS, VIEW_DEFINER_HASH, type WindowActOptions,
} from '../ops/window-act'
import { VW_INTERFACE_CATALOG, VW_USER_LINK, VW_INTERFACE_PRIVILEGE } from '../access-views/text'
import { STAGE_VIEWS } from '../ops/access-views'

const ROOT = path.resolve(__dirname, '..', '..')
const OK = ['--central', 'setes_central', '--auth', 'auth_api', '--dump', 'd.sql', '--retrato', 'r.txt', '--confirmo-setes-api-parado']

describe('argumentos (lista fechada)', () => {
  it('ensaio por padrão; --vai aplica', () => {
    const o = parseWindowActArgs(OK, true) as WindowActOptions
    expect(o).toMatchObject({ central: 'setes_central', auth: 'auth_api', dump: 'd.sql', retrato: 'r.txt', setesApiStopped: true, apply: false })
    expect(o.accounts).toBe(PRODUCTION_ACCOUNTS)
    expect((parseWindowActArgs([...OK, '--vai'], true) as WindowActOptions).apply).toBe(true)
  })
  it('sem a confirmação o parse passa (a recusa é da pré-condição (a), que a lista)', () => {
    expect((parseWindowActArgs(OK.filter(a => a !== '--confirmo-setes-api-parado'), true) as WindowActOptions).setesApiStopped).toBe(false)
  })
  it('recusa argumento desconhecido, repetido, banco fora da regra, e falta do dump ou do retrato', () => {
    expect(parseWindowActArgs([...OK, '--x'], true)).toEqual({ errors: ['argumento desconhecido: --x'] })
    expect(parseWindowActArgs([...OK, '--vai', '--vai'], true)).toEqual({ errors: ['argumento repetido: --vai'] })
    expect((parseWindowActArgs(['--central', 'setes_x', '--auth', 'auth_api', '--dump', 'd', '--retrato', 'r'], false) as any).errors)
      .toEqual(['--central: setes_central, ou o central falso auth_api_adv*'])
    expect((parseWindowActArgs(['--central', 'setes_central', '--auth', 'auth_api'], false) as any).errors).toEqual([
      '--dump: o dump do banco da auth-api tirado logo antes do ato (escolha 14)',
      '--retrato: o retrato dos GRANT de cada conta envolvida (escolha 14)',
    ])
  })
  it('em produção só os nomes reais; fora dela o gêmeo passa', () => {
    const twin = ['--central', 'auth_api_adv_x_central', '--auth', 'auth_api_adv_x', '--dump', 'd', '--retrato', 'r']
    expect((parseWindowActArgs(twin, true) as any).errors).toEqual(['em produção, só setes_central e auth_api'])
    expect(parseWindowActArgs(twin, false)).toMatchObject({ central: 'auth_api_adv_x_central', auth: 'auth_api_adv_x' })
  })
})

describe('o dump traz a 005 no _migrations (escolha 14)', () => {
  it('a linha do mysqldump com a 005 passa; só até a 004 não', () => {
    const row = (v: string) => `('auth-api','${v}','x','2026-12-15 10:00:00')`
    expect(dumpHasMigration005(`INSERT INTO \`_migrations\` VALUES ${['001', '002', '003', '004', '005'].map(row).join(',')};`)).toBe(true)
    expect(dumpHasMigration005(`INSERT INTO \`_migrations\` VALUES ${['001', '002', '003', '004'].map(row).join(',')};`)).toBe(false)
    expect(dumpHasMigration005(`INSERT INTO \`outra\` VALUES ${row('005')};`)).toBe(false)
  })
})

describe('a leitura dos GRANT', () => {
  const show = [
    "GRANT USAGE ON *.* TO `auth_api`@`%` IDENTIFIED BY PASSWORD '*AAAA'",
    'GRANT ALL PRIVILEGES ON `auth_api`.* TO `auth_api`@`%`',
    'GRANT SELECT (`deleted`, `id`), INSERT (`id`) ON `setes_central`.`tb_privilege` TO `auth_api`@`%`',
    'GRANT SELECT ON `setes\\_%`.* TO `auth_api`@`%`',
  ]
  it('o USAGE sai; colunas em qualquer ordem; ALL = ALL PRIVILEGES', () => {
    const g = parseGrants(show)
    expect(grantSignature(g)).toEqual([
      '`auth_api`.* ALL PRIVILEGES',
      '`setes\\_%`.* SELECT',
      '`setes_central`.`tb_privilege` INSERT(id) SELECT(deleted,id)',
    ])
    expect(grantSignature(parseGrants(["GRANT ALL ON `auth_api`.* TO 'auth_api'@'%'"]))).toEqual(['`auth_api`.* ALL PRIVILEGES'])
    expect(grantSignature(parseGrants(['GRANT SELECT (`id`, `deleted`) ON `setes_central`.`tb_privilege` TO x'])))
      .toEqual(grantSignature(parseGrants(['GRANT SELECT (`deleted`, `id`) ON `setes_central`.`tb_privilege` TO x'])))
  })
  it('hasPrivilege: pelo *.*, pelo banco, pela tabela', () => {
    expect(hasPrivilege(parseGrants(['GRANT ALL PRIVILEGES ON *.* TO `setes`@`%` WITH GRANT OPTION']), 'TRIGGER', 'setes_central')).toBe(true)
    expect(hasPrivilege(parseGrants(['GRANT SELECT, TRIGGER ON `setes_central`.* TO x']), 'TRIGGER', 'setes_central')).toBe(true)
    expect(hasPrivilege(parseGrants(['GRANT SELECT ON `setes_central`.* TO x']), 'TRIGGER', 'setes_central')).toBe(false)
    expect(hasPrivilege(parseGrants(['GRANT UPDATE ON `setes_central`.`tb_interface_has_privilege` TO x']), 'UPDATE', 'setes_central',
      'tb_interface_has_privilege')).toBe(true)
    expect(hasPrivilege(parseGrants(['GRANT UPDATE (`deleted`) ON `setes_central`.`tb_interface_has_privilege` TO x']), 'UPDATE',
      'setes_central', 'tb_interface_has_privilege')).toBe(false)
  })
})

describe('cerca: as constantes do ato são o texto do ops/grants.sql (§1, §1b, §2d (d), §2e)', () => {
  // o arquivo sem o `--` do começo de cada linha, espaços colapsados: as linhas comentadas da janela viram texto comparável
  const grants = fs.readFileSync(path.join(ROOT, 'ops', 'grants.sql'), 'utf8').split(/\r?\n/)
    .map(l => l.replace(/^\s*--\s?/, '')).join(' ').replace(/\s+/g, ' ')
  const norm = (s: string) => `${s.replace(/\s+/g, ' ').trim()};`
  const expectIn = (stmts: string[]) => { for (const s of stmts) expect([s, grants.includes(norm(s))]).toEqual([s, true]) }

  it('§1: o REVOKE e o GRANT da conta do serviço', () => expectIn([serviceHouseRevoke('auth_api'), serviceHouseGrant('auth_api')]))
  it('§1b: a conta de migração (o ALL da casa, o que o ato lê no central e, fora de produção, as cópias)', () => expectIn(migrationAccountGrants(false)))
  it('§2d (d): a conta-dona lê o fato e executa o validador', () => expectIn(ownerWindowGrants('auth_api')))
  it('§2e: a dona travada das views', () => expectIn(viewDefinerStatements('setes_central', 'auth_api')))
  it('o hash da dona das views é sorteado, na forma do MariaDB, e não é o da conta-dona', () => {
    expect(VIEW_DEFINER_HASH).toMatch(/^\*[0-9A-F]{40}$/)
    expect(grants).not.toContain(`'auth_api_tenant_writer'@'localhost' IDENTIFIED BY PASSWORD '${VIEW_DEFINER_HASH}'`)
  })
  it('o conjunto da conta do serviço: em produção sem o §2 (as cópias)', () => {
    expect(serviceAccountGrants(false).filter(s => s.includes('auth\\_api\\_adv%'))).toHaveLength(1)
    expect(serviceAccountGrants(true).filter(s => s.includes('auth\\_api\\_adv%'))).toHaveLength(0)
    expect(serviceAccountGrants(true)[0]).toBe(serviceHouseGrant('auth_api'))
  })
})

describe('cerca: o §2e cobre exatamente o que o texto das views do central lê (e nunca a senha)', () => {
  /** (banco, tabela) → colunas, pelos apelidos de cada view (`FROM|JOIN `__X__`.`t` apelido` e `apelido.`coluna``). */
  function reads(): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>()
    for (const sql of [VW_INTERFACE_CATALOG, VW_USER_LINK, VW_INTERFACE_PRIVILEGE]) {
      const body = sql.slice(sql.indexOf(' AS\n'))
      const alias = new Map<string, string>()
      const tables = [...body.matchAll(/\b(?:FROM|JOIN)\s+`__(CENTRAL|AUTH)__`\.`(\w+)`(?:\s+(\w+))?/g)]
      for (const m of tables) {
        expect([m[2], m[3] && !/^(ON|WHERE|FORCE|JOIN|LEFT)$/i.test(m[3])]).toEqual([m[2], true])   // toda tabela lida tem apelido
        alias.set(m[3], `${m[1]}.${m[2]}`)
        if (!out.has(`${m[1]}.${m[2]}`)) out.set(`${m[1]}.${m[2]}`, new Set())
      }
      for (const m of body.matchAll(/\b(\w+)\.`(\w+)`/g)) {
        const t = alias.get(m[1])
        if (t) out.get(t)!.add(m[2])
      }
    }
    return out
  }
  it('tabela a tabela, coluna a coluna', () => {
    const r = reads()
    const central = [...r.entries()].filter(([k]) => k.startsWith('CENTRAL.') && !k.startsWith('CENTRAL.vw_'))
      .map(([k, cs]) => [k.slice(8), [...cs].sort()] as const).sort((a, b) => a[0].localeCompare(b[0]))
    const want = Object.entries(VIEW_DEFINER_CENTRAL_READS).map(([t, cs]) => [t, [...cs].sort()] as const).sort((a, b) => a[0].localeCompare(b[0]))
    expect(central).toEqual(want)
    expect([...r.keys()].filter(k => k.startsWith('CENTRAL.vw_')).map(k => k.slice(8)).sort()).toEqual([...VIEW_DEFINER_CENTRAL_VIEWS].sort())
    const auth = [...r.entries()].filter(([k]) => k.startsWith('AUTH.')).map(([k, cs]) => [k.slice(5), [...cs].sort()] as const)
    expect(auth).toEqual(Object.entries(VIEW_DEFINER_AUTH_READS).map(([t, cs]) => [t, [...cs].sort()] as const))
  })
  it('em tb_user só id, active e deleted — nunca a senha antiga nem o hash', () => {
    expect([...VIEW_DEFINER_CENTRAL_READS.tb_user].sort()).toEqual(['active', 'deleted', 'id'])
    for (const cs of [...Object.values(VIEW_DEFINER_CENTRAL_READS), ...Object.values(VIEW_DEFINER_AUTH_READS)]) {
      expect(cs.filter(c => /password$|password_hash|activation_key/.test(c))).toEqual([])
    }
  })
  it('as views da etapa window são as três que o (e) lê uma vez cada', () => {
    expect([...STAGE_VIEWS.window].sort()).toEqual(['vw_interface_catalog', 'vw_interface_privilege', 'vw_user_link'])
  })
})

describe('os seis gatilhos da 091 nos clientes (escolha 15)', () => {
  it('as duas tabelas × bi, bu, bd', () => {
    expect(TENANT_FREEZE_TRIGGERS).toEqual([
      'tg_auth_a2_tb_institution_has_interface_bi', 'tg_auth_a2_tb_institution_has_interface_bu', 'tg_auth_a2_tb_institution_has_interface_bd',
      'tg_auth_a2_tb_user_has_privilege_bi', 'tg_auth_a2_tb_user_has_privilege_bu', 'tg_auth_a2_tb_user_has_privilege_bd',
    ])
  })
})
