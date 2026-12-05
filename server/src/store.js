// Tiny data layer: MongoDB when MONGODB_URI is set, otherwise a JSON file.
// Both expose the same async API so the rest of the app doesn't care which is used.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import { MongoClient } from 'mongodb';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COLLECTIONS = ['users', 'shipments', 'tracking', 'hazards', 'weatherOverrides', 'emergencies'];

const match = (doc, filter) => Object.entries(filter).every(([k, v]) => doc[k] === v);
const sorter = (sort) => (a, b) => {
  for (const [k, dir] of Object.entries(sort || {})) {
    if (a[k] < b[k]) return -dir;
    if (a[k] > b[k]) return dir;
  }
  return 0;
};

function fileStore(file) {
  let data = {};
  COLLECTIONS.forEach((c) => (data[c] = []));
  if (file && fs.existsSync(file)) data = { ...data, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  COLLECTIONS.forEach((c) => { if (!data[c]) data[c] = []; });
  let timer = null;
  const persist = () => {
    if (!file) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data));
    }, 150);
  };
  const col = (name) => ({
    async insert(doc) { const d = { _id: randomUUID(), ...doc }; data[name].push(d); persist(); return { ...d }; },
    async find(filter = {}, opts = {}) {
      let r = data[name].filter((d) => match(d, filter));
      if (opts.sort) r = r.sort(sorter(opts.sort));
      if (opts.limit) r = r.slice(0, opts.limit);
      return r.map((d) => ({ ...d }));
    },
    async findOne(filter) { const d = data[name].find((x) => match(x, filter)); return d ? { ...d } : null; },
    async update(id, patch) {
      const d = data[name].find((x) => x._id === id);
      if (!d) return null;
      Object.assign(d, patch); persist(); return { ...d };
    },
    async delete(id) {
      const idx = data[name].findIndex((x) => x._id === id);
      if (idx === -1) return false;
      data[name].splice(idx, 1); persist(); return true;
    },
    async count(filter = {}) { return data[name].filter((d) => match(d, filter)).length; },
  });
  return { kind: file ? 'file' : 'memory', col, async close() {} };
}

async function mongoStore(uri) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  const db = client.db();
  const col = (name) => {
    const c = db.collection(name);
    return {
      async insert(doc) { const d = { _id: randomUUID(), ...doc }; await c.insertOne(d); return d; },
      async find(filter = {}, opts = {}) {
        let cur = c.find(filter);
        if (opts.sort) cur = cur.sort(opts.sort);
        if (opts.limit) cur = cur.limit(opts.limit);
        return cur.toArray();
      },
      findOne: (filter) => c.findOne(filter),
      async update(id, patch) { await c.updateOne({ _id: id }, { $set: patch }); return c.findOne({ _id: id }); },
      async delete(id) { const res = await c.deleteOne({ _id: id }); return res.deletedCount > 0; },
      count: (filter = {}) => c.countDocuments(filter),
    };
  };
  return { kind: 'mongodb', col, close: () => client.close() };
}

export async function openStore({ memory = false } = {}) {
  if (memory) return fileStore(null);
  const uri = process.env.MONGODB_URI?.trim();
  if (uri) {
    try { return await mongoStore(uri); }
    catch (e) { console.warn('MongoDB unavailable (' + e.message + '), falling back to file store'); }
  }
  return fileStore(process.env.DATA_FILE || path.join(__dirname, '..', 'data', 'db.json'));
}
