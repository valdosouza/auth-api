// O CÓDIGO das irmãs lido como pares (interface × verbo) — auth-api:AUTH.E2.P11 (D-AU47). A MESMA leitura serve à cerca de igualdade
// (`src/fence/registry-declaration-fence.fence.test.ts`, D-AU38) e ao gerador da declaração (`scripts/make-registry-declaration.ts`):
// a tabela da guarda por roteador do setes-api (a saída de `scripts/setes-api-declaration.ts`, rodado dentro dele com o gateway montado —
// D-PV14), as primitivas de guarda do setes-api, a nfse-api e a nfe-api (o verbo pelo NOME — D-PV53) e o setes-app (`CurrentInterface.can`,
// as peças compartilhadas pelo grafo de import e as chaves do `interfaceRoutes`). Só LÊ as irmãs (D-GP55). Mora em `src/test-setup/`
// (fora do pacote pelo `tsconfig.build.json`), como o `registry-fence.ts`.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execSync } from 'child_process'
import {
  scanTs, repoTsSources, appModuleInterfaces, scanDartFile, appDartSources, appImportGraph, sharedFileInterfaces, expandSharedSite,
  dartStringConstants, requireSibling, scanNfeApi, installedCoreProblems, SharedConsumerEntry, FoundPair, FenceScan,
  API_PRIMITIVES, API_IMPL, API_DECLARATIONS, API_RESOLVERS, NFSE_PRIMITIVES, NFSE_IMPL, APP_ROUTES_FILE, NFE_BRANCH_FILE,
} from './registry-fence'
import { routerPairs, routesOutsideVocabulary, SetesApiDeclarationDoc, CodePair, GEAR_SITE } from '../registry/declaration-compare'

// As peças COMPARTILHADAS do app (fora de `modules/<m>/`) → o motivo e as telas que a derivação pelo grafo NÃO cobre. Cópia de
// `setes-api src/__tests__/privilege-catalog-fence.test.ts:143-190` @ 2f98087; os motivos do CONFIGURAR citam a D-AU29/D-AU39 (o par da
// engrenagem é derivado: quem o dá é a vw_interface_privilege), não mais a "REGRA do CONFIGURAR" do setes-api.
export const CRUD_FILE = 'apps/web/lib/app/shared/session/crud_privileges.dart'
const PANEL_CONFIGS = 'painel de configurações: só a lista da fábrica, sem "Novo" (onNew nulo) nem ficha — o salvar do valor é CONFIGURAR ' +
  'na tela-alvo (D-PV25/D-PV26: o ALTERAR dos painéis saiu do catálogo)'
const PANEL_FIELDS = 'painel de campos: só a lista da fábrica, sem "Novo" (onNew nulo) nem ficha — o salvar do campo é CONFIGURAR na ' +
  'tela-alvo (D-PV25/D-PV26)'
const INST_IFACES_NO_FORM = 'tela das interfaces do cliente: só a lista da fábrica, sem "Novo" nem ficha — marcar/desmarcar é o ALTERAR ' +
  'do próprio módulo (institution_interfaces_page — D-PV34)'
const INSTITUTIONS_NO_FORM = 'a ficha do Estabelecimento é artesanal (SetesFormShell, tela do Super sob superGuard): não pergunta o ' +
  'verbo — o par fica RESERVADO (D-PV3/A-PV3)'
export const APP_SHARED_CONSUMERS: Readonly<Record<string, SharedConsumerEntry>> = {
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
  [GEAR_SITE]: {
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

/** As quatro irmãs (cada uma pela variável `*_DIR` ou ao lado — sem ela, erro que diz qual variável aponta). */
export interface SiblingDirs { setes: string; nfse: string; nfe: string; app: string }

export function siblingDirs(root: string): SiblingDirs {
  return {
    setes: requireSibling(root, 'setes-api', 'src/gateway/router.ts'),
    nfse: requireSibling(root, 'nfse-api', 'src/modules/guards.ts'),
    nfe: requireSibling(root, 'nfe-api', NFE_BRANCH_FILE),
    app: requireSibling(root, 'setes-app', APP_ROUTES_FILE),
  }
}

/**
 * Roda `scripts/setes-api-declaration.ts` DENTRO do setes-api (monta o gateway sem banco — aprovado no "Sim, codificar" do Valdo,
 * 2026-12-13) e devolve a saída lida; o arquivo temporário sai.
 */
export function runSetesApiDeclaration(setesDir: string, script: string): SetesApiDeclarationDoc {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'setes-api-decl-'))
  const out = path.join(tmp, 'setes-api-declaration.json')
  try {
    execSync(`npx tsx --require tsconfig-paths/register "${script}" --out "${out}"`, { cwd: setesDir, stdio: 'pipe', timeout: 110_000 })
    return JSON.parse(fs.readFileSync(out, 'utf8')) as SetesApiDeclarationDoc
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

/** O código das irmãs, varrido: cada varredura com os pares e o que não deu para ler; as peças compartilhadas do app expandidas. */
export interface SiblingCode {
  api: FenceScan
  nfse: FenceScan
  nfe: FenceScan & { branchKeys: string[] }
  app: FenceScan
  /** Os pares das peças compartilhadas do app registradas em `APP_SHARED_CONSUMERS` (as telas pelo grafo de import, menos as exclusões). */
  sharedPairs: FoundPair[]
  /** As chaves com que o app abre uma tela (`interfaceRoutes`). */
  appKeys: string[]
}

/** Varre as irmãs. Os `<m>.routes.ts` dos módulos guardados pelo roteador vêm da saída do `setes-api-declaration.ts`. */
export function readSiblingCode(dirs: SiblingDirs, setesDoc: Pick<SetesApiDeclarationDoc, 'gatedModules'>): SiblingCode {
  const routerActFiles = setesDoc.gatedModules.map(m => `src/modules/${m}/${m}.routes.ts`)
  const api = scanTs(repoTsSources(dirs.setes), API_PRIMITIVES, 'api',
    { impl: API_IMPL, declarations: API_DECLARATIONS, resolvers: API_RESOLVERS, routerActFiles })
  const nfse = scanTs(repoTsSources(dirs.nfse), NFSE_PRIMITIVES, 'nfse', { impl: NFSE_IMPL })
  const nfe = scanNfeApi(dirs.nfe)
  const modules = appModuleInterfaces(fs.readFileSync(path.join(dirs.app, APP_ROUTES_FILE), 'utf8'))
  const appKeys = [...modules.values()]
  const app: FenceScan = { pairs: [], unresolved: [], loose: [], shared: [] }
  const dart = appDartSources(dirs.app)
  const constants = dartStringConstants(dart)
  for (const s of dart) {
    const r = scanDartFile(s.file, s.code, modules, constants)
    app.pairs.push(...r.pairs); app.unresolved.push(...r.unresolved); app.shared.push(...r.shared)
  }
  const graph = appImportGraph(dart)
  const sharedPairs = app.shared.filter(s => s.site in APP_SHARED_CONSUMERS).flatMap(s => {
    const derived = sharedFileInterfaces(s.site.slice(0, s.site.indexOf(': ')), graph, modules)
    const r = expandSharedSite(s, derived, APP_SHARED_CONSUMERS[s.site])
    app.unresolved.push(...r.problems)
    return r.pairs
  })
  return { api, nfse, nfe, app, sharedPairs, appKeys }
}

/** Todos os pares que o código opera: as primitivas e a guarda por roteador do setes-api, a nfse-api, a nfe-api e o app. */
export function siblingCodePairs(code: SiblingCode, setesDoc: Pick<SetesApiDeclarationDoc, 'routes'>): CodePair[] {
  return [...code.api.pairs, ...code.nfse.pairs, ...code.nfe.pairs, ...code.app.pairs, ...code.sharedPairs, ...routerPairs(setesDoc.routes)]
}

/**
 * O que impede ler o código por inteiro (vazio = serve; o gerador recusa com qualquer um): consumo ilegível nas quatro irmãs, peça
 * compartilhada do app fora do registro (ou registro que apodreceu), o núcleo instalado nas três APIs que não confere, rota da guarda por
 * roteador fora do vocabulário e módulo guardado sem o `<m>.routes.ts` — os mesmos `it` da cerca.
 */
export function siblingCodeProblems(dirs: SiblingDirs, setesDoc: Pick<SetesApiDeclarationDoc, 'gatedModules' | 'routes'>,
  code: SiblingCode): string[] {
  return [
    ...(setesDoc.gatedModules.length ? [] : ['a tabela da guarda por roteador está vazia — o gateway não montou']),
    ...setesDoc.gatedModules.map(m => `src/modules/${m}/${m}.routes.ts`).filter(f => !fs.existsSync(path.join(dirs.setes, f)))
      .map(f => `setes-api: módulo guardado sem ${f}`),
    ...routesOutsideVocabulary(setesDoc.routes),
    ...installedCoreProblems(dirs.setes, 'setes-api'), ...installedCoreProblems(dirs.nfse, 'nfse-api'),
    ...installedCoreProblems(dirs.nfe, 'nfe-api'),
    ...code.api.unresolved, ...code.nfse.unresolved, ...code.nfe.unresolved, ...code.app.unresolved,
    ...code.app.shared.map(s => s.site).filter(s => !(s in APP_SHARED_CONSUMERS)).map(s => `${s} — can() compartilhado sem registro`),
    ...Object.keys(APP_SHARED_CONSUMERS).filter(k => !code.app.shared.some(s => s.site === k)).map(k => `${k} — registro sem o site no app`),
  ]
}
