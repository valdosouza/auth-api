// Os auxiliares de que a lista e a pesquisa avançada dependem, cópias LITERAIS (auth-api:AUTH.E2.P4, mudança 6):
//   isValidIsoDate         — `setes-api src/shared/validation/validators.ts:94-102` @ `aa94dc0`
//   toCents, round2        — `setes-api src/shared/money/index.ts:16-26` @ `aa94dc0`
//   canonicalizeFederalIdText — `fiscal-api src/federal-id/federal-id.ts:42,74-80` @ v6.1.0 (a auth-api não importa o núcleo — PM-3)
//   DEFAULT_TIME_ZONE, isValidTimeZone, offsetMs, todayIn, dayStartUtc, nextDay, institutionZoneFor
//                          — `setes-api src/shared/time-zone/index.ts:19-137` @ `aa94dc0` (o central pelo nome validado, `central()`;
//                            o schema pelo validador ÚNICO — D-AU26)
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
import pool, { Queryable } from '../db/connection'
import { central } from '../db/central'
import { isTenantSchema, tenantSchemaPolicy } from '../db/tenant-schema'

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  if (m < 1 || m > 12 || d < 1) return false
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y
      && date.getUTCMonth() === m - 1
      && date.getUTCDate() === d
}

/** Centavos inteiros (half-up sobre o decimal escrito). */
export function toCents(n: number | string | null | undefined): number {
  const v = Number(n ?? 0)
  if (!Number.isFinite(v)) return 0
  return Math.round(Number((v * 100).toPrecision(15)))
}

/** Valor em 2 casas (mesma regra do DECIMAL(…,2)). */
export function round2(n: number | string | null | undefined): number {
  return toCents(n) / 100
}

const ACCEPTED_INPUT = /^[0-9A-Za-z./\- ]*$/

export function canonicalizeFederalIdText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!ACCEPTED_INPUT.test(trimmed)) return null
  return trimmed.replace(/[./\- ]/g, '').toUpperCase()
}

export const DEFAULT_TIME_ZONE = 'America/Sao_Paulo'

/** Zona IANA válida para o Intl? (config corrompida nunca derruba a leitura) */
export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** Offset (ms) da zona no instante [utcMs]: horaLocal − horaUTC. */
function offsetMs(zone: string, utcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs))
  const get = (t: string) => Number(parts.find(p => p.type === t)!.value)
  const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return wall - Math.floor(utcMs / 1000) * 1000
}

/** 'YYYY-MM-DD' de hoje na zona. */
export function todayIn(zone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now)
}

/** Instante UTC ('YYYY-MM-DD HH:MM:SS') em que o dia [isoDate] COMEÇA na zona. */
export function dayStartUtc(isoDate: string, zone: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const wallMs = Date.UTC(y, m - 1, d)
  const first = wallMs - offsetMs(zone, wallMs)
  const second = wallMs - offsetMs(zone, first)
  const inDay = [first, second]
    .filter(ms => todayIn(zone, new Date(ms)) === isoDate)
    .sort((a, b) => a - b)
  const utc = inDay[0] ?? Math.max(first, second)
  return new Date(utc).toISOString().slice(0, 19).replace('T', ' ')
}

/** Dia seguinte de um 'YYYY-MM-DD' (calendário puro, sem fuso). */
export function nextDay(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}

const ZONE_TTL_MS = Number(process.env.TIME_ZONE_CACHE_TTL_MS ?? 60_000)
const zoneCache = new Map<string, { zone: string; expires: number }>()

export function invalidateInstitutionZone(): void {
  zoneCache.clear()
}

/** Zona do estabelecimento (config `time_zone` da `establishment`; inválida/ausente = default). Uma consulta, não travante. */
export async function institutionZoneFor(schemaName: string, institutionId: number, q: Queryable = pool): Promise<string> {
  const key = `${schemaName}|${institutionId}`
  const hit = zoneCache.get(key)
  if (hit && hit.expires > Date.now()) return hit.zone
  if (!isTenantSchema(schemaName, tenantSchemaPolicy())) return DEFAULT_TIME_ZONE
  const C = central()
  const [rows] = await q.query<any[]>(
    `SELECT COALESCE(v.content, c.default_content) AS zone
       FROM ${C}.tb_interface i
       JOIN ${C}.tb_interface_has_config c
         ON c.tb_interface_id = i.id AND c.name = 'time_zone' AND c.deleted = 'N'
       LEFT JOIN \`${schemaName}\`.tb_institution_has_config v
         ON v.tb_interface_id = i.id AND v.name = 'time_zone' AND v.tb_institution_id = ?
        AND v.tb_user_id = 0 AND v.deleted = 'N'
      WHERE i.i18n_key = 'establishment' AND i.deleted = 'N'
      LIMIT 1`,
    [institutionId]
  )
  const raw = (rows as any[])?.[0]?.zone
  const zone = typeof raw === 'string' && raw !== '' && isValidTimeZone(raw) ? raw : DEFAULT_TIME_ZONE
  zoneCache.set(key, { zone, expires: Date.now() + ZONE_TTL_MS })
  return zone
}
