// Gera o VETOR DO CONTRATO da biblioteca `auth-api/access` (auth-api:AUTH.E2.P9.T1; D-AU40, D-AU42 — `D:\Vault\prompts\
// prompt_frente_auth_api.md` §5): `contract/access-library-vector.json`. Molde: `scripts/make-fields-vector.ts` (AUTH.E2.P4.T5).
//
// As SAÍDAS são calculadas pelos pacotes publicados do núcleo que os consumidores usam hoje (`fiscal-api-6.1.0.tgz` do setes-api,
// `6.3.0` da nfse-api, `5.3.0` da nfe-api, no `vendor/` de cada um) e nunca pelo código da auth-api: o teste `src/__tests__/access-p9.test.ts`
// prova que `src/access` dá, caso a caso, a saída gravada. O script só LÊ os `.tgz`: de cada um desempacota em memória o módulo, a
// superfície, os quatro arquivos de que o módulo precisa e os tipos, grava numa pasta temporária PRÓPRIA do pacote (o `require` não
// reaproveita o módulo de outro pacote), carrega a superfície `dist/access.js` e roda cada caso pelo executor comum
// `scripts/access-library-runner.cjs`. Recusa se o módulo ou os tipos não forem o mesmo arquivo em todos os pacotes, ou se dois pacotes
// derem saída diferente. Contrato pela FORMA do erro (D-AU42): a classe não entra.
//
// Casos: os do teste do núcleo `fiscal-api src/__tests__/access-a1.test.ts` @ afbe0ca (escritos à mão aqui, só os que o JSON representa)
// e os itens da T1 nomeados na ficha (`D:\Vault\projetos\auth-api\SUBJECT\AUTH\ficha-auth-e2-p9-access-na-auth-api.md` §5).
//
// Uso: npx tsx scripts/make-access-library-vector.ts <tgz do núcleo> [<tgz> …]      (npm run contract:access-library -- <tgz> …)
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createHash } from 'crypto'
import ts from 'typescript'
import { fileFromTgz } from './make-fields-vector'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const runner = require('./access-library-runner.cjs') as {
  runCase: (access: unknown, input: CaseIn) => Promise<unknown>
  surfaceOf: (access: unknown) => unknown
}

export const MODULE = 'package/dist/access/access.js'
const RUNTIME = [
  MODULE, 'package/dist/access.js', 'package/dist/db/schema.js', 'package/dist/errors/http-error.js', 'package/dist/errors/error-codes.js',
  'package/dist/log/logger.js',
]
export const TYPES = 'package/dist/access/access.d.ts'
const TX_TYPES = 'package/dist/db/tx.d.ts'

type Answer = { rows: unknown[] } | { value: unknown } | { error: { message: string; code?: string; errno?: number } }
interface Step { fn: string; args: unknown[] }
export interface CaseIn { name: string; script: Answer[]; steps: Step[] }

// ---- os tipos: o texto de cada declaração exportada, impresso pelo compilador -------------------------------------------------------
const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed })
const parse = (dts: string) => ts.createSourceFile('access.d.ts', dts, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const exported = (s: ts.Statement) => ts.canHaveModifiers(s) && (ts.getModifiers(s) ?? []).some(m => m.kind === ts.SyntaxKind.ExportKeyword)

/** As declarações com o modificador `export`, sem comentários; não contam `export {}` nem `export *` (o compilador acrescenta o 1º). */
export function exportedDeclarations(dts: string): string[] {
  const sf = parse(dts)
  return sf.statements.filter(s => !ts.isExportDeclaration(s) && !ts.isExportAssignment(s) && exported(s))
    .map(s => printer.printNode(ts.EmitHint.Unspecified, s, sf))
}

/** A interface `Queryable` sem modificadores (o núcleo a exporta de `db/tx`; a peça a declara local) — as assinaturas a citam só pelo nome. */
export function queryableOf(dts: string): string {
  const sf = parse(dts)
  const q = sf.statements.find((s): s is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(s) && s.name.text === 'Queryable')
  if (!q) throw new Error('interface Queryable não encontrada nos tipos')
  const bare = ts.factory.updateInterfaceDeclaration(q, undefined, q.name, q.typeParameters, q.heritageClauses, q.members)
  return printer.printNode(ts.EmitHint.Unspecified, bare, sf)
}

// ---- os casos ----------------------------------------------------------------------------------------------------------------------
const Q = { $q: true }
const WHO = { userId: 9, institutionId: 7, schemaName: 'setes_acme' }
const IAT = 1_793_000_000                        // 2026-10-26 07:33:20 UTC
const step = (fn: string, ...args: unknown[]): Step => ({ fn, args })
const rows = (...r: unknown[]): Answer => ({ rows: r })
const fail = (message: string, extra: { code?: string; errno?: number } = {}): Answer => ({ error: { message, ...extra } })
const VERBS = ['INSERIR', 'ALTERAR', 'EXCLUIR', 'IMPRIMIR', 'FATURAR', 'VISUALIZAR', 'CANCELAR', 'DESCONTO', 'TRANSMITIR', 'CATALOGAR',
  'CONFIGURAR', 'CONSULTAR']
const OFF_FORM = ['orders ', ' orders', 'Orders', 'ORDERS', 'orders\t', 'service_orders', 'orders-', '-orders', 'or ders']
const LIC = { institutionId: 7, schemaName: 'setes_acme' }

export const CASES: CaseIn[] = [
  // accessVerdict — access-a1.test.ts
  { name: 'accessVerdict: permitido numa leitura de vw_user_access, verbo pelo nome', script: [rows({ 1: 1 })],
    steps: [step('accessVerdict', Q, WHO, ['orders', 'service-orders'], 'CANCELAR')] },
  { name: 'accessVerdict: negado com alcance → no-privilege (2ª leitura: vw_user_reach)', script: [rows(), rows({ k: 'orders' })],
    steps: [step('accessVerdict', Q, WHO, ['orders'], 'FATURAR')] },
  { name: 'accessVerdict: negado sem alcance → not-contracted', script: [rows(), rows()],
    steps: [step('accessVerdict', Q, WHO, ['orders'], 'FATURAR')] },
  { name: 'accessVerdict: chave NÃO pedida na resposta do alcance não conta', script: [rows(), rows({ k: 'customers' })],
    steps: [step('accessVerdict', Q, WHO, ['orders'], 'FATURAR')] },
  { name: 'accessVerdict: sem chave ou verbo fora do vocabulário nega sem ir ao banco', script: [rows({ 1: 1 })],
    steps: [step('accessVerdict', Q, WHO, [], 'VISUALIZAR'), step('accessVerdict', Q, WHO, ['', ''], 'VISUALIZAR'),
      step('accessVerdict', Q, WHO, ['orders'], 'visualizar')] },
  { name: 'chave fora da forma canônica (D-PV42) nunca chega ao banco', script: [rows({ 1: 1 }, { k: 'orders' })],
    steps: OFF_FORM.flatMap(k => [step('accessVerdict', Q, WHO, [k], 'FATURAR'), step('reachableKeys', Q, WHO, [k]),
      step('grantedKeys', Q, WHO, [k], 'FATURAR')]) },
  { name: 'chave canônica junto da torta: só a canônica vai ao banco', script: [rows({ 1: 1 })],
    steps: [step('accessVerdict', Q, WHO, ['orders ', 'service-orders'], 'FATURAR')] },
  { name: 'chave repetida vai uma vez só', script: [rows({ 1: 1 })],
    steps: [step('accessVerdict', Q, WHO, ['orders', 'orders'], 'FATURAR')] },
  { name: 'accessVerdict: schema inválido lança antes de qualquer SQL', script: [rows({ 1: 1 })],
    steps: [step('accessVerdict', Q, { ...WHO, schemaName: 'setes_x`; DROP' }, ['orders'], 'FATURAR')] },
  { name: 'SEM cache (D-AU8): duas perguntas iguais = duas leituras; a revogação vale na hora',
    script: [rows({ 1: 1 }), rows(), rows()],
    steps: [step('accessVerdict', Q, WHO, ['orders'], 'FATURAR'), step('accessVerdict', Q, WHO, ['orders'], 'FATURAR')] },
  { name: 'SEM cache (D-AU8): a sessão lida de novo a cada pergunta', script: [rows({ profile: 'admin', vendor: 'N' }), rows()],
    steps: [step('sessionOf', Q, WHO, IAT), step('sessionOf', Q, WHO, IAT)] },

  // verbo pelo NOME (D-PV53)
  { name: 'verbo pelo nome: os 12 verbos do catálogo', script: VERBS.map(() => rows({ 1: 1 })),
    steps: VERBS.map(v => step('accessVerdict', Q, WHO, ['orders'], v)) },
  { name: 'verbo pelo nome: isPrivilegeName', script: [],
    steps: [...VERBS.map(v => step('isPrivilegeName', v)), step('isPrivilegeName', 'transmitir'), step('isPrivilegeName', 'TRANSMITIR '),
      step('isPrivilegeName', ' TRANSMITIR'), step('isPrivilegeName', 'NOVO_VERBO'), step('isPrivilegeName', ''), step('isPrivilegeName', 6),
      step('isPrivilegeName', null)] },
  { name: 'verbo fora do vocabulário (minúsculo, com espaço, novo) nega sem ir ao banco', script: [rows({ 1: 1 }, { k: 'orders' })],
    steps: ['faturar', 'FATURAR ', ' FATURAR', 'NOVO_VERBO'].flatMap(v => [step('accessVerdict', Q, WHO, ['orders'], v),
      step('grantedKeys', Q, WHO, ['orders'], v)]) },

  // reachableKeys / grantedKeys / accessRows — access-a1.test.ts
  { name: 'reachableKeys: na ordem pedida, sem repetir e só o que foi pedido',
    script: [rows({ k: 'order-returns' }, { k: 'orders' }, { k: 'customers' })],
    steps: [step('reachableKeys', Q, WHO, ['orders', 'service-orders', 'order-returns', 'orders'])] },
  { name: 'reachableKeys / grantedKeys: resposta que não é lista = nada', script: [{ value: 'x' }, { value: { k: 'orders' } }],
    steps: [step('reachableKeys', Q, WHO, ['orders']), step('grantedKeys', Q, WHO, ['orders'], 'FATURAR')] },
  { name: 'grantedKeys: o verbo concedido por ramo', script: [rows({ k: 'service-orders' })],
    steps: [step('grantedKeys', Q, WHO, ['orders', 'service-orders'], 'CONSULTAR')] },
  { name: 'accessRows: o menu; verbo fora do vocabulário fica fora',
    script: [rows({ interfaceId: 3, interfaceKey: 'orders', privilege: 'VISUALIZAR' }, { interfaceId: 3, interfaceKey: 'orders', privilege: 'NOVO_VERBO' })],
    steps: [step('accessRows', Q, WHO)] },
  { name: 'accessRows: os filtros (chave fora da forma, chave que não é texto, id em texto, resposta que não é lista)',
    script: [rows({ interfaceId: '4', interfaceKey: 'customers', privilege: 'ALTERAR' }, { interfaceId: 5, interfaceKey: 'Orders', privilege: 'VISUALIZAR' },
      { interfaceId: 6, interfaceKey: 'orders\t', privilege: 'VISUALIZAR' }, { interfaceId: 7, interfaceKey: 8, privilege: 'VISUALIZAR' },
      { interfaceId: 9, interfaceKey: 'service-orders', privilege: 'visualizar' }), { value: 'x' }],
    steps: [step('accessRows', Q, WHO), step('accessRows', Q, WHO)] },
  { name: 'accessRows: schema inválido lança antes do banco', script: [rows()],
    steps: [step('accessRows', Q, { ...WHO, schemaName: 'SETES_x' })] },

  // sessionOf / liveIdentity — D-UC9, D-AU3, D-EA7
  { name: 'sessionOf: vínculo vivo; schema do token e iat (D-EA7) na MESMA leitura', script: [rows({ profile: 'admin', vendor: 'N' })],
    steps: [step('sessionOf', Q, WHO, IAT)] },
  { name: 'sessionOf: os três perfis e a Setes (vendor S/N)',
    script: [rows({ profile: 'super', vendor: 'S' }), rows({ profile: 'admin', vendor: 'S' }), rows({ profile: 'user', vendor: 'N' }),
      rows({ profile: 'user', vendor: 'S' })],
    steps: [step('sessionOf', Q, WHO, IAT), step('sessionOf', Q, WHO, IAT), step('sessionOf', Q, WHO, IAT), step('sessionOf', Q, WHO, IAT)] },
  { name: 'sessionOf: sem linha, duas linhas, perfil fora do domínio, resposta que não é lista → null (falha fechada)',
    script: [rows(), rows({ profile: 'admin', vendor: 'N' }, { profile: 'user', vendor: 'N' }), rows({ profile: 'Admin', vendor: 'N' }),
      { value: 'x' }, { value: { profile: 'admin', vendor: 'N' } }],
    steps: [1, 2, 3, 4, 5].map(() => step('sessionOf', Q, WHO, IAT)) },
  { name: 'D-EA7: o iat vira o literal DATETIME UTC', script: [],
    steps: [step('iatAsUtcDatetime', IAT), step('iatAsUtcDatetime', 1), step('iatAsUtcDatetime', 0), step('iatAsUtcDatetime', 1.5)] },
  { name: 'D-EA7: iat inválido lança antes do banco (nunca vira 503)', script: [rows({ profile: 'user', vendor: 'N' })],
    steps: [0, -5, 1.5, { $num: 'NaN' }, { $num: 'MAX_SAFE+2' }, { $num: 'Infinity' }, '1793000000']
      .map(bad => step('sessionOf', Q, WHO, bad)) },
  { name: 'liveIdentity: o role do token é TROCADO pelo perfil vivo', script: [rows({ profile: 'user', vendor: 'N' })],
    steps: [step('liveIdentity', Q, { ...WHO, role: 'admin', extra: 'fica' }, IAT)] },
  { name: 'liveIdentity sem sessão → 401 SESSION_REVOKED', script: [rows(), rows({ profile: 'admin', vendor: 'N' }, { profile: 'user', vendor: 'N' })],
    steps: [step('liveIdentity', Q, { ...WHO, role: 'admin' }, IAT), step('liveIdentity', Q, { ...WHO, role: 'admin' }, IAT)] },

  // o 503 classificado (re-gate socrático da costura A1, L1)
  { name: 'banco fora na leitura da sessão → 503 SESSION_UNAVAILABLE; a causa vai ao log, não à mensagem',
    script: [fail('connect ECONNREFUSED 127.0.0.1:3306', { code: 'ECONNREFUSED' }), fail('connect ECONNREFUSED 127.0.0.1:3306', { code: 'ECONNREFUSED' }),
      fail('Lost connection', { errno: 2013 })],
    steps: [step('sessionOf', Q, WHO, IAT), step('liveIdentity', Q, { ...WHO, role: 'admin' }, IAT), step('sessionOf', Q, WHO, IAT)] },
  { name: 'iat inválido ou schema inválido NÃO viram 503', script: [fail('não devia chegar ao banco')],
    steps: [step('sessionOf', Q, WHO, 1.5), step('sessionOf', Q, { ...WHO, schemaName: 'x`;' }, IAT),
      step('liveIdentity', Q, { ...WHO, schemaName: 'x`;', role: 'admin' }, IAT)] },

  // o 400 do schema (`assertSchema` do núcleo, `SCHEMA_RE = /^setes_[a-z0-9_]+$/`)
  { name: 'schema: setes_central aceito; SETES_x, vazio, auth_api_adv_x, setes- e nulo recusados antes do banco', script: [rows(), rows()],
    steps: ['setes_central', 'SETES_x', '', 'auth_api_adv_x', 'setes-acme', null].flatMap(s => [
      step('sessionOf', Q, { ...WHO, schemaName: s }, IAT), step('reachableKeys', Q, { ...WHO, schemaName: s }, ['orders'])]) },

  // licensedKeys — D-F240, D-F247
  { name: 'licensedKeys: sem usuário, estabelecimento vivo e do schema, na ordem pedida', script: [rows({ k: 'nfse' }, { k: 'customers' })],
    steps: [step('licensedKeys', Q, LIC, ['nfse', 'nfe', 'nfse'])] },
  { name: 'licensedKeys: estabelecimento sem linha (inativo ou schema trocado) → vazio', script: [rows()],
    steps: [step('licensedKeys', Q, LIC, ['nfse'])] },
  { name: 'licensedKeys: id 0, negativo, fracionário, texto lançam antes do banco; sem chave não vai ao banco', script: [rows({ k: 'nfse' })],
    steps: [...[0, -1, 1.5, '7'].map(id => step('licensedKeys', Q, { ...LIC, institutionId: id }, ['nfse'])),
      step('licensedKeys', Q, LIC, []), step('licensedKeys', Q, LIC, ['Nfse']), step('licensedKeys', Q, { ...LIC, schemaName: 'x' }, ['nfse'])] },
  { name: 'licensedKeys: resposta que não é lista = nada', script: [{ value: 'x' }],
    steps: [step('licensedKeys', Q, LIC, ['nfse'])] },

  // boot — assertSessionViewReadable
  { name: 'assertSessionViewReadable: lê as colunas da sessão com LIMIT 0', script: [rows()],
    steps: [step('assertSessionViewReadable', Q)] },
  { name: 'assertSessionViewReadable: ilegível diz o script e o GRANT (code, errno, nenhum)',
    script: [fail('SELECT command denied', { code: 'ER_TABLEACCESS_DENIED_ERROR' }), fail('denied', { errno: 1142 }), fail('sem código')],
    steps: [step('assertSessionViewReadable', Q), step('assertSessionViewReadable', Q), step('assertSessionViewReadable', Q)] },
]

// ---- a execução por pacote e a recusa --------------------------------------------------------------------------------------------
export interface PackageRun {
  package:      string
  sha256:       string
  moduleSha256: string
  typesSha256:  string
  surface:      unknown
  types:        { declarations: string[]; queryable: string }
  cases:        { name: string; out: unknown }[]
}

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')

/** A recusa (pura): o módulo e os tipos são o MESMO arquivo em todos os pacotes, e todos dão a MESMA saída. */
export function assertSameAcrossPackages(runs: PackageRun[]): void {
  if (runs.length === 0) throw new Error('nenhum pacote do núcleo')
  const [first, ...rest] = runs
  const out = (r: PackageRun) => JSON.stringify({ surface: r.surface, types: r.types, cases: r.cases })
  for (const r of rest) {
    if (r.moduleSha256 !== first.moduleSha256) throw new Error(`${MODULE} difere entre ${first.package} e ${r.package} (sha256)`)
    if (r.typesSha256 !== first.typesSha256) throw new Error(`${TYPES} difere entre ${first.package} e ${r.package} (sha256)`)
    if (out(r) !== out(first)) throw new Error(`saída diferente entre ${first.package} e ${r.package}`)
  }
}

async function runPackage(tgzPath: string, tmps: string[]): Promise<PackageRun> {
  const tgz = fs.readFileSync(tgzPath)
  const files = new Map(RUNTIME.map(f => [f, fileFromTgz(tgz, f)] as const))      // o módulo PRIMEIRO: a recusa cita esse arquivo
  const types = fileFromTgz(tgz, TYPES)
  const tx = fileFromTgz(tgz, TX_TYPES)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-api-access-vector-'))      // pasta PRÓPRIA do pacote
  tmps.push(tmp)
  for (const [f, body] of files) {
    const out = path.join(tmp, f.replace(/^package\//, ''))
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, body)
  }
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const access = require(path.join(tmp, 'dist', 'access.js'))                        // a superfície: o que `require('fiscal-api/access')` dá
  const cases: { name: string; out: unknown }[] = []
  for (const c of CASES) cases.push({ name: c.name, out: await runner.runCase(access, c) })
  return {
    package: path.basename(tgzPath),
    sha256: sha(tgz),
    moduleSha256: sha(files.get(MODULE)!),
    typesSha256: sha(types),
    surface: runner.surfaceOf(access),
    types: { declarations: exportedDeclarations(types.toString('utf8')), queryable: queryableOf(tx.toString('utf8')) },
    cases,
  }
}

async function main(): Promise<void> {
  const tgzPaths = process.argv.slice(2)
  if (tgzPaths.length === 0) throw new Error('uso: npx tsx scripts/make-access-library-vector.ts <tgz do núcleo> [<tgz> …]')
  const tmps: string[] = []
  try {
    const runs: PackageRun[] = []
    for (const p of tgzPaths) runs.push(await runPackage(p, tmps))
    assertSameAcrossPackages(runs)
    const [first] = runs
    const vector = {
      note: 'VETOR DO CONTRATO do auth-api/access (AUTH.E2.P9.T1; D-AU40, D-AU42). Saídas calculadas pelos pacotes do núcleo, nunca pelo '
        + 'código da auth-api; o erro pela FORMA, sem a classe. Gerado por scripts/make-access-library-vector.ts; não editar à mão.',
      source: {
        packages: runs.map(r => ({ package: r.package, sha256: r.sha256 })),
        module: MODULE, moduleSha256: first.moduleSha256,
        types: TYPES, typesSha256: first.typesSha256,
        queryable: TX_TYPES,
      },
      surface: first.surface,
      types: first.types,
      cases: CASES.map((c, i) => ({ ...c, out: first.cases[i].out })),
    }
    const out = path.resolve(__dirname, '..', 'contract', 'access-library-vector.json')
    fs.writeFileSync(out, JSON.stringify(vector, null, 2) + '\n')
    console.log(`vetor gravado: ${out} — ${vector.cases.length} casos, ${vector.types.declarations.length} declarações; `
      + `${runs.length} pacote(s), módulo ${first.moduleSha256}`)
  } finally {
    for (const t of tmps) fs.rmSync(t, { recursive: true, force: true })
  }
}

if (require.main === module) {
  main().catch((e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`)
    process.exitCode = 1
  })
}
