/**
 * REGRA PURA do motor de campos — `auth-api/fields` (`auth-api:AUTH.E2.P4.T5`; D-CF6, D-CF7 e D-CF10 de
 * `prompts/prompt_frente_campos_todas_telas.md`; D-AU25 de `prompts/prompt_frente_auth_api.md`).
 *
 * Origem: `fiscal-api src/fields/fields.ts` @ v6.1.0 (igual ao 6.3.0), o CÓDIGO copiado literal — D-CF10: a peça passa a `auth-api/fields`
 * sem mudar a forma. NÃO é cópia gêmea de transição: daqui em diante a dona é a auth-api; a do núcleo sai no `fiscal-api:CAMPOS.E1.P2` e o
 * setes-api passa a importar daqui (`setes-api:AUTH.E7.P1`). A igualdade é provada pelo VETOR `contract/fields-vector.json` (saídas do
 * pacote `fiscal-api-6.1.0.tgz`), não por comparação de texto.
 *
 * A obrigatoriedade EFETIVA de um campo = o catálogo técnico do produto apertado pelo ajuste do cliente: o cliente só APERTA (o técnico 'S'
 * é inegociável). Fato gerador: o salvar de uma tela que tem catálogo. Esta peça não tem banco, HTTP nem tipo de token: quem lê o catálogo e
 * o ajuste, guarda o cache e responde o erro HTTP é a API, por um adaptador fino sobre este subpath (na auth-api, `src/field-config/`).
 * S4 da ficha do núcleo: o payload, cada degrau do caminho e o `payloadPaths` são lidos só por propriedade PRÓPRIA — qualquer membro herdado
 * é ausente, nunca "preenchido" nem erro de tipo.
 */

/** O vocabulário do catálogo: 'S' = sim, 'N' = não. */
export type FieldFlag = 'S' | 'N'

/** Linha do catálogo técnico do produto (`setes_central.tb_interface_has_field`): o baseline. */
export interface CatalogFieldRow {
  fieldName: string
  tableName: string | null
  kind:      string            // String | Integer | Float | Boolean | Date
  required:  FieldFlag         // 'S' = travado no painel
}

/** Linha do ajuste do cliente (`tb_institution_has_field` no schema do cliente). */
export interface FieldConfigRow {
  fieldName:    string
  fieldCaption: string | null
  required:     FieldFlag | null  // null = herda o catálogo
  mask:         string | null
}

/** Campo RESOLVIDO (ajuste → catálogo): o que o app usa para montar a tela e o que o painel exibe. */
export interface ResolvedField {
  fieldName:    string
  tableName:    string | null
  kind:         string
  requiredTech: FieldFlag       // baseline técnico (travado quando 'S')
  required:     FieldFlag       // efetivo (técnico OU apertado pelo cliente)
  caption:      string | null   // do cliente (null = o texto padrão do app)
  mask:         string | null
  customized:   FieldFlag
}

/** Campo que falta no salvar: o CAMINHO no payload (é por ele que a tela ancora o erro) e a mensagem. */
export interface FieldPathError {
  field:   string
  message: string
}

/** A mensagem por campo da obrigatoriedade do cliente — a mesma nas duas APIs. */
export const CLIENT_REQUIRED_MESSAGE = 'Campo obrigatório (configuração do cliente)'

const hasOwn = (o: object, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key)

/**
 * Catálogo × ajuste do cliente: um campo por linha do catálogo, na ordem do catálogo. O técnico 'S' fica 'S'; no resto vale o aperto do
 * cliente (`null` ou sem ajuste = 'N'). Ajuste de campo fora do catálogo não entra; ajuste repetido do mesmo campo: vale o último.
 */
export function resolveFields(catalog: readonly CatalogFieldRow[], adjustment: readonly FieldConfigRow[]): ResolvedField[] {
  // registro SEM protótipo: nenhum nome de campo cai num membro herdado
  const byField: Record<string, FieldConfigRow | undefined> = Object.create(null)
  for (const row of adjustment) byField[row.fieldName] = row
  return catalog.map(cat => {
    const custom = byField[cat.fieldName]
    return {
      fieldName:    cat.fieldName,
      tableName:    cat.tableName,
      kind:         cat.kind,
      requiredTech: cat.required,
      required:     cat.required === 'S' ? 'S' : (custom?.required ?? 'N'),
      caption:      custom?.fieldCaption ?? null,
      mask:         custom?.mask ?? null,
      customized:   custom ? 'S' : 'N',
    }
  })
}

/** snake_case da coluna → camelCase do payload (contrato JSON da casa). */
export function fieldNameToCamel(fieldName: string): string {
  return fieldName.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())
}

/** Valor no payload pelo caminho com ponto (`ibscbs.classificationCode`), só por chave PRÓPRIA em cada degrau. */
function valueAtPath(values: unknown, path: string): unknown {
  let acc = values
  for (const key of path.split('.')) {
    if (acc === null || typeof acc !== 'object' || !hasOwn(acc, key)) return undefined
    acc = (acc as Record<string, unknown>)[key]
  }
  return acc
}

/**
 * Obrigatoriedade COMERCIAL no salvar: só os campos que o CLIENTE apertou (técnico 'N' e efetivo 'S') — o baseline técnico é do DTO de
 * cada API. Vazio = nada falta. Falta = `undefined`, `null` ou texto em branco depois do `String(…)`.
 *
 * `payloadPaths`: o nome da coluna nem sempre é a chave do payload (`tb_financial_plans_id` × `financialPlansId`; peça 1:1 aninhada
 * `ibscbs.classificationCode`) — a tela declara o caminho e o erro sai nele; sem caminho, o camelCase da coluna.
 * `onlyFields` (D-IB100, D-PR45): a porta que grava só PARTE do cadastro confere só estas colunas; ausente = o catálogo inteiro.
 */
export function missingClientRequired(
  resolved: readonly ResolvedField[],
  values: Readonly<Record<string, unknown>>,
  payloadPaths: Readonly<Record<string, string>> = {},
  onlyFields?: readonly string[],
): FieldPathError[] {
  const missing: FieldPathError[] = []
  for (const field of resolved) {
    if (field.requiredTech === 'S' || field.required !== 'S') continue
    if (onlyFields && !onlyFields.includes(field.fieldName)) continue
    const declared = hasOwn(payloadPaths, field.fieldName) ? payloadPaths[field.fieldName] : undefined
    const path = declared ?? fieldNameToCamel(field.fieldName)
    const value = valueAtPath(values, path)
    if (value === undefined || value === null || String(value).trim() === '') {
      missing.push({ field: path, message: CLIENT_REQUIRED_MESSAGE })
    }
  }
  return missing
}
