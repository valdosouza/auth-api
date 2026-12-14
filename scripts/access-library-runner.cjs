'use strict'
// O DUBLÊ de banco e o EXECUTOR de UM caso do vetor da biblioteca `access` (auth-api:AUTH.E2.P9.T1; D-AU40, D-AU42 — `D:\Vault\prompts\
// prompt_frente_auth_api.md` §5). CommonJS puro, sem dependência: o MESMO arquivo serve ao gerador (`scripts/make-access-library-vector.ts`,
// sobre o pacote do núcleo), ao teste da peça (`src/__tests__/access-p9.test.ts`) e ao probe do pacote (`src/__tests__/pack-release.test.ts`),
// para que os três executem o caso do mesmo jeito. Fora do pacote (o `files` do `package.json` não o leva).
//
// Entrada de um caso: { name, script, steps }
//   script  respostas do banco, consumidas EM ORDEM, uma por consulta: { rows: [...] } (a lista de linhas), { value: x } (o que vier no
//           lugar da lista — "resposta que não é lista") ou { error: { message, code?, errno? } } (a consulta lança). Acabado o roteiro, o
//           dublê responde lista vazia.
//   steps   as chamadas, feitas em ordem sobre o MESMO dublê: { fn, args }. Nos argumentos, { "$q": true } é o dublê; { "$num": "NaN" |
//           "Infinity" | "-Infinity" | "MAX_SAFE+2" } é o número que o JSON não representa.
// Saída: { calls, results, log }
//   calls    cada consulta: o SQL com os espaços normalizados e os parâmetros;
//   results  por chamada: { kind: 'return', value } ou { kind: 'throw', error: { name, message, statusCode, code, fields, keys } };
//   log      cada `console.error`/`warn`/`log` do caso, com o instante ISO trocado por `<ts>` — recolhido, nunca no stderr (o probe do
//            pacote exige stderr vazio).

const UNDEF = { $undefined: true }
const NUMS = { NaN: NaN, Infinity: Infinity, '-Infinity': -Infinity, 'MAX_SAFE+2': Number.MAX_SAFE_INTEGER + 2 }
const ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g

/** O valor em forma que o JSON guarda sem perda (undefined e os números que o JSON não tem viram marcadores). */
function encode(v) {
  if (v === undefined) return UNDEF
  if (typeof v === 'number' && !Number.isFinite(v)) return { $num: String(v) }
  if (typeof v === 'string') return v.replace(ISO, '<ts>')
  if (v === null || typeof v !== 'object') return v
  if (v instanceof RegExp) return { $regexp: v.source, flags: v.flags }
  if (Array.isArray(v)) return v.map(encode)
  const out = {}
  for (const k of Object.keys(v)) out[k] = encode(v[k])
  return out
}

/** O argumento da entrada: os marcadores viram o dublê e os números; o resto é o próprio JSON. */
function decode(a, q) {
  if (Array.isArray(a)) return a.map(x => decode(x, q))
  if (a && typeof a === 'object') {
    if (a.$q === true) return q
    if (typeof a.$num === 'string') {
      if (!(a.$num in NUMS)) throw new Error(`número desconhecido no caso: ${a.$num}`)
      return NUMS[a.$num]
    }
    const out = {}
    for (const k of Object.keys(a)) out[k] = decode(a[k], q)
    return out
  }
  return a
}

/** O erro pela FORMA (D-AU42): nome, mensagem, o envelope e as chaves próprias — a classe não entra. */
function errorShape(e) {
  if (!(e instanceof Error)) return { thrown: encode(e) }
  return {
    name: e.name, message: e.message, statusCode: encode(e.statusCode), code: encode(e.code), fields: encode(e.fields),
    keys: Object.keys(e),
  }
}

function fakeDb(script) {
  const calls = []
  let next = 0
  const q = {
    async query(sql, params) {
      calls.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params: encode(params === undefined ? [] : params) })
      const answer = next < script.length ? script[next] : { rows: [] }
      next++
      if (answer.error) {
        const err = new Error(answer.error.message)
        if (answer.error.code !== undefined) err.code = answer.error.code
        if (answer.error.errno !== undefined) err.errno = answer.error.errno
        throw err
      }
      return ['value' in answer ? answer.value : answer.rows, []]
    },
  }
  return { q, calls }
}

/** Roda UM caso contra o módulo [access] (o do núcleo, o da peça ou o do pacote). */
async function runCase(access, input) {
  const { q, calls } = fakeDb(input.script || [])
  const log = []
  const saved = { error: console.error, warn: console.warn, log: console.log }
  for (const level of Object.keys(saved)) console[level] = (...args) => { log.push({ level, args: args.map(encode) }) }
  const results = []
  try {
    for (const step of input.steps) {
      const fn = access[step.fn]
      if (typeof fn !== 'function') throw new Error(`o módulo não tem a função ${step.fn} (caso ${input.name})`)
      try {
        results.push({ kind: 'return', value: encode(await fn(...decode(step.args, q))) })
      } catch (e) {
        results.push({ kind: 'throw', error: errorShape(e) })
      }
    }
  } finally {
    Object.assign(console, saved)
  }
  return { calls, results, log }
}

/** A superfície em execução: os nomes exportados e as constantes do contrato. */
function surfaceOf(access) {
  return {
    keys: Object.keys(access).sort(),
    PRIVILEGE_NAMES: encode(access.PRIVILEGE_NAMES),
    ACCESS_VIEWS: encode(access.ACCESS_VIEWS),
    INTERFACE_KEY_FORM: encode(access.INTERFACE_KEY_FORM),
  }
}

module.exports = { runCase, surfaceOf, encode }
