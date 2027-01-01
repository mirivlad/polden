type Draft = { id: string; title: string; time: number; text: string }
let database: Promise<IDBDatabase> | undefined
function open() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('polden-pcb', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('drafts', { keyPath: 'id' })
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  }))
}
async function request<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('drafts', mode)
    const result = action(tx.objectStore('drafts'))
    tx.oncomplete = () => resolve(result.result)
    tx.onabort = () => reject(tx.error)
  })
}
export async function drafts() {
  const rows: Draft[] = await request('readonly', (store) => store.getAll())
  return rows.sort((a, b) => b.time - a.time)
}
export const checkpoint = (draft: Draft) => request('readwrite', (store) => store.put(draft))
export const forget = (id: string) => request('readwrite', (store) => store.delete(id))
