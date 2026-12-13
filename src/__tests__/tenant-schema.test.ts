/// <reference types="jest" />
// auth-api:AUTH.E2.P4, mudança 3 da ficha: o validador ÚNICO do schema de cliente (D-AU26). Um VETOR de nomes (`src/db/tenant-schema.vector.json`)
// passa igual no validador, na sessão e no token (e, na mudança 7, na procedure — `tenant-writers.live.test.ts`).
import fs from 'fs'
import path from 'path'
import jwt from 'jsonwebtoken'
import { isTenantSchema, assertTenantSchema, tenantSchemaSql, tenantSchemaPolicy } from '../db/tenant-schema'
import { sessionOf } from '../access/session'
import { verifyFinalTokenWithIat, signFinalToken } from '../token/product-token'

interface Case { name: string; accept: boolean; production?: boolean; note?: string }
const VECTOR: Case[] = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'db', 'tenant-schema.vector.json'), 'utf8')).cases
/** Cada caso nos ambientes em que vale: `production` ausente = os dois. */
const expanded = VECTOR.flatMap(c => (c.production === undefined ? [true, false] : [c.production]).map(production => ({ ...c, production })))

const withEnv = async <T>(production: boolean, fn: () => T | Promise<T>): Promise<T> => {
  const before = process.env.NODE_ENV
  process.env.NODE_ENV = production ? 'production' : 'test'
  try { return await fn() } finally { process.env.NODE_ENV = before }
}

describe('o vetor de nomes', () => {
  it('cobre o que a ficha pede', () => {
    const names = VECTOR.map(c => c.name)
    for (const n of ['setes_alpha', 'setes_central', 'setes_\n', 'auth_api_adv_x']) expect(names).toContain(n)
    expect(VECTOR.some(c => c.name.length === 65 && !c.accept)).toBe(true)
    expect(VECTOR.some(c => c.name.includes('`'))).toBe(true)
    expect(VECTOR.some(c => /[A-Z]/.test(c.name))).toBe(true)
  })
})

describe('validador (src/db/tenant-schema.ts)', () => {
  it.each(expanded.map(c => [JSON.stringify(c.name), c.production, c.accept, c]))('%s (produção: %s) → aceita: %s', (_n, production, accept, c) => {
    expect(isTenantSchema((c as Case).name, { production: production as boolean })).toBe(accept)
  })
  it('assert e o identificador do SQL', () => {
    expect(tenantSchemaSql('setes_alpha', { production: true })).toBe('`setes_alpha`')
    expect(() => assertTenantSchema('setes_central', { production: false })).toThrow(/inválido/)
    expect(() => assertTenantSchema(42 as unknown, { production: false })).toThrow(/inválido/)
    expect(tenantSchemaPolicy({ NODE_ENV: ' Production ' })).toEqual({ production: true })
    expect(tenantSchemaPolicy({})).toEqual({ production: false })
  })
})

describe('a sessão usa o mesmo validador', () => {
  const okRow = { query: async () => [[{ profile: 'user', vendor: 'N' }], []] }
  it.each(expanded.map(c => [JSON.stringify(c.name), c.production, c.accept, c]))('%s (produção: %s) → aceita: %s', async (_n, production, accept, c) => {
    const who = { institutionId: 1, userId: 2, schemaName: (c as Case).name }
    const out = await withEnv(production as boolean, () => sessionOf(okRow as any, who, 1_800_000_000).then(s => !!s, () => false))
    expect(out).toBe(accept)
  })
})

describe('o token usa o mesmo validador', () => {
  // assina pelo jwt direto com a chave de teste: o nome recusado nunca passaria pelo `signFinalToken` da casa
  const key = fs.readFileSync(process.env.AUTH_JWT_PRIVATE_KEY_PATH as string)
  const kid = process.env.AUTH_JWT_KID as string
  it.each(expanded.map(c => [JSON.stringify(c.name), c.production, c.accept, c]))('%s (produção: %s) → aceita: %s', async (_n, production, accept, c) => {
    const t = jwt.sign({ institutionId: 1, userId: 2, schemaName: (c as Case).name }, key, { algorithm: 'RS256', keyid: kid, expiresIn: '1h' })
    const out = await withEnv(production as boolean, () => { try { verifyFinalTokenWithIat(t); return true } catch { return false } })
    expect(out).toBe(accept)
  })
  it('o caminho normal segue igual', () => {
    expect(verifyFinalTokenWithIat(signFinalToken({ institutionId: 3, userId: 7, schemaName: 'setes_x' })).identity.schemaName).toBe('setes_x')
  })
})
