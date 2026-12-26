import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const WORKDIR = 'P:\\Downloads\\Project\\daybit-integration-isolated'
const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const VITE_PORT = 5197
const CDP_PORT = 9238
const BASE_URL = `http://127.0.0.1:${VITE_PORT}/`
const APP_URL = `http://127.0.0.1:${VITE_PORT}/#/Overview`

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return res
    } catch { }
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
      const msg = JSON.parse(typeof evt.data === 'string' ? evt.data : String(evt.data))
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id)
        if (entry) {
          this.pending.delete(msg.id)
          if (msg.error) entry.reject(new Error(`${entry.method}: ${JSON.stringify(msg.error)}`))
          else entry.resolve(msg.result)
        }
      }
    }
  }
  send(method, params = {}) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { method, resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text)
    }
    return res.result?.value
  }
  close() {
    try { this.ws?.close() } catch { }
  }
}

async function waitForSelector(client, selector, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await client.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) return
    await sleep(150)
  }
  throw new Error(`Timed out waiting for ${selector}`)
}

async function run() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daybit-fix01-edge-'))
  let viteProc = null
  let edgeProc = null
  const clients = []

  try {
    viteProc = spawn(
      'cmd.exe',
      ['/c', 'pnpm', 'exec', 'vite', '--port', String(VITE_PORT), '--host', '127.0.0.1', '--strictPort'],
      {
        cwd: WORKDIR,
        env: { ...process.env, DAYBIT_DISABLE_HMR: '1', DAYBIT_DEV_PORT: String(VITE_PORT) },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    )
    await waitForHttp(BASE_URL, 25000)

    edgeProc = spawn(
      EDGE_PATH,
      [
        '--headless=new',
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${userDataDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-gpu',
        APP_URL,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    )
    await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/version`, 20000)

    let targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()
    let tabATarget = targets.find((t) => t.type === 'page' && t.url.startsWith(BASE_URL))
    if (!tabATarget) {
      tabATarget = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(APP_URL)}`, { method: 'PUT' })).json()
    }
    const tabBTarget = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(APP_URL)}`, { method: 'PUT' })).json()

    const tabA = new CdpClient(tabATarget.webSocketDebuggerUrl)
    const tabB = new CdpClient(tabBTarget.webSocketDebuggerUrl)
    clients.push(tabA, tabB)
    await tabA.connect()
    await tabB.connect()
    await tabA.send('Runtime.enable')
    await tabB.send('Runtime.enable')
    await waitForSelector(tabA, 'nav[aria-label="Main navigation"]')
    await waitForSelector(tabB, 'nav[aria-label="Main navigation"]')

    const initSnippet = `
      (async () => {
        const { dataModeService } = await import('/src/core/services/dataModeService.ts');
        const { indexedDbStorageAdapter } = await import('/src/core/services/storage/IndexedDbStorageAdapter.ts');
        const { browserBackupService } = await import('/src/core/services/backup/browserBackupService.ts');
        dataModeService.setMode('real');
        await indexedDbStorageAdapter.initialize();
        window.__fx = { dataModeService, indexedDbStorageAdapter, browserBackupService };
        return { isMemoryFallback: Boolean(indexedDbStorageAdapter.isMemoryFallback), hasLocks: Boolean(navigator.locks?.request) };
      })()
    `
    const initA = await tabA.eval(initSnippet)
    const initB = await tabB.eval(initSnippet)
    assert.equal(initA.isMemoryFallback, false)
    assert.equal(initB.isMemoryFallback, false)
    assert.equal(initA.hasLocks, true)

    // 1. Tab B commits rule_before_restore; Tab A builds payload and must include it
    await tabB.eval(`
      (async () => {
        const now = new Date().toISOString();
        await window.__fx.indexedDbStorageAdapter.insert('classification_rules', {
          id: 'rule_before_restore',
          userId: 'local_user',
          targetType: 'domain',
          matchPattern: 'before-restore.example',
          classification: 'Study',
          category: 'Productivity',
          priority: 100,
          isEnabled: true,
          isStudy: true,
          syncStatus: 'pending_sync',
          version: 1,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
      })()
    `)
    const snapshotHasTabBPreWrite = await tabA.eval(`
      (async () => {
        const payload = await window.__fx.browserBackupService.buildBackupPayload();
        window.__cleanSnap = payload;
        return payload.data.classification_rules.some((r) => r.id === 'rule_before_restore');
      })()
    `)
    assert.equal(snapshotHasTabBPreWrite, true)

    // 2. Tab A enters failing restore (held inside restoreAllStores); Tab B runs concurrent restore (rejected)
    //    AND multiple ordinary writes (insert, update, applySettingsPatch) which must WAIT and then PERSIST!
    await tabA.eval(`
      (async () => {
        const { indexedDbStorageAdapter, browserBackupService } = window.__fx;
        const origRestore = indexedDbStorageAdapter.restoreAllStores.bind(indexedDbStorageAdapter);
        window.__origRestore = origRestore;
        let firstCall = true;
        window.__restoreEntered = false;
        indexedDbStorageAdapter.restoreAllStores = async (data, opts) => {
          if (firstCall) {
            firstCall = false;
            window.__restoreEntered = true;
            await new Promise((_res, rej) => { window.__failRestore = rej; });
          }
          return origRestore(data, opts);
        };
        window.__restoreOutcome = null;
        window.__restorePromise = browserBackupService.restoreBrowserBackup(window.__cleanSnap)
          .then((r) => { window.__restoreOutcome = { ok: true, r }; })
          .catch((e) => { window.__restoreOutcome = { ok: false, err: e.message || String(e) }; });
      })()
    `)
    for (let i = 0; i < 40; i++) {
      if (await tabA.eval(`Boolean(window.__restoreEntered)`)) break
      await sleep(50)
    }
    assert.equal(await tabA.eval(`Boolean(window.__restoreEntered)`), true)

    // Concurrent restore in Tab B must fail closed immediately
    const concurrentRestoreErr = await tabB.eval(`
      (async () => {
        try {
          const p = await window.__fx.browserBackupService.buildBackupPayload();
          await window.__fx.browserBackupService.restoreBrowserBackup(p);
          return null;
        } catch (e) {
          return e.message || String(e);
        }
      })()
    `)
    assert.match(concurrentRestoreErr, /Another browser tab or context is currently restoring/i)

    // Launch multiple ordinary write types in Tab B while Tab A holds exclusive lock
    await tabB.eval(`
      (() => {
        const { indexedDbStorageAdapter } = window.__fx;
        const now = new Date().toISOString();
        window.__tabBWritesDone = false;
        window.__tabBWritesErr = null;
        window.__tabBWritesPromise = Promise.all([
          indexedDbStorageAdapter.insert('classification_rules', {
            id: 'rule_during_failing_restore',
            userId: 'local_user',
            targetType: 'domain',
            matchPattern: 'during-failing-restore.example',
            classification: 'Productive',
            category: 'Development',
            priority: 110,
            isEnabled: true,
            syncStatus: 'pending_sync',
            version: 1,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          }),
          indexedDbStorageAdapter.update('classification_rules', 'rule_before_restore', { priority: 777 }),
          indexedDbStorageAdapter.applySettingsPatch({ idleThresholdSeconds: 420 }),
        ]).then(() => { window.__tabBWritesDone = true; })
          .catch((e) => { window.__tabBWritesDone = true; window.__tabBWritesErr = e.message || String(e); });
      })()
    `)
    await sleep(300)
    assert.equal(await tabB.eval(`Boolean(window.__tabBWritesDone)`), false, 'Tab B ordinary writes must wait while Tab A holds restore lock')

    // Fail Tab A restore -> rollback completes -> Tab B writes acquire shared lock and commit
    const failResult = await tabA.eval(`
      (async () => {
        window.__failRestore(new Error('Simulated cross-tab restore failure'));
        await window.__restorePromise;
        window.__fx.indexedDbStorageAdapter.restoreAllStores = window.__origRestore;
        return window.__restoreOutcome;
      })()
    `)
    assert.equal(failResult.ok, false)
    assert.match(failResult.err, /Database has been preserved/i)

    await tabB.eval(`window.__tabBWritesPromise`)
    assert.equal(await tabB.eval(`window.__tabBWritesErr`), null)

    // Read back from Tab A (separate browser context!) to verify all Tab B writes survived rollback
    const readbackFromTabA = await tabA.eval(`
      (async () => {
        const { indexedDbStorageAdapter } = window.__fx;
        const rBefore = await indexedDbStorageAdapter.getById('classification_rules', 'rule_before_restore');
        const rDuring = await indexedDbStorageAdapter.getById('classification_rules', 'rule_during_failing_restore');
        const settings = await indexedDbStorageAdapter.query('tracking_settings');
        return {
          beforePriority: rBefore ? rBefore.priority : null,
          duringPattern: rDuring ? rDuring.matchPattern : null,
          idleThresholdSeconds: settings[0] ? settings[0].idleThresholdSeconds : null,
        };
      })()
    `)
    assert.deepEqual(readbackFromTabA, {
      beforePriority: 777,
      duringPattern: 'during-failing-restore.example',
      idleThresholdSeconds: 420,
    })

    // 3. Successful restoration + subsequent queued write ordering (queued write must NOT be overwritten by restore or cache sync)
    await tabA.eval(`
      (async () => {
        const { indexedDbStorageAdapter, browserBackupService } = window.__fx;
        const origRestore = indexedDbStorageAdapter.restoreAllStores.bind(indexedDbStorageAdapter);
        let firstCall = true;
        window.__succRestoreEntered = false;
        indexedDbStorageAdapter.restoreAllStores = async (data, opts) => {
          if (firstCall) {
            firstCall = false;
            window.__succRestoreEntered = true;
            await new Promise((res) => { window.__releaseSuccRestore = res; });
          }
          return origRestore(data, opts);
        };
        window.__succRestorePromise = browserBackupService.restoreBrowserBackup(window.__cleanSnap);
      })()
    `)
    for (let i = 0; i < 40; i++) {
      if (await tabA.eval(`Boolean(window.__succRestoreEntered)`)) break
      await sleep(50)
    }
    await tabB.eval(`
      (() => {
        const now = new Date().toISOString();
        window.__queuedAfterSuccPromise = window.__fx.indexedDbStorageAdapter.insert('classification_rules', {
          id: 'rule_after_success_restore',
          userId: 'local_user',
          targetType: 'domain',
          matchPattern: 'after-success-restore.example',
          classification: 'Study',
          category: 'Productivity',
          priority: 120,
          isEnabled: true,
          isStudy: true,
          syncStatus: 'pending_sync',
          version: 1,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
      })()
    `)
    await tabA.eval(`
      (async () => {
        window.__releaseSuccRestore();
        const res = await window.__succRestorePromise;
        window.__fx.indexedDbStorageAdapter.restoreAllStores = window.__origRestore;
        return res;
      })()
    `)
    await tabB.eval(`window.__queuedAfterSuccPromise`)
    const afterSuccessReadback = await tabA.eval(`
      (async () => {
        const { indexedDbStorageAdapter } = window.__fx;
        const rSnap = await indexedDbStorageAdapter.getById('classification_rules', 'rule_before_restore');
        const rRolled = await indexedDbStorageAdapter.getById('classification_rules', 'rule_during_failing_restore');
        const rQueued = await indexedDbStorageAdapter.getById('classification_rules', 'rule_after_success_restore');
        return {
          hasSnapRule: Boolean(rSnap),
          hasRolledBackRule: Boolean(rRolled),
          queuedPattern: rQueued ? rQueued.matchPattern : null,
        };
      })()
    `)
    assert.deepEqual(afterSuccessReadback, {
      hasSnapRule: true,
      hasRolledBackRule: false,
      queuedPattern: 'after-success-restore.example',
    })

    // 4. Nested restore barrier (with valid parent token) must not deadlock,
    //    AND an unrelated async write in the SAME Tab A must NOT bypass an active restore barrier!
    const sameRuntimeIsolation = await tabA.eval(`
      (async () => {
        const a = window.__fx.indexedDbStorageAdapter;
        let releaseHold;
        let enteredHold = false;
        const holdPromise = a.withRestoreWriteBarrier(async (restoreToken) => {
          enteredHold = true;
          const nested = await a.withRestoreWriteBarrier(async () => 'nested_ok', restoreToken);
          await new Promise((res) => { releaseHold = res; });
          return nested;
        });
        while (!enteredHold) await new Promise((r) => setTimeout(r, 10));

        let unrelatedWriteDone = false;
        const now = new Date().toISOString();
        const unrelatedWrite = a.insert('classification_rules', {
          id: 'rule_same_tab_unrelated',
          userId: 'local_user',
          targetType: 'domain',
          matchPattern: 'same-tab-unrelated.example',
          classification: 'Neutral',
          category: 'Other',
          priority: 105,
          isEnabled: true,
          syncStatus: 'pending_sync',
          version: 1,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }).then(() => { unrelatedWriteDone = true; });

        await new Promise((r) => setTimeout(r, 200));
        const bypassedWhileActive = unrelatedWriteDone;
        releaseHold();
        const nestedRes = await holdPromise;
        await unrelatedWrite;
        const persisted = await a.getById('classification_rules', 'rule_same_tab_unrelated');
        return { nestedRes, bypassedWhileActive, persistedAfterRelease: Boolean(persisted) };
      })()
    `)
    assert.equal(sameRuntimeIsolation.nestedRes, "nested_ok")
    assert.equal(sameRuntimeIsolation.bypassedWhileActive, false, "Unrelated same-runtime write must NOT bypass active restore barrier")
    assert.equal(sameRuntimeIsolation.persistedAfterRelease, true)
    const nestedOk = sameRuntimeIsolation.nestedRes

    await tabB.eval(`
      (async () => {
        window.__fx.dataModeService.setMode('demo');
        const now = new Date().toISOString();
        await window.__fx.indexedDbStorageAdapter.insert('classification_rules', {
          id: 'rule_demo_only',
          userId: 'demo',
          targetType: 'domain',
          matchPattern: 'demo-only.example',
          classification: 'Neutral',
          category: 'Other',
          priority: 1,
          isEnabled: true,
          syncStatus: 'local_only',
          version: 1,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
        window.__fx.dataModeService.setMode('real');
      })()
    `)
    assert.equal(await tabA.eval(`(async () => Boolean(await window.__fx.indexedDbStorageAdapter.getById('classification_rules', 'rule_demo_only')))()`), false)

    // Subsequent clean restore from Tab B succeeds
    const subsequentRestore = await tabB.eval(`
      (async () => {
        const p = await window.__fx.browserBackupService.buildBackupPayload();
        return await window.__fx.browserBackupService.restoreBrowserBackup(p);
      })()
    `)
    assert.equal(subsequentRestore.success, true)

    // 5. Fail closed when Web Locks unavailable in real browser IndexedDB, while ordinary writes remain functional
    const noLocksResult = await tabB.eval(`
      (async () => {
        const origDesc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'locks');
        Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
        let restoreErr = null;
        let ordinaryOk = false;
        try {
          const p = await window.__fx.browserBackupService.buildBackupPayload();
          await window.__fx.browserBackupService.restoreBrowserBackup(p);
        } catch (e) {
          restoreErr = e.message || String(e);
        }
        try {
          await window.__fx.indexedDbStorageAdapter.applySettingsPatch({ idleThresholdSeconds: 300 });
          ordinaryOk = true;
        } finally {
          if (origDesc) Object.defineProperty(navigator, 'locks', origDesc);
        }
        return { restoreErr, ordinaryOk };
      })()
    `)
    assert.match(noLocksResult.restoreErr, /Web Locks coordination is unavailable/i)
    assert.equal(noLocksResult.ordinaryOk, true)

    console.log(JSON.stringify({
      status: 'FIX01_REAL_TWO_TAB_IDB_PASS',
      snapshotHasTabBPreWrite,
      concurrentRestoreErr,
      readbackFromTabA,
      afterSuccessReadback,
      nestedOk,
      subsequentRestoreSuccess: subsequentRestore.success,
      noLocksResult,
    }, null, 2))
  } finally {
    for (const c of clients) c.close()
    if (edgeProc) try { spawn('taskkill', ['/PID', String(edgeProc.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { }
    if (viteProc) try { spawn('taskkill', ['/PID', String(viteProc.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { }
    await sleep(400)
    try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch { }
  }
}

run().catch((err) => { console.error(err); process.exit(1) })
