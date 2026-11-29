#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const VALID_SLOTS = new Set([
  'body_finish',
  'shell',
  'face',
  'headwear',
  'eyewear',
  'hand_prop',
  'keyboard',
  'desk_decor',
]);

const MAX_PACK_BYTES = 15 * 1024 * 1024;
const MAX_ACCESSORY_TRIS = 8000;
const MAX_BODY_TRIS = 20000;

function isSafeRelative(relPath) {
  if (!relPath || typeof relPath !== 'string') return false;
  if (path.isAbsolute(relPath)) return false;
  if (/^[a-zA-Z]+:\/\//.test(relPath)) return false;
  const normalized = path.posix.normalize(relPath.replaceAll('\\', '/'));
  return !normalized.startsWith('..') && !normalized.includes('/../');
}

function readGlbStats(glbPath) {
  const buf = fs.readFileSync(glbPath);
  if (buf.length < 20 || buf.toString('ascii', 0, 4) !== 'glTF') {
    throw new Error(`Invalid GLB header: ${glbPath}`);
  }
  const chunk0Len = buf.readUInt32LE(12);
  const chunk0Type = buf.readUInt32LE(16);
  if (chunk0Type !== 0x4e4f534a) {
    throw new Error(`Expected JSON chunk in GLB: ${glbPath}`);
  }
  const gltf = JSON.parse(buf.subarray(20, 20 + chunk0Len).toString('utf8'));
  let triangles = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const mode = prim.mode ?? 4;
      if (mode !== 4) continue;
      if (prim.indices !== undefined) {
        const acc = gltf.accessors?.[prim.indices];
        if (acc) triangles += Math.floor(acc.count / 3);
      } else if (prim.attributes?.POSITION !== undefined) {
        const acc = gltf.accessors?.[prim.attributes.POSITION];
        if (acc) triangles += Math.floor(acc.count / 3);
      }
    }
  }
  for (const img of gltf.images ?? []) {
    if (img.uri && !img.uri.startsWith('data:') && !isSafeRelative(img.uri)) {
      throw new Error(`Unsafe external image URI in GLB: ${img.uri}`);
    }
  }
  return { triangles, bytes: buf.length };
}

function walkDirBytes(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) {
      throw new Error(`Symlinks are disallowed in workshop packs: ${entry.name}`);
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += walkDirBytes(full);
    else total += fs.statSync(full).size;
  }
  return total;
}

export function validatePackDir(packDir) {
  const errors = [];
  const warnings = [];
  const absDir = path.resolve(packDir);
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    return { ok: false, errors: [`Pack directory not found: ${absDir}`], warnings };
  }

  let totalBytes = 0;
  try {
    totalBytes = walkDirBytes(absDir);
    if (totalBytes > MAX_PACK_BYTES) {
      errors.push(`Pack size ${(totalBytes / 1024 / 1024).toFixed(2)} MB exceeds 15 MB limit`);
    }
  } catch (err) {
    errors.push(err.message);
  }

  const manifestPath = path.join(absDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    errors.push('Missing manifest.json');
    return { ok: false, errors, warnings, totalBytes };
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    errors.push(`Invalid JSON in manifest.json: ${err.message}`);
    return { ok: false, errors, warnings, totalBytes };
  }

  for (const field of ['schemaVersion', 'packId', 'name', 'version', 'parts']) {
    if (!(field in manifest)) errors.push(`manifest.json missing required field: ${field}`);
  }
  if (manifest.schemaVersion !== '1.0.0') {
    errors.push(`Unsupported schemaVersion: ${manifest.schemaVersion}`);
  }
  if (!Array.isArray(manifest.parts)) {
    errors.push('manifest.json "parts" must be an array');
    return { ok: false, errors, warnings, totalBytes };
  }

  for (const partRef of manifest.parts) {
    if (!VALID_SLOTS.has(partRef.slot)) {
      errors.push(`Invalid slot "${partRef.slot}" in part "${partRef.partId}"`);
    }
    if (!isSafeRelative(partRef.entry)) {
      errors.push(`Unsafe part entry path: ${partRef.entry}`);
      continue;
    }
    const partPath = path.join(absDir, partRef.entry);
    if (!fs.existsSync(partPath)) {
      errors.push(`Missing part entry file: ${partRef.entry}`);
      continue;
    }
    try {
      const part = JSON.parse(fs.readFileSync(partPath, 'utf8'));
      if (part.partId !== partRef.partId || part.slot !== partRef.slot) {
        errors.push(`Part metadata mismatch in ${partRef.entry}`);
      }
      if (part.model) {
        if (!isSafeRelative(part.model)) {
          errors.push(`Unsafe model path in ${partRef.entry}: ${part.model}`);
        } else {
          const glbPath = path.join(path.dirname(partPath), part.model);
          if (!fs.existsSync(glbPath)) {
            errors.push(`Missing GLB model: ${glbPath}`);
          } else {
            const stats = readGlbStats(glbPath);
            const limit = part.slot === 'shell' || part.slot === 'keyboard' ? MAX_BODY_TRIS : MAX_ACCESSORY_TRIS;
            if (stats.triangles > limit) {
              errors.push(`${partRef.partId} has ${stats.triangles} tris (limit ${limit})`);
            }
          }
        }
      }
    } catch (err) {
      errors.push(`Error reading part ${partRef.entry}: ${err.message}`);
    }
  }

  for (const presetRel of manifest.presets ?? []) {
    if (!isSafeRelative(presetRel)) {
      errors.push(`Unsafe preset path: ${presetRel}`);
      continue;
    }
    const presetPath = path.join(absDir, presetRel);
    if (!fs.existsSync(presetPath)) {
      errors.push(`Missing preset file: ${presetRel}`);
    } else {
      try {
        const preset = JSON.parse(fs.readFileSync(presetPath, 'utf8'));
        for (const slotName of Object.keys(preset.slots ?? {})) {
          if (!VALID_SLOTS.has(slotName)) {
            errors.push(`Invalid slot "${slotName}" in preset ${presetRel}`);
          }
        }
      } catch (err) {
        errors.push(`Invalid JSON in preset ${presetRel}: ${err.message}`);
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings, totalBytes };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const targets = process.argv.slice(2);
  if (targets.length === 0) {
    console.error('Usage: node scripts/validate-workshop-pack.mjs <pack-dir> [...]');
    process.exit(2);
  }
  let hasFail = false;
  for (const dir of targets) {
    const res = validatePackDir(dir);
    console.log(JSON.stringify({ dir, ...res }, null, 2));
    if (!res.ok) hasFail = true;
  }
  process.exit(hasFail ? 1 : 0);
}
