/// <reference types="jest" />
// auth-api:AUTH.E2.P4.T5, mudança 1 da ficha (`projetos/auth-api/SUBJECT/AUTH/ficha-auth-e2-p4-escritores-de-acesso.md` §6):
//   (1) o PACOTE, sem `npm install` nem rede: `npm run build`; `npm pack --dry-run --json` lista só `package.json`, `README.md`,
//       `dist/fields.js`, `dist/fields.d.ts`, `dist/fields/*` e `node_modules/setes-db/**`; o `.tgz` extraído numa pasta temporária como
//       `node_modules/auth-api` responde o VETOR por `require('auth-api/fields')` e um `tsc` com `moduleResolution node10` acha os tipos;
//   (2) o `scripts/pack-release.mjs` num repositório FALSO sem dependências (molde `fiscal-api src/__tests__/pack-release.test.ts`): recusa
//       sem tag, com a cópia suja ou com a suíte falhando; não toca a pasta de onde roda (D-GP55: quem roda é a sessão do consumidor).
import fs from 'fs'
import os from 'os'
import path from 'path'
import ts from 'typescript'
import { execFileSync, spawnSync } from 'child_process'
import { gunzipSync } from 'zlib'

jest.setTimeout(300_000)

const ROOT = path.resolve(__dirname, '..', '..')
const SCRIPT = path.join(ROOT, 'scripts', 'pack-release.mjs')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-api-pack-test-'))
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()
// no Windows o `npm` é um .cmd: só abre com `shell` (os argumentos daqui não têm espaço nem símbolo do shell)
const npm = (cwd: string, ...a: string[]) =>
  execFileSync('npm', a, { cwd, encoding: 'utf8', shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] })

afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

/** Os arquivos de um `.tgz` do `npm pack` (ustar), sem ferramenta externa; grava cada um sob [dest] sem o prefixo `package/`. */
function extractTgz(tgz: Buffer, dest: string): string[] {
  const tar = gunzipSync(tgz)
  const names: string[] = []
  let off = 0
  while (off + 512 <= tar.length) {
    const h = tar.subarray(off, off + 512)
    const name = h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '')
    if (name === '') break
    const prefix = h.subarray(345, 500).toString('utf8').replace(/\0.*$/s, '')
    const size = parseInt(h.subarray(124, 136).toString('utf8').replace(/\0.*$/s, '').trim() || '0', 8)
    const type = String.fromCharCode(h[156] || 48)
    const full = prefix ? `${prefix}/${name}` : name
    if (type === '0' || type === '\0') {
      const rel = full.replace(/^package\//, '')
      if (rel.split('/').includes('..') || path.isAbsolute(rel)) throw new Error(`caminho fora do pacote: ${full}`)
      names.push(rel)
      const file = path.join(dest, rel)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, tar.subarray(off + 512, off + 512 + size))
    }
    off += 512 + Math.ceil(size / 512) * 512
  }
  return names
}

// auth-api:AUTH.E2.P5 (mudança 1): a 0.3.0 traz o 2º subpath, `./access-views` (o texto das views do veredito, D-AU35), com os validadores puros
// de nome que ele usa (`dist/db/central`, `config`, `tenant-schema`).
const DB_FILES = ['central', 'config', 'tenant-schema'].flatMap(m => [`dist/db/${m}.js`, `dist/db/${m}.d.ts`])

// auth-api:AUTH.E2.P6 (mudança 8): a 0.4.0 traz a declaração do registro (D-AU38) — o ÚNICO arquivo de `contract/` no pacote,
// `auth-api/registry-declaration.json` (o setes-api a lê no `AUTH.E7.P2.T7`).
const DECLARATION = 'contract/registry-declaration.json'
// auth-api:AUTH.E2.P10 (D-AU41, D-AU35): a 0.6.0 traz também o vetor das views, `auth-api/access-views-vector.json` (subpath pelo molde do
// da declaração) — o setes-api confere o `information_schema.VIEWS` de cada schema contra ele (`setes-api:AUTH.E7.P2.T6`).
const VIEWS_VECTOR = 'contract/access-views-vector.json'
// auth-api:AUTH.E2.P7 (mudança 9 da ficha): a 0.7.0 traz o vetor das views com a dona travada `auth_api_view_definer` como DEFINER das
// views do central (D-AU52) — a janela da A2.

// auth-api:AUTH.E2.P9 (mudança 4 da ficha `D:\Vault\projetos\auth-api\SUBJECT\AUTH\ficha-auth-e2-p9-access-na-auth-api.md`): a 0.5.0
// traz o 3º subpath, `./access` (a biblioteca que era `fiscal-api/access`, D-AU40), com o envelope do erro que ela usa — arquivo a arquivo,
// nunca a pasta `dist/access/` inteira (a cópia gêmea `dist/access/session.*` do serviço fica fora).
const ACCESS_FILES = ['dist/access.js', 'dist/access.d.ts', 'dist/access/access.js', 'dist/access/access.d.ts', 'dist/http/errors.js',
  'dist/http/errors.d.ts']
const RUNNER = path.join(ROOT, 'scripts', 'access-library-runner.cjs')
const LIBRARY_VECTOR = path.join(ROOT, 'contract', 'access-library-vector.json')

describe('T5/P5/P6/P9/P10/P7 — o pacote `auth-api-0.7.0.tgz` (os subpaths `./fields`, `./access-views` e `./access`, a declaração do registro, o vetor das views e o `setes-db` dentro)', () => {
  const ALLOWED = (f: string): boolean =>
    ['package.json', 'README.md', 'dist/fields.js', 'dist/fields.d.ts', 'dist/access-views.js', 'dist/access-views.d.ts', ...DB_FILES, ...ACCESS_FILES,
      DECLARATION, VIEWS_VECTOR].includes(f)
    || /^dist\/(fields|access-views)\/[^/]+$/.test(f) || f.startsWith('node_modules/setes-db/')
  let tgzFile = ''

  beforeAll(() => {
    npm(ROOT, 'run', 'build')
    const packDir = path.join(tmp, 'pack')
    fs.mkdirSync(packDir)
    npm(ROOT, 'pack', '--pack-destination', path.relative(ROOT, packDir).replace(/\\/g, '/'))
    tgzFile = path.join(packDir, 'auth-api-0.7.0.tgz')
  })

  it('`npm pack --dry-run --json` lista só o permitido: nada de `dist/test-setup`, servidor, `.env`, nem de `contract/` fora a declaração e o vetor das views', () => {
    const [res] = JSON.parse(npm(ROOT, 'pack', '--dry-run', '--json')) as { name: string; version: string; files: { path: string }[]; bundled: string[] }[]
    expect([res.name, res.version]).toEqual(['auth-api', '0.7.0'])
    const files = res.files.map(f => f.path.replace(/\\/g, '/'))
    expect(files.filter(f => !ALLOWED(f))).toEqual([])
    for (const must of ['package.json', 'README.md', 'dist/fields.js', 'dist/fields.d.ts', 'dist/fields/fields.js', 'dist/fields/fields.d.ts',
      'dist/access-views.js', 'dist/access-views.d.ts', 'dist/access-views/views.js', 'dist/access-views/text.js', ...DB_FILES, ...ACCESS_FILES,
      DECLARATION, VIEWS_VECTOR]) {
      expect([must, files.includes(must)]).toEqual([must, true])
    }
    expect(files.some(f => f.startsWith('node_modules/setes-db/'))).toBe(true)
    expect(res.bundled).toEqual(['setes-db'])
  })

  it('o `.tgz` extraído como `node_modules/auth-api` responde o VETOR por `require(\'auth-api/fields\')` e o da biblioteca por `require(\'auth-api/access\')`', () => {
    const consumer = path.join(tmp, 'consumidor')
    const names = extractTgz(fs.readFileSync(tgzFile), path.join(consumer, 'node_modules', 'auth-api'))
    expect(names.filter(f => !ALLOWED(f))).toEqual([])
    fs.writeFileSync(path.join(consumer, 'package.json'), '{"name":"consumidor","private":true}\n')
    const vectorFile = path.join(ROOT, 'contract', 'fields-vector.json')
    // um processo node NOVO na pasta do consumidor: o `require` é o do Node, sem o carregador do jest
    const probe = `(async () => {
      const v = require(${JSON.stringify(vectorFile)})
      const f = require('auth-api/fields')
      const out = {
        keys: Object.keys(f).sort(),
        message: f.CLIENT_REQUIRED_MESSAGE === v.clientRequiredMessage,
        resolve: v.resolve.filter(c => JSON.stringify(f.resolveFields(c.catalog, c.adjustment)) !== JSON.stringify(c.out)).map(c => c.name),
        missing: v.missing.filter(c => JSON.stringify(f.missingClientRequired(f.resolveFields(c.catalog, c.adjustment), c.values, c.payloadPaths, c.onlyFields))
          !== JSON.stringify(c.out)).map(c => c.name),
        camel: v.camel.filter(c => f.fieldNameToCamel(c.in) !== c.out).map(c => c.in),
        main: (() => { try { require('auth-api'); return 'carregou' } catch (e) { return e.code } })(),
        views: (() => {
          const av = require('auth-api/access-views')
          const w = require(${JSON.stringify(path.join(ROOT, 'contract', 'access-views-vector.json'))})
          const t = av.tenantViewStatements({ central: 'setes_central' })
          return t.length === w.tenant.length && t.every((sql, i) => sql === w.tenant[i].sql)
        })(),
        declaration: JSON.stringify(require('auth-api/registry-declaration.json')) ===
          JSON.stringify(require(${JSON.stringify(path.join(ROOT, DECLARATION))})),
        viewsVector: JSON.stringify(require('auth-api/access-views-vector.json')) ===
          JSON.stringify(require(${JSON.stringify(path.join(ROOT, VIEWS_VECTOR))})),
      }
      // auth-api:AUTH.E2.P9: o vetor da biblioteca, caso a caso, pelo executor comum (o log do 503 fica no resultado, não no stderr)
      const a = require('auth-api/access')
      const run = require(${JSON.stringify(RUNNER)})
      const lv = require(${JSON.stringify(LIBRARY_VECTOR)})
      const differ = []
      for (const c of lv.cases) if (JSON.stringify(await run.runCase(a, c)) !== JSON.stringify(c.out)) differ.push(c.name)
      out.access = { surface: JSON.stringify(run.surfaceOf(a)) === JSON.stringify(lv.surface), cases: lv.cases.length, differ }
      process.stdout.write(JSON.stringify(out))
    })()`
    const r = spawnSync(process.execPath, ['-e', probe], { cwd: consumer, encoding: 'utf8' })
    expect(r.stderr).toBe('')
    expect(JSON.parse(r.stdout)).toEqual({
      keys: ['CLIENT_REQUIRED_MESSAGE', 'fieldNameToCamel', 'missingClientRequired', 'resolveFields'],
      message: true, resolve: [], missing: [], camel: [],
      main: 'ERR_PACKAGE_PATH_NOT_EXPORTED', // `exports` sem "."
      views: true,                           // o `auth-api/access-views` do pacote dá o texto do vetor (o que o setes-api aplica)
      declaration: true,                     // `auth-api/registry-declaration.json` é o arquivo de contrato do repositório (D-AU38)
      viewsVector: true,                     // `auth-api/access-views-vector.json` é o vetor das views do repositório (D-AU35, D-AU41)
      access: { surface: true, cases: 36, differ: [] }, // `auth-api/access` do pacote dá o vetor do núcleo (D-AU40, D-AU42)
    })
  })

  it('um `tsc` com `moduleResolution node10` (o do setes-api, que ignora `exports`) acha os tipos pelo `typesVersions`', () => {
    const consumer = path.join(tmp, 'consumidor-ts')
    extractTgz(fs.readFileSync(tgzFile), path.join(consumer, 'node_modules', 'auth-api'))
    const entry = path.join(consumer, 'uso.ts')
    fs.writeFileSync(entry, [
      "import { resolveFields, missingClientRequired, CLIENT_REQUIRED_MESSAGE } from 'auth-api/fields'",
      "import type { ResolvedField, FieldPathError } from 'auth-api/fields'",
      "const r: ResolvedField[] = resolveFields([{ fieldName: 'a', tableName: null, kind: 'String', required: 'N' }], [])",
      'const e: FieldPathError[] = missingClientRequired(r, {})',
      'export const m: string = CLIENT_REQUIRED_MESSAGE + e.length',
      // auth-api:AUTH.E2.P9: os tipos de `auth-api/access` (o `Queryable` é estrutural: o pool de quem chama serve)
      "import { accessVerdict, PRIVILEGE_NAMES } from 'auth-api/access'",
      "import type { AccessWho, AccessVerdict } from 'auth-api/access'",
      "const who: AccessWho = { userId: 1, institutionId: 1, schemaName: 'setes_x' }",
      "export const v: Promise<AccessVerdict> = accessVerdict({ query: async () => [[], []] }, who, ['orders'], PRIVILEGE_NAMES[0])",
      // o tipo errado TEM de ser recusado: prova que os tipos vieram mesmo do pacote (e não `any`)
      '',
    ].join('\n'))
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, moduleResolution: ts.ModuleResolutionKind.Node10,
      strict: true, noEmit: true, types: [], skipLibCheck: false,
    }
    const diag = (file: string) => ts.getPreEmitDiagnostics(ts.createProgram([file], options))
      .map(d => ts.flattenDiagnosticMessageText(d.messageText, ' '))
    expect(diag(entry)).toEqual([])
    const wrong = path.join(consumer, 'errado.ts')
    fs.writeFileSync(wrong, "import { fieldNameToCamel } from 'auth-api/fields'\nexport const n: number = fieldNameToCamel('a_b')\n")
    expect(diag(wrong).some(m => /not assignable to type 'number'/.test(m))).toBe(true)
    const wrongAccess = path.join(consumer, 'errado-access.ts')
    fs.writeFileSync(wrongAccess, "import { iatAsUtcDatetime } from 'auth-api/access'\nexport const n: number = iatAsUtcDatetime(1)\n")
    expect(diag(wrongAccess).some(m => /not assignable to type 'number'/.test(m))).toBe(true)
  })

  it('a declaração do registro e o vetor das views se importam com `moduleResolution node10` + `resolveJsonModule` (o caminho do setes-api)', () => {
    const consumer = path.join(tmp, 'consumidor-decl')
    extractTgz(fs.readFileSync(tgzFile), path.join(consumer, 'node_modules', 'auth-api'))
    const entry = path.join(consumer, 'decl.ts')
    fs.writeFileSync(entry, [
      "import declaration from 'auth-api/registry-declaration.json'",
      'export const n: number = declaration.consumed.length + declaration.reserved.length + declaration.appRouteKeys.length',
      // auth-api:AUTH.E2.P10: o vetor das views pelo mesmo caminho
      "import viewsVector from 'auth-api/access-views-vector.json'",
      'export const v: number = viewsVector.tenant.length + viewsVector.central_additive.length + viewsVector.central_window.length',
      '',
    ].join('\n'))
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, moduleResolution: ts.ModuleResolutionKind.Node10,
      strict: true, noEmit: true, types: [], esModuleInterop: true, resolveJsonModule: true,
    }
    const diag = ts.getPreEmitDiagnostics(ts.createProgram([entry], options)).map(d => ts.flattenDiagnosticMessageText(d.messageText, ' '))
    expect(diag).toEqual([])
  })
})

/** Repositório "auth-api" mínimo, sem dependências, com a tag `v<version>`; `prepare` opcional (para sujar a cópia no `npm pack`). */
function fakeAuthApi(name: string, version: string, prepare?: string, test = 'node -e "0"'): string {
  const repo = path.join(tmp, name)
  fs.mkdirSync(path.join(repo, 'scripts'), { recursive: true })
  const pkg: Record<string, unknown> = { name: 'auth-api', version, private: true, files: ['index.js'] }
  pkg.scripts = prepare ? { test, build: 'node -e "0"', prepare } : { test, build: 'node -e "0"' }
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
  fs.writeFileSync(path.join(repo, 'package-lock.json'), JSON.stringify({
    name: 'auth-api', version, lockfileVersion: 3, requires: true, packages: { '': { name: 'auth-api', version } },
  }, null, 2) + '\n')
  fs.writeFileSync(path.join(repo, 'index.js'), 'module.exports = 1\n')
  fs.writeFileSync(path.join(repo, '.gitattributes'), '* text=auto eol=lf\n')
  fs.copyFileSync(SCRIPT, path.join(repo, 'scripts', 'pack-release.mjs'))
  git(repo, 'init', '-q')
  git(repo, 'config', 'user.email', 'teste@local')
  git(repo, 'config', 'user.name', 'teste')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'base')
  git(repo, 'tag', '-a', `v${version}`, '-m', 'teste')
  return repo
}

/** Roda o script do repositório falso a partir de [cwd] — por padrão, uma pasta de CONSUMIDOR, fora do repositório. */
const pack = (repo: string, tag: string, out: string, cwd = fs.mkdtempSync(path.join(tmp, 'consumidor-'))) =>
  spawnSync(process.execPath, [path.join(repo, 'scripts', 'pack-release.mjs'), tag, out], { cwd, encoding: 'utf8' })

/** O estado do repositório que o script não pode mudar: HEAD, status, worktrees e refs. */
const snapshot = (repo: string) => [git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain', '--ignored'),
  git(repo, 'worktree', 'list', '--porcelain'), git(repo, 'for-each-ref')]

describe('T5 — scripts/pack-release.mjs (repositório falso, sem rede)', () => {
  it('caminho feliz, rodado da pasta do CONSUMIDOR: grava o pacote com a integridade, não toca o repositório nem a pasta de onde roda', () => {
    const repo = fakeAuthApi('ok', '0.2.0')
    const before = snapshot(repo)
    const consumer = fs.mkdtempSync(path.join(tmp, 'consumidor-ok-'))
    const out = path.join(consumer, 'vendor')
    const r = pack(repo, 'v0.2.0', out, consumer)
    expect(r.status).toBe(0)
    const res = JSON.parse(r.stdout)
    expect(res.file).toBe(path.join(out, 'auth-api-0.2.0.tgz'))
    expect(res.commit).toBe(git(repo, 'rev-parse', 'v0.2.0^{commit}'))
    expect(res.integrity).toMatch(/^sha512-/)
    expect(fs.existsSync(res.file)).toBe(true)
    expect(fs.readdirSync(consumer)).toEqual(['vendor'])
    expect(snapshot(repo)).toEqual(before)
    // a 2ª execução recusa regravar (regra 17: número de pacote nunca reaproveitado)
    const again = pack(repo, 'v0.2.0', out, consumer)
    expect(again.status).toBe(1)
    expect(again.stderr).toMatch(/nunca é regravado/)
  })

  it('a pasta do repositório com alteração não muda o pacote: ele sai da cópia NOVA da tag, e a alteração fica onde estava', () => {
    const repo = fakeAuthApi('alterado', '0.2.0')
    fs.writeFileSync(path.join(repo, 'index.js'), 'module.exports = 2\n')
    const before = snapshot(repo)
    const out = path.join(tmp, 'saida-alterado')
    const r = pack(repo, 'v0.2.0', out)
    expect(r.status).toBe(0)
    const names = extractTgz(fs.readFileSync(path.join(out, 'auth-api-0.2.0.tgz')), path.join(tmp, 'x-alterado'))
    expect(names.sort()).toEqual(['index.js', 'package.json'])
    expect(fs.readFileSync(path.join(tmp, 'x-alterado', 'index.js'), 'utf8')).toBe('module.exports = 1\n')
    expect(snapshot(repo)).toEqual(before)
  })

  it('[M2] build que suja a cópia: RECUSA e não deixa pacote na saída (nem cria a pasta de saída)', () => {
    const repo = fakeAuthApi('sujo', '0.2.9', `node -e "require('fs').writeFileSync('lixo.txt','x')"`)
    const out = path.join(tmp, 'saida-suja')
    const r = pack(repo, 'v0.2.9', out)
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/sujou a cópia/)
    expect(fs.existsSync(out)).toBe(false)
  })

  it('suíte VERMELHA no commit da tag: recusa, nada empacotado, nada criado', () => {
    const repo = fakeAuthApi('vermelho', '0.2.0', undefined, 'node -e "process.exit(1)"')
    const out = path.join(tmp, 'saida-vermelha')
    const r = pack(repo, 'v0.2.0', out)
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/suíte da auth-api FALHOU/)
    expect(fs.existsSync(out)).toBe(false)
  })

  it('tag com versão divergente do package.json: recusa', () => {
    const repo = fakeAuthApi('divergente', '0.2.0')
    git(repo, 'tag', '-a', 'v0.2.1', '-m', 'tag com versão divergente')
    const r = pack(repo, 'v0.2.1', path.join(tmp, 'saida-divergente'))
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/versão 0\.2\.0/)
    expect(fs.existsSync(path.join(tmp, 'saida-divergente'))).toBe(false)
  })

  it('recusa sem tag, tag malformada e tag inexistente, antes de criar qualquer coisa', () => {
    const repo = fakeAuthApi('tags', '0.2.0')
    expect(pack(repo, '', path.join(tmp, 'x')).status).toBe(1)
    for (const tag of ['0.2.0', 'v0.2', 'v0.2.0-', 'v0.2.0-RC', 'v0.2.0 ', 'v0.2.0;calc', 'v0.2.0-ne3', 'v00.2.0', 'v0.2.0-ne3.0']) {
      expect([tag, pack(repo, tag, path.join(tmp, 'x')).status]).toEqual([tag, 1])
    }
    expect(pack(repo, 'v9.9.9', path.join(tmp, 'x')).stderr).toMatch(/não existe/)
    expect(fs.existsSync(path.join(tmp, 'x'))).toBe(false)
  })
})
