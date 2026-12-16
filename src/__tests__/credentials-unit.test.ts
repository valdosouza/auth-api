import { planCredentials, childResync, HASH_SHAPE, SOURCE_DB_RE, SourceAccount, migrateCredentials } from '../migration/credentials'
import { argumentErrors, npmSwallowedFlags, wantsCommit, realActRefusal } from '../../scripts/migrate-credentials-args'
import { isCheckViolationOf, isDataTooLong } from 'setes-db/probes'
import { CREDENTIAL_CHECK_PROBES, CREDENTIAL_LENGTH_PROBE } from '../db/credential-schema'

/** AUTH.E2.P2 — o censo e os argumentos do ato (sem banco). */
const SCRYPT = 'scrypt$N=32768,r=8,p=3$' + 'a'.repeat(22) + '==$' + 'b'.repeat(43) + '='
const MD5 = '0123456789ABCDEF0123456789abcdef'
const acc = (id: number, over: Partial<SourceAccount> = {}): SourceAccount =>
  ({ id, password: SCRYPT, passwordSetAt: '2026-11-01 10:00:00', passwordAuthorRole: 'T', deleted: 'N', emails: [`u${id}@x.com`], ...over })

describe('formato do hash da casa (D-AU11)', () => {
  it('aceita scrypt da casa e MD5 legado', () => {
    expect(HASH_SHAPE.test(SCRYPT)).toBe(true)
    expect(HASH_SHAPE.test(MD5)).toBe(true)
  })
  it.each(['senha123', '', 'scrypt$N=1,r=1,p=1$x$y', MD5 + '0', 'scrypt$N=32768,r=8,p=3$' + 'a'.repeat(22) + '==$' + 'b'.repeat(43)])('recusa %p', h => {
    expect(HASH_SHAPE.test(h)).toBe(false)
  })
})

describe('censo da credencial (falha alto, por id)', () => {
  it('copia vivas e excluídas (D-AU15) sem tocar os valores', () => {
    const { rows, problems } = planCredentials([acc(1), acc(2, { deleted: 'S', password: MD5, passwordSetAt: null, passwordAuthorRole: null })])
    expect(problems).toEqual([])
    expect(rows).toEqual([
      { tb_user_id: 1, login_email: 'u1@x.com', password_hash: SCRYPT, password_set_at: '2026-11-01 10:00:00', password_author_role: 'T', deleted: 'N' },
      { tb_user_id: 2, login_email: 'u2@x.com', password_hash: MD5, password_set_at: null, password_author_role: null, deleted: 'S' },
    ])
  })
  it('conta com 0 ou 2 e-mails de login', () => {
    const { problems } = planCredentials([acc(1, { emails: [] }), acc(2, { emails: ['a@x', 'b@x'] })])
    expect(problems).toHaveLength(2)
    expect(problems.join()).toMatch(/conta 1: 0 e-mails/)
    expect(problems.join()).toMatch(/conta 2: 2 e-mails/)
  })
  it('o mesmo e-mail em duas contas VIVAS (sem olhar a caixa) — e a excluída não colide', () => {
    expect(planCredentials([acc(1, { emails: ['A@x.com'] }), acc(2, { emails: ['a@X.com'] })]).problems.join()).toMatch(/contas vivas 1, 2/)
    expect(planCredentials([acc(1, { emails: ['a@x.com'] }), acc(2, { emails: ['a@x.com'], deleted: 'S' })]).problems).toEqual([])
  })
  it('senha fora do formato', () => {
    expect(planCredentials([acc(7, { password: 'texto' })]).problems.join()).toMatch(/conta 7: senha fora do formato/)
  })
  it('a mensagem nunca traz o e-mail nem o hash', () => {
    const { problems } = planCredentials([acc(1, { emails: ['segredo@x.com'] }), acc(2, { emails: ['segredo@x.com'] }), acc(3, { password: 'texto-secreto' })])
    expect(problems.join()).not.toMatch(/segredo|texto-secreto/)
  })
})

describe('origem do ato', () => {
  it('só setes_central ou a cópia descartável', () => {
    expect(SOURCE_DB_RE.test('setes_central')).toBe(true)
    expect(SOURCE_DB_RE.test('auth_api_adv_x')).toBe(true)
    expect(SOURCE_DB_RE.test('setes_cliente1')).toBe(false)
    expect(SOURCE_DB_RE.test('auth_api')).toBe(false)
  })
})

describe('argumentos do ato', () => {
  it('ensaio por padrão; gravar exige --vai E a confirmação', () => {
    expect(argumentErrors([])).toEqual([])
    expect(wantsCommit([])).toBe(false)
    expect(argumentErrors(['--vai'])).toHaveLength(1)
    expect(wantsCommit(['--vai'])).toBe(false)
    expect(argumentErrors(['--vai', '--confirmo-setes-api-parado'])).toEqual([])
    expect(wantsCommit(['--vai', '--confirmo-setes-api-parado'])).toBe(true)
  })
  it('desconhecido e repetido falham', () => {
    expect(argumentErrors(['--dry-run'])).toHaveLength(1)
    expect(argumentErrors(['--vai', '--vai', '--confirmo-setes-api-parado'])).toHaveLength(1)
  })
  it('flag engolida pelo npm é recusada', () => {
    expect(npmSwallowedFlags({ npm_config_vai: 'true' })).toEqual(['--vai'])
    expect(npmSwallowedFlags({})).toEqual([])
  })
})

describe('sondas do boot', () => {
  it('cada sonda tem PK própria e mira uma constraint nomeada', () => {
    const ids = [...CREDENTIAL_CHECK_PROBES.map(p => p.row.tb_user_id), CREDENTIAL_LENGTH_PROBE.tb_user_id]
    expect(new Set(ids).size).toBe(ids.length)
    for (const p of CREDENTIAL_CHECK_PROBES) expect(p.constraint).toMatch(/^ck_user_credential_/)
    expect(String(CREDENTIAL_LENGTH_PROBE.login_email)).toHaveLength(101)
  })
})

describe('censo — achados do gate', () => {
  it('deleted fora de S/N é problema', () => {
    expect(planCredentials([acc(8, { deleted: 'n' })]).problems.join()).toMatch(/conta 8: deleted fora de S\/N/)
  })
  it('duplicidade vinda do banco (colação do destino) entra no censo, sem repetir o grupo', () => {
    const { problems } = planCredentials([acc(1, { emails: ['a@x'] }), acc(2, { emails: ['b@x'] })], [[2, 1]])
    expect(problems).toEqual(['contas vivas 1, 2: o mesmo e-mail de login (o login escolheria uma calado)'])
  })
})

describe('re-sincronia das filhas só anda para frente', () => {
  const r = { tb_user_id: 1, seq: 1, code_hmac: 'a'.repeat(64), failed_attempts: 1, used_at: null, created_at: '2026-11-15 10:00:00', updated_at: null, deleted: 'N' }
  it('igual = unchanged; origem à frente = update', () => {
    expect(childResync('tb_user_password_reset', r, { ...r })).toBe('unchanged')
    expect(childResync('tb_user_password_reset', r, { ...r, failed_attempts: 2 })).toBe('update')
    expect(childResync('tb_user_password_reset', r, { ...r, used_at: '2026-11-15 10:05:00' })).toBe('update')
  })
  it('destino à frente ou imutável divergente = recusa', () => {
    expect(childResync('tb_user_password_reset', { ...r, failed_attempts: 5 }, r)).toHaveProperty('refuse')
    expect(childResync('tb_user_password_reset', { ...r, used_at: '2026-11-15 10:05:00' }, r)).toHaveProperty('refuse')
    expect(childResync('tb_user_password_reset', r, { ...r, code_hmac: 'b'.repeat(64) })).toHaveProperty('refuse')
    expect(childResync('tb_user_login_failure', { tb_user_id: 1, seq: 1, created_at: 'x', updated_at: null, deleted: 'N' },
      { tb_user_id: 1, seq: 1, created_at: 'y', updated_at: null, deleted: 'N' })).toHaveProperty('refuse')
  })
})

describe('reconhecimento das recusas do motor (mensagens reais)', () => {
  it('MariaDB 4025 e MySQL 3819, pelo nome da constraint', () => {
    const maria = { errno: 4025, sqlMessage: 'CONSTRAINT `ck_user_credential_author_role` failed for `auth_api`.`tb_user_credential`' }
    const mysql8 = { errno: 3819, sqlMessage: "Check constraint 'ck_user_credential_author_role' is violated." }
    expect(isCheckViolationOf(maria, 'ck_user_credential_author_role')).toBe(true)
    expect(isCheckViolationOf(mysql8, 'ck_user_credential_author_role')).toBe(true)
    expect(isCheckViolationOf(maria, 'ck_user_credential_deleted')).toBe(false)
    expect(isCheckViolationOf({ errno: 1062, sqlMessage: '`ck_user_credential_author_role`' }, 'ck_user_credential_author_role')).toBe(false)
  })
  it('1406 por errno ou código', () => {
    expect(isDataTooLong({ errno: 1406 })).toBe(true)
    expect(isDataTooLong({ code: 'ER_DATA_TOO_LONG' })).toBe(true)
    expect(isDataTooLong({ errno: 1265 })).toBe(false)
  })
})

describe('achados do gate adversarial (sem banco)', () => {
  const r = { tb_user_id: 1, seq: 1, code_hmac: 'a'.repeat(64), failed_attempts: 1, used_at: null, created_at: '2026-11-15 10:00:00', updated_at: null, deleted: 'N' }
  it('filha com updated_at carimbado no destino = recusa', () => {
    expect(childResync('tb_user_password_reset', { ...r, updated_at: '2026-11-15 11:00:00' }, { ...r, failed_attempts: 2 })).toHaveProperty('refuse')
  })
  it('filha anulada no destino não volta a valer', () => {
    expect(childResync('tb_user_password_reset', { ...r, deleted: 'S' }, r)).toHaveProperty('refuse')
  })
  it('censo: e-mail em branco e papel sem instante', () => {
    expect(planCredentials([acc(9, { emails: ['   '] })]).problems.join()).toMatch(/conta 9: e-mail de login em branco/)
    expect(planCredentials([acc(10, { passwordSetAt: null })]).problems.join()).toMatch(/conta 10: papel .* sem o instante/)
  })
})

describe('o ato avulso e o par dos bancos (re-gates R-A8 e R-A2 do P7)', () => {
  it('o ato que GRAVA no auth_api real corre só dentro da janela; o ensaio e as cópias seguem livres', () => {
    expect(realActRefusal('auth_api', true)).toMatch(/^o ato que grava no auth_api corre dentro do ato da janela \(scripts\/window-act\.ts, passo \(e\)\)/)
    expect(realActRefusal('auth_api', false)).toBeNull()
    expect(realActRefusal('auth_api_adv_p2_x_dst', true)).toBeNull()
  })
  it('o ato da credencial recusa a mistura ANTES de qualquer consulta', async () => {
    const asked: string[] = []
    const conn = { query: async (sql: string) => { asked.push(sql); throw new Error('não devia consultar') } } as any
    await expect(migrateCredentials(conn, { sourceDb: 'setes_central', targetDb: 'auth_api_adv_x', commit: false }))
      .rejects.toThrow(/^Origem e destino não formam par: .* — nada lido$/)
    await expect(migrateCredentials(conn, { sourceDb: 'auth_api_adv_x_central', targetDb: 'auth_api', commit: false }))
      .rejects.toThrow(/^Origem e destino não formam par: .* — nada lido$/)
    expect(asked).toEqual([])
  })
})
