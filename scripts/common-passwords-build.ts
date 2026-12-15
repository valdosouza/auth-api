/**
 * A MONTAGEM da lista de senhas comuns — funções PURAS, sem leitura nem gravação (o teste as importa sem disparar o gerador). Molde
 * `scripts/migrate-credentials-args.ts`. Vindo de `setes-api/scripts/gerar-common-passwords.ts` @ cb52dbd (auth-api:AUTH.E2.P7.T12,
 * D-AU53): o gerador passa a morar na auth-api, dona da política de senha. Fontes: SecLists `Passwords/Common-Credentials/10k-most-common.txt`
 * (MIT, Daniel Miessler — D-EA36, SHA-256 fixo) + `data/common-passwords-br.txt` (escrita à mão). Filtro: minúsculas, 8 a 100 caracteres,
 * sem repetição, ordem de entrada preservada (SecLists primeiro).
 */
import { createHash } from 'crypto'
import { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH, commonListKey } from '../src/credential/password-policy'

export const SECLISTS_SHA256 = '68782d6a4a19a4768d5f15dd66bd534e7a33055cc755411e33f16d18c50fdcce'

export const USAGE = 'uso: npx tsx scripts/gerar-common-passwords.ts <10k-most-common.txt> <pasta do setes-app>'

/** O aviso da licença MIT do SecLists — vai INTEIRO nas duas cópias (a do app é distribuída no build web; gate socrático da Onda 3, LOW 7). */
export const MIT_NOTICE = [
  'Parte desta lista vem do SecLists, sob a licença MIT:',
  '',
  'MIT License',
  '',
  'Copyright (c) 2018 Daniel Miessler',
  '',
  'Permission is hereby granted, free of charge, to any person obtaining a copy',
  'of this software and associated documentation files (the "Software"), to deal',
  'in the Software without restriction, including without limitation the rights',
  'to use, copy, modify, merge, publish, distribute, sublicense, and/or sell',
  'copies of the Software, and to permit persons to whom the Software is',
  'furnished to do so, subject to the following conditions:',
  '',
  'The above copyright notice and this permission notice shall be included in all',
  'copies or substantial portions of the Software.',
  '',
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
  'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,',
  'FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE',
  'AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER',
  'LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,',
  'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE',
  'SOFTWARE.',
]

/**
 * Os argumentos do gerador: a fonte SecLists e a pasta do app, os DOIS obrigatórios. Sem a pasta, o gerador recusa — nunca cai em
 * `..\setes-app` (`gerar-common-passwords.ts:80` do setes-api), o que gravaria na cópia de trabalho do app (D-GP55).
 */
export function generatorArgs(argv: readonly string[]): { seclists: string; app: string } {
  const [seclists, app, ...rest] = argv
  if (!seclists || !app || rest.length > 0) throw new Error(USAGE)
  return { seclists, app }
}

/** A fonte SecLists é a fixada (o SHA-256 decide); outra é recusada antes de qualquer gravação. */
export function assertSeclistsSha256(raw: Buffer): void {
  const sha = createHash('sha256').update(raw).digest('hex')
  if (sha !== SECLISTS_SHA256) throw new Error(`SHA-256 do SecLists mudou (${sha}) — conferir a fonte e atualizar SECLISTS_SHA256 de propósito`)
}

function entries(text: string): string[] {
  return text.split(/\r?\n/).filter(l => l && !l.startsWith('#')).map(commonListKey)
}

/** As entradas da lista: SecLists e depois a lista br, na chave da comparação, 8 a 100 caracteres, sem repetição, na ordem de entrada. */
export function commonEntries(seclists: string, br: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const e of [...entries(seclists), ...entries(br)]) {
    if (e.length < PASSWORD_MIN_LENGTH || e.length > PASSWORD_MAX_LENGTH || e.trim().length === 0 || seen.has(e)) continue
    seen.add(e)
    out.push(e)
  }
  return out
}

/**
 * `data/common-passwords.txt`: o cabeçalho (fontes, licença, filtro e contagem) e uma entrada por linha, LF, com a linha final. O cabeçalho
 * nomeia a auth-api desde o 2º tempo da T12 (D-AU56); no 1º tempo ele era o do setes-api, e a regeração deu os mesmos bytes do HEAD.
 */
export function commonPasswordsTxt(out: readonly string[]): string {
  const header = [
    '# Senhas comuns — política de senha da auth-api (D-EA5/A-EA9/D-EA36). ARQUIVO GERADO por auth-api/scripts/gerar-common-passwords.ts — não editar.',
    `# Fontes: SecLists Passwords/Common-Credentials/10k-most-common.txt (SHA-256 ${SECLISTS_SHA256})`,
    '#         + data/common-passwords-br.txt (lista brasileira escrita à mão).',
    ...MIT_NOTICE.map(l => `# ${l}`.trimEnd()),
    `# Filtro: minúsculas, ${PASSWORD_MIN_LENGTH} a ${PASSWORD_MAX_LENGTH} caracteres, sem repetição. ${out.length} entradas.`,
  ]
  return [...header, ...out, ''].join('\n')
}

export function dartLiteral(s: string): string {
  if (!s.includes("'")) return `r'${s}'`
  if (!s.includes('"')) return `r"${s}"`
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$/g, '\\$')}'`
}

/** A cópia do app (`packages/setes_validators/lib/src/common_passwords.g.dart`): o mesmo conteúdo, num `Set<String>` do Dart. */
export function commonPasswordsDart(out: readonly string[]): string {
  return [
    '// ARQUIVO GERADO por auth-api/scripts/gerar-common-passwords.ts — não editar. Cópia da lista de senhas comuns da API',
    '// (auth-api/data/common-passwords.txt — D-EA5/A-EA9/D-EA36); o teste `password_policy_test.dart` confere entrada por entrada.',
    '//',
    ...MIT_NOTICE.map(l => `// ${l}`.trimEnd()),
    '// ignore_for_file: lines_longer_than_80_chars',
    '',
    'const Set<String> commonPasswords = {',
    ...out.map(e => `  ${dartLiteral(e)},`),
    '};',
    '',
  ].join('\n')
}
