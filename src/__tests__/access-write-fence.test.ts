/// <reference types="jest" />
// auth-api:AUTH.E2.P4, mudança 2 da ficha (§5 "Cerca"; §6 mudança 2): a escrita de acesso só passa pelo FATO DA JANELA.
//   (1) todo arquivo do `src` com SQL que grava tabela de `CENTRAL_WRITES`, faz `CALL sp_*` ou grava `tb_user_credential` é um
//       REPOSITÓRIO DE ESCRITOR nomeado abaixo (ou um dos escritores da credencial do P3, nomeados FORA da cerca: dado da própria auth-api);
//   (2) o repositório de escritor não abre conexão nem transação (não importa o pool, não chama `getConnection`/`beginTransaction`): ele só
//       recebe a conexão de `withAccessWrite` — e quem abre transação no `src` é uma lista fechada;
//   (3) o aceite do convite no login (D-AU31) lê o fato com `readAccessWriteCutover` ANTES do UPDATE;
//   (4) nenhum código do serviço nem script grava `tb_access_write_cutover`, nem pelo nome qualificado (`` `banco`.tb_access_write_cutover ``):
//       só o ATO DA JANELA (`src/ops/window-act.ts`, a lista do ATO — AUTH.E2.P7.T10), a migration 003 e o ajudante da suíte que grava o
//       fato nos descartáveis (`src/test-setup/live-accounts.ts`, só `auth_api_adv*`).
// A lista do ATO é aceita nos itens (1), (2) e (4): o ato da janela grava o registro do central, o fato e chama o ato da credencial.
import fs from 'fs'
import path from 'path'
import { CENTRAL_WRITES } from '../login/central-readiness'

const ROOT = path.resolve(__dirname, '..', '..')
const walk = (dir: string): string[] => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(e => {
  const rel = `${dir}/${e.name}`
  if (e.isDirectory()) return e.name === '__tests__' || e.name === 'node_modules' ? [] : walk(rel)
  return rel.endsWith('.ts') || rel.endsWith('.mjs') ? [rel] : []
})
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
// o SQL sem comentários de linha (o cabeçalho pode citar as regras)
const code = (rel: string) => read(rel).replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, '')

const SRC = walk('src')
const SCRIPTS = walk('scripts')

/** Os repositórios de escritor de acesso: crescem a cada mudança da ficha (6 a 10). */
const WRITER_REPOSITORIES: readonly string[] = [
  'src/login/auth.repository.ts',          // o aceite do convite (D-AU31) — com a leitura do fato, item (3)
  'src/registry/registry.repository.ts',   // mudança 6: o registro (privilégios, interfaces e os pares)
  'src/link/link.repository.ts',           // mudança 9: o vínculo e o convite (central)
  'src/credential/credential.repository.ts',   // mudança 9: a credencial nascida pelo admin
  'src/tenant-write/tenant-write.repository.ts',   // mudança 7: as chamadas às procedures da D-AU26 (licença e concessão)
]

/** Escritores da credencial do P3, FORA da cerca (dado da própria auth-api — ficha §5): troca e recuperação, "minha senha", Super, ato. */
const P3_CREDENTIAL_WRITERS: readonly string[] = [
  'src/login/auth.repository.ts', 'src/login/auth.service.ts', 'src/login/super-password-reset.ts', 'src/migration/credentials.ts',
  'src/db/credential-schema.ts',          // a sonda do boot da 002: transação SEMPRE desfeita
]

/** O ATO DA JANELA (AUTH.E2.P7.T10): um arquivo só, aceito nos itens (1), (2) e (4). */
const WINDOW_ACT: readonly string[] = ['src/ops/window-act.ts']

/** O ajudante da suíte que grava o fato nos descartáveis (`auth_api_adv*`; recusa outro nome) — aceito só no item (4). */
const SUITE_FACT_WRITERS: readonly string[] = ['src/test-setup/live-accounts.ts']

/** Quem abre conexão/transação no `src`: o fato da janela e o login do P3 (que lê o fato pelo item (3)). */
const TRANSACTION_OPENERS: readonly string[] = [
  'src/access-write/with-access-write.ts', 'src/db/credential-schema.ts', 'src/login/auth.service.ts', 'src/login/super-password-reset.ts',
  'src/migration/credentials.ts', 'src/db/connection.ts',
]

const CENTRAL_WRITE_RE = new RegExp(
  `\\b(?:INSERT\\s+INTO|UPDATE|REPLACE\\s+INTO|DELETE\\s+FROM)\\s+\\$\\{(?:central\\(\\)|C)\\}\\.(?:${Object.keys(CENTRAL_WRITES).join('|')})\\b`)
const CALL_RE = /\bCALL\s+[`\w.${}()]*sp_\w+/
const CREDENTIAL_WRITE_RE = /\b(?:INSERT\s+INTO|UPDATE|REPLACE\s+INTO)\s+`?tb_user_credential`?\b/

describe('cerca da escrita de acesso (mudança 2)', () => {
  it('(1) SQL de escrita de acesso só em repositório de escritor nomeado', () => {
    const offenders = SRC.filter(f => {
      const c = code(f)
      if (WINDOW_ACT.includes(f)) return false
      if (CENTRAL_WRITE_RE.test(c) || CALL_RE.test(c)) return !WRITER_REPOSITORIES.includes(f)
      if (CREDENTIAL_WRITE_RE.test(c)) return !WRITER_REPOSITORIES.includes(f) && !P3_CREDENTIAL_WRITERS.includes(f)
      return false
    })
    expect(offenders).toEqual([])
    // a cerca acha o que existe: o aceite do convite é escrita central de acesso
    expect(CENTRAL_WRITE_RE.test(code('src/login/auth.repository.ts'))).toBe(true)
    expect(CENTRAL_WRITE_RE.test(code('src/registry/registry.repository.ts'))).toBe(true)
    expect(CALL_RE.test(code('src/tenant-write/tenant-write.repository.ts'))).toBe(true)
  })

  it('(2) quem abre conexão ou transação é uma lista fechada; repositório de escritor novo só recebe a conexão', () => {
    const openers = SRC.filter(f => /\.(?:getConnection|beginTransaction)\s*\(/.test(code(f)))
    expect(openers.filter(f => !TRANSACTION_OPENERS.includes(f) && !WINDOW_ACT.includes(f))).toEqual([])
    for (const f of WRITER_REPOSITORIES.filter(f => !P3_CREDENTIAL_WRITERS.includes(f))) {
      expect([f, /\.(?:getConnection|beginTransaction)\s*\(|^import (?!type )[^\n]*from '\.\.\/db\/connection'/m.test(code(f))]).toEqual([f, false])
    }
  })

  it('(5) quem importa um repositório de escritor novo chama as funções dele só dentro de `withAccessWrite`', () => {
    for (const repo of WRITER_REPOSITORIES.filter(f => !P3_CREDENTIAL_WRITERS.includes(f))) {
      const mod = path.basename(repo, '.ts')
      const importers = SRC.filter(f => f !== repo && new RegExp(`from '\\./${mod.replace('.', '\\.')}'|from '\\.\\./[a-z-]+/${mod.replace('.', '\\.')}'`).test(read(f)))
      for (const f of importers) {
        const c = code(f)
        const names = [...read(repo).matchAll(/export async function (\w+)/g)].map(m => m[1])
        // cada chamada a uma função do repositório fica num corpo aberto por `withAccessWrite(async conn =>`
        for (const n of names) {
          for (const m of c.matchAll(new RegExp(`\\b${n}\\(conn\\b`, 'g'))) {
            const before = c.slice(0, m.index)
            const open = before.lastIndexOf('withAccessWrite(async conn =>')
            expect([f, n, open > -1 && open > before.lastIndexOf('\nexport async function') - 1 ? 'dentro' : 'fora']).toEqual([f, n, 'dentro'])
          }
          expect([f, n, new RegExp(`\\b${n}\\((?!conn\\b)`).test(c)]).toEqual([f, n, false])   // só com a conexão da transação
        }
      }
    }
  })

  it('(3) D-AU31: o aceite do convite lê o fato da janela antes do UPDATE', () => {
    const c = code('src/login/auth.repository.ts')
    const start = c.indexOf('export async function acceptPendingInvites')
    const body = c.slice(start, c.indexOf('\n}\n', start))
    const fact = body.indexOf('readAccessWriteCutover(conn)')
    expect(fact).toBeGreaterThan(-1)
    expect(fact).toBeLessThan(body.indexOf('UPDATE'))
  })

  it('(4) nenhum código do serviço nem script grava o fato da janela, nem pelo nome qualificado', () => {
    const W = /\b(?:INSERT\s+INTO|UPDATE|REPLACE\s+INTO|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+(?:[^\s;]*\.)?`?tb_access_write_cutover\b/i
    const writers = [...SRC, ...SCRIPTS].filter(f => W.test(read(f)))
    expect(writers.filter(f => !WINDOW_ACT.includes(f) && !SUITE_FACT_WRITERS.includes(f))).toEqual([])
    // a cerca acha o que existe: o ato e o ajudante da suíte gravam pelo nome qualificado
    expect(writers.sort()).toEqual([...WINDOW_ACT, ...SUITE_FACT_WRITERS].sort())
  })
})
