import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3001;

const { server, store } = createApp({
  dataFile: process.env.DATA_FILE || path.join(here, '../data/db.json'),
  clientDir: process.env.CLIENT_DIR || path.join(here, '../../client/dist'),
});

server.listen(PORT, () => console.log(`Movie Time server on http://localhost:${PORT}`));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    store.flush();
    process.exit(0);
  });
}
