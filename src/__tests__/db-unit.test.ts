import fs from 'fs'
import path from 'path'
import { listMigrationFiles, splitStatements, assertAppliedMatchFiles, MIGRATIONS_DIR } from '../db/migrations'
import {
  STRICT_SESSION_SQL, assertSqlModeOfHouse, assertServerSqlModeClean, forbiddenSqlModesIn, sqlModeIsStrict,
} from 'setes-db/session'

describe('executor de migrations — arquivos (PADROES_BANCO §11.14)', () => {
  it('ordena e lê versão e nome', () => {
    expect(listMigrationFiles('x', ['002_b.sql', '001_a.sql', 'LEIA.md'])).toEqual([
      { version: '001', name: 'a', file: '001_a.sql' }, { version: '002', name: 'b', file: '002_b.sql' },
    ])
  })
  it('versão repetida falha alto', () => {
    expect(() => listMigrationFiles('x', ['001_a.sql', '001_b.sql'])).toThrow(/repetida/)
  })
  it('nome fora do padrão falha alto', () => {
    expect(() => listMigrationFiles('x', ['1_a.sql'])).toThrow(/padrão/)
    expect(() => listMigrationFiles('x', ['001_A-b.sql'])).toThrow(/padrão/)
  })
  it('pasta inexistente falha alto', () => {
    expect(() => listMigrationFiles(path.join(MIGRATIONS_DIR, 'nao-existe'))).toThrow(/inexistente/)
  })
  it('aplicada com outro nome ou desconhecida falha alto', () => {
    const files = [{ version: '001', name: 'a', file: '001_a.sql' }]
    expect(() => assertAppliedMatchFiles([{ version: '001', name: 'a' }], files)).not.toThrow()
    expect(() => assertAppliedMatchFiles([{ version: '001', name: 'b' }], files)).toThrow(/nome trocado/)
    expect(() => assertAppliedMatchFiles([{ version: '002', name: 'c' }], files)).toThrow(/à frente/)
  })
  it('corta comandos e ignora comentários', () => {
    expect(splitStatements('-- c;\nCREATE TABLE a (x INT);\n-- d\nINSERT INTO a VALUES (1);\n')).toEqual([
      'CREATE TABLE a (x INT)', 'INSERT INTO a VALUES (1)',
    ])
    const baseline = fs.readFileSync(path.join(MIGRATIONS_DIR, '001_auth_api_baseline.sql'), 'utf8')
    expect(splitStatements(baseline)).toEqual([])
  })
})

describe('modo da sessão (PADROES_BANCO §11.11 (e); D-NE172…D-NE175)', () => {
  it('estrito por item, não por pedaço', () => {
    expect(sqlModeIsStrict('NO_ZERO_DATE,STRICT_ALL_TABLES')).toBe(true)
    expect(sqlModeIsStrict('STRICT_TRANS_TABLES')).toBe(false)
  })
  it('acusa os proibidos', () => {
    expect(forbiddenSqlModesIn('ANSI_QUOTES,STRICT_ALL_TABLES,NO_BACKSLASH_ESCAPES')).toEqual(['NO_BACKSLASH_ESCAPES', 'ANSI_QUOTES'])
  })
  it('a casa recusa sem estrito e com proibido, numa mensagem só', () => {
    expect(() => assertSqlModeOfHouse('NO_BACKSLASH_ESCAPES', 'x')).toThrow(/STRICT_ALL_TABLES.*NO_BACKSLASH_ESCAPES/)
    expect(() => assertSqlModeOfHouse('STRICT_ALL_TABLES', 'x')).not.toThrow()
  })
  it('servidor com proibido no GLOBAL não sobe', () => {
    expect(() => assertServerSqlModeClean('ANSI_QUOTES', 'x')).toThrow(/ANSI_QUOTES/)
    expect(() => assertServerSqlModeClean('NO_ZERO_DATE', 'x')).not.toThrow()
  })
  it('o SET da sessão retira os proibidos e os combinados e soma o estrito', () => {
    for (const m of ['NO_BACKSLASH_ESCAPES', 'ANSI_QUOTES', 'ANSI', 'ORACLE']) expect(STRICT_SESSION_SQL).toContain(`',${m},'`)
    expect(STRICT_SESSION_SQL).toMatch(/'STRICT_ALL_TABLES'\)$/)
  })
})
