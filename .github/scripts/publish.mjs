// Copies a tagged release's installers to the public chandelle-releases repo and updates magpie/latest.json there,
// which is what installed copies read. Same layout as Volet Ballet's "Publish publicly…" button.
// Usage: node publish.mjs v1.2.3 path/to/Magpie-v1.2.3.apk path/to/Magpie-Setup-v1.2.3.exe
// (either one or both; gh must be signed in with write access)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';

const REPO = 'Chandelle-Softworks/chandelle-releases';
const [, , sourceTag, ...paths] = process.argv;
const version = /^v(\d+\.\d+\.\d+)$/.exec(sourceTag || '')?.[1];
const PLATFORMS = { android: ['Android', `Magpie-v${version}.apk`], windows: ['Windows', `Magpie-Setup-v${version}.exe`] };
const files = paths.map((path) => ({ path, name: basename(path), platform: Object.keys(PLATFORMS).find((p) => PLATFORMS[p][1] === basename(path)) }));
if (!version || !files.length || files.some((f) => !f.platform)) throw new Error('usage: publish.mjs vX.Y.Z Magpie-vX.Y.Z.apk Magpie-Setup-vX.Y.Z.exe');
for (const f of files) f.digest = `sha256:${createHash('sha256').update(readFileSync(f.path)).digest('hex')}`;
const tag = `magpie-v${version}`;

const gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] });
const get = (path) => JSON.parse(gh(['api', `repos/${REPO}/${path}`]));

// Drafts are not public, so a failed upload publishes nothing.
let release = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${REPO}/releases?per_page=100`])).flat().find((r) => r.tag_name === tag);
if (!release) {
  release = JSON.parse(gh(['api', '-X', 'POST', `repos/${REPO}/releases`, '-f', `tag_name=${tag}`, '-f', `name=Magpie ${version}`, '-F', 'draft=true']));
}
for (const f of files) {
  const there = release.assets.find((a) => a.name === f.name && a.state === 'uploaded');
  if (there?.digest === f.digest) continue;
  if (there) {
    if (!release.draft) throw new Error(`${tag} is already public with a different ${f.name}. Release a new version instead.`);
    gh(['api', '-X', 'DELETE', `repos/${REPO}/releases/assets/${there.id}`]);
  }
  gh(['release', 'upload', tag, f.path, '-R', REPO, '--clobber']);
}
if (release.draft) gh(['api', '-X', 'PATCH', `repos/${REPO}/releases/${release.id}`, '-F', 'draft=false']);
// Links change when a draft goes public, so read them again.
const assets = get(`releases/tags/${tag}`).assets;
for (const f of files) {
  f.asset = assets.find((a) => a.name === f.name);
  if (f.asset?.digest !== f.digest) throw new Error(`The public ${f.name} differs from the one built here`);
}

const file = (path) => get(`contents/magpie/${path}`);
const text = (f) => Buffer.from(f.content, 'base64').toString('utf8');
const put = (path, old, body) => {
  if (text(old) === body) return;
  gh(['api', '-X', 'PUT', `repos/${REPO}/contents/magpie/${path}`, '--input', '-'],
    JSON.stringify({ message: `Magpie ${version}`, content: Buffer.from(body).toString('base64'), sha: old.sha }));
};
const [json, readme] = [file('latest.json'), file('README.md')];
const latest = JSON.parse(text(json));
const mine = version.split('.').map(Number);
for (const { platform, name, asset, digest } of files) {
  const live = (latest.platforms[platform]?.version || '0.0.0').split('.').map(Number);
  if ((mine.map((n, i) => n - live[i]).find((d) => d) || 0) < 0) { console.log(`latest.json already offers ${live.join('.')} for ${platform}; leaving it`); continue; }
  latest.platforms[platform] = { version, tag, files: [{ name, url: asset.browser_download_url, size: asset.size, digest }] };
}
put('latest.json', json, `${JSON.stringify(latest, null, 2)}\n`);
put('README.md', readme, `# Magpie\n${Object.keys(PLATFORMS).filter((p) => latest.platforms[p]).map((p) => {
  const { version: v, files: [f] } = latest.platforms[p];
  return `\n## ${PLATFORMS[p][0]}\n\nVersion ${v}\n\n- [${f.name}](${f.url}) (${(f.size / 1048576).toFixed(1)} MB)\n`;
}).join('')}`);
const from = files[0].asset.browser_download_url.replace(/[^/]*$/, '');
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `from=${from}\n`);
console.log(`Published ${files.map((f) => f.asset.browser_download_url).join(' and ')}`);
