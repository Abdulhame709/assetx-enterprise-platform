#!/usr/bin/env node
/**
 * Production dependency audit gate.
 *
 * `npm audit --audit-level=high` fails the build for the ExcelJS dependency
 * chain, where no patched release exists upstream. The advisory is a Zip Slip
 * write primitive, but ExcelJS only reads archives in-memory via
 * `unzip.Parse({ forceStream: true })` (see
 * `node_modules/exceljs/lib/stream/xlsx/workbook-reader.js`) and never extracts
 * an archive to disk, so the vulnerable path is not reachable from AssetX.
 *
 * This gate keeps the high/critical bar for every other package and fails when
 * an allowlisted package gains a *new* advisory ID. See AUD-M-01 in
 * docs/Remediation-Execution-Plan-2026-12-08.md.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** package -> accepted advisory source ids (GitHub advisory database). */
const ACCEPTED_ADVISORIES = new Map([
  ['unzipper', new Set([1252168])], // GHSA-2756-j7rr-9464 (Zip Slip write)
]);

/**
 * Packages whose high severity is only an aggregation of accepted transitive
 * advisories. ExcelJS gets `via: ['archiver','unzipper']` as strings, so it is
 * accepted only while every listed dependency remains in this set.
 */
const ACCEPTED_AGGREGATORS = new Set(['exceljs']);
const KNOWN_DEPENDENCY_CHAIN = new Set([
  'archiver',
  'archiver-utils',
  'zip-stream',
  'glob',
  'rimraf',
  'unzipper',
]);

function acceptedAdvisories(entry) {
  return (entry.via ?? [])
    .filter((item) => typeof item === 'object' && item.source)
    .map((item) => item.source);
}

function isAccepted(name, entry) {
  const acceptedIds = ACCEPTED_ADVISORIES.get(name);
  if (acceptedIds) {
    const ids = acceptedAdvisories(entry);
    return ids.length > 0 && ids.every((id) => acceptedIds.has(id));
  }
  if (ACCEPTED_AGGREGATORS.has(name)) {
    const via = entry.via ?? [];
    return via.length > 0
      && via.every((item) => typeof item === 'string' && KNOWN_DEPENDENCY_CHAIN.has(item));
  }
  return false;
}

const npmCli = [
  process.env.npm_execpath,
  join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
].find((candidate) => candidate && existsSync(candidate));

const auditArgs = ['audit', '--omit=dev', '--json'];
const result = npmCli
  ? spawnSync(process.execPath, [npmCli, ...auditArgs], { encoding: 'utf8' })
  : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', auditArgs, {
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });

let report;
try {
  if (result.error) throw result.error;
  report = JSON.parse(result.stdout || '{}');
} catch (error) {
  console.error(`audit-gate: could not run npm audit (${error instanceof Error ? error.message : String(error)})`);
  process.exit(1);
}

const vulnerabilities = report.vulnerabilities ?? {};
if (Object.keys(vulnerabilities).length === 0 && report.error) {
  console.error(`audit-gate: npm audit failed: ${report.error.summary ?? 'unknown error'}`);
  process.exit(1);
}
const blocking = [];
const accepted = [];

for (const [name, entry] of Object.entries(vulnerabilities)) {
  if (!['high', 'critical'].includes(entry.severity)) continue;

  if (isAccepted(name, entry)) {
    accepted.push(`${name} [${entry.severity}]`);
  } else {
    blocking.push(
      `${name} [${entry.severity}] ${(entry.via ?? []).map((v) => v.title ?? v).join('; ')}`,
    );
  }
}

if (accepted.length > 0) {
  console.warn(`audit-gate: accepted advisories (not reachable): ${accepted.join('; ')}`);
}

if (blocking.length > 0) {
  console.error('audit-gate: blocking production vulnerabilities:');
  for (const line of blocking) console.error(`  - ${line}`);
  process.exit(1);
}

console.log('audit-gate: no blocking high/critical production vulnerabilities');
