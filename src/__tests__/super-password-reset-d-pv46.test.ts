/// <reference types="jest" />
// Origem: `setes-api/src/__tests__/super-password-reset-d-pv46.test.ts`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (AUTH.E2.P7.T4).
// Adaptação (auth-api): a senha mora na CREDENCIAL (`auth_api.tb_user_credential`); a trava é a linha da credencial (`lockUserCredential` —
// 2 statements: credencial FOR UPDATE, depois o ator central); o e-mail de login é o `login_email` da credencial TRAVADA (sem
// `tb_entity_has_mailing`); a gravação é a `updatePassword` com o papel 'O' (sem activation_key, nunca toca `setes_central.tb_user`); a zona do
// aviso é a PADRÃO da casa (a auth-api não lê schema de cliente). A Parte 2 do setes-api (schema descartável no MariaDB do dev + ensaio do
// script contra o banco real) NÃO foi portada — este arquivo é unitário, sem banco.
// D-PV46 (Valdo, 2026-10-20; executada 2026-10-21 — prompt_privilegios_interfaces.md §13.10): senha perdida do SUPER = procedimento
// do OPERADOR (`scripts/reset-super-password.ts`, núcleo em `src/login/super-password-reset`). Só o Super (vínculo 'super' na
// institution da Setes, vivo e ativo) tem a senha redefinida; qualquer outra conta é recusada SEM escrita; a gravação é pela MESMA
// peça do fluxo normal (`updatePassword`) sob a trava da linha da credencial.
import fs from 'fs'
import path from 'path'

jest.mock('../db/connection', () => ({
  __esModule: true, default: { query: jest.fn(), getConnection: jest.fn(), end: jest.fn() },
}))
jest.mock('../log', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }))
jest.mock('../mail/mailer', () => ({
  __esModule: true, ...jest.requireActual('../mail/mailer'),   // maskEmail / mailErrorForLog reais (D-EA21)
  sendMail: jest.fn(), isMailerConfigured: jest.fn(() => true), isProduction: jest.fn(() => false),
}))

import {
  resetSuperPasswordTx, generateInitialPassword, hashInitialPassword, maskEmail,
  INITIAL_PASSWORD_ALPHABET, INITIAL_PASSWORD_LENGTH, pickSuperTarget, SuperAccount, sendSuperResetNotice, inactiveTargetExit, pickLoginEmail,
  superResetNoticeText, wallTimeInZone, setesInstitutionZone, SUPER_RESET_NOTICE_SUBJECT, SUPER_NOTICE_CAP_MS, DEFAULT_TIME_ZONE,
  listSuperAccounts,
} from '../login/super-password-reset'
import { md5Password, checkPassword, storedPasswordForm } from '../credential/password'
import * as mailer from '../mail/mailer'
import { logger } from '../log'

const REPO = path.join(__dirname, '..', '..')

// ---- Parte 1: a peça, com dublê de conexão -----------------------------------------------------------------------------------
describe('D-PV46 — a peça do reset do Super (dublê)', () => {
  interface World {
    /** o ATOR central (`setes_central.tb_user`) e a CREDENCIAL (`password`/`loginEmail`; `noCredential` = sem linha viva) */
    user?: { id: number; active: string; password: string | null }; superLink: boolean; linkActive?: string
    /** D-EA20: credencial sem e-mail de login (`login_email` vazio) */
    noLoginEmail?: boolean
    /** sem linha de credencial viva (o ator existe) */
    noCredential?: boolean
    /** o `login_email` da credencial (o padrão é um válido) */
    email?: string
    /** o papel gravado pela última escrita */
    role?: string
  }
  function conn(world: World) {
    const sql: string[] = []
    const query = jest.fn(async (q: string, params: any[] = []) => {
      sql.push(q)
      // gate socrático do P3 (L4): a pré-checagem SEM trava da credencial viva (evita a trava de intervalo pela PK inexistente)
      if (/^SELECT 1 FROM tb_user_credential WHERE tb_user_id = \? AND deleted = 'N'$/.test(q)) {
        return [world.user && !world.noCredential ? [{ 1: 1 }] : []]
      }
      if (/^SELECT id FROM `setes_central`\.tb_user WHERE id = \? AND deleted = 'N'$/.test(q)) {
        return [world.user ? [{ id: world.user.id }] : []]
      }
      if (/FROM tb_user_credential\s+WHERE tb_user_id = \? AND deleted = 'N' FOR UPDATE/.test(q)) {
        return [world.user && !world.noCredential
          ? [{ password_hash: world.user.password, password_author_role: null, login_email: world.noLoginEmail ? '' : (world.email ?? 'super7@probe.test') }]
          : []]
      }
      if (/SELECT id, active FROM `setes_central`\.tb_user WHERE id = \? AND deleted = 'N'/.test(q)) {
        return [world.user ? [{ id: world.user.id, active: world.user.active }] : []]
      }
      if (/FROM `setes_central`\.tb_institution_has_user/.test(q) && /kind = 'super'/.test(q)) {
        expect(params).toEqual([world.user?.id ?? params[0], 1])          // só a institution da Setes
        return [world.superLink ? [{ active: world.linkActive ?? 'S' }] : []]
      }
      if (/UPDATE tb_user_credential SET password_hash = \?, password_set_at = \?, password_author_role = '(\w)',\s+updated_at = UTC_TIMESTAMP\(\) WHERE tb_user_id = \? AND deleted = 'N'/.test(q)) {
        world.user!.password = params[0]
        world.role = /password_author_role = '(\w)'/.exec(q)![1]
        return [{ affectedRows: 1 }]
      }
      throw new Error(`SQL inesperado: ${q}`)
    })
    return { c: { query } as any, sql }
  }
  const HASH = 'scrypt$N=32768,r=8,p=3$' + 'A'.repeat(22) + '==$' + 'A'.repeat(43) + '='   // forma da casa (D-EA9), sem custo

  it('Super ativo: grava pela peça do fluxo normal (senha + instante T + papel O) depois da trava e do vínculo', async () => {
    const world: World = { user: { id: 7, active: 'S', password: 'OLD' }, superLink: true }
    const { c, sql } = conn(world)
    await expect(resetSuperPasswordTx(c, 7, HASH, c)).resolves.toEqual({ status: 'reset', userId: 7, loginEmail: 'super7@probe.test' })
    expect(world.user!.password).toBe(HASH)
    expect(sql[0]).toMatch(/^SELECT 1 FROM tb_user_credential/)          // pré-checagem SEM trava (L4 do gate socrático do P3)
    expect(sql[1]).toMatch(/tb_user_credential[\s\S]*FOR UPDATE/)          // a trava da CREDENCIAL (regra 12)
    expect(sql[2]).toMatch(/FROM `setes_central`\.tb_user WHERE id = \?/)  // o ator central, lido SOB a trava
    expect(sql[3]).toMatch(/kind = 'super'/)
    // D-EA7: o script define a senha pela MESMA peça — o instante T vai junto (as sessões anteriores do Super caem)
    // D-UC19 (CONV.E2.P7): a senha do script do Super é de TERCEIRO — o papel do operador ('O') vai no MESMO comando
    expect(sql[4]).toMatch(/UPDATE tb_user_credential SET password_hash = \?, password_set_at = \?, password_author_role = 'O',\s+updated_at = UTC_TIMESTAMP\(\)/)
    expect(sql[4]).not.toMatch(/activation_key|setes_central/)              // a credencial não tem activation_key; o central nunca é escrito
    expect(world.role).toBe('O')
    expect(sql).toHaveLength(5)                                            // o e-mail vem da linha TRAVADA (sem consulta à cadeia de cadastro)
  })

  it('D-EA23: o ato usa o e-mail de login da credencial TRAVADA (aparado) e o devolve; e-mail inválido, recusa sem escrita', async () => {
    for (const [email, chosen] of [
      ['Ana@Setes.com.br', 'Ana@Setes.com.br'],
      ['ana@setes.com.br ', 'ana@setes.com.br'],                            // espaço no fim: devolvido aparado
      ['a@x.test, b@y.test', null],                                         // gravado como lista: nenhum válido
      ['semarroba', null],                                                  // nenhum válido
      [' ana@setes.com.br', null],                                          // D-EA27: espaço no INÍCIO = recusa
    ] as const) {
      const world: World = { user: { id: 7, active: 'S', password: 'OLD' }, superLink: true, email }
      const { c } = conn(world)
      const v = await resetSuperPasswordTx(c, 7, HASH, c)
      if (chosen === null) {
        expect(v).toEqual({ status: 'no-login-email', userId: 7 })
        expect(world.user!.password).toBe('OLD')
      } else {
        expect(v).toEqual({ status: 'reset', userId: 7, loginEmail: chosen })
      }
    }
  })

  it('D-EA23: a peça pickLoginEmail é a regra única (1º válido aparado; nenhum = null)', () => {
    expect(pickLoginEmail(['  ', null, 'x', ' b@c.test ', 'd@e.test'])).toBe('d@e.test')   // D-EA27: espaço no INÍCIO = recusa
    expect(pickLoginEmail(['  ', null, 'x', 'b@c.test  ', 'd@e.test'])).toBe('b@c.test')   // o espaço do FIM é aparado
    expect(pickLoginEmail([])).toBeNull()
    expect(pickLoginEmail(['a@x, b@y'])).toBeNull()
  })

  it('D-EA20: Super ativo SEM e-mail de login → recusa `no-login-email` SEM escrita (a senha nova não serviria para entrar)', async () => {
    const world: World = { user: { id: 7, active: 'S', password: 'OLD' }, superLink: true, noLoginEmail: true }
    const { c, sql } = conn(world)
    await expect(resetSuperPasswordTx(c, 7, HASH, c)).resolves.toEqual({ status: 'no-login-email', userId: 7 })
    expect(world.user!.password).toBe('OLD')
    expect(sql.some(q => /^\s*UPDATE/.test(q))).toBe(false)
  })

  it('Super ativo SEM credencial viva → a MESMA recusa `no-login-email`, sem escrita (o script não cria credencial)', async () => {
    const world: World = { user: { id: 7, active: 'S', password: 'OLD' }, superLink: true, noCredential: true }
    const { c, sql } = conn(world)
    await expect(resetSuperPasswordTx(c, 7, HASH, c)).resolves.toEqual({ status: 'no-login-email', userId: 7 })
    expect(sql.some(q => /^\s*UPDATE/.test(q))).toBe(false)
  })

  it('admin/user (sem vínculo super na Setes): recusa SEM escrita', async () => {
    const world: World = { user: { id: 8, active: 'S', password: 'OLD' }, superLink: false }
    const { c, sql } = conn(world)
    await expect(resetSuperPasswordTx(c, 8, HASH, c)).resolves.toEqual({ status: 'not-super', userId: 8 })
    expect(world.user!.password).toBe('OLD')
    expect(sql.some(q => /^\s*UPDATE/.test(q))).toBe(false)              // (o `FOR UPDATE` da trava não é escrita)
  })

  it('conta inexistente/excluída: a MESMA recusa (not-super), sem consultar o vínculo', async () => {
    const { c, sql } = conn({ superLink: true })
    await expect(resetSuperPasswordTx(c, 999, HASH, c)).resolves.toEqual({ status: 'not-super', userId: 999 })
    expect(sql).toHaveLength(2)                                           // a trava da credencial + o ator (ausente) — nada mais
  })

  it('Super INATIVO: recusa sem escrita (reativar é ato pela tela, não deste script)', async () => {
    const world: World = { user: { id: 7, active: 'N', password: 'OLD' }, superLink: true }
    const { c } = conn(world)
    await expect(resetSuperPasswordTx(c, 7, HASH, c)).resolves.toEqual({ status: 'inactive', userId: 7 })
    expect(world.user!.password).toBe('OLD')
  })

  it('Super com VÍNCULO adormecido (tb_institution_has_user.active = N — o login dá 403): recusa `inactive` sem escrita (A-RS10, gates)', async () => {
    const world: World = { user: { id: 7, active: 'S', password: 'OLD' }, superLink: true, linkActive: 'N' }
    const { c, sql } = conn(world)
    await expect(resetSuperPasswordTx(c, 7, HASH, c)).resolves.toEqual({ status: 'inactive', userId: 7 })
    expect(world.user!.password).toBe('OLD')
    expect(sql.some(q => /^\s*UPDATE/.test(q))).toBe(false)
  })

  it('hash fora da forma da casa (senha em claro, minúsculas, outro tamanho) é recusado ANTES de tocar o banco', async () => {
    const { c, sql } = conn({ user: { id: 7, active: 'S', password: 'OLD' }, superLink: true })
    for (const bad of ['minha-senha', HASH.toLowerCase(), HASH.slice(0, 31), '', md5Password('qualquer')]) {   // D-EA9: o MD5 legado nunca é gravado
      await expect(resetSuperPasswordTx(c, 7, bad, c)).rejects.toThrow(/hash da senha fora da forma da casa/)
    }
    expect(sql).toEqual([])
  })

  it('a lista dos Supers lê o e-mail de login da CREDENCIAL (LEFT JOIN) e o passa pela pickLoginEmail', async () => {
    const query = jest.fn(async () => [[
      { id: 7, active: 'S', loginEmail: 'ana@setes.com.br ' }, { id: 9, active: 'N', loginEmail: null }, { id: 11, active: 'S', loginEmail: 'a@x, b@y' },
    ]])
    await expect(listSuperAccounts({ query } as any)).resolves.toEqual([
      { id: 7, active: 'S', loginEmail: 'ana@setes.com.br' }, { id: 9, active: 'N', loginEmail: null }, { id: 11, active: 'S', loginEmail: null },
    ])
    const [q, params] = (query.mock.calls[0] as unknown) as [string, unknown[]]
    expect(q).toMatch(/LEFT JOIN tb_user_credential c ON \(c\.tb_user_id = u\.id AND c\.deleted = 'N'\)/)
    expect(q).not.toMatch(/GROUP_CONCAT|tb_entity_has_mailing/)
    expect(params).toEqual([1])
  })

  it('senha inicial: 16 caracteres do alfabeto sem ambíguos, aleatória, e o hash é o da peça do login (scrypt — D-EA9)', async () => {
    const a = generateInitialPassword(), b = generateInitialPassword()
    expect(a).toHaveLength(INITIAL_PASSWORD_LENGTH)
    expect(a).toMatch(new RegExp(`^[${INITIAL_PASSWORD_ALPHABET}]{16}$`))
    expect(a).not.toMatch(/[0OIl1]/)
    expect(a).not.toBe(b)
    const h = await hashInitialPassword(a)
    expect(storedPasswordForm(h)).toBe('scrypt')
    expect((await checkPassword(a, h)).ok).toBe(true)
    expect(new Set(Array.from({ length: 50 }, () => generateInitialPassword())).size).toBe(50)
  })

  it('máscara do e-mail para o operador', () => {
    expect(maskEmail('valdo@setes.com.br')).toBe('v***@setes.com.br')
    expect(maskEmail(null)).toBe('(sem e-mail de login)')
    expect(maskEmail('semarroba')).toBe('***')
  })
})

// ---- D-RS7 (Valdo 2026-10-31): o alvo NOMEADO vale também entre 2+ Supers ATIVOS; sem nome, recusa; nenhuma recusa aponta tela -----
describe('D-RS7 — escolha do alvo (pickSuperTarget)', () => {
  const A: SuperAccount = { id: 7, active: 'S', loginEmail: 'ana@setes.com.br' }
  const B: SuperAccount = { id: 9, active: 'S', loginEmail: 'bia@setes.com.br' }
  const I: SuperAccount = { id: 11, active: 'N', loginEmail: 'ivo@setes.com.br' }
  const refusalOf = (c: ReturnType<typeof pickSuperTarget>) => ('refusal' in c ? c.refusal : undefined)

  it('S1: 2+ Supers ATIVOS sem nome → recusa, pede o nome e NÃO cita tela nenhuma', () => {
    const r = refusalOf(pickSuperTarget([A, B, I], {}))
    expect(r).toMatch(/há 2 Supers ATIVOS \(ids 7, 9\)/)
    expect(r).toMatch(/--user-id .* --email/)
    expect(r).not.toMatch(/tela/i)
  })

  it('S2: 2+ ativos com --user-id de um deles → o alvo é aquele, e só ele', () => {
    expect(pickSuperTarget([A, B], { userId: 9 })).toEqual({ target: B })
    expect(pickSuperTarget([A, B], { userId: 7 })).toEqual({ target: A })
  })

  it('S3: 2+ ativos com --email (sem caixa) → o alvo; e-mail de quem não é Super (ou de 2 Supers) → recusa', () => {
    expect(pickSuperTarget([A, B], { email: 'BIA@setes.com.br' })).toEqual({ target: B })
    expect(refusalOf(pickSuperTarget([A, B], { email: 'outro@setes.com.br' }))).toMatch(/nenhum Super \(ou mais de um\)/)
    const twin: SuperAccount = { id: 12, active: 'S', loginEmail: 'ana@setes.com.br' }
    expect(refusalOf(pickSuperTarget([A, twin], { email: 'ana@setes.com.br' }))).toMatch(/nenhum Super \(ou mais de um\)/)
  })

  it('S3b: --user-id de quem não é Super → recusa', () => {
    expect(refusalOf(pickSuperTarget([A, B], { userId: 999 }))).toMatch(/não é Super/)
  })

  it('S4: o inativo nomeado vira alvo do ENSAIO (o ato o recusa — D-RS16); sem nome e sem ativo, recusa sem reativar', () => {
    expect(pickSuperTarget([A, I], { userId: 11 })).toEqual({ target: I })
    expect(refusalOf(pickSuperTarget([I], {}))).toMatch(/nenhum Super ATIVO \(1 inativo\(s\)\).*não reativa/)
    expect(refusalOf(pickSuperTarget([], {}))).toMatch(/nenhum Super vivo/)
  })

  it('um só ativo continua implícito (com inativos na lista)', () => {
    expect(pickSuperTarget([A, I], {})).toEqual({ target: A })
  })

  it('--email vazio/só espaços nunca casa (nem o Super SEM e-mail de login); espaços em volta do e-mail não importam', () => {
    const semEmail: SuperAccount = { id: 3, active: 'S', loginEmail: null }
    expect(refusalOf(pickSuperTarget([semEmail, A], { email: '' }))).toMatch(/--email exige/)
    expect(refusalOf(pickSuperTarget([semEmail, A], { email: '   ' }))).toMatch(/--email exige/)
    expect(pickSuperTarget([semEmail, A, B], { email: '  Ana@Setes.com.br ' })).toEqual({ target: A })
  })

  it('a saída do Super inativo é a REAL: com outro ativo, a tela; sem outro ativo, só SQL manual (D-RS16) — nunca "nomeie o alvo"', () => {
    expect(inactiveTargetExit([A, I], I)).toMatch(/tela de Usuários \(outro Super ativo\)/)
    expect(inactiveTargetExit([I], I)).toMatch(/SQL manual do operador/)
    expect(inactiveTargetExit([I], I)).not.toMatch(/tela de Usuários \(outro/)
    const r = refusalOf(pickSuperTarget([I], {}))
    expect(r).toMatch(/SQL manual do operador/)
    expect(r).not.toMatch(/nomeie o alvo/)
  })
})

// ---- D-RS13 (Valdo 2026-10-31): depois de gravar, aviso NEUTRO ao e-mail de login do Super; falha do envio = log, a troca fica -------
describe('D-RS13 — aviso ao Super pela src/mail/mailer', () => {
  const send = mailer.sendMail as jest.Mock
  const configured = mailer.isMailerConfigured as jest.Mock
  const production = mailer.isProduction as jest.Mock
  const AT = new Date('2026-11-01T18:42:30Z')
  const SUPER: SuperAccount = { id: 7, active: 'S', loginEmail: 'ana@setes.com.br' }
  beforeEach(() => {
    send.mockReset().mockResolvedValue(undefined)
    configured.mockReset().mockReturnValue(true)
    production.mockReset().mockReturnValue(false)
    ;(logger.error as jest.Mock).mockClear(); (logger.warn as jest.Mock).mockClear(); (logger.info as jest.Mock).mockClear()
  })

  it('o instante vai na parede da zona, em pt-BR e com o nome da zona; zona inválida cai na padrão', () => {
    expect(wallTimeInZone(AT, 'America/Sao_Paulo')).toBe('01/11/2026 15:42 (fuso America/Sao_Paulo)')
    expect(wallTimeInZone(AT, 'America/Manaus')).toBe('01/11/2026 14:42 (fuso America/Manaus)')
    expect(wallTimeInZone(AT, 'Lua/Crateras')).toBe('01/11/2026 15:42 (fuso America/Sao_Paulo)')
  })

  it('S5: UM e-mail ao e-mail de login GRAVADO, assunto próprio, texto neutro com o instante — sem link e sem senha', async () => {
    await expect(sendSuperResetNotice(SUPER, AT, 'America/Sao_Paulo')).resolves.toBe('sent')
    expect(send).toHaveBeenCalledTimes(1)
    const msg = send.mock.calls[0][0]
    expect(msg.to).toBe('ana@setes.com.br')
    expect(msg.subject).toBe(SUPER_RESET_NOTICE_SUBJECT)
    expect(msg.text).toBe(superResetNoticeText(AT, 'America/Sao_Paulo'))
    expect(msg.text).toMatch(/redefinida pelo operador do servidor em 01\/11\/2026 15:42 \(fuso America\/Sao_Paulo\)/)
    expect(msg.text).toMatch(/Se você não reconhece esta troca, avise/)
    for (const body of [msg.text, msg.html]) {
      expect(body).not.toMatch(/https?:\/\/|href=|www\./i)                // A-RS7: sem link de ação
      expect(body).not.toMatch(new RegExp(`[${INITIAL_PASSWORD_ALPHABET}]{16}`))   // nada com a forma da senha inicial
    }
    expect(sendSuperResetNotice.length).toBe(3)                           // a peça nem recebe a senha (conta, instante, zona)
  })

  it('S7: falha do envio → log de erro e "failed"; a peça NUNCA lança (a troca já gravada fica)', async () => {
    send.mockRejectedValue(Object.assign(new Error('ECONNREFUSED smtp'), { code: 'ESOCKET' }))
    await expect(sendSuperResetNotice(SUPER, AT, 'America/Sao_Paulo')).resolves.toBe('failed')
    expect(logger.error).toHaveBeenCalledWith(expect.stringMatching(/D-RS13: falha no envio/),
      expect.objectContaining({ userId: 7, to: 'a***@setes.com.br', code: 'ESOCKET' }))
  })

  it('D-EA24: envio preso além do teto → "unconfirmed" no teto (a senha pode aparecer); a confirmação TARDIA vai ao log', async () => {
    let finish!: () => void
    send.mockReturnValue(new Promise<void>(r => { finish = r }))
    const started = Date.now()
    await expect(sendSuperResetNotice(SUPER, AT, 'America/Sao_Paulo', 80)).resolves.toBe('unconfirmed')
    expect(Date.now() - started).toBeLessThan(2000)
    expect(logger.warn).toHaveBeenCalledWith(expect.stringMatching(/D-EA24: aviso ao Super NÃO confirmado/), { userId: 7, to: 'a***@setes.com.br' })
    finish()
    await new Promise(r => setImmediate(r))
    expect(logger.info).toHaveBeenCalledWith(expect.stringMatching(/confirmado DEPOIS do teto/), { userId: 7, to: 'a***@setes.com.br' })
  })

  it('D-EA24: envio que FALHA depois do teto → erro tardio no log, mascarado, sem rejeição solta', async () => {
    let fail!: (e: Error) => void
    send.mockReturnValue(new Promise<void>((_, rej) => { fail = rej }))
    await expect(sendSuperResetNotice(SUPER, AT, 'America/Sao_Paulo', 50)).resolves.toBe('unconfirmed')
    fail(Object.assign(new Error('550 <ana@setes.com.br> rejected'), { code: 'EENVELOPE' }))
    await new Promise(r => setImmediate(r))
    const [, meta] = (logger.error as jest.Mock).mock.calls.find(([m]) => /FALHOU depois do teto/.test(m))!
    expect(meta).toEqual(expect.objectContaining({ userId: 7, to: 'a***@setes.com.br', code: 'EENVELOPE' }))
    expect(JSON.stringify(meta)).not.toMatch(/ana@setes/)
  })

  it('D-EA24: envio que responde ANTES do teto → "sent" e o relógio é desligado (nada fica pendurado)', async () => {
    const clear = jest.spyOn(global, 'clearTimeout')
    await expect(sendSuperResetNotice(SUPER, AT, 'America/Sao_Paulo', 60_000)).resolves.toBe('sent')
    expect(clear).toHaveBeenCalled()
    clear.mockRestore()
  })

  it('D-EA24: o teto padrão é 60 s', () => {
    expect(SUPER_NOTICE_CAP_MS).toBe(60_000)
  })

  it('D-EA21: o erro do SMTP que traz o endereço vai ao log com o endereço MASCARADO', async () => {
    send.mockRejectedValue(Object.assign(new Error('Can\'t send mail - all recipients were rejected: 550 <ana@setes.com.br>: Recipient address rejected'),
      { code: 'EENVELOPE', responseCode: 550, rejected: ['ana@setes.com.br'], response: '550 <ana@setes.com.br>' }))
    await expect(sendSuperResetNotice(SUPER, AT, 'America/Sao_Paulo')).resolves.toBe('failed')
    const [, meta] = (logger.error as jest.Mock).mock.calls.find(([m]) => /D-RS13: falha no envio/.test(m))!
    expect(meta).toEqual(expect.objectContaining({ code: 'EENVELOPE', responseCode: 550 }))
    expect(meta.message).toMatch(/a\*\*\*@setes\.com\.br/)
    expect(JSON.stringify(meta)).not.toMatch(/ana@setes/)
  })

  it('S8: dev sem SMTP → o texto vai ao log ("logged"), com o e-mail MASCARADO e sem a senha', async () => {
    configured.mockReturnValue(false)
    await expect(sendSuperResetNotice(SUPER, AT, 'America/Sao_Paulo')).resolves.toBe('logged')
    const [, meta] = (logger.info as jest.Mock).mock.calls.find(([m]) => /D-RS13: aviso ao Super \(modo dev/.test(m))!
    expect(meta.to).toBe('a***@setes.com.br')
    expect(JSON.stringify(meta)).not.toMatch(/ana@setes/)
  })

  it('produção sem SMTP (o script roda fora do boot) → "failed" com erro no log, nunca "foi ao log"', async () => {
    configured.mockReturnValue(false); production.mockReturnValue(true)
    await expect(sendSuperResetNotice(SUPER, AT, 'America/Sao_Paulo')).resolves.toBe('failed')
    expect(logger.error).toHaveBeenCalledWith(expect.stringMatching(/SMTP ausente em PRODUÇÃO/), expect.anything())
    expect(logger.info).not.toHaveBeenCalled()
  })

  it('e-mail de login GRAVADO que não é UM endereço válido (lista "a@x, b@y", lixo) → "failed", nenhum envio (ADV-RS13-02)', async () => {
    for (const bad of ['ana@setes.com.br, intruso@evil.test', 'ana@setes.com.br;b@x.test', 'Ana <ana@setes.com.br>', 'semarroba']) {
      send.mockClear()
      await expect(sendSuperResetNotice({ ...SUPER, loginEmail: bad }, AT, 'America/Sao_Paulo')).resolves.toBe('failed')
      expect(send).not.toHaveBeenCalled()
    }
  })

  it('Super sem e-mail de login → "no-email", nenhum envio, aviso no log', async () => {
    await expect(sendSuperResetNotice({ id: 8, active: 'S', loginEmail: null }, AT, 'America/Sao_Paulo')).resolves.toBe('no-email')
    expect(send).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(expect.stringMatching(/sem e-mail de login/), { userId: 8 })
  })

  it('a zona do aviso é a PADRÃO da casa (a auth-api não lê o schema do cliente — a config time_zone do estabelecimento fica no setes-api)', async () => {
    expect(DEFAULT_TIME_ZONE).toBe('America/Sao_Paulo')
    await expect(setesInstitutionZone()).resolves.toBe('America/Sao_Paulo')
  })

  it('S6 (cerca): no script o aviso sai DEPOIS do COMMIT, FORA do withDeadlockRetry e ANTES da senha impressa (D-EA19)', () => {
    const src = fs.readFileSync(path.join(REPO, 'scripts', 'reset-super-password.ts'), 'utf8').replace(/\r\n/g, '\n')
    const retryStart = src.indexOf('withDeadlockRetry(')
    const retryEnd = src.indexOf('\n  })\n', retryStart)
    const call = src.indexOf('sendSuperResetNotice(')
    const gate = src.indexOf("if (verdict.status !== 'reset')")
    const printed = src.indexOf('console.log(`\\n     ${password}\\n`)')
    // gate socrático (LOW-4): âncora que sumir (indexOf = -1) falha ALTO — a cerca nunca passa calada
    for (const anchor of [retryStart, call, gate, printed]) expect(anchor).toBeGreaterThan(0)
    expect(retryEnd).toBeGreaterThan(retryStart)
    expect(call).toBeGreaterThan(retryEnd)                                 // fora (depois) do bloco da retentativa
    expect(call).toBeGreaterThan(gate)                                     // só com a troca gravada
    expect(call).toBeLessThan(printed)                                     // D-EA19: o aviso PRECEDE a senha na tela
    expect(src.slice(retryStart, retryEnd)).not.toMatch(/sendMail|sendSuperResetNotice/)
  })
})
