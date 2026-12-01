'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function normalizeRelativePath(relativePath) {
  return String(relativePath || '').replaceAll('\\', '/').replace(/^\/+/, '');
}

function singleFileDigest(root, relativePath) {
  const filePath = path.join(root, relativePath);
  if (!fs.existsSync(filePath)) {
    return crypto.createHash('sha256').update(Buffer.from(relativePath)).digest('hex');
  }
  return crypto
    .createHash('sha256')
    .update(fs.readFileSync(filePath))
    .digest('hex');
}

/**
 * Computes a deterministic SHA-256 digest for one or more workspace files.
 * Single-path calls preserve the raw file SHA-256 format, while multi-path
 * calls combine every path and its digest in order so editing any listed file
 * changes the resulting protocol digest.
 */
function createProtocolSourceDigest(root) {
  const resolvedRoot = path.resolve(root);
  return function protocolSourceDigest(...args) {
    // Support [].map(protocolSourceDigest) where Array.map passes (item, index, array).
    const isArrayMapCall = typeof args[1] === 'number' && Array.isArray(args[2]);
    const rawPaths = isArrayMapCall ? [args[0]] : args;
    const paths = rawPaths.filter((item) => typeof item === 'string' && item.length > 0);
    if (paths.length === 0) return singleFileDigest(resolvedRoot, '');
    if (paths.length === 1) return singleFileDigest(resolvedRoot, paths[0]);

    const hash = crypto.createHash('sha256');
    for (const relPath of paths) {
      const normalized = normalizeRelativePath(relPath);
      hash.update(normalized);
      hash.update('\0');
      hash.update(singleFileDigest(resolvedRoot, relPath));
      hash.update('\n');
    }
    return hash.digest('hex');
  };
}

module.exports = {
  createProtocolSourceDigest
};
