/// <reference types="jest" />
// A FONTE da declaração do registro (auth-api:AUTH.E2.P6, D-AU38, ficha mudança 5): o arquivo de contrato `contract/registry-declaration.json`
// é lido pelo escritor; ausente, ilegível, vazio ou de forma errada → 503. O CONFIGURAR da engrenagem do app é derivado (D-AU39): o
// registro não o exige, mas ele segue citado como consumidor. A composição do CÓDIGO das irmãs (auth-api:AUTH.E2.P11, D-AU47) é pura e
// provada aqui.
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  loadRegistryDeclaration, registryDeclaration, setRegistryDeclaration, declarationFormProblems, DECLARATION_FILE,
} from '../registry/declaration'
import { composeDeclaration, comparableDeclaration, DERIVED_GEAR, GEAR_SITE, ROUTER_SITE, CodePair } from '../registry/declaration-compare'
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

describe('composição do CÓDIGO das irmãs (D-AU47) — composeDeclaration', () => {
  const CRUD = "apps/web/lib/app/shared/session/crud_privileges.dart: can('ALTERAR')"
  const code: CodePair[] = [
    { interface: 'customers', privilege: 'ALTERAR', consumer: 'api', site: `${ROUTER_SITE}PUT /api/customers/:id` },
    { interface: 'customers', privilege: 'ALTERAR', consumer: 'app', site: CRUD },
    { interface: 'customers', privilege: 'CONFIGURAR', consumer: 'app', site: GEAR_SITE },
    { interface: 'orders', privilege: 'CONFIGURAR', consumer: 'api', site: 'src/modules/orders/orders.service.ts:3' },
    { interface: 'orders', privilege: 'CONFIGURAR', consumer: 'app', site: GEAR_SITE },
    { interface: 'orders', privilege: 'TRANSMITIR', consumer: 'nfse', site: 'src/modules/a.ts:1' },
    { interface: 'orders', privilege: 'TRANSMITIR', consumer: 'nfe', site: 'src/modules/invoices/invoices.routes.ts:41' },
    { interface: 'orders', privilege: 'TRANSMITIR', consumer: 'nfe', site: 'src/modules/invoices/invoices.routes.ts:41' },
    { interface: 'orders', privilege: 'TRANSMITIR', consumer: 'app', site: 'apps/web/lib/app/modules/orders/order_page.dart:9' },
    { interface: 'service-orders', privilege: 'IMPRIMIR', consumer: 'api', site: 'src/modules/billing/billing.routes.ts:62' },
    ...['/a', '/b', '/c', '/d', '/e', '/f'].map(p => ({ interface: 'banks', privilege: 'VISUALIZAR' as const, consumer: 'api' as const,
      site: `${ROUTER_SITE}GET /api/banks${p}` })),
  ]
  const previous: RegistryDeclaration = {
    consumed: [
      { interface: 'customers', privilege: 'ALTERAR', consumers: ['api', 'app'], where: 'texto de hoje, que gente lê no 409' },
      { interface: 'orders', privilege: 'TRANSMITIR', consumers: ['nfse', 'app'], where: 'API da NFS-e (ainda sem a nfe)' },
      { interface: 'service-orders', privilege: 'IMPRIMIR', consumers: ['api'], where: 'guarda pelo RAMO', absentBy: 'A-PV12: sem PDF' },
      { interface: 'customers', privilege: 'EXCLUIR', consumers: ['app'], where: 'par que o código não opera mais' },
    ],
    reserved: OK.reserved,
    appRouteKeys: ['chave-da-declaracao-anterior'],
  }
  const { declaration: doc, problems } = composeDeclaration(code, previous, ['orders', 'customers'], { 'setes-api': 'abc' })
  const by = new Map(doc.consumed.map(c => [`${c.interface}|${c.privilege}`, c]))

  it('os consumidores vêm do código, fundidos por par (api, nfse, nfe, app); par que o código não opera sai', () => {
    expect(problems).toEqual([])
    expect(by.get('orders|TRANSMITIR')!.consumers).toEqual(['nfse', 'nfe', 'app'])
    expect(by.get('customers|ALTERAR')!.consumers).toEqual(['api', 'app'])
    expect(by.get('orders|CONFIGURAR')!.consumers).toEqual(['api', 'app'])
    expect(by.has('customers|EXCLUIR')).toBe(false)
  })
  it('derivado só no CONFIGURAR só do app vindo só da engrenagem (com a API também não é) — D-AU39', () => {
    expect(doc.consumed.filter(c => c.derivedBy).map(c => [c.interface, c.derivedBy])).toEqual([['customers', DERIVED_GEAR]])
  })
  it('a engrenagem E outro sítio do app no mesmo CONFIGURAR: problema (a D-AU39 não trata o caso misto)', () => {
    const misto = [...code, { interface: 'customers', privilege: 'CONFIGURAR' as const, consumer: 'app' as const, site: 'apps/x.dart:1' }]
    const r = composeDeclaration(misto, previous, [], {})
    expect(r.problems).toEqual([expect.stringMatching(/^customers × CONFIGURAR: a engrenagem E outro sítio do app \(apps\/x\.dart:1\)/)])
  })
  it('reservados e a marca `absentBy` vêm da declaração anterior (decisões, D-PV51)', () => {
    expect(doc.reserved).toEqual(OK.reserved)
    expect(by.get('service-orders|IMPRIMIR')!.absentBy).toBe('A-PV12: sem PDF')
  })
  it('`absentBy` de par que o código não opera mais: problema (a marca não sai calada)', () => {
    const r = composeDeclaration(code.filter(p => p.interface !== 'service-orders'), previous, [], {})
    expect(r.problems).toEqual([expect.stringMatching(/^service-orders × IMPRIMIR: marca "ausente por decisão" \(A-PV12: sem PDF\)/)])
  })
  it('as chaves de rota vêm do código do app, ordenadas — não da declaração anterior', () => {
    expect(doc.appRouteKeys).toEqual(['customers', 'orders'])
  })
  it('o "onde": o par que segue igual mantém o texto; o novo, ou de consumidores mudados, ganha os sítios do código', () => {
    expect(by.get('customers|ALTERAR')!.where).toBe('texto de hoje, que gente lê no 409')
    expect(by.get('service-orders|IMPRIMIR')!.where).toBe('guarda pelo RAMO')
    expect(by.get('orders|TRANSMITIR')!.where).toBe('API da NFS-e: src/modules/a.ts:1 · API da NF-e: src/modules/invoices/invoices.routes.ts:41 · ' +
      'app: apps/web/lib/app/modules/orders/order_page.dart:9')
    expect(by.get('orders|CONFIGURAR')!.where).toBe(`setes-api: src/modules/orders/orders.service.ts:3 · app: ${GEAR_SITE}`)
    expect(by.get('banks|VISUALIZAR')!.where).toBe(`${ROUTER_SITE}GET /api/banks/a, GET /api/banks/b, GET /api/banks/c, GET /api/banks/d (+2)`)
  })
  it('ordenada e estável à ordem do código; `source` e `where` ficam fora da comparação', () => {
    expect(doc.consumed.map(c => `${c.interface}|${c.privilege}`)).toEqual(['banks|VISUALIZAR', 'customers|ALTERAR', 'customers|CONFIGURAR',
      'orders|TRANSMITIR', 'orders|CONFIGURAR', 'service-orders|IMPRIMIR'])
    const outra = composeDeclaration([...code].reverse(), { ...previous, consumed: [] }, ['customers', 'orders'], { 'setes-api': 'xyz' })
    expect(comparableDeclaration(outra.declaration)).not.toBe(comparableDeclaration(doc))   // sem a marca absentBy da anterior
    const igual = composeDeclaration([...code].reverse(), previous, ['customers', 'orders'], { 'setes-api': 'xyz' })
    expect(comparableDeclaration(igual.declaration)).toBe(comparableDeclaration(doc))
  })
  it('uma declaração com um par a mais, que nenhum código opera, não é a que o código dá', () => {
    const maisUm = { ...doc, consumed: [...doc.consumed, { interface: 'customers', privilege: 'IMPRIMIR' as const, consumers: ['api' as const],
      where: 'cópia de prova' }] }
    expect(comparableDeclaration(maisUm)).not.toBe(comparableDeclaration(doc))
    const deNovo = composeDeclaration(code, maisUm, ['customers', 'orders'], {})
    expect(comparableDeclaration(deNovo.declaration)).toBe(comparableDeclaration(doc))   // o par a mais não volta: não é código
  })
})

describe('o gerador não lê a declaração do setes-api (D-AU47)', () => {
  it('o código de scripts/setes-api-declaration.ts não carrega a lista, os reservados nem as chaves de rota do setes-api', () => {
    // comentário não conta (a regra das cercas de texto, `license.test.ts`): o cabeçalho explica o que o script deixou de ler
    const code = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'setes-api-declaration.ts'), 'utf8')
      .split(/\r?\n/).filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
    expect(code).toMatch(/listGatedRoutes\(\)/)
    for (const proibido of ['shared/auth/privilege-catalog', 'shared/auth/registry-declaration', 'shared/auth/app-interface-routes',
      'consumedPrivileges', 'RESERVED_PRIVILEGES', 'APP_INTERFACE_ROUTE_KEYS']) {
      expect({ proibido, cita: code.includes(proibido) }).toEqual({ proibido, cita: false })
    }
  })
})

describe('o arquivo do pacote é o mesmo que o escritor lê', () => {
  it('DECLARATION_FILE aponta para contract/registry-declaration.json da raiz do repositório', () => {
    expect(path.relative(path.join(__dirname, '..', '..'), DECLARATION_FILE).split(path.sep).join('/')).toBe('contract/registry-declaration.json')
  })
})
