/// <reference types="jest" />
// Os GATILHOS DE CONGELAMENTO dos schemas de cliente (auth-api:AUTH.E2.P7.T10; escolha 15 da ficha
// `ficha-auth-e2-p7-gates-passeio-publicacao.md` §3): o ato da janela confere, em todo schema de cliente vivo, os seis gatilhos que a
// migration 091 do setes-api cria (`tb_institution_has_interface` e `tb_user_has_privilege`, antes de INSERT, UPDATE e DELETE). A lista é a
// constante TENANT_FREEZE_TRIGGERS do `src/ops/window-act.ts` (o jest ao vivo não lê a pasta irmã: lá os gêmeos recebem gatilhos de mentira
// com esses nomes); esta cerca a confere contra a 091 da irmã. Só LÊ o setes-api (D-GP55). Rodar: `npm run test:fence` (aponte
// SETES_API_DIR para o ramo que traz a 091; sem a irmã ou sem a 091, reprova). Desde a D-AU60 o ato confere também o CORPO de cada um
// (PADROES §11 regra 15): a constante TENANT_FREEZE_BODY é o corpo de cada CREATE da 091, normalizado como o ato o compara.
import fs from 'fs'
import path from 'path'
import { requireSibling } from '../test-setup/registry-fence'
import { splitStatements } from 'setes-db/migrations'
import { TENANT_FREEZE_TRIGGERS, TENANT_FREEZE_BODY } from '../ops/window-act'
import { normalizeTriggerBody } from '../access-write/cutover-probe'

const ROOT = path.resolve(__dirname, '..', '..')
const MIGRATION_091 = path.join('src', 'migrations', 'sql', '091_access_write_freeze.sql')

let created: { name: string; timing: string; event: string; table: string }[] = []
let bodies: Record<string, string> = {}

beforeAll(() => {
  const setes = requireSibling(ROOT, 'setes-api', 'src/gateway/router.ts')
  const sql = fs.readFileSync(path.join(setes, MIGRATION_091), 'utf8').replace(/^--.*$/gm, '')
  created = [...sql.matchAll(/CREATE\s+TRIGGER\s+`?([a-z0-9_]+)`?\s+(BEFORE|AFTER)\s+(INSERT|UPDATE|DELETE)\s+ON\s+`?([a-z0-9_]+)`?/gi)]
    .map(m => ({ name: m[1], timing: m[2].toUpperCase(), event: m[3].toUpperCase(), table: m[4] }))
  bodies = Object.fromEntries(splitStatements(sql)
    .map(st => /^CREATE\s+TRIGGER\s+`?([a-z0-9_]+)`?\s+BEFORE\s+\w+\s+ON\s+`?\w+`?\s+FOR\s+EACH\s+ROW\s+([\s\S]+)$/i.exec(st.trim()))
    .filter((m): m is RegExpExecArray => !!m).map(m => [m[1], normalizeTriggerBody(m[2])]))
})

it('a 091 da irmã cria exatamente os seis gatilhos da constante, pelo nome', () => {
  expect(created.map(t => t.name).sort()).toEqual([...TENANT_FREEZE_TRIGGERS].sort())
})

it('cada nome diz a tabela e o evento do gatilho que a 091 cria (BEFORE)', () => {
  const ev: Record<string, string> = { bi: 'INSERT', bu: 'UPDATE', bd: 'DELETE' }
  for (const t of created) {
    const m = /^tg_auth_a2_(.+)_(bi|bu|bd)$/.exec(t.name)
    expect([t.name, m?.[1], m ? ev[m[2]] : null, t.timing]).toEqual([t.name, t.table, t.event, 'BEFORE'])
  }
})

it('o corpo de cada um é o da constante que o ato compara (D-AU60)', () => {
  expect(Object.keys(bodies).sort()).toEqual([...TENANT_FREEZE_TRIGGERS].sort())
  for (const name of TENANT_FREEZE_TRIGGERS) expect([name, bodies[name]]).toEqual([name, TENANT_FREEZE_BODY])
})
