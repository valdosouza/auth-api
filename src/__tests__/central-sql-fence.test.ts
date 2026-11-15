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

interface Use { file: string; table: string; column: string; kind: 'read' | 'write' }

function statements(src: string): string[] {
  return [...src.matchAll(/`([^`]*\$\{(?:central\(\)|C)\}\.[^`]*)`/g)].map(m => m[1])
}

function usesOf(file: string): Use[] {
  const out: Use[] = []
  for (const raw of statements(fs.readFileSync(path.join(ROOT, file), 'utf8'))) {
    const sql = raw.replace(/'[^']*'/g, "''")
    const aliases = new Map<string, string>()   // alias → tabela central
    const tables: string[] = []
    for (const m of sql.matchAll(/\$\{(?:central\(\)|C)\}\.([a-z_]+)(?:\s+([a-z_]+))?/g)) {
      tables.push(m[1])
      if (m[2] && !['where', 'set', 'on'].includes(m[2])) aliases.set(m[2], m[1])
    }
    const setPart = /\bSET\b([\s\S]*?)\bWHERE\b/.exec(sql)?.[1] ?? ''
    const written = [...setPart.matchAll(/(?:^|,)\s*(?:[a-z_]+\.)?([a-z_]+)\s*=/g)].map(m => m[1])
    for (const c of written) out.push({ file, table: tables[0], column: c, kind: 'write' })
    const body = sql.replace(/\$\{[^}]*\}\.[a-z_]+/g, ' ').replace(/\$\{[^}]*\}/g, ' ').replace(setPart ? /\bSET\b[\s\S]*?\bWHERE\b/ : /$^/, ' WHERE ')
    if (aliases.size) {
      for (const m of body.matchAll(/\b([a-z_]+)\.([a-z_]+)\b/g)) {
        const t = aliases.get(m[1])
        if (t) out.push({ file, table: t, column: m[2], kind: 'read' })
      }
      // o que o SET lê (GREATEST(…, invited_at …)) num UPDATE com alias — não há hoje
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

describe('cerca: o SQL do código ⊂ a lista do banco central', () => {
  it('a cerca acha o SQL central de cada arquivo que cita central() (nenhum SQL central fora de template literal)', () => {
    expect(FILES.sort()).toEqual(['src/access/session.ts', 'src/login/auth.repository.ts', 'src/login/super-password-reset.ts'])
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
  it('toda coluna central ESCRITA está em CENTRAL_WRITES', () => {
    const outside = uses.filter(u => u.kind === 'write' && !(CENTRAL_WRITES[u.table] ?? []).includes(u.column))
      .map(u => `${u.file}: ${u.table}.${u.column}`)
    expect([...new Set(outside)]).toEqual([])
    expect(uses.some(u => u.kind === 'write' && u.table === 'tb_institution_has_user' && u.column === 'accepted_at')).toBe(true)
  })
  it('nenhum SQL central cita a senha antiga', () => {
    expect(uses.filter(u => /^(password|activation_key|password_author_role)$/.test(u.column) && u.table === 'tb_user')).toEqual([])
  })
})
