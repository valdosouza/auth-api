import fs from 'fs'
import path from 'path'
import { CENTRAL_READS, CENTRAL_WRITES } from '../login/central-readiness'

/**
 * Cerca "o CÓDIGO ⊂ a LISTA" do banco central (gate socrático do auth-api:AUTH.E2.P3, M2; molde D-AU12): lê o SQL de verdade dos arquivos e
 * confere que toda tabela e coluna de `setes_central` que ele cita está em `CENTRAL_READS` (e as colunas do SET em `CENTRAL_WRITES`) — a lista
 * que vira o GRANT por coluna (`ops/grants.sql` §2b, cercado por `central-grant-fence.test.ts`). Coluna nova no SQL fora da lista = vermelho
 * aqui, antes de virar 500 em produção. Convenção da casa que a cerca usa: palavra-chave SQL em MAIÚSCULAS, coluna em minúsculas.
 */
const ROOT = path.resolve(__dirname, '..', '..')
function sourcesCitingCentral(dir: string): string[] {
  const out: string[] = []
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`
    if (e.isDirectory()) { if (e.name !== '__tests__') out.push(...sourcesCitingCentral(rel)) }
    else if (rel.endsWith('.ts') && rel !== 'src/login/central-readiness.ts' && rel !== 'src/db/central.ts'
      && /central\(\)/.test(fs.readFileSync(path.join(ROOT, rel), 'utf8'))) out.push(rel)
  }
  return out
}
// re-gate socrático do P3 (L-b): todo arquivo do `src` que cita `central()` entra (fora a própria lista e o módulo do nome do banco)
const FILES = sourcesCitingCentral('src')
const CENTRAL_REF = /\$\{(?:central\(\)|C)\}\.([a-z_]+)/g

interface Use { file: string; table: string; column: string; kind: 'read' | 'insert' | 'update' }

/** Os template literals que citam o central (a crase escapada `\`` conta como parte do texto). */
function statements(src: string): string[] {
  // os comentários saem antes: crase em comentário (`uq_…`) desemparelharia os literais
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  return [...code.matchAll(/`((?:\\[\s\S]|[^`\\])*)`/g)].map(m => m[1].replace(/\\`/g, ''))
    .filter(t => /\$\{(?:central\(\)|C)\}\./.test(t))
}

const cols = (list: string) => list.split(',').map(c => c.replace(/`/g, '').trim()).filter(Boolean)

function usesOf(file: string): Use[] {
  const out: Use[] = []
  for (const raw of statements(fs.readFileSync(path.join(ROOT, file), 'utf8'))) {
    let sql = raw.replace(/'[^']*'/g, "''")
    const aliases = new Map<string, string>()   // alias → tabela central
    const tables: string[] = []
    for (const m of sql.matchAll(/\$\{(?:central\(\)|C)\}\.([a-z_][a-z0-9_]*)(?:\s+([a-z_][a-z0-9_]*))?/g)) {
      tables.push(m[1])
      if (m[2] && !['where', 'set', 'on'].includes(m[2])) aliases.set(m[2], m[1])
    }
    // auth-api:AUTH.E2.P4: o INSERT grava as colunas da sua lista. O `ON DUPLICATE KEY UPDATE` não é lido aqui: é PROIBIDO (AUTH.E3.P3,
    // `odkuIn` abaixo) — o MariaDB o recusa se a conta não tem UPDATE em todas as colunas que ele toca
    const ins = /\bINSERT\s+INTO\s+\$\{(?:central\(\)|C)\}\.([a-z_][a-z0-9_]*)\s*\(([^)]*)\)/.exec(sql)
    if (ins) {
      for (const c of cols(ins[2])) out.push({ file, table: ins[1], column: c, kind: 'insert' })
      sql = sql.replace(ins[0], ' ').replace(/\bVALUES\b[\s\S]*$/, ' ')
      continue
    }
    const setPart = /\bSET\b([\s\S]*?)\bWHERE\b/.exec(sql)?.[1] ?? ''
    const written = [...setPart.matchAll(/(?:^|,)\s*(?:[a-z_][a-z0-9_]*\.)?([a-z_][a-z0-9_]*)\s*=/g)].map(m => m[1])
    for (const c of written) out.push({ file, table: tables[0], column: c, kind: 'update' })
    const body = sql.replace(/\$\{[^}]*\}\.[a-z_][a-z0-9_]*/g, ' ').replace(/\$\{[^}]*\}/g, ' ').replace(setPart ? /\bSET\b[\s\S]*?\bWHERE\b/ : /$^/, ' WHERE ')
    if (aliases.size) {
      for (const m of body.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/g)) {
        const t = aliases.get(m[1])
        if (t) out.push({ file, table: t, column: m[2], kind: 'read' })
      }
    } else {
      const t = tables[0]
      const lowercase = [...body.matchAll(/\b[A-Za-z_][A-Za-z0-9_]*\b/g)].map(m => m[0]).filter(w => /^[a-z_][a-z0-9_]*$/.test(w))
      for (const w of lowercase) out.push({ file, table: t, column: w, kind: 'read' })
      for (const m of setPart.matchAll(/=\s*[^,]*?\b([a-z_][a-z0-9_]*)\b/g)) out.push({ file, table: t, column: m[1], kind: 'read' })
    }
  }
  return out
}

const uses = FILES.flatMap(usesOf)

/**
 * auth-api:AUTH.E3.P3 (PM-35): os SQL centrais do texto que usam `ON DUPLICATE KEY UPDATE`. Proibido: o `auth_api` tem UPDATE por coluna
 * (`ops/grants.sql`) e o MariaDB recusou o upsert do par tela × privilégio com 1143 em `tb_interface_id`, coluna sem UPDATE (o 500 do
 * `POST /v1/interfaces`, 2026-12-25). A cerca modelava o upsert como UPDATE só das colunas do SET, e isso passava no verde.
 */
const odkuIn = (src: string) => statements(src).filter(t => /\bON\s+DUPLICATE\s+KEY\b/i.test(t))

describe('cerca: o SQL do código ⊂ a lista do banco central', () => {
  it('a cerca acha o SQL central de cada arquivo que cita central() (nenhum SQL central fora de template literal)', () => {
    expect(FILES.sort()).toEqual(['src/access/session.ts', 'src/field-config/field-config.repository.ts', 'src/interface-config/index.ts',
      'src/license/license.ts', 'src/link/invite.ts', 'src/link/link.repository.ts', 'src/list/support.ts', 'src/login/auth.repository.ts', 'src/login/super-password-reset.ts', 'src/registry/interfaces.ts',
      'src/registry/privileges.ts', 'src/registry/registry-catalog.ts', 'src/registry/registry.repository.ts', 'src/user-privilege/user-privilege.ts', 'src/users/users.repository.ts'])
    for (const f of FILES) expect(uses.some(u => u.file === f)).toBe(true)
    expect(new Set(uses.map(u => u.table)).size).toBeGreaterThanOrEqual(4)
  })
  it('toda tabela central citada está na lista', () => {
    const listed = new Set([...Object.keys(CENTRAL_READS), ...Object.keys(CENTRAL_WRITES)])
    const outside = [...new Set(uses.map(u => u.table))].filter(t => !listed.has(t))
    expect(outside).toEqual([])
  })
  it('toda coluna central LIDA está em CENTRAL_READS', () => {
    const outside = uses.filter(u => u.kind === 'read' && !(CENTRAL_READS[u.table] ?? []).includes(u.column))
      .map(u => `${u.file}: ${u.table}.${u.column}`)
    expect([...new Set(outside)]).toEqual([])
  })
  it('toda coluna central ESCRITA está em CENTRAL_WRITES (INSERT e UPDATE separados)', () => {
    const outside = uses.filter(u => u.kind !== 'read' && !(CENTRAL_WRITES[u.table]?.[u.kind] ?? []).includes(u.column))
      .map(u => `${u.file}: ${u.kind} ${u.table}.${u.column}`)
    expect([...new Set(outside)]).toEqual([])
    expect(uses.some(u => u.kind === 'update' && u.table === 'tb_institution_has_user' && u.column === 'accepted_at')).toBe(true)
    expect(uses.some(u => u.kind === 'insert' && u.table === 'tb_interface_has_privilege' && u.column === 'tb_privilege_id')).toBe(true)
  })
  it('toda coluna de CENTRAL_WRITES é escrita por algum SQL (a lista não sobra)', () => {
    const missing = Object.entries(CENTRAL_WRITES).flatMap(([t, w]) => (['insert', 'update'] as const)
      .flatMap(k => w[k].filter(c => !uses.some(u => u.kind === k && u.table === t && u.column === c)).map(c => `${k} ${t}.${c}`)))
    expect(missing).toEqual([])
  })
  it('nenhum SQL central cita a senha antiga', () => {
    expect(uses.filter(u => /^(password|activation_key|password_author_role)$/.test(u.column) && u.table === 'tb_user')).toEqual([])
  })
  it('AUTH.E3.P3: nenhum SQL central usa ON DUPLICATE KEY UPDATE (o GRANT é por coluna e o MariaDB recusa o upsert com 1143)', () => {
    expect(FILES.filter(f => odkuIn(fs.readFileSync(path.join(ROOT, f), 'utf8')).length > 0)).toEqual([])
  })
  it('AUTH.E3.P3, a cerca morde: o INSERT … ON DUPLICATE do código antigo (texto plantado) é achado', () => {
    const planted = [
      'const q = `INSERT INTO ${C}.tb_interface_has_privilege',
      "  (tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted) VALUES (?, ?, 'S', NOW(), NOW(), 'N')",
      "  ON DUPLICATE KEY UPDATE active = 'S', deleted = 'N', updated_at = NOW()`",
    ].join('\n')
    expect(odkuIn(planted)).toHaveLength(1)
  })
  it('AUTH.E3.P3, a cerca não acusa o que não é upsert: o UPDATE e o INSERT puro (texto plantado) passam', () => {
    const planted = [
      "const a = `UPDATE ${C}.tb_interface_has_privilege SET active = 'S', deleted = 'N', updated_at = NOW() WHERE tb_interface_id = ?`",
      "const b = `INSERT INTO ${C}.tb_interface_has_privilege (tb_interface_id, tb_privilege_id) VALUES (?, ?)`",
    ].join('\n')
    expect(odkuIn(planted)).toEqual([])
  })
})
