import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const version = process.env.BUILD_VERSION?.trim() || '0.1.0'
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`Invalid BUILD_VERSION: ${version}`)
  process.exit(1)
}
const file = resolve(process.cwd(), 'package.json')
const pkg = JSON.parse(await readFile(file, 'utf8'))
pkg.version = version
await writeFile(file, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')
console.log(`Stamped package.json at ${version}`)
