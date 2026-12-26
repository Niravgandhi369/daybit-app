// Durable Mock IndexedDB Implementation (Finding 3)
// Provides accurate native W3C IndexedDB transaction
// semantics, staging, and atomic commit/rollback.

class MockIDBRequest {
  constructor() {
    this.result = undefined
    this.error = null
    this._onsuccess = null
    this._onerror = null
    this._completed = false
  }

  get onsuccess() { return this._onsuccess }
  set onsuccess(fn) {
    this._onsuccess = fn
    if (this._completed && !this.error && fn) {
      queueMicrotask(() => fn())
    }
  }

  get onerror() { return this._onerror }
  set onerror(fn) {
    this._onerror = fn
    if (this._completed && this.error && fn) {
      queueMicrotask(() => fn())
    }
  }
}

class MockIDBTransaction {
  constructor(db, storeNames, mode) {
    this.db = db
    this.storeNames = Array.isArray(storeNames) ? storeNames : [storeNames]
    this.mode = mode
    this._oncomplete = null
    this._onerror = null
    this._onabort = null
    this.error = null
    this.aborted = false
    this.committed = false
    this.staging = new Map()
    this._commitTimer = null

    for (const name of this.storeNames) {
      const realStore = db._getStore(name)
      this.staging.set(name, new Map(realStore))
    }

    this._scheduleCommit()
  }

  get oncomplete() { return this._oncomplete }
  set oncomplete(fn) {
    this._oncomplete = fn
    if (this.committed && !this.aborted && fn) {
      queueMicrotask(() => fn())
    }
  }

  get onerror() { return this._onerror }
  set onerror(fn) { this._onerror = fn }

  get onabort() { return this._onabort }
  set onabort(fn) {
    this._onabort = fn
    if (this.aborted && fn) {
      queueMicrotask(() => fn())
    }
  }

  _scheduleCommit() {
    if (this._commitTimer) clearTimeout(this._commitTimer)
    this._commitTimer = setTimeout(() => {
      this._commitTimer = null
      this._executeCommit()
    }, 0)
  }

  _executeCommit() {
    if (this.aborted || this.committed) return
    this.committed = true
    if (this.mode === 'readwrite') {
      for (const [name, stagedMap] of this.staging.entries()) {
        const realStore = this.db._getStore(name)
        realStore.clear()
        for (const [k, v] of stagedMap.entries()) {
          realStore.set(k, structuredClone(v))
        }
      }
    }
    if (this._oncomplete) {
      const fn = this._oncomplete
      queueMicrotask(() => fn())
    }
  }

  commit() {
    if (this._commitTimer) clearTimeout(this._commitTimer)
    this._executeCommit()
  }

  objectStore(name) {
    const stagedMap = this.staging.get(name)
    if (!stagedMap) {
      throw new Error(`[Mock IDB] Store '${name}' not included in transaction [${this.storeNames.join(', ')}]`)
    }
    return new MockIDBObjectStore(this, name, stagedMap)
  }

  abort() {
    if (this.committed || this.aborted) return
    this.aborted = true
    if (this._commitTimer) clearTimeout(this._commitTimer)
    this.staging.clear()
    if (this._onabort) {
      const fn = this._onabort
      queueMicrotask(() => fn())
    }
  }
}

class MockIDBObjectStore {
  constructor(tx, name, stagedMap) {
    this.tx = tx
    this.name = name
    this.stagedMap = stagedMap
    this.keyPath = 'id'
    this.indices = new Set()
    this.indexNames = {
      contains: (s) => this.indices.has(s)
    }
  }

  get(key) {
    const req = new MockIDBRequest()
    if (this.tx) this.tx._scheduleCommit()
    queueMicrotask(() => {
      req.result = this.stagedMap.get(key) ? structuredClone(this.stagedMap.get(key)) : undefined
      req._completed = true
      if (req.onsuccess) req.onsuccess()
    })
    return req
  }

  getAll() {
    const req = new MockIDBRequest()
    if (this.tx) this.tx._scheduleCommit()
    queueMicrotask(() => {
      req.result = Array.from(this.stagedMap.values()).map(v => structuredClone(v))
      req._completed = true
      if (req.onsuccess) req.onsuccess()
    })
    return req
  }

  count() {
    const req = new MockIDBRequest()
    if (this.tx) this.tx._scheduleCommit()
    queueMicrotask(() => {
      req.result = this.stagedMap ? this.stagedMap.size : 0
      req._completed = true
      if (req.onsuccess) req.onsuccess()
    })
    return req
  }

  put(value) {
    const req = new MockIDBRequest()
    const key = value.id || value.sessionId
    this.stagedMap.set(key, structuredClone(value))
    if (this.tx) this.tx._scheduleCommit()
    queueMicrotask(() => {
      req.result = key
      req._completed = true
      if (req.onsuccess) req.onsuccess()
    })
    return req
  }

  add(value) {
    const req = new MockIDBRequest()
    const key = value.id || value.sessionId
    if (this.stagedMap.has(key)) {
      queueMicrotask(() => {
        req.error = new Error(`Key already exists in store ${this.name}: ${key}`)
        req._completed = true
        if (req.onerror) req.onerror()
      })
      return req
    }
    this.stagedMap.set(key, structuredClone(value))
    if (this.tx) this.tx._scheduleCommit()
    queueMicrotask(() => {
      req.result = key
      req._completed = true
      if (req.onsuccess) req.onsuccess()
    })
    return req
  }

  delete(key) {
    const req = new MockIDBRequest()
    this.stagedMap.delete(key)
    if (this.tx) this.tx._scheduleCommit()
    queueMicrotask(() => {
      req.result = undefined
      req._completed = true
      if (req.onsuccess) req.onsuccess()
    })
    return req
  }

  clear() {
    const req = new MockIDBRequest()
    this.stagedMap.clear()
    if (this.tx) this.tx._scheduleCommit()
    queueMicrotask(() => {
      req.result = undefined
      req._completed = true
      if (req.onsuccess) req.onsuccess()
    })
    return req
  }

  createIndex(name) {
    this.indices.add(name)
  }
}

class MockIDBDatabase {
  constructor(name, version) {
    this.name = name
    this.version = version
    this.stores = new Map()
    this.objectStoreNames = {
      contains: (s) => this.stores.has(s)
    }
  }

  _getStore(name) {
    if (!this.stores.has(name)) {
      this.stores.set(name, new Map())
    }
    return this.stores.get(name)
  }

  createObjectStore(name) {
    this._getStore(name)
    return new MockIDBObjectStore(null, name, this._getStore(name))
  }

  transaction(storeNames, mode) {
    return new MockIDBTransaction(this, storeNames, mode)
  }

  close() {}
}

class MockIDBFactory {
  constructor() {
    this.databases = new Map()
  }

  open(name, version) {
    const req = new MockIDBRequest()
    queueMicrotask(() => {
      let db = this.databases.get(name)
      const oldVersion = db ? db.version : 0
      if (!db) {
        db = new MockIDBDatabase(name, version)
        this.databases.set(name, db)
      }
      req.result = db

      if (version > oldVersion && req.onupgradeneeded) {
        req.onupgradeneeded({ oldVersion, newVersion: version })
      }
      req._completed = true
      if (req.onsuccess) {
        req.onsuccess()
      }
    })
    return req
  }
}

globalThis.indexedDB = new MockIDBFactory()

