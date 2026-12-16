/// <reference types="jest" />
// auth-api:AUTH.E2.P7.T12 (D-AU53, D-AU56), mudança 4 da ficha (`projetos/auth-api/SUBJECT/AUTH/ficha-auth-e2-p7-gates-passeio-publicacao.md`
// §6): o gerador da lista de senhas comuns mora na auth-api. A montagem (`scripts/common-passwords-build.ts`, pura) com entradas pequenas
// — minúsculas, 8 a 100 caracteres, sem repetição, o SecLists antes da lista br — e as recusas do gerador: a fonte com outro SHA-256 e a
// falta da pasta do app (nunca cai em `..\setes-app`), as duas antes de gravar qualquer arquivo.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawnSync } from 'child_process'
import {
  SECLISTS_SHA256, MIT_NOTICE, USAGE, generatorArgs, assertSeclistsSha256, commonEntries, commonPasswordsTxt, commonPasswordsDart, dartLiteral,
} from '../../scripts/common-passwords-build'

jest.setTimeout(120_000)

const ROOT = path.resolve(__dirname, '..', '..')
const LIST = path.join(ROOT, 'data', 'common-passwords.txt')

describe('a montagem', () => {
  it('minúsculas, 8 a 100 caracteres, sem repetição, o SecLists antes da br, comentário e linha vazia fora', () => {
    const seclists = ['#comentário', 'Password123', '12345', 'qwertyuiop', '', 'PASSWORD123', 'x'.repeat(100), 'y'.repeat(101), '        '].join('\r\n')
    const br = ['# lista br', 'flamengo123', 'qwertyuiop', 'SENHAFORTE'].join('\n')
    expect(commonEntries(seclists, br)).toEqual(['password123', 'qwertyuiop', 'x'.repeat(100), 'flamengo123', 'senhaforte'])
  })

  it('o arquivo: o cabeçalho com a fonte, a licença inteira e a contagem; uma entrada por linha; LF com a linha final', () => {
    const txt = commonPasswordsTxt(['password123', 'senhaforte'])
    const lines = txt.split('\n')
    expect(lines[0]).toBe('# Senhas comuns — política de senha da auth-api (D-EA5/A-EA9/D-EA36). ARQUIVO GERADO por '
      + 'auth-api/scripts/gerar-common-passwords.ts — não editar.')
    expect(lines[1]).toContain(SECLISTS_SHA256)
    for (const l of MIT_NOTICE) expect(lines).toContain(`# ${l}`.trimEnd())
    expect(lines.slice(-4)).toEqual(['# Filtro: minúsculas, 8 a 100 caracteres, sem repetição. 2 entradas.', 'password123', 'senhaforte', ''])
    expect(txt).not.toContain('\r')
  })

  it('a cópia do app: um Set<String> com as mesmas entradas, o literal certo para aspas', () => {
    expect([dartLiteral("abc'def"), dartLiteral('abc"def'), dartLiteral(`a'b"c$d\\e`), dartLiteral('plain')])
      .toEqual([`r"abc'def"`, `r'abc"def'`, `'a\\'b"c\\$d\\\\e'`, `r'plain'`])
    const dart = commonPasswordsDart(['password123'])
    expect(dart).toContain("const Set<String> commonPasswords = {\n  r'password123',\n};\n")
    expect(dart.split('\n').slice(0, 2)).toEqual([
      '// ARQUIVO GERADO por auth-api/scripts/gerar-common-passwords.ts — não editar. Cópia da lista de senhas comuns da API',
      '// (auth-api/data/common-passwords.txt — D-EA5/A-EA9/D-EA36); o teste `password_policy_test.dart` confere entrada por entrada.',
    ])
    for (const l of MIT_NOTICE) expect(dart).toContain(`// ${l}`.trimEnd())
  })
})

describe('as recusas do gerador', () => {
  it('os dois argumentos são obrigatórios (sem a pasta do app, recusa — nunca ..\\setes-app)', () => {
    expect(() => generatorArgs([])).toThrow(USAGE)
    expect(() => generatorArgs(['10k-most-common.txt'])).toThrow(USAGE)
    expect(() => generatorArgs(['10k-most-common.txt', 'app', 'sobra'])).toThrow(USAGE)
    expect(generatorArgs(['10k-most-common.txt', 'app'])).toEqual({ seclists: '10k-most-common.txt', app: 'app' })
  })

  it('a fonte com outro SHA-256 é recusada', () => {
    expect(() => assertSeclistsSha256(Buffer.from('123456\npassword\n'))).toThrow(/SHA-256 do SecLists mudou/)
  })

  it('pelo script: sem a pasta do app e com a fonte errada, sai com erro e não grava nada', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-api-common-gen-'))
    try {
      const fake = path.join(tmp, '10k-most-common.txt')
      fs.writeFileSync(fake, '123456\npassword\n')
      const app = path.join(tmp, 'app')
      fs.mkdirSync(path.join(app, 'packages', 'setes_validators', 'lib', 'src'), { recursive: true })
      const before = fs.readFileSync(LIST)
      const run = (...args: string[]) => spawnSync('npx', ['tsx', 'scripts/gerar-common-passwords.ts', ...args],
        { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32' })
      const noApp = run(fake)
      expect([noApp.status === 0, noApp.stderr.includes(USAGE)]).toEqual([false, true])
      const wrongSha = run(fake, app)
      expect([wrongSha.status === 0, /SHA-256 do SecLists mudou/.test(wrongSha.stderr)]).toEqual([false, true])
      // a pasta do app sem o pacote: recusa ANTES de ler a fonte (a mensagem é a da pasta, não a do SHA) — gate S15 do P7
      const empty = path.join(tmp, 'vazio')
      fs.mkdirSync(empty)
      const noPkg = run(fake, empty)
      expect([noPkg.status === 0, /setes-app não encontrado em .* — nada gravado/.test(noPkg.stderr), /SHA-256/.test(noPkg.stderr)]).toEqual([false, true, false])
      expect(fs.readdirSync(empty)).toEqual([])
      expect(fs.readFileSync(LIST).equals(before)).toBe(true)
      expect(fs.readdirSync(path.join(app, 'packages', 'setes_validators', 'lib', 'src'))).toEqual([])
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})
