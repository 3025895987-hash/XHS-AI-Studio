// Aliases include recurring editorial series on the two UNION accounts.
const topics = [
  /圣诞|平安夜|christmas|xmas|🎄/,
  /春节|新年|元旦|元宵|开春|贺岁/,
  /中秋|月圆|月亮圆圆/,
  /青少年|少年|儿童|孩子|亲子|少儿|网球娃|青训|小朋友|junior/,
  /夏令营|暑假|暑期|夏训|夏季营|summercamp/,
  /零基础|初学|新手|入门|小白|初体验|体验课|试课|第一次|0基础/,
  /课程|网球课|小班课|私教|体验课|教学|培训|网课|招生/,
  /训练|练球|集训|密训|特训|提升营|网球营|camp/,
  /教练|外教|师资|coach/,
  /教练团|教练介绍|师资|教练阵容/,
  /陪练|陪打|球搭子|约球/,
  /涨球篇|技巧|技术|教学|教程|发球|握拍|正手|反手|双反|截击|高压|放小球|稳发/,
  /装备|网球拍|球拍|球鞋|球线|器材/,
  /比赛|赛事|双打|单打|挑战赛|大战|对抗赛|赛场|锦标赛|公开赛|冠军/,
  /大师赛|劳力士|球探|masters/,
  /major|大满贯|澳网|法网|美网|温网|罗兰加洛斯|grandslam/,
  /红土|法网|罗兰加洛斯|clay/,
  /旅行|旅游|之旅|度假|游学|escapes|最美网球场|海外|major/,
  /海岛|岛屿|普吉|巴厘|泰国|escapes|海边/,
  /阳澄湖|苏州|螃蟹|吃蟹/,
  /张家港|港城|hub/,
  /开馆|开业|启幕|正式亮相|全新主场|新地标/,
  /场馆|网球场|球馆|球场|赛场|主场|场地|地标|空场|hub|场内/,
  /施工|升级|焕新|装修|改造/,
  /日常|日记|瞬间|花絮|抓拍|一刻|鲜活|生活|氛围/,
  /会员|福利|欢礼|茶歇|礼品/,
  /招募|体验官|报名|招新|招人/,
  /openlab|开放日|实验室/,
  /inspiration|insperation|灵感|画报|摄影/,
  /与谁同行|品牌|宣言|关于优尼恩/,
];

const covers = {
  P: /实拍|纯图|摄影|照片|无字|底图|取景|写实/,
  T: /图文标题|大标题|照片加字|照片加标题|标题封面/,
  D: /海报|排版|设计|插画|平面|招贴|公告/,
};

function compact(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}🎄]/gu, '');
}

// Downweight common words like 网球 by counting how many posts share each
// query fragment. Character pairs handle Chinese without a word dictionary.
function pairs(text) {
  const chars = Array.from(text);
  return new Set(chars.slice(1).map((char, i) => chars[i] + char));
}

export function recommend({ posts, query, account }) {
  const needle = compact(query);
  const wantedTopics = !account || account === 'union' || account === 'hub'
    ? topics.filter(topic => topic.test(needle)) : [];
  const candidates = posts.filter(post => (!account || post.account === account) &&
    !post.video && post.images?.length).map(post => {
    const title = compact(post.title);
    const text = [title, post.series, post.keywords, post.tags, post.images[0]?.look?.series].flat().map(compact).join(' ');
    const matches = wantedTopics.filter(topic => topic.test(text)).length;
    const exact = needle && title === needle;
    const phrase = needle.length > 1 && text.includes(needle);
    const score = (exact ? 100 : phrase ? 8 : 0) + matches * 6
      + (covers[post.type]?.test(needle) ? 5 : !needle && post.type === 'P' ? 0.5 : 0);
    // Match an actual frame too, without letting a long photo album dominate short posts.
    const frames = post.images.filter(p => p?.look?.photo).map(p => compact(p.look.role + p.look.note));
    return { post, text, frames, score };
  });
  for (const pair of pairs(needle)) {
    const matches = candidates.filter(item => item.text.includes(pair) || item.frames.some(frame => frame.includes(pair)));
    const weight = Math.log((1 + candidates.length) / (1 + matches.length));
    for (const item of matches) item.score += weight * (item.text.includes(pair) ? 1 : 0.65);
  }
  return candidates.sort((a, b) => b.score - a.score).slice(0, 12).map(item => item.post);
}
