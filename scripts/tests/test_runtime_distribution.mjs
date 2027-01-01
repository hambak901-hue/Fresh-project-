/**
 * Automated verification for HAMBAK runtime binary distribution, release ZIP,
 * SHA-256 checksums, deploy script syntax, and live Express preview endpoints.
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

// 1. Validate runtime binary manifest (official universal b13870 must be available & honest)
const runtimeManifestPath = path.join(root, 'public/downloads/runtimes/manifest.json');
assert.ok(fs.existsSync(runtimeManifestPath), 'Missing public/downloads/runtimes/manifest.json');
const runtimeManifest = JSON.parse(fs.readFileSync(runtimeManifestPath, 'utf8'));
assert.equal(runtimeManifest.kit_version, '1.2.2');
assert.ok(Array.isArray(runtimeManifest.artifacts) && runtimeManifest.artifacts.length >= 4);
const universalArt = runtimeManifest.artifacts.find((a) => a.id === 'android-arm64-universal-b13870');
assert.ok(universalArt, 'Missing official universal b13870 Android ARM64 artifact');
assert.equal(universalArt.status, 'available');
assert.equal(universalArt.inference_verified, false, 'Must NOT falsely mark GGUF inference as verified');

const binTarPath = path.join(root, 'public/downloads/runtimes/android-arm64-universal-b13870', universalArt.filename);
assert.ok(fs.existsSync(binTarPath), 'Missing official universal runtime tarball');
assert.equal(fs.statSync(binTarPath).size, universalArt.size_bytes, 'Runtime tarball size mismatch');
assert.equal(sha256File(binTarPath), universalArt.sha256, 'Runtime tarball SHA-256 mismatch');

// 2. Validate lightweight kit ZIP + complete all-in-one runtime archive + SHA-256 + RELEASE_MANIFEST
const zipPath = path.join(root, 'public/downloads/hambak-android-ai-node-v1.2.2.zip');
const shaPath = path.join(root, 'public/downloads/hambak-android-ai-node-v1.2.2.zip.sha256');
const fullPath = path.join(root, 'public/downloads/hambak-android-ai-runtime-complete-v1.2.2-arm64.tar.gz');
const fullShaPath = path.join(root, 'public/downloads/hambak-android-ai-runtime-complete-v1.2.2-arm64.tar.gz.sha256');
const relManifestPath = path.join(root, 'public/downloads/RELEASE_MANIFEST_v1.2.2.json');
assert.ok(fs.existsSync(zipPath), 'Missing kit ZIP');
assert.ok(fs.existsSync(shaPath), 'Missing kit SHA-256 file');
assert.ok(fs.existsSync(fullPath), 'Missing complete all-in-one runtime archive');
assert.ok(fs.existsSync(fullShaPath), 'Missing complete archive SHA-256 file');
assert.ok(fs.existsSync(relManifestPath), 'Missing RELEASE_MANIFEST_v1.2.2.json');

const actualZipSha = sha256File(zipPath);
assert.ok(fs.readFileSync(shaPath, 'utf8').trim().startsWith(actualZipSha), 'ZIP SHA-256 mismatch');
const actualFullSha = sha256File(fullPath);
assert.ok(fs.readFileSync(fullShaPath, 'utf8').trim().startsWith(actualFullSha), 'Complete archive SHA-256 mismatch');

const relManifest = JSON.parse(fs.readFileSync(relManifestPath, 'utf8'));
assert.equal(relManifest.archive.sha256, actualZipSha, 'ZIP SHA-256 mismatch against RELEASE_MANIFEST');
assert.equal(relManifest.complete_bundle.sha256, actualFullSha, 'Complete archive SHA-256 mismatch against RELEASE_MANIFEST');
assert.equal(relManifest.complete_bundle.bin_files_count, 15, 'Expected 15 co-located files in bin/');
assert.equal(relManifest.complete_bundle.lib_files_count, 0, 'Expected 0 split .so files in lib/');
assert.equal(relManifest.files.length, 12, 'Expected 12 files in v1.2.2 Android kit');
assert.equal(relManifest.gguf_inference_physically_verified, false);
const kitManifestPath = path.join(root, 'tools/hambak-android-ai-node/runtime_manifest.json');
assert.equal(sha256File(kitManifestPath), sha256File(runtimeManifestPath), 'Kit and public runtime_manifest.json must stay byte-identical');

// 3. Check ZIP contents via unzip -l
const unzipOut = execFileSync('unzip', ['-l', zipPath], { encoding: 'utf8' });
for (const f of relManifest.files) {
  assert.ok(unzipOut.includes(f.arcname), `ZIP missing entry ${f.arcname}`);
}

// 4. Verify deploy_to_cpanel.mjs syntax (never executes live deployment)
execFileSync(process.execPath, ['--check', path.join(root, 'scripts/deploy_to_cpanel.mjs')]);

// 5. Verify shell scripts parse cleanly with bash -n
const kitDir = path.join(root, 'tools/hambak-android-ai-node');
for (const entry of fs.readdirSync(kitDir)) {
  if (entry.endsWith('.sh')) {
    execFileSync('bash', ['-n', path.join(kitDir, entry)]);
  }
}

// 6. Verify existing signed wrapper APKs were NOT overwritten/removed
for (const ver of ['1.0.0', '1.0.1', '1.0.2']) {
  const apk = path.join(root, `public/downloads/hambaktech-v${ver}.apk`);
  assert.ok(fs.existsSync(apk), `Preserved APK missing: ${apk}`);
}

// 7. Verify Express preview runtime endpoints (including live HTTP Range 206 streaming)
const baseUrl = process.env.PREVIEW_URL || 'http://127.0.0.1:3000';
try {
  const manifestRes = await fetch(`${baseUrl}/api/node/v1/runtime/manifest`);
  assert.equal(manifestRes.status, 200, 'Expected 200 from /api/node/v1/runtime/manifest');
  const manifestJson = await manifestRes.json();
  assert.equal(manifestJson.success, true);
  assert.equal(manifestJson.kit_version, '1.2.2');
  const liveUniv = manifestJson.artifacts.find((a) => a.id === 'android-arm64-universal-b13870');
  assert.ok(liveUniv?.available && liveUniv?.file_exists_on_disk, 'Official universal binary should report available=true');

  // Verify HTTP Range 206 partial download on official universal binary
  const rangeRes = await fetch(`${baseUrl}/api/node/v1/runtime/download/android-arm64-universal-b13870`, {
    headers: { Range: 'bytes=0-1023' },
  });
  assert.equal(rangeRes.status, 206, 'Expected HTTP 206 Partial Content for Range request');
  assert.equal(rangeRes.headers.get('x-hambak-sha256'), universalArt.sha256);
  const partialBuf = new Uint8Array(await rangeRes.arrayBuffer());
  assert.equal(partialBuf.byteLength, 1024);

  // Unimported custom profile must still return honest 404
  const dlRes = await fetch(`${baseUrl}/api/node/v1/runtime/download/android-arm64-v8.4-i8mm-dotprod-fp16`);
  assert.equal(dlRes.status, 404, 'Unimported runtime profile must return 404');

  // Protected node endpoint must reject missing bearer token with 401
  const hbRes = await fetch(`${baseUrl}/api/node/v1/heartbeat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(hbRes.status, 401, 'Heartbeat without node token must return 401');

  // Protected admin endpoint must reject unauthenticated call with 401
  const adminRes = await fetch(`${baseUrl}/api/admin/ai/runtime/binaries`);
  assert.equal(adminRes.status, 401, 'Admin binaries endpoint without token must return 401');

  console.log('LIVE_PREVIEW_CHECKS=PASS');
} catch (err) {
  if (String(err?.cause?.code || err?.code) === 'ECONNREFUSED') {
    console.log('LIVE_PREVIEW_CHECKS=SKIPPED_SERVER_NOT_RUNNING');
  } else {
    throw err;
  }
}

console.log('RUNTIME_DISTRIBUTION_TESTS=PASS');
