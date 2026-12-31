import { mkdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outFile = path.join(rootDir, 'sh.kettu', 'main.js')

mkdirSync(path.dirname(outFile), { recursive: true })
await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'index.ts')],
  bundle: true,
  format: 'cjs',
  target: 'es2022',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  minify: false,
  charset: 'utf8',
  keepNames: true,
  outfile: outFile,
  banner: {
    js: '// Built from src/ for Kettu plugin sandbox (unminified, readable).\n',
  },
})

const kb = (statSync(outFile).size / 1024).toFixed(1)
console.log(`[build] sh.kettu/main.js (${kb} KB)`)
