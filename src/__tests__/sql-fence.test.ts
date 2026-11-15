import fs from 'fs'
import path from 'path'
import { MIGRATIONS_DIR } from '../db/migrations'

/**
 * Cerca das migrations do banco `auth_api` (AUTH.E2.P1.T2): vale para todo arquivo, de hoje e futuro.
 *  - nenhum objeto `setes_*` nem referência a outro banco (PADROES_BANCO §11.1 — sem FK entre bancos);
 *  - nada de `sql_mode` nem `INSERT IGNORE` (o executor é estrito — D-NE173);
 *  - nada de desligar CHECK ou FK na sessão (D-F122).
 * A cerca lê o SQL SEM comentários (o cabeçalho pode citar as regras).
 */
const ROOT = path.resolve(__dirname, '..', '..')

function sqlFiles(): { file: string; code: string }[] {
  return fs.readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).map(f => ({
    file: f,
    code: fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8').replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, ''),
  }))
}

describe('cerca das migrations do auth_api', () => {
  const files = sqlFiles()
  it('há migrations', () => expect(files.length).toBeGreaterThan(0))
  it.each(files.map(f => [f.file, f.code]))('%s: nada de setes_*, outro banco, sql_mode, INSERT IGNORE ou CHECK/FK desligado', (_f, code) => {
    expect(code).not.toMatch(/setes_/i)
    expect(code).not.toMatch(/fiscal_api/i)
    expect(code).not.toMatch(/REFERENCES\s+`?[a-z0-9_]+`?\s*\.\s*`?[a-z0-9_]+/i)   // REFERENCES outro_banco.tabela
    expect(code).not.toMatch(/\bUSE\s+/i)
    expect(code).not.toMatch(/sql_mode/i)
    expect(code).not.toMatch(/INSERT\s+IGNORE/i)
    expect(code).not.toMatch(/check_constraint_checks|foreign_key_checks/i)
  })
  it('só o ato liga a variável da sessão de re-sincronia (@auth_credential_resync)', () => {
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) { if (e.name !== '__tests__' && e.name !== 'node_modules') walk(p) }
        else if (/\.(ts|js)$/.test(p) && /auth_credential_resync/.test(fs.readFileSync(p, 'utf8'))) offenders.push(path.relative(ROOT, p).replace(/\\/g, '/'))
      }
    }
    walk(path.join(ROOT, 'src'))
    walk(path.join(ROOT, 'scripts'))
    expect(offenders.sort()).toEqual(['src/db/credential-schema.ts', 'src/migration/credentials.ts'])   // a sonda do boot prova que a conta da aplicação NÃO escapa
  })
  it('nenhum código do serviço cita sql_mode fora do módulo de sessão', () => {
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) { if (e.name !== '__tests__') walk(p) }
        else if (p.endsWith('.ts') && /sql_mode/i.test(fs.readFileSync(p, 'utf8'))) offenders.push(path.relative(ROOT, p).replace(/\\/g, '/'))
      }
    }
    walk(path.join(ROOT, 'src'))
    expect(offenders.sort()).toEqual(['src/db/migrations.ts', 'src/db/pool.ts', 'src/db/sql-mode.ts'])
  })
})
