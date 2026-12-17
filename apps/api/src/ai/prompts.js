import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '../../prompts');
const registry = JSON.parse(fs.readFileSync(path.join(dir, 'registry.json'), 'utf8'));

export function getPrompt(name) {
  const version = process.env[`AI_PROMPT_${name.toUpperCase().replace(/-/g, '_')}`] || registry[name];
  const file = path.join(dir, `${name}.${version}.json`);
  if (!/^v\d+$/.test(version) || !fs.existsSync(file)) throw new Error(`Unknown prompt ${name}@${version}`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
