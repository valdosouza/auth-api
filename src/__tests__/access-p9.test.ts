/// <reference types="jest" />
// auth-api:AUTH.E2.P9.T1, mudança 2 da ficha (`D:\Vault\projetos\auth-api\SUBJECT\AUTH\ficha-auth-e2-p9-access-na-auth-api.md` §5-§6): a
// biblioteca `fiscal-api/access` vira `auth-api/access` com o MESMO contrato (D-AU40), pela FORMA do erro (D-AU42).
//   (1) superfície: nomes e constantes em execução, e o texto de cada declaração exportada dos tipos = os do vetor;
//   (2) o VETOR `contract/access-library-vector.json` (gravado pelos pacotes 6.1.0, 6.3.0 e 5.3.0 do núcleo): caso a caso, as mesmas
//       chamadas ao banco, a mesma saída, o mesmo erro e o mesmo log, pelo executor comum `scripts/access-library-runner.cjs`;
//   (3) sem cache (D-AU8): a mesma pergunta duas vezes = duas leituras;
//   (4) a cerca: a peça só importa o envelope do erro; o envelope não importa nada;
//   (5) igualdade interna: a forma da chave e o vocabulário = os do registro da auth-api;
//   (6) o SQL da peça = a cópia citada dos leitores do núcleo (`fixtures/core-readers.ts`, a da prova viva do P5);
//   (7) as recusas do gerador.
import fs from 'fs'
import path from 'path'
import ts from 'typescript'
import * as access from '../access'
import { INTERFACE_KEY_FORM, PRIVILEGE_ID } from '../registry/registry-guard'
import { CORE_READERS } from './fixtures/core-readers'
import {
  CASES, CaseIn, PackageRun, assertSameAcrossPackages, exportedDeclarations, queryableOf,
} from '../../scripts/make-access-library-vector'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const runner = require('../../scripts/access-library-runner.cjs') as {
  runCase: (access: unknown, input: CaseIn) => Promise<{ calls: { sql: string; params: unknown }[]; results: unknown[]; log: unknown[] }>
  surfaceOf: (access: unknown) => unknown
}
// eslint-disable-next-line @typescript-eslint/no-var-requires
const VECTOR = require('../../contract/access-library-vector.json') as {
  source: { packages: { package: string; sha256: string }[]; module: string; moduleSha256: string; types: string; typesSha256: string }
  surface: unknown
  types: { declarations: string[]; queryable: string }
  cases: (CaseIn & { out: unknown })[]
}

const SRC = path.resolve(__dirname, '..')
const ENTRY = path.join(SRC, 'access.ts')
const PIECE = path.join(SRC, 'access', 'access.ts')
const ERRORS = path.join(SRC, 'http', 'errors.ts')
const norm = (f: string): string => path.resolve(f).replace(/\\/g, '/')

describe('(1) superfície — a mesma do núcleo, em execução e nos tipos', () => {
  it('o vetor é o dos três pacotes que os consumidores usam hoje, com um módulo só, e os casos são os do gerador', () => {
    expect(VECTOR.source.packages.map(p => p.package)).toEqual(['fiscal-api-6.1.0.tgz', 'fiscal-api-6.3.0.tgz', 'fiscal-api-5.3.0.tgz'])
    expect(VECTOR.source.module).toBe('package/dist/access/access.js')
    expect(VECTOR.source.moduleSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(VECTOR.cases.map(({ out: _out, ...c }) => c)).toEqual(JSON.parse(JSON.stringify(CASES)))
  })

  it('nomes exportados, PRIVILEGE_NAMES, ACCESS_VIEWS e INTERFACE_KEY_FORM = os do vetor', () => {
    expect(runner.surfaceOf(access)).toEqual(VECTOR.surface)
  })

  it('o texto de cada declaração exportada do access.d.ts emitido da peça, e a Queryable local, = os do vetor', () => {
    const outDir = path.join(SRC, '__p9_types__')
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, lib: ['lib.es2020.d.ts'], types: ['node'], strict: true,
      esModuleInterop: true, skipLibCheck: true, declaration: true, emitDeclarationOnly: true, rootDir: SRC, outDir,
    }
    const program = ts.createProgram([ENTRY], options)
    expect(ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, ' '))).toEqual([])
    const emitted = new Map<string, string>()
    program.emit(undefined, (f, text) => { emitted.set(norm(f), text) }, undefined, true)       // em memória: nada vai ao disco
    const dts = emitted.get(norm(path.join(outDir, 'access', 'access.d.ts')))
    expect(dts).toBeDefined()
    expect(exportedDeclarations(dts!)).toEqual(VECTOR.types.declarations)
    expect(queryableOf(dts!)).toBe(VECTOR.types.queryable)
    const surface = ts.createSourceFile('access.d.ts', emitted.get(norm(path.join(outDir, 'access.d.ts')))!, ts.ScriptTarget.Latest, true)
    expect(ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed }).printFile(surface))
      .toBe("export * from './access/access';\n")
  }, 60_000)
})

describe('(2) o vetor caso a caso — mesmas chamadas, mesma saída, mesmo erro (pela forma), mesmo log', () => {
  it.each(VECTOR.cases.map(c => [c.name, c] as const))('%s', async (_name, c) => {
    expect(await runner.runCase(access, c)).toEqual(c.out)
  })
})

describe('(3) SEM cache (D-AU8)', () => {
  it('duas perguntas iguais = duas leituras: o veredito e a sessão vão ao banco a cada vez', async () => {
    const Q = { $q: true }
    const WHO = { userId: 9, institutionId: 7, schemaName: 'setes_acme' }
    const verdict = await runner.runCase(access, { name: 'v', script: [{ rows: [{ 1: 1 }] }, { rows: [{ 1: 1 }] }],
      steps: [{ fn: 'accessVerdict', args: [Q, WHO, ['orders'], 'FATURAR'] }, { fn: 'accessVerdict', args: [Q, WHO, ['orders'], 'FATURAR'] }] })
    expect(verdict.calls.filter(c => /vw_user_access/.test(c.sql))).toHaveLength(2)
    const session = await runner.runCase(access, { name: 's', script: [{ rows: [{ profile: 'user', vendor: 'N' }] }, { rows: [] }],
      steps: [{ fn: 'sessionOf', args: [Q, WHO, 1_793_000_000] }, { fn: 'sessionOf', args: [Q, WHO, 1_793_000_000] }] })
    expect(session.calls.filter(c => /vw_user_link/.test(c.sql))).toHaveLength(2)
    expect(session.results).toEqual([{ kind: 'return', value: { ...WHO, profile: 'user', vendor: false } }, { kind: 'return', value: null }])
  })
})

// ---- (4) a cerca --------------------------------------------------------------------------------------------------------------------
/** O que cada arquivo pode importar: a superfície só a peça; a peça só o envelope do erro; o envelope (vai no pacote junto) nada. */
const ALLOWED: ReadonlyMap<string, readonly string[]> = new Map([
  [norm(ENTRY), ['./access/access']],
  [norm(PIECE), ['../http/errors']],
  [norm(ERRORS), []],
])

/** Todo uso de módulo do fonte: import/export (inclusive `import type`), `import x = require()`, `require()`/`import()` e `typeof import()`. */
function moduleUses(file: string, text: string): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const out: string[] = []
  const fixed = (n: ts.Node | undefined): string => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : '<dinâmico>')
  const visit = (n: ts.Node): void => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) out.push(`import ${fixed(n.moduleSpecifier)}`)
    else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) out.push(`require ${fixed(n.moduleReference.expression)}`)
    else if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require'))) {
      out.push(`require ${fixed(n.arguments[0])}`)
    } else if (ts.isImportTypeNode(n)) out.push(`require ${ts.isLiteralTypeNode(n.argument) ? fixed(n.argument.literal) : '<dinâmico>'}`)
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

/** As violações da cerca sobre o fonte dado (o de hoje ou um sintético, no autoteste). */
function fenceViolations(files: ReadonlyMap<string, string>): string[] {
  const out: string[] = []
  for (const [file, text] of files) {
    const allowed = ALLOWED.get(norm(file)) ?? []
    for (const use of moduleUses(file, text)) {
      const [kind, spec] = use.split(' ')
      if (kind === 'require') out.push(`${path.basename(file)}: carga dinâmica (${spec})`)
      else if (!allowed.includes(spec)) out.push(`${path.basename(file)}: import fora do permitido (${spec})`)
    }
  }
  return out
}

const realFiles = (): Map<string, string> => new Map([ENTRY, PIECE, ERRORS].map(f => [f, fs.readFileSync(f, 'utf8')] as [string, string]))

describe('(4) a cerca da peça', () => {
  it('a de hoje passa: a superfície só re-exporta a peça, a peça só importa o envelope do erro, o envelope não importa nada', () => {
    expect(fenceViolations(realFiles())).toEqual([])
    expect(moduleUses(PIECE, fs.readFileSync(PIECE, 'utf8'))).toEqual(['import ../http/errors'])
  })

  it('autoteste: banco na peça, import no envelope, tipo de pacote e carga dinâmica são recusados (só em memória)', () => {
    const attack = (file: string, extra: string): string[] => {
      const files = realFiles()
      files.set(file, `${extra}\n${files.get(file)}`)
      return fenceViolations(files)
    }
    expect(attack(PIECE, "import { getPool } from '../db/connection'")).toEqual(['access.ts: import fora do permitido (../db/connection)'])
    expect(attack(ERRORS, "import { logger } from '../log'")).toEqual(['errors.ts: import fora do permitido (../log)'])
    expect(attack(PIECE, "import type { Pool } from 'mysql2/promise'")).toEqual(['access.ts: import fora do permitido (mysql2/promise)'])
    expect(attack(PIECE, "const m = require('../db/connection')")).toEqual(['access.ts: carga dinâmica (../db/connection)'])
    expect(attack(PIECE, "const n = 'x'; void import(n)")).toEqual(['access.ts: carga dinâmica (<dinâmico>)'])
    expect(attack(ENTRY, "export * from './access/session'")).toEqual(['access.ts: import fora do permitido (./access/session)'])
  })
})

describe('(5) igualdade interna com o registro da auth-api', () => {
  it('INTERFACE_KEY_FORM = o de registry-guard.ts; PRIVILEGE_NAMES = as chaves de PRIVILEGE_ID na ordem dos ids', () => {
    expect([access.INTERFACE_KEY_FORM.source, access.INTERFACE_KEY_FORM.flags]).toEqual([INTERFACE_KEY_FORM.source, INTERFACE_KEY_FORM.flags])
    expect([...access.PRIVILEGE_NAMES]).toEqual(Object.entries(PRIVILEGE_ID).sort((a, b) => a[1] - b[1]).map(([n]) => n))
  })
})

describe('(6) o SQL da peça = a cópia citada dos leitores do núcleo (a da prova viva do P5)', () => {
  const Q = { $q: true }
  const WHO = { userId: 9, institutionId: 7, schemaName: 'setes_acme' }
  const CALLS: [keyof typeof CORE_READERS, string, unknown[]][] = [
    ['sessionOf', 'sessionOf', [Q, WHO, 1_793_000_000]],
    ['accessVerdict', 'accessVerdict', [Q, WHO, ['orders'], 'FATURAR']],
    ['reachableKeys', 'reachableKeys', [Q, WHO, ['orders']]],
    ['licensedKeys', 'licensedKeys', [Q, { institutionId: 7, schemaName: 'setes_acme' }, ['nfse']]],
    ['grantedKeys', 'grantedKeys', [Q, WHO, ['orders'], 'FATURAR']],
    ['accessRows', 'accessRows', [Q, WHO]],
  ]
  it.each(CALLS)('%s', async (reader, fn, args) => {
    const out = await runner.runCase(access, { name: reader, script: [{ rows: [{ 1: 1 }] }], steps: [{ fn, args }] })
    const expected = CORE_READERS[reader].split('__CENTRAL__').join('setes_central').split('__S__').join('setes_acme')
      .replace(/\s+/g, ' ').trim()
    expect(out.calls[0].sql).toBe(expected)
  })
})

describe('(7) as recusas do gerador (assertSameAcrossPackages)', () => {
  const base: PackageRun = {
    package: 'a.tgz', sha256: 'p', moduleSha256: 'm', typesSha256: 't', surface: { keys: [] }, types: { declarations: ['d'], queryable: 'q' },
    cases: [{ name: 'c', out: { results: [1] } }],
  }
  it('o mesmo módulo, os mesmos tipos e a mesma saída passam', () => {
    expect(() => assertSameAcrossPackages([base, { ...base, package: 'b.tgz', sha256: 'outro' }])).not.toThrow()
  })
  it('módulo diferente, tipos diferentes, saída diferente ou nenhum pacote: recusa', () => {
    expect(() => assertSameAcrossPackages([base, { ...base, package: 'b.tgz', moduleSha256: 'n' }]))
      .toThrow('package/dist/access/access.js difere entre a.tgz e b.tgz (sha256)')
    expect(() => assertSameAcrossPackages([base, { ...base, package: 'b.tgz', typesSha256: 'u' }]))
      .toThrow('package/dist/access/access.d.ts difere entre a.tgz e b.tgz (sha256)')
    expect(() => assertSameAcrossPackages([base, { ...base, package: 'b.tgz', cases: [{ name: 'c', out: { results: [2] } }] }]))
      .toThrow('saída diferente entre a.tgz e b.tgz')
    expect(() => assertSameAcrossPackages([base, { ...base, package: 'b.tgz', types: { declarations: ['d'], queryable: 'outra' } }]))
      .toThrow('saída diferente entre a.tgz e b.tgz')
    expect(() => assertSameAcrossPackages([])).toThrow('nenhum pacote do núcleo')
  })
})
