// O BUILD do serviço leva as migrations para o `dist` (auth-api:AUTH.E2.P7.T9, D-AU49): `src/migrations/sql/*.sql` → `dist/migrations/sql/`,
// byte a byte. A pasta de destino é refeita a cada build: um `.sql` que saiu de `src` não fica esquecido no `dist` para o executor aplicar.
// O pacote-biblioteca (`npm pack`) segue sem `.sql`: o "files" do package.json não lista `dist/migrations` (pack-release.test.ts).
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const from = path.join(root, 'src', 'migrations', 'sql')
const to = path.join(root, 'dist', 'migrations', 'sql')
const files = readdirSync(from).filter(f => f.endsWith('.sql')).sort()
if (files.length === 0) {
  console.error(`[copy-migrations] nenhum .sql em ${from}`)
  process.exit(1)
}
rmSync(to, { recursive: true, force: true })
mkdirSync(to, { recursive: true })
for (const f of files) copyFileSync(path.join(from, f), path.join(to, f))
console.log(`[copy-migrations] ${files.length} migrations → dist/migrations/sql`)
