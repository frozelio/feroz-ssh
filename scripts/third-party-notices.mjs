/* global console */
// Junta as licencas das dependencias que vao no instalador (as do Electron ja vao junto com ele).
import { execSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const dirs = execSync('npm ls --omit=dev --all --parseable', { cwd: root, encoding: 'utf8' })
  .split(/\r?\n/)
  .filter((dir) => dir && resolve(dir) !== root)

const blocks = [...new Set(dirs)].map((dir) => {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const files = readdirSync(dir).filter((name) => /^(licen[cs]e|copying|notice)/i.test(name))
  const text = files.map((name) => readFileSync(join(dir, name), 'utf8').trim()).join('\n\n')
  const declared = pkg.license ?? pkg.licenses?.map((l) => l.type).join(', ') ?? 'não declarada'
  if (!text) console.warn(`sem arquivo de licenca: ${pkg.name}`)
  return { name: pkg.name, body: `${pkg.name} ${pkg.version} (${declared})\n\n${text}` }
})

blocks.sort((a, b) => a.name.localeCompare(b.name))
writeFileSync(
  join(root, 'THIRD-PARTY-NOTICES'),
  `Componentes de terceiros do feroz-ssh\n\n${blocks.map((b) => b.body).join(`\n\n${'-'.repeat(70)}\n\n`)}\n`,
)
console.log(`${blocks.length} componentes`)
