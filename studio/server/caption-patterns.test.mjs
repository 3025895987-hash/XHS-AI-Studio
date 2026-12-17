import test from 'node:test';
import assert from 'node:assert/strict';
import { copyIntent, selectPatterns } from './caption-patterns.mjs';
import { accountSkills } from './account-skills.mjs';
import { generationTask } from './codex.mjs';

const topic = '咖啡拉花工作坊';
const post = (id, title, caption) => ({ id, noteId: id, account: 'roast', title, caption, images: [] });
const posts = [
  post('workshop', '周末有约', '想试试咖啡拉花吗？\n· 工作坊在周六\n· 门票 75 元\n#手冲'),
  post('beans', '新豆上架', '山谷里的味道。'),
  post('tags', '工作坊记录', '#咖啡 #拉花'),
  post('no-title', '', '窗边一杯手冲。'),
];

test('publishing purpose takes priority over a secondary keyword', () => {
  assert.equal(copyIntent(topic), '课程');
  assert.equal(copyIntent('端午工作坊回顾'), '回顾');
  assert.equal(copyIntent('拉花教学'), '教学');
  assert.equal(copyIntent('团赛与训练营'), '活动');
  assert.equal(copyIntent('球馆焕新暂停开放'), '通知');
  assert.equal(copyIntent('训练营，别写教学'), '课程');
  assert.equal(copyIntent('本月茶饮上新'), '新品');
});

test('topic matches are ranked by title and caption, excluding other accounts, drafts and references', () => {
  const sample = posts[0];
  const rows = [
    ...posts, post('exact', topic, '今日一课'), { ...sample, account: 'bakery' },
    { ...sample, video: true }, { ...sample, xhs: {} }, { ...sample, status: 'draft' },
    { ...sample, kind: 'reference' }, { ...sample, noteId: undefined },
  ];
  const result = selectPatterns('roast', topic, rows);
  assert.equal(result.historyCount, 5);
  assert.equal(result.proseCount, 4);
  assert.equal(result.titledCount, 4);
  assert.equal(result.sameIntentCount, 3);
  assert.deepEqual(result.examples, ['exact', 'workshop']);
  assert.match(result.guide, /"行数":3,"首行":"问句","分项":"短行列举"/);
  assert.doesNotMatch(result.guide, /门票|75|山谷|周六|手冲/);
  assert.equal(selectPatterns('another', topic, rows), null);
  assert.deepEqual(selectPatterns('roast', '咖啡历史访谈', rows).examples, []);
});

test('imported captions inform both writing and image tasks without copying old campaign details', () => {
  const brand = { account: 'roast', imported: true, copySkill: '先简短介绍主题，再补充安排。' };
  const projects = [{ id: 'edited', account: 'roast', status: 'ready', noteTitle: '我的定稿', caption: '定稿正文' }];
  const options = { brand, prompt: topic, posts, projects };
  const both = accountSkills(options);
  const copyOnly = accountSkills({ ...options, copyOnly: true });
  assert.equal(both.guide, copyOnly.guide);
  assert.deepEqual(both.skills.copy, copyOnly.skills.copy);
  assert.equal(both.skills.copy.historyCount, posts.length);
  assert.equal(both.skills.copy.bodyCount, posts.length + 1);
  assert.deepEqual(both.skills.copy.examples, ['workshop']);
  assert.match(both.guide, /短行列举/);
  assert.ok(both.guide.includes(brand.copySkill));
  assert.doesNotMatch(both.guide, /想试试|周末有约|75 元|山谷|我的定稿|定稿正文/);
  for (const mode of ['poster', 'background']) {
    const task = generationTask({ ...both, ...options, account: brand.account, mode, references: [] }, []);
    assert.ok(task.includes(both.guide));
  }
});
