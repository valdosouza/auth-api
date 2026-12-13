/// <reference types="jest" />
// A CONFERÊNCIA do catálogo contra a declaração (auth-api:AUTH.E2.P6, ficha mudança 7; D-PV51 — igualdade por interface). Casos portados de
// `setes-api src/__tests__/privilege-catalog-boot.test.ts:45-206`, `adversarial-a1-gate.test.ts:249-256` e
// `adversarial-a1-delta-gate.test.ts:104-111` @ 2f98087, SEM a regra do CONFIGURAR por config/campo (D-AU29: o par é derivado — a sobra
// dele é classe à parte, `configureDerived`), e com o derivado da engrenagem (D-AU39). A declaração é o arquivo de contrato da auth-api.
import { registryCatalogProblems, registryCatalogLines, problemCount, CatalogPairRow, PrivilegeDefinitionRow, CatalogFacts, RegistryCatalogProblems } from '../registry/registry-catalog'
import { loadRegistryDeclaration } from '../registry/declaration'
import { PRIVILEGE_ID, CONFIGURE_RULE_KEYS, pairKey, registryRequires, ConsumedPrivilege } from '../registry/registry-guard'

const DECL = loadRegistryDeclaration()
const CONSUMED = DECL.consumed
const RESERVED = DECL.reserved
const PRIVILEGES: PrivilegeDefinitionRow[] = Object.entries(PRIVILEGE_ID).map(([description, id]) => ({ id, description }))
const SCREENS = [...DECL.appRouteKeys, 'general-configs']
const RESOURCES = ['partnerships', 'billing']
/** Com config/campo — um recorte do dev: inclui recurso (R) e o painel. Não exige o par (D-AU29). */
const CONFIGURABLE = ['customers', 'orders', 'settlements', 'billing', 'partnerships', 'interface-configs', 'institutions']
const ALL_KEYS = [...SCREENS, ...RESOURCES]

/** O registro EXATAMENTE como a D-PV51 pede: exigidos (fora ausentes e derivados) ∪ VISUALIZAR nas telas ∪ general-configs ∪ reservados. */
function expectedCatalog(consumed: readonly ConsumedPrivilege[] = CONSUMED): CatalogPairRow[] {
  const out = new Map<string, CatalogPairRow>()
  const add = (k: string, id: number): void => { out.set(pairKey(k, id), { interfaceKey: k, privilegeId: id }) }
  for (const c of consumed) if (registryRequires(c)) add(c.interface, PRIVILEGE_ID[c.privilege])
  for (const s of SCREENS) add(s, PRIVILEGE_ID.VISUALIZAR)
  for (const k of CONFIGURE_RULE_KEYS) add(k, PRIVILEGE_ID.CONFIGURAR)
  for (const r of RESERVED) add(r.interface, PRIVILEGE_ID[r.privilege])
  return [...out.values()]
}
const facts = (catalog: CatalogPairRow[], over: Partial<CatalogFacts> = {}): CatalogFacts =>
  ({ catalog, privileges: PRIVILEGES, screens: SCREENS, configurable: CONFIGURABLE, interfaceKeys: ALL_KEYS, ...over })
const without = (catalog: CatalogPairRow[], k: string, id: number): CatalogPairRow[] =>
  catalog.filter(r => !(r.interfaceKey === k && r.privilegeId === id))
const P = (f: CatalogFacts, consumed: readonly ConsumedPrivilege[] = CONSUMED, reserved = RESERVED): RegistryCatalogProblems =>
  registryCatalogProblems(f, consumed, reserved)

const EMPTY: RegistryCatalogProblems = {
  missing: [], misnamed: [], duplicateNames: [], menuWithoutView: [], configureMissing: [], surplus: [], reservedAbsent: [],
  absentButPresent: [], duplicateKeys: [], nonCanonicalKeys: [], configureDerived: [],
}

describe('D-PV51 — conferência do catálogo contra a declaração, igualdade por interface (pura)', () => {
  it('o registro IGUAL ao esperado: nenhum problema, nenhuma linha', () => {
    const p = P(facts(expectedCatalog()))
    expect(p).toEqual(EMPTY)
    expect(registryCatalogLines(p)).toEqual([])
  })

  it('o C1: sem settlements × ALTERAR — falta EXATAMENTE ele', () => {
    const p = P(facts(without(expectedCatalog(), 'settlements', PRIVILEGE_ID.ALTERAR)))
    expect(p.missing.map(m => `${m.interface}|${m.privilege}`)).toEqual(['settlements|ALTERAR'])
    expect({ ...p, missing: [] }).toEqual(EMPTY)
    expect(problemCount(p)).toBe(1)
  })

  it('par REGISTRADO que nada exige SOBRA — D-PV51', () => {
    const p = P(facts([...expectedCatalog(), { interfaceKey: 'billing', privilegeId: PRIVILEGE_ID.ALTERAR }, { interfaceKey: 'establishment', privilegeId: 13 }]))
    expect(p.surplus.map(s => `${s.interface}|${s.privilegeId}|${s.privilege}`)).toEqual(['billing|2|ALTERAR', 'establishment|13|null'])
    expect({ ...p, surplus: [] }).toEqual(EMPTY)
    expect(registryCatalogLines(p)).toEqual([expect.stringContaining('2 par(es) REGISTRADO(S) que nada exige')])
  })

  it('RESERVADO: no catálogo não sobra; fora dele, grita; sem a marca, sobraria', () => {
    expect(RESERVED.length).toBeGreaterThan(0)
    const r = RESERVED[0]
    const p = P(facts(without(expectedCatalog(), r.interface, PRIVILEGE_ID[r.privilege])))
    expect(p.reservedAbsent).toEqual([{ interface: r.interface, privilege: r.privilege }])
    expect({ ...p, reservedAbsent: [] }).toEqual(EMPTY)
    const unmarked = P(facts(expectedCatalog()), CONSUMED, [])
    expect(unmarked.surplus.map(s => `${s.interface}|${s.privilege}`)).toEqual(RESERVED.map(x => `${x.interface}|${x.privilege}`).sort())
  })

  it('REGRA do menu: tela sem VISUALIZAR grita UMA vez; recurso só se o código operar', () => {
    const cut = without(without(expectedCatalog(), 'customers', PRIVILEGE_ID.VISUALIZAR), 'countries', PRIVILEGE_ID.VISUALIZAR)
    const p = P(facts(cut))
    expect(p.menuWithoutView).toEqual(['countries', 'customers'])
    expect({ ...p, menuWithoutView: [] }).toEqual(EMPTY)
    expect(P(facts(without(expectedCatalog(), 'partnerships', PRIVILEGE_ID.VISUALIZAR))).missing.map(m => `${m.interface}|${m.privilege}`))
      .toEqual(['partnerships|VISUALIZAR'])
  })

  it('D-AU29: ter config/campo NÃO exige o CONFIGURAR; só o general-configs o tem sempre (se viva)', () => {
    const p = P(facts(without(expectedCatalog(), 'general-configs', 11)))
    expect(p.configureMissing).toEqual(['general-configs'])
    expect({ ...p, configureMissing: [] }).toEqual(EMPTY)
    const noGeneral = P(facts(without(expectedCatalog(), 'general-configs', 11),
      { interfaceKeys: ALL_KEYS.filter(k => k !== 'general-configs'), screens: SCREENS.filter(k => k !== 'general-configs') }))
    expect(noGeneral.configureMissing).toEqual([])
    // billing tem config e não tem o par: nada falta
    expect(P(facts(expectedCatalog())).configureMissing).toEqual([])
  })

  it('D-AU29: CONFIGURAR registrado em interface com config/campo sai na classe À PARTE (não reprova); sem config, SOBRA', () => {
    const p = P(facts([...expectedCatalog(), { interfaceKey: 'billing', privilegeId: 11 }, { interfaceKey: 'cashier', privilegeId: 11 }]))
    expect(p.configureDerived).toEqual(['billing'])
    expect(p.surplus.map(s => `${s.interface}|${s.privilege}`)).toEqual(['cashier|CONFIGURAR'])
    expect(problemCount(p)).toBe(1)
  })

  it('D-AU39: o CONFIGURAR da engrenagem (derivado) não é exigido; registrado com config, é a classe à parte', () => {
    const gear = CONSUMED.filter(c => c.derivedBy)
    expect(gear.length).toBeGreaterThan(0)
    const k = gear.find(c => c.interface === 'customers')!.interface
    expect(expectedCatalog().some(r => r.interfaceKey === k && r.privilegeId === 11)).toBe(false)
    const p = P(facts([...expectedCatalog(), { interfaceKey: k, privilegeId: 11 }]))
    expect(p.configureDerived).toEqual([k])
    expect(problemCount(p)).toBe(0)
  })

  it('o nome é EXATO (A-PV26): caixa, espaço, nome trocado ou privilégio morto grita', () => {
    const catalog = expectedCatalog()
    expect(P(facts(catalog)).misnamed).toEqual([])
    const lower = P(facts(catalog, { privileges: PRIVILEGES.map(r => (r.id === 5 ? { ...r, description: 'faturar' } : r)) }))
    expect(lower.misnamed.map(m => `${m.id}:${m.description}`)).toEqual(['5:faturar'])
    const padded = P(facts(catalog, { privileges: PRIVILEGES.map(r => (r.id === 5 ? { ...r, description: 'FATURAR ' } : r)) }))
    expect(padded.misnamed.map(m => `${m.id}:${m.description}`)).toEqual(['5:FATURAR '])
    const spaced = P(facts(catalog, { privileges: PRIVILEGES.map(r => (r.id === 2 ? { ...r, description: ' ALTERAR' } : r)) }))
    expect(spaced.misnamed.map(m => `${m.id}:${m.description}`)).toEqual(['2: ALTERAR'])
    const renamed = PRIVILEGES.map(r => (r.id === 2 ? { ...r, description: 'EDITAR' } : r)).filter(r => r.id !== 12)
    expect(P(facts(catalog, { privileges: renamed })).misnamed.map(m => `${m.id}:${m.description}`)).toEqual(['2:EDITAR', '12:null'])
  })

  it('sem o seed 68 (CONFIGURAR/CONSULTAR fora de tb_privilege): os dois nomes gritam', () => {
    const p = P(facts(expectedCatalog(), { privileges: PRIVILEGES.filter(r => r.id <= 10) }))
    expect(p.misnamed.map(m => `${m.id}:${m.privilege}`)).toEqual(['11:CONFIGURAR', '12:CONSULTAR'])
  })

  it('nome do vocabulário repetido em OUTRA linha (outra caixa, espaço nas pontas) grita — inclusive "quase FATURAR" (A-PV27)', () => {
    expect(P(facts(expectedCatalog(), { privileges: [...PRIVILEGES, { id: 13, description: 'alterar' }] })).duplicateNames)
      .toEqual([{ privilege: 'ALTERAR', id: 2, otherIds: [13] }])
    const p = P({ catalog: [], screens: [], configurable: [], privileges: [
      { id: 5, description: 'FATURAR' }, { id: 90, description: 'FATURAR ' }, { id: 91, description: ' faturar' }, { id: 92, description: 'FATURAR ' },
    ] })
    expect(p.misnamed.map(m => m.privilege)).not.toContain('FATURAR')
    expect(p.duplicateNames.find(d => d.privilege === 'FATURAR')?.otherIds).toEqual([90, 91, 92])
  })

  it("o FATURAR gravado como 'faturar' ou com OUTRO nome é misnamed (gate adversarial A1)", () => {
    for (const description of ['faturar', 'FATURAMENTO']) {
      expect(P({ catalog: [], screens: [], configurable: [], privileges: [{ id: 5, description }] }).misnamed.map(m => m.privilege)).toContain('FATURAR')
    }
  })

  it('i18n_key pela regra do BANCO (sem caixa, sem espaço no fim): acha o par, mas grita a forma (D-PV42) e a repetição', () => {
    const odd = expectedCatalog().map(r => (r.interfaceKey === 'settlements' ? { ...r, interfaceKey: 'Settlements ' } : r))
    const p = P(facts(odd, { interfaceKeys: [...ALL_KEYS.filter(k => k !== 'settlements'), 'Settlements ', 'orders'] }))
    expect(p.missing).toEqual([])
    expect(p.surplus).toEqual([])
    expect(p.nonCanonicalKeys).toEqual(['"Settlements "'])
    expect(p.duplicateKeys).toEqual(['orders'])
    const acc = P(facts(expectedCatalog(), { interfaceKeys: [...ALL_KEYS, 'séttlements', 'cashier_v2', '2fa', 'x--y'] }))
    expect(acc.duplicateKeys).toEqual(['settlements'])
    expect(acc.nonCanonicalKeys).toEqual(['"2fa"', '"cashier_v2"', '"séttlements"', '"x--y"'])
  })

  it('"ausente por decisão" não é exigido nem sobra; se o par aparecer, avisa para tirar a marca', () => {
    const probe: ConsumedPrivilege = { interface: 'order-returns', privilege: 'IMPRIMIR', consumers: ['api'], where: 'sonda', absentBy: 'sonda — ausente por decisão' }
    const consumed = [...CONSUMED.filter(c => !(c.interface === probe.interface && c.privilege === probe.privilege)), probe]
    const bare = P(facts(expectedCatalog(consumed)), consumed)
    expect([bare.missing, bare.absentButPresent]).toEqual([[], []])
    const p = P(facts([...expectedCatalog(consumed), { interfaceKey: probe.interface, privilegeId: PRIVILEGE_ID[probe.privilege] }]), consumed)
    expect([p.missing, p.surplus]).toEqual([[], []])
    expect(p.absentButPresent.map(a => `${a.interface}|${a.privilege}`)).toEqual(['order-returns|IMPRIMIR'])
  })

  it('a marca NÃO vale quando um BOTÃO consome o par (seria o próprio C1): o par volta a ser exigido', () => {
    const withButton: ConsumedPrivilege[] = [{ interface: 'order-returns', privilege: 'CANCELAR', consumers: ['api', 'app'], where: 'sonda', absentBy: 'marca indevida' }]
    expect(P(facts([]), withButton, []).missing.map(m => `${m.interface}|${m.privilege}`)).toEqual(['order-returns|CANCELAR'])
  })

  it('privilegeId vindo do banco como texto conta igual; linhas de forma inesperada não lançam', () => {
    expect(P(facts(expectedCatalog().map(r => ({ ...r, privilegeId: String(r.privilegeId) as unknown as number }))))).toEqual(EMPTY)
    expect(() => P({ catalog: [null, { interfaceKey: 'settlements', privilegeId: BigInt(2) }] as never, privileges: { nao: 'lista' } as never,
      screens: [], configurable: [] })).not.toThrow()
  })
})
