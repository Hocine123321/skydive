import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { chromium } from 'playwright'

const DIST = resolve('dist')
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
}

const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname)
    if (pathname === '/favicon.ico') {
      response.writeHead(204)
      response.end()
      return
    }
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
    const file = resolve(join(DIST, relative))
    if (file !== DIST && !file.startsWith(`${DIST}${sep}`)) {
      response.writeHead(403)
      response.end('forbidden')
      return
    }
    const data = await readFile(file)
    response.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' })
    response.end(data)
  } catch {
    response.writeHead(404)
    response.end('not found')
  }
})

await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
const address = server.address()
if (!address || typeof address === 'string') throw new Error('Could not bind the demo server.')
const base = `http://127.0.0.1:${address.port}/`

const browser = await chromium.launch({ headless: true })
let failed = false
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') pageErrors.push(message.text())
  })

  await page.goto(base, { waitUntil: 'networkidle' })
  await page.getByRole('heading', { name: /Type it/i }).waitFor({ timeout: 10_000 })
  const log = page.locator('.demo-log')

  // 1. Switch windows, click a button, see the result.
  await page.getByRole('button', { name: /Switch to Files and export/ }).click()
  await log.getByText('Switched to Files and exported the report.').waitFor({ timeout: 10_000 })

  // 2. Fill three fields, pause for review, cancel and keep the draft.
  await page.getByRole('button', { name: /Draft an email, stop before sending/ }).click()
  await page.getByRole('button', { name: 'Cancel' }).waitFor({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Cancel' }).click()
  await log.getByText('Held off on sending. The draft is ready when you are.').waitFor({ timeout: 6000 })
  const draftTo = await page.getByLabel('Email recipient').inputValue()
  if (draftTo !== 'sam@example.com') throw new Error(`Expected the draft recipient to be kept, got "${draftTo}".`)

  // 3. Type a note and save it.
  await page.getByRole('button', { name: /Type a note and save it/ }).click()
  await log.getByText('Saved "Hello from Skydive" in Notes.').waitFor({ timeout: 10_000 })
  const note = await page.getByLabel('Scratch note').inputValue()
  if (note !== 'Hello from Skydive') throw new Error(`Expected the typed note, got "${note}".`)

  const tape = await page.locator('.demo-hud .latency-tape-value').innerText()
  if (!/ms|s/.test(tape)) throw new Error(`The latency tape did not show a measured value: "${tape}".`)

  // 4. Free typing fallback: an unknown request is answered, not executed.
  await page.getByLabel('Demo command').fill('Tell me a joke')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await log.getByText(/This demo knows three flows/).waitFor({ timeout: 6000 })

  // 5. Phone layout must not scroll sideways.
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const mobileErrors = []
  mobile.on('pageerror', (error) => mobileErrors.push(error.message))
  await mobile.goto(base, { waitUntil: 'networkidle' })
  await mobile.getByRole('heading', { name: /Type it/i }).waitFor({ timeout: 10_000 })
  const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  if (overflow > 2) throw new Error(`The phone layout scrolls sideways by ${overflow}px.`)
  await mobile.getByRole('button', { name: /Switch to Files and export/ }).click()
  await mobile.locator('.demo-log').getByText('Switched to Files and exported the report.').waitFor({ timeout: 10_000 })

  const allErrors = [...pageErrors, ...mobileErrors]
  if (allErrors.length > 0) throw new Error(`Page errors: ${allErrors.join(' | ')}`)

  console.log(`DEMO_E2E_OK latency=${tape} overflow=${overflow}px`)
} catch (error) {
  failed = true
  console.error(error instanceof Error ? error.stack ?? error.message : String(error))
} finally {
  await browser.close()
  await new Promise((resolveClose) => server.close(resolveClose))
}
process.exit(failed ? 1 : 0)
