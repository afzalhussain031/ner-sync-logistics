// IndexedDB outbox: GPS points + queued actions are stored here while offline.
const open = () => new Promise((res, rej) => {
  const r = indexedDB.open('ner-sync:' + (JSON.parse(localStorage.getItem('user') || 'null')?.id || 'guest'), 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('points', { keyPath: 'clientId' });
    r.result.createObjectStore('actions', { keyPath: 'id', autoIncrement: true });
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});

const run = (store, mode, fn) => open().then((db) => new Promise((res, rej) => {
  const t = db.transaction(store, mode);
  const req = fn(t.objectStore(store));
  t.oncomplete = () => res(req?.result);
  t.onerror = () => rej(t.error);
}));

export const addPoint = (p) => run('points', 'readwrite', (s) => s.put(p));
export const allPoints = () => run('points', 'readonly', (s) => s.getAll());
export const delPoints = (ids) => run('points', 'readwrite', (s) => { ids.forEach((id) => s.delete(id)); });
export const addAction = (a) => run('actions', 'readwrite', (s) => s.add(a));
export const allActions = () => run('actions', 'readonly', (s) => s.getAll());
export const delAction = (id) => run('actions', 'readwrite', (s) => s.delete(id));
export async function pendingCount() {
  const [p, a] = await Promise.all([run('points', 'readonly', (s) => s.count()), run('actions', 'readonly', (s) => s.count())]);
  return (p || 0) + (a || 0);
}

export async function pendingDetails() { const [points, actions] = await Promise.all([allPoints(), allActions()]); return { points: points.length, actions: actions.length }; }
