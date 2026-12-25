/// <reference types="jest" />
// auth-api:AUTH.E3.P3 (PM-35), T1: o par tela × privilégio grava com o GRANT por coluna, SEM `INSERT … ON DUPLICATE KEY UPDATE`.
// O `auth_api` tem UPDATE só em `active`, `deleted` e `updated_at` de `tb_interface_has_privilege` (`ops/grants.sql:92-95`) e o MariaDB
// recusa o `ON DUPLICATE` com 1143 em `tb_interface_id` (o 500 do `POST /v1/interfaces`, achado de 2026-12-25). O SQL novo: UPDATE de
// reativar os pares da lista, SELECT dos que existem, INSERT puro dos que faltam (um por par; se der 1062 numa corrida, o UPDATE de
// reativar só daquele par), UPDATE de desativar o resto. A conexão aqui é falsa: o que se prova é a forma e a ordem do SQL; o
// comportamento no banco é do caso `registry.live` e do `grants.live` (`it` do par). Ficha:
// Vault/projetos/auth-api/SUBJECT/AUTH/ficha-auth-e3-p3-par-tela-privilegio-sem-odku.md (§6 mudança 1).
import type { Queryable } from '../db/connection'
import { syncInterfacePrivileges } from '../registry/registry.repository'

const IFACE = 500

type Call = { sql: string; params: unknown[] }

/** Conexão falsa: grava o SQL (espaços normalizados) e responde o SELECT com os pares dados; `failInsert` faz o INSERT do privilégio dar erro. */
function fakeConn(existing: number[], failInsert: Record<number, { errno: number; code: string }> = {}) {
  const calls: Call[] = []
  const conn = {
    query: jest.fn(async (rawSql: string, params: unknown[] = []) => {
      const sql = rawSql.replace(/\s+/g, ' ').trim()
      calls.push({ sql, params })
      if (/^SELECT /.test(sql)) return [existing.map(tb_privilege_id => ({ tb_privilege_id })), []]
      if (/^INSERT /.test(sql)) {
        const err = failInsert[Number(params[1])]
        if (err) throw Object.assign(new Error(`falha ${err.errno}`), err)
      }
      return [{ affectedRows: 0 }, []]
    }),
  }
  return { conn: conn as unknown as Queryable, calls }
}

/** O papel de cada SQL na sequência (a forma, sem o nome do banco). */
function shape(sql: string): string {
  if (/^INSERT INTO \S+\.tb_interface_has_privilege /.test(sql)) return 'inserir'
  if (/^SELECT /.test(sql)) return 'ler'
  if (/SET active = 'S', deleted = 'N', updated_at = NOW\(\) WHERE tb_interface_id = \? AND tb_privilege_id IN \(\?\)$/.test(sql)) return 'reativar-lista'
  if (/SET active = 'S', deleted = 'N', updated_at = NOW\(\) WHERE tb_interface_id = \? AND tb_privilege_id = \?$/.test(sql)) return 'reativar-par'
  if (/SET deleted = 'S', updated_at = NOW\(\) WHERE tb_interface_id = \? AND deleted = 'N' AND tb_privilege_id NOT IN \(\?\)$/.test(sql)) return 'desativar-resto'
  if (/SET deleted = 'S', updated_at = NOW\(\) WHERE tb_interface_id = \? AND deleted = 'N'$/.test(sql)) return 'desativar-tudo'
  return `outro: ${sql}`
}
const shapes = (calls: Call[]) => calls.map(c => shape(c.sql))

describe('syncInterfacePrivileges sem ON DUPLICATE KEY (AUTH.E3.P3)', () => {
  it('(a) nenhum SQL gravado contém ON DUPLICATE, em nenhum dos ramos', async () => {
    for (const [existing, ids] of [[[2], [2, 3]], [[], [4, 5]], [[2, 3], [2, 3]], [[], []]] as [number[], number[]][]) {
      const { conn, calls } = fakeConn(existing)
      await syncInterfacePrivileges(conn, IFACE, ids)
      expect(calls.length).toBeGreaterThan(0)
      for (const c of calls) expect(c.sql).not.toMatch(/ON DUPLICATE/i)
    }
  })

  it('(b) existe o par 2, pedidos [2, 3]: reativa a lista, lê os existentes, insere só o 3, desativa o resto', async () => {
    const { conn, calls } = fakeConn([2])
    await syncInterfacePrivileges(conn, IFACE, [2, 3])
    expect(shapes(calls)).toEqual(['reativar-lista', 'ler', 'inserir', 'desativar-resto'])
    expect(calls[0].params).toEqual([IFACE, [2, 3]])
    expect(calls[2].params).toEqual([IFACE, 3])
    expect(calls[3].params).toEqual([IFACE, [2, 3]])
  })

  it('(c) nada existe, pedidos [4, 5]: um INSERT para cada par, com os parâmetros certos', async () => {
    const { conn, calls } = fakeConn([])
    await syncInterfacePrivileges(conn, IFACE, [4, 5])
    expect(shapes(calls)).toEqual(['reativar-lista', 'ler', 'inserir', 'inserir', 'desativar-resto'])
    expect(calls[2].params).toEqual([IFACE, 4])
    expect(calls[3].params).toEqual([IFACE, 5])
  })

  it('(d) tudo existe: nenhum INSERT', async () => {
    const { conn, calls } = fakeConn([2, 3])
    await syncInterfacePrivileges(conn, IFACE, [2, 3])
    expect(shapes(calls)).toEqual(['reativar-lista', 'ler', 'desativar-resto'])
  })

  it('(e) lista vazia: só o UPDATE de desativar a tela inteira, sem SELECT nem INSERT', async () => {
    const { conn, calls } = fakeConn([])
    await syncInterfacePrivileges(conn, IFACE, [])
    expect(shapes(calls)).toEqual(['desativar-tudo'])
    expect(calls[0].params).toEqual([IFACE])
  })

  it('(f) pedidos [7, 7]: um só INSERT, com [interface, 7] (a repetição é aceita em silêncio, como antes)', async () => {
    const { conn, calls } = fakeConn([])
    await syncInterfacePrivileges(conn, IFACE, [7, 7])
    expect(shapes(calls)).toEqual(['reativar-lista', 'ler', 'inserir', 'desativar-resto'])
    expect(calls[2].params).toEqual([IFACE, 7])
  })

  it('(g) cada SQL cita só tb_interface_has_privilege e as colunas do GRANT (tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted)', async () => {
    const allowed = new Set(['tb_interface_has_privilege', 'tb_interface_id', 'tb_privilege_id', 'active', 'created_at', 'updated_at', 'deleted'])
    // só tabela e coluna importam aqui: o `ON DUPLICATE` é do (a), então as palavras dele não reprovam o (g)
    const keywords = new Set(['insert', 'into', 'values', 'update', 'set', 'where', 'and', 'not', 'in', 'select', 'from', 'now', 'on', 'duplicate', 'key'])
    for (const [existing, ids] of [[[2], [2, 3]], [[], [4, 5]], [[], []]] as [number[], number[]][]) {
      const { conn, calls } = fakeConn(existing)
      await syncInterfacePrivileges(conn, IFACE, ids)
      for (const c of calls) {
        const words = c.sql.replace(/'[^']*'/g, '').replace(/`[^`]*`\./g, '').match(/[a-z_][a-z0-9_]*/gi) ?? []
        for (const w of words) {
          const lw = w.toLowerCase()
          if (!keywords.has(lw)) expect(allowed).toContain(lw)
        }
      }
    }
  })

  it('(h) o INSERT do 3 dá 1062 (corrida): reativa só o par (interface, 3), não lança e o INSERT do 4 segue', async () => {
    const { conn, calls } = fakeConn([], { 3: { errno: 1062, code: 'ER_DUP_ENTRY' } })
    await expect(syncInterfacePrivileges(conn, IFACE, [3, 4])).resolves.toBeUndefined()
    expect(shapes(calls)).toEqual(['reativar-lista', 'ler', 'inserir', 'reativar-par', 'inserir', 'desativar-resto'])
    expect(calls[2].params).toEqual([IFACE, 3])
    expect(calls[3].params).toEqual([IFACE, 3])
    expect(calls[4].params).toEqual([IFACE, 4])
  })

  it('(i) o INSERT dá 1452 (privilégio inexistente): o erro sobe, o UPDATE de reativar e o SELECT rodaram ANTES e nada roda depois', async () => {
    const { conn, calls } = fakeConn([], { 5: { errno: 1452, code: 'ER_NO_REFERENCED_ROW_2' } })
    await expect(syncInterfacePrivileges(conn, IFACE, [5])).rejects.toMatchObject({ errno: 1452 })
    expect(shapes(calls)).toEqual(['reativar-lista', 'ler', 'inserir'])
  })
})
