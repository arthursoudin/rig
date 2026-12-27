import { createApp } from './app.js';
import {
  CLIENT_DIST_DIR,
  DB_PATH,
  HOST,
  PORT,
  STORAGE_DIR,
  ensureStorageDirs,
} from './config.js';
import { createDatabase } from './db/index.js';
import { RenderQueueWorker } from './media/queueWorker.js';
import { getLanAddresses } from './routes/health.js';
import { EventBus } from './services/events.js';

ensureStorageDirs(STORAGE_DIR, DB_PATH);
const db = createDatabase(DB_PATH);
const events = new EventBus();
const queueWorker = new RenderQueueWorker({
  db,
  storageDir: STORAGE_DIR,
  events,
});

const { app, telegram } = createApp({
  db,
  storageDir: STORAGE_DIR,
  clientDistDir: CLIENT_DIST_DIR,
  host: HOST,
  port: PORT,
  events,
  queueWorker,
});

queueWorker.start();
void telegram.syncFromSettings();

const server = app.listen(PORT, HOST, () => {
  const lanIps = getLanAddresses();
  console.log('');
  console.log('RIG // Server Online');
  console.log(`  Bind:    ${HOST}:${PORT}`);
  console.log(`  Local:   http://localhost:${PORT}`);
  if (lanIps.length > 0) {
    for (const ip of lanIps) {
      console.log(`  LAN:     http://${ip}:${PORT}`);
    }
  }
  console.log(`  SQLite:  ${DB_PATH}`);
  console.log(`  Storage: ${STORAGE_DIR}`);
  console.log(`  Worker:  ativo (FFmpeg queue)`);
  console.log('');
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[RIG] Encerrando servidor (${signal})...`);
  void telegram.stop();
  queueWorker.stop();
  events.closeAll();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => {
    db.close();
    process.exit(0);
  }, 3000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
