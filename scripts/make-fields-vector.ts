// Gera o VETOR DA IGUALDADE do `auth-api/fields` (auth-api:AUTH.E2.P4.T5; D-CF10, D-AU25): `contract/fields-vector.json`.
//
// As SAÍDAS são calculadas UMA vez pelo pacote publicado do núcleo, `fiscal-api-6.1.0.tgz` (o que o setes-api usa hoje, no `vendor/` dele),
// e nunca pelo código da auth-api: o teste `src/__tests__/fields-t5.test.ts` prova que `src/fields` dá, caso a caso, a saída gravada. O
// script só LÊ o `.tgz` (desempacota em memória o `package/dist/fields/fields.js`, grava numa pasta temporária, carrega e apaga) e grava o
// sha256 dele no vetor — molde do `contract/token-vector.json`.
//
// Entradas: os casos do teste portado (`fiscal-api src/__tests__/campos-e1-p1-fields.test.ts` @ v6.1.0, só os que o JSON representa) e uma
// GRADE sobre o catálogo das telas que saem para a auth-api (`users`, `privileges`, `interfaces` — `D:\Analise\Gestao2027\sql\
// 07_interface_fields_seed.sql:47-84`) × o ajuste do cliente (obrigatório `S`/`N`/null/ausente, com legenda e máscara) × payloads.
//
// Uso: npx tsx scripts/make-fields-vector.ts <caminho do fiscal-api-6.1.0.tgz>      (npm run contract:fields -- <caminho>)
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createHash } from 'crypto'
import { gunzipSync } from 'zlib'

type Flag = 'S' | 'N'
interface Cat { fieldName: string; tableName: string | null; kind: string; required: Flag }
interface Adj { fieldName: string; fieldCaption: string | null; required: Flag | null; mask: string | null }

const MODULE = 'package/dist/fields/fields.js'

/** O arquivo [wanted] de dentro de um `.tgz` (ustar do `npm pack`), sem ferramenta externa. */
export function fileFromTgz(tgz: Buffer, wanted: string): Buffer {
  const tar = gunzipSync(tgz)
  let off = 0
  while (off + 512 <= tar.length) {
    const h = tar.subarray(off, off + 512)
    const name = h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '')
    if (name === '') break
    const prefix = h.subarray(345, 500).toString('utf8').replace(/\0.*$/s, '')
    const size = parseInt(h.subarray(124, 136).toString('utf8').replace(/\0.*$/s, '').trim() || '0', 8)
    const type = String.fromCharCode(h[156] || 48)
    const full = prefix ? `${prefix}/${name}` : name
    if (full === wanted && (type === '0' || type === '\0')) return Buffer.from(tar.subarray(off + 512, off + 512 + size))
    off += 512 + Math.ceil(size / 512) * 512
  }
  throw new Error(`${wanted} não está no pacote`)
}

const cat = (fieldName: string, required: Flag, kind = 'String', tableName: string | null = 'tb_x'): Cat => ({ fieldName, tableName, kind, required })
const adj = (fieldName: string, required: Flag | null, fieldCaption: string | null = null, mask: string | null = null): Adj =>
  ({ fieldName, fieldCaption, required, mask })

/** O catálogo do seed 07 das três telas que saem (linhas 47-84). */
const SCREENS: Record<string, Cat[]> = {
  privileges: [cat('id', 'S', 'Integer', 'tb_privilege'), cat('description', 'S', 'String', 'tb_privilege')],
  interfaces: [
    cat('id', 'S', 'Integer', 'tb_interface'), cat('group_default', 'N', 'String', 'tb_interface'), cat('i18n_key', 'N', 'String', 'tb_interface'),
    cat('description', 'S', 'String', 'tb_interface'), cat('kind', 'N', 'String', 'tb_interface'), cat('position', 'N', 'String', 'tb_interface'),
  ],
  users: [
    cat('id', 'S', 'Integer', 'tb_user'), cat('name_company', 'S', 'String', 'tb_entity'), cat('nick_trade', 'S', 'String', 'tb_entity'),
    cat('email', 'S', 'String', 'tb_mailing'), cat('password', 'N', 'String', 'tb_user'), cat('active', 'N', 'Boolean', 'tb_user'),
  ],
}

interface ResolveCase { name: string; catalog: Cat[]; adjustment: Adj[] }
interface MissingCase extends ResolveCase { values: Record<string, unknown>; payloadPaths?: Record<string, string>; onlyFields?: string[] }

function inputs(): { resolve: ResolveCase[]; missing: MissingCase[]; camel: string[] } {
  const resolve: ResolveCase[] = [
    { name: 'porto: técnico travado, cliente aperta, legenda', catalog: [cat('id', 'S', 'Integer', 'tb_country'), cat('name', 'N', 'String', 'tb_country')],
      adjustment: [adj('name', 'S', 'Nome do País')] },
    { name: 'porto: cliente não afrouxa o técnico', catalog: [cat('a', 'S'), cat('b', 'S')], adjustment: [adj('a', 'N', 'Legenda', '99.999'), adj('b', null)] },
    { name: 'porto: legenda e máscara vazias', catalog: [cat('a', 'N')], adjustment: [adj('a', 'S', '', '')] },
    { name: 'porto: null herda, sem ajuste N', catalog: [cat('a', 'N'), cat('b', 'N'), cat('c', 'N')], adjustment: [adj('a', null), adj('c', 'N')] },
    { name: 'porto: ordem do catálogo, ajuste repetido', catalog: [cat('z', 'N'), cat('a', 'N')],
      adjustment: [adj('fora', 'S'), adj('a', 'S', 'primeiro'), adj('a', 'N', 'último')] },
    { name: 'porto: catálogo vazio', catalog: [], adjustment: [adj('a', 'S')] },
    { name: 'porto: membros herdados', catalog: [cat('constructor', 'N'), cat('__proto__', 'N'), cat('to_string', 'N')], adjustment: [adj('__proto__', 'S')] },
  ]
  const missing: MissingCase[] = []
  const cities = { catalog: [cat('aliq_iss', 'N', 'Float', 'tb_city')], adjustment: [adj('aliq_iss', 'S')] }
  missing.push({ name: 'porto: falta o apertado', ...cities, values: { name: 'Curitiba' } })
  for (const [n, v] of [['2.5', 2.5], ['zero', 0], ['false', false], ['null', null], ['vazio', ''], ['espaços', '   '], ['tab', '\t\n'],
    ['lista vazia', []], ['lista com vazio', ['']], ['objeto', {}]] as [string, unknown][]) {
    missing.push({ name: `porto: valor ${n}`, ...cities, values: { aliqIss: v } })
  }
  missing.push({ name: 'porto: técnico não reconferido', catalog: [cat('name', 'S', 'String', 'tb_country')], adjustment: [], values: {} })
  missing.push({ name: 'porto: ajuste N', catalog: [cat('name', 'N')], adjustment: [adj('name', 'N')], values: {} })
  missing.push({ name: 'porto: ajuste null', catalog: [cat('name', 'N')], adjustment: [adj('name', null)], values: {} })
  const plans = {
    catalog: [cat('tb_financial_plans_id', 'N', 'Integer', 'tb_product'), cat('classification_code', 'N', 'String', 'tb_service_ibscbs')],
    adjustment: [adj('tb_financial_plans_id', 'S'), adj('classification_code', 'S')],
    payloadPaths: { tb_financial_plans_id: 'financialPlansId', classification_code: 'ibscbs.classificationCode' },
  }
  missing.push({ name: 'porto: caminho declarado preenchido', ...plans,
    values: { financialPlansId: 3, ibscbs: { classificationCode: '000001', placeIndicatorCode: '100301' } } })
  missing.push({ name: 'porto: pai null', ...plans, values: { ibscbs: null } })
  missing.push({ name: 'porto: pai texto', ...plans, values: { ibscbs: 'texto' } })
  for (const only of [['tb_financial_plans_id'], ['classification_code'], ['financialPlansId', 'ibscbs.classificationCode']]) {
    missing.push({ name: `porto: onlyFields ${only.join('+')}`, ...plans, values: {}, onlyFields: only })
  }
  const cnae = { catalog: [cat('cnae', 'N'), cat('assessment', 'N')], adjustment: [adj('cnae', 'S'), adj('assessment', 'S')] }
  missing.push({ name: 'porto: onlyFields da porta, preenchido', ...cnae, values: { assessment: '1' }, payloadPaths: {}, onlyFields: ['valid_from', 'assessment'] })
  missing.push({ name: 'porto: onlyFields da porta, vazio', ...cnae, values: {}, payloadPaths: {}, onlyFields: ['valid_from', 'assessment'] })
  missing.push({ name: 'porto: sem onlyFields', ...cnae, values: { assessment: '1' } })
  missing.push({ name: 'porto: onlyFields vazio', ...cnae, values: {}, payloadPaths: {}, onlyFields: [] })
  missing.push({ name: 'porto: tela sem catálogo', catalog: [], adjustment: [], values: { qualquer: 1 } })
  const inherited = { catalog: [cat('value_of', 'N'), cat('constructor', 'N'), cat('to_string', 'N')],
    adjustment: [adj('value_of', 'S'), adj('constructor', 'S'), adj('to_string', 'S')] }
  missing.push({ name: 'porto: S4 herdado ausente', ...inherited, values: {} })
  missing.push({ name: 'porto: S4 próprio preenchido', ...inherited, values: { valueOf: 1, constructor: 'x', toString: 'y' }, payloadPaths: {} })
  missing.push({ name: 'porto: S4 degrau herdado', catalog: [cat('code', 'N')], adjustment: [adj('code', 'S')], values: { ibscbs: {} },
    payloadPaths: { code: 'ibscbs.constructor' } })
  missing.push({ name: 'porto: índice próprio', catalog: [cat('first', 'N')], adjustment: [adj('first', 'S')], values: { items: ['a'] }, payloadPaths: { first: 'items.0' } })
  missing.push({ name: 'porto: índice ausente', catalog: [cat('first', 'N')], adjustment: [adj('first', 'S')], values: { items: [] }, payloadPaths: { first: 'items.0' } })

  // a GRADE: cada tela × cada campo × cada estado do ajuste; e o ajuste inteiro
  const camelOf = (f: string) => f.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())
  const payloads = (catalog: Cat[]): [string, Record<string, unknown>][] => [
    ['payload vazio', {}],
    ['payload cheio', Object.fromEntries(catalog.map(c => [camelOf(c.fieldName), c.kind === 'Boolean' ? 'S' : c.kind === 'Integer' ? 7 : 'x']))],
    ['payload em branco', Object.fromEntries(catalog.map(c => [camelOf(c.fieldName), ' ']))],
  ]
  for (const [screen, catalog] of Object.entries(SCREENS)) {
    const adjustments: [string, Adj[]][] = [['sem ajuste', []]]
    for (const c of catalog) {
      for (const st of ['S', 'N', null] as (Flag | null)[]) adjustments.push([`${c.fieldName}=${st ?? 'null'}`, [adj(c.fieldName, st, `Legenda ${c.fieldName}`, null)]])
    }
    adjustments.push(['tudo S', catalog.map(c => adj(c.fieldName, 'S', null, '###'))])
    adjustments.push(['tudo null', catalog.map(c => adj(c.fieldName, null, ''))])
    for (const [an, adjustment] of adjustments) {
      resolve.push({ name: `grade ${screen}: ${an}`, catalog, adjustment })
      for (const [pn, values] of payloads(catalog)) missing.push({ name: `grade ${screen}: ${an}, ${pn}`, catalog, adjustment, values })
    }
    if (screen === 'users') {
      // D-CF6: na `users` cada API confere a parte que recebe — a auth-api `email`, `password` e `active`; o setes-api os nomes
      for (const only of [['email', 'password', 'active'], ['name_company', 'nick_trade']]) {
        for (const [pn, values] of payloads(catalog)) {
          missing.push({ name: `grade users: tudo S, ${pn}, só ${only.join('+')}`, catalog, adjustment: catalog.map(c => adj(c.fieldName, 'S')), values,
            payloadPaths: {}, onlyFields: only })
        }
      }
    }
  }
  const camel = ['tb_country_id', 'name', 'aliq_iss', 'nfe_v2_code', 'group_default', 'i18n_key', 'name_company', 'nick_trade', 'a__b', '_x', 'x_', 'A_b']
  return { resolve, missing, camel }
}

function main(): void {
  const tgzPath = process.argv[2]
  if (!tgzPath) throw new Error('uso: npx tsx scripts/make-fields-vector.ts <caminho do fiscal-api-6.1.0.tgz>')
  const tgz = fs.readFileSync(tgzPath)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-api-fields-vector-'))
  try {
    const file = path.join(tmp, 'fields.js')
    fs.writeFileSync(file, fileFromTgz(tgz, MODULE))
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const core = require(file) as {
      resolveFields: (c: Cat[], a: Adj[]) => unknown[]
      missingClientRequired: (r: unknown[], v: Record<string, unknown>, p?: Record<string, string>, o?: string[]) => unknown
      fieldNameToCamel: (f: string) => string
      CLIENT_REQUIRED_MESSAGE: string
    }
    const inp = inputs()
    const vector = {
      note: 'VETOR DA IGUALDADE do auth-api/fields (AUTH.E2.P4.T5; D-CF10). Saídas calculadas pelo pacote do núcleo, nunca pelo código da auth-api. '
        + 'Gerado por scripts/make-fields-vector.ts; não editar à mão.',
      source: {
        package: path.basename(tgzPath),
        sha256: createHash('sha256').update(tgz).digest('hex'),
        module: MODULE,
      },
      clientRequiredMessage: core.CLIENT_REQUIRED_MESSAGE,
      resolve: inp.resolve.map(c => ({ ...c, out: core.resolveFields(c.catalog, c.adjustment) })),
      missing: inp.missing.map(c => ({
        ...c,
        out: core.missingClientRequired(core.resolveFields(c.catalog, c.adjustment), c.values, c.payloadPaths, c.onlyFields),
      })),
      camel: inp.camel.map(f => ({ in: f, out: core.fieldNameToCamel(f) })),
    }
    const out = path.resolve(__dirname, '..', 'contract', 'fields-vector.json')
    fs.writeFileSync(out, JSON.stringify(vector, null, 2) + '\n')
    console.log(`vetor gravado: ${out} — ${vector.resolve.length} resolve, ${vector.missing.length} missing, ${vector.camel.length} camel; `
      + `sha256 do pacote ${vector.source.sha256}`)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

if (require.main === module) main()
