import 'dotenv/config';
import http from 'http';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { openStore } from './store.js';
import { createApp } from './app.js';
import { seedIfEmpty, seedCleanDemo } from './seed.js';

const store = await openStore();
let io;
const { app } = createApp(store, {
  emit(...args) { io?.emit(...args); }
});
const server = http.createServer(app);
io = new Server(server, { cors: { origin: '*' } });
io.use((socket, next) => {
  try { jwt.verify(socket.handshake.auth?.token, process.env.JWT_SECRET || 'dev-secret'); next(); }
  catch { next(new Error('unauthorized')); }
});

const seeded = process.env.DEMO_WEATHER === 'true' && await store.col('users').count() === 0
  ? (await seedCleanDemo(store), true) : await seedIfEmpty(store);
const port = process.env.PORT || 4000;
server.listen(port, () => {
  console.log(`NER-Sync server on http://localhost:${port}  (database: ${store.kind}${seeded ? ', demo users created' : ''})`);
  if (!process.env.GROQ_API_KEY) console.log('GROQ_API_KEY not set -> assistant uses built-in rule-based answers');
});
