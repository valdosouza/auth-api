/// <reference types="jest" />
// auth-api:AUTH.E2.P7.T10 (ficha §6 item 7) — o ATO DA JANELA sem banco: os argumentos (lista fechada), o dump com a 005, a leitura dos
// GRANT, e as CERCAS do texto: (1) as constantes de `src/ops/window-act.ts` são o mesmo texto das linhas da janela do `ops/grants.sql`
// (§1, §1b, §2d (d) e §2e, comentadas lá); (2) o §2e cobre EXATAMENTE cada tabela e coluna que o texto das views do central lê
// (`src/access-views/text.ts`), no central e no banco da casa, e nunca a senha antiga.
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  parseWindowActArgs, dumpHasMigration005, parseGrants, grantSignature, hasPrivilege, PRODUCTION_ACCOUNTS, TENANT_FREEZE_TRIGGERS,
  serviceHouseGrant, serviceHouseRevoke, ownerWindowGrants, viewDefinerStatements, migrationAccountGrants, serviceAccountGrants,
  VIEW_DEFINER_CENTRAL_READS, VIEW_DEFINER_CENTRAL_VIEWS, VIEW_DEFINER_AUTH_READS, VIEW_DEFINER_HASH, type WindowActOptions,
  readGrantLines, privilegesOn, dbPatternMatches, grantDifferences, scanDump, namePairProblem, structuralProblems, accountSql,
  TENANT_FREEZE_SPECS, TENANT_FREEZE_BODY,
} from '../ops/window-act'
import { sourceTargetProblem } from '../migration/credentials'
import { VW_INTERFACE_CATALOG, VW_USER_LINK, VW_INTERFACE_PRIVILEGE } from '../access-views/text'
import { STAGE_VIEWS } from '../ops/access-views'

const ROOT = path.resolve(__dirname, '..', '..')
const OK = ['--central', 'setes_central', '--auth', 'auth_api', '--dump', 'd.sql', '--retrato', 'r.txt', '--confirmo-setes-api-parado']

describe('argumentos (lista fechada, só os nomes reais)', () => {
  it('ensaio por padrão; --vai aplica e pede --pares', () => {
    const o = parseWindowActArgs(OK, false) as WindowActOptions
    expect(o).toMatchObject({ central: 'setes_central', auth: 'auth_api', dump: 'd.sql', retrato: 'r.txt', setesApiStopped: true, apply: false,
      expectedPairs: null, production: false })
    expect(o.accounts).toBe(PRODUCTION_ACCOUNTS)
    expect(parseWindowActArgs([...OK, '--vai', '--pares', '40'], false)).toMatchObject({ apply: true, expectedPairs: 40 })
    expect((parseWindowActArgs([...OK, '--vai'], false) as any).errors)
      .toEqual(['--vai pede --pares <n>: o total de pares (tela, CONFIGURAR) que o ensaio listou (no dev, 40)'])
    expect((parseWindowActArgs([...OK, '--pares', '4x'], false) as any).errors).toEqual(['--pares: um número inteiro (o total de pares que o ensaio listou)'])
    expect(parseWindowActArgs([...OK, '--pares', '0'], false)).toMatchObject({ apply: false, expectedPairs: 0 })
  })
  it('sem a confirmação o parse passa (a (a) a cobra: aviso no ensaio, recusa no --vai)', () => {
    expect((parseWindowActArgs(OK.filter(a => a !== '--confirmo-setes-api-parado'), false) as WindowActOptions).setesApiStopped).toBe(false)
  })
  it('recusa argumento desconhecido, repetido, e falta do dump ou do retrato', () => {
    expect(parseWindowActArgs([...OK, '--x'], false)).toEqual({ errors: ['argumento desconhecido: --x'] })
    expect(parseWindowActArgs([...OK, '--vai', '--vai', '--pares', '1'], false)).toEqual({ errors: ['argumento repetido: --vai'] })
    expect((parseWindowActArgs(['--central', 'setes_central', '--auth', 'auth_api'], false) as any).errors).toEqual([
      '--dump: o dump tirado logo antes do ato (escolha 14; B1)',
      '--retrato: o retrato dos GRANT de cada conta envolvida (escolha 14; B1)',
    ])
  })
  it('o gêmeo e a mistura não passam pelo script, em ambiente nenhum (gates A1 e S4)', () => {
    const args = (central: string, auth: string) => ['--central', central, '--auth', auth, '--dump', 'd', '--retrato', 'r']
    for (const production of [false, true]) {
      expect((parseWindowActArgs(args('auth_api_adv_x_central', 'auth_api_adv_x'), production) as any).errors).toEqual([
        '--central: só setes_central (os gêmeos correm pela suíte ao vivo, não por este script)',
        '--auth: só auth_api (os gêmeos correm pela suíte ao vivo, não por este script)',
      ])
      expect((parseWindowActArgs(args('auth_api_adv_x_central', 'auth_api'), production) as any).errors).toHaveLength(1)
      expect((parseWindowActArgs(args('setes_central', 'auth_api_adv_x'), production) as any).errors).toHaveLength(1)
    }
  })
})

describe('os bancos formam par (gate A1)', () => {
  it('no ato da janela: os dois reais, ou o gêmeo e o central DELE', () => {
    expect(namePairProblem('setes_central', 'auth_api')).toBeNull()
    expect(namePairProblem('auth_api_adv_p7w_abc123_central', 'auth_api_adv_p7w_abc123')).toBeNull()
    for (const [c, a] of [['auth_api_adv_x_central', 'auth_api'], ['setes_central', 'auth_api_adv_x'], ['auth_api_adv_y_central', 'auth_api_adv_x'],
      ['setes_x', 'auth_api'], ['auth_api_central', 'auth_api']]) {
      expect([c, a, namePairProblem(c, a)]).toEqual([c, a, expect.stringMatching(/^os bancos não formam par: /)])
    }
  })
  it('no ato da credencial: o central real só copia para o auth_api real, e o gêmeo para o gêmeo', () => {
    expect(sourceTargetProblem('setes_central', 'auth_api')).toBeNull()
    expect(sourceTargetProblem('auth_api_adv_p2_x_src', 'auth_api_adv_p2_x_dst')).toBeNull()
    expect(sourceTargetProblem('auth_api_adv_x_central', 'auth_api')).toMatch(/^Origem e destino não formam par: /)
    expect(sourceTargetProblem('setes_central', 'auth_api_adv_x')).toMatch(/^Origem e destino não formam par: /)
    expect(sourceTargetProblem('setes_central', 'setes_setes')).toBe('Banco de destino inválido: setes_setes')
    expect(sourceTargetProblem('setes_x', 'auth_api')).toBe('Banco de origem inválido: setes_x')
  })
})

describe('as contas na forma da casa (gate A15)', () => {
  it('accountSql recusa nome e host fora da forma', () => {
    expect(accountSql({ user: 'auth_api', host: '%' })).toBe("'auth_api'@'%'")
    expect(() => accountSql({ user: "x'@'%' IDENTIFIED BY 'y", host: '%' })).toThrow(/conta fora da forma/)
    expect(() => accountSql({ user: 'auth_api', host: "%' OR '1" })).toThrow(/conta fora da forma/)
  })
})

describe('o dump lido em fluxo e linha a linha: os bancos, a 005 do banco da casa e o fim (gates A13 e S9; re-gate R-A11)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-p7-dump-'))
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
  const write = (name: string, text: string) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f }
  const MIG = "INSERT INTO `_migrations` VALUES ('auth-api','001','a','2026-12-15'),('auth-api','005','b','2026-12-15');"
  const full = [
    '-- MariaDB dump 10.19', 'CREATE DATABASE /*!32312 IF NOT EXISTS*/ `setes_central` /*!40100 DEFAULT CHARACTER SET utf8mb4 */;',
    'USE `setes_central`;', "INSERT INTO `tb_x` VALUES (1,'ação');", 'CREATE DATABASE /*!32312 IF NOT EXISTS*/ `auth_api`;', 'USE `auth_api`;',
    MIG, 'CREATE DATABASE /*!32312 IF NOT EXISTS*/ `setes_setes`;', 'USE `setes_setes`;', '-- Dump completed on 2026-12-16 10:00:00', '',
  ].join('\n')
  it('em pedaços pequenos (a linha cortada entre dois pedaços), com LF ou CRLF, lê o mesmo que inteiro', () => {
    for (const [name, text] of [['lf.sql', full], ['crlf.sql', full.replace(/\n/g, '\r\n')]]) {
      const f = write(name, text)
      for (const chunk of [7, 64, 1 << 20]) {
        const d = scanDump(f, 'auth_api', chunk)
        expect([name, chunk, [...d.databases].sort(), d.has005, d.completed, d.completedAt])
          .toEqual([name, chunk, ['auth_api', 'setes_central', 'setes_setes'], true, true, '2026-12-16 10:00:00'])
      }
    }
  })
  it('sem a 005, sem o fim, sem um banco: cada falta aparece', () => {
    const d = scanDump(write('cut.sql', full.replace("('auth-api','005','b','2026-12-15')", "('auth-api','004','b','2026-12-15')")
      .replace('-- Dump completed on 2026-12-16 10:00:00', '').replace('`setes_setes`', '`outro`')), 'auth_api', 5)
    expect([[...d.databases].sort(), d.has005, d.completed, d.completedAt]).toEqual([['auth_api', 'outro', 'setes_central'], false, false, null])
  })
  it('a 005 de OUTRO banco não conta; o padrão no meio da linha não conta', () => {
    const other = full.replace(MIG, '').replace("INSERT INTO `tb_x` VALUES (1,'ação');", MIG)
    expect(scanDump(write('other.sql', other), 'auth_api').has005).toBe(false)
    expect(scanDump(write('other.sql', other), 'setes_central').has005).toBe(true)
    const inside = full.replace("(1,'ação')", "(1,'x CREATE DATABASE `falso`; -- Dump completed on 2099')")
      .replace('-- Dump completed on 2026-12-16 10:00:00', '').replace('CREATE DATABASE /*!32312 IF NOT EXISTS*/ `setes_setes`;', '')
    const d = scanDump(write('inside.sql', inside), 'auth_api')
    expect([[...d.databases].sort(), d.completed]).toEqual([['auth_api', 'setes_central'], false])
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

describe('a leitura ESTRITA dos GRANT (gate A2)', () => {
  it('papel, PROXY, rotina e SET DEFAULT ROLE não se leem: vão para unknown, sem o hash', () => {
    const g = readGrantLines([
      "GRANT USAGE ON *.* TO `auth_api`@`%` IDENTIFIED BY PASSWORD '*ABCDEF'",
      'GRANT `papel_x` TO `auth_api`@`%`',
      "GRANT PROXY ON ''@'%' TO 'auth_api'@'%'",
      'GRANT EXECUTE, ALTER ROUTINE ON PROCEDURE `auth_api`.`sp_x` TO `auth_api`@`%`',
      'SET DEFAULT ROLE `papel_x` FOR `auth_api`@`%`',
      "GRANT PROXY ON 'x'@'%' TO 'auth_api'@'%' IDENTIFIED BY PASSWORD '*SEGREDO'",
    ])
    expect(g.unknown).toHaveLength(5)
    expect(g.unknown.join()).not.toContain('SEGREDO')
    expect(g.map.size).toBe(0)
  })
  it('o WITH GRANT OPTION de qualquer linha, inclusive a do USAGE', () => {
    const g = readGrantLines([
      "GRANT USAGE ON *.* TO `auth_api`@`%` IDENTIFIED BY PASSWORD '*A' WITH GRANT OPTION",
      'GRANT SELECT ON `auth_api`.* TO `auth_api`@`%` WITH GRANT OPTION',
      'GRANT SELECT ON `setes_central`.* TO `auth_api`@`%` WITH MAX_QUERIES_PER_HOUR 10',
    ])
    expect(g.grantOption).toEqual(['*.*', '`auth_api`.*'])
    expect(grantSignature(g.map)).toEqual(['`auth_api`.* SELECT', '`setes_central`.* SELECT'])
  })
  it('grantDifferences acusa a linha estranha e o GRANT OPTION em qualquer recorte; a falta e a sobra no recorte', async () => {
    const conn = (lines: string[]) => ({ query: async () => [lines.map(l => ({ 'Grants for x': l }))] }) as any
    const a = { user: 'auth_api', host: '%' }
    const want = ['GRANT SELECT, INSERT ON `auth_api`.* TO `auth_api`@`%`']
    expect(await grantDifferences(conn(['GRANT USAGE ON *.* TO `auth_api`@`%`', 'GRANT INSERT, SELECT ON `auth_api`.* TO `auth_api`@`%`']), a, want)).toEqual([])
    expect(await grantDifferences(conn(['GRANT SELECT ON `auth_api`.* TO `auth_api`@`%`', 'GRANT DROP ON `outro`.* TO `auth_api`@`%`']), a, want))
      .toEqual(["'auth_api'@'%': falta `auth_api`.* INSERT SELECT", "'auth_api'@'%': sobra `auth_api`.* SELECT", "'auth_api'@'%': sobra `outro`.* DROP"])
    const house = (o: string) => o === '`auth_api`.*'
    expect(await grantDifferences(conn(['GRANT INSERT, SELECT ON `auth_api`.* TO `auth_api`@`%`', 'GRANT DROP ON `outro`.* TO `auth_api`@`%`',
      'GRANT `papel` TO `auth_api`@`%`', 'GRANT SELECT ON `x`.* TO `auth_api`@`%` WITH GRANT OPTION']), a, want, house)).toEqual([
      "'auth_api'@'%': linha que a leitura não reconhece (papel, PROXY ou rotina?) — GRANT `papel` TO `auth_api`@`%`",
      "'auth_api'@'%': WITH GRANT OPTION em `x`.*",
    ])
  })
  it('os curingas do banco: `\\_` literal, `_` e `%` curingas (gate S10)', () => {
    expect(dbPatternMatches('setes\\_%', 'setes_central')).toBe(true)
    expect(dbPatternMatches('setes\\_%', 'setesXcentral')).toBe(false)
    expect(dbPatternMatches('setes_%', 'setesXcentral')).toBe(true)
    expect(dbPatternMatches('auth\\_api\\_adv%', 'auth_api_adv_p7w_1_central')).toBe(true)
    expect(dbPatternMatches('auth\\_api\\_adv%', 'auth_api')).toBe(false)
    const g = parseGrants(['GRANT SELECT, TRIGGER ON `setes\\_%`.* TO x', 'GRANT DROP ON `setes_central`.`tb_a` TO x', 'GRANT ALTER (`id`) ON `setes_central`.`tb_b` TO x'])
    expect([...privilegesOn(g, 'setes_central')].sort()).toEqual(['SELECT', 'TRIGGER'])
    expect([...privilegesOn(g, 'setes_central', '*')].sort()).toEqual(['DROP', 'SELECT', 'TRIGGER'])
    expect([...privilegesOn(g, 'setes_central', 'tb_b')].sort()).toEqual(['SELECT', 'TRIGGER'])
    expect(hasPrivilege(g, 'TRIGGER', 'setes_central')).toBe(true)
    expect(hasPrivilege(g, 'TRIGGER', 'auth_api')).toBe(false)
  })
})

describe('as estruturais na (a), com conexão falsa (gate A6)', () => {
  const conn = (inst: { id: number; s: string; live: number }[], tables: Record<string, string[]>) => ({
    query: async (sql: string, params?: unknown[]) => {
      if (/FROM `c`\.tb_institution/.test(sql)) return [inst]
      if (/information_schema\.TABLES/.test(sql)) return [(tables[String((params as unknown[])[0])] ?? []).map(t => ({ t }))]
      throw new Error(`consulta inesperada: ${sql}`)
    },
  }) as any
  it('o vivo com as duas tabelas e nome da regra passa; o inativo não conta', async () => {
    const both = ['tb_institution_has_interface', 'tb_user_has_privilege']
    expect(await structuralProblems(conn([{ id: 1, s: 'setes_a', live: 1 }, { id: 2, s: 'setes_b', live: 0 }], { setes_a: both }), 'c', { production: false })).toEqual([])
  })
  it('sem uma tabela, ou com nome fora da regra, acusa', async () => {
    expect(await structuralProblems(conn([{ id: 1, s: 'setes_a', live: 1 }, { id: 3, s: 'x y', live: 1 }], { setes_a: ['tb_user_has_privilege'] }), 'c',
      { production: false })).toEqual(['setes_a: sem tb_institution_has_interface', 'estabelecimento 3: o nome "x y" não passa na regra das procedures'])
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
  it('§1b em produção: só o ALL da casa — o SELECT do central espera a P-37 (D-AU50 (2); gate S6)', () => {
    expect(migrationAccountGrants(true)).toEqual(["GRANT ALL PRIVILEGES ON `auth_api`.* TO 'auth_api_migration'@'%'"])
    expect(migrationAccountGrants(false).filter(s => s.includes('`setes_central`')).length).toBeGreaterThan(0)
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
  it('as views da etapa window são as três que a (f) lê uma vez cada', () => {
    expect([...STAGE_VIEWS.window].sort()).toEqual(['vw_interface_catalog', 'vw_interface_privilege', 'vw_user_link'])
  })
})

describe('os seis gatilhos da 091 nos clientes (escolha 15; D-AU60)', () => {
  it('cada um com a tabela e o evento do nome; o corpo é a lista positiva dos nomes reais', () => {
    expect(TENANT_FREEZE_SPECS.map(s => `${s.name} ${s.table} ${s.event}`)).toEqual(TENANT_FREEZE_TRIGGERS.map(n => {
      const m = /^tg_auth_a2_(.+)_(bi|bu|bd)$/.exec(n)!
      return `${n} ${m[1]} ${({ bi: 'INSERT', bu: 'UPDATE', bd: 'DELETE' } as Record<string, string>)[m[2]]}`
    }))
    expect(TENANT_FREEZE_BODY).toContain("NOT IN ('auth_api', 'setes_migration')")
    expect(TENANT_FREEZE_BODY).toMatch(/^BEGIN .* END$/)
  })
  it('as duas tabelas × bi, bu, bd', () => {
    expect(TENANT_FREEZE_TRIGGERS).toEqual([
      'tg_auth_a2_tb_institution_has_interface_bi', 'tg_auth_a2_tb_institution_has_interface_bu', 'tg_auth_a2_tb_institution_has_interface_bd',
      'tg_auth_a2_tb_user_has_privilege_bi', 'tg_auth_a2_tb_user_has_privilege_bu', 'tg_auth_a2_tb_user_has_privilege_bd',
    ])
  })
})
