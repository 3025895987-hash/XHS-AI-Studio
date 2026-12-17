import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { check, readJSON } from './catalog.mjs';

const builtins = [
  { account: 'union', name: 'UNION优尼恩', industry: '网球', colors: ['#d74433', '#181c1a', '#ffffff'] },
  { account: 'hub', name: 'UNION HUB 张家港', industry: '网球', colors: ['#154630', '#f4f4eb', '#ffffff'] },
];

export function color(value) {
  check(typeof value === 'string' && /^#[\da-f]{6}$/i.test(value), '请填写六位十六进制色值');
  return value;
}

export function brandColors(colors) {
  check(Array.isArray(colors) && colors.length > 0 && colors.length <= 24, '请填写 1 到 24 个品牌色');
  return colors.map(color);
}

// Keys are also URL segments, filenames on Windows, and account filter values.
const reserved = /^(?:all|constructor|prototype|con|prn|aux|nul|com\d|lpt\d)$/;

export function loadAccounts(dataDir) {
  const file = join(dataDir, 'accounts.json');
  const extra = existsSync(file) ? readJSON(file) : [];
  check(Array.isArray(extra), 'accounts.json 应为账号数组');
  const seen = new Set();
  return [...builtins, ...extra].map((row, index) => {
    const { account, name, industry = '', colors = ['#181c1a', '#ffffff'] } = row ?? {};
    const label = 'accounts.json 第 ' + (index + 1 - builtins.length) + ' 项';
    check(typeof account === 'string' && account.length <= 32 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(account) &&
      !reserved.test(account) && !seen.has(account), label + '的账号标识无效或重复');
    seen.add(account);
    check(typeof name === 'string' && name.trim() && name.length <= 120, label + '的账号名称无效');
    check(typeof industry === 'string' && industry.length <= 120, label + '的行业名称无效');
    return { account, name: name.trim(), industry: industry.trim(), colors: brandColors(colors) };
  });
}
