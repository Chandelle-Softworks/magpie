// Copies a tagged release's APK to the public chandelle-releases repo and updates magpie/latest.json there,
// which is what installed copies read. Same layout as Volet Ballet's "Publish publicly…" button.
// Usage: node publish.mjs v1.2.3 path/to/Magpie-v1.2.3.apk   (gh must be signed in with write access)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';

const REPO = 'Chandelle-Softworks/chandelle-releases';
const [, , sourceTag, apk] = process.argv;
const version = /^v(\d+\.\d+\.\d+)$/.exec(sourceTag || '')?.[1];
const name = `Magpie-v${version}.apk`;
if (!version || basename(apk || '') !== name) throw new Error('usage: publish.mjs vX.Y.Z Magpie-vX.Y.Z.apk');
const tag = `magpie-v${version}`;
const digest = `sha256:${createHash('sha256').update(readFileSync(apk)).digest('hex')}`;

const gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] });
const get = (path) => JSON.parse(gh(['api', `repos/${REPO}/${path}`]));

// Drafts are not public, so a failed upload publishes nothing.
let release = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${REPO}/releases?per_page=100`])).flat().find((r) => r.tag_name === tag);
if (!release) {
  release = JSON.parse(gh(['api', '-X', 'POST', `repos/${REPO}/releases`, '-f', `tag_name=${tag}`, '-f', `name=Magpie ${version}`, '-F', 'draft=true']));
}
let asset = release.assets.find((a) => a.name === name && a.state === 'uploaded');
if (asset && asset.digest !== digest) {
  if (!release.draft) throw new Error(`${tag} is already public with a different APK. Release a new version instead.`);
  gh(['api', '-X', 'DELETE', `repos/${REPO}/releases/assets/${asset.id}`]);
  asset = null;
}
if (!asset) gh(['release', 'upload', tag, apk, '-R', REPO, '--clobber']);
if (release.draft) gh(['api', '-X', 'PATCH', `repos/${REPO}/releases/${release.id}`, '-F', 'draft=false']);
// Links change when a draft goes public, so read it again.
asset = get(`releases/tags/${tag}`).assets.find((a) => a.name === name);
if (asset?.digest !== digest) throw new Error('The public APK differs from the one built here');

const file = (path) => get(`contents/magpie/${path}`);
const text = (f) => Buffer.from(f.content, 'base64').toString('utf8');
const put = (path, old, body) => {
  if (text(old) === body) return;
  gh(['api', '-X', 'PUT', `repos/${REPO}/contents/magpie/${path}`, '--input', '-'],
    JSON.stringify({ message: `Magpie ${version}`, content: Buffer.from(body).toString('base64'), sha: old.sha }));
};
const [json, readme] = [file('latest.json'), file('README.md')];
const latest = JSON.parse(text(json));
const live = (latest.platforms.android?.version || '0.0.0').split('.').map(Number);
const mine = version.split('.').map(Number);
const diff = mine.map((n, i) => n - live[i]).find((d) => d) || 0;
if (diff < 0) {
  console.log(`latest.json already offers ${live.join('.')}; leaving it`);
} else {
  latest.platforms.android = { version, tag, files: [{ name, url: asset.browser_download_url, size: asset.size, digest }] };
  put('latest.json', json, `${JSON.stringify(latest, null, 2)}\n`);
  put('README.md', readme, `# Magpie\n\n## Android\n\nVersion ${version}\n\n- [${name}](${asset.browser_download_url}) (${(asset.size / 1048576).toFixed(1)} MB)\n`);
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `url=${asset.browser_download_url}\n`);
console.log(`Published ${asset.browser_download_url}`);
