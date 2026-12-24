/// <reference types="jest" />
// CERCA DE IGUALDADE nas três APIs e no app (auth-api:AUTH.E2.P6, D-AU38; D-PV50 itens 1–5, D-PV51): todo par (interface × verbo) que o
// CÓDIGO opera está na declaração da auth-api (`contract/registry-declaration.json`) com os consumidores exatos, e todo par declarado é
// operado — no setes-api (a guarda por roteador pela MESMA tabela que ela usa, `listGatedRoutes()` — D-PV14; as primitivas e políticas),
// na nfse-api e na nfe-api (o verbo pelo NOME — D-PV53) e no setes-app (`CurrentInterface.can('X')`). Só LÊ as irmãs (D-GP55); o
// gateway do setes-api roda sem banco por `scripts/setes-api-declaration.ts` (aprovado no "Sim, codificar" do Valdo, 2026-12-13).
// Rodar: `npm run test:fence`. Irmã fora do lugar: aponte SETES_API_DIR, NFSE_API_DIR, NFE_API_DIR ou SETES_APP_DIR — sem ela, reprova.
// A regra: D:\Vault\projetos\auth-api\SUBJECT\OPERACAO\skills\interface-e-privilegios.md (D-AU37).
import fs from 'fs'
import os from 'os'
import path from 'path'
import { installedCoreProblems } from '../test-setup/registry-fence'
import {
  siblingDirs, runSetesApiDeclaration, readSiblingCode, siblingCodePairs, APP_SHARED_CONSUMERS, SiblingDirs, SiblingCode,
} from '../test-setup/registry-code'
import {
  declarationProblems, composeDeclaration, comparableDeclaration, routesOutsideVocabulary, SetesApiDeclarationDoc, CodePair,
} from '../registry/declaration-compare'
import { loadRegistryDeclaration } from '../registry/declaration'
import { PRIVILEGE_ID, PrivilegeName, pairKey, canonicalKey, ORDER_BRANCH_INTERFACES } from '../registry/registry-guard'

const ROOT = path.resolve(__dirname, '..', '..')
const SCRIPT = path.join(ROOT, 'scripts', 'setes-api-declaration.ts')

// A leitura do código das irmãs (as varreduras e o registro das peças compartilhadas do app) mora em `src/test-setup/registry-code.ts`
// desde o auth-api:AUTH.E2.P11 (D-AU47): a mesma serve ao gerador da declaração.
let dirs: SiblingDirs
let setesDoc: SetesApiDeclarationDoc
let code: SiblingCode

beforeAll(() => {
  dirs = siblingDirs(ROOT)
  setesDoc = runSetesApiDeclaration(dirs.setes, SCRIPT)
  code = readSiblingCode(dirs, setesDoc)
}, 120_000)

const codePairs = (): CodePair[] => siblingCodePairs(code, setesDoc)

describe('D-AU38 — cerca de igualdade: o código das três APIs e do app × a declaração da auth-api', () => {
  it('o gateway do setes-api montou a tabela da guarda por roteador e cada módulo guardado tem o <m>.routes.ts', () => {
    expect(setesDoc.gatedModules.length).toBeGreaterThan(0)
    expect(setesDoc.gatedModules.map(m => `src/modules/${m}/${m}.routes.ts`).filter(f => !fs.existsSync(path.join(dirs.setes, f)))).toEqual([])
    expect(routesOutsideVocabulary(setesDoc.routes)).toEqual([])
  })

  it('o núcleo instalado em cada API confere: vocabulário = PRIVILEGE_ID, domínio do ramo = ORDER_BRANCH_INTERFACES (D-F228, D-PV53)', () => {
    expect([dirs.setes, dirs.nfse, dirs.nfe].flatMap((d, i) => installedCoreProblems(d, ['setes-api', 'nfse-api', 'nfe-api'][i]))).toEqual([])
  })

  it('nenhum consumo ilegível (guarda dinâmica, verbo que não é nome do catálogo, can fora do CurrentInterface…)', () => {
    expect([...code.api.unresolved, ...code.nfse.unresolved, ...code.nfe.unresolved, ...code.app.unresolved]).toEqual([])
  })

  it('can() compartilhado do app só registrado — e o registro não apodrece', () => {
    expect(code.app.shared.map(s => s.site).filter(s => !(s in APP_SHARED_CONSUMERS))).toEqual([])
    expect(Object.keys(APP_SHARED_CONSUMERS).filter(k => !code.app.shared.some(s => s.site === k))).toEqual([])
  })

  it('IGUALDADE (D-PV51): todo par operado está declarado com os consumidores exatos, todo declarado é operado, reservado nunca operado', () => {
    expect(declarationProblems(codePairs(), loadRegistryDeclaration(), code.appKeys).map(p => `${p.kind}: ${p.detail}`)).toEqual([])
  })

  it('o arquivo de contrato é o que o gerador daria hoje — composto do CÓDIGO das irmãs, não da lista do setes-api (D-AU47)', () => {
    const decl = loadRegistryDeclaration()
    const now = composeDeclaration(codePairs(), decl, code.appKeys, {})
    expect(now.problems).toEqual([])
    expect(comparableDeclaration(decl)).toBe(comparableDeclaration(now.declaration))
  })

  it('… e reprova numa cópia com um par a mais que nenhum código opera, na parte do setes-api (consumidor `api`) — D-AU47', () => {
    const decl = loadRegistryDeclaration()
    const pairs = codePairs()
    const key = (i: string, p: PrivilegeName): string => pairKey(canonicalKey(i), PRIVILEGE_ID[p])
    const operated = new Set(pairs.map(p => key(p.interface, p.privilege)))
    const reserved = new Set(decl.reserved.map(r => key(r.interface, r.privilege)))
    // o primeiro par livre: chaves de rota em ordem alfabética, verbos na ordem do vocabulário (o mesmo do script de prova da ficha)
    const extra = [...decl.appRouteKeys].sort().flatMap(i => (Object.keys(PRIVILEGE_ID) as PrivilegeName[]).map(p => ({ i, p })))
      .find(({ i, p }) => !operated.has(key(i, p)) && !reserved.has(key(i, p)))!
    const copy = { ...decl, consumed: [...decl.consumed, { interface: extra.i, privilege: extra.p, consumers: ['api' as const],
      where: 'cópia de prova — AUTH.E2.P11' }] }
    const now = composeDeclaration(pairs, copy, code.appKeys, {})
    expect(comparableDeclaration(copy)).not.toBe(comparableDeclaration(now.declaration))
    expect(comparableDeclaration(now.declaration)).toBe(comparableDeclaration(decl))      // o par a mais não volta: não é código
    expect(declarationProblems(pairs, copy, code.appKeys).map(p => `${p.kind}: ${p.detail}`))
      .toEqual([`declarado-sem-codigo: ${extra.i} × ${extra.p} declarado (api) e nenhum código o opera`])
  })
})

// auth-api:AUTH.E3.P2.T1 (PM-34; D-AU40): a peça `access` saiu do núcleo no `fiscal-api` 56b6a2c (tag v8.0.0) e é `auth-api/access`; o
// vocabulário dos verbos é lido do `.d.ts` dela INSTALADO na irmã. Uma irmã falsa em pasta temporária, com o domínio do ramo certo.
describe('AUTH.E3.P2.T1 — o vocabulário vem do auth-api/access instalado na irmã', () => {
  const names = Object.keys(PRIVILEGE_ID)
  const accessDts = (list: string[]) => 'export declare const PRIVILEGE_NAMES: readonly [' + list.map(n => JSON.stringify(n)).join(', ') + '];\n'
  const factsDts = 'export type OrderInterfaceKey = ' + ORDER_BRANCH_INTERFACES.map(k => "'" + k + "'").join(' | ') + ';\n'
  const fake = (accessRel: string | null, list: string[]): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-e3-p2-'))
    const put = (rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
      fs.writeFileSync(path.join(dir, rel), text)
    }
    put('node_modules/fiscal-api/dist/erp/facts.d.ts', factsDts)
    if (accessRel) put(accessRel, accessDts(list))
    return dir
  }
  const made: string[] = []
  afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }) })

  it('(a) só com o access.d.ts antigo do núcleo: o vocabulário não é lido, e a mensagem nomeia o auth-api', () => {
    const dir = fake('node_modules/fiscal-api/dist/access/access.d.ts', names); made.push(dir)
    expect(installedCoreProblems(dir, 'falsa'))
      .toEqual(['falsa: o vocabulário do núcleo instalado não foi lido (node_modules/auth-api/dist/access/access.d.ts)'])
  })

  it('(b) com o access.d.ts do auth-api e os 12 nomes: confere', () => {
    const dir = fake('node_modules/auth-api/dist/access/access.d.ts', names); made.push(dir)
    expect(installedCoreProblems(dir, 'falsa')).toEqual([])
  })

  it('(c) com um nome a menos: acusa a diferença, não a leitura (D-PV53)', () => {
    const dir = fake('node_modules/auth-api/dist/access/access.d.ts', names.slice(0, -1)); made.push(dir)
    const got = installedCoreProblems(dir, 'falsa')
    expect([got.length, got.filter(p => p.includes('difere de PRIVILEGE_ID (D-PV53)')).length, got.filter(p => p.includes('não foi lido')).length])
      .toEqual([1, 1, 0])
  })
})
