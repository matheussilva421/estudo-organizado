#!/usr/bin/env node
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { convertLegacy } from '../src/js/sync/simple/migration.js';

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const inputPath = arg('--input');
if (!inputPath) {
  console.error('Uso: node scripts/simple-sync-migration.mjs --dry-run --input <fixture.json> --output <report.json>');
  process.exit(2);
}
const execute = process.argv.includes('--execute');
if (execute && process.env.SIMPLE_MIGRATION_WRITE_AUTHORIZED !== 'YES') {
  console.error('--execute exige SIMPLE_MIGRATION_WRITE_AUTHORIZED=YES; nenhum backend foi acessado.');
  process.exit(3);
}
const input = JSON.parse(await readFile(resolve(inputPath), 'utf8'));
const result = convertLegacy({
  scope: input.scope || { uid: 'synthetic-migration', generation: 'synthetic-generation' },
  localSnapshots: input.localSnapshots || input.backup || input,
  remoteRecords: input.remoteRecords || null,
  receipts: input.receipts || [],
  conflicts: input.conflicts || [],
  planRevision: input.planRevision || null,
});
const report = {
  dryRun: !execute,
  complete: result.manifest.complete,
  cutoverBlocked: result.manifest.cutoverBlocked,
  manifest: result.manifest,
  conflicts: result.conflicts,
  recovery: result.recovery,
  unresolved: result.unresolved,
  decisions: result.decisions,
};
const output = arg('--output');
if (output) {
  await mkdir(dirname(resolve(output)), { recursive: true });
  await writeFile(resolve(output), JSON.stringify(report, null, 2));
}
console.log(JSON.stringify({ dryRun: report.dryRun, complete: report.complete,
  cutoverBlocked: report.cutoverBlocked, output: output ? resolve(output) : null }, null, 2));

