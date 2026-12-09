import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const rules = readFileSync(join(process.cwd(), 'firestore.rules'), 'utf8');
const namespaceStart = rules.indexOf('match /users/{uid}/v1SimpleNamespaces/{generation}');
const namespaceEnd = rules.indexOf('match /{document=**}', namespaceStart);
const namespaceRules = rules.slice(namespaceStart, namespaceEnd);

describe('simple namespace rules schema', () => {
  it('defines a domain validator for every persisted collection', () => {
    for (const kind of ['editais', 'disciplinas', 'eventos', 'habitos',
      'retaFinalBlocos', 'meta', 'tombstones']) {
      expect(rules).toContain(`kind == '${kind}'`);
    }
    expect(rules).toContain('function validDomainDocument(kind, id, data)');
  });

  it('requires the final request document to satisfy the selected domain schema', () => {
    expect(namespaceRules).toMatch(/allow create, update:[\s\S]*validDomainDocument\(kind,\s*id,\s*request\.resource\.data\)/);
    expect(namespaceRules).toMatch(/allow delete:[\s\S]*validDomainDocument\(kind,\s*id,\s*resource\.data\)/);
  });

  it('does not leave a permissive domain write fallback', () => {
    const writeRule = namespaceRules.match(/allow create, update:[\s\S]*?;/)?.[0] || '';
    expect(writeRule).toContain('validDomainDocument(kind, id, request.resource.data)');
    expect(writeRule).not.toMatch(/\?:\s*true/);
  });
});
