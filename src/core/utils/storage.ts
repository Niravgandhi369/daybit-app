/**
 * Backward-compatible storage utility.
 * Always prefers 'daybit-*' keys, falls back to legacy 'tempo-*' keys,
 * and mirrors writes to both keys to protect existing user state.
 */

class MemoryStorage implements Storage {
  private store = new Map<string, string>()
  get length(): number { return this.store.size }
  clear(): void { this.store.clear() }
  getItem(key: string): string | null { return this.store.get(key) ?? null }
  key(index: number): string | null { return Array.from(this.store.keys())[index] ?? null }
  removeItem(key: string): void { this.store.delete(key) }
  setItem(key: string, value: string): void { this.store.set(key, String(value)) }
}

const fallbackStorage = new MemoryStorage()
if (typeof globalThis !== 'undefined' && typeof (globalThis as any).localStorage === 'undefined') {
  ;(globalThis as any).localStorage = fallbackStorage
}

function getStorage(): Storage {
  if (typeof localStorage !== 'undefined') return localStorage
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') return window.localStorage
  return fallbackStorage
}

export function getStoredItem<T>(key: string, defaultValue: T): T {
  const storage = getStorage()
  if (!storage) return defaultValue
  try {
    const raw =
      storage.getItem(`daybit-${key}`) ?? storage.getItem(`tempo-${key}`)
    if (raw === null) return defaultValue
    return JSON.parse(raw) as T
  } catch {
    return defaultValue
  }
}

export function getStoredString(key: string, defaultValue: string): string {
  const storage = getStorage()
  if (!storage) return defaultValue
  try {
    const raw =
      storage.getItem(`daybit-${key}`) ?? storage.getItem(`tempo-${key}`)
    return raw ?? defaultValue
  } catch {
    return defaultValue
  }
}

export function setStoredItem<T>(key: string, value: T): void {
  const storage = getStorage()
  if (!storage) return
  try {
    const serialized = typeof value === 'string' ? value : JSON.stringify(value)
    storage.setItem(`daybit-${key}`, serialized)
    storage.setItem(`tempo-${key}`, serialized)
  } catch (error) {
    console.warn(`Failed to save storage item ${key}:`, error)
  }
}

export function removeStoredItem(key: string): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.removeItem(`daybit-${key}`)
    storage.removeItem(`tempo-${key}`)
  } catch (error) {
    console.warn(`Failed to remove storage item ${key}:`, error)
  }
}

