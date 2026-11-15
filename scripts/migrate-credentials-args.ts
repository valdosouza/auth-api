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

export function wantsCommit(args: readonly string[]): boolean {
  return args.includes('--vai') && args.includes('--confirmo-setes-api-parado')
}
