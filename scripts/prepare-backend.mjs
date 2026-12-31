// Assembles the self-contained download engine that electron-builder copies
// into resources/backend-dist. The packaged app starts `<that>/python.exe -m
// tide_backend` (see src/main/backend-bridge.ts).
//
// Usage: pnpm prepare:backend

import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const backend = join(root, 'backend')
const venvSite = join(backend, '.venv', process.platform === 'win32' ? 'Lib/site-packages' : 'lib/python3.13/site-packages')
const runtimeName = 'cpython-3.13.18-windows-x86_64-none'
const runtimeCandidates = [process.env.TIDE_PYTHON_RUNTIME, join(root, '.python', runtimeName)].filter(Boolean)
const runtime = runtimeCandidates.find((candidate) => existsSync(candidate))
const destination = join(root, 'backend-dist')

function fail(message) {
  console.error(`[prepare-backend] ${message}`)
  process.exit(1)
}

if (process.platform !== 'win32') {
  fail('This packaging pipeline currently targets Windows (electron-builder --win).')
}
if (!runtime) {
  fail(`Portable Python runtime was not found. Tried:\n  ${runtimeCandidates.join('\n  ')}`)
}
if (!existsSync(join(runtime, 'python.exe'))) fail(`Not a Python runtime: ${runtime}`)
if (!existsSync(join(venvSite, 'libtorrent'))) {
  fail('libtorrent is missing from backend/.venv. Run: uv pip install --python backend/.venv/Scripts/python.exe -r backend/requirements-dev.txt')
}
if (!existsSync(join(backend, 'tide_backend', '__main__.py'))) fail('backend/tide_backend source is missing.')

console.log(`[prepare-backend] ${runtime} -> ${destination}`)
if (existsSync(destination)) {
  rmSync(destination, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
}
mkdirSync(destination, { recursive: true })

cpSync(runtime, destination, {
  recursive: true,
  filter: (source) => {
    const normalized = source.replaceAll('\\', '/')
    // Development-only parts of CPython; the embedded engine needs Lib,
    // DLLs, the interpreter/DLLs and its stdlib. Tcl/Tk, docs, headers,
    // import libraries and pip are not used by the downloader.
    return !/\/(tcl|include|libs|Tools|Doc|Scripts)(\/|$)/.test(normalized)
      && !/\/(test|idlelib|tkinter|turtledemo|ensurepip|venv)(\/|$)/.test(normalized)
      && !normalized.endsWith('/BUILD')
  }
})

const runtimeSite = join(destination, 'Lib', 'site-packages')
mkdirSync(runtimeSite, { recursive: true })
for (const name of ['libtorrent', 'libtorrent-2.1.3.dist-info']) {
  const source = join(venvSite, name)
  if (!existsSync(source)) fail(`Missing Python package: ${source}`)
  cpSync(source, join(runtimeSite, name), { recursive: true })
}

cpSync(join(backend, 'tide_backend'), join(destination, 'tide_backend'), {
  recursive: true,
  filter: (source) => !source.includes('__pycache__') && !source.endsWith('.pyc')
})
cpSync(join(backend, 'requirements.txt'), join(destination, 'requirements.txt'))

const smoke = spawnSync(
  join(destination, 'python.exe'),
  ['-c', 'import libtorrent, tide_backend; print("bundled engine OK: libtorrent " + libtorrent.__version__)'],
  {
    cwd: destination,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONDONTWRITEBYTECODE: '1'
    }
  }
)
if (smoke.status !== 0) {
  process.stderr.write(smoke.stdout ?? '')
  process.stderr.write(smoke.stderr ?? '')
  fail(`The bundled engine failed its import smoke test (exit ${smoke.status}).`)
}

console.log(`[prepare-backend] ${(smoke.stdout ?? '').trim()}`)
console.log(`[prepare-backend] engine assembled at ${destination}`)
