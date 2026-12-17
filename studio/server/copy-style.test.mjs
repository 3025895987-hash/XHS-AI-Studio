import test from 'node:test';
import assert from 'node:assert/strict';
import { copyGuide } from './copy-style.mjs';

const post = (account, title, series, id) => ({
  account, title, id, images: [{ name: 'private.webp', look: { series, note: 'private observation' } }],
});
const posts = [
  post('union', '圣诞不打烊，周末双打赛开场', '节日赛事', 'holiday'),
  post('union', '网球是一场漫长的同行', '品牌自述', 'brand'),
  post('hub', '一面照片墙，一群爱网球的人', 'HUB 场馆日记与日常', 'venue'),
  post('hub', '零基础网球课的第一天', 'HUB 课程与价格', 'class'),
  post('hub', '2026年双打体验课 99元', '过期栏目'),
  post('hub', '国庆张家港网球课，主题自选，一节一付', '过期栏目'),
  post('hub', '双打体验课免费报名', '过期栏目'),
];

test('same-account title and series only, no old offers, attachment metadata or raw prompt', () => {
  const guide = copyGuide({ account: 'hub', prompt: '周末双打体验课招募，图 1 参考圣诞海报。private prompt', posts });
  assert.match(guide, /HUB 课程与价格/);
  assert.match(guide, /零基础网球课/);
  assert.match(guide, /两个人配合/);
  assert.doesNotMatch(guide, /圣诞|节日气氛|过期栏目|2026|99元|国庆|一节一付|免费报名|private/);
});

test('examples stay seasonal and tied to the requested account, even without a direct match', () => {
  const christmas = copyGuide({ account: 'union', prompt: '圣诞周末双打赛', posts });
  assert.match(christmas, /圣诞不打烊/);
  assert.doesNotMatch(christmas, /张家港/);
  for (const [account, example] of [['union', '漫长的同行'], ['hub', '一面照片墙']]) {
    const guide = copyGuide({ account, prompt: '雨后小憩', posts });
    assert.ok(guide.includes(example));
    assert.doesNotMatch(guide, /圣诞|免费报名/);
  }
});

test('empty gallery retains only this account’s own editorial cues for the topic', () => {
  for (const [prompt, style] of [
    ['挑战赛招募', /讲清谁来/], ['圣诞双打', /节日气氛/],
    ['球拍特写', /质感或磨痕/], ['场馆日常', /空间里的一个角落/],
  ]) {
    const guide = copyGuide({ account: 'hub', prompt });
    assert.match(guide, style);
    assert.match(guide, /UNION HUB 张家港/);
    assert.match(guide, /本次用户明确给出/);
    assert.doesNotMatch(guide, /历史栏目|undefined|Tie-BRK|Wilson|HEAD|PANE/);
  }
});

test('finalized posts are matched by topic without sharing unrelated titles', () => {
  const library = [
    ...posts,
    post('union', '网前截击训练', '技术教学', 'volley'),
    post('hub', '青少年夏令营', '青训课程', 'camp'),
  ];
  for (const [account, prompt, keyword] of [
    ['union', '网前截击', '网前截击训练'],
    ['union', '圣诞双打', '周末双打赛开场'],
    ['hub', '周末双打体验课', '零基础网球课'],
    ['hub', '青少年夏令营', '青少年夏令营'],
  ]) {
    const guide = copyGuide({ account, prompt, posts: library });
    assert.ok(guide.includes(keyword), guide);
    assert.doesNotMatch(guide, /2026|一节一付|private/);
  }
});
