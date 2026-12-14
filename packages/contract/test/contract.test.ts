import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Ajv } from 'ajv';
import YAML from 'yaml';

const require = createRequire(import.meta.url);
const addFormats = require('ajv-formats') as (ajv: Ajv) => void;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const MESSAGE_NAMES = [
  'capabilities',
  'telemetry',
  'events',
  'cmd',
  'ack',
  'video',
  'status'
];

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);

describe('NIRAI Drone Contract', () => {
  it('asyncapi.yaml parses and defines all 7 drone channels', () => {
    const raw = fs.readFileSync(path.join(ROOT, 'asyncapi.yaml'), 'utf8');
    const doc = YAML.parse(raw);

    expect(doc.asyncapi).toBe('2.6.0');
    expect(doc.info.title).toBe('NIRAI Drone Contract');

    const channels = Object.keys(doc.channels ?? {});
    for (const msg of MESSAGE_NAMES) {
      const topic = `nirai/v1/{jurisdiction}/drones/{drone_id}/${msg}`;
      expect(channels).toContain(topic);
    }

    for (const messageDef of Object.values(doc.components?.messages ?? {}) as Array<{
      payload?: { $ref?: string };
    }>) {
      const refPath = messageDef.payload?.$ref;
      expect(refPath).toBeTruthy();
      expect(fs.existsSync(path.join(ROOT, refPath!))).toBe(true);
    }
  });

  for (const msg of MESSAGE_NAMES) {
    describe(`schema: ${msg}`, () => {
      const schemaPath = path.join(ROOT, 'schemas', `${msg}.schema.json`);
      const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
      const validate = ajv.compile(schema);

      it('accepts valid.json', () => {
        const payload = JSON.parse(
          fs.readFileSync(path.join(ROOT, 'fixtures', msg, 'valid.json'), 'utf8')
        );
        const ok = validate(payload);
        expect(ok, JSON.stringify(validate.errors)).toBe(true);
      });

      it('rejects invalid_missing.json', () => {
        const payload = JSON.parse(
          fs.readFileSync(path.join(ROOT, 'fixtures', msg, 'invalid_missing.json'), 'utf8')
        );
        expect(validate(payload)).toBe(false);
      });

      it('rejects invalid_bad_values.json', () => {
        const payload = JSON.parse(
          fs.readFileSync(path.join(ROOT, 'fixtures', msg, 'invalid_bad_values.json'), 'utf8')
        );
        expect(validate(payload)).toBe(false);
      });
    });
  }

  it('generated TS, Kotlin, and Python files are synchronized with schemas', () => {
    expect(() => {
      execFileSync(process.execPath, [path.join(ROOT, 'scripts/generate.mjs'), '--check'], {
        cwd: ROOT,
        stdio: 'pipe'
      });
    }).not.toThrow();
  });
});
