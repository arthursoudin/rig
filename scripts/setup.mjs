#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');

function runCheck(cmd, args = ['--version']) {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000 });
    return { ok: true, output: out.trim().split('\n')[0] || 'ok' };
  } catch {
    return { ok: false, output: '' };
  }
}

function checkFfmpegFilter(filterName) {
  try {
    const out = execFileSync('ffmpeg', ['-hide_banner', '-filters'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
    });
    return out.includes(` ${filterName} `);
  } catch {
    return false;
  }
}

function ensureDir(rel) {
  const full = path.join(rootDir, rel);
  if (!checkOnly) {
    fs.mkdirSync(full, { recursive: true });
  }
  return fs.existsSync(full);
}

console.log('\nRIG // Setup Doctor\n');

const nodeMajor = Number.parseInt(process.versions.node.split('.')[0], 10);
const nodeOk = Number.isFinite(nodeMajor) && nodeMajor >= 20;
console.log(`${nodeOk ? '✓' : '✗'} Node.js ${process.versions.node} ${nodeOk ? '(OK)' : '(necessário >= 20)'}`);

const ffmpegRes = runCheck('ffmpeg', ['-version']);
const ffprobeRes = runCheck('ffprobe', ['-version']);
const hasAss = ffmpegRes.ok && checkFfmpegFilter('ass');
const hasAfftdn = ffmpegRes.ok && checkFfmpegFilter('afftdn');
console.log(`${ffmpegRes.ok ? '✓' : '✗'} FFmpeg ${ffmpegRes.ok ? ffmpegRes.output : '(não encontrado — instale ffmpeg)'}`);
console.log(`${ffprobeRes.ok ? '✓' : '✗'} FFprobe ${ffprobeRes.ok ? 'OK' : '(não encontrado)'}`);
console.log(`${hasAss ? '✓' : '○'} libass (legendas/motion .ass): ${hasAss ? 'ativo' : 'ausente (use overlay PNG ou FCPXML)'}`);
console.log(`${hasAfftdn ? '✓' : '○'} afftdn (Voz de Estúdio / redução de ruído): ${hasAfftdn ? 'ativo' : 'ausente'}`);

const pyRes = runCheck('python3', ['--version']);
let pilOk = false;
if (pyRes.ok) {
  const p = runCheck('python3', ['-c', 'import PIL; print("PIL OK")']);
  pilOk = p.ok;
}
console.log(`${pilOk ? '✓' : '○'} Python3 + Pillow (Auto-Reframe & Overlays PNG): ${pilOk ? 'ativo' : 'opcional — instale python3-pil'}`);

console.log('\nFerramentas Opcionais (BYOA / Transcrição):');
const optionals = [
  ['whisper-cli', ['--help'], 'whisper.cpp local'],
  ['whisper', ['--help'], 'Python Whisper local'],
  ['claude', ['--version'], 'Claude CLI (modo conta)'],
  ['gemini', ['--version'], 'Gemini CLI (modo conta)'],
  ['codex', ['--version'], 'OpenAI Codex CLI (modo conta)'],
  ['opencode', ['--version'], 'OpenCode CLI'],
  ['ollama', ['--version'], 'Ollama local'],
  ['docker', ['--version'], 'Docker'],
];
for (const [cmd, args, label] of optionals) {
  const r = runCheck(cmd, args);
  console.log(`  ${r.ok ? '✓' : '·'} ${label} (${cmd}): ${r.ok ? 'disponível' : 'não instalado'}`);
}

const dirs = ['data', 'storage/uploads', 'storage/clips', 'storage/exports', 'storage/assets'];
for (const d of dirs) {
  const exists = ensureDir(d);
  if (!checkOnly || exists) {
    console.log(`  ${exists ? '✓' : '·'} Pasta ${d}`);
  }
}

const requiredOk = nodeOk && ffmpegRes.ok && ffprobeRes.ok;
console.log(
  requiredOk
    ? '\nPronto! Execute "npm install && npm run build && npm start" (ou "docker compose up --build").\n'
    : '\nFaltam dependências obrigatórias (Node >= 20 e FFmpeg/FFprobe).\n'
);

process.exit(requiredOk ? 0 : 1);
