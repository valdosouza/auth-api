// O VETOR do `GET /v1/access` (auth-api:AUTH.E2.P5, mudança 4): três sessões (super, admin, usuário) e as linhas que a `vw_user_access`
// devolveria, com a resposta que a auth-api dá — o contrato com o app (`setes-app:AUTH.E3`). Reproduzível: `groupAccessRows` puro.
import { groupAccessRows, type AccessRow, type AccessVerdictResponse } from './verdict'
import { isAdmin, isSuper } from '../http/guards'
import type { LiveSession } from '../access/session'

interface Case { name: string; session: LiveSession; rows: AccessRow[]; response: AccessVerdictResponse }

const r = (id: number, key: string, privilege: string): AccessRow => ({ tb_interface_id: id, interface_key: key, privilege })
const SESSIONS: Record<string, LiveSession> = {
  super: { institutionId: 1, userId: 100, schemaName: 'setes_setes', profile: 'super', vendor: true },
  admin: { institutionId: 7, userId: 130, schemaName: 'setes_acme', profile: 'admin', vendor: false },
  user:  { institutionId: 7, userId: 40, schemaName: 'setes_acme', profile: 'user', vendor: false },
}
const ROWS: Record<string, AccessRow[]> = {
  super: [r(14, 'institution-interfaces', 'VISUALIZAR'), r(10, 'customers', 'VISUALIZAR'), r(14, 'institution-interfaces', 'ALTERAR'),
    r(10, 'customers', 'INSERIR'), r(11, 'sales', 'CONFIGURAR'), r(11, 'sales', 'VISUALIZAR')],
  admin: [r(11, 'sales', 'VISUALIZAR'), r(10, 'customers', 'ALTERAR'), r(10, 'customers', 'VISUALIZAR'), r(11, 'sales', 'CONFIGURAR'),
    r(10, 'customers', 'INSERIR')],
  // o descarte: verbo fora do vocabulário, verbo com espaço, chave fora da forma
  user:  [r(10, 'customers', 'VISUALIZAR'), r(10, 'customers', 'INSERIR'), r(10, 'customers', 'APROVAR'), r(11, 'sales', 'VISUALIZAR '),
    r(12, 'Reports', 'VISUALIZAR'), r(11, 'sales', 'CONFIGURAR')],
}

export function accessVector(): { cases: Case[] } {
  return {
    cases: Object.keys(SESSIONS).map(name => {
      const s = SESSIONS[name]
      return { name, session: s, rows: ROWS[name], response: {
        profile: s.profile, vendor: s.vendor, isSuper: isSuper(s), isAdmin: isAdmin(s), interfaces: groupAccessRows(ROWS[name]) } }
    }),
  }
}
