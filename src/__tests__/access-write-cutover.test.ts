/// <reference types="jest" />
// auth-api:AUTH.E2.P4, mudança 2 da ficha (`projetos/auth-api/SUBJECT/AUTH/ficha-auth-e2-p4-escritores-de-acesso.md` §6): o FATO DA
// JANELA — `withAccessWrite` (sem a linha ou com NULL → 409 `ACCESS_WRITE_CUTOVER_PENDING`, `fn` não roda), `readAccessWriteCutover` e a
// sonda do boot (sem a linha, sem um gatilho, com o corpo diferente ou sem um CHECK → o serviço não sobe). Unitários, sem banco.
import {
  withAccessWrite, readAccessWriteCutover, CUTOVER_READ_SQL, ACCESS_WRITE_CUTOVER_PENDING, isCutoverPendingSignal,
} from '../access-write/with-access-write'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  accessWriteCutoverProblems, assertAccessWriteCutoverInstalled, cutoverTriggerSpecs, normalizeTriggerBody, CUTOVER_CHECKS,
  CUTOVER_MIGRATION_FILE,
} from '../access-write/cutover-probe'
import { MIGRATIONS_DIR } from '../db/migrations'
import { HttpError } from '../http/errors'

/** Conexão falsa: grava cada comando; o fato responde com [cutover] (undefined = sem a linha). */
function fakeConn(cutover: Date | null | undefined) {
  const log: string[] = []
  const conn = {
    log,
    released: false,
    async beginTransaction() { log.push('BEGIN') },
    async commit() { log.push('COMMIT') },
    async rollback() { log.push('ROLLBACK') },
    release() { (conn as any).released = true },
    async query(sql: string) {
      log.push(sql)
      if (sql === CUTOVER_READ_SQL) return [cutover === undefined ? [] : [{ cutover_at: cutover }], []]
      return [[], []]
    },
  }
  return conn
}
const poolOf = (conn: ReturnType<typeof fakeConn>) => ({ getConnection: async () => conn as any })

describe('withAccessWrite — a única entrada dos escritores de acesso', () => {
  it('sem a linha do fato: 409 ACCESS_WRITE_CUTOVER_PENDING, `fn` não roda, ROLLBACK e a conexão volta', async () => {
    const conn = fakeConn(undefined)
    const fn = jest.fn(async () => 'gravou')
    const err = await withAccessWrite(fn, poolOf(conn)).catch(e => e)
    expect(err).toBeInstanceOf(HttpError)
    expect([err.statusCode, err.code]).toEqual([409, ACCESS_WRITE_CUTOVER_PENDING])
    expect(fn).not.toHaveBeenCalled()
    expect(conn.log).toEqual(['BEGIN', CUTOVER_READ_SQL, 'ROLLBACK'])
    expect(conn.released).toBe(true)
  })

  it('com o fato NULL: 409 e nada gravado', async () => {
    const conn = fakeConn(null)
    const fn = jest.fn(async () => 'gravou')
    await expect(withAccessWrite(fn, poolOf(conn))).rejects.toMatchObject({ statusCode: 409, code: ACCESS_WRITE_CUTOVER_PENDING })
    expect(fn).not.toHaveBeenCalled()
    expect(conn.log).not.toContain('COMMIT')
  })

  it('com o fato gravado: lê o fato TRAVANDO como 1º comando, roda `fn` na MESMA conexão e faz o COMMIT', async () => {
    const conn = fakeConn(new Date('2026-12-12T00:00:00Z'))
    const out = await withAccessWrite(async c => { await c.query('UPDATE x'); return 'ok' }, poolOf(conn))
    expect(out).toBe('ok')
    expect(conn.log).toEqual(['BEGIN', CUTOVER_READ_SQL, 'UPDATE x', 'COMMIT'])
    expect(CUTOVER_READ_SQL).toMatch(/WHERE `id` = 1 LOCK IN SHARE MODE$/)
  })

  it('erro dentro de `fn`: ROLLBACK e o erro propaga como veio', async () => {
    const conn = fakeConn(new Date())
    const boom = new Error('falhou no meio')
    await expect(withAccessWrite(async () => { throw boom }, poolOf(conn))).rejects.toBe(boom)
    expect(conn.log.slice(-1)).toEqual(['ROLLBACK'])
    expect(conn.released).toBe(true)
  })

  it('a procedure que recusa por falta do fato (1644 com a mensagem própria) vira 409, não 500; outro 1644 propaga', async () => {
    const signal = Object.assign(new Error('x'), { errno: 1644, sqlMessage: 'ACCESS_WRITE_CUTOVER_PENDING: a janela nao foi aberta' })
    expect(isCutoverPendingSignal(signal)).toBe(true)
    await expect(withAccessWrite(async () => { throw signal }, poolOf(fakeConn(new Date()))))
      .rejects.toMatchObject({ statusCode: 409, code: ACCESS_WRITE_CUTOVER_PENDING })
    const forged = Object.assign(new Error('y'), { errno: 1644, sqlMessage: 'D-AU26: schema invalido' })
    expect(isCutoverPendingSignal(forged)).toBe(false)
    await expect(withAccessWrite(async () => { throw forged }, poolOf(fakeConn(new Date())))).rejects.toBe(forged)
  })
})

describe('readAccessWriteCutover — a mesma leitura travante, para quem já tem a transação (D-AU31)', () => {
  it('null sem a linha ou com NULL; o instante com o fato', async () => {
    expect(await readAccessWriteCutover(fakeConn(undefined) as any)).toBeNull()
    expect(await readAccessWriteCutover(fakeConn(null) as any)).toBeNull()
    const at = new Date('2026-12-12T10:00:00Z')
    expect(await readAccessWriteCutover(fakeConn(at) as any)).toEqual(at)
  })
})

describe('sonda do fato da janela no boot', () => {
  const specs = cutoverTriggerSpecs()

  it('a lista vem das migrations: os três gatilhos da 003, BEFORE INSERT/UPDATE/DELETE na tabela do fato', () => {
    expect(specs.map(s => [s.name, s.event, s.table])).toEqual([
      ['trg_access_write_cutover_bi', 'INSERT', 'tb_access_write_cutover'],
      ['trg_access_write_cutover_bu', 'UPDATE', 'tb_access_write_cutover'],
      ['trg_access_write_cutover_bd', 'DELETE', 'tb_access_write_cutover'],
    ])
    expect(specs.every(s => /^BEGIN .* END$/.test(s.body) && s.body.includes('SIGNAL SQLSTATE'))).toBe(true)
  })

  it('o corpo esperado é o da ÚLTIMA migration que cria cada gatilho (AUTH.E2.P7.T7: a 004, com a lista positiva da conta de migração)', () => {
    const bu = specs.find(s => s.name === 'trg_access_write_cutover_bu')!
    expect(bu.body).toContain("CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN ('auth_api_migration')")
    expect(bu.body).not.toContain("= 'auth_api'")
    // numa pasta só com a 003, o corpo é o dela (a regra é "a última", não "a 004")
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-api-cutover-specs-'))
    try {
      fs.copyFileSync(path.join(MIGRATIONS_DIR, CUTOVER_MIGRATION_FILE), path.join(dir, CUTOVER_MIGRATION_FILE))
      const only003 = cutoverTriggerSpecs(dir).find(s => s.name === 'trg_access_write_cutover_bu')!
      expect(only003.body).toContain("SUBSTRING_INDEX(USER(), '@', 1) = 'auth_api'")
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('normalizeTriggerBody: comentário e espaço fora; literal intacto', () => {
    expect(normalizeTriggerBody("BEGIN\n  -- nota\n  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'a  b';  /* x */\nEND;"))
      .toBe("BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'a  b'; END")
  })

  /** O banco falso: a linha, os gatilhos e os CHECKs que o teste mandar. */
  function fakeDb(opts: { row?: boolean; triggers?: { name: string; tbl: string; ev: string; timing: string; body: string }[]; checks?: string[] }) {
    return {
      async query(sql: string) {
        if (/FROM `tb_access_write_cutover`/.test(sql)) return [opts.row === false ? [] : [{ id: 1 }], []]
        if (/information_schema\.TRIGGERS/.test(sql)) return [opts.triggers ?? [], []]
        if (/information_schema\.TABLE_CONSTRAINTS/.test(sql)) return [(opts.checks ?? []).map(name => ({ name })), []]
        throw new Error(`consulta inesperada: ${sql}`)
      },
    }
  }
  const realTriggers = () => specs.map(s => ({ name: s.name, tbl: s.table, ev: s.event, timing: 'BEFORE', body: `\n${s.body.replace(/^BEGIN /, 'BEGIN\n  -- comentário fora\n    ').replace(/ END$/, '\nEND')};\n` }))
  const allChecks = [...CUTOVER_CHECKS]

  it('tudo instalado: sem problema, e o boot passa', async () => {
    const db = fakeDb({ triggers: realTriggers(), checks: allChecks })
    expect(await accessWriteCutoverProblems(db as any)).toEqual([])
    await expect(assertAccessWriteCutoverInstalled(db as any)).resolves.toMatch(/3 gatilhos/)
  })

  it('sem a linha id = 1: não sobe', async () => {
    const db = fakeDb({ row: false, triggers: realTriggers(), checks: allChecks })
    await expect(assertAccessWriteCutoverInstalled(db as any)).rejects.toThrow(/sem a linha id = 1/)
  })

  it('lista de gatilhos VAZIA (conta sem TRIGGER, dump sem gatilhos): recusa — falha fechada', async () => {
    expect(await accessWriteCutoverProblems(fakeDb({ triggers: [], checks: allChecks }) as any))
      .toEqual(specs.map(s => `${s.name} ausente`))
  })

  it('gatilho com o CORPO de outra versão (o SIGNAL sob um IF que nunca vale) ou noutro evento/tempo: não sobe', async () => {
    const t = realTriggers()
    t[1] = { ...t[1], body: t[1].body.replace("NOT IN ('auth_api_migration')", "NOT IN ('ninguem')") }
    expect(t[1].body).toContain("('ninguem')")
    t[2] = { ...t[2], timing: 'AFTER' }
    expect(await accessWriteCutoverProblems(fakeDb({ triggers: t, checks: allChecks }) as any)).toEqual([
      'trg_access_write_cutover_bu diferente (o corpo não é o da migration)',
      'trg_access_write_cutover_bd diferente (AFTER DELETE em tb_access_write_cutover)',
    ])
  })

  it('sem um dos CHECKs: não sobe', async () => {
    expect(await accessWriteCutoverProblems(fakeDb({ triggers: realTriggers(), checks: ['ck_access_write_cutover_id'] }) as any))
      .toEqual(['ck_access_write_cutover_deleted ausente'])
  })

  it('tabela ilegível: o problema diz o código do erro', async () => {
    const db = {
      async query(sql: string) {
        if (/FROM `tb_access_write_cutover`/.test(sql)) throw Object.assign(new Error('no'), { code: 'ER_NO_SUCH_TABLE' })
        return [[], []]
      },
    }
    expect((await accessWriteCutoverProblems(db as any))[0]).toMatch(/ilegível \(ER_NO_SUCH_TABLE\)/)
  })
})
