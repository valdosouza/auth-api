/// <reference types="jest" />
// auth-api:AUTH.E3.P1.T4 (a A3, D-AU13; PM-31; ficha `projetos/auth-api/SUBJECT/AUTH/ficha-auth-e3-p1-copia-antiga-da-senha.md` §5 e
// §6 mudança 1): CERCA de texto — nenhum código do setes-api, do núcleo `fiscal-api` ou das APIs fiscais lê o DADO nem grava as quatro
// colunas da cópia antiga da senha em `setes_central.tb_user`: `password`, `activation_key`, `password_set_at`, `password_author_role`.
// Só LÊ as irmãs (D-GP55). Rodar: `npm run test:fence` (aponte SETES_API_DIR, NFE_API_DIR e NFSE_API_DIR; sem a irmã, reprova).
//
// Onde ela olha:
//   - setes-api: o `src` de produção (fora `src/__tests__/`, `src/test-setup/` e `src/migrations/sql/`, o DDL versionado), o SQL de
//     `scripts/` que nomeia o `setes_central` (as provas em banco descartável trocam o nome do central), `ops/` e `setup.sql` — um recorte
//     MAIOR que o da cerca de lá (`setes-api src/__tests__/auth-e7-p3-credential-fence.test.ts`, que lê só o `src` e o `scripts/`);
//   - nfe-api e nfse-api: o `src` de produção (fora `src/__tests__/` e `src/test-setup/`), `scripts/` e `ops/`;
//   - o núcleo `fiscal-api`: NÃO pelo `src` (molde D-F228), mas pelo pacote que cada consumidor commita em `vendor/fiscal-api-*.tgz`,
//     lido em memória — é o que o `npm ci` do deploy instala.
// O que ela prova, em cada comando SQL desses lugares:
//   (L) nenhum cita `tb_user` junto com o nome inteiro de uma das quatro colunas;
//   (G) nenhum grava em `tb_user` uma das quatro colunas.
// "Comando SQL": nos `.ts`/`.js`, o literal entre crases ou aspas com verbo SQL (o molde de lá: sem os comentários do código e sem o regex
// que procura o texto de um SQL no fonte); nos `.sql`, o texto inteiro sem `--` nem `/* */`, partido por `;`
// (molde `src/__tests__/central-grant-fence.test.ts:14-15`).
// Exceções NOMEADAS (o texto exato, só naquele arquivo do setes-api, uma vez — pelo texto, não pela linha):
//   - o INSERT do ator com as três colunas da senha NULL (`src/shared/user/index.ts`, D-AU25/D-AU33): (L) e (G);
//   - a sonda de boot `assertPasswordAuthorSchema` (`src/shared/user/invite.ts`), que lê a ESTRUTURA de `password_author_role` com
//     `LIMIT 0` e nenhuma linha (PM-31): só (L).
// Limite: a cerca só vê texto SQL. Um gravador que monta as colunas a partir das chaves de um objeto (o `inserirEmBlocos` de
// `nfse-api scripts/carga/semear.ts`, que hoje grava `tb_user` sem as colunas da senha) passa sem ser visto; o dado é conferido pelo
// `it` ao vivo `src/__tests__/legacy-password-empty.live.test.ts`. O setes-sync e o repositório `sql` ficam fora (D-AU13; o achado da
// semente MD5 está no DEPLOY.E1.P2.T3 da árvore).
//
// Os textos SQL de exemplo deste arquivo são montados por concatenação: a cerca `src/__tests__/password-set-at-d-ea7.test.ts` lê
// `src/fence/` como produção e reprovaria um literal inteiro que grava a senha no `tb_user`.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { gunzipSync, gzipSync } from 'zlib'
import { requireSibling } from '../test-setup/registry-fence'

const ROOT = path.resolve(__dirname, '..', '..')
const BT = String.fromCharCode(96) // a crase, sem crase no fonte (a cerca D-EA7 conta crases como literal)

export const LEGACY_COLUMNS = ['password', 'activation_key', 'password_set_at', 'password_author_role'] as const

const C = 'setes_central.'
const U = 'tb_user'
/** A exceção (L)+(G): o ator nasce sem senha — o texto exato de `ACTOR_INSERT` da cerca do setes-api. */
export const ACTOR_INSERT_FILE = 'src/shared/user/index.ts'
export const ACTOR_INSERT = 'INSERT INTO ' + C + U + ' (id, ' + 'password, password_set_at, password_author_role, active, created_at, updated_at) '
  + "VALUES (?, NULL, NULL, NULL, 'S', NOW(), NOW())"
/** A exceção (L): a sonda de boot lê a estrutura da coluna, nenhuma linha (PM-31). */
export const METADATA_PROBE_FILE = 'src/shared/user/invite.ts'
export const METADATA_PROBE = 'SELECT password_author_role FROM ' + C + U + ' LIMIT 0'

// ─── O texto SQL ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Comentários do código fora (o de bloco numa fronteira e o `//` depois de espaço ou no começo da linha); linhas mantidas. */
export function withoutComments(text: string): string {
  return text
    .replace(/(^|[\s;{}(),])\/\*[\s\S]*?\*\//g, (m, lead: string) => lead + m.slice(lead.length).replace(/[^\n]/g, ''))
    .replace(/(^|\s)\/\/.*$/gm, '$1')
}

const SEARCH_REGEX = new RegExp('\\/' + BT + '[^' + BT + '\\n]*' + BT + '\\/[dgimsuy]*', 'g')
const LITERAL = new RegExp(BT + '(?:\\\\[\\s\\S]|[^' + BT + '\\\\])*' + BT + "|'(?:\\\\.|[^'\\\\\\n])*'|\"(?:\\\\.|[^\"\\\\\\n])*\"", 'g')

/** Os literais do código (crase, aspas simples e duplas), sem o regex que procura SQL no fonte, com os espaços normalizados. */
export function literalsOf(code: string): string[] {
  return [...withoutComments(code).replace(SEARCH_REGEX, '').matchAll(LITERAL)]
    .map(m => m[0].slice(1, -1).replace(/\s+/g, ' ').trim())
}

/** Os comandos de um `.sql`: sem `--` nem `/* *\/`, partido por `;`, com os espaços normalizados. */
export function statementsOf(sql: string): string[] {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, '').split(';')
    .map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

const SQL_VERB = /\b(SELECT|INSERT|REPLACE|UPDATE|DELETE)\b/i
const word = (w: string) => new RegExp('\\b' + w + '\\b', 'i')
const TB_USER = /\btb_user\b(?!_)/i
const IDENT = '[' + BT + '\\w.${}]*'
const UPDATE_SET = new RegExp('\\bUPDATE\\b[\\s\\S]*?\\btb_user\\b(?!_)[\\s\\S]*?\\bSET\\b([\\s\\S]*)$', 'i')
const INSERT_COLS = new RegExp('\\b(?:INSERT|REPLACE)\\s+(?:IGNORE\\s+)?INTO\\s+' + IDENT + '\\btb_user\\b(?!_)' + BT + '?\\s*\\(([^)]*)\\)', 'i')

/** O que um comando SQL fere: (L) a leitura, (G) a gravação. Vazio = nada. Sem verbo SQL não é comando (a prosa, a mensagem de erro). */
export function legacyProblems(sql: string): string[] {
  if (!SQL_VERB.test(sql)) return []
  const out: string[] = []
  const update = UPDATE_SET.exec(sql)
  const insert = INSERT_COLS.exec(sql)
  if (LEGACY_COLUMNS.some(c => (update && word(c).test(update[1])) || (insert && word(c).test(insert[1])))) out.push('(G)')
  if (TB_USER.test(sql) && LEGACY_COLUMNS.some(c => word(c).test(sql))) out.push('(L)')
  return out
}

// ─── A varredura ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Site = { repo: string; file: string; sql: string; problems: string[] }
export type Scope = { repo: string; root: string; src: string[]; skip: string[]; scripts: string[]; onlyCentralIn: string[]; files: string[] }

const CODE_EXT = /\.(ts|js|mjs|cjs)$/
const SCANNED_EXT = /\.(ts|js|mjs|cjs|sql)$/

function walk(root: string, dir: string, skip: string[]): string[] {
  const abs = path.join(root, dir)
  if (!fs.existsSync(abs)) return []
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap(e => {
    const rel = (dir ? dir + '/' : '') + e.name
    if (e.isDirectory()) return skip.includes(rel) || e.name === 'node_modules' ? [] : walk(root, rel, skip)
    return SCANNED_EXT.test(e.name) ? [rel] : []
  })
}

/** Os comandos de um arquivo (código ou `.sql`). */
export function commandsOf(file: string, text: string): string[] {
  return file.endsWith('.sql') ? statementsOf(text) : literalsOf(text)
}

/** Os arquivos de uma irmã, pelo recorte. */
export function scopeFiles(s: Scope): string[] {
  const out = new Set<string>()
  for (const d of [...s.src, ...s.scripts]) for (const f of walk(s.root, d, s.skip)) out.add(f)
  for (const f of s.files) if (fs.existsSync(path.join(s.root, f))) out.add(f)
  return [...out].sort()
}

/** Varre uma irmã: cada comando SQL com o que ele fere. */
export function scanScope(s: Scope): Site[] {
  const sites: Site[] = []
  for (const file of scopeFiles(s)) {
    const onlyCentral = s.onlyCentralIn.some(d => file.startsWith(d + '/'))
    for (const sql of commandsOf(file, fs.readFileSync(path.join(s.root, file), 'utf8'))) {
      if (onlyCentral && !/\bsetes_central\b/.test(sql)) continue
      sites.push({ repo: s.repo, file, sql, problems: legacyProblems(sql) })
    }
  }
  return sites
}

/** Os arquivos de um `.tgz` do `npm pack` (ustar), EM MEMÓRIA — molde `src/__tests__/pack-release.test.ts` `extractTgz`, sem gravar. */
export function readTgz(tgz: Buffer): Map<string, string> {
  const tar = gunzipSync(tgz)
  const out = new Map<string, string>()
  let off = 0
  while (off + 512 <= tar.length) {
    const h = tar.subarray(off, off + 512)
    const name = h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '')
    if (name === '') break
    const prefix = h.subarray(345, 500).toString('utf8').replace(/\0.*$/s, '')
    const size = parseInt(h.subarray(124, 136).toString('utf8').replace(/\0.*$/s, '').trim() || '0', 8)
    const type = String.fromCharCode(h[156] || 48)
    const full = prefix ? prefix + '/' + name : name
    if (type === '0' || type === '\0') out.set(full.replace(/^package\//, ''), tar.subarray(off + 512, off + 512 + size).toString('utf8'))
    off += 512 + Math.ceil(size / 512) * 512
  }
  return out
}

/** Varre o pacote do núcleo commitado num consumidor: os `.js` do `.tgz`. */
export function scanTgz(repo: string, label: string, tgz: Buffer): Site[] {
  const sites: Site[] = []
  for (const [file, text] of readTgz(tgz)) {
    if (!CODE_EXT.test(file)) continue
    for (const sql of literalsOf(text)) sites.push({ repo, file: label + '!' + file, sql, problems: legacyProblems(sql) })
  }
  return sites
}

const isActorInsert = (s: Site) => s.repo === 'setes-api' && s.file === ACTOR_INSERT_FILE && s.sql === ACTOR_INSERT
const isMetadataProbe = (s: Site) => s.repo === 'setes-api' && s.file === METADATA_PROBE_FILE && s.sql === METADATA_PROBE

/** O que sobra depois das exceções nomeadas: a sonda só é liberada na (L). */
export function offenders(sites: Site[]): Site[] {
  return sites.map(s => {
    if (isActorInsert(s)) return { ...s, problems: [] }
    if (isMetadataProbe(s)) return { ...s, problems: s.problems.filter(p => p !== '(L)') }
    return s
  }).filter(s => s.problems.length)
}

// ─── As irmãs ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function scopes(dirs: { setes: string; nfe: string; nfse: string }): Scope[] {
  return [
    { repo: 'setes-api', root: dirs.setes, src: ['src'], skip: ['src/__tests__', 'src/test-setup', 'src/migrations/sql'],
      scripts: ['scripts', 'ops'], onlyCentralIn: ['scripts'], files: ['setup.sql'] },
    { repo: 'nfe-api', root: dirs.nfe, src: ['src'], skip: ['src/__tests__', 'src/test-setup'], scripts: ['scripts', 'ops'],
      onlyCentralIn: [], files: [] },
    { repo: 'nfse-api', root: dirs.nfse, src: ['src'], skip: ['src/__tests__', 'src/test-setup'], scripts: ['scripts', 'ops'],
      onlyCentralIn: [], files: [] },
  ]
}

const head = (dir: string) => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim() } catch { return '?' } }
const coreTgzs = (root: string) => fs.existsSync(path.join(root, 'vendor'))
  ? fs.readdirSync(path.join(root, 'vendor')).filter(f => /^fiscal-api-.*\.tgz$/.test(f)).sort() : []

let SCOPES: Scope[] = []
let SITES: Site[] = []
let TGZ_SITES: Site[] = []
let WHERE = ''

beforeAll(() => {
  const dirs = {
    setes: requireSibling(ROOT, 'setes-api', 'src/gateway/router.ts'),
    nfe: requireSibling(ROOT, 'nfe-api', 'ops/grants.sql'),
    nfse: requireSibling(ROOT, 'nfse-api', 'ops/grants.sql'),
  }
  SCOPES = scopes(dirs)
  SITES = SCOPES.flatMap(scanScope)
  TGZ_SITES = SCOPES.flatMap(s => coreTgzs(s.root).map(t => scanTgz(s.repo, 'vendor/' + t, fs.readFileSync(path.join(s.root, 'vendor', t))))).flat()
  WHERE = SCOPES.map(s => s.repo + ' ' + head(s.root) + ' [' + coreTgzs(s.root).join(', ') + ']').join(' · ')
})

const show = (s: Site) => s.repo + ' ' + s.file + ' ' + s.problems.join('') + ' — ' + s.sql.slice(0, 160)

describe('AUTH.E3.P1.T4 — cerca: ninguém lê nem grava a cópia antiga da senha em setes_central.tb_user', () => {
  it('a varredura cobre o recorte de cada irmã e o pacote do núcleo em cada consumidor', () => {
    const files = (repo: string) => scopeFiles(SCOPES.find(s => s.repo === repo)!)
    expect(files('setes-api')).toEqual(expect.arrayContaining(['src/server.ts', ACTOR_INSERT_FILE, METADATA_PROBE_FILE, 'ops/grants.sql', 'setup.sql']))
    expect(files('setes-api').filter(f => /^src\/(__tests__|test-setup|migrations\/sql)\//.test(f))).toEqual([])
    expect(files('nfse-api')).toEqual(expect.arrayContaining(['ops/grants.sql', 'scripts/carga/semear.ts']))
    expect(files('nfe-api')).toEqual(expect.arrayContaining(['ops/grants.sql']))
    for (const r of ['nfe-api', 'nfse-api']) expect(files(r).filter(f => /^src\/(__tests__|test-setup)\//.test(f))).toEqual([])
    for (const s of SCOPES) expect([s.repo, coreTgzs(s.root).length]).toEqual([s.repo, 1])
    expect(TGZ_SITES.length).toBeGreaterThan(0)
  })

  it('as exceções nomeadas existem e são únicas (cerca que não acha nada não cerca)', () => {
    const actor = SITES.filter(isActorInsert)
    expect([WHERE, actor.length]).toEqual([WHERE, 1])
    expect(actor[0].problems).toEqual(['(G)', '(L)'])
    const probe = SITES.filter(isMetadataProbe)
    expect([WHERE, probe.length]).toEqual([WHERE, 1])
    expect(probe[0].problems).toEqual(['(L)'])
  })

  it('nenhum comando SQL das irmãs nem do núcleo lê o dado ou grava as quatro colunas — fora as exceções nomeadas', () => {
    expect([WHERE, offenders([...SITES, ...TGZ_SITES]).map(show)]).toEqual([WHERE, []])
  })

  it('as regras mordem as formas (texto plantado)', () => {
    const bites: Array<[string, string]> = [
      ['UPDATE ' + C + U + ' SET ' + 'password = ? WHERE id = ?', '(G)'],
      ['UPDATE ' + C + U + ' SET ' + 'password_set_at = NULL WHERE id = ?', '(G)'],
      ['UPDATE ' + BT + 'setes_central' + BT + '.' + BT + U + BT + ' SET activation_key = NULL WHERE id = ?', '(G)'],
      ['INSERT INTO ' + C + U + ' (id, ' + 'password_author_role) VALUES (?, ?)', '(G)'],
      ['SELECT u.' + 'password FROM ' + C + U + ' u', '(L)'],
      ['SELECT id FROM ' + C + U + ' WHERE activation_key IS NOT NULL', '(L)'],
      ['SELECT password_set_at FROM ' + C + U + ' WHERE id = ?', '(L)'],
      ['SELECT ' + 'password_author_role FROM ' + C + U + ' WHERE id = ?', '(L)'],
    ]
    for (const [sql, rule] of bites) expect([sql, legacyProblems(sql)]).toEqual([sql, expect.arrayContaining([rule])])
  })

  it('o resto não é cópia antiga (sem falso positivo): outras colunas, a view, as tabelas vizinhas, a prosa', () => {
    const fine = [
      'SELECT id, active FROM ' + C + U + " WHERE id = ? AND deleted = 'N'",
      'SELECT password_set_at FROM ' + C + 'vw_user_link WHERE tb_user_id = ?',
      'INSERT INTO ' + C + 'tb_user_has_preference (tb_user_id, k, v) VALUES (?, ?, ?)',
      'SELECT tb_user_id FROM ' + C + 'tb_user_password_reset',
      'setes_central.tb_user sem a coluna password_author_role — aplique o script',
    ]
    for (const sql of fine) expect([sql, legacyProblems(sql)]).toEqual([sql, []])
  })

  it('a exceção com UM caractere trocado já não é exceção', () => {
    const actor: Site = { repo: 'setes-api', file: ACTOR_INSERT_FILE, sql: ACTOR_INSERT.replace("'S'", "'N'"), problems: [] }
    actor.problems = legacyProblems(actor.sql)
    expect(offenders([actor]).map(s => s.problems)).toEqual([['(G)', '(L)']])
    const probe: Site = { repo: 'setes-api', file: METADATA_PROBE_FILE, sql: METADATA_PROBE.replace('LIMIT 0', 'LIMIT 1'), problems: [] }
    probe.problems = legacyProblems(probe.sql)
    expect(offenders([probe]).map(s => s.problems)).toEqual([['(L)']])
    const elsewhere: Site = { repo: 'setes-api', file: 'src/outro.ts', sql: ACTOR_INSERT, problems: legacyProblems(ACTOR_INSERT) }
    expect(offenders([elsewhere])).toHaveLength(1)
  })

  describe('a varredura morde numa irmã falsa (cópia temporária com texto plantado)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-api-legacy-fence-'))
    afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))
    const put = (rel: string, text: string) => {
      const f = path.join(tmp, rel)
      fs.mkdirSync(path.dirname(f), { recursive: true })
      fs.writeFileSync(f, text)
    }
    const read = 'SELECT u.' + 'password FROM ' + C + U + ' u'
    const write = 'UPDATE ' + C + U + ' SET ' + 'activation_key = ?'

    it('src, scripts (com e sem o central), ops com e sem comentário', () => {
      put('src/a.ts', 'export const q = ' + BT + read + BT + '\n// ' + BT + write + BT + ' (comentário não conta)\n')
      put('src/__tests__/t.ts', 'const q = ' + BT + read + BT + '\n')
      put('scripts/com.ts', 'const q = ' + BT + write + BT + '\n')
      put('scripts/sem.ts', 'const q = ' + BT + 'SELECT u.' + 'password FROM tb_user u' + BT + '\n')
      put('src/b.ts', 'export const q = ' + BT + 'UPDATE ' + C + U + ' SET ' + 'password_set_at = NULL' + BT + '\n')
      put('src/c.ts', 'export const q = "INSERT INTO ' + C + U + ' (id, ' + 'password_author_role) VALUES (?, ?)"\n')
      put('ops/vivo.sql', 'SELECT 1;\nSELECT ' + 'password FROM ' + C + U + ';\n')
      put('ops/morto.sql', '-- ' + BT + read + BT + ' tem de ser NEGADO\nSELECT 1;\n')
      const scope: Scope = { repo: 'falsa', root: tmp, src: ['src'], skip: ['src/__tests__'], scripts: ['scripts', 'ops'],
        onlyCentralIn: ['scripts'], files: [] }
      const found = offenders(scanScope(scope)).map(s => s.file + ' ' + s.problems.join(''))
      expect(found.sort()).toEqual(['ops/vivo.sql (L)', 'scripts/com.ts (G)(L)', 'src/a.ts (L)', 'src/b.ts (G)(L)', 'src/c.ts (G)(L)'].sort())
    })

    it('o pacote do núcleo: um .js dentro de um .tgz montado em memória', () => {
      const tgz = makeTgz({ 'package/package.json': '{"name":"fiscal-api"}', 'package/dist/x.js': 'exports.q = "' + write + '";\n' })
      expect(offenders(scanTgz('falsa', 'vendor/fiscal-api-0.0.0.tgz', tgz)).map(s => s.file + ' ' + s.problems.join('')))
        .toEqual(['vendor/fiscal-api-0.0.0.tgz!dist/x.js (G)(L)'])
    })
  })
})

/** Um `.tgz` ustar em memória (sem o `tar` do PATH: o GNU do Git Bash lê `C:\…` como host, o bsdtar não tem `--force-local`). */
export function makeTgz(files: Record<string, string>): Buffer {
  const blocks: Buffer[] = []
  for (const [name, text] of Object.entries(files)) {
    const body = Buffer.from(text, 'utf8')
    const h = Buffer.alloc(512, 0)
    h.write(name, 0, 100, 'utf8')
    h.write('0000644\0', 100, 8, 'ascii')
    h.write('0000000\0', 108, 8, 'ascii')
    h.write('0000000\0', 116, 8, 'ascii')
    h.write(body.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii')
    h.write('00000000000\0', 136, 12, 'ascii')
    h.write('        ', 148, 8, 'ascii')
    h.write('0', 156, 1, 'ascii')
    h.write('ustar\0', 257, 6, 'ascii')
    h.write('00', 263, 2, 'ascii')
    let sum = 0
    for (const b of h) sum += b
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
    blocks.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512, 0))
  }
  blocks.push(Buffer.alloc(1024, 0))
  return gzipSync(Buffer.concat(blocks))
}
