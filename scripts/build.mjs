import { buildBackend, buildFrontend } from './runtime.mjs'

try {
  await buildBackend()
  await buildFrontend()
  console.log('Приложението е изградено. Стартирайте с npm start.')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
