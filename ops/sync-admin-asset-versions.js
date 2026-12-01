'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const TARGET_HTML_FILES = [
  'admin.html',
  'three-arm-admin.html',
  'three-arm-rater.html',
  'pilot-workbench.html'
];

const MANAGED_PREFIXES = ['admin/', 'app/', 'lib/'];
const TAG_PATTERN = /(<(?:script|link)\b[^>]*?\b(?:src|href)=["'])([^"']+)(["'][^>]*>)/gi;

function normalizeAssetUrl(rawUrl) {
  const [withoutHash, hashPart = ''] = String(rawUrl || '').split('#', 2);
  const [assetPath, queryPart = ''] = withoutHash.split('?', 2);
  return {
    assetPath,
    queryPart,
    hashSuffix: hashPart ? `#${hashPart}` : ''
  };
}

function isManagedAsset(assetPath) {
  const clean = String(assetPath || '').replace(/^\/+/, '');
  if (!MANAGED_PREFIXES.some((prefix) => clean.startsWith(prefix))) return false;
  if (!/\.(?:js|css)$/i.test(clean)) return false;
  if (/\.min\.js$/i.test(clean)) return false;
  return true;
}

function computeAssetVersion(root, relativeAssetPath) {
  const clean = String(relativeAssetPath || '').replace(/^\/+/, '');
  const fullPath = path.join(path.resolve(root), clean);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    throw new Error(`Referenced admin/rater asset missing: ${clean}`);
  }
  const text = fs.readFileSync(fullPath, 'utf8').replace(/\r\n/g, '\n');
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12);
}

function syncAdminAssetVersions(root = path.resolve(__dirname, '..'), { checkOnly = false } = {}) {
  const resolvedRoot = path.resolve(root);
  const updatedFiles = [];
  const mismatches = [];
  const checkedAssets = [];

  for (const htmlFile of TARGET_HTML_FILES) {
    const htmlPath = path.join(resolvedRoot, htmlFile);
    if (!fs.existsSync(htmlPath)) continue;
    const original = fs.readFileSync(htmlPath, 'utf8');
    let changed = false;

    const next = original.replace(TAG_PATTERN, (fullMatch, prefix, rawUrl, suffix) => {
      const { assetPath, queryPart, hashSuffix } = normalizeAssetUrl(rawUrl);
      if (!isManagedAsset(assetPath)) return fullMatch;

      const expectedVersion = computeAssetVersion(resolvedRoot, assetPath);
      const params = new URLSearchParams(queryPart);
      const currentVersion = params.get('v') || '';
      checkedAssets.push({ htmlFile, assetPath, currentVersion, expectedVersion });

      if (currentVersion === expectedVersion) return fullMatch;
      mismatches.push({ htmlFile, assetPath, currentVersion, expectedVersion });
      if (checkOnly) return fullMatch;

      params.set('v', expectedVersion);
      changed = true;
      return `${prefix}${assetPath}?${params.toString()}${hashSuffix}${suffix}`;
    });

    if (!checkOnly && changed) {
      fs.writeFileSync(htmlPath, next, 'utf8');
      updatedFiles.push(htmlFile);
    }
  }

  return {
    ok: mismatches.length === 0 || !checkOnly,
    checkOnly,
    updatedFiles,
    mismatches,
    checkedCount: checkedAssets.length
  };
}

if (require.main === module) {
  const checkOnly = process.argv.includes('--check');
  const root = path.resolve(__dirname, '..');
  const result = syncAdminAssetVersions(root, { checkOnly });
  if (checkOnly && result.mismatches.length > 0) {
    console.error('Stale or missing admin/rater asset version parameters detected:');
    for (const item of result.mismatches) {
      console.error(`  ${item.htmlFile}: ${item.assetPath} (found="${item.currentVersion}", expected="${item.expectedVersion}")`);
    }
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify({
      ok: true,
      checkOnly,
      checkedCount: result.checkedCount,
      updatedFiles: result.updatedFiles,
      mismatchCount: result.mismatches.length
    }));
  }
}

module.exports = {
  TARGET_HTML_FILES,
  computeAssetVersion,
  syncAdminAssetVersions
};
