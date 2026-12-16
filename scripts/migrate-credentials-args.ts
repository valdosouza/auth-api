/**
 * Argumentos do `migrate:credentials` — funções PURAS (os testes as importam sem disparar o script). Molde `nfse-api/scripts/migrate-args.ts`.
 * Lista FECHADA: argumento desconhecido ou repetido falha antes de abrir o banco; gravar exige `--vai` E `--confirmo-setes-api-parado`.
 */
export const KNOWN_FLAGS = new Set(['--vai', '--confirmo-setes-api-parado'])

export function argumentErrors(args: readonly string[]): string[] {
  const errors: string[] = []
  const seen = new Set<string>()
  for (const a of args) {
    if (!KNOWN_FLAGS.has(a)) { errors.push(`argumento desconhecido: "${a}"`); continue }
    if (seen.has(a)) errors.push(`argumento repetido: "${a}"`)
    seen.add(a)
  }
  if (args.includes('--vai') && !args.includes('--confirmo-setes-api-parado')) {
    errors.push('--vai exige --confirmo-setes-api-parado (o ato só roda com o setes-api parado — janela da A2)')
  }
  return errors
}

/** `npm run migrate:credentials --vai` (sem o `--`) faz o npm engolir a flag: recusa. */
export function npmSwallowedFlags(env: NodeJS.ProcessEnv): string[] {
  return ['vai', 'confirmo_setes_api_parado']
    .filter(k => env[`npm_config_${k}`] !== undefined && env[`npm_config_${k}`] !== '')
    .map(k => `--${k.replace(/_/g, '-')}`)
}

/** O ato que GRAVA no `auth_api` real corre só dentro do ato da janela (`scripts/window-act.ts` (e)), com a 3004 e a 3000 paradas
 *  (D-AU59): avulso, uma cópia antes da janela com a 3004 no ar arma a recusa da re-execução (re-gate R-A8). O ensaio segue livre, e as
 *  cópias da suíte (`auth_api_adv*`) também. */
export function realActRefusal(targetDb: string, commit: boolean): string | null {
  return commit && targetDb === 'auth_api'
    ? 'o ato que grava no auth_api corre dentro do ato da janela (scripts/window-act.ts, passo (e)), com a 3004 e a 3000 paradas (D-AU59) — aqui, só o ensaio'
    : null
}

export function wantsCommit(args: readonly string[]): boolean {
  return args.includes('--vai') && args.includes('--confirmo-setes-api-parado')
}
