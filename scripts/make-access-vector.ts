// Gera o VETOR do `GET /v1/access` (auth-api:AUTH.E2.P5, mudança 4): `contract/access-vector.json`. O teste `src/__tests__/verdict.test.ts`
// regera e compara com o disco. Uso: npx tsx scripts/make-access-vector.ts      (npm run contract:access)
import fs from 'fs'
import path from 'path'
import { accessVector } from '../src/verdict/vector'

const out = path.join(__dirname, '..', 'contract', 'access-vector.json')
fs.writeFileSync(out, JSON.stringify(accessVector(), null, 2) + '\n', 'utf8')
console.log(`vetor gravado: ${out}`)
