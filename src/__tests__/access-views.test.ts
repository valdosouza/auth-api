// auth-api:AUTH.E2.P5 (mudança 1; D-AU35, D-AU36, D-AU29) — o TEXTO das views do veredito: nomes validados, colunas do contrato, forma
// fundível, as cercas dos literais e o vetor reproduzível.
import fs from 'fs'
import path from 'path'
import {
  assertDefiner, centralViewStatements, tenantViewStatements, VIEW_COLUMNS, VIEW_CONFIGURE_PRIVILEGE_ID, VIEW_DELEGABLE_KEYS,
  VIEW_SETES_INSTITUTION_ID, SET_NAMES,
} from '../access-views'
import { accessViewsVector } from '../access-views/vector'
import { PRIVILEGE_ID } from '../registry/registry-guard'
import { SETES_INSTITUTION_ID } from '../http/guards'
import { DELEGABLE_SUPER_INTERFACES } from '../user-privilege/user-privilege'
import { CENTRAL_READS } from '../login/central-readiness'
import { CORE_READ_COLUMNS } from './fixtures/core-readers'

const ROOT = path.join(__dirname, '..', '..')
const window = (): string[] => centralViewStatements({ central: 'setes_central', auth: 'auth_api', stage: 'window' })
const tenant = (): string[] => tenantViewStatements({ central: 'setes_central' })
const all = (): string[] => [...window(), ...tenant()].filter(s => s !== SET_NAMES)

/** O nome da view e as colunas da lista do SELECT (o último identificador de cada item, no nível de topo). */
function viewOf(sql: string): { name: string; columns: string[] } {
  const name = /VIEW (?:`[^`]+`\.)?`([^`]+)` AS/.exec(sql)?.[1] ?? ''
  const body = sql.slice(sql.indexOf(' AS\nSELECT ') + ' AS\nSELECT '.length, sql.search(/\n\s+FROM /))
  const items: string[] = []
  let depth = 0, cur = ''
  for (const ch of body) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) { items.push(cur); cur = '' } else cur += ch
  }
  items.push(cur)
  return { name, columns: items.map(i => /`([^`]+)`\s*$/.exec(i.trim())?.[1] ?? `?${i.trim()}`) }
}

describe('mudança 1 — os nomes passam pelos validadores da casa', () => {
  it.each(['setes_central; DROP', 'mysql', 'setes_setes', '', 'auth_api'])('recusa o central %p', (bad) => {
    expect(() => centralViewStatements({ central: bad, stage: 'additive' })).toThrow(/AUTH_CENTRAL_DB inválido/)
    expect(() => tenantViewStatements({ central: bad })).toThrow(/AUTH_CENTRAL_DB inválido/)
  })
  it.each(['setes_central', 'setes_x', 'auth', 'auth_api`; --'])('recusa o banco da auth-api %p', (bad) => {
    expect(() => centralViewStatements({ central: 'setes_central', auth: bad, stage: 'window' })).toThrow()
  })
  it('a etapa window exige o banco da auth-api; etapa desconhecida recusa', () => {
    expect(() => centralViewStatements({ central: 'setes_central', stage: 'window' })).toThrow(/exige o banco da auth-api/)
    expect(() => centralViewStatements({ central: 'setes_central', stage: 'tudo' as any })).toThrow(/etapa inválida/)
  })
  it.each(["setes_migration@%", "'a'@'%' OR 1", "'a`'@'%'", "'a'@'%';", "''@'%'", 'x'])('recusa o DEFINER %p', (bad) => {
    expect(() => assertDefiner(bad)).toThrow(/DEFINER inválido/)
  })
  it('o schema de cliente: setes_<x> ou a cópia da suíte; nunca o central', () => {
    expect(tenantViewStatements({ central: 'setes_central', tenant: 'setes_loja' })[1]).toContain('`setes_loja`.`vw_user_reach`')
    expect(() => tenantViewStatements({ central: 'setes_central', tenant: 'setes_central' })).toThrow(/schema de cliente inválido/)
    expect(() => tenantViewStatements({ central: 'setes_central', tenant: 'setes_a`b' })).toThrow(/schema de cliente inválido/)
  })
  it('sem schema, o texto por cliente sai SEM qualificador (a migration roda dentro do schema) e todo marcador foi trocado', () => {
    for (const s of [...window(), ...tenant()]) expect(s).not.toMatch(/__[A-Z]+__/)
    expect(tenant()[1]).toContain('VIEW `vw_user_reach` AS')
    expect(tenant()[2]).toContain('LEFT JOIN `tb_user_has_privilege` g')
  })
  it('a etapa aditiva é SÓ a view do par (D-AU36); a window traz a catálogo, o vínculo e o par, nessa ordem', () => {
    const add = centralViewStatements({ central: 'setes_central', stage: 'additive' })
    expect(add.map(s => viewOf(s).name)).toEqual(['', 'vw_interface_privilege'])
    expect(add[0]).toBe(SET_NAMES)
    expect(window().map(s => viewOf(s).name)).toEqual(['', 'vw_interface_catalog', 'vw_user_link', 'vw_interface_privilege'])
  })
  it('o DEFINER entra na forma do MariaDB', () => {
    const [, v] = centralViewStatements({ central: 'setes_central', stage: 'additive', definer: "'setes_migration'@'%'" })
    expect(v.startsWith("CREATE OR REPLACE DEFINER = 'setes_migration'@'%' SQL SECURITY DEFINER VIEW `setes_central`.`vw_interface_privilege` AS")).toBe(true)
  })
})

describe('mudança 1 — as colunas são o contrato dos leitores', () => {
  // CÓPIA CITADA das listas do SELECT das origens: `sql/70:56-82` (central), `setes-api` 2f98087 075:27-48 e 076:53-76 (por schema)
  const ORIGIN: Record<string, string[]> = {
    vw_interface_catalog: ['tb_interface_id', 'interface_key', 'delegable'],
    vw_user_link:         ['tb_user_id', 'tb_institution_id', 'schema_name', 'password_set_at', 'profile', 'vendor'],
    vw_user_reach:        ['tb_user_id', 'tb_institution_id', 'tb_interface_id', 'interface_key', 'profile', 'delegable'],
    vw_user_access:       ['tb_user_id', 'tb_institution_id', 'tb_interface_id', 'interface_key', 'tb_privilege_id', 'privilege', 'profile', 'delegable'],
  }
  it('cada view do texto tem as colunas de VIEW_COLUMNS, na ordem; as que já existiam = a origem', () => {
    const got = Object.fromEntries(all().map(s => { const v = viewOf(s); return [v.name, v.columns] }))
    expect(got).toEqual(VIEW_COLUMNS)
    for (const [v, cols] of Object.entries(ORIGIN)) expect([v, VIEW_COLUMNS[v]]).toEqual([v, cols])
  })
  it('o que o núcleo lê de cada view existe nela; a lista do boot da auth-api lê a vw_user_link inteira', () => {
    for (const [v, cols] of Object.entries(CORE_READ_COLUMNS)) {
      expect([v, cols.filter(c => !(VIEW_COLUMNS[v] ?? []).includes(c))]).toEqual([v, []])
    }
    expect(CENTRAL_READS.vw_user_link).toEqual(VIEW_COLUMNS.vw_user_link)
  })
})

describe('mudança 1 — FUNDÍVEL e as cercas dos literais', () => {
  it('nenhum comando tem UNION, DISTINCT, GROUP BY, LIMIT, HAVING nem subconsulta na lista do SELECT', () => {
    for (const s of all()) {
      expect(s).not.toMatch(/\b(UNION|DISTINCT|GROUP\s+BY|LIMIT|HAVING|TEMPTABLE)\b/i)
      const select = s.slice(s.indexOf(' AS\nSELECT '), s.search(/\n\s+FROM /))
      expect(select).not.toMatch(/\(\s*SELECT\b/i)
      expect((s.match(/\bSELECT\b/g) ?? []).length - (s.match(/EXISTS \(SELECT/g) ?? []).length).toBe(1)
    }
  })
  it('coluna nascida de literal ou de texto do registro tem COLLATE utf8mb4_bin', () => {
    const joined = all().join('\n')
    for (const alias of ['interface_key', 'delegable', 'profile', 'vendor', 'privilege']) {
      const defs = joined.split('\n').filter(l => new RegExp(`AS \`${alias}\``).test(l))
      for (const l of defs) expect([alias, /COLLATE utf8mb4_bin AS/.test(l)]).toEqual([alias, true])
    }
  })
  it('os literais do texto são as constantes do código (1 da Setes, a lista delegável, 11 do CONFIGURAR)', () => {
    expect(VIEW_SETES_INSTITUTION_ID).toBe(SETES_INSTITUTION_ID)
    expect([...VIEW_DELEGABLE_KEYS]).toEqual([...DELEGABLE_SUPER_INTERFACES])
    expect(VIEW_CONFIGURE_PRIVILEGE_ID).toBe(PRIVILEGE_ID.CONFIGURAR)
    const priv = window()[3]
    expect(priv).toContain(`p.\`id\` = ${PRIVILEGE_ID.CONFIGURAR} AND p.\`description\` COLLATE utf8mb4_bin = 'CONFIGURAR'`)
  })
  it('a vw_user_link lê a credencial VIVA do banco da auth-api, e o instante é o DELA (D-AU3, D-EA7)', () => {
    const link = window()[2]
    expect(link).toContain("JOIN `auth_api`.`tb_user_credential` c ON c.`tb_user_id` = ihu.`tb_user_id` AND c.`deleted` = 'N'")
    expect(link).toContain('c.`password_set_at`')
    expect(link).not.toContain('u.`password_set_at`')
    expect(link).not.toMatch(/password_hash|login_email/)          // nunca o segredo nem o e-mail
  })
  it('a vw_user_access tira o par da vw_interface_privilege (a regra única, D-AU29)', () => {
    const acc = tenant()[2]
    expect(acc).toContain('JOIN `setes_central`.`vw_interface_privilege` v')
    expect(acc).not.toMatch(/tb_interface_has_privilege|tb_privilege\b/)
  })
})

describe('mudança 1 — o vetor', () => {
  it('regerado é igual ao do disco (`npm run contract:access-views`)', () => {
    const disk = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract', 'access-views-vector.json'), 'utf8'))
    expect(disk).toEqual(JSON.parse(JSON.stringify(accessViewsVector())))
  })
})

describe('mudança 3 — "um SQL só" (T3, D-AU29): o par que EXISTE é lido só pela view', () => {
  it('nenhum SQL do src fora do registro (escrita/gestão do catálogo), do texto das views, da lista do boot e do congelamento cita tb_interface_has_privilege', () => {
    const fs = require('fs') as typeof import('fs')
    const path = require('path') as typeof import('path')
    const SRC = path.resolve(__dirname, '..')
    const ALLOWED = ['access-views/', 'registry/', 'login/central-readiness.ts', 'ops/access-freeze.ts', 'ops/access-views.ts',   // o aplicador só confere a tabela no information_schema
      'ops/window-act.ts']   // AUTH.E2.P7.T10: o ato da janela — o §2e da dona das views, a pré-condição (a) e a saída dos pares derivados (g), D-AU29
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory()
      ? (e.name === '__tests__' ? [] : walk(path.join(d, e.name))) : e.name.endsWith('.ts') ? [path.join(d, e.name)] : [])
    const hits = walk(SRC).map(f => path.relative(SRC, f).split(path.sep).join('/'))
      .filter(f => /tb_interface_has_privilege/.test(fs.readFileSync(path.join(SRC, f), 'utf8')))
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.filter(f => !ALLOWED.some(a => f === a || f.startsWith(a)))).toEqual([])
    // a tela de permissões lê a view (o mesmo SQL que a vw_user_access)
    expect(fs.readFileSync(path.join(SRC, 'user-privilege/user-privilege.ts'), 'utf8').match(/\$\{central\(\)\}\.vw_interface_privilege/g)?.length).toBe(3)
  })
})

describe('mudança 5 — o desempenho no TEXTO (T2, D-AU8)', () => {
  it('o catálogo e o par buscam pela CHAVE (FORCE INDEX (PRIMARY)) — sem isso, a junção por bloco leva o accessRows do admin a ~30 ms', () => {
    const { VW_INTERFACE_CATALOG, VW_INTERFACE_PRIVILEGE } = require('../access-views') as typeof import('../access-views')
    expect(VW_INTERFACE_CATALOG).toMatch(/`tb_interface` i FORCE INDEX \(PRIMARY\)\n/)
    expect(VW_INTERFACE_PRIVILEGE).toMatch(/`tb_interface_has_privilege` ihp FORCE INDEX \(PRIMARY\)\n/)
  })
})

describe('mudança 6 — o aplicador do central (argumentos e recusas)', () => {
  const { parseAccessViewsArgs, accessViewsStatements, installAccessViews, STAGE_VIEWS } = require('../ops/access-views') as typeof import('../ops/access-views')
  const errs = (argv: string[]) => { const r = parseAccessViewsArgs(argv); return 'errors' in r ? r.errors : [] }
  it('additive: só a view do par, sem o banco da auth-api; ensaio por padrão', () => {
    const o = parseAccessViewsArgs(['--stage', 'additive', '--central', 'setes_central'])
    expect(o).toEqual({ stage: 'additive', central: 'setes_central', auth: null, definer: null, apply: false })
    const s = accessViewsStatements(o as any)
    expect(s[0]).toBe('SET NAMES utf8mb4')
    expect(s.slice(1).map(x => /VIEW `[^`]+`\.`([^`]+)`/.exec(x)![1])).toEqual(['vw_interface_privilege'])
    expect(STAGE_VIEWS.additive).toEqual(['vw_interface_privilege'])
  })
  it("window: catálogo, vínculo, par; --definer na forma 'conta'@'host'; --vai aplica", () => {
    const o = parseAccessViewsArgs(['--stage', 'window', '--central', 'setes_central', '--auth', 'auth_api', '--definer', "'setes_migration'@'%'", '--vai'])
    expect(o).toMatchObject({ stage: 'window', auth: 'auth_api', definer: "'setes_migration'@'%'", apply: true })
    const s = accessViewsStatements(o as any)
    expect(s.slice(1).map(x => /VIEW `[^`]+`\.`([^`]+)`/.exec(x)![1])).toEqual(['vw_interface_catalog', 'vw_user_link', 'vw_interface_privilege'])
    expect(s.slice(1).every(x => x.includes("DEFINER = 'setes_migration'@'%' SQL SECURITY DEFINER"))).toBe(true)
  })
  it.each([
    [['--central', 'setes_central'], '--stage'],
    [['--stage', 'tudo', '--central', 'setes_central'], '--stage'],
    [['--stage', 'additive', '--central', 'setes_setes'], '--central'],
    [['--stage', 'additive', '--central', 'setes_central`; DROP'], '--central'],
    [['--stage', 'window', '--central', 'setes_central'], '--auth'],
    [['--stage', 'window', '--central', 'setes_central', '--auth', 'outro_banco'], '--auth'],
    [['--stage', 'additive', '--central', 'setes_central', '--auth', 'auth_api'], '--auth'],
    [['--stage', 'additive', '--central', 'setes_central', '--definer', 'root@%'], '--definer'],
    [['--stage', 'additive', '--central', 'setes_central', '--definer', "'a'@'%' SQL SECURITY INVOKER"], '--definer'],
    [['--stage', 'additive', '--central', 'setes_central', '--vai', '--vai'], 'repetido'],
    [['--stage', 'additive', '--central', 'setes_central', '--force'], 'desconhecido'],
  ])('recusa %j (%s)', (argv, what) => {
    expect(errs(argv as string[]).some(e => e.includes(what))).toBe(true)
  })
  it('sem --vai, instalar recusa antes de qualquer comando', async () => {
    const query = jest.fn()
    await expect(installAccessViews({ query } as any, { stage: 'additive', central: 'setes_central', auth: null, definer: null, apply: false }))
      .rejects.toThrow('ensaio')
    expect(query).not.toHaveBeenCalled()
  })
})
