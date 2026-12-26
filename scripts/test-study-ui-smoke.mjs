import { spawn, execSync } from 'node:child_process'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const WORKDIR = process.env.DAYBIT_WORKDIR || path.resolve(import.meta.dirname, '..')
const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PREVIEW_PORT = 5199
const CDP_PORT = 9249
const APP_URL = `http://127.0.0.1:${PREVIEW_PORT}/#/Study`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function killTree(pid) {
  if (!pid) return
  try {
    execSync(`taskkill /F /T /PID ${pid}`, { stdio: 'ignore' })
  } catch {}
}

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return res
    } catch {}
    await sleep(200)
  }
  throw new Error(`Timed out waiting for ${url}`)
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl
    this.ws = null
    this.nextId = 1
    this.pending = new Map()
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl)
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve
      this.ws.onerror = reject
    })
    this.ws.onmessage = (evt) => {
      const msg = JSON.parse(String(evt.data))
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(JSON.stringify(msg.error)))
        else resolve(msg.result)
      }
    }
  }
  send(method, params = {}) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async evalJson(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) {
      throw new Error(`Runtime exception: ${JSON.stringify(res.exceptionDetails)}`)
    }
    return res.result?.value
  }
  close() {
    try { this.ws?.close() } catch {}
  }
}

async function main() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daybit-study-ui-'))
  const previewProc = spawn(
    'cmd.exe',
    ['/c', 'npx.cmd', 'vite', 'preview', '--port', String(PREVIEW_PORT), '--host', '127.0.0.1', '--strictPort'],
    { cwd: WORKDIR, stdio: 'ignore' },
  )
  let edgeProc = null
  let cdp = null
  try {
    await waitForHttp(`http://127.0.0.1:${PREVIEW_PORT}/`)
    edgeProc = spawn(
      EDGE_PATH,
      [
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${userDataDir}`,
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        APP_URL,
      ],
      { stdio: 'ignore' },
    )
    await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/version`)
    const targetsRes = await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/list`)
    const targets = await targetsRes.json()
    const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
    assert.ok(pageTarget, 'Expected Edge page target')

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl)
    await cdp.connect()
    await cdp.send('Runtime.enable')
    await cdp.send('Page.enable')
    await sleep(1200)

    // 1. Navigate to Study & verify upward-only UI + IndexedDB v6 schema
    const navRes = await cdp.evalJson(`(async () => {
      const studyBtn = Array.from(document.querySelectorAll('a, button')).find(el => /\\bStudy\\b/i.test(el.textContent || ''));
      if (studyBtn) studyBtn.click();
      await new Promise(r => setTimeout(r, 800));
      const text = document.body.innerText || '';
      const hasStartStudy = text.includes('Start Study');
      const hasPause = !!Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Pause');
      const hasReviewLater = text.includes('Review later');
      return { hasStartStudy, hasPause, hasReviewLater };
    })()`)
    assert.equal(navRes.hasStartStudy, true, 'Study page must show Start Study')
    assert.equal(navRes.hasPause, false, 'Pause button must be removed')
    assert.equal(navRes.hasReviewLater, false, 'Review later must be removed')

    const idbCheck = await cdp.evalJson(`new Promise((resolve, reject) => {
      const req = indexedDB.open('daybit_browser_db');
      req.onsuccess = () => {
        const db = req.result;
        const hasTimerStore = db.objectStoreNames.contains('study_timer_state');
        const tx = db.transaction('study_sessions', 'readonly');
        const store = tx.objectStore('study_sessions');
        const hasCycleIdx = store.indexNames.contains('cycleDate');
        const hasBatchIdx = store.indexNames.contains('parentBatchId');
        const v = db.version;
        db.close();
        resolve({ version: v, hasTimerStore, hasCycleIdx, hasBatchIdx });
      };
      req.onerror = () => reject(req.error);
    })`)
    assert.equal(idbCheck.version, 6)
    assert.equal(idbCheck.hasTimerStore, true)
    assert.equal(idbCheck.hasCycleIdx, true)
    assert.equal(idbCheck.hasBatchIdx, true)

    // 2. Real Start -> 2s upward count -> End -> Review Modal (no silent <5s discard, no X close, no Escape close) -> Log Session
    const flowRes = await cdp.evalJson(`(async () => {
      const findBtn = (txt) => Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes(txt));
      const startBtn = findBtn('Start Study');
      if (!startBtn) throw new Error('Start Study button not found');
      startBtn.click();
      await new Promise(r => setTimeout(r, 2200));

      const endBtn = findBtn('End & Log Session');
      if (!endBtn) throw new Error('End & Log Session button not found');
      endBtn.click();
      await new Promise(r => setTimeout(r, 700));

      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) throw new Error('Review modal did not open for 2s timer session');
      const hasCloseX = !!dialog.querySelector('button[aria-label="Close review modal"], button[aria-label="Close session details"]');
      const hasReviewLaterInModal = (dialog.textContent || '').includes('Review later');

      // Press Escape — modal must remain open
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise(r => setTimeout(r, 200));
      const stillOpenAfterEsc = !!document.querySelector('[role="dialog"]');

      // Attempt to navigate to Overview while unresolved — modal must remain open (no indirect Review Later)
      const overviewBtn = Array.from(document.querySelectorAll('a, button')).find(el => /\\bOverview\\b/i.test(el.textContent || ''));
      if (overviewBtn) overviewBtn.click();
      await new Promise(r => setTimeout(r, 300));
      const stillOpenAfterNav = !!document.querySelector('[role="dialog"]');

      // Click Log Session
      const logBtn = Array.from(document.querySelectorAll('[role="dialog"] button')).find(b => (b.textContent || '').includes('Log Session'));
      if (!logBtn) throw new Error('Log Session button not found');
      logBtn.click();
      await new Promise(r => setTimeout(r, 600));
      const closedAfterLog = !document.querySelector('[role="dialog"]');

      return { hasCloseX, hasReviewLaterInModal, stillOpenAfterEsc, stillOpenAfterNav, closedAfterLog };
    })()`)

    assert.equal(flowRes.hasCloseX, false, 'Unresolved review modal must not have X close button')
    assert.equal(flowRes.hasReviewLaterInModal, false, 'Unresolved review modal must not have Review later')
    assert.equal(flowRes.stillOpenAfterEsc, true, 'Escape must not dismiss unresolved review')
    assert.equal(flowRes.stillOpenAfterNav, true, 'Navigation must not dismiss unresolved review')
    assert.equal(flowRes.closedAfterLog, true, 'Log Session must resolve and close modal')

    console.log('EDGE_BEHAVIORAL_UI_PASSED:', JSON.stringify({ idbCheck, flowRes }))
  } finally {
    cdp?.close()
    killTree(edgeProc?.pid)
    killTree(previewProc?.pid)
    try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch {}
  }
}

main().catch((err) => {
  console.error('UI_SMOKE_FAILED:', err)
  process.exit(1)
})
