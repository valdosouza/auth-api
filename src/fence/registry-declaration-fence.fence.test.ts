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
import { execSync } from 'child_process'
import {
  scanTs, repoTsSources, appModuleInterfaces, scanDartFile, appDartSources, appImportGraph, sharedFileInterfaces, expandSharedSite,
  dartStringConstants, requireSibling, installedCoreProblems, scanNfeApi, SharedConsumerEntry, FoundPair, FenceScan,
  API_PRIMITIVES, API_IMPL, API_DECLARATIONS, API_RESOLVERS, NFSE_PRIMITIVES, NFSE_IMPL, APP_ROUTES_FILE, NFE_BRANCH_FILE,
} from '../test-setup/registry-fence'
import {
  declarationProblems, composeDeclaration, comparableDeclaration, routerPairs, routesOutsideVocabulary, SetesApiDeclarationDoc, CodePair,
} from '../registry/declaration-compare'
import { loadRegistryDeclaration } from '../registry/declaration'

const ROOT = path.resolve(__dirname, '..', '..')
const SCRIPT = path.join(ROOT, 'scripts', 'setes-api-declaration.ts')

// As peças COMPARTILHADAS do app (fora de `modules/<m>/`) → o motivo e as telas que a derivação pelo grafo NÃO cobre. Cópia de
// `setes-api src/__tests__/privilege-catalog-fence.test.ts:143-190` @ 2f98087; os motivos do CONFIGURAR citam a D-AU29/D-AU39 (o par da
// engrenagem é derivado: quem o dá é a vw_interface_privilege), não mais a "REGRA do CONFIGURAR" do setes-api.
const CRUD_FILE = 'apps/web/lib/app/shared/session/crud_privileges.dart'
const GEAR_FILE = 'apps/web/lib/app/shared/register/register_config_button.dart'
const PANEL_CONFIGS = 'painel de configurações: só a lista da fábrica, sem "Novo" (onNew nulo) nem ficha — o salvar do valor é CONFIGURAR ' +
  'na tela-alvo (D-PV25/D-PV26: o ALTERAR dos painéis saiu do catálogo)'
const PANEL_FIELDS = 'painel de campos: só a lista da fábrica, sem "Novo" (onNew nulo) nem ficha — o salvar do campo é CONFIGURAR na ' +
  'tela-alvo (D-PV25/D-PV26)'
const INST_IFACES_NO_FORM = 'tela das interfaces do cliente: só a lista da fábrica, sem "Novo" nem ficha — marcar/desmarcar é o ALTERAR ' +
  'do próprio módulo (institution_interfaces_page — D-PV34)'
const INSTITUTIONS_NO_FORM = 'a ficha do Estabelecimento é artesanal (SetesFormShell, tela do Super sob superGuard): não pergunta o ' +
  'verbo — o par fica RESERVADO (D-PV3/A-PV3)'
const APP_SHARED_CONSUMERS: Record<string, SharedConsumerEntry> = {
  [`${CRUD_FILE}: can('INSERIR')`]: {
    reason: 'fábrica: "Novo" da lista (RegisterSearchPage com onNew) e salvar o registro novo (canSave(creating: true)) — D-PV2',
    exclude: { 'interface-configs': PANEL_CONFIGS, 'interface-fields': PANEL_FIELDS, 'institution-interfaces': INST_IFACES_NO_FORM },
  },
  [`${CRUD_FILE}: can('ALTERAR')`]: {
    reason: 'fábrica: salvar a edição (canSave(creating: false) na RegisterFormPage/RegisterFormShell) — D-PV2',
    exclude: {
      'interface-configs': PANEL_CONFIGS, 'interface-fields': PANEL_FIELDS, 'institution-interfaces': INST_IFACES_NO_FORM,
      institutions: INSTITUTIONS_NO_FORM,
    },
  },
  [`${CRUD_FILE}: can('EXCLUIR')`]: {
    reason: 'fábrica: excluir na ficha (RegisterFormPage com onDelete; RegisterFormShell fora da criação) — D-PV2',
    exclude: {
      'interface-configs': PANEL_CONFIGS, 'interface-fields': PANEL_FIELDS, 'institution-interfaces': INST_IFACES_NO_FORM,
      institutions: INSTITUTIONS_NO_FORM,
      users: 'a ficha de Usuários não exclui (onDelete nulo — D-PV19: a credencial nunca é excluída, só inativada no vínculo)',
    },
  },
  [`${GEAR_FILE}: can('CONFIGURAR')`]: {
    reason: 'engrenagem da tela (RegisterConfigButton): aparece só com configs no catálogo e CONFIGURAR na tela atual — par DERIVADO (D-AU39)',
    exclude: {
      'interface-configs': 'o painel não monta a engrenagem (RegisterSearchPage sem configModuleKey) — ele É o painel; o CONFIGURAR dele ' +
        'é derivado de ter config (D-AU29)',
      'interface-fields': 'o painel não monta a engrenagem (RegisterSearchPage sem configModuleKey) — o CONFIGURAR dele é derivado (D-AU29)',
      cashier: 'o Caixa monta a engrenagem, mas não tem config nem campo no catálogo: o botão nunca aparece (só com configs) — sem ' +
        'par derivado (D-AU29; se ganhar config, a vw_interface_privilege o dá)',
    },
  },
}

let SETES: string, NFSE: string, NFE: string, APP: string
let setesDoc: SetesApiDeclarationDoc
let api: FenceScan, nfse: FenceScan, nfe: FenceScan & { branchKeys: string[] }, app: FenceScan
let sharedPairs: FoundPair[]
let appKeys: string[]

beforeAll(() => {
  SETES = requireSibling(ROOT, 'setes-api', 'src/gateway/router.ts')
  NFSE = requireSibling(ROOT, 'nfse-api', 'src/modules/guards.ts')
  NFE = requireSibling(ROOT, 'nfe-api', NFE_BRANCH_FILE)
  APP = requireSibling(ROOT, 'setes-app', APP_ROUTES_FILE)
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'setes-api-decl-')), 'setes-api-declaration.json')
  execSync(`npx tsx --require tsconfig-paths/register "${SCRIPT}" --out "${out}"`, { cwd: SETES, stdio: 'pipe', timeout: 110_000 })
  setesDoc = JSON.parse(fs.readFileSync(out, 'utf8')) as SetesApiDeclarationDoc
  fs.rmSync(path.dirname(out), { recursive: true, force: true })

  const routerActFiles = setesDoc.gatedModules.map(m => `src/modules/${m}/${m}.routes.ts`)
  api = scanTs(repoTsSources(SETES), API_PRIMITIVES, 'api',
    { impl: API_IMPL, declarations: API_DECLARATIONS, resolvers: API_RESOLVERS, routerActFiles })
  nfse = scanTs(repoTsSources(NFSE), NFSE_PRIMITIVES, 'nfse', { impl: NFSE_IMPL })
  nfe = scanNfeApi(NFE)
  const modules = appModuleInterfaces(fs.readFileSync(path.join(APP, APP_ROUTES_FILE), 'utf8'))
  appKeys = [...modules.values()]
  app = { pairs: [], unresolved: [], loose: [], shared: [] }
  const dart = appDartSources(APP)
  const constants = dartStringConstants(dart)
  for (const s of dart) {
    const r = scanDartFile(s.file, s.code, modules, constants)
    app.pairs.push(...r.pairs); app.unresolved.push(...r.unresolved); app.shared.push(...r.shared)
  }
  const graph = appImportGraph(dart)
  sharedPairs = app.shared.filter(s => s.site in APP_SHARED_CONSUMERS).flatMap(s => {
    const derived = sharedFileInterfaces(s.site.slice(0, s.site.indexOf(': ')), graph, modules)
    const r = expandSharedSite(s, derived, APP_SHARED_CONSUMERS[s.site])
    app.unresolved.push(...r.problems)
    return r.pairs
  })
}, 120_000)

const codePairs = (): CodePair[] =>
  [...api.pairs, ...nfse.pairs, ...nfe.pairs, ...app.pairs, ...sharedPairs, ...routerPairs(setesDoc.routes)]

describe('D-AU38 — cerca de igualdade: o código das três APIs e do app × a declaração da auth-api', () => {
  it('o gateway do setes-api montou a tabela da guarda por roteador e cada módulo guardado tem o <m>.routes.ts', () => {
    expect(setesDoc.gatedModules.length).toBeGreaterThan(0)
    expect(setesDoc.gatedModules.map(m => `src/modules/${m}/${m}.routes.ts`).filter(f => !fs.existsSync(path.join(SETES, f)))).toEqual([])
    expect(routesOutsideVocabulary(setesDoc.routes)).toEqual([])
  })

  it('o núcleo instalado em cada API confere: vocabulário = PRIVILEGE_ID, domínio do ramo = ORDER_BRANCH_INTERFACES (D-F228, D-PV53)', () => {
    expect([SETES, NFSE, NFE].flatMap((d, i) => installedCoreProblems(d, ['setes-api', 'nfse-api', 'nfe-api'][i]))).toEqual([])
  })

  it('nenhum consumo ilegível (guarda dinâmica, verbo que não é nome do catálogo, can fora do CurrentInterface…)', () => {
    expect([...api.unresolved, ...nfse.unresolved, ...nfe.unresolved, ...app.unresolved]).toEqual([])
  })

  it('can() compartilhado do app só registrado — e o registro não apodrece', () => {
    expect(app.shared.map(s => s.site).filter(s => !(s in APP_SHARED_CONSUMERS))).toEqual([])
    expect(Object.keys(APP_SHARED_CONSUMERS).filter(k => !app.shared.some(s => s.site === k))).toEqual([])
  })

  it('IGUALDADE (D-PV51): todo par operado está declarado com os consumidores exatos, todo declarado é operado, reservado nunca operado', () => {
    expect(declarationProblems(codePairs(), loadRegistryDeclaration(), appKeys).map(p => `${p.kind}: ${p.detail}`)).toEqual([])
  })

  it('o arquivo de contrato é o que o gerador daria hoje (setes-api ∪ nfe-api; o CONFIGURAR da engrenagem derivado)', () => {
    const now = composeDeclaration(setesDoc, nfe.pairs, {})
    expect(comparableDeclaration(loadRegistryDeclaration())).toBe(comparableDeclaration(now))
  })
})
