/// <reference types="jest" />
// auth-api:AUTH.E2.P4, mudança 4 da ficha: a GUARDA DO REGISTRO (pura). Porto da parte da guarda de
// `setes-api src/__tests__/privilege-catalog-guard.test.ts` (o describe "o que o catálogo não pode perder (peça pura)") e do bloco A-PV26 de
// `adversarial-a1-delta-gate.test.ts` @ `aa94dc0`, com a DECLARAÇÃO FIXA de teste (`fixtures/registry-declaration.ts`) no lugar do roteador.
// Mudam pela D-AU29 (o par CONFIGURAR deixa de ser exigido por config/campo): os casos com `configurable` — marcados "D-AU29".
// Novos: tirar a última config não exige nem retira par; sem declaração, 503.
import {
  requiredPairsOf, isMenuScreen, isScreen, interfaceCatalogViolations, privilegeCatalogViolations, assertNoCatalogViolation,
  privilegeConsumersOf, interfaceKeyUses, assertRegistryDeclaration, INTERFACE_KEY_FORM, PRIVILEGE_ID,
  InterfaceCatalogState, InterfaceRules, RegistryDeclaration,
} from '../registry/registry-guard'
import { HttpError } from '../http/errors'
import { TEST_DECLARATION as D, TEST_CONSUMED } from './fixtures/registry-declaration'

const SETTLEMENTS: InterfaceCatalogState = {
  i18nKey: 'settlements', kind: 'T', groupDefault: 'Financeiro', privilegeIds: [1, 2, 3, 6, 8, 11], configurable: true,
}
const UNUSED: InterfaceCatalogState = { i18nKey: 'legacy-report', kind: 'T', groupDefault: 'Cadastros', privilegeIds: [6] }
const pairs = (k: string | null, rules: InterfaceRules) => requiredPairsOf(k, rules, D).map(r => r.privilege).sort()
const PRIVILEGE_FATURAR = PRIVILEGE_ID.FATURAR

describe('o que o registro não pode perder (porto da peça pura)', () => {
  // auth-api:AUTH.E4.P1 (PM-33): o menu do cliente sai da MARCA `vendor_only`, não mais do nome do grupo "Super"
  it('tela = kind T (qualquer grupo); tela do menu do CLIENTE = T com a marca N', () => {
    expect([isScreen('T'), isScreen(null), isScreen('t'), isScreen('R')]).toEqual([true, true, true, false])
    expect([isMenuScreen('T', 'N'), isMenuScreen(null, null), isMenuScreen('t', 'n')]).toEqual([true, true, true])
    expect([isMenuScreen('R', 'N'), isMenuScreen('T', 'S'), isMenuScreen('T', 's')]).toEqual([false, false, false])
  })

  it('pares exigidos = os operados (sem os ausentes) + VISUALIZAR se tela + CONFIGURAR só das chaves da regra + reservados', () => {
    // D-AU29: o CONFIGURAR de `settlements` saiu (vinha da config da tela)
    expect(pairs('settlements', { screen: true })).toEqual(['ALTERAR', 'DESCONTO', 'EXCLUIR', 'INSERIR', 'VISUALIZAR'])
    expect(pairs('order-returns', { screen: true }))
      .toEqual(['ALTERAR', 'CANCELAR', 'CONSULTAR', 'EXCLUIR', 'FATURAR', 'INSERIR', 'TRANSMITIR', 'VISUALIZAR'])
    expect(pairs('legacy-report', { screen: false })).toEqual([])
    expect(pairs('legacy-report', { screen: true })).toEqual(['VISUALIZAR'])
    expect(pairs('general-configs', { screen: true })).toEqual(['CONFIGURAR', 'VISUALIZAR'])        // sempre tem CONFIGURAR (D-PV25)
    expect(pairs('Settlements ', { screen: false })).toEqual(['ALTERAR', 'DESCONTO', 'EXCLUIR', 'INSERIR', 'VISUALIZAR'])
    expect(pairs(null, { screen: true })).toEqual(['VISUALIZAR'])
    expect(pairs('service-orders', { screen: false })).toEqual([])                                   // absentBy
    const inst = requiredPairsOf('institutions', { screen: true }, D)
    for (const r of D.reserved) expect(inst.find(p => p.privilege === r.privilege)?.by).toMatch(/^reservado: D-PV3/)
  })

  it('quem consome um privilégio pelo NOME', () => {
    expect(privilegeConsumersOf(2, D.consumed).some(c => c.includes('trocar a cobrança'))).toBe(true)
    expect(privilegeConsumersOf(6, D.consumed).some(c => c.startsWith('menu'))).toBe(true)
    expect(privilegeConsumersOf(11, D.consumed).some(c => c.startsWith('regra do CONFIGURAR'))).toBe(true)
    expect(privilegeConsumersOf(10, D.consumed)).toEqual(['merchandise: guarda por roteador (D-PV2): POST /api/merchandise/brands'])
  })

  it('a chave congelada (D-PV42): rota do app, config/campo, Configurações Gerais, pares operados, reservados', () => {
    expect(interfaceKeyUses('customers', false, D).some(u => u.includes('/home/customers/'))).toBe(true)
    expect(interfaceKeyUses('general-configs', false, D).some(u => u.includes('Configurações Gerais'))).toBe(true)
    // o `configurable` segue congelando a CHAVE (D-AU29 só tira o par)
    expect(interfaceKeyUses('legacy-report', true, D)).toEqual(['configurações/campos do catálogo presos à chave'])
    expect(interfaceKeyUses('legacy-report', false, D)).toEqual([])
    expect(interfaceKeyUses('institutions', false, D).some(u => u.startsWith('reservados por decisão'))).toBe(true)
    expect(interfaceKeyUses(null, true, D)).toEqual([])
  })

  it('tirar o ALTERAR de Baixas recria o C1 → recusa nomeando o "trocar a cobrança"', () => {
    const v = interfaceCatalogViolations(SETTLEMENTS, { ...SETTLEMENTS, privilegeIds: [1, 3, 6, 8, 11] }, D)
    expect(v.map(x => x.code)).toEqual(['CATALOG_PAIR_IN_USE'])
    expect(v[0].message).toContain('ALTERAR (2)')
    expect(v[0].message).toContain('trocar a cobrança')
  })

  it('o PUT sem privilegeIds recusa cada par exigido (D-AU29: sem o CONFIGURAR por config)', () => {
    const v = interfaceCatalogViolations(SETTLEMENTS, { ...SETTLEMENTS, privilegeIds: [] }, D)
    expect(v.map(x => x.message.split(' ')[0]).sort()).toEqual(['ALTERAR', 'DESCONTO', 'EXCLUIR', 'INSERIR', 'VISUALIZAR'])
  })

  it('tirar privilégio que ninguém opera passa', () => {
    expect(interfaceCatalogViolations({ ...SETTLEMENTS, privilegeIds: [1, 2, 3, 4, 6, 8, 11] }, SETTLEMENTS, D)).toEqual([])
  })

  it('D-PV42: a chave EXISTENTE não se renomeia; a 1ª chave pode', () => {
    for (const k of ['baixas', 'SETTLEMENTS', 'Settlements', 'settlements ', 'séttlements', null]) {
      expect([k, interfaceCatalogViolations(SETTLEMENTS, { ...SETTLEMENTS, i18nKey: k }, D).map(x => x.code)])
        .toEqual([k, ['INTERFACE_KEY_IN_USE']])
    }
    const unused = interfaceCatalogViolations(UNUSED, { ...UNUSED, i18nKey: 'legacy-reports' }, D)
    expect(unused.map(x => `${x.code}:${x.field}`)).toEqual(['INTERFACE_KEY_IN_USE:i18nKey'])
    expect(interfaceCatalogViolations(SETTLEMENTS, { ...SETTLEMENTS }, D)).toEqual([])
    expect(interfaceCatalogViolations({ ...UNUSED, i18nKey: null }, { ...UNUSED, i18nKey: 'legacy-report' }, D)).toEqual([])
  })

  it('tela do menu do cliente que o código usa não vira recurso (R) nem tela da Setes; o grupo padrão é só rótulo (AUTH.E4.P1)', () => {
    expect(interfaceCatalogViolations(SETTLEMENTS, { ...SETTLEMENTS, kind: 'R' }, D).map(x => `${x.code}:${x.field}`))
      .toEqual(['INTERFACE_KEY_IN_USE:kind'])
    expect(interfaceCatalogViolations(SETTLEMENTS, { ...SETTLEMENTS, vendorOnly: 's' }, D).map(x => `${x.code}:${x.field}`))
      .toEqual(['INTERFACE_KEY_IN_USE:vendorOnly'])
    expect(interfaceCatalogViolations(SETTLEMENTS, { ...SETTLEMENTS, groupDefault: 'Súper ' }, D)).toEqual([])
    const customers: InterfaceCatalogState = { i18nKey: 'customers', kind: 'T', groupDefault: 'Cadastros', vendorOnly: 'N', privilegeIds: [1, 2, 3, 6] }
    expect(interfaceCatalogViolations(customers, { ...customers, vendorOnly: 'S' }, D).map(x => x.code)).toEqual(['INTERFACE_KEY_IN_USE'])
    expect(interfaceCatalogViolations(customers, { ...customers, groupDefault: 'Super' }, D)).toEqual([])
    expect(interfaceCatalogViolations(UNUSED, { ...UNUSED, vendorOnly: 'S' }, D)).toEqual([])
  })

  it('a forma da chave (D-PV42) é a do núcleo, literal', () => {
    expect(INTERFACE_KEY_FORM.source).toBe('^[a-z][a-z0-9]*(-[a-z0-9]+)*$')
    expect(['bank-slips', 'settlements', 'a1-b2'].every(k => INTERFACE_KEY_FORM.test(k))).toBe(true)
    expect(['Settlements', 'settlements ', 'séttlements', 'cashier_v2', '-x', 'x--y', '', '2fa', 'x-'].some(k => INTERFACE_KEY_FORM.test(k))).toBe(false)
  })

  it('excluir interface que o código usa recusa (par, rota do app ou config/campo); a que ninguém usa sai', () => {
    expect(interfaceCatalogViolations(SETTLEMENTS, null, D).map(x => x.code)).toEqual(['INTERFACE_KEY_IN_USE'])
    const customers: InterfaceCatalogState = { i18nKey: 'customers', kind: 'T', groupDefault: 'Cadastros', privilegeIds: [1, 2, 3, 6] }
    expect(interfaceCatalogViolations(customers, null, D).map(x => x.code)).toEqual(['INTERFACE_KEY_IN_USE'])
    expect(interfaceCatalogViolations({ ...UNUSED, configurable: true }, null, D).map(x => x.code)).toEqual(['INTERFACE_KEY_IN_USE'])
    expect(interfaceCatalogViolations(UNUSED, null, D)).toEqual([])
  })

  it('tela nova nasce com VISUALIZAR (D-GE19) — inclusive no grupo Super; recurso R, não', () => {
    const novo = (kind: string, group: string, ids: number[]) =>
      interfaceCatalogViolations(null, { i18nKey: 'gift-cards', kind, groupDefault: group, privilegeIds: ids }, D).map(x => x.code)
    expect(novo('T', 'Cadastros', [1, 2, 3])).toEqual(['CATALOG_PAIR_IN_USE'])
    expect(novo('T', 'Cadastros', [6])).toEqual([])
    expect(novo('R', 'Cadastros', [])).toEqual([])
    expect(novo('T', 'Super', [])).toEqual(['CATALOG_PAIR_IN_USE'])
  })

  it('virar R → T sem VISUALIZAR recusa', () => {
    const r: InterfaceCatalogState = { i18nKey: 'partnerships', kind: 'R', groupDefault: 'Cadastros', privilegeIds: [2, 6, 11], configurable: true }
    expect(interfaceCatalogViolations(r, { ...r, kind: 'T' }, D)).toEqual([])
    const bare: InterfaceCatalogState = { ...UNUSED, kind: 'R', privilegeIds: [2] }
    expect(interfaceCatalogViolations(bare, { ...bare, kind: 'T' }, D).map(x => x.code)).toEqual(['CATALOG_PAIR_IN_USE'])
  })

  it('privilégio consumido pelo NOME EXATO (A-PV26): renomear recusa — nem a caixa muda; excluir recusa', () => {
    for (const d of ['EDITAR', ' ALTERAR', 'ALTERAR ', 'Alterar']) expect(privilegeCatalogViolations(2, d, D).map(x => x.code)).toEqual(['PRIVILEGE_IN_USE'])
    expect(privilegeCatalogViolations(2, 'ALTERAR', D)).toEqual([])
    expect(privilegeCatalogViolations(6, null, D).map(x => x.field)).toEqual(['id'])
    expect(privilegeCatalogViolations(11, 'AJUSTAR', D).map(x => x.code)).toEqual(['PRIVILEGE_IN_USE'])   // CONFIGURAR: a regra o consome
    expect(privilegeCatalogViolations(12, null, D).map(x => x.code)).toEqual(['PRIVILEGE_IN_USE'])
  })

  it('privilégio que ninguém consome se renomeia — mas não com o nome de um consumido', () => {
    expect(privilegeCatalogViolations(10, 'CATALOGO CENTRAL', D).map(x => x.code)).toEqual(['PRIVILEGE_IN_USE'])
    const semCatalogar: RegistryDeclaration = { ...D, consumed: TEST_CONSUMED.filter(c => c.privilege !== 'CATALOGAR') }
    expect(privilegeCatalogViolations(10, 'CATALOGO CENTRAL', semCatalogar)).toEqual([])
    expect(privilegeCatalogViolations(10, 'cancelar', semCatalogar).map(x => x.code)).toEqual(['PRIVILEGE_IN_USE'])
    expect(privilegeCatalogViolations(null, 'Faturar', D).map(x => x.code)).toEqual(['PRIVILEGE_IN_USE'])
    expect(privilegeCatalogViolations(null, 'AUTORIZAR', D)).toEqual([])
  })

  it('a guarda lê a DECLARAÇÃO dada (par novo nela passa a ser protegido sem código novo)', () => {
    const extra: RegistryDeclaration = { ...D, consumed: [...D.consumed, { interface: 'legacy-report', privilege: 'IMPRIMIR', consumers: ['app'], where: 'sonda' }] }
    const s: InterfaceCatalogState = { ...UNUSED, privilegeIds: [4, 6] }
    expect(interfaceCatalogViolations(s, { ...s, privilegeIds: [6] }, extra).map(x => x.code)).toEqual(['CATALOG_PAIR_IN_USE'])
  })

  it('409 com TODAS as violações em fields[]; o código é o da mais grave', () => {
    let err: HttpError | null = null
    try {
      assertNoCatalogViolation(interfaceCatalogViolations(SETTLEMENTS, { ...SETTLEMENTS, i18nKey: 'baixas', privilegeIds: [] }, D))
    } catch (e) { err = e as HttpError }
    expect(err?.statusCode).toBe(409)
    expect(err?.code).toBe('INTERFACE_KEY_IN_USE')
    expect(err?.fields?.length).toBeGreaterThan(1)
    expect(() => assertNoCatalogViolation([])).not.toThrow()
  })
})

describe('porto A-PV26 (adversarial-a1-delta-gate): o nome do verbo consumido é EXATO; a outra linha colide na comparação mais frouxa', () => {
  it('renomear o FATURAR para qualquer variante de caixa/espaço/Unicode de borda → 409', () => {
    for (const d of ['faturar', 'Faturar', 'FATURAR ', ' FATURAR', 'FATURAR\t', 'FATURAR ', 'FATURAR\n', 'FATURAR​', 'ＦＡＴＵＲＡＲ', '']) {
      expect([d, privilegeCatalogViolations(PRIVILEGE_FATURAR, d, D).map(v => v.code)]).toEqual([d, ['PRIVILEGE_IN_USE']])
    }
    expect(privilegeCatalogViolations(PRIVILEGE_FATURAR, 'FATURAR', D)).toEqual([])
  })
  it("criar OUTRA linha 'faturar' / ' FATURAR ' / 'faturar\\t' → 409; as que o banco nunca iguala passam", () => {
    for (const d of ['faturar', ' FATURAR ', 'FATURAR ', 'faturar\t', 'Faturar']) {
      expect([d, privilegeCatalogViolations(null, d, D).map(v => v.code)]).toEqual([d, ['PRIVILEGE_IN_USE']])
    }
    for (const d of ['ＦＡＴＵＲＡＲ', 'FATURAR​']) expect(privilegeCatalogViolations(null, d, D)).toEqual([])
  })
  it('criar OUTRA linha com o nome de QUALQUER verbo do vocabulário fechado (CATALOGAR) → 409', () => {
    expect(privilegeCatalogViolations(null, 'CATALOGAR', D).map(v => v.code)).toContain('PRIVILEGE_IN_USE')
  })
})

describe('D-AU29 e a suposição marcada da ficha', () => {
  it('tirar a ÚLTIMA config não exige nem retira par: o CONFIGURAR que sobrou é livre; tirar o CONFIGURAR com config também passa', () => {
    const withConfig: InterfaceCatalogState = { ...UNUSED, privilegeIds: [6, 11], configurable: true }
    const lastConfigGone: InterfaceCatalogState = { ...withConfig, configurable: false }
    expect(interfaceCatalogViolations(withConfig, lastConfigGone, D)).toEqual([])                     // nada exigido a mais
    expect(interfaceCatalogViolations(lastConfigGone, { ...lastConfigGone, privilegeIds: [6] }, D)).toEqual([])   // e nada retirado à força
    expect(interfaceCatalogViolations(withConfig, { ...withConfig, privilegeIds: [6] }, D)).toEqual([])
    expect(requiredPairsOf('legacy-report', { screen: true }, D).map(p => p.privilege)).toEqual(['VISUALIZAR'])
  })
  it('sem declaração ou com ela VAZIA: 503 REGISTRY_DECLARATION_MISSING (achado do P4; AUTH.E2.P6)', () => {
    const empty = [
      { consumed: [], reserved: [], appRouteKeys: [] },
      { ...D, consumed: [] },
      { ...D, appRouteKeys: [] },
      { consumed: D.consumed, appRouteKeys: D.appRouteKeys } as unknown as RegistryDeclaration,
    ]
    for (const none of [null, undefined, ...empty]) {
      let err: HttpError | null = null
      try { assertRegistryDeclaration(none) } catch (e) { err = e as HttpError }
      expect([err?.statusCode, err?.code]).toEqual([503, 'REGISTRY_DECLARATION_MISSING'])
    }
    expect(assertRegistryDeclaration(D)).toBe(D)
    const noReserved = { ...D, reserved: [] }
    expect(assertRegistryDeclaration(noReserved)).toBe(noReserved)                                     // reservado vazio é legítimo
  })
})
