import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { spawn, spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const backendRoot = path.join(root, 'inventory_system')
export const buildRoot = path.join(backendRoot, 'build')
export const frontendRoot = path.join(root, 'inventory-front-end')

export function executable() {
  const name = process.platform === 'win32' ? 'inventory-api.exe' : 'inventory-api'
  for (const location of [path.join(buildRoot, 'Release', name), path.join(buildRoot, name)]) if (existsSync(location)) return location
  return path.join(buildRoot, 'Release', name)
}

export async function cmake() {
  if (process.env.CMAKE_BIN && existsSync(process.env.CMAKE_BIN)) return process.env.CMAKE_BIN
  const command = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['cmake'], { encoding: 'utf8', windowsHide: true })
  const found = command.stdout?.trim().split(/\r?\n/)[0]
  if (found && existsSync(found)) return found
  if (process.platform === 'win32') {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
      const vs = path.join(base, 'Microsoft Visual Studio')
      if (!existsSync(vs)) continue
      for (const version of (await readdir(vs)).sort().reverse()) {
        const dir = path.join(vs, version)
        let editions = []
        try { editions = await readdir(dir) } catch { continue }
        for (const edition of editions) {
          const candidate = path.join(dir, edition, 'Common7', 'IDE', 'CommonExtensions', 'Microsoft', 'CMake', 'CMake', 'bin', 'cmake.exe')
          if (existsSync(candidate)) return candidate
        }
      }
    }
  }
  throw new Error('CMake не е намерен. Инсталирайте CMake и C++ Build Tools или задайте CMAKE_BIN.')
}

export function run(command, args, cwd = root) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: 'inherit', windowsHide: true })
    child.on('error', reject)
    child.on('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`${path.basename(command)} приключи с ${signal || code}.`)))
  })
}

export function npm(args, cwd = root) {
  // Only fixed project-owned arguments are passed here; no shell text is accepted.
  if (process.platform === 'win32') return run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm.cmd', ...args], cwd)
  return run('npm', args, cwd)
}

export async function buildBackend() {
  const compiler = await cmake()
  await run(compiler, ['-S', backendRoot, '-B', buildRoot, '-DCMAKE_BUILD_TYPE=Release'])
  await run(compiler, ['--build', buildRoot, '--config', 'Release', '--parallel', '4'])
}

export async function buildFrontend() {
  if (!existsSync(path.join(frontendRoot, 'node_modules', 'vite'))) await npm(['ci'], frontendRoot)
  await npm(['run', 'build'], frontendRoot)
}
