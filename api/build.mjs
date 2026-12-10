import { build } from 'esbuild'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'

const pkg = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'))

await rm('dist', { recursive: true, force: true })
await rm('deploy', { recursive: true, force: true })

await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: 'dist/index.js',
  sourcemap: true,
  external: ['@azure/functions', 'mssql'],
  logLevel: 'info',
})

await mkdir('deploy/dist', { recursive: true })
await cp('dist/index.js', 'deploy/dist/index.js')
await cp('dist/index.js.map', 'deploy/dist/index.js.map').catch(() => undefined)
await cp('host.json', 'deploy/host.json')
await cp('../db/migrations', 'deploy/db/migrations', { recursive: true })

await writeFile(
  'deploy/package.json',
  JSON.stringify(
    {
      name: 'subs-api',
      version: pkg.version,
      private: true,
      type: 'module',
      main: 'dist/index.js',
      dependencies: {
        '@azure/functions': pkg.dependencies['@azure/functions'],
        mssql: pkg.dependencies.mssql,
      },
    },
    null,
    2,
  ),
)

console.log('API bundled to api/deploy')
