/**
 * Log mínimo do serviço: uma linha JSON por evento (nível, mensagem, dados). Nunca recebe senha, hash, token ou chave — quem chama
 * passa só o que pode ir ao log.
 */
type Level = 'info' | 'warn' | 'error'

function write(level: Level, msg: string, data?: Record<string, unknown>): void {
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...(data ?? {}) })
  if (level === 'error') console.error(line)
  else console.log(line)
}

export const logger = {
  info:  (msg: string, data?: Record<string, unknown>) => write('info', msg, data),
  warn:  (msg: string, data?: Record<string, unknown>) => write('warn', msg, data),
  error: (msg: string, data?: Record<string, unknown>) => write('error', msg, data),
}
