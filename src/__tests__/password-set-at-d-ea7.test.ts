/// <reference types="jest" />
// Origem: `setes-api/src/__tests__/password-set-at-d-ea7.test.ts`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (AUTH.E2.P7.T4).
// D-EA7: trocar a senha derruba as sessões emitidas ANTES. O fato "a senha que vale hoje foi definida em T" (`password_set_at`) é gravado SÓ
// pela peça "definir a senha", JUNTO do hash; a sessão viva compara o `iat` do token com ele. Cercas:
//  - todo SQL de PRODUÇÃO que grava o hash da credencial grava `password_set_at` no MESMO comando (o par);
//  - o middleware e a troca do token de SELEÇÃO conferem a sessão COM o `iat`;
//  - token sem `iat` = 401 (sem ele a revogação seria falha aberta).
// Adaptação (auth-api): a senha mora em `auth_api.tb_user_credential.password_hash` (a auth-api NUNCA grava `setes_central.tb_user`); a
// exceção nomeada é a `rehashPassword` (sem BINARY — a coluna já é ascii_bin); o token final não leva `role` (D-AU3); a rota logada para
// exercer o middleware é `POST /v1/switch-institution` (a auth-api não tem `/api/core/me`); a sessão viva (`../access/session`) é dublada
// aqui (a auth-api não tem o mock global do setes-api).
import fs from 'fs'
import path from 'path'
import jwt from 'jsonwebtoken'
import request from 'supertest'

jest.mock('../db/connection', () => ({
  __esModule: true, default: { query: jest.fn(), getConnection: jest.fn(), end: jest.fn() },
}))
jest.mock('../access/session', () => ({
  ...jest.requireActual('../access/session'),
  liveSession: jest.fn(async (who: any) => ({ ...who, profile: 'admin', vendor: false })),
}))

import { createApp } from '../app'
import { passwordSetAt } from '../credential/password'
import { verifyFinalTokenWithIat, verifySelectionToken, signSelectionToken } from '../token/product-token'
import * as access from '../access/session'

const app = createApp({ pool: { query: jest.fn() } as any })
const SRC = path.resolve(__dirname, '..')
function prodFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => {
    const p = path.join(dir, d.name)
    if (d.isDirectory()) return d.name === '__tests__' || d.name === 'test-setup' ? [] : prodFiles(p)
    return /\.ts$/.test(d.name) ? [p] : []
  })
}

/** Literais de SQL (texto entre crases ou aspas) que gravam a senha — da credencial (auth-api) ou do `tb_user` central (proibido aqui). */
function passwordWrites(): { file: string; sql: string; central: boolean }[] {
  const out: { file: string; sql: string; central: boolean }[] = []
  for (const f of prodFiles(SRC)) {
    // a crase ESCAPADA (identificador citado dentro do template — `${dst}.\`tb_user_credential\``) não fecha o literal
    const code = fs.readFileSync(f, 'utf8').replace(/\\`/g, '')
    for (const m of code.matchAll(/`[^`]*`|'[^'\n]*'|"[^"\n]*"/g)) {
      const t = m[0].replace(/\s+/g, ' ')
      const updates = /\bUPDATE\s+\S*tb_user_credential\b[^;]*\bSET\b[^;]*\bpassword_hash\s*=/i.test(t)
      const inserts = /\bINSERT\s+INTO\s+\S*tb_user_credential\s*\([^)]*\bpassword_hash\b/i.test(t)
      const central = /\bUPDATE\s+[`\w.${}]*tb_user\b[^;]*\bSET\b[^;]*\bpassword\s*=/i.test(t)
        || /\bINSERT\s+INTO\s+[`\w.${}]*tb_user\s*\([^)]*\bpassword\b/i.test(t)
      if (updates || inserts || central) out.push({ file: path.relative(SRC, f).replace(/\\/g, '/'), sql: t, central })
    }
  }
  return out
}

// Conhecimento negativo para a D-EA9 (scrypt): a regravação do hash no login (mesma senha, outro formato) NÃO toca o `password_set_at` — não
// derruba sessão. Ela é a EXCEÇÃO NOMEADA desta cerca (função própria que grava só o hash), nunca afrouxando a regra para os outros escritores.
/** A EXCEÇÃO NOMEADA da D-EA9 (Onda 4): a regravação do hash no login — `rehashPassword`, compare-and-set, sem `password_set_at`. */
const REHASH_SQL = "UPDATE tb_user_credential SET password_hash = ? WHERE tb_user_id = ? AND deleted = 'N' AND password_hash = ?"

describe('D-EA7 — o par (hash, T): quem grava a senha grava o instante junto', () => {
  it('todo SQL de produção que grava tb_user_credential.password_hash grava password_set_at no MESMO comando', () => {
    const writes = passwordWrites()
    // a auth-api NUNCA grava a senha no `tb_user` central (D-AU5 — nada de dual-write)
    expect(writes.filter(w => w.central).map(w => `${w.file}: ${w.sql.slice(0, 120)}`)).toEqual([])
    expect(writes.length).toBeGreaterThanOrEqual(3)                         // troca (código/minha senha/Super), rehash, migração das credenciais
    // a ÚNICA exceção: o texto EXATO da regravação, só no auth.repository, só uma vez (nenhum outro escritor "sem T" passa por ela)
    const exceptions = writes.filter(w => w.sql.slice(1, -1) === REHASH_SQL)
    expect(exceptions.map(w => w.file)).toEqual(['login/auth.repository.ts'])
    const repo = fs.readFileSync(path.join(SRC, 'login', 'auth.repository.ts'), 'utf8')
    expect(repo).toMatch(/export async function rehashPassword\([\s\S]*?UPDATE tb_user_credential SET password_hash = \? WHERE tb_user_id = \? AND deleted = 'N' AND password_hash = \?/)
    expect(writes.filter(w => w.sql.slice(1, -1) !== REHASH_SQL && !/\bpassword_set_at\b/.test(w.sql))
      .map(w => `${w.file}: ${w.sql.slice(0, 120)}`)).toEqual([])
    expect([...new Set(writes.filter(w => w.sql.slice(1, -1) !== REHASH_SQL).map(w => w.file))].sort()).toEqual(
      // auth-api:AUTH.E2.P4 (mudança 9): a credencial nascida pelo admin (`admitUser` e a 1ª senha A-PV23) — com o instante no MESMO INSERT
      ['credential/credential.repository.ts', 'login/auth.repository.ts', 'migration/credentials.ts'])
  })

  it('o instante é o do relógio de quem assina o token, em UTC, ao segundo (nunca NOW() do banco)', () => {
    expect(passwordSetAt(new Date('2026-10-31T23:59:59.987Z'))).toBe('2026-10-31 23:59:59')
    expect(passwordSetAt()).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    for (const w of passwordWrites()) expect([w.file, /password_set_at\s*=\s*(UTC_TIMESTAMP|NOW)\(\)/i.test(w.sql)]).toEqual([w.file, false])
  })
})

describe('D-EA7 — a sessão confere com o iat', () => {
  const key = () => fs.readFileSync(process.env.AUTH_JWT_PRIVATE_KEY_PATH!, 'utf8')
  const sign = (payload: object, opts: jwt.SignOptions = {}) =>
    jwt.sign(payload, key(), { algorithm: 'RS256', keyid: process.env.AUTH_JWT_KID, expiresIn: '1h', ...opts })
  const WHO = { institutionId: 1, userId: 3, schemaName: 'setes_setes' }
  // a rota logada da auth-api: o middleware roda antes do corpo (`{}` = 400 depois do middleware, sem banco)
  const me = (token: string) => request(app).post('/v1/switch-institution').set('Authorization', `Bearer ${token}`).send({})

  it('token final SEM iat → 401 (o verificador exige; o middleware nem lê a sessão)', async () => {
    expect(() => verifyFinalTokenWithIat(sign(WHO, { noTimestamp: true }))).toThrow()
    const live = access.liveSession as jest.Mock
    live.mockClear()
    const r = await me(sign(WHO, { noTimestamp: true }))
    expect([r.status, r.body.code]).toEqual([401, 'UNAUTHORIZED'])
    expect(live).not.toHaveBeenCalled()
  })

  it('o middleware passa o iat do token à sessão viva', async () => {
    const live = access.liveSession as jest.Mock
    live.mockClear()
    const iat = Math.floor(Date.now() / 1000) - 30
    await me(sign({ ...WHO, iat }))
    expect(live).toHaveBeenCalledWith(expect.objectContaining({ userId: 3, institutionId: 1 }), iat)
  })

  it('sessão revogada (senha trocada depois do token) → 401 SESSION_REVOKED', async () => {
    ;(access.liveSession as jest.Mock).mockResolvedValueOnce(null)
    const r = await me(sign(WHO))
    expect([r.status, r.body.code]).toEqual([401, 'SESSION_REVOKED'])
  })

  it('o token de SELEÇÃO devolve o iat (sem ele, recusado) — a troca pelo final confere a sessão com ele', () => {
    const sel = verifySelectionToken(signSelectionToken(3))
    expect(sel.userId).toBe(3)
    expect(Math.abs(sel.iat - Math.floor(Date.now() / 1000))).toBeLessThan(5)
    const svc = fs.readFileSync(path.join(SRC, 'login', 'auth.service.ts'), 'utf8')
    expect(svc).toMatch(/issueForInstitution\(selection\.userId, institutionId, selection\.iat,/)
    expect(svc).toMatch(/liveSession\(who, selectionIat\)/)
    const src = fs.readFileSync(path.join(SRC, 'token', 'product-token.ts'), 'utf8')
    expect(src).toMatch(/verifySelectionToken[\s\S]*?!isPositiveInt\(p\.iat\)/)
  })
})
