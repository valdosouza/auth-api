/// <reference types="jest" />
// SONDAS do predicado portado da cerca de igualdade (auth-api:AUTH.E2.P6, D-AU38) — só funções puras, nenhuma pasta irmã (o `npm test`
// roda no clone da tag pelo `scripts/pack-release.mjs`, que assume que os testes da auth-api não leem irmã). As sondas do setes-api vêm
// de `setes-api src/__tests__/privilege-catalog-fence.test.ts:394-549` @ 2f98087 (sem as de higiene interna dele); as da nfe-api são
// novas. A cerca contra as irmãs é `npm run test:fence`. A regra: `D:\Vault\projetos\auth-api\SUBJECT\OPERACAO\skills\interface-e-privilegios.md`.
import {
  scanTs, scanDartFile, appImportGraph, sharedFileInterfaces, expandSharedSite, appModuleInterfaces, constStringArray, tupleTypeStrings,
  orderInterfaceKeyDomain, nfePrimitives, FenceScan,
  API_PRIMITIVES, API_RESOLVERS, NFSE_PRIMITIVES, NFE_IMPL, TS_PROBES, DART_PROBES, DART_PROBE_MODULES, DART_PROBE_CONSTANTS,
} from '../test-setup/registry-fence'
import { PRIVILEGE_ID, ORDER_BRANCH_INTERFACES } from '../registry/registry-guard'
import { declarationProblems, routerPairs, routesOutsideVocabulary } from '../registry/declaration-compare'

describe('sondas — o predicado portado enxerga o que o do setes-api enxerga (D-PV9; auth-api:AUTH.E2.P6)', () => {
  it.each(TS_PROBES.map(p => [p.code.split('\n')[0].slice(0, 70), p] as const))('TS: %s', (_t, p) => {
    const r = scanTs([{ file: p.file ?? 'probe.ts', code: p.code }], API_PRIMITIVES, 'api', { resolvers: API_RESOLVERS })
    expect([...new Set(r.pairs.map(x => `${x.interface}|${x.privilege}`))].sort()).toEqual([...p.pairs].sort())
    expect(r.unresolved.length > 0 ? 'reprova' : 'passa').toBe(p.unresolved > 0 ? 'reprova' : 'passa')
  })

  it.each(DART_PROBES.map(p => [`${p.file.split('/').slice(-3).join('/')} ${p.code.slice(0, 50)}`, p] as const))('Dart: %s', (_t, p) => {
    const r = scanDartFile(p.file, p.code, DART_PROBE_MODULES, DART_PROBE_CONSTANTS)
    expect(r.pairs.map(x => `${x.interface}|${x.privilege}`)).toEqual(p.pairs)
    expect(r.shared.length).toBe(p.shared)
    expect(r.unresolved.length > 0 ? 'reprova' : 'passa').toBe(p.unresolved > 0 ? 'reprova' : 'passa')
  })

  it('a nfse-api (D-PV53): o verbo pelo NOME; guarda pelo RAMO vale nas três interfaces; número do núcleo e nome fora do catálogo reprovam', () => {
    const r = scanTs([{ file: 'r.ts', code: `await requireBranchPrivilege(ctx, inst, ref, 'CANCELAR')\n` +
      `const KS = ['orders'] as const\nawait passScope(ctx, inst, KS, 'CONSULTAR')` }], NFSE_PRIMITIVES, 'nfse')
    expect(r.pairs.map(x => `${x.interface}|${x.privilege}`).sort())
      .toEqual(['order-returns|CANCELAR', 'orders|CANCELAR', 'orders|CONSULTAR', 'service-orders|CANCELAR'])
    expect(r.unresolved).toEqual([])
    // o número do núcleo (D-PV53 tirou `erp.PRIVILEGE_*`): na guarda não resolve; fora dela é solto
    const old = scanTs([{ file: 'o.ts', code: `import { erp } from 'fiscal-api'\nawait requireBranchPrivilege(ctx, inst, ref, erp.PRIVILEGE_CANCELAR)` }],
      NFSE_PRIMITIVES, 'nfse')
    expect(old.unresolved.length).toBeGreaterThan(0)
    expect(scanTs([{ file: 'l.ts', code: `import { erp } from 'fiscal-api'\nconst p = erp.PRIVILEGE_CANCELAR` }], NFSE_PRIMITIVES, 'nfse').loose.length)
      .toBe(1)
    // nome fora do catálogo, ou com caixa trocada (a view compara EXATO — COLLATE utf8mb4_bin)
    for (const bad of [`'TRANSMISSAO'`, `'transmitir'`]) {
      expect(scanTs([{ file: 'b.ts', code: `await requireBranchPrivilege(ctx, inst, ref, ${bad})` }], NFSE_PRIMITIVES, 'nfse').unresolved.length)
        .toBeGreaterThan(0)
    }
    // o veredito do núcleo chamado DIRETO fora de guards.ts é guarda nova: lida pelo par (e reprova se ilegível)
    const direct = scanTs([{ file: 'd.ts', code: `await access.accessVerdict(ctx.pool, inst, ['service-orders'], 'TRANSMITIR')\n` +
      `await access.grantedKeys(ctx.pool, inst, keys, 'CANCELAR')` }], NFSE_PRIMITIVES, 'nfse')
    expect(direct.pairs.map(x => `${x.interface}|${x.privilege}`)).toEqual(['service-orders|TRANSMITIR'])
    expect(direct.unresolved.length).toBe(1)
  })

  it('derivada seguida pelo SÍMBOLO entre arquivos (import por nome, alias e namespace); homônima de outro módulo não conta', () => {
    const r = scanTs([
      { file: 'src/shared/x/gate.ts', code: `export function gate(k: string) { return requirePrivilege(k, PRIVILEGE_EXCLUIR) }` },
      { file: 'src/modules/a/a.routes.ts', code: `import { gate } from '@shared/x/gate'\nrouter.delete('/:id', gate('contracts'))` },
      { file: 'src/modules/b/b.routes.ts', code: `import * as G from '../../shared/x/gate'\nrouter.delete('/:id', G.gate('carriers'))` },
      { file: 'src/modules/c/c.service.ts', code: `import { gate } from './outro'\nexport const z = gate(req.body.k)` },
    ], API_PRIMITIVES, 'api')
    expect(r.pairs.map(x => `${x.interface}|${x.privilege}`).sort()).toEqual(['carriers|EXCLUIR', 'contracts|EXCLUIR'])
    expect(r.unresolved).toEqual([])
    const renamed = scanTs([
      { file: 'src/shared/x/gate.ts', code: `export function gate(k: string) { return requirePrivilege(k, PRIVILEGE_EXCLUIR) }` },
      { file: 'src/modules/a/a.routes.ts', code: `import { gate as g } from '@shared/x/gate'\nrouter.delete('/:id', g('contracts'))` },
    ], API_PRIMITIVES, 'api')
    expect(renamed.unresolved.length).toBeGreaterThan(0)
  })

  it('derivada importada pelo BARRIL da peça (export *, export { } from, import de pasta, .js) é seguida até quem declara', () => {
    const gate = { file: 'src/shared/cashier-gate/cashier-gate.ts',
      code: `export function cashierGate(key: string) { return requirePrivilege(key, PRIVILEGE_ALTERAR) }\nexport function cashierCan(p: number) { return requirePrivilege('cashier', p) }` }
    const r = scanTs([
      gate,
      { file: 'src/shared/cashier-gate/index.ts', code: `export * from './cashier-gate'` },
      { file: 'src/shared/caixa/index.ts', code: `export { cashierGate } from '../cashier-gate/cashier-gate'` },
      { file: 'src/modules/cashier/cashier.routes.ts', code: `import { cashierGate, cashierCan } from '@shared/cashier-gate'\n` +
          `router.put('/close', cashierGate('cashier'))\nrouter.get('/pdf', cashierCan(4))` },
      { file: 'src/modules/bank-slips/x.routes.ts', code: `import * as G from '../../shared/cashier-gate'\nrouter.post('/a', G.cashierGate('bank-slips'))` },
      { file: 'src/modules/checks/y.routes.ts', code: `import { cashierGate } from '@shared/caixa'\nrouter.post('/b', cashierGate('checks'))` },
      { file: 'src/modules/orders/z.routes.ts', code: `import { cashierGate } from '../../shared/cashier-gate/cashier-gate.js'\nrouter.post('/c', cashierGate('orders'))` },
    ], API_PRIMITIVES, 'api')
    expect(r.pairs.map(x => `${x.interface}|${x.privilege}`).sort())
      .toEqual(['bank-slips|ALTERAR', 'cashier|ALTERAR', 'cashier|IMPRIMIR', 'checks|ALTERAR', 'orders|ALTERAR'])
    expect(r.unresolved).toEqual([])
  })

  it('a política da costura A1: lista com a constante e o verbo importado — a derivada é lida em cada chamada (mesmo importada de outro módulo)', () => {
    const r = scanTs([
      { file: 'src/modules/settlements/settlements.discount-policy.ts', code:
          `import { PRIVILEGE_DESCONTO } from '@shared/auth/privileges'\nexport const SETTLEMENTS_INTERFACE = 'settlements'\n` +
          `export const CHARGE_AGREEMENTS_INTERFACE = 'bank-charge-agreements'\n` +
          `export async function assertDiscountAliquot(inst: any, requested: number, interfaceKey: string) {\n` +
          `  if ((await accessVerdict(inst, [interfaceKey], PRIVILEGE_DESCONTO)) === 'ok') return }\n` +
          `export async function assertDiscountPolicy(inst: any) { return assertDiscountAliquot(inst, 1, SETTLEMENTS_INTERFACE) }` },
      { file: 'src/modules/bank-charge-agreements/bank-charge-agreements.controller.ts', code:
          `import { assertDiscountAliquot, CHARGE_AGREEMENTS_INTERFACE } from '@modules/settlements/settlements.discount-policy'\n` +
          `await assertDiscountAliquot(req.institution!, 2, CHARGE_AGREEMENTS_INTERFACE)` },
    ], API_PRIMITIVES, 'api')
    expect(r.pairs.map(x => `${x.interface}|${x.privilege}`).sort()).toEqual(['bank-charge-agreements|DESCONTO', 'settlements|DESCONTO'])
    expect(r.unresolved).toEqual([])
  })

  it('primitiva REGISTRADA com consumo dinâmico (o reaplicar): o registro diz o que ela consome; o repasse dentro dela não reprova', () => {
    const file = 'src/modules/bank-slips/bank-slips.reapply-policy.ts'
    const r = scanTs([{ file, code:
      `import { PRIVILEGE_ALTERAR, PRIVILEGE_CANCELAR } from '@shared/auth/privileges'\nexport const REAPPLY_INTERFACE = 'bank-slips'\n` +
      `export function reapplyPrivilegeFor(kind: string) { return kind === 'R' ? PRIVILEGE_ALTERAR : PRIVILEGE_CANCELAR }\n` +
      `export async function reapplyEffectVerdict(inst: any, event: any) {\n  const privilegeId = reapplyPrivilegeFor(event.kind)\n` +
      `  const interfaces = [REAPPLY_INTERFACE] as const\n  return reapplyVerdictFor(inst, interfaces, privilegeId) }\n` +
      `function reapplyVerdictFor(inst: any, interfaces: readonly string[], privilegeId: number) { return privilegeVerdict(inst, interfaces, privilegeId) }` }],
    API_PRIMITIVES, 'api')
    expect(r.pairs.map(x => `${x.interface}|${x.privilege}`).sort()).toEqual(['bank-slips|ALTERAR', 'bank-slips|CANCELAR'])
    expect(r.unresolved).toEqual([])
    // a MESMA forma sem o registro (outro arquivo = outro símbolo): o privilégio da voz não é legível — reprova
    const unregistered = scanTs([{ file: 'src/modules/x/x.policy.ts', code:
      `export async function v(inst: any, event: any) { const id = pick(event.kind)\n  return privilegeVerdict(inst, ['bank-slips'], id) }` }],
    API_PRIMITIVES, 'api')
    expect(unregistered.unresolved.length).toBeGreaterThan(0)
  })

  it('peça compartilhada do app: as telas são as que a ALCANÇAM pelo grafo (direto, por outra peça ou por barril)', () => {
    const g = appImportGraph([
      { file: 'apps/web/lib/app/shared/register/register_form_page.dart', code: `import 'package:core/core.dart';` },
      { file: 'apps/web/lib/app/shared/register/register.dart', code: `export 'register_form_page.dart';` },
      { file: 'apps/web/lib/app/modules/customers/presentation/page/p.dart', code: `import '../../../../shared/register/register_form_page.dart';` },
      { file: 'apps/web/lib/app/modules/order_returns/presentation/page/p.dart', code: `import 'package:setes_web/app/shared/register/register.dart';` },
      { file: 'apps/web/lib/app/modules/home/home_module.dart', code: `import '../../shared/register/register.dart';` },
      { file: 'apps/web/lib/app/modules/sem_rota/p.dart', code: `// import '../../shared/register/register.dart';` },
      { file: 'apps/web/lib/app/modules/settlements/s.dart', code: `import 'x.dart' if (dart.library.html) '../../shared/register/register.dart';` },
    ])
    const r = sharedFileInterfaces('apps/web/lib/app/shared/register/register_form_page.dart', g,
      new Map([['customers', 'customers'], ['order_returns', 'order-returns'], ['settlements', 'settlements']]))
    expect(r).toEqual({ interfaces: ['customers', 'order-returns', 'settlements'], unmapped: [] })
  })

  it('site compartilhado: a exclusão SUBTRAI da derivação (tela nova entra sozinha); alcance vazio e exclusão podre reprovam', () => {
    const site = { site: 'apps/web/lib/app/shared/register/register_search_page.dart: can(\'INSERIR\')', privilege: 'INSERIR' as const }
    const derived = { interfaces: ['customers', 'interface-configs', 'merchandise'], unmapped: [] }
    const r = expandSharedSite(site, derived, { reason: 'botão Novo da fábrica', exclude: { 'interface-configs': 'painel sem Novo (só ALTERAR/VISUALIZAR — D-PV1)' } })
    expect(r.pairs.map(p => p.interface)).toEqual(['customers', 'merchandise'])
    expect(r.problems).toEqual([])
    expect(expandSharedSite(site, { interfaces: [], unmapped: [] }, { reason: 'x' }).problems.length).toBe(1)
    expect(expandSharedSite(site, derived, { reason: 'x', exclude: { cashier: 'não usa mais a fábrica faz tempo' } }).problems.length).toBe(1)
    expect(expandSharedSite(site, derived, { reason: 'x', exclude: { customers: '' } }).problems.length).toBe(1)
  })

  it('o mapa do app lê o interfaceRoutes (pasta = rota com _)', () => {
    const m = appModuleInterfaces(`const interfaceRoutes = {\n  'order-returns': '/home/order-returns/',\n  'users':      '/home/users/',\n}`)
    expect([...m]).toEqual([['order_returns', 'order-returns'], ['users', 'users']])
  })

  it('o vocabulário do núcleo e as constantes de privilégio são lidos de um arquivo TS', () => {
    expect(constStringArray(`export const PRIVILEGE_NAMES = [\n  'INSERIR', 'ALTERAR',\n] as const`, 'PRIVILEGE_NAMES')).toEqual(['INSERIR', 'ALTERAR'])
    expect(constStringArray(`export const X = 1`, 'PRIVILEGE_NAMES')).toBeNull()
  })
})


describe('sondas da nfe-api (D-AU38: lacuna (ii) da D-PV50) e do núcleo lido pelos .d.ts (D-F228)', () => {
  const NFE = nfePrimitives(['orders', 'order-returns'])
  const pairs = (r: FenceScan): string[] => r.pairs.map(x => `${x.interface}|${x.privilege}`).sort()

  it('requireBranchPrivilege: o verbo pelo NOME nas três interfaces do ramo, consumidor nfe', () => {
    const r = scanTs([{ file: 'src/modules/invoices/invoices.routes.ts', code: `await requireBranchPrivilege(ctx, inst, ref, 'TRANSMITIR')` }],
      NFE, 'nfe', { impl: NFE_IMPL })
    expect(pairs(r)).toEqual(['order-returns|TRANSMITIR', 'orders|TRANSMITIR', 'service-orders|TRANSMITIR'])
    expect(new Set(r.pairs.map(x => x.consumer))).toEqual(new Set(['nfe']))
    expect(r.unresolved).toEqual([])
  })

  it('requireAnyBranchPrivilege: em QUALQUER ramo da NF-e (NFE_BRANCH_KEYS), não nas três', () => {
    const r = scanTs([{ file: 'src/modules/operations/operations.routes.ts', code: `await requireAnyBranchPrivilege(ctx, inst, 'TRANSMITIR')` }],
      NFE, 'nfe', { impl: NFE_IMPL })
    expect(pairs(r)).toEqual(['order-returns|TRANSMITIR', 'orders|TRANSMITIR'])
    expect(r.unresolved).toEqual([])
  })

  it('o veredito do núcleo chamado DIRETO fora de guards.ts é guarda nova: lido pelo par; ilegível reprova', () => {
    const r = scanTs([{ file: 'src/modules/x/x.ts', code: `await access.accessVerdict(ctx.pool, inst, ['orders'], 'CANCELAR')\n` +
      `await access.grantedKeys(ctx.pool, inst, keys, 'CANCELAR')` }], NFE, 'nfe', { impl: NFE_IMPL })
    expect(pairs(r)).toEqual(['orders|CANCELAR'])
    expect(r.unresolved.length).toBe(1)
  })

  it('verbo fora do vocabulário, com caixa trocada ou não literal: não resolvível (reprova)', () => {
    for (const bad of [`'TRANSMISSAO'`, `'transmitir'`, `verbo`]) {
      const r = scanTs([{ file: 'src/modules/b.ts', code: `await requireBranchPrivilege(ctx, inst, ref, ${bad})` }], NFE, 'nfe', { impl: NFE_IMPL })
      expect([bad, r.unresolved.length > 0]).toEqual([bad, true])
    }
  })

  it('a implementação (guards.ts) não é lida como consumidor: quem decide o par é quem CHAMA', () => {
    const r = scanTs([{ file: 'src/modules/guards.ts', code: `export async function requireAnyBranchPrivilege(ctx: any, inst: any, privilege: any) {\n` +
      `  return access.accessVerdict(ctx.pool, inst, [...NFE_BRANCH_KEYS], privilege) }` }], NFE, 'nfe', { impl: NFE_IMPL })
    expect([r.pairs, r.unresolved]).toEqual([[], []])
  })

  it('NFE_BRANCH_KEYS é lido do guards.ts da nfe-api pela forma da constante', () => {
    expect(constStringArray(`export const NFE_BRANCH_KEYS = ['orders', 'order-returns'] as const`, 'NFE_BRANCH_KEYS'))
      .toEqual(['orders', 'order-returns'])
  })

  it('o vocabulário do núcleo instalado: tupla de TIPO do access.d.ts = os nomes de PRIVILEGE_ID; o domínio do ramo pelo facts.d.ts', () => {
    const dts = `export declare const PRIVILEGE_NAMES: readonly ["INSERIR", "ALTERAR", "EXCLUIR", "IMPRIMIR", "FATURAR", "VISUALIZAR", ` +
      `"CANCELAR", "DESCONTO", "TRANSMITIR", "CATALOGAR", "CONFIGURAR", "CONSULTAR"];\nexport type PrivilegeName = typeof PRIVILEGE_NAMES[number];`
    expect(tupleTypeStrings(dts, 'PRIVILEGE_NAMES')).toEqual(Object.keys(PRIVILEGE_ID))
    expect(tupleTypeStrings(`export declare const PRIVILEGE_NAMES: readonly string[];`, 'PRIVILEGE_NAMES')).toBeNull()
    expect(tupleTypeStrings(`export declare const OUTRA: readonly ["A"];`, 'PRIVILEGE_NAMES')).toBeNull()
    expect(orderInterfaceKeyDomain(`export type OrderInterfaceKey = 'service-orders' | 'order-returns' | 'orders';`)?.sort())
      .toEqual([...ORDER_BRANCH_INTERFACES].sort())
  })
})

describe('a igualdade código × declaração (declarationProblems) — cada mutação reprova com a classe certa', () => {
  type P = { interface: string; privilege: 'ALTERAR' | 'CANCELAR' | 'TRANSMITIR' | 'IMPRIMIR' | 'INSERIR'; consumer: 'api' | 'nfse' | 'nfe' | 'app'; site: string }
  const CODE: P[] = [
    { interface: 'customers', privilege: 'ALTERAR', consumer: 'api', site: 'guarda por roteador (D-PV2): PUT /api/customers/:id' },
    { interface: 'customers', privilege: 'ALTERAR', consumer: 'app', site: 'crud_privileges.dart' },
    { interface: 'orders', privilege: 'TRANSMITIR', consumer: 'nfse', site: 'nfse invoices.routes.ts:10' },
    { interface: 'orders', privilege: 'TRANSMITIR', consumer: 'nfe', site: 'nfe invoices.routes.ts:41' },
    { interface: 'service-orders', privilege: 'IMPRIMIR', consumer: 'api', site: 'billing.routes.ts:9' },
  ]
  const DECL = {
    consumed: [
      { interface: 'customers', privilege: 'ALTERAR' as const, consumers: ['api', 'app'] as const, where: 'x' },
      { interface: 'orders', privilege: 'TRANSMITIR' as const, consumers: ['nfse', 'nfe'] as const, where: 'x' },
      { interface: 'service-orders', privilege: 'IMPRIMIR' as const, consumers: ['api'] as const, where: 'x', absentBy: 'A-PV12: sem PDF da OS' },
    ],
    reserved: [{ interface: 'institutions', privilege: 'INSERIR' as const, reason: 'D-PV3/A-PV3: CRUD do Super' }],
    appRouteKeys: ['customers', 'orders'],
  }
  const kinds = (code: P[], decl = DECL, keys = ['customers', 'orders']): string[] =>
    declarationProblems(code, decl, keys).map(p => p.kind).sort()

  it('código e declaração iguais: nenhum problema', () => expect(declarationProblems(CODE, DECL, ['orders', 'customers'])).toEqual([]))
  it('a nfe-api passa a operar um par novo (IMPRIMIR nos três ramos) → operado sem declaração', () => {
    const more = ['orders', 'service-orders', 'order-returns'].map(i => ({ interface: i, privilege: 'IMPRIMIR' as const, consumer: 'nfe' as const, site: 'nfe x.ts:1' }))
    const p = declarationProblems([...CODE, ...more], DECL, DECL.appRouteKeys)
    expect(p.map(x => x.kind).sort()).toEqual(['consumidores', 'operado-sem-declaracao', 'operado-sem-declaracao'])
    expect(p.map(x => x.detail).join('\n')).toMatch(/orders × IMPRIMIR operado \(nfe\)[\s\S]*order-returns × IMPRIMIR operado \(nfe\)/)
  })
  it('o código deixa de operar um par declarado → declarado sem código', () => {
    expect(kinds(CODE.filter(c => c.interface !== 'orders'))).toEqual(['declarado-sem-codigo'])
  })
  it('um consumidor some ou aparece → consumidores', () => {
    expect(kinds(CODE.filter(c => c.consumer !== 'nfe'))).toEqual(['consumidores'])
    expect(kinds([...CODE, { interface: 'orders', privilege: 'TRANSMITIR', consumer: 'app', site: 'order_page.dart' }])).toEqual(['consumidores'])
  })
  it('reservado que o código passa a operar → reservado operado (e operado sem declaração)', () => {
    expect(kinds([...CODE, { interface: 'institutions', privilege: 'INSERIR', consumer: 'app', site: 'p.dart' }]))
      .toEqual(['operado-sem-declaracao', 'reservado-operado'])
  })
  it('"ausente por decisão" em par de botão ou da guarda por roteador → reprova', () => {
    expect(kinds([...CODE, { interface: 'service-orders', privilege: 'IMPRIMIR', consumer: 'app', site: 'p.dart' }]))
      .toEqual(['ausente-em-botao-ou-roteador', 'consumidores'])
    expect(kinds([...CODE.slice(0, 4), { interface: 'service-orders', privilege: 'IMPRIMIR', consumer: 'api', site: 'guarda por roteador (D-PV2): GET /api/x' }]))
      .toEqual(['ausente-em-botao-ou-roteador'])
  })
  it('chave de rota do app a mais ou a menos → chave de rota', () => {
    expect(kinds(CODE, DECL, ['customers', 'orders', 'gift-cards'])).toEqual(['chave-de-rota'])
    expect(kinds(CODE, DECL, ['customers'])).toEqual(['chave-de-rota'])
  })
  it('a caixa e o espaço final da chave não contam (a chave canônica, como no registro)', () => {
    expect(declarationProblems(CODE.map(c => ({ ...c, interface: c.interface.toUpperCase() })), DECL, DECL.appRouteKeys)).toEqual([])
  })
})

describe('a tabela do roteador vira pares (routerPairs) — cópia do routerConsumedPrivileges do setes-api', () => {
  it('cada interface da rota dá o par com consumidor api; rota aberta fica fora; id fora do vocabulário é apontado', () => {
    const routes = [
      { moduleKey: 'customers', method: 'PUT', path: '/:id', privilegeId: 2, interfaces: ['customers'] },
      { moduleKey: 'billing', method: 'POST', path: '/', privilegeId: 5, interfaces: ['orders', 'service-orders'], dynamic: true },
      { moduleKey: 'interface-fields', method: 'GET', path: '/key/:k', privilegeId: null, interfaces: ['interface-fields'], reason: 'monta a tela' },
      { moduleKey: 'x', method: 'GET', path: '/', privilegeId: 99, interfaces: ['x'] },
    ]
    expect(routerPairs(routes).map(p => `${p.interface}|${p.privilege}|${p.consumer}|${p.site}`)).toEqual([
      'customers|ALTERAR|api|guarda por roteador (D-PV2): PUT /api/customers/:id',
      'orders|FATURAR|api|guarda por roteador (D-PV2): POST /api/billing',
      'service-orders|FATURAR|api|guarda por roteador (D-PV2): POST /api/billing',
    ])
    expect(routesOutsideVocabulary(routes)).toEqual(['GET /api/x/: privilégio 99'])
  })
})
