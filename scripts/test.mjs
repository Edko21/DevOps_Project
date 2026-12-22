import path from 'node:path'
import { existsSync } from 'node:fs'
import { buildBackend, buildRoot, npm, root, run } from './runtime.mjs'

try {
  const domainTests = path.join(buildRoot, process.platform === 'win32' ? 'Release/inventory-domain-tests.exe' : 'inventory-domain-tests')
  if (!existsSync(domainTests)) await buildBackend()
  await run(domainTests, [])
  await npm(['run', 'test:frontend'])
  await run(process.execPath, ['--test', path.join(root, 'tests', 'api.integration.test.mjs')])
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
