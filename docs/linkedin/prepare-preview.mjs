import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const root = new URL('../../', import.meta.url);
const target = await mkdtemp(join(tmpdir(), 'ovc-linkedin-preview-'));
const sources = [
  'api/linkedin-editorial.js',
  'core/linkedin_article.js',
  'core/linkedin_image.js',
  'public/admin/linkedin/index.html',
  'public/admin/linkedin/editor.js'
];

for (const path of sources) {
  const destination = join(target, path);
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(new URL(path, root), destination);
}

const { default: lock } = await import(new URL('package-lock.json', root), { with: { type: 'json' } });
const supabaseVersion = lock.packages['node_modules/@supabase/supabase-js'].version;
await writeFile(join(target, 'package.json'), JSON.stringify({
  name: 'ovc-linkedin-preview',
  private: true,
  type: 'module',
  dependencies: { '@supabase/supabase-js': supabaseVersion }
}, null, 2) + '\n');
await writeFile(join(target, 'vercel.json'), JSON.stringify({
  outputDirectory: 'public',
  functions: { 'api/linkedin-editorial.js': { maxDuration: 60 } },
  git: { deploymentEnabled: false }
}, null, 2) + '\n');

process.stdout.write(target + '\n');
