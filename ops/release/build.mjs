#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';

import { runtimeFiles, mapRuntimeFile, installerFiles, releaseManifest } from '../../client/hub-release.mjs';

const files = [...runtimeFiles].sort();
const mapFiles = [
  'package.json', 'package-lock.json',
  'public/app.js', 'public/explorer.js', 'public/pages.js', 'public/index.html',
  'public/board.jsx', 'public/board.css', 'public/style.css', 'public/tech.css',
  'public/fonts/LICENSES.txt', 'public/fonts/inter-latin.woff2', 'public/fonts/geist-mono-latin.woff2',
  'scripts/build-ui.mjs', 'scripts/map-cli.mjs', 'scripts/map-files.mjs',
  'scripts/map-notes.mjs', 'scripts/scan-architecture.mjs', 'scripts/python-symbols.py',
  'src/assets.mjs',
];
const git = (...args) => execFileSync('git', args, { maxBuffer: 10 * 1024 * 1024 });
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const dump = (value) => JSON.stringify(value, null, 2) + '\n';

let scratch;
try {
  const { values: { ref, version, out } } = parseArgs({ options: {
    ref: { type: 'string', default: 'master' }, version: { type: 'string' }, out: { type: 'string' },
  } });
  if (!out || (version?.length ?? 0) > 64 || !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9]+(?:[.-][a-zA-Z0-9]+)*)?$/.test(version ?? '')) {
    throw new Error('Usage: node ops/release/build.mjs --version X.Y.Z --out DIRECTORY [--ref master]');
  }
  const commit = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').toString().trim();
  const manifest = { version, commit, archives: {}, files: {}, bootstrap_sha256: '' };
  // Read committed blobs only, with a fixed runtime allowlist and no working-tree input.
  for (const file of [...files, ...installerFiles]) {
    const entry = git('ls-tree', commit, '--', file).toString();
    if (!/^100(?:644|755) blob /.test(entry)) throw new Error('Expected a committed regular file: ' + file);
    manifest.files[file] = sha256(git('show', commit + ':' + file));
  }
  const extra = [];
  // Keep the artifact under the existing P-7 manifest path pattern so older Hub versions can update.
  if (git('ls-tree', commit, '--', 'web/scripts/map-cli.mjs').length) {
    scratch = mkdtempSync(join(tmpdir(), 'hub-release-map-'));
    const bundle = join(scratch, mapRuntimeFile.split('/').at(-1));
    const encoded = {};
    const draftFiles = git('ls-tree', commit, '--', 'web/scripts/map-init.mjs').length
      ? ['scripts/map-init.mjs', 'scripts/map-inference.mjs', 'scripts/map-summary.mjs'] : [];
    const brandFiles = git('ls-tree', commit, '--', 'web/public/pm.css').length
      ? ['public/pm.css', 'public/brand/nekonode-app-icon.svg', 'public/brand/nekonode-round-face.svg'] : [];
    for (const file of [...mapFiles, ...draftFiles, ...brandFiles]) {
      const path = 'web/' + file;
      if (!/^100(?:644|755) blob /.test(git('ls-tree', commit, '--', path).toString())) {
        throw Error('Expected a committed regular file: ' + path);
      }
      encoded[file] = git('show', commit + ':' + path).toString('base64');
    }
    const bytes = Buffer.from(dump(encoded));
    writeFileSync(bundle, bytes, { mode: 0o644 });
    const timestamp = new Date(Number(git('show', '-s', '--format=%ct', commit).toString().trim()) * 1000);
    utimesSync(bundle, timestamp, timestamp);
    manifest.files[mapRuntimeFile] = sha256(bytes);
    extra.push('--prefix=client/', '--add-file=' + bundle, '--prefix=');
  }
  mkdirSync(out, { recursive: true });
  for (const format of ['tar.gz', 'zip']) {
    const name = `hub-client-${version}-${commit}.${format}`;
    // Store ZIP entries and gzip the uncompressed tar with Node. Older Git uses an
    // external gzip that rejects level zero. Commit time fixes archive entry timestamps.
    const args = ['-c', 'tar.umask=0022', 'archive',
      ...(format === 'zip' ? ['--format=zip', '-0'] : ['--format=tar']), ...extra, commit, '--', ...files];
    const archive = execFileSync('git', args, { env: { ...process.env, TZ: 'UTC' }, maxBuffer: 10 * 1024 * 1024 });
    const bytes = format === 'zip' ? archive : gzipSync(archive, { level: 0 });
    if (format === 'tar.gz') bytes[9] = 255; // Gzip OS field: independent of the builder host.
    writeFileSync(join(out, name), bytes);
    manifest.archives[format] = { name, sha256: sha256(bytes) };
  }
  const bootstrap = git('show', commit + ':client/hub-release.mjs');
  manifest.bootstrap_sha256 = sha256(bootstrap);
  writeFileSync(join(out, 'bootstrap.mjs'), bootstrap);
  for (const script of ['install.sh', 'install.ps1']) {
    writeFileSync(join(out, script), git('show', commit + ':install/' + script));
  }
  releaseManifest(manifest);
  writeFileSync(join(out, 'manifest.json'), dump(manifest));
  console.log(`Built Hub ${version} from ${commit}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
}
