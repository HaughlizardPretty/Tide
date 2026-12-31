// Real end-to-end check for Tide.
//
// Launches the built Electron app, starts a real loopback libtorrent seeder +
// HTTP tracker, then drives the UI: settings -> add magnet -> pause -> quit ->
// relaunch -> resume -> verify downloaded bytes -> remove files -> add
// .torrent -> verify again. Screenshots land in docs/screenshots by default.
//
// Prerequisites: `pnpm build`; run `pnpm test:backend` once to create the venv.
// On machines where Electron's copied binary cannot be launched from this
// workspace, point TIDE_ELECTRON_EXE at a working Electron 33 executable.

import { _electron as electron } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const here = dirname(fileURLToPath(import.meta.url))
const projectRoot = resolve(here, '..')
const workspaceRoot = resolve(projectRoot, '..')
const scratchRoot = join(projectRoot, '.scratch')
const runDir = join(scratchRoot, 'e2e-run')
const profileDir = join(runDir, 'profile')
const downloadsDir = join(runDir, 'downloads')
const seedRoot = join(runDir, 'seed')
const artifactsDir = resolve(projectRoot, process.env.TIDE_E2E_ARTIFACTS || 'docs/screenshots')
const pythonExe =
  process.env.TIDE_E2E_PYTHON ||
  join(projectRoot, 'backend', process.env.TIDE_E2E_PYTHON_REL || '.venv/Scripts/python.exe')

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))

function log(message) {
  console.log(`[e2e] ${message}`)
}

function fail(message) {
  throw new Error(message)
}

async function screenshot(page, name) {
  // Let short enter/leave transitions settle so documentation captures show
  // fully opaque dialogs and accurate result states.
  await sleep(380)
  await page.screenshot({ path: join(artifactsDir, name) })
  log(`screenshot -> ${name}`)
}

async function ensureTestClipboard(app) {
  const nativeWorks = await app.evaluate(({ clipboard }) => {
    try {
      const probe = `tide-clipboard-probe-${Date.now()}`
      clipboard.writeText(probe)
      return clipboard.readText() === probe
    } catch {
      return false
    }
  })
  if (nativeWorks) return true
  await app.evaluate(({ clipboard }) => {
    globalThis.__tideClipboard = { text: '', writes: [] }
    clipboard.writeText = (text) => {
      globalThis.__tideClipboard.text = String(text)
      globalThis.__tideClipboard.writes.push(String(text))
    }
    clipboard.readText = () => globalThis.__tideClipboard.text
  })
  return false
}

function startSeeder() {
  return new Promise((resolveSeeder, rejectSeeder) => {
    const child = spawn(
      pythonExe,
      ['scripts/e2e_seed.py', '--root', seedRoot, '--upload-limit-kbps', '56'],
      { cwd: projectRoot, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }
    )
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill()
      rejectSeeder(new Error(`Seeder did not become ready.\n${stderr}`))
    }, 30000)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      stderr += chunk
      if (process.env.TIDE_E2E_VERBOSE) process.stderr.write(chunk)
    })
    child.on('error', (error) => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        rejectSeeder(error)
      }
    })
    child.on('exit', (code, signal) => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        rejectSeeder(new Error(`Seeder exited early (${code}/${signal}).\n${stderr}`))
      }
    })
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      const newline = stdout.indexOf('\n')
      if (newline < 0 || settled) return
      settled = true
      clearTimeout(timer)
      child.stdout.removeAllListeners('data')
      try {
        const info = JSON.parse(stdout.slice(0, newline))
        resolveSeeder({ child, info, stderr: () => stderr })
      } catch (error) {
        child.kill()
        rejectSeeder(new Error(`Could not parse seeder output: ${error.message}\n${stdout.slice(0, 200)}`))
      }
    })
  })
}

async function stopSeeder(seeder) {
  if (!seeder) return
  try {
    seeder.child.stdin.end('quit\n')
  } catch {}
  const exited = await Promise.race([
    new Promise((resolveExit) => seeder.child.once('exit', () => resolveExit(true))),
    sleep(3000).then(() => false)
  ])
  if (!exited) seeder.child.kill()
}

function launchApp() {
  const packagedExe = process.env.TIDE_PACKAGED_EXE
  const executablePath = packagedExe || process.env.TIDE_ELECTRON_EXE || require('electron')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  env.TIDE_USER_DATA_DIR = profileDir
  env.TIDE_WINDOW_WIDTH = '1380'
  env.TIDE_WINDOW_HEIGHT = '880'
  env.TIDE_E2E = '1'
  return electron.launch({
    executablePath,
    // A packaged build already knows its app; the unpackaged Electron binary
    // needs the project folder as its app argument.
    args: packagedExe ? [] : ['.'],
    cwd: packagedExe ? dirname(executablePath) : projectRoot,
    env,
    timeout: 30000
  })
}

async function openWindow(app) {
  const page = await app.firstWindow({ timeout: 30000 })
  page.on('pageerror', (error) => console.error('[renderer pageerror]', error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') console.error('[renderer console error]', message.text())
  })
  await page.waitForLoadState('domcontentloaded')
  await page.locator('.title-status.is-ready').waitFor({ timeout: 30000 })
  return page
}

async function getEnvelope(page) {
  return page.evaluate(() => window.tide.engine.getEnvelope())
}

async function waitForTask(page, id, predicate, what, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    const envelope = await getEnvelope(page)
    last = envelope.snapshot?.torrents?.find((task) => task.id === id) ?? null
    if (last && predicate(last)) return last
    await sleep(100)
  }
  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for ${what}. Last task: ${JSON.stringify(last)}`
  )
}

async function waitForWindowVisible(app, visible, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    last = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      return win ? win.isVisible() : null
    })
    if (last === visible) return
    await sleep(80)
  }
  fail(`Timed out waiting for main window visibility=${visible} (last ${String(last)})`)
}

async function getTrayTooltip(app) {
  return app.evaluate(() => globalThis.__tideTestHooks?.getTrayTooltip?.() ?? null)
}

async function waitForTrayTooltip(app, predicate, what, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    last = await getTrayTooltip(app)
    if (last && predicate(last)) return last
    await sleep(100)
  }
  fail(`Timed out waiting for tray tooltip: ${what} (last ${JSON.stringify(last)})`)
}

async function installCloseDialogStub(app, response) {
  await app.evaluate(({ dialog }, wanted) => {
    globalThis.__tideDialogResponse = wanted
    globalThis.__tideDialogCalls = []
    dialog.showMessageBox = async (...args) => {
      const options = args.length > 1 ? args[1] : args[0]
      globalThis.__tideDialogCalls.push({
        buttons: options.buttons,
        message: options.message,
        detail: options.detail,
        defaultId: options.defaultId,
        cancelId: options.cancelId
      })
      return { response: globalThis.__tideDialogResponse, checkboxChecked: false }
    }
  }, response)
}

function verifyFiles(info, expectedDownloadDir) {
  for (const file of info.files) {
    const target = join(expectedDownloadDir, file.path)
    if (!existsSync(target)) fail(`Expected file is missing: ${target}`)
    const data = readFileSync(target)
    if (data.length !== file.size) fail(`Unexpected size for ${target}: ${data.length} != ${file.size}`)
    const digest = createHash('sha256').update(data).digest('hex')
    if (digest !== file.sha256) fail(`Content hash mismatch for ${target}`)
  }
}

function assert(condition, message) {
  if (!condition) fail(message)
}

async function main() {
  rmSync(runDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
  mkdirSync(join(runDir, 'profile'), { recursive: true })
  mkdirSync(downloadsDir, { recursive: true })
  mkdirSync(artifactsDir, { recursive: true })

  let seeder = null
  let app = null
  let page = null

  try {
    log('starting local seeder + tracker...')
    seeder = await startSeeder()
    const info = seeder.info
    log(`seeder ready: ${info.name} (${info.total} bytes) on 127.0.0.1:${info.port}`)

    log('launching Tide (first run)...')
    app = await launchApp()
    page = await openWindow(app)
    let nativeClipboard = await ensureTestClipboard(app)
    if (!nativeClipboard) {
      log('host clipboard unavailable (OS/Electron clipboard rejected probes); using an in-memory clipboard stub for copy/paste checks')
    }
    await page.locator('.empty-state').waitFor({ timeout: 10000 })
    await screenshot(page, '01-welcome.png')

    // --- settings: point downloads at the isolated scratch directory via UI ---
    log('changing the default download directory through Settings...')
    await page.locator('.sidebar .settings-link').click()
    await page.locator('#settings-dir').waitFor({ timeout: 5000 })
    await page.locator('#settings-dir').fill(downloadsDir)
    await screenshot(page, '02-settings.png')
    await page.locator('.modal-footer .btn-primary', { hasText: '保存设置' }).click()
    await page.locator('#settings-dir').waitFor({ state: 'hidden', timeout: 10000 })
    await page.locator('.toast-item', { hasText: '设置已保存' }).waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {})

    // --- add magnet through the real dialog ---
    log('adding magnet link through the Add dialog...')
    await page.locator('.telemetry .add-button').click()
    await page.locator('#add-magnet').waitFor({ timeout: 5000 })
    assert(
      (await page.locator('#add-save-path').inputValue()) === downloadsDir,
      'Add dialog did not inherit the updated default download directory'
    )
    // Copy through Electron's clipboard, then use the dialog's paste action:
    // this exercises the main-process readText IPC as well as the write path.
    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), info.magnet)
    await page.locator('.add-form .inline-action', { hasText: '从剪贴板粘贴' }).click()
    await page.waitForFunction(
      (expected) => document.querySelector('#add-magnet')?.value === expected,
      info.magnet,
      { timeout: 4000 }
    )
    await screenshot(page, '03-add-magnet.png')
    await page.locator('.modal-footer .btn-primary', { hasText: '添加下载' }).click()
    await page.locator('.torrent-row').first().waitFor({ timeout: 30000 })
    await page.locator('.drawer').waitFor({ timeout: 5000 })
    await page.locator('.file-row').first().waitFor({ timeout: 20000 })
    log('magnet added; metadata arrived, drawing task + files...')

    const active = await waitForTask(
      page,
      info.id,
      (task) => task.state === 'downloading' && task.progress >= 0.04 && task.progress < 0.85,
      'magnet download with visible progress',
      35000
    )
    log(`downloading: ${(active.progress * 100).toFixed(1)}% · ${active.download_rate} B/s`)
    await screenshot(page, '04-downloading.png')

    // --- tray hover tooltip + close prompt: default button minimizes and keeps downloading ---
    log('checking tray tooltip and the default minimize-to-tray close action...')
    assert(
      await app.evaluate(() => typeof globalThis.__tideTestHooks?.showMainWindow === 'function'),
      'main-process tray test hook is missing'
    )
    const activeTip = await waitForTrayTooltip(
      app,
      (tip) => tip.includes(info.name) && tip.includes('下载中') && tip.includes('↓') && tip.includes('B/s'),
      'active download progress and speed'
    )
    log(`tray tooltip while downloading: ${JSON.stringify(activeTip)}`)

    await installCloseDialogStub(app, 0)
    await page.locator('.titlebar .window-btn-close').click()
    await waitForWindowVisible(app, false)
    const firstPrompt = (await app.evaluate(() => globalThis.__tideDialogCalls))[0]
    assert(firstPrompt, 'clicking the title-bar close button did not open the close prompt')
    assert(firstPrompt.buttons.length === 2, `close prompt should offer two choices: ${JSON.stringify(firstPrompt)}`)
    assert(
      firstPrompt.buttons[0].includes('最小化到托盘') && firstPrompt.buttons[1].includes('直接关闭'),
      `unexpected close prompt buttons: ${JSON.stringify(firstPrompt.buttons)}`
    )
    assert(firstPrompt.defaultId === 0 && firstPrompt.cancelId === 0, 'minimize-to-tray must be the default close action')

    const beforeTray = await waitForTask(
      page,
      info.id,
      (task) => task.state === 'downloading',
      'still downloading before hiding to tray',
      10000
    )
    const whileHidden = await waitForTask(
      page,
      info.id,
      (task) => task.state === 'downloading' && task.progress >= beforeTray.progress + 0.004,
      'download progress while the window is hidden in the tray',
      30000
    )
    const hiddenEnvelope = await getEnvelope(page)
    assert(hiddenEnvelope.status === 'ready', 'engine stopped while minimized to tray')
    const hiddenTip = await waitForTrayTooltip(
      app,
      (tip) => tip.includes(info.name) && tip.includes('下载中') && tip.includes('↓'),
      'tooltip update while hidden in the tray'
    )
    assert(hiddenTip !== activeTip, 'tray tooltip did not update while hidden')
    log(
      `minimized to tray: hidden at ${(beforeTray.progress * 100).toFixed(1)}%, still downloading at ${(whileHidden.progress * 100).toFixed(1)}%`
    )
    await app.evaluate(() => globalThis.__tideTestHooks.showMainWindow())
    await waitForWindowVisible(app, true)
    await page.locator('.titlebar .window-btn-close').waitFor({ timeout: 5000 })
    log(`tray tooltip while hidden: ${JSON.stringify(hiddenTip)}`)

    // --- pause through the drawer action, record checkpoint ---
    await page.locator('.drawer .drawer-main-action').click()
    const paused = await waitForTask(
      page,
      info.id,
      (task) => task.state === 'paused',
      'paused task after clicking drawer action',
      15000
    )
    assert(paused.progress > 0.01 && paused.progress < 0.99, `Pause checkpoint looks wrong: ${paused.progress}`)
    log(`paused at ${(paused.progress * 100).toFixed(1)}%`)
    // Let libtorrent's rate window expire so documentation captures show the
    // paused state with a quiet telemetry bar.
    await sleep(1600)
    await screenshot(page, '05-paused.png')
    await page.locator('.drawer .drawer-close').click()
    await page.locator('.drawer').waitFor({ state: 'hidden', timeout: 5000 })
    await screenshot(page, '06-paused-library.png')

    // --- quit entirely, relaunch, and check the paused task was restored ---
    log('closing Tide to test persistence across an application restart...')
    await app.close()
    app = null
    page = null
    await sleep(500)

    log('relaunching Tide...')
    app = await launchApp()
    page = await openWindow(app)
    nativeClipboard = await ensureTestClipboard(app)
    await page.locator('.torrent-row').first().waitFor({ timeout: 20000 })
    const restored = await waitForTask(
      page,
      info.id,
      (task) => task.state === 'paused' && task.progress >= paused.progress - 0.03,
      'restored paused task after relaunch',
      15000
    )
    log(`restored at ${(restored.progress * 100).toFixed(1)}% (saved ${(paused.progress * 100).toFixed(1)}%)`)
    // Regression guard: a restored paused task must not be silently started
    // by libtorrent's auto-manager after its first status update.
    const pauseHoldDeadline = Date.now() + 2800
    while (Date.now() < pauseHoldDeadline) {
      const held = await waitForTask(
        page,
        info.id,
        (task) => task.state === 'paused' && task.paused === true && task.progress >= paused.progress - 0.03,
        'paused task to stay paused after relaunch',
        5000
      )
      assert(held.progress >= paused.progress - 0.03, `Paused progress regressed after relaunch: ${held.progress}`)
      await sleep(150)
    }
    log('restored paused state held for 2.8s without user action')
    await screenshot(page, '07-restored-after-restart.png')

    // --- open the drawer, resume, and wait for completion without restarting from zero ---
    await page.locator('.torrent-row').first().click()
    await page.locator('.drawer').waitFor({ timeout: 5000 })
    await page.locator('.drawer .drawer-main-action').click()
    let minimumProgress = 1
    let completed = null
    const resumeDeadline = Date.now() + 90000
    while (Date.now() < resumeDeadline) {
      const envelope = await getEnvelope(page)
      const task = envelope.snapshot?.torrents?.find((item) => item.id === info.id)
      if (task && task.has_metadata) minimumProgress = Math.min(minimumProgress, task.progress)
      if (task && task.completed && task.progress >= 0.999 && (task.state === 'seeding' || task.state === 'finished')) {
        completed = task
        break
      }
      await sleep(120)
    }
    assert(minimumProgress >= restored.progress - 0.03, `Progress dropped after resume: ${minimumProgress} < ${restored.progress}`)
    assert(completed, 'Timed out waiting for resumed download to complete')
    log(`download completed: ${(completed.progress * 100).toFixed(2)}% (min observed ${(minimumProgress * 100).toFixed(1)}%)`)

    verifyFiles(info, downloadsDir)
    log('downloaded bytes match expected SHA-256 hashes')
    await page.locator('.file-row').first().waitFor({ timeout: 10000 })
    await sleep(500)
    await screenshot(page, '08-completed.png')

    // --- copy the full info hash through the preload bridge ---
    await page.locator('.drawer .hash-button').click()
    await page.locator('.toast-item', { hasText: '已复制信息哈希' }).waitFor({ timeout: 4000 })
    if (nativeClipboard) {
      let clipboardText = ''
      const clipboardDeadline = Date.now() + 4000
      while (Date.now() < clipboardDeadline) {
        clipboardText = await app.evaluate(({ clipboard }) => clipboard.readText())
        if (clipboardText === info.id) break
        await sleep(100)
      }
      assert(
        clipboardText === info.id,
        `Copy hash did not put the full info hash on the clipboard (got ${JSON.stringify(clipboardText)})`
      )
      log('clipboard copy of info hash works')
    } else {
      const writes = await app.evaluate(() => globalThis.__tideClipboard.writes)
      assert(
        writes.includes(info.id),
        `Copy hash did not hand the full info hash to Electron clipboard.writeText (got ${JSON.stringify(writes)})`
      )
      log('copy hash handed the exact full info hash to Electron clipboard.writeText (host clipboard stubbed)')
    }
    await page.locator('.toast-item', { hasText: '已复制信息哈希' }).waitFor({ state: 'hidden', timeout: 7000 }).catch(() => {})

    // --- remove and delete files through the drawer confirmation ---
    log('removing the task with delete-files through the confirmation dialog...')
    await page.locator('.drawer button[aria-label="移除任务"]').click()
    await page.locator('.modal-card', { hasText: '移除这个任务' }).waitFor({ timeout: 5000 })
    await screenshot(page, '09-remove-confirm.png')
    await page.locator('.remove-option', { hasText: '同时删除已下载文件' }).click()
    await page.locator('.modal-footer .btn-danger').click()
    await page.locator('.torrent-row').waitFor({ state: 'detached', timeout: 15000 })
    await page.locator('.drawer').waitFor({ state: 'hidden', timeout: 5000 })
    for (const file of info.files) {
      assert(!existsSync(join(downloadsDir, file.path)), `delete_files left ${file.path} behind`)
    }
    log('task removed and downloaded files deleted')

    // --- add the same swarm via a .torrent file selected through the dialog ---
    log('adding a .torrent through the file tab (dialog stubbed in the main process)...')
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
    }, info.torrent)
    await page.locator('.telemetry .add-button').click()
    await page.locator('#add-magnet').waitFor({ timeout: 5000 })
    await page.getByRole('tab', { name: '种子文件' }).click()
    await page.locator('.file-picker button').click()
    await page.locator('.file-picker.chosen').waitFor({ timeout: 6000 })
    await screenshot(page, '10-add-torrent-file.png')
    await page.locator('.modal-footer .btn-primary', { hasText: '添加下载' }).click()
    await page.locator('.torrent-row').first().waitFor({ timeout: 30000 })
    log('torrent file accepted; waiting for completion...')
    const completedFromFile = await waitForTask(
      page,
      info.id,
      (task) => task.completed && task.progress >= 0.999 && (task.state === 'seeding' || task.state === 'finished'),
      'torrent-file download completion',
      90000
    )
    log(`torrent-file download completed: ${(completedFromFile.progress * 100).toFixed(2)}%`)
    verifyFiles(info, downloadsDir)
    log('torrent-file download bytes match expected SHA-256 hashes')

    // Leave the app on a clean library screenshot for the README.
    await page.locator('.drawer .drawer-close').click()
    await page.locator('.drawer').waitFor({ state: 'hidden', timeout: 5000 })
    await sleep(500)
    await screenshot(page, '11-final-library.png')

    // --- direct-close option: quit, pause every task, and relaunch still paused ---
    log('checking direct close: quit, persist paused=true for every task, relaunch paused...')
    await installCloseDialogStub(app, 1)
    const closed = new Promise((resolveClose) => app.once('close', () => resolveClose(true)))
    void page.locator('.titlebar .window-btn-close').click().catch(() => {})
    await Promise.race([
      closed,
      sleep(15000).then(() => fail('Timed out waiting for Tide to quit after direct close'))
    ])
    app = null
    page = null
    await sleep(500)
    const persisted = JSON.parse(readFileSync(join(profileDir, 'tasks.json'), 'utf8'))
    assert(
      persisted.length === 1 && persisted[0].paused === true,
      `direct close did not persist paused=true: ${JSON.stringify(persisted)}`
    )
    log('direct close exited and persisted paused=true')

    app = await launchApp()
    page = await openWindow(app)
    nativeClipboard = await ensureTestClipboard(app)
    const pausedAfterClose = await waitForTask(
      page,
      info.id,
      (task) => task.state === 'paused' && task.paused === true && task.progress >= 0.999,
      'paused task after relaunching from direct close',
      20000
    )
    await sleep(1800)
    const heldAfterClose = await waitForTask(
      page,
      info.id,
      (task) => task.state === 'paused' && task.paused === true,
      'task to stay paused after direct-close relaunch',
      5000
    )
    assert(
      heldAfterClose.progress >= pausedAfterClose.progress - 0.001,
      'progress changed after direct-close relaunch'
    )
    await screenshot(page, '12-direct-close-restored-paused.png')
    log('relaunch kept the task paused; resume remains a user choice')

    log('PASS — settings, magnet, pause, tray minimize, restart, resume, integrity, remove, torrent file, direct close all verified')
    console.log(JSON.stringify({ ok: true, id: info.id, artifactsDir, minimumProgress: Number(minimumProgress.toFixed(4)) }))
  } catch (error) {
    console.error(`[e2e] FAILED: ${error.stack || error}`)
    if (page && !page.isClosed()) {
      try {
        const debugShot = join(scratchRoot, 'e2e-failure.png')
        await page.screenshot({ path: debugShot })
        console.error(`[e2e] failure screenshot: ${debugShot}`)
        const envelope = await getEnvelope(page)
        console.error('[e2e] last envelope:', JSON.stringify(envelope).slice(0, 5000))
        const body = await page.locator('body').innerText()
        console.error('[e2e] body text:', body.slice(0, 1800).replaceAll('\n', ' | '))
      } catch {}
    }
    process.exitCode = 1
  } finally {
    if (app) {
      try {
        await app.close()
      } catch {
        try {
          app.process().kill()
        } catch {}
      }
    }
    await stopSeeder(seeder)
  }
}

await main()
