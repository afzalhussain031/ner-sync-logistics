import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Keep the presentation isolated from existing project data and external services.
process.env.MONGODB_URI = '';
process.env.DEMO_WEATHER = 'true';
process.env.GROQ_API_KEY = '';
process.env.DATA_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'presentation.json');
await import('./index.js');
