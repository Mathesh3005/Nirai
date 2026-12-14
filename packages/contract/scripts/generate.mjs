import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SCHEMAS_DIR = path.join(ROOT, 'schemas');

const MESSAGE_NAMES = [
  'capabilities',
  'telemetry',
  'events',
  'cmd',
  'ack',
  'video',
  'status'
];

function pascalCase(str) {
  return str
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

function loadSchemas() {
  return MESSAGE_NAMES.map((name) => {
    const filePath = path.join(SCHEMAS_DIR, `${name}.schema.json`);
    const raw = fs.readFileSync(filePath, 'utf8');
    return { name, schema: JSON.parse(raw) };
  });
}

// --- TypeScript Generator ---
function tsType(prop, parentName, propName, nestedDecls) {
  if (prop.const !== undefined) return JSON.stringify(prop.const);
  if (Array.isArray(prop.enum)) {
    return prop.enum.map((v) => JSON.stringify(v)).join(' | ');
  }
  if (prop.type === 'string') return 'string';
  if (prop.type === 'integer' || prop.type === 'number') return 'number';
  if (prop.type === 'boolean') return 'boolean';
  if (prop.type === 'array') {
    const itemType = tsType(prop.items, parentName, `${propName}Item`, nestedDecls);
    return `Array<${itemType}>`;
  }
  if (prop.type === 'object') {
    if (!prop.properties) {
      return 'Record<string, unknown>';
    }
    const ifaceName = `${parentName}${pascalCase(propName)}`;
    emitTsInterface(ifaceName, prop, nestedDecls);
    return ifaceName;
  }
  return 'unknown';
}

function emitTsInterface(name, schema, decls) {
  const required = new Set(schema.required ?? []);
  const lines = [`export interface ${name} {`];
  for (const [key, prop] of Object.entries(schema.properties ?? {})) {
    const opt = required.has(key) ? '' : '?';
    const typeStr = tsType(prop, name, key, decls);
    lines.push(`  ${key}${opt}: ${typeStr};`);
  }
  lines.push('}');
  decls.push(lines.join('\n'));
}

function generateTypeScript(entries) {
  const decls = [];
  const unionParts = [];
  for (const { name, schema } of entries) {
    const rootName = schema.title || pascalCase(name);
    emitTsInterface(rootName, schema, decls);
    unionParts.push(rootName);
  }

  return `// AUTO-GENERATED from packages/contract/schemas/*.schema.json. Do not edit manually.

export const CONTRACT_SCHEMA_VERSION = '1.0' as const;

export const DRONE_MESSAGE_CHANNELS = [
  'capabilities',
  'telemetry',
  'events',
  'cmd',
  'ack',
  'video',
  'status'
] as const;

export type DroneMessageChannel = (typeof DRONE_MESSAGE_CHANNELS)[number];

export function buildDroneTopic(
  jurisdiction: string,
  droneId: string,
  channel: DroneMessageChannel
): string {
  return \`nirai/v1/\${jurisdiction}/drones/\${droneId}/\${channel}\`;
}

${decls.join('\n\n')}

export type AnyDroneMessage = ${unionParts.join(' | ')};
`;
}

// --- Kotlin Generator ---
function ktType(prop, parentName, propName, nestedDecls) {
  if (prop.type === 'string') return 'String';
  if (prop.type === 'integer') return 'Int';
  if (prop.type === 'number') return 'Double';
  if (prop.type === 'boolean') return 'Boolean';
  if (prop.type === 'array') {
    const itemType = ktType(prop.items, parentName, `${propName}Item`, nestedDecls);
    return `List<${itemType}>`;
  }
  if (prop.type === 'object') {
    if (!prop.properties) {
      return 'Map<String, Any?>';
    }
    const className = `${parentName}${pascalCase(propName)}`;
    emitKtDataClass(className, prop, nestedDecls);
    return className;
  }
  return 'Any?';
}

function emitKtDataClass(name, schema, decls) {
  const required = new Set(schema.required ?? []);
  const fields = [];
  for (const [key, prop] of Object.entries(schema.properties ?? {})) {
    const baseType = ktType(prop, name, key, decls);
    const isReq = required.has(key);
    const fieldType = isReq ? baseType : `${baseType}?`;
    const defaultVal = isReq ? '' : ' = null';
    fields.push(`    val ${key}: ${fieldType}${defaultVal}`);
  }
  decls.push(`data class ${name}(\n${fields.join(',\n')}\n)`);
}

function generateKotlin(entries) {
  const decls = [];
  for (const { name, schema } of entries) {
    const rootName = schema.title || pascalCase(name);
    emitKtDataClass(rootName, schema, decls);
  }

  return `// AUTO-GENERATED from packages/contract/schemas/*.schema.json. Do not edit manually.
package org.nirai.contract

object DroneContract {
    const val SCHEMA_VERSION = "1.0"

    fun topic(jurisdiction: String, droneId: String, message: String): String =
        "nirai/v1/$jurisdiction/drones/$droneId/$message"
}

${decls.join('\n\n')}
`;
}

// --- Python Generator ---
function pyType(prop, parentName, propName, nestedDecls) {
  if (prop.const !== undefined) return `Literal[${JSON.stringify(prop.const)}]`;
  if (Array.isArray(prop.enum)) {
    return `Literal[${prop.enum.map((v) => JSON.stringify(v)).join(', ')}]`;
  }
  if (prop.type === 'string') return 'str';
  if (prop.type === 'integer') return 'int';
  if (prop.type === 'number') return 'float';
  if (prop.type === 'boolean') return 'bool';
  if (prop.type === 'array') {
    const itemType = pyType(prop.items, parentName, `${propName}Item`, nestedDecls);
    return `list[${itemType}]`;
  }
  if (prop.type === 'object') {
    if (!prop.properties) {
      return 'dict[str, Any]';
    }
    const className = `${parentName}${pascalCase(propName)}`;
    emitPyDataclass(className, prop, nestedDecls);
    return className;
  }
  return 'Any';
}

function emitPyDataclass(name, schema, decls) {
  const required = new Set(schema.required ?? []);
  const reqFields = [];
  const optFields = [];
  for (const [key, prop] of Object.entries(schema.properties ?? {})) {
    const baseType = pyType(prop, name, key, decls);
    if (required.has(key)) {
      reqFields.push(`    ${key}: ${baseType}`);
    } else {
      optFields.push(`    ${key}: Optional[${baseType}] = None`);
    }
  }
  const body = [...reqFields, ...optFields].join('\n') || '    pass';
  decls.push(`@dataclass(frozen=True)\nclass ${name}:\n${body}`);
}

function generatePythonModels(entries) {
  const decls = [];
  for (const { name, schema } of entries) {
    const rootName = schema.title || pascalCase(name);
    emitPyDataclass(rootName, schema, decls);
  }

  return `# AUTO-GENERATED from packages/contract/schemas/*.schema.json. Do not edit manually.
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal, Optional

CONTRACT_SCHEMA_VERSION = "1.0"


def build_drone_topic(jurisdiction: str, drone_id: str, message: str) -> str:
    return f"nirai/v1/{jurisdiction}/drones/{drone_id}/{message}"


${decls.join('\n\n')}
`;
}

function generatePythonInit(entries) {
  const exports = entries.map(({ name, schema }) => schema.title || pascalCase(name));
  return `# AUTO-GENERATED from packages/contract/schemas/*.schema.json. Do not edit manually.
from .models import (
    CONTRACT_SCHEMA_VERSION,
    build_drone_topic,
${exports.map((e) => `    ${e},`).join('\n')}
)

__all__ = [
    "CONTRACT_SCHEMA_VERSION",
    "build_drone_topic",
${exports.map((e) => `    "${e}",`).join('\n')}
]
`;
}

function writeOrCheck(filePath, content, checkOnly) {
  const normalized = content.replace(/\r\n/g, '\n');
  if (checkOnly) {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Missing generated file: ${path.relative(ROOT, filePath)}`);
    }
    const existing = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
    if (existing !== normalized) {
      throw new Error(`Generated file out of date: ${path.relative(ROOT, filePath)}. Run npm run generate.`);
    }
    return;
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, normalized, 'utf8');
}

const checkOnly = process.argv.includes('--check');
const schemas = loadSchemas();

const targets = [
  [path.join(ROOT, 'generated/ts/index.ts'), generateTypeScript(schemas)],
  [path.join(ROOT, 'generated/kotlin/org/nirai/contract/DroneContract.kt'), generateKotlin(schemas)],
  [path.join(ROOT, 'generated/python/nirai_contract/models.py'), generatePythonModels(schemas)],
  [path.join(ROOT, 'generated/python/nirai_contract/__init__.py'), generatePythonInit(schemas)]
];

for (const [targetPath, content] of targets) {
  writeOrCheck(targetPath, content, checkOnly);
}

console.log(checkOnly ? 'Contract generated artifacts are up-to-date.' : 'Generated TS, Kotlin, and Python contract artifacts.');
