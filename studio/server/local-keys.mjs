import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, StudioError } from './catalog.mjs';
import { imageProviders } from '../shared/image-providers.mjs';

const providers = Object.keys(imageProviders).filter(name => name !== 'codex');
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function valid(provider, key) {
  if (!/^[A-Za-z0-9._~+/=-]{20,512}$/.test(key)) return false;
  if (provider === 'seedream') return key.startsWith('ark-') || uuid.test(key);
  if (provider === 'openai') return key.startsWith('sk-') && !key.startsWith('sk-api-');
  return !uuid.test(key) && !/^ark-/i.test(key) && (!/^sk-/i.test(key) || key.startsWith('sk-api-'));
}

// Only fixed commands and an allowlisted provider name go on the command line.
// Key material travels through anonymous pipes and stays out of process arguments.
function transform(bytes, provider, protect) {
  if (process.platform !== 'win32') return bytes;
  const root = process.env.SystemRoot;
  const powershell = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    '$bytes = [Convert]::FromBase64String([Console]::ReadLine())',
    "$entropy = [Text.Encoding]::UTF8.GetBytes('XHS-AI-Studio/" + provider + "')",
    '$result = [Security.Cryptography.ProtectedData]::' + (protect ? 'Protect' : 'Unprotect') +
      '($bytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Write([Convert]::ToBase64String($result))',
  ].join('\n');
  const output = execFileSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    input:bytes.toString('base64') + '\n', encoding:'ascii', windowsHide:true, timeout:10000,
    stdio:['pipe','pipe','pipe'], env:{ SystemRoot:root, TEMP:process.env.TEMP, TMP:process.env.TMP },
  });
  const result = Buffer.from(output, 'base64');
  if (!result.length) throw new Error('No output');
  return result;
}

export function localKeys(directory, external) {
  const cache = new Map();
  function path(name) {
    check(providers.includes(name), '请选择有效的 API 平台');
    return join(directory, name + '.bin');
  }

  // undefined selects the pre-existing configuration. A damaged key disables
  // the provider until explicitly replaced or removed, avoiding an account switch.
  function read(name) {
    const file = path(name);
    try {
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.size > 8192) return null;
      const bytes = readFileSync(file);
      const last = cache.get(name);
      if (last?.bytes.equals(bytes)) return last.value;
      const value = transform(bytes, name, false).toString('utf8');
      if (!valid(name, value)) return null;
      cache.set(name, { bytes, value });
      return value;
    } catch (error) {
      cache.delete(name);
      return error.code === 'ENOENT' && error.syscall === 'lstat' ? undefined : null;
    }
  }

  function resolve() {
    const config = external();
    const states = {};
    for (const name of providers) {
      const key = read(name);
      const fallback = Boolean(config.keys[name]);
      if (key === undefined) {
        states[name] = { source:fallback ? 'external' : 'none', fallback:false };
      } else {
        states[name] = { source:'workspace', fallback, ...(key === null && { unavailable:true }) };
        config.keys[name] = key || '';
      }
    }
    return { ...config, states };
  }

  function save(name, input) {
    const file = path(name);
    const key = typeof input === 'string' ? input.trim() : '';
    check(valid(name, key), '请检查 ' + imageProviders[name].service + ' 密钥格式并完整粘贴。');
    const { keys } = external();
    for (const other of providers) {
      if (other === name) continue;
      check(key !== keys[other] && key !== read(other), '请使用所选平台的专用密钥。');
    }
    const temp = join(directory, randomUUID() + '.tmp');
    try {
      const bytes = transform(Buffer.from(key), name, true);
      mkdirSync(directory, { recursive:true, mode:0o700 });
      if (!lstatSync(directory).isDirectory()) throw new Error('Invalid directory');
      writeFileSync(temp, bytes, { flag:'wx', mode:0o600 });
      renameSync(temp, file);
      cache.set(name, { bytes, value:key });
    } catch {
      try { unlinkSync(temp); } catch { /* No temporary file to remove. */ }
      throw new StudioError('未能保存密钥，请检查工作台的数据目录和当前用户权限。', 500);
    }
  }

  function remove(name) {
    const file = path(name);
    check(read(name) !== undefined, '只能删除在工作台中保存的密钥。', 409);
    try {
      if (!lstatSync(directory).isDirectory()) throw new Error('Invalid directory');
      unlinkSync(file);
      cache.delete(name);
    } catch {
      throw new StudioError('未能删除密钥，请检查工作台的数据目录和当前用户权限。', 500);
    }
  }

  return { resolve, manager:{ status:() => resolve().states, save, remove } };
}
