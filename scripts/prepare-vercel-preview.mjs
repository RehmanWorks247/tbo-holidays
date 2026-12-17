// Build a clean web-only deployment directory outside the checkout. Supplier
// adapters, the developer's environment and local test data stay on this host.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const dest = mkdtempSync(join(tmpdir(), 'holidays-preview-'));
const json = (path) => JSON.parse(readFileSync(join(repo, path), 'utf8'));
function write(path, value) {
  mkdirSync(dirname(join(dest, path)), { recursive: true });
  writeFileSync(join(dest, path), JSON.stringify(value, null, 2) + '\n');
}
function copy(source, target, allowed) {
  for (const entry of readdirSync(join(repo, source), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
    const path = join(source, entry.name);
    const out = join(target, entry.name);
    if (entry.isDirectory()) copy(path, out, allowed);
    else if (entry.isFile() && allowed.test(entry.name) && !/\.(spec|test)\./.test(entry.name)) {
      mkdirSync(dirname(join(dest, out)), { recursive: true });
      copyFileSync(join(repo, path), join(dest, out));
    }
  }
}

execFileSync('pnpm', ['--filter', '@hotel/contracts', 'build'], {
  cwd: repo,
  stdio: ['ignore', 2, 2],
});
const web = json('apps/web/package.json');
const contracts = json('packages/contracts/package.json');
const dev = [
  '@tailwindcss/postcss',
  '@types/leaflet',
  '@types/node',
  '@types/react',
  '@types/react-dom',
  'tailwindcss',
  'typescript',
];
write('package.json', {
  name: 'tbo-holidays-staging',
  version: web.version,
  private: true,
  engines: { node: '24.x' },
  scripts: { build: 'node check-preview.mjs && next build', start: 'next start' },
  dependencies: { ...web.dependencies, '@hotel/contracts': 'file:vendor/contracts' },
  devDependencies: Object.fromEntries(dev.map((name) => [name, web.devDependencies[name]])),
});
write('vendor/contracts/package.json', {
  name: contracts.name,
  private: true,
  version: contracts.version,
  main: contracts.main,
  types: contracts.types,
  exports: contracts.exports,
  dependencies: contracts.dependencies,
});
copy('packages/contracts/dist', 'vendor/contracts/dist', /\.(js|d\.ts)$/);
copy('packages/contracts/data', 'vendor/contracts/data', /^flight-airports\.tsv$/);
copy('apps/web/src', 'src', /\.(ts|tsx|json|css)$/);
copy('apps/web/public', 'public', /\.(woff2|jpg|png|svg|webp|txt|css|html)$/);
for (const file of ['next.config.ts', 'postcss.config.mjs'])
  copyFileSync(join(repo, 'apps/web', file), join(dest, file));
const ts = json('apps/web/tsconfig.json');
ts.extends = './tsconfig.base.json';
write('tsconfig.json', ts);
write('tsconfig.base.json', json('packages/typescript-config/base.json'));
write('vercel.json', {
  framework: 'nextjs',
  buildCommand: 'npm run build',
  installCommand: 'npm ci --no-audit --no-fund',
  headers: [{ source: '/(.*)', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] }],
});
writeFileSync(
  join(dest, 'check-preview.mjs'),
  `if (process.env.VERCEL_ENV !== 'preview' || process.env.NEXT_PUBLIC_HOTEL_SUPPLIER_ENVIRONMENT !== 'staging' || process.env.NEXT_PUBLIC_HOTEL_STAGING_CHECKOUT !== 'false' || process.env.NEXT_PUBLIC_API_URL !== '/api/v1') throw new Error('This build requires Vercel Preview and read-only staging settings.');\n`,
);
execFileSync(
  'npm',
  ['install', '--ignore-scripts', '--package-lock-only', '--no-fund', '--no-audit'],
  { cwd: dest, stdio: ['ignore', 2, 2] },
);
console.log(dest);
