// auth-api:AUTH.E2.P4, mudança 11 — os argumentos e o SQL montado dos gatilhos de lista positiva do central (sem banco).
import { accessFreezeStatements, expectedTriggerBodies, parseAccessFreezeArgs, FROZEN_TRIGGERS, FROZEN_MESSAGE } from '../ops/access-freeze'

const OK = { central: 'setes_central', auth: 'auth_api', migration: 'setes_migration', sync: null, apply: false }

describe('access-freeze — argumentos (lista fechada; ensaio por padrão)', () => {
  it('aceita a forma completa; sem --vai é ensaio', () => {
    expect(parseAccessFreezeArgs(['--central', 'setes_central', '--auth', 'auth_api', '--migration', 'setes_migration'])).toEqual(OK)
    expect(parseAccessFreezeArgs(['--central', 'auth_api_adv_x', '--auth', 'auth_api', '--migration', 'm', '--sync', 'setes_sync', '--vai']))
      .toEqual({ central: 'auth_api_adv_x', auth: 'auth_api', migration: 'm', sync: 'setes_sync', apply: true })
  })
  it.each([
    [['--central', 'setes_setes', '--auth', 'auth_api', '--migration', 'm']],
    [['--central', 'setes_central', '--auth', "auth_api'", '--migration', 'm']],
    [['--central', 'setes_central', '--auth', 'auth_api', '--migration', 'auth_api']],
    [['--central', 'setes_central', '--auth', 'auth_api', '--migration', 'm', '--sync', 'a b']],
    [['--central', 'setes_central', '--auth', 'auth_api']],
    [['--central', 'setes_central', '--auth', 'auth_api', '--migration', 'm', '--vai', '--vai']],
    [['--central', 'setes_central', '--auth', 'auth_api', '--migration', 'm', '--apply']],
  ])('recusa %j', argv => expect('errors' in parseAccessFreezeArgs(argv)).toBe(true))
})

describe('access-freeze — o SQL montado', () => {
  it('12 gatilhos (DROP + CREATE), nenhum marcador sobra, a lista e o sync no lugar', () => {
    const s = accessFreezeStatements(OK)
    expect(s.length).toBe(24)
    expect(s.join('\n')).not.toMatch(/__[A-Z]+__/)
    expect([...expectedTriggerBodies(OK).keys()].sort()).toEqual([...FROZEN_TRIGGERS].sort())
    for (const b of expectedTriggerBodies(OK).values()) {
      expect(b.body).toContain("NOT IN ('auth_api', 'setes_migration')")
      expect(b.body).toContain(`MESSAGE_TEXT = '${FROZEN_MESSAGE}'`)
    }
    expect(expectedTriggerBodies(OK).get('tg_auth_a2_tb_institution_has_user_bu')!.body).toContain("IN ('') AND")
    const withSync = expectedTriggerBodies({ ...OK, sync: 'setes_sync' })
    expect(withSync.get('tg_auth_a2_tb_institution_has_user_bu')!.body)
      .toContain("IN ('setes_sync') AND CAST(NEW.`kind` AS BINARY) = 'SYNC' AND CAST(OLD.`kind` AS BINARY) = 'SYNC'")
    expect(withSync.get('tg_auth_a2_tb_privilege_bi')!.body).not.toContain('setes_sync')   // o sync nunca no registro
  })
})
