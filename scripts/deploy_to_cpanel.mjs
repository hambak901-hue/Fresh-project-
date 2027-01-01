/**
 * HambakTech Hardened SFTP cPanel Deployment Script
 *
 * Security guarantees:
 * - Enforces encrypted SFTP (default port 1624); refuses plain FTP.
 * - Requires explicit `--target=staging` or `--target=production` (never defaults to production).
 * - Production requires BOTH `--confirm-production` AND `CONFIRM_PRODUCTION_DEPLOY=YES`.
 * - Passes credentials via ephemeral `0600` netrc file + `curl -K` (never on CLI `ps` args).
 * - Creates a pre-deploy manifest & snapshot in `.deploy_backups/<backup_id>/` and supports `--rollback=<backup_id>`.
 */

import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const args = process.argv.slice(2);
const getArg = (prefix) => {
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
};

const TARGET = getArg('--target=').trim().toLowerCase();
const ONLY_SCOPE = getArg('--only=').trim().toLowerCase();
const ROLLBACK_ID = getArg('--rollback=').trim();
const CONFIRM_PROD_FLAG = args.includes('--confirm-production');
const DRY_RUN = args.includes('--dry-run');
const BATCH_SIZE = 150;

const SFTP_HOST = (process.env.CPANEL_SFTP_HOST || '').trim();
const SFTP_PORT = String(process.env.CPANEL_SFTP_PORT || '1624').trim();
const SFTP_USER = (process.env.CPANEL_SFTP_USER || '').trim();
const SFTP_PASS = process.env.CPANEL_SFTP_PASS || '';
const BACKUP_ROOT = path.resolve('.deploy_backups');

const TARGET_CONFIG = {
  staging: {
    remoteRoot: '/home/qfqzpeqx/staging.hambaktech.com.ng',
    baseUrl: 'https://staging.hambaktech.com.ng',
  },
  production: {
    remoteRoot: '/home/qfqzpeqx/public_html',
    baseUrl: 'https://hambaktech.com.ng',
  },
};

function fail(message, code = 1) {
  console.error(`ERROR: ${message}`);
  process.exit(code);
}

if (!TARGET || !Object.prototype.hasOwnProperty.call(TARGET_CONFIG, TARGET)) {
  fail('Explicit --target=staging or --target=production is required.');
}

if (TARGET === 'production') {
  if (!CONFIRM_PROD_FLAG || process.env.CONFIRM_PRODUCTION_DEPLOY !== 'YES') {
    fail(
      'Production deployment blocked. Both --confirm-production and CONFIRM_PRODUCTION_DEPLOY=YES are required.'
    );
  }
}

if (!/^\d+$/.test(SFTP_PORT)) {
  fail('Invalid CPANEL_SFTP_PORT value.');
}

if (!DRY_RUN && (!SFTP_HOST || !SFTP_USER || !SFTP_PASS)) {
  fail('CPANEL_SFTP_HOST, CPANEL_SFTP_USER, and CPANEL_SFTP_PASS environment variables are required.');
}

const { remoteRoot, baseUrl } = TARGET_CONFIG[TARGET];

function assertSafeLocalPath(filePath, baseDir) {
  const resolved = path.resolve(filePath);
  const resolvedBase = path.resolve(baseDir);
  if (!resolved.startsWith(resolvedBase + path.sep) && resolved !== resolvedBase) {
    fail(`Unsafe local path outside ${resolvedBase}: ${filePath}`);
  }
  return resolved;
}

function collectFiles(localDir, remoteBase, skipDirs = new Set(), skipFiles = new Set()) {
  const items = [];
  if (!fs.existsSync(localDir)) return items;
  const walk = (dir, remoteDir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === '.' || entry.name === '..') continue;
      if (entry.name.startsWith('.') && entry.name !== '.htaccess') continue;
      const fullLocal = path.join(dir, entry.name);
      const fullRemote = `${remoteDir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        walk(fullLocal, fullRemote);
      } else {
        if (skipFiles.has(entry.name) || entry.name.endsWith('.log') || entry.name.endsWith('.env')) continue;
        items.push({ localPath: fullLocal, remotePath: fullRemote });
      }
    }
  };
  walk(localDir, remoteBase);
  return items;
}

function escapeCurlConfigValue(val) {
  return String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function withNetrc(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hambak-sftp-'));
  const netrcPath = path.join(tmpDir, 'netrc');
  const netrcContent = `machine ${SFTP_HOST}\nlogin ${SFTP_USER}\npassword ${SFTP_PASS}\n`;
  fs.writeFileSync(netrcPath, netrcContent, { mode: 0o600 });
  try {
    return fn(tmpDir, netrcPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function runCurlConfig(netrcPath, configLines, allowMissing = false) {
  const tmpDir = path.dirname(netrcPath);
  const cfgPath = path.join(tmpDir, `batch-${Date.now()}-${Math.random().toString(16).slice(2)}.cfg`);
  // Repeat netrc-file inside every `next` block because curl 7.88 resets per-request options after `next`.
  const expanded = [];
  for (const line of configLines) {
    expanded.push(line);
    if (line.startsWith('url = ')) {
      expanded.push(`netrc-file = "${escapeCurlConfigValue(netrcPath)}"`);
    }
  }
  fs.writeFileSync(cfgPath, expanded.join('\n') + '\n', { mode: 0o600 });
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const argsList = allowMissing
        ? ['-sS', '-m', '120', '-K', cfgPath]
        : ['-sS', '-m', '600', '--fail-with-body', '-K', cfgPath];
      const res = spawnSync('curl', argsList, { encoding: 'utf-8', maxBuffer: 20 * 1024 * 1024 });
      if (res.status === 0 || (allowMissing && res.status === 78)) {
        return res.stdout;
      }
      const errText = (res.stderr || res.stdout || '').trim();
      // Never hammer SSHD on explicit authentication failures (triggers Imunify360/CSF IP block).
      if (res.status === 67 || /Authentication failure/i.test(errText)) {
        fail(`SFTP authentication failed (exit ${res.status}): stopping immediately to avoid firewall lockout.`);
      }
      const isTransient = res.status === 7 || res.status === 28 || res.status === 35 || res.status === 55 || res.status === 56 || /timed out|reset/i.test(errText);
      if (isTransient && attempt < 2) {
        sleepMs(3000 * (attempt + 1));
        continue;
      }
      if (!allowMissing) {
        fail(`SFTP curl batch failed (exit ${res.status}): ${errText}`);
      }
      return res.stdout || '';
    }
    return '';
  } finally {
    fs.rmSync(cfgPath, { force: true });
  }
}

function uploadBatched(netrcPath, uploads) {
  for (let i = 0; i < uploads.length; i += BATCH_SIZE) {
    if (i > 0) sleepMs(1500);
    const chunk = uploads.slice(i, i + BATCH_SIZE);
    const lines = [];
    for (const item of chunk) {
      lines.push(`url = "sftp://${escapeCurlConfigValue(SFTP_HOST)}:${SFTP_PORT}${escapeCurlConfigValue(item.remotePath)}"`);
      lines.push(`upload-file = "${escapeCurlConfigValue(item.localPath)}"`);
      lines.push('ftp-create-dirs');
      lines.push('next');
    }
    if (lines[lines.length - 1] === 'next') lines.pop();
    runCurlConfig(netrcPath, lines);
    console.log(`Uploaded batch ${Math.floor(i / BATCH_SIZE) + 1}/${Math.ceil(uploads.length / BATCH_SIZE)} (${chunk.length} files)`);
  }
}

function listRemoteDirFiles(netrcPath, remoteDirs) {
  const existing = new Set();
  for (let i = 0; i < remoteDirs.length; i += BATCH_SIZE) {
    if (i > 0) sleepMs(1500);
    const chunk = remoteDirs.slice(i, i + BATCH_SIZE);
    const lines = [];
    for (const dir of chunk) {
      lines.push(`url = "sftp://${escapeCurlConfigValue(SFTP_HOST)}:${SFTP_PORT}${escapeCurlConfigValue(dir)}/"`);
      lines.push(`write-out = "\\n__DIR_END__:${escapeCurlConfigValue(dir)}\\n"`);
      lines.push('next');
    }
    if (lines[lines.length - 1] === 'next') lines.pop();
    const out = runCurlConfig(netrcPath, lines, true);
    let currentEntries = [];
    for (const rawLine of out.split('\n')) {
      const line = rawLine.trim();
      if (line.startsWith('__DIR_END__:')) {
        const dir = line.slice('__DIR_END__:'.length);
        for (const name of currentEntries) existing.add(`${dir}/${name}`);
        currentEntries = [];
        continue;
      }
      if (!line || line.startsWith('d')) continue;
      const parts = line.split(/\s+/);
      const name = parts.slice(8).join(' ');
      if (name && name !== '.' && name !== '..') currentEntries.push(name);
    }
  }
  return existing;
}

function downloadSnapshot(netrcPath, backupDir, remotePaths) {
  const filesDir = path.join(backupDir, 'files');
  fs.mkdirSync(filesDir, { recursive: true });
  const uniqueDirs = Array.from(new Set(remotePaths.map((p) => path.posix.dirname(p))));
  const existingRemote = listRemoteDirFiles(netrcPath, uniqueDirs);
  const toDownload = remotePaths.filter((p) => existingRemote.has(p));
  const saved = [];
  for (let i = 0; i < toDownload.length; i += BATCH_SIZE) {
    if (i > 0) sleepMs(750);
    const chunk = toDownload.slice(i, i + BATCH_SIZE);
    const cfgLines = [];
    const chunkMeta = [];
    for (const remotePath of chunk) {
      const rel = remotePath.startsWith(remoteRoot + '/') ? remotePath.slice(remoteRoot.length + 1) : path.basename(remotePath);
      const localDest = assertSafeLocalPath(path.join(filesDir, rel), filesDir);
      fs.mkdirSync(path.dirname(localDest), { recursive: true });
      cfgLines.push(`url = "sftp://${escapeCurlConfigValue(SFTP_HOST)}:${SFTP_PORT}${escapeCurlConfigValue(remotePath)}"`);
      cfgLines.push(`output = "${escapeCurlConfigValue(localDest)}"`);
      cfgLines.push('next');
      chunkMeta.push({ remotePath, relPath: rel, localDest });
    }
    if (cfgLines[cfgLines.length - 1] === 'next') cfgLines.pop();
    runCurlConfig(netrcPath, cfgLines, true);
    for (const m of chunkMeta) {
      if (fs.existsSync(m.localDest) && fs.statSync(m.localDest).size > 0) {
        saved.push({ remotePath: m.remotePath, relPath: m.relPath });
      } else if (fs.existsSync(m.localDest)) {
        fs.rmSync(m.localDest, { force: true });
      }
    }
  }
  return saved;
}

function verifyHealth() {
  const res = spawnSync('curl', ['-sS', '-m', '15', `${baseUrl}/api/health`], { encoding: 'utf-8' });
  console.log(`Health check (${baseUrl}/api/health): ${res.stdout?.trim() || '(no response)'}`);
  const hdr = spawnSync('curl', ['-sI', '-m', '15', `${baseUrl}/`], { encoding: 'utf-8' });
  console.log('HTTP headers:\n' + (hdr.stdout || '').split('\n').slice(0, 6).join('\n'));
  if (ONLY_SCOPE === 'android-runtime-v1.2.1' || ONLY_SCOPE === 'android-runtime-v1.2.2') {
    const ver = ONLY_SCOPE.replace('android-runtime-v', '');
    const checks = [
      ['manifest_json', ['-sS', '-m', '15', '-o', '/dev/null', '-w', '%{http_code}', `${baseUrl}/downloads/RELEASE_MANIFEST_v${ver}.json`]],
      ['complete_bundle_range', ['-sS', '-m', '15', '-o', '/dev/null', '-H', 'Range: bytes=0-1023', '-w', '%{http_code}', `${baseUrl}/downloads/hambak-android-ai-runtime-complete-v${ver}-arm64.tar.gz`]],
      ['kit_zip_head', ['-sS', '-m', '15', '-I', '-o', '/dev/null', '-w', '%{http_code}', `${baseUrl}/downloads/hambak-android-ai-node-v${ver}.zip`]],
      ['admin_binaries_auth', ['-sS', '-m', '15', '-o', '/dev/null', '-w', '%{http_code}', `${baseUrl}/api/admin/ai/runtime/binaries`]],
      ['node_manifest_api', ['-sS', '-m', '15', '-o', '/dev/null', '-w', '%{http_code}', `${baseUrl}/api/node/v1/runtime/manifest`]],
      ['node_command_auth', ['-sS', '-m', '15', '-X', 'POST', '-H', 'Content-Type: application/json', '-d', '{}', '-o', '/dev/null', '-w', '%{http_code}', `${baseUrl}/api/admin/ai/runtime/nodes/test/command`]],
    ];
    for (const [label, cargs] of checks) {
      const r = spawnSync('curl', cargs, { encoding: 'utf-8' });
      console.log(`Verify ${label}: HTTP ${String(r.stdout || '').trim() || 'ERR'}`);
    }
  }
}

if (ROLLBACK_ID) {
  if (!/^[a-zA-Z0-9_-]+$/.test(ROLLBACK_ID)) {
    fail('Invalid --rollback backup id.');
  }
  const backupDir = assertSafeLocalPath(path.join(BACKUP_ROOT, ROLLBACK_ID), BACKUP_ROOT);
  const manifestPath = path.join(backupDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    fail(`Backup manifest not found: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  if (manifest.target !== TARGET) {
    fail(`Backup ${ROLLBACK_ID} belongs to target "${manifest.target}", not "${TARGET}".`);
  }
  const filesDir = path.join(backupDir, 'files');
  const restores = (manifest.files || []).map((f) => ({
    localPath: assertSafeLocalPath(path.join(filesDir, f.relPath), filesDir),
    remotePath: f.remotePath,
  }));
  if (DRY_RUN) {
    console.log(`[DRY RUN] Would restore ${restores.length} files to ${TARGET} (${remoteRoot}) from ${ROLLBACK_ID}.`);
    process.exit(0);
  }
  withNetrc((_tmp, netrcPath) => {
    uploadBatched(netrcPath, restores);
  });
  verifyHealth();
  console.log(`Rollback ${ROLLBACK_ID} restored to ${TARGET}.`);
  process.exit(0);
}

const skipBackendDirs = new Set(['config', 'storage', 'uploads', 'logs', 'vendor']);
const skipBackendFiles = new Set(['error_log', '.env', '.env.staging', '.env.production']);

const distFiles = collectFiles('dist', remoteRoot, new Set(['aistudio']));
const apiFiles = collectFiles('backend', `${remoteRoot}/api`, skipBackendDirs, skipBackendFiles);
const backendMirrorFiles = collectFiles('backend', `${remoteRoot}/backend`, skipBackendDirs, skipBackendFiles);
const nodeKitSkipDirs = new Set(['models', 'bin', '__pycache__']);
const nodeKitSkipFiles = new Set(['config.json']);
const nodeKitApiFiles = collectFiles(
  'tools/hambak-private-ai-node',
  `${remoteRoot}/api/tools/hambak-private-ai-node`,
  nodeKitSkipDirs,
  nodeKitSkipFiles
);
const nodeKitMirrorFiles = collectFiles(
  'tools/hambak-private-ai-node',
  `${remoteRoot}/backend/tools/hambak-private-ai-node`,
  nodeKitSkipDirs,
  nodeKitSkipFiles
);
const nodeKitFiles = [...nodeKitApiFiles, ...nodeKitMirrorFiles];
const androidKitRootFiles = collectFiles(
  'tools/hambak-android-ai-node',
  `${remoteRoot}/tools/hambak-android-ai-node`,
  nodeKitSkipDirs,
  nodeKitSkipFiles
);
const androidKitApiFiles = collectFiles(
  'tools/hambak-android-ai-node',
  `${remoteRoot}/api/tools/hambak-android-ai-node`,
  nodeKitSkipDirs,
  nodeKitSkipFiles
);
const androidKitMirrorFiles = collectFiles(
  'tools/hambak-android-ai-node',
  `${remoteRoot}/backend/tools/hambak-android-ai-node`,
  nodeKitSkipDirs,
  nodeKitSkipFiles
);
const androidKitFiles = [...androidKitRootFiles, ...androidKitApiFiles, ...androidKitMirrorFiles];
const runtimeBinaryFiles = fs.existsSync('public/downloads/runtimes')
  ? collectFiles('public/downloads/runtimes', `${remoteRoot}/downloads/runtimes`)
  : [];
if (ONLY_SCOPE && ONLY_SCOPE !== 'android-runtime-v1.2.1' && ONLY_SCOPE !== 'android-runtime-v1.2.2') {
  fail(`Unknown --only scope "${ONLY_SCOPE}". Supported: android-runtime-v1.2.1, android-runtime-v1.2.2`);
}

let allUploads;
let summaryLabel;
if (ONLY_SCOPE === 'android-runtime-v1.2.1' || ONLY_SCOPE === 'android-runtime-v1.2.2') {
  const ver = ONLY_SCOPE.replace('android-runtime-v', '');
  const phpRelPaths = [
    'services/PrivateAiStudio/RuntimeBinaryCatalogService.php',
    'services/PrivateAiStudio/RuntimeRouterService.php',
    'services/PrivateAiStudio/NodePullQueueService.php',
    'controllers/NodeQueueController.php',
    'controllers/PrivateAiStudioController.php',
    'index.php',
  ];
  const targetedPhp = [];
  for (const rel of phpRelPaths) {
    const localPath = path.join('backend', rel);
    if (!fs.existsSync(localPath)) fail(`Missing required PHP file: ${localPath}`);
    targetedPhp.push({ localPath, remotePath: `${remoteRoot}/api/${rel}` });
    targetedPhp.push({ localPath, remotePath: `${remoteRoot}/backend/${rel}` });
  }
  const targetedDist = [
    ...(fs.existsSync('dist/index.html') ? [{ localPath: 'dist/index.html', remotePath: `${remoteRoot}/index.html` }] : []),
    ...(fs.existsSync('dist/sw.js') ? [{ localPath: 'dist/sw.js', remotePath: `${remoteRoot}/sw.js` }] : []),
    ...(fs.existsSync('dist/manifest.webmanifest') ? [{ localPath: 'dist/manifest.webmanifest', remotePath: `${remoteRoot}/manifest.webmanifest` }] : []),
    ...collectFiles('dist/assets', `${remoteRoot}/assets`),
  ];
  const targetedDownloads = [
    `hambak-android-ai-runtime-complete-v${ver}-arm64.tar.gz`,
    `hambak-android-ai-runtime-complete-v${ver}-arm64.tar.gz.sha256`,
    `hambak-android-ai-node-v${ver}.zip`,
    `hambak-android-ai-node-v${ver}.zip.sha256`,
    `RELEASE_MANIFEST_v${ver}.json`,
  ]
    .map((f) => path.join('dist/downloads', f))
    .filter((lp) => fs.existsSync(lp))
    .map((lp) => ({ localPath: lp, remotePath: `${remoteRoot}/downloads/${path.basename(lp)}` }));
  const targetedHtaccess = fs.existsSync('.htaccess')
    ? [{ localPath: '.htaccess', remotePath: `${remoteRoot}/.htaccess` }]
    : [];
  if (targetedDist.length === 0) {
    fail('dist/ is missing or empty. Run `npm run build` first.');
  }
  if (targetedDownloads.length < 5) {
    fail(`One or more required Android v${ver} download artifacts are missing in dist/downloads/. Run \`npm run build\` first.`);
  }
  const rawTargeted = [...targetedHtaccess, ...targetedDist, ...targetedPhp, ...androidKitFiles, ...runtimeBinaryFiles, ...targetedDownloads];
  const seenT = new Set();
  allUploads = rawTargeted.filter((item) => {
    if (seenT.has(item.remotePath)) return false;
    seenT.add(item.remotePath);
    return true;
  });
  summaryLabel = `scope=${ONLY_SCOPE} htaccess=${targetedHtaccess.length} dist=${targetedDist.length} php=${targetedPhp.length} androidKit=${androidKitFiles.length} runtimes=${runtimeBinaryFiles.length} downloads=${targetedDownloads.length}`;
} else {
  const rawUploads = [...distFiles, ...apiFiles, ...backendMirrorFiles, ...nodeKitFiles, ...androidKitFiles, ...runtimeBinaryFiles];
  const seenRemote = new Set();
  allUploads = rawUploads.filter((item) => {
    if (seenRemote.has(item.remotePath)) return false;
    seenRemote.add(item.remotePath);
    return true;
  });
  summaryLabel = `scope=full dist=${distFiles.length} api=${apiFiles.length} backend=${backendMirrorFiles.length} nodeKit=${nodeKitFiles.length} androidKit=${androidKitFiles.length} runtimes=${runtimeBinaryFiles.length}`;
}

if (distFiles.length === 0) {
  fail('dist/ is missing or empty. Run `npm run build` first.');
}

if (DRY_RUN) {
  console.log(`[DRY RUN] Target=${TARGET} Remote=${remoteRoot} Port=${SFTP_PORT} Files=${allUploads.length} (${summaryLabel})`);
  if (ONLY_SCOPE === 'android-runtime-v1.2.1' || ONLY_SCOPE === 'android-runtime-v1.2.2') {
    for (const u of allUploads) {
      if (!u.remotePath.includes('/assets/')) console.log(`  - ${u.remotePath}`);
    }
  }
  process.exit(0);
}

const backupId = `${TARGET}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const backupDir = assertSafeLocalPath(path.join(BACKUP_ROOT, backupId), BACKUP_ROOT);
fs.mkdirSync(backupDir, { recursive: true });

withNetrc((_tmp, netrcPath) => {
  console.log(`Creating pre-deploy backup snapshot ${backupId}...`);
  const saved = downloadSnapshot(
    netrcPath,
    backupDir,
    allUploads.map((u) => u.remotePath)
  );
  fs.writeFileSync(
    path.join(backupDir, 'manifest.json'),
    JSON.stringify(
      {
        backupId,
        target: TARGET,
        remoteRoot,
        createdAtUtc: new Date().toISOString(),
        files: saved,
      },
      null,
      2
    )
  );
  console.log(`Snapshot saved (${saved.length} existing files) at .deploy_backups/${backupId}`);
  console.log(`Uploading ${allUploads.length} files to ${TARGET} via SFTP port ${SFTP_PORT}...`);
  uploadBatched(netrcPath, allUploads);
});

verifyHealth();
console.log(`Deployment to ${TARGET} complete. Rollback command: node scripts/deploy_to_cpanel.mjs --target=${TARGET} --rollback=${backupId}`);
