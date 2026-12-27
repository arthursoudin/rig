import readline from 'node:readline';
import { DB_PATH, STORAGE_DIR, ensureStorageDirs } from '../config.js';
import { createDatabase } from '../db/index.js';
import { EventBus } from '../services/events.js';
import { handleMcpJsonRpc, type McpJsonRpcRequest } from './server.js';

ensureStorageDirs(STORAGE_DIR, DB_PATH);
const db = createDatabase(DB_PATH, { seedSkills: true });
const events = new EventBus();

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  void (async () => {
    try {
      const request = JSON.parse(trimmed) as McpJsonRpcRequest;
      const response = await handleMcpJsonRpc(request, {
        db,
        storageDir: STORAGE_DIR,
        events,
      });
      if (response) {
        process.stdout.write(`${JSON.stringify(response)}\n`);
      }
    } catch (err) {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32700,
            message: err instanceof Error ? err.message : 'JSON inválido.',
          },
        })}\n`
      );
    }
  })();
});

rl.on('close', () => {
  db.close();
  process.exit(0);
});
