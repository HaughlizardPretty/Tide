import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
// Keep temporary profiles, reports and screenshots in the git-ignored .scratch.
const here = resolve(dirname(fileURLToPath(import.meta.url)), '..', '.scratch')
const root = resolve(here, '..')
const electronPath = process.env.TIDE_ELECTRON_EXE || require('electron')
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
const report = {}
mkdirSync(resolve(here, 'audit-shots'), { recursive: true })

async function launch(name, width, height, profileSource) {
  const userData = resolve(here, `audit-profile-${name}`)
  rmSync(userData, { recursive: true, force: true })
  if (profileSource && existsSync(profileSource)) cpSync(profileSource, userData, { recursive: true })
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  env.TIDE_USER_DATA_DIR = userData
  env.TIDE_WINDOW_WIDTH = String(width)
  env.TIDE_WINDOW_HEIGHT = String(height)
  const app = await electron.launch({
    executablePath: electronPath,
    args: ['.'],
    cwd: root,
    env,
    timeout: 30000
  })
  const page = await app.firstWindow({ timeout: 30000 })
  const logs = []
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') logs.push(`${msg.type()}: ${msg.text()}`)
  })
  page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`))
  await page.waitForLoadState('domcontentloaded')
  return { app, page, logs }
}

async function settle(page) {
  await page.locator('.title-status.is-ready').waitFor({ timeout: 30000 }).catch(() => {})
  await page.waitForTimeout(1000)
}

async function axe(page, label) {
  if (!(await page.evaluate(() => Boolean(globalThis.axe)))) {
    // The app keeps a strict CSP (`script-src 'self'`), so an injected inline
    // <script> is rightly refused. page.evaluate goes through CDP and lets the
    // audit load its tooling without loosening the product's CSP.
    await page.evaluate(axeSource)
    if (!(await page.evaluate(() => Boolean(globalThis.axe)))) {
      throw new Error('axe-core did not install a global after evaluate()')
    }
  }
  const results = await page.evaluate(async () => {
    return await globalThis.axe.run(document, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
      }
    })
  })
  const slim = (list) =>
    list.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n) => ({
        target: n.target,
        html: n.html.slice(0, 260),
        failureSummary: n.failureSummary
      }))
    }))
  report[label] = {
    violations: slim(results.violations),
    incomplete: slim(results.incomplete),
    passes: results.passes.length
  }
  console.log(`\n=== AXE ${label}: ${results.violations.length} violations, ${results.incomplete.length} incomplete, ${results.passes.length} passes ===`)
  for (const v of report[label].violations) {
    console.log(`- ${v.id} [${v.impact}] ${v.help} — ${v.nodes.length} node(s)`)
    for (const n of v.nodes.slice(0, 5)) {
      console.log(`    ${n.target.join(' ')} :: ${(n.failureSummary || '').replace(/\n/g, ' | ')}`)
    }
    if (v.nodes.length > 5) console.log(`    ... ${v.nodes.length - 5} more`)
  }
  if (report[label].incomplete.length) {
    console.log('  incomplete:', report[label].incomplete.map((v) => `${v.id}(${v.nodes.length})`).join(', '))
  }
}

function describeFocus(page) {
  return page.evaluate(() => {
    const e = document.activeElement
    if (!e) return null
    return {
      tag: e.tagName,
      cls: typeof e.className === 'string' ? e.className : '',
      role: e.getAttribute('role'),
      ariaLabel: e.getAttribute('aria-label'),
      text: (e.innerText || e.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 46)
    }
  })
}

async function baseScenario() {
  const { app, page, logs } = await launch('base', 1380, 880)
  try {
    await settle(page)
    await page.screenshot({ path: resolve(here, 'audit-shots', 'welcome.png') })
    report['welcome-structure'] = await page.evaluate(() => ({
      inner: [innerWidth, innerHeight],
      scroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
      headings: [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => `${h.tagName}:${h.innerText.trim().slice(0, 40)}`),
      roles: [...document.querySelectorAll('[role]')].map((e) => `${e.tagName}.${e.className}=${e.getAttribute('role')}`).slice(0, 20)
    }))
    console.log('\nWELCOME STRUCTURE', JSON.stringify(report['welcome-structure']))
    await axe(page, 'welcome-1380')

    console.log('\n--- SETTINGS DIALOG ---')
    await page.locator('.sidebar .settings-link').click()
    await page.locator('.modal-card').waitFor({ timeout: 5000 })
    await page.waitForTimeout(450)
    console.log('initial focus:', JSON.stringify(await describeFocus(page)))
    await axe(page, 'settings-dialog')
    const focusSeq = []
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab')
      focusSeq.push((await describeFocus(page))?.ariaLabel || (await describeFocus(page))?.text || (await describeFocus(page))?.tag)
    }
    console.log('Tab focus sequence (14):', JSON.stringify(focusSeq))
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
    console.log('after Escape modal count:', await page.locator('.modal-card').count(), 'focus:', JSON.stringify(await describeFocus(page)))

    console.log('\n--- ADD DIALOG ---')
    await page.locator('.telemetry .add-button').click()
    await page.locator('.modal-card').waitFor({ timeout: 5000 })
    await page.waitForTimeout(450)
    console.log('initial focus:', JSON.stringify(await describeFocus(page)))
    await axe(page, 'add-dialog')
    const tabs = page.locator('.source-tab')
    await tabs.nth(0).focus()
    const before = await tabs.evaluateAll((els) => els.map((e) => ({
      text: e.innerText.trim(), selected: e.getAttribute('aria-selected'), tabindex: e.getAttribute('tabindex'), controls: e.getAttribute('aria-controls')
    })))
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(250)
    const after = await tabs.evaluateAll((els) => els.map((e) => ({
      text: e.innerText.trim(), selected: e.getAttribute('aria-selected'), tabindex: e.getAttribute('tabindex'), controls: e.getAttribute('aria-controls')
    })))
    console.log('tabs before ArrowRight:', JSON.stringify(before))
    console.log('tabs after ArrowRight: ', JSON.stringify(after), 'focus:', JSON.stringify(await describeFocus(page)))
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(250)

    await page.locator('#add-magnet').fill('not-a-magnet')
    await page.locator('.modal-footer .btn-primary').click()
    await page.locator('.form-error').waitFor({ timeout: 8000 })
    const errorState = await page.evaluate(() => {
      const err = document.querySelector('.form-error')
      const input = document.querySelector('#add-magnet')
      return {
        error: err?.innerText,
        invalid: input?.getAttribute('aria-invalid'),
        describedby: input?.getAttribute('aria-describedby'),
        errormessage: input?.getAttribute('aria-errormessage'),
        errorId: err?.id || null
      }
    })
    console.log('form error state:', JSON.stringify(errorState))
    console.log('focus after invalid submit:', JSON.stringify(await describeFocus(page)))
    report['form-error-state'] = errorState
    await page.waitForTimeout(300)
    await page.screenshot({ path: resolve(here, 'audit-shots', 'add-dialog-error.png') })
    await axe(page, 'add-dialog-error')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(450)
    console.log('dialog console warnings/errors:', JSON.stringify(logs))
    report['base-console'] = logs
  } finally {
    await app.close().catch(() => {})
  }
}

async function populatedScenario() {
  const sourceProfile = resolve(here, 'e2e-run', 'profile')
  if (!existsSync(join(sourceProfile, 'tasks.json'))) {
    console.log('SKIP populated scenario — no e2e-run profile')
    return
  }
  const { app, page, logs } = await launch('populated', 1380, 880, sourceProfile)
  try {
    await settle(page)
    await page.locator('.torrent-row').first().waitFor({ timeout: 30000 })
    await page.waitForTimeout(800)
    await page.screenshot({ path: resolve(here, 'audit-shots', 'populated.png') })
    const row = page.locator('.torrent-row').first()
    console.log('\n--- POPULATED LIBRARY ---')
    console.log('row tag/attrs:', JSON.stringify(await row.evaluate((e) => ({
      tag: e.tagName,
      role: e.getAttribute('role'),
      label: e.getAttribute('aria-label'),
      pressed: e.getAttribute('aria-pressed'),
      tabindex: e.getAttribute('tabindex'),
      nestedButtons: [...e.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')),
      parentClass: e.parentElement?.className,
      parentRole: e.parentElement?.getAttribute('role')
    }))))
    await axe(page, 'library-populated')
    console.log('--- DRAWER OPEN ---')
    await row.click()
    await page.locator('.drawer').waitFor({ timeout: 5000 })
    await page.waitForTimeout(650)
    console.log('drawer attrs:', JSON.stringify(await page.locator('.drawer').evaluate((e) => ({
      tag: e.tagName, role: e.getAttribute('role'), label: e.getAttribute('aria-label'), modal: e.getAttribute('aria-modal')
    }))))
    console.log('focus after opening drawer:', JSON.stringify(await describeFocus(page)))
    await page.screenshot({ path: resolve(here, 'audit-shots', 'drawer-open.png') })
    await axe(page, 'drawer-open')
    report['populated-console'] = logs
    console.log('populated console warnings/errors:', JSON.stringify(logs))
  } catch (error) {
    console.log('populated scenario error:', error.message)
  } finally {
    await app.close().catch(() => {})
  }
}

async function viewportScenario(name, width, height) {
  const { app, page, logs } = await launch(`vp-${name}`, width, height)
  try {
    await settle(page)
    const metrics = await page.evaluate(() => {
      const rect = (sel) => {
        const e = document.querySelector(sel)
        if (!e) return null
        const r = e.getBoundingClientRect()
        return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }
      }
      return {
        inner: [innerWidth, innerHeight],
        docScroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
        htmlOverflowX: document.documentElement.scrollWidth > innerWidth,
        bodyOverflowX: document.body.scrollWidth > innerWidth,
        sidebar: rect('.sidebar'),
        telemetry: rect('.telemetry'),
        addButton: rect('.telemetry .add-button'),
        library: rect('.library'),
        empty: rect('.empty-state'),
        search: rect('.search-box'),
        scrollContainer: (() => { const e = document.querySelector('.content-scroll'); return e ? [e.clientWidth, e.clientHeight, e.scrollWidth, e.scrollHeight] : null })()
      }
    })
    report[`viewport-${name}`] = metrics
    console.log(`\nVIEWPORT ${name}:`, JSON.stringify(metrics))
    if (logs.length) console.log('console:', JSON.stringify(logs))
    await page.screenshot({ path: resolve(here, 'audit-shots', `${name}.png`) })
  } finally {
    await app.close().catch(() => {})
  }
}

await baseScenario()
await populatedScenario()
await viewportScenario('min-980x660', 980, 660)
await viewportScenario('tablet-768x1024', 768, 1024)
await viewportScenario('desktop-1024x768', 1024, 768)
await viewportScenario('desktop-1440x900', 1440, 900)
writeFileSync(resolve(here, 'a11y-report.json'), JSON.stringify(report, null, 2))
console.log('\nREPORT written:', resolve(here, 'a11y-report.json'))
const violations = Object.values(report).reduce(
  (count, entry) => count + (Array.isArray(entry.violations) ? entry.violations.length : 0),
  0
)
if (violations > 0) {
  console.error(`Accessibility audit failed: ${violations} violation(s) found.`)
  process.exitCode = 1
} else {
  console.log('Accessibility audit passed: 0 axe violations across all checked states.')
}
