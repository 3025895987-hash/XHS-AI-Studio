// Classify the current brief and the account's own notes with the same rules.
export function copyIntent(topic) {
  const s = topic.replace(/(?:不写|不要|无需|别写|避免)(?:做|写|提|加|介绍)?(?:招募|报名|课程|教学|复盘|回顾|活动|价格)/g, '');
  if (/回顾|收官|赛后|活动返图|复盘|落幕|圆满结束/.test(s)) return '回顾';
  if (/停业|营业时间|暂停开放|闭馆|焕新|装修|维护|施工|开业|开放时间|恢复开放|通知|官宣/.test(s)) return '通知';
  if (/竞猜|有奖|征集|投稿|招募体验官|体验官招募/.test(s)) return '互动';
  if (/新品|上市|上新|新品发布|新款|首发|发售|上架/.test(s)) return '新品';
  if (/团体?赛|双打赛|挑战赛|公开赛|嘉年华|球局|开赛|报名参赛|比赛|赛事|联赛|聚会|团建|市集|活动|邀约/.test(s)) return '活动';
  if (/体验课|训练营|集训|开班|招生|课表|小班课|私教课|训练课|课程|培训班|讲座|工作坊/.test(s)) return '课程';
  if (/教学|教程|技巧|做法|攻略|指南|选购|如何|怎么/.test(s)) return '教学';
  if (/访谈|专访|人物|团队介绍/.test(s)) return '人物';
  if (/旅行|海岛|度假|出游|游记/.test(s)) return '旅行';
  if (/导览|探店|配套|场馆介绍|设施|参观|球场介绍/.test(s)) return '导览';
  if (/品牌故事|理念|宣言|文化/.test(s)) return '品牌';
  if (/春节|圣诞|节日|元宵|中秋|过年|新年|新春|祝福|除夕|元旦|拜年/.test(s)) return '节日';
  return '日常';
}

export const proseOf = value => value.replace(/#[^\s#]+/gu, '').trim();

function analyze(post) {
  const title = post.title?.trim() || '';
  const body = proseOf(post.caption || '');
  const lines = body.split(/\n+/).map(s => s.trim()).filter(Boolean);
  return {
    id: post.id, title, body, intent: copyIntent(title + '\n' + body),
    rhythm: {
      行数: lines.length,
      ...(/[?？]/.test(lines[0] ?? '') && { 首行: '问句' }),
      ...(lines.filter(line => /^(?:[·•*-]|\d+[.、)）])/.test(line)).length >= 2 && { 分项: '短行列举' }),
    },
  };
}

// Rank by topic within one intent. Only structural observations go into the request.
export function selectPatterns(account, topic, posts) {
  const history = posts.filter(p => p.noteId && p.account === account && !p.video &&
    !p.xhs && p.kind !== 'reference' && p.kind !== 'logo' && p.status !== 'draft').map(analyze);
  if (!history.length) return null;
  const intent = copyIntent(topic);
  const words = new Set(Array.from(topic.toLowerCase()
    .replace(/海报|一张|做个|配文|写一篇|参考|生成|要求|图片|排版|标题/g, ' ')
    .matchAll(/(?=(\p{Script=Han}{2}))|[a-z]{3,}/gu), m => m[1] || m[0]));
  const matches = history.filter(note => note.intent === intent);
  const ranked = matches.filter(note => note.body).map(note => {
    let score = 0;
    const title = note.title.toLowerCase(), body = note.body.toLowerCase();
    for (const word of words) score += title.includes(word) ? 4 : body.includes(word) ? 1 : 0;
    return { note, score };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);
  const guide = [
    topic.trim() && '本次写作方向为' + intent + '，以本次要求为先。',
    ranked.length && '本账号同类图文的行文习惯可供参考，不必凑行数。' +
      JSON.stringify(ranked.map(item => item.note.rhythm)),
  ].filter(Boolean).join('\n');
  return {
    guide, intent, historyCount: history.length, proseCount: history.filter(n => n.body).length,
    titledCount: history.filter(n => n.title).length, sameIntentCount: matches.length,
    examples: ranked.map(item => item.note.id),
  };
}
