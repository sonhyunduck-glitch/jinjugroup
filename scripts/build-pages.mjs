import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'dist');

async function copyStaticAssets() {
  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(outDir, { recursive: true });

  const items = ['index.html', 'apk.html', 'manifest.webmanifest', 'sw.js', 'assets', 'src'];
  for (const item of items) {
    const srcPath = path.join(rootDir, item);
    const destPath = path.join(outDir, item);
    await fs.cp(srcPath, destPath, { recursive: true });
  }

  // Ensure fresh client code & PWA manifest updates on mobile/PC browsers
  const headersContent = `/*
  Cache-Control: no-cache, must-revalidate
`;
  await fs.writeFile(path.join(outDir, '_headers'), headersContent, 'utf-8');
  await fs.writeFile(path.join(outDir, '.nojekyll'), '', 'utf-8');
  console.log(`Built static Cloudflare Pages bundle in ${outDir}`);
}

copyStaticAssets();
