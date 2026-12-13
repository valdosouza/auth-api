/// <reference types="jest" />
// A FONTE da declaração do registro (auth-api:AUTH.E2.P6, D-AU38, ficha mudança 5): o arquivo de contrato `contract/registry-declaration.json`
// é lido pelo escritor; ausente, ilegível, vazio ou de forma errada → 503. O CONFIGURAR da engrenagem do app é derivado (D-AU39): o
// registro não o exige, mas ele segue citado como consumidor. A composição (setes-api ∪ nfe-api) é pura e provada aqui.
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  loadRegistryDeclaration, registryDeclaration, setRegistryDeclaration, declarationFormProblems, DECLARATION_FILE,
} from '../registry/declaration'
import { composeDeclaration, comparableDeclaration, DERIVED_GEAR, SetesApiDeclarationDoc, CodePair } from '../registry/declaration-compare'
import { requiredPairsOf, privilegeConsumersOf, interfaceKeyUses, ConsumedPrivilege, RegistryDeclaration } from '../registry/registry-guard'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-declaration-'))
afterAll(() => { fs.rmSync(tmp, { recursive: true, force: true }); setRegistryDeclaration(null) })
const write = (name: string, body: string): string => { const f = path.join(tmp, name); fs.writeFileSync(f, body, 'utf8'); return f }

const GEAR: ConsumedPrivilege = { interface: 'customers', privilege: 'CONFIGURAR', consumers: ['app'],
  where: 'app: engrenagem da tela (RegisterConfigButton — só aparece com configs no catálogo)', derivedBy: DERIVED_GEAR }
const OK: RegistryDeclaration = {
  consumed: [
    { interface: 'customers', privilege: 'ALTERAR', consumers: ['api', 'app'], where: 'guarda por roteador (D-PV2)' },
    GEAR,
  ],
  reserved: [{ interface: 'institutions', privilege: 'INSERIR', reason: 'D-PV3/A-PV3: o CRUD das telas do Super fica no catálogo' }],
  appRouteKeys: ['customers', 'institutions'],
}

describe('o arquivo de contrato', () => {
  it('o arquivo do repositório é lido, tem forma certa e não é vazio; o escritor sem injeção o usa (não é 503)', () => {
    const d = loadRegistryDeclaration()
    expect(d.consumed.length).toBeGreaterThan(100)
    expect(d.appRouteKeys.length).toBeGreaterThan(10)
    expect(declarationFormProblems(d)).toEqual([])
    setRegistryDeclaration(null)
    expect(registryDeclaration().consumed.length).toBe(d.consumed.length)
  })

  it('a nfe-api é consumidora: os pares do ramo que ela opera trazem `nfe` (D-AU38, lacuna (ii) da D-PV50)', () => {
    const nfe = loadRegistryDeclaration().consumed.filter(c => c.consumers.includes('nfe')).map(c => `${c.interface}|${c.privilege}`)
    expect(nfe).toEqual(expect.arrayContaining(['orders|TRANSMITIR', 'order-returns|TRANSMITIR', 'service-orders|TRANSMITIR', 'orders|CANCELAR']))
  })

  it('o derivado é só o CONFIGURAR da engrenagem do app (D-AU39)', () => {
    const derived = loadRegistryDeclaration().consumed.filter(c => c.derivedBy)
    expect(derived.length).toBeGreaterThan(0)
    expect(new Set(derived.map(c => `${c.privilege}:${c.consumers.join('+')}`))).toEqual(new Set(['CONFIGURAR:app']))
  })

  it.each([
    ['ausente', path.join(tmp, 'nao-existe.json')],
    ['não é JSON', write('torto.json', '{ consumed: ')],
    ['null', write('null.json', 'null')],
    ['vazio', write('vazio.json', JSON.stringify({ consumed: [], reserved: [], appRouteKeys: [] }))],
    ['sem chaves de rota', write('sem-rotas.json', JSON.stringify({ ...OK, appRouteKeys: [] }))],
    ['sem reservados (campo)', write('sem-reserved.json', JSON.stringify({ consumed: OK.consumed, appRouteKeys: OK.appRouteKeys }))],
    ['forma errada', write('forma.json', JSON.stringify({ ...OK, consumed: [{ ...OK.consumed[0], interface: 'Customers_X' }] }))],
  ])('%s → 503 REGISTRY_DECLARATION_MISSING', (_n, file) => {
    expect(() => loadRegistryDeclaration(file)).toThrow(expect.objectContaining({ statusCode: 503, code: 'REGISTRY_DECLARATION_MISSING' }))
  })

  it('reservados vazios são legítimos', () => {
    expect(loadRegistryDeclaration(write('sem-reservados.json', JSON.stringify({ ...OK, reserved: [] }))).reserved).toEqual([])
  })
})

describe('forma da declaração (declarationFormProblems)', () => {
  const with1 = (c: Partial<ConsumedPrivilege>): RegistryDeclaration => ({ ...OK, consumed: [{ ...OK.consumed[0], ...c }] })
  it.each([
    ['chave fora da forma', with1({ interface: 'Gift_Cards' })],
    ['verbo fora do vocabulário', with1({ privilege: 'APROVAR' as never })],
    ['consumidor desconhecido', with1({ consumers: ['erp' as never] })],
    ['consumidores vazios', with1({ consumers: [] })],
    ['consumidor repetido', with1({ consumers: ['api', 'api'] })],
    ['sem onde', with1({ where: ' ' })],
    ['derivado fora do CONFIGURAR', with1({ derivedBy: DERIVED_GEAR })],
    ['derivado sem citar a D-AU29', { ...OK, consumed: [{ ...GEAR, derivedBy: 'porque sim, é derivado do botão' }] }],
    ['par repetido', { ...OK, consumed: [OK.consumed[0], { ...OK.consumed[0], interface: 'Customers' }] }],
    ['reservado sem decisão no motivo', { ...OK, reserved: [{ ...OK.reserved[0], reason: 'porque o Super não usa esta tela' }] }],
    ['reservado e operado', { ...OK, reserved: [{ interface: 'customers', privilege: 'ALTERAR', reason: 'D-PV3: reservado mas operado' }] }],
    ['chave de rota repetida', { ...OK, appRouteKeys: ['customers', 'customers'] }],
  ])('%s', (_n, d) => {
    expect(declarationFormProblems(d as RegistryDeclaration).length).toBeGreaterThan(0)
  })
  it('a declaração certa não tem problema', () => expect(declarationFormProblems(OK)).toEqual([]))
})

describe('o derivado no registro (D-AU39)', () => {
  it('o registro não exige o CONFIGURAR derivado; os outros pares seguem exigidos', () => {
    expect(requiredPairsOf('customers', { screen: true }, OK).map(p => p.privilege).sort()).toEqual(['ALTERAR', 'VISUALIZAR'])
    const sem = { ...OK, consumed: [OK.consumed[0], { ...GEAR, derivedBy: undefined }] }
    expect(requiredPairsOf('customers', { screen: true }, sem).map(p => p.privilege).sort()).toEqual(['ALTERAR', 'CONFIGURAR', 'VISUALIZAR'])
  })
  it('… mas segue citado como consumidor do verbo e como uso da chave', () => {
    expect(privilegeConsumersOf(11, OK.consumed).some(s => s.startsWith('customers: app: engrenagem'))).toBe(true)
    expect(interfaceKeyUses('customers', false, OK).length).toBeGreaterThan(0)
  })
})

describe('composição (setes-api ∪ nfe-api) — composeDeclaration', () => {
  const setes: SetesApiDeclarationDoc = {
    commit: 'abc', gatedModules: ['customers'], routes: [],
    consumed: [
      { interface: 'orders', privilege: 'TRANSMITIR', consumers: ['nfse', 'app'], where: 'API da NFS-e' },
      { interface: 'customers', privilege: 'CONFIGURAR', consumers: ['app'], where: GEAR.where },
      { interface: 'orders', privilege: 'CONFIGURAR', consumers: ['api', 'app'], where: 'app: engrenagem (RegisterConfigButton) · guarda' },
      { interface: 'customers', privilege: 'ALTERAR', consumers: ['app', 'api'], where: 'guarda' },
    ],
    reserved: OK.reserved, appRouteKeys: ['orders', 'customers'],
  }
  const nfe: CodePair[] = [
    { interface: 'orders', privilege: 'TRANSMITIR', consumer: 'nfe', site: 'src/modules/invoices/invoices.routes.ts:41' },
    { interface: 'orders', privilege: 'TRANSMITIR', consumer: 'nfe', site: 'src/modules/invoices/invoices.routes.ts:41' },
    { interface: 'order-returns', privilege: 'IMPRIMIR', consumer: 'nfe', site: 'src/x.ts:9' },
  ]
  const doc = composeDeclaration(setes, nfe, { 'setes-api': 'abc' })

  it('par da nfe-api que o setes-api já declara ganha o consumidor `nfe`; par novo entra só com `nfe`', () => {
    const by = new Map(doc.consumed.map(c => [`${c.interface}|${c.privilege}`, c]))
    expect(by.get('orders|TRANSMITIR')!.consumers).toEqual(['nfse', 'nfe', 'app'])
    expect(by.get('order-returns|IMPRIMIR')!.consumers).toEqual(['nfe'])
    expect(by.get('customers|ALTERAR')!.consumers).toEqual(['api', 'app'])
  })
  it('só o CONFIGURAR da engrenagem que é SÓ do app é derivado (o que a API também guarda não é)', () => {
    const d = doc.consumed.filter(c => c.derivedBy).map(c => c.interface)
    expect(d).toEqual(['customers'])
  })
  it('ordenada e estável; `source` e `where` ficam fora da comparação', () => {
    expect(doc.consumed.map(c => `${c.interface}|${c.privilege}`))
      .toEqual(['customers|ALTERAR', 'customers|CONFIGURAR', 'order-returns|IMPRIMIR', 'orders|TRANSMITIR', 'orders|CONFIGURAR'])
    expect(doc.appRouteKeys).toEqual(['customers', 'orders'])
    const outra = composeDeclaration(setes, [...nfe].reverse().map(p => ({ ...p, site: 'outro:1' })), { 'setes-api': 'xyz' })
    expect(comparableDeclaration(outra)).toBe(comparableDeclaration(doc))
  })
})

describe('o arquivo do pacote é o mesmo que o escritor lê', () => {
  it('DECLARATION_FILE aponta para contract/registry-declaration.json da raiz do repositório', () => {
    expect(path.relative(path.join(__dirname, '..', '..'), DECLARATION_FILE).split(path.sep).join('/')).toBe('contract/registry-declaration.json')
  })
})
