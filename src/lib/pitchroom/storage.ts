import type { AudioTrack, VocalNote } from './model'

export type SavedBrowserProject = {
  id: string
  name: string
  updatedAt: number
  noteCount: number
  track: AudioTrack | null
  notes: VocalNote[]
}

const DB_NAME = 'pitchroom_local_db'
const STORE_NAME = 'recent_projects'
const TUTORIAL_KEY = 'pitchroom_tutorial_seen_v1'
const MAX_RECENT = 6

export function hasSeenTutorial(): boolean {
  try {
    return window.localStorage.getItem(TUTORIAL_KEY) === '1'
  } catch {
    return false
  }
}

export function markTutorialSeen(): void {
  try {
    window.localStorage.setItem(TUTORIAL_KEY, '1')
  } catch {
    // ignore storage errors
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function listRecentProjects(): Promise<SavedBrowserProject[]> {
  try {
    const db = await openDb()
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).getAll()
      req.onsuccess = () => {
        const rows = (req.result as SavedBrowserProject[]) || []
        rows.sort((a, b) => b.updatedAt - a.updatedAt)
        resolve(rows)
      }
      req.onerror = () => reject(req.error)
    })
  } catch {
    return []
  }
}

export async function saveRecentProject(project: SavedBrowserProject): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put(project)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    const all = await listRecentProjects()
    if (all.length > MAX_RECENT) {
      const dbTrim = await openDb()
      const txTrim = dbTrim.transaction(STORE_NAME, 'readwrite')
      for (const old of all.slice(MAX_RECENT)) {
        txTrim.objectStore(STORE_NAME).delete(old.id)
      }
    }
  } catch {
    // ignore quota errors
  }
}

export async function deleteRecentProject(id: string): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(id)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    // ignore
  }
}
