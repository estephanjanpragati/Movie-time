// A tiny JSON-file store. Good enough for a couple's app on one server;
// swap for Postgres/SQLite when you need more than one instance.
import fs from 'node:fs';
import path from 'node:path';

const EMPTY = () => ({ users: {}, tokens: {}, invites: {}, chats: {}, messages: {} });

export function createStore(file) {
  let data = EMPTY();
  if (file && fs.existsSync(file)) {
    try {
      data = { ...EMPTY(), ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    } catch (err) {
      console.error(`[store] could not read ${file}, starting empty:`, err.message);
    }
  }

  let timer = null;

  function flush() {
    if (!file) return;
    clearTimeout(timer);
    timer = null;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file);
  }

  function save() {
    if (!file || timer) return;
    timer = setTimeout(flush, 250);
  }

  return { data, save, flush };
}
