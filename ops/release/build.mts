#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';

import { runtimeFiles, mapRuntimeFile, installerFiles, releaseManifest } from '../../client/hub-release.mts';

const files = [...runtimeFiles].sort();
// The map tool's own code. Its site assets and UI sources (web/public, web/ui) are added from git below,
// because build-ui bundles every web page and the export copies every asset except images.
const mapFiles = [
  'package.json', 'package-lock.json', 'tsconfig.json',
  'scripts/build-ui.mjs', 'scripts/map-cli.mjs', 'scripts/map-files.mjs',
  'scripts/map-notes.mjs', 'scripts/scan-architecture.mjs', 'scripts/python-symbols.py',
  'src/assets.mjs',
];
const git = (...args: string[]) => execFileSync('git', args, { maxBuffer: 10 * 1024 * 1024 });
const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const dump = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

// Runtime files are TypeScript (.mts/.ts) in git, but installed clients (Node 22.0+) and their update
// checks expect the same .mjs paths: strip the types and point relative .mts/.ts imports at the .mjs output.
const relativeImport = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"\n]+)\.m?ts\2/g;
function compile(source: string, name: string): Buffer {
  const code = stripTypeScriptTypes(source, { mode: 'strip' }).replace(relativeImport, '$1$2$3.mjs$2');
  if (new RegExp(relativeImport.source).test(code)) throw new Error('Unrewritten TypeScript import in ' + name);
  return Buffer.from(code);
}

let scratch: string | undefined;
try {
  const { values: { ref, version, out } } = parseArgs({ options: {
    ref: { type: 'string', default: 'master' }, version: { type: 'string' }, out: { type: 'string' },
  } });
  if (!out || (version?.length ?? 0) > 64 || !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9]+(?:[.-][a-zA-Z0-9]+)*)?$/.test(version ?? '')) {
    throw new Error('Usage: node ops/release/build.mts --version X.Y.Z --out DIRECTORY [--ref master]');
  }
  const commit = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').toString().trim();
  const manifest = { version, commit, archives: {}, files: {} as Record<string, string>, bootstrap_sha256: '' };
  const regular = (path: string) => /^100(?:644|755) blob /.test(git('ls-tree', commit, '--', path).toString());
  scratch = mkdtempSync(join(tmpdir(), 'hub-release-'));
  const timestamp = new Date(Number(git('show', '-s', '--format=%ct', commit).toString().trim()) * 1000);
  const compiled = new Map<string, Buffer>();
  const extra: string[] = [];
  // Read committed blobs only, with a fixed runtime allowlist and no working-tree input.
  for (const file of [...files, ...installerFiles]) {
    const source = file.replace(/\.mjs$/, '.mts');
    if (source !== file && !regular(file) && regular(source)) {
      const bytes = compile(git('show', commit + ':' + source).toString(), source);
      const output = join(scratch, 'compiled', file);
      mkdirSync(dirname(output), { recursive: true });
      writeFileSync(output, bytes, { mode: 0o644 });
      utimesSync(output, timestamp, timestamp);
      compiled.set(file, bytes);
      extra.push(`--prefix=${dirname(file)}/`, '--add-file=' + output);
      manifest.files[file] = sha256(bytes);
      continue;
    }
    if (!regular(file)) throw new Error('Expected a committed regular file: ' + file);
    manifest.files[file] = sha256(git('show', commit + ':' + file));
  }
  // Keep the artifact under the existing P-7 manifest path pattern so older Hub versions can update.
  // The map tool runs from the bundle on the member's Node too: its TypeScript files are compiled
  // and stored under their old .mjs names, which older installed clients import.
  const mapSource = (file: string) => {
    const typed = file.replace(/\.mjs$/, '.ts');
    return typed !== file && !git('ls-tree', commit, '--', 'web/' + file).length && git('ls-tree', commit, '--', 'web/' + typed).length
      ? typed : file;
  };
  if (git('ls-tree', commit, '--', 'web/' + mapSource('scripts/map-cli.mjs')).length) {
    const bundle = join(scratch, mapRuntimeFile.split('/').at(-1));
    const encoded: Record<string, string> = {};
    const draftFiles = git('ls-tree', commit, '--', 'web/' + mapSource('scripts/map-init.mjs')).length
      ? ['scripts/map-init.mjs', 'scripts/map-inference.mjs', 'scripts/map-summary.mjs'] : [];
    // esbuild reads tsconfig.json for the JSX runtime; the exporter skips .png assets.
    const siteFiles = git('ls-tree', '-r', '--name-only', commit, '--', 'web/public', 'web/ui').toString().split('\n')
      .filter((path) => path && !path.endsWith('.png') && /\.[A-Za-z0-9]+$/.test(path)).map((path) => path.slice('web/'.length));
    for (const file of [...mapFiles, ...draftFiles, ...siteFiles]) {
      const source = mapSource(file), path = 'web/' + source;
      if (!/^100(?:644|755) blob /.test(git('ls-tree', commit, '--', path).toString())) {
        throw Error('Expected a committed regular file: ' + path);
      }
      const blob = git('show', commit + ':' + path);
      // Only the tool's own scripts are compiled; web/public and web/ui sources go to esbuild as they are.
      encoded[file] = (source !== file ? compile(blob.toString(), path) : blob).toString('base64');
    }
    const bytes = Buffer.from(dump(encoded));
    writeFileSync(bundle, bytes, { mode: 0o644 });
    utimesSync(bundle, timestamp, timestamp);
    manifest.files[mapRuntimeFile] = sha256(bytes);
    extra.push('--prefix=client/', '--add-file=' + bundle);
  }
  // The last --prefix applies to every tracked file.
  extra.push('--prefix=');
  const tracked = files.filter((file) => !compiled.has(file));
  mkdirSync(out, { recursive: true });
  for (const format of ['tar.gz', 'zip']) {
    const name = `hub-client-${version}-${commit}.${format}`;
    // Store ZIP entries and gzip the uncompressed tar with Node. Older Git uses an
    // external gzip that rejects level zero. Commit time fixes archive entry timestamps.
    const args = ['-c', 'tar.umask=0022', 'archive',
      ...(format === 'zip' ? ['--format=zip', '-0'] : ['--format=tar']), ...extra, commit, '--', ...tracked];
    const archive = execFileSync('git', args, { env: { ...process.env, TZ: 'UTC' }, maxBuffer: 10 * 1024 * 1024 });
    const bytes = format === 'zip' ? archive : gzipSync(archive, { level: 0 });
    if (format === 'tar.gz') bytes[9] = 255; // Gzip OS field: independent of the builder host.
    writeFileSync(join(out, name), bytes);
    manifest.archives[format] = { name, sha256: sha256(bytes) };
  }
  const bootstrap = compiled.get('client/hub-release.mjs') ?? git('show', commit + ':client/hub-release.mjs');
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
