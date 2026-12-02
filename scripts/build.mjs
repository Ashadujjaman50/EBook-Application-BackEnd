import { cpSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(root, 'dist');

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

// The app is plain CommonJS JavaScript: the build stages its source files and
// the Composer service declaration into the build output that deploys.
const entries = [
  'app.js',
  'index.js',
  'db',
  'middleware',
  'routes',
  'services',
  'service.mjs',
];

for (const entry of entries) {
  cpSync(path.join(root, entry), path.join(outDir, entry), { recursive: true });
}

console.log('Built dist/');
