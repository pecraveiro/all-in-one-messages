/**
 * Unsent replies survive a page reload: text in localStorage (read
 * synchronously on mount), attached files in IndexedDB (Files are
 * structured-cloneable, so they are stored as-is).
 */
const TEXT_PREFIX = 'allinone.draft:';

export const draftKey = (chatId: string, threadId?: string) => `${chatId}|${threadId ?? ''}`;

export function loadDraftText(key: string): string {
  try {
    return localStorage.getItem(TEXT_PREFIX + key) ?? '';
  } catch {
    return '';
  }
}

export function saveDraftText(key: string, text: string) {
  try {
    if (text.trim()) localStorage.setItem(TEXT_PREFIX + key, text);
    else localStorage.removeItem(TEXT_PREFIX + key);
  } catch {
    // Storage full or disabled: the draft just isn't kept.
  }
}

let dbPromise: Promise<IDBDatabase> | undefined;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('allinone-drafts', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await db()).transaction('files', mode);
  const req = fn(tx.objectStore('files'));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export async function loadDraftFiles(key: string): Promise<File[]> {
  try {
    const files = await run('readonly', (s) => s.get(key));
    return Array.isArray(files) ? files.filter((f) => f instanceof File) : [];
  } catch {
    return [];
  }
}

export async function saveDraftFiles(key: string, files: File[]) {
  try {
    await run<unknown>('readwrite', (s) => (files.length ? s.put(files, key) : s.delete(key)) as IDBRequest<unknown>);
  } catch (e) {
    console.warn('draft files not saved', e);
  }
}
