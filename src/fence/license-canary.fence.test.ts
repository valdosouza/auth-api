/// <reference types="jest" />
// CANÁRIO da regra da licença (auth-api:AUTH.E2.P7.T11, D-AU46; escolha 4 da ficha `ficha-auth-e2-p7-gates-passeio-publicacao.md` §3):
// o `licensedKeys` (`src/access/access.ts`) COPIA o ramo de licença da `vw_user_reach` — interface viva NÃO delegável do catálogo × a linha
// VIVA de `tb_institution_has_interface` do estabelecimento. A fonte é a migration 075 do setes-api; a auth-api tem o texto da view em
// `src/access-views/text.ts`. Mudou num dos três, revise os outros. Molde: fiscal-api v7.0.0 `deploy-e1-p4.test.ts:116-126`.
// Só LÊ o setes-api irmão (D-GP55). Rodar: `npm run test:fence` (aponte SETES_API_DIR; sem a irmã, reprova).
import fs from 'fs'
import path from 'path'
import { requireSibling } from '../test-setup/registry-fence'
import { VW_USER_REACH } from '../access-views/text'

const ROOT = path.resolve(__dirname, '..', '..')
const flat = (s: string) => s.replace(/\s+/g, ' ')

/** O SQL do ramo de licença, já sem quebra de linha, como a 075 o escreve (a auth-api troca só o prefixo do schema e o central). */
const LICENSE_JOIN = "LEFT JOIN `tb_institution_has_interface` ihi ON ihi.`tb_institution_id` = l.`tb_institution_id` "
  + "AND ihi.`tb_interface_id` = c.`tb_interface_id` AND ihi.`active` = 'S' AND ihi.`deleted` = 'N'"
const LICENSE_BRANCH = "OR (c.`delegable` = 'N' AND ihi.`tb_interface_id` IS NOT NULL)"
const CATALOG = 'CROSS JOIN `setes_central`.`vw_interface_catalog` c'

let reach075 = ''

beforeAll(() => {
  const setes = requireSibling(ROOT, 'setes-api', 'src/gateway/router.ts')
  const sql = flat(fs.readFileSync(path.join(setes, 'src', 'migrations', 'sql', '075_user_access_views.sql'), 'utf8'))
  reach075 = sql.slice(sql.indexOf('VIEW `vw_user_reach`'), sql.indexOf('VIEW `vw_user_access`'))
})

it('a 075 do setes-api: o ramo de licença da vw_user_reach é o que o leitor copia', () => {
  expect(reach075.length).toBeGreaterThan(100)
  expect(reach075).toContain(LICENSE_JOIN)
  expect(reach075).toContain(LICENSE_BRANCH + ';')
  expect(reach075).toContain(CATALOG)
})

it('o texto da view na auth-api (src/access-views/text.ts) tem o mesmo ramo de licença', () => {
  const text = flat(VW_USER_REACH).replace(/__T__/g, '').replace(/__CENTRAL__/g, 'setes_central')
  expect(text).toContain(LICENSE_JOIN)
  expect(text).toContain(LICENSE_BRANCH)
  expect(text).toContain(CATALOG)
})

it('o licensedKeys (src/access/access.ts) lê a mesma regra: catálogo NÃO delegável × a linha viva do estabelecimento', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'access', 'access.ts'), 'utf8')
  const start = src.indexOf('export async function licensedKeys(')
  const body = flat(src.slice(start, src.indexOf('\n}\n', start)))
  expect(start).toBeGreaterThan(0)
  expect(body).toContain("JOIN setes_central.${ACCESS_VIEWS.interfaceCatalog} c ON c.delegable = 'N'")
  expect(body).toContain("ON ihi.tb_institution_id = i.id AND ihi.tb_interface_id = c.tb_interface_id AND ihi.active = 'S' AND ihi.deleted = 'N'")
  expect(body).not.toMatch(/delegable = 'S'/)
})
