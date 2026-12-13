// A credencial NASCIDA PELO ADMIN (auth-api:AUTH.E2.P4, mudança 9; D-AU5, D-UC8, D-UC19, D-PV48, A-PV23). Repositório de escritor da cerca
// `access-write-fence.test.ts`: a criação roda DENTRO de `withAccessWrite` (conexão de quem chama).
// Origem: `setes-api src/shared/user/index.ts:116-149` (o INSERT da credencial em `insertUserCascade`) e
// `src/modules/users/users.repository.ts:226-236` (a 1ª senha condicional) @ `aa94dc0`. CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na
// janela (`setes-api:AUTH.E7.P2`). Diferença: a credencial mora em `auth_api.tb_user_credential` (D-AU5) — criar é INSERT PURO, que
// falha alto se já existe (PADROES §9 regra 10, D-PV48): 1062 na PK (o ator já tem credencial) ou no UNIQUE do e-mail vivo → 409.
import type { PoolConnection } from 'mysql2/promise'
import { HttpError, ErrorCodes } from '../http/errors'
import { passwordSetAt, PASSWORD_AUTHOR_ADMIN } from './password'

/** Cria a credencial: papel `A` (a senha inicial é de TERCEIRO — D-UC8/D-UC19), `password_set_at` junto do hash (D-EA7). */
export async function insertAdminCredential(
  conn: Pick<PoolConnection, 'query'>, userId: number, loginEmail: string, passwordHash: string,
): Promise<void> {
  try {
    await conn.query(
      `INSERT INTO tb_user_credential (tb_user_id, login_email, password_hash, password_set_at, password_author_role, created_at)
       VALUES (?, ?, ?, ?, '${PASSWORD_AUTHOR_ADMIN}', UTC_TIMESTAMP())`,
      [userId, loginEmail, passwordHash, passwordSetAt()]
    )
  } catch (err: any) {
    if (err?.errno === 1062) {
      throw new HttpError(409, 'A credencial deste usuário já existe — só o titular troca a senha, pela recuperação',
        [{ field: 'password', message: 'Senha definida só na criação da credencial (D-PV48)' }], ErrorCodes.PASSWORD_OWNER_ONLY)
    }
    throw err
  }
}
