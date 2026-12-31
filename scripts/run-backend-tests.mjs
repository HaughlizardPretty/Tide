// Runs the Python engine test-suite with the project's local virtualenv.
// Usage: pnpm test:backend [-- <extra pytest args>]

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const backend = join(root, 'backend')
const python =
  process.platform === 'win32'
    ? join(backend, '.venv', 'Scripts', 'python.exe')
    : join(backend, '.venv', 'bin', 'python')

if (!existsSync(python)) {
  console.error('[backend-tests] Missing backend/.venv.')
  console.error('  uv venv backend/.venv --python 3.13.18')
  console.error('  uv pip install --python backend/.venv/Scripts/python.exe -r backend/requirements-dev.txt')
  process.exit(1)
}

const result = spawnSync(python, ['-m', 'pytest', '-p', 'no:cacheprovider', ...process.argv.slice(2)], {
  cwd: backend,
  stdio: 'inherit',
  env: {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    PYTHONDONTWRITEBYTECODE: '1'
  }
})

if (result.error) {
  console.error(`[backend-tests] Could not start pytest: ${result.error.message}`)
  process.exit(1)
}
process.exit(result.status ?? 1)
