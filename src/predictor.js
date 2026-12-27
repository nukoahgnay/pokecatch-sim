/* ==========================================================================
 * Poké'Catch 全量可预测机制引擎（1:1 复刻 v0.6.252 实机 PRNG）
 * 覆盖几乎全部固定值机制：
 *   1. 培育屋孵蛋全预测（当前蛋箱倒计时/闪光 + 未来亲代/蛋种/刺刺耳皮丘/闪光序次）
 *   2. 地下通道奖励全预测（进行中出征逐层&汇总透视 + 化石必闪联动 + 5档晶洞 + 至尊晶洞超级石 + 本地种子出征预览）
 *   3. 超级石全预测（15组野生 + 6处隐藏点「？」+ 10章节 Mega Raid & 72h 天气表）
 *   4. 野生遇闪 & 化石复活闪
 *   5. 赌场全预测（老虎机各倍率中奖序次 + 弹珠机神秘孔 + 弹珠机空中球 + 推币机天降）
 *   6. 战斗塔闪光蛋池与本地物种预测 + 未来 48h 气候与天气预报
 * ========================================================================== */
(function (global) {
  'use strict';

  const HASH_SEED = [24348, 41597, 15337, 49222];

  function hashRoll(str) {
    let ye = 1779033703 ^ ((HASH_SEED[0] << 16) | HASH_SEED[1]);
    let la = 3144134277 ^ ((HASH_SEED[2] << 16) | HASH_SEED[3]);
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      ye = Math.imul(ye ^ ch, 2654435761);
      la = Math.imul(la ^ ch, 1597334677);
    }
    ye = Math.imul(ye ^ (ye >>> 16), 2246822507) ^ Math.imul(la ^ (la >>> 13), 3266489909);
    la = Math.imul(la ^ (la >>> 16), 2246822507) ^ Math.imul(ye ^ (ye >>> 13), 3266489909);
    return (4294967296 * (2097151 & la) + (ye >>> 0)) / 9007199254740992;
  }

  function trainerSeed(save) {
    return `${save?.trainer?.since ?? ''}:${save?.trainer?.id ?? ''}`;
  }

  function fixedRoll(save, kind, idx, sub = 0) {
    return hashRoll(`${trainerSeed(save)}|${kind}|${idx}|${sub}`);
  }

  function weatherHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    }
    h ^= h >>> 16;
    h = Math.imul(h, 2246822507);
    h ^= h >>> 13;
    h = Math.imul(h, 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  const WEATHER_SLOT_MS = 3600000;
  function megaRaidWeatherActive(key, slot, eventRate = 0.075) {
    const hit = (s) => weatherHash(`mraid:${key}|${s}`) < eventRate;
    let z = 0;
    while (z < 16 && hit(slot - z)) z++;
    return z % 2 === 1;
  }

  // v0.6.252 实机常数
  const SHINY_FIRST = 0.1;
  const DROP_PITY = { STEP: 0.005, FROM: { 0.01: 100, 0.015: 75, 0.03: 50 } };
  const SPOT_RATE = 0.01;
  const SPOT_GAP = 15;
  const SPOT_PITY = { FROM: 35, STEP: 0.005 };
  const MEGA_CHAPTER_GEM_RATE = 0.03;
  const MEGA_CHAPTER_SHINY_RATE = 0.1;
  const MEGA_CHAPTER_EVENT_RATE = 0.075;
  const MEGA_CHAPTER_PITY = { FROM: 30, STEP: 0.005, SHINY_FROM: 10, SHINY_STEP: 0.01 };
  const GEODE_UP = [0.1, 0.06, 0.03];
  const GEODE_MEGA_STONES = { KEYS: ['aerodactylite', 'steelixite', 'sablenite'], RATE: 0.1, PITY: { FROM: 10, STEP: 0.025 } };
  const BASE_SHINY_RATE = 1 / 2048;

  const PENSION_LAYS = { 490: 489, 489: 489 };
  const SPIKY_PICHU = { egg: 172, form: 17201, parents: [25, 26], rate: 0.01 };
  const TOWER_NO_EGG = new Set([137, 442, 479, 47901, 47902, 47903, 47904, 47905, 556, 707]);

  // 口味（彩虹能量方块 mystery-candy）1:1 实机常数（对齐 a.TASTES）
  const TASTE_ORDER = ['atk', 'def', 'spa', 'spd', 'spe'];
  const TASTE_META = {
    atk: { stat: '攻击', flavor: '辣味', item: '红方块', color: '#ff5a4e' },
    def: { stat: '防御', flavor: '酸味', item: '黄方块', color: '#ffd23f' },
    spa: { stat: '特攻', flavor: '涩味', item: '蓝方块', color: '#4ea3ff' },
    spd: { stat: '特防', flavor: '苦味', item: '绿方块', color: '#4fd16b' },
    spe: { stat: '速度', flavor: '甜味', item: '粉方块', color: '#ff8ad1' },
  };
  const TASTE_NATURE_ZH = {
    atk: { def: '怕寂寞', spa: '固执', spd: '顽皮', spe: '勇敢' },
    def: { atk: '大胆', spa: '淘气', spd: '乐天', spe: '悠闲' },
    spa: { atk: '内敛', def: '慢吞吞', spd: '马虎', spe: '冷静' },
    spd: { atk: '温和', def: '温顺', spa: '慎重', spe: '自大' },
    spe: { atk: '胆小', def: '急躁', spa: '爽朗', spd: '天真' },
  };

  const UNDER_STEP_MS = 2800;
  const UNDER_GUARD_EVERY = 10;
  const UNDER_LOOT_MULT = 1.2;
  const UNDER_START_BONUS = { 50: 1.05, 75: 1.1, 100: 1.15, 150: 1.3 };
  const UNDER_THEMES = [
    { key: 'flooded', name: '水淹', types: ['water', 'grass', 'electric'] },
    { key: 'volcanic', name: '火山', types: ['fire', 'rock', 'ground'] },
    { key: 'crystal', name: '水晶', types: ['ice', 'psychic', 'steel'] },
    { key: 'dark', name: '幽暗', types: ['ghost', 'dark', 'poison'] },
    { key: 'ancient', name: '远古', types: ['dragon', 'fighting', 'fairy'] },
    { key: 'galleries', name: '坑道', types: ['normal', 'bug', 'flying'] },
    { key: 'lush', name: '繁茂', types: ['grass', 'bug', 'fairy'] },
    { key: 'industrial', name: '工业', types: ['electric', 'steel', 'poison'] },
    { key: 'frozen', name: '冰封', types: ['ice', 'water', 'flying'] },
    { key: 'ossuary', name: '骸骨', types: ['ghost', 'ground', 'rock'] },
    { key: 'hideout', name: '巢穴', types: ['fighting', 'dark', 'normal'] },
    { key: 'meteor', name: '陨石', types: ['dragon', 'fire', 'psychic'] },
  ];
  const UNDER_THEME_MAP = Object.fromEntries(UNDER_THEMES.map((t) => [t.key, t]));

  function getUnderThemes() {
    const dynamic = global.PC_GAME_DATA?.underground?.THEMES;
    if (Array.isArray(dynamic) && dynamic.length) {
      return dynamic.map((t) => ({
        key: t.key,
        name: t.name || UNDER_THEME_MAP[t.key]?.name || t.key,
        types: Array.isArray(t.types) ? t.types : (UNDER_THEME_MAP[t.key]?.types || []),
      }));
    }
    return UNDER_THEMES;
  }

  function getUnderThemeByKey(key) {
    const list = getUnderThemes();
    return list.find((t) => t.key === key) || UNDER_THEME_MAP[key] || { key: key || 'flooded', name: key || '未知主题', types: [] };
  }

  const UNDER_LOOT_DEF = {
    BANDS: [1, 25, 50, 75, 100, 150, 200],
    MONEY: [150, 300, 450, 600, 800, 1000, 1000],
    FIGHT: [100, 150, 200, 250, 300, 350, 350],
    SHARDS: [1, 1, 1, 1, 2, 2, 2],
    GUARD_SHARDS: [1, 1, 1, 1, 2, 3, 3],
    GUARD_MULT: 3,
    WALL_ROLLS: 2,
    GUARD_ROLLS: 2,
    PLATE_THEME: 4,
    ITEMS: [
      { id: 'money', kind: 'money', w: [800, 765, 730, 709.5, 653, 617, 617] },
      { id: 'shards', kind: 'shards', w: [20, 20, 20, 20, 20, 20, 20] },
      { id: 'rare-candy', kind: 'item', guard: true, w: [2, 2, 6, 6, 12, 12, 12] },
      { id: 'exp-candy-s', kind: 'item', guard: true, w: [30, 15, 5, 0, 0, 0, 0] },
      { id: 'exp-candy-m', kind: 'item', guard: true, w: [0, 15, 15, 10, 5, 0, 0] },
      { id: 'exp-candy-xl', kind: 'item', guard: true, w: [0, 0, 10, 15, 15, 15, 15] },
      { id: 'exp-candy-big', kind: 'item', guard: true, w: [0, 0, 0, 0, 10, 15, 15] },
      { id: 'stone', kind: 'item', of: ['fire-stone', 'water-stone', 'thunder-stone', 'leaf-stone', 'moon-stone'], guard: true, w: [3, 3, 1.5, 1.5, 0.5, 0.5, 0.5] },
      { id: 'stone2', kind: 'item', of: ['sun-stone', 'shiny-stone', 'dusk-stone', 'dawn-stone', 'ice-stone'], guard: true, w: [0, 2, 2, 2, 0.7, 0.7, 0.7] },
      { id: 'evo-item', kind: 'item', of: ['kings-rock', 'metal-coat', 'dragon-scale', 'prism-scale', 'deep-sea-tooth', 'deep-sea-scale'], guard: true, w: [0, 0, 0.25, 0.75, 1, 1, 1] },
      { id: 'evo-item-sinnoh', kind: 'item', of: ['oval-stone', 'protector', 'electirizer', 'magmarizer', 'reaper-cloth', 'razor-claw', 'razor-fang'], guard: true, w: [0, 0.3, 1.4, 2.6, 3, 3, 3] },
      { id: 'berry', kind: 'item', of: ['cheri-berry', 'pinap-berry', 'lansat-berry'], guard: true, w: [8, 8, 8, 4, 4, 2, 2] },
      { id: 'berry2', kind: 'item', of: ['golden-razz-berry', 'nanab-berry', 'enigma-berry', 'bluk-berry'], guard: true, w: [0, 5, 10, 10, 20, 20, 20] },
      { id: 'starf-berry', kind: 'item', guard: true, w: [0, 0, 0, 0.75, 3, 4.5, 4.5] },
      { id: 'geode0', kind: 'geode', tier: 0, guard: true, w: [3.2, 2.8, 2, 2, 1, 1, 1] },
      { id: 'geode1', kind: 'geode', tier: 1, guard: true, w: [0.6, 2, 2.8, 3.2, 2.8, 2.8, 2.8] },
      { id: 'geode2', kind: 'geode', tier: 2, guard: true, w: [0, 0, 1, 1.6, 2.8, 3.4, 3.4] },
      { id: 'geode3', kind: 'geode', tier: 3, guard: true, w: [0, 0, 0, 0, 0.9, 2.4, 2.4] },
      { id: 'geode4', kind: 'geode', tier: 4, guard: true, w: [0, 0, 0, 0, 0, 0.1, 0.3] },
      { id: 'fossil', kind: 'fossil', guard: true, w: [0, 0, 0, 2, 3, 4, 4] },
      { id: 'plate', kind: 'plate', guard: true, w: [0, 0.15, 0.6, 0.6, 1.2, 1.2, 1.2] },
    ],
    PLATES: ['fire', 'water', 'grass', 'electric', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'],
    FOSSILS: {
      kanto: [[138, 30], [140, 30], [142, 30]],
      hoenn: [[345, 38], [347, 38]],
      sinnoh: [[408, 15], [410, 15]],
      unova: [[564, 25], [566, 25]],
      kalos: [[696, 26], [698, 26]],
    },
    FOSSIL_AFTER: ['unova', 'kalos'],
  };

  // 赌场老虎机 1:1 滚轮 & 赔率表
  const SLOT_REELS = [
    'seven berry psy koki pika bar magneti berry psy koki seven pika magneti berry koki psy bar pika magneti berry',
    'bar psy seven koki berry magneti pika koki psy bar berry magneti seven pika koki psy berry magneti pika koki',
    'koki seven psy berry magneti pika bar koki psy berry magneti psy pika koki bar berry magneti psy pika koki',
  ].map((s) => s.split(' '));
  const SLOT_LEN = SLOT_REELS[0].length;
  const SLOT_PAY = { seven: 220, bar: 66, pika: 15, magneti: 12, psy: 10, koki: 8, berry: 6 };
  const SLOT_SYM_ZH = { seven: '7️⃣777', bar: '🎰BAR', pika: '⚡皮卡丘', magneti: '🧲小磁怪', psy: '🦆可达鸭', koki: '🐚大舌贝', berry: '🍓树果' };
  const SLOT_LINES = [
    { id: 1, rows: [1, 1, 1] },
    { id: 2, rows: [0, 0, 0] },
    { id: 3, rows: [2, 2, 2] },
    { id: 4, rows: [0, 1, 2] },
    { id: 5, rows: [2, 1, 0] },
  ];
  const SLOT_LINE_COUNTS = { 1: 1, 2: 3, 3: 5 };

  // 赌场弹珠机神秘孔 1:1 权重表
  const MYS_TABLE = [
    ['exp-candy-s', 19], ['berry-oran', 17], ['berry-pecha', 9], ['cheri-berry', 8.5],
    ['exp-candy-m', 10], ['pinap-berry', 5], ['lansat-berry', 5], ['berry-sitrus', 5],
    ['stone', 4], ['golden-razz-berry', 3], ['nanab-berry', 3], ['enigma-berry', 3], ['rowap-berry', 3],
    ['rare-candy', 1], ['exp-candy-xl', 0.5], ['starf-berry', 1.5], ['belue-berry', 2.5],
  ];
  const MYS_STONES_ORDER = [
    { id: 'fire-stone', region: null }, { id: 'water-stone', region: null },
    { id: 'thunder-stone', region: null }, { id: 'leaf-stone', region: null },
    { id: 'moon-stone', region: null }, { id: 'sun-stone', region: 'johto' },
    { id: 'shiny-stone', region: 'sinnoh' }, { id: 'dusk-stone', region: 'sinnoh' },
    { id: 'dawn-stone', region: 'sinnoh' }, { id: 'ice-stone', region: 'sinnoh' },
  ];

  // 全图气候天气常数（1:1 对齐 a.CONFIG.WEATHER）
  const WEATHER_CHANCE = 0.54;
  const CLIMATES_DEF = [
    { key: 'prairie', name: '草原', weights: { rain: 2, sun: 2, storm: 0.5 } },
    { key: 'forest', name: '森林', weights: { rain: 3, sun: 1, storm: 0.5 } },
    { key: 'lake', name: '湖泊/码头', weights: { rain: 3, sun: 1, storm: 1 } },
    { key: 'beach', name: '海滩', weights: { sun: 3, rain: 1, storm: 0.5 } },
    { key: 'mountain', name: '山岳', weights: { rain: 2, sun: 1, snow: 1, storm: 0.5 } },
    { key: 'town', name: '城镇', weights: { rain: 2, sun: 1 } },
  ];

  const TYPE_ZH = {
    normal: '一般', fire: '火', water: '水', grass: '草', electric: '电', ice: '冰',
    fighting: '格斗', poison: '毒', ground: '地面', flying: '飞行', psychic: '超能力',
    bug: '虫', rock: '岩石', ghost: '幽灵', dragon: '龙', dark: '恶', steel: '钢', fairy: '妖精',
  };
  const TIER_ZH = ['普通', '罕见', '稀有', '传说', '至尊'];
  const WEATHER_ZH = {
    day: '白天', night: '夜晚', rain: '🌧️雨天', storm: '⛈️暴风雨',
    sun: '🔆晴天', snow: '❄️下雪', blizzard: '🌨️暴风雪', gale: '🌬️强风', fog: '🌫️浓雾',
  };

  const GEM_NAMES_ZH = {
    venusaurite: '妙蛙花进化石', 'charizardite-x': '喷火龙进化石X', 'charizardite-y': '喷火龙进化石Y',
    blastoisinite: '水箭龟进化石', beedrillite: '大针蜂进化石', pidgeotite: '大比鸟进化石',
    alakazite: '胡地进化石', slowbronite: '呆壳兽进化石', gengarite: '耿鬼进化石',
    kangaskhanite: '袋兽进化石', pinsirite: '凯罗斯进化石', gyaradosite: '暴鲤龙进化石',
    aerodactylite: '化石翼龙进化石', ampharosite: '电龙进化石', steelixite: '大钢蛇进化石',
    scizorite: '巨钳螳螂进化石', heracronite: '赫拉克罗斯进化石', houndoominite: '黑鲁加进化石',
    tyranitarite: '班基拉斯进化石', sceptilite: '蜥蜴王进化石', blazikenite: '火焰鸡进化石',
    swampertite: '巨沼怪进化石', gardevoirite: '沙奈朵进化石', sablenite: '勾魂眼进化石',
    mawilite: '大嘴娃进化石', aggronite: '波士可多拉进化石', medichamite: '恰雷姆进化石',
    manectite: '雷电兽进化石', sharpedonite: '巨牙鲨进化石', cameruptite: '喷火驼进化石',
    altarianite: '七夕青鸟进化石', banettite: '诅咒娃娃进化石', absolite: '阿勃梭鲁进化石',
    glalitite: '冰鬼护进化石', salamencite: '暴飞龙进化石', metagrossite: '巨金怪进化石',
    lopunnite: '长耳兔进化石', garchompite: '烈咬陆鲨进化石', lucarionite: '路卡利欧进化石',
    abomasite: '暴雪王进化石', galladite: '艾路雷朵进化石', audinite: '差不多娃娃进化石',
  };

  const MEGA_DROPS = [
    { gem: 'venusaurite', fam: [1, 2, 3], rate: 0.01, where: '关都 · 常青森林', when: null },
    { gem: ['charizardite-x', 'charizardite-y'], tag: 'charizardite', fam: [4, 5, 6], rate: 0.01, where: '关都 · 3号道路 / 9号道路', when: 'night' },
    { gem: 'blastoisinite', fam: [7, 8, 9], rate: 0.01, where: '关都 · 1号道路 / 华蓝桥', when: 'rain' },
    { gem: 'beedrillite', fam: [13, 14, 15], rate: 0.01, where: '关都 · 常青森林', when: 'day' },
    { gem: 'pinsirite', fam: [127], rate: 0.03, where: '城都 · 自然公园 / 狩猎地带', when: 'day' },
    { gem: 'scizorite', fam: [123, 212], rate: 0.03, where: '城都 · 自然公园', when: 'day' },
    { gem: 'heracronite', fam: [214], rate: 0.03, where: '城都 · 42号道路（推荐）/ 33号道路', when: 'day' },
    { gem: 'houndoominite', fam: [228, 229], rate: 0.015, where: '任意地图击败野生戴鲁比/黑鲁加', when: 'night' },
    { gem: 'tyranitarite', fam: [246, 247, 248], rate: 0.03, where: '任意地图击败野生幼基拉斯系', when: null },
    { gem: 'sceptilite', fam: [252, 253, 254], rate: 0.01, where: '丰缘 · 101号道路 / 119号道路', when: null },
    { gem: 'blazikenite', fam: [255, 256, 257], rate: 0.01, where: '丰缘 · 102-103号道路', when: 'night' },
    { gem: 'swampertite', fam: [258, 259, 260], rate: 0.01, where: '丰缘 · 104号道路', when: 'rain' },
    { gem: 'mawilite', fam: [303], rate: 0.03, where: '任意地图击败野生大嘴娃', when: null },
    { gem: 'aggronite', fam: [304, 305, 306], rate: 0.01, where: '丰缘 · 石之洞窟', when: null },
    { gem: 'lopunnite', fam: [427, 428], rate: 0.01, where: '神奥 · 互动广场 / 花苑镇花田', when: null },
  ];

  const MEGA_SPOTS = [
    { gem: 'gengarite', where: '关都 · 宝可梦塔', team: '耿鬼', when: null },
    { gem: 'ampharosite', where: '城都 · 浅葱灯塔', team: '电龙', when: null },
    { gem: 'medichamite', where: '丰缘 · 送神火山顶', team: '恰雷姆', when: 'fog' },
    { gem: 'cameruptite', where: '丰缘 · 112号道路', team: '喷火驼', when: 'sun' },
    { gem: 'banettite', where: '丰缘 · 送神火山顶', team: '诅咒娃娃', when: 'night' },
    { gem: 'galladite', where: '神奥 · 209号道路（铺石徽章第1步）', team: '艾路雷朵 + 沙奈朵', when: null },
  ];

  const MEGA_CHAPTERS = [
    { key: 'slowbronite', name: '呆壳兽进化石', where: '关都 · 粉红徽章 · 12-13号道路', when: 'rain' },
    { key: 'gyaradosite', name: '暴鲤龙进化石', where: '城都 · 愤怒之湖 · 愤怒之湖', when: 'storm' },
    { key: 'absolite', name: '阿勃梭鲁进化石', where: '丰缘 · 白羽徽章 · 120号道路', when: 'storm' },
    { key: 'abomasite', name: '暴雪王进化石', where: '神奥 · 冰河徽章 · 216/217号道路', when: 'blizzard' },
    { key: 'pidgeotite', name: '大比鸟进化石', where: '关都 · 灰色徽章 · 1/2号道路', when: 'gale' },
    { key: 'manectite', name: '雷电兽进化石', where: '丰缘 · 电力徽章 · 110号道路', when: 'storm' },
    { key: 'altarianite', name: '七夕青鸟进化石', where: '丰缘 · 烟囱山 · 114号道路', when: 'gale' },
    { key: 'glalitite', name: '冰鬼护进化石', where: '丰缘 · 送神火山 · 送神火山顶', when: 'snow' },
    { key: 'sharpedonite', name: '巨牙鲨进化石', where: '丰缘 · 心灵徽章 · 124号道路', when: 'rain' },
    { key: 'lucarionite', name: '路卡利欧进化石', where: '卡洛斯 · 植物徽章 · 精通之塔（可尔妮）', when: null, shiny: true, gemRate: 1 },
  ];

  const PUSH_SKY_DEF = {
    every: 50,
    kinds: { gem: 0.55, stone: 0.3, evo: 0.15 },
    gemTiers: [0.6, 0.28, 0.1, 0.02],
    gemTypes: ['normal', 'fire', 'water', 'grass', 'electric', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'],
    evoItems: ['kings-rock', 'metal-coat', 'dragon-scale', 'prism-scale', 'deep-sea-tooth', 'deep-sea-scale'],
    stones: ['fire-stone', 'water-stone', 'thunder-stone', 'leaf-stone', 'moon-stone', 'sun-stone', 'shiny-stone', 'dusk-stone', 'dawn-stone', 'ice-stone'],
  };

  const ITEM_ZH = {
    'kings-rock': '王者之证', 'metal-coat': '金属膜', 'dragon-scale': '龙之鳞片',
    'prism-scale': '美丽鳞片', 'deep-sea-tooth': '深海之牙', 'deep-sea-scale': '深海之鳞',
    'oval-stone': '浑圆之石', protector: '护具', electirizer: '电力增幅器',
    magmarizer: '熔岩增幅器', 'reaper-cloth': '灵界之布', 'razor-claw': '锐利之爪', 'razor-fang': '锐利之牙',
    'fire-stone': '火之石', 'water-stone': '水之石', 'thunder-stone': '雷之石',
    'leaf-stone': '叶之石', 'moon-stone': '月之石', 'sun-stone': '日之石',
    'shiny-stone': '光之石', 'dusk-stone': '暗之石', 'dawn-stone': '觉醒之石', 'ice-stone': '冰之石',
    'rare-candy': '神奇糖果', 'exp-candy-s': '经验糖果S', 'exp-candy-m': '经验糖果M',
    'exp-candy-xl': '经验糖果XL', 'exp-candy-big': '经验糖果BIG',
    'berry-oran': '橙橙果', 'berry-pecha': '桃桃果', 'berry-sitrus': '文柚果',
    'cheri-berry': '樱子果', 'pinap-berry': '凰梨果', 'lansat-berry': '兰萨果',
    'golden-razz-berry': '金色蔓莓果', 'nanab-berry': '蕉香果', 'enigma-berry': '谜芝果',
    'bluk-berry': '墨莓果', 'rowap-berry': '雾莲果', 'starf-berry': '星桃果', 'belue-berry': '靛莓果(闪光果)',
  };

  function itemNameZh(id) {
    return ITEM_ZH[id] || GEM_NAMES_ZH[id] || id;
  }

  function monNameZh(id) {
    const gd = global.PC_GAME_DATA || {};
    return gd.pokedex?.[String(id)]?.name || gd.zhNames?.[String(id)] || gd.dex?.[String(id)]?.nameZh || gd.dex?.[String(id)]?.name || `#${id}`;
  }

  // 构建进化父映射，用于推算亲代生出的基础蛋种（Zr(id)）
  let _evoParentCache = null;
  function getEvoParentMap() {
    if (_evoParentCache) return _evoParentCache;
    const gd = global.PC_GAME_DATA || {};
    const parent = new Map();
    for (const [fromStr, list] of Object.entries(gd.evolutions || {})) {
      const from = Number(fromStr);
      if (!Array.isArray(list)) continue;
      for (const e of list) {
        const to = Number(e?.to);
        if (Number.isFinite(to) && to !== from && !parent.has(to)) {
          parent.set(to, from);
        }
      }
    }
    _evoParentCache = parent;
    return parent;
  }

  function baseSpeciesId(id) {
    const gd = global.PC_GAME_DATA || {};
    const p = gd.pokedex?.[String(id)];
    return p?.base ?? Number(id);
  }

  function eggSpeciesOfParent(monId) {
    const id = Number(monId);
    if (PENSION_LAYS[id] != null) return PENSION_LAYS[id];
    const base = baseSpeciesId(id);
    if (PENSION_LAYS[base] != null) return PENSION_LAYS[base];
    const parentMap = getEvoParentMap();
    let cur = base;
    const seen = new Set();
    while (parentMap.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = parentMap.get(cur);
    }
    return cur;
  }

  function megaFound(save, key, shiny) {
    const bucket = shiny ? save?.mega?.s : save?.mega?.g;
    const v = bucket?.[key];
    if (Array.isArray(v)) return (v[0] || 0) + (v[1] || 0) > 0;
    return (v || 0) > 0;
  }

  const REGION_CHAMP_BADGE = {
    kanto: 'Maître',
    johto: 'Maître Johto',
    hoenn: 'Maître Hoenn',
    sinnoh: 'Maître Sinnoh',
    unova: 'Maître Unys',
    kalos: 'Maître Kalos',
  };

  function getDoneRegionKeys(save) {
    const gd = global.PC_GAME_DATA || {};
    const regions = Array.isArray(gd.regions) ? gd.regions : [];
    const badges = new Set(save?.adv?.badges || []);
    const done = new Set();
    for (const r of regions) {
      if (!r?.key) continue;
      const champ = r.champBadge || REGION_CHAMP_BADGE[r.key];
      if (champ && badges.has(champ)) done.add(r.key);
    }
    return done;
  }

  function getUnlockedRegionKeys(save) {
    const gd = global.PC_GAME_DATA || {};
    const regions = Array.isArray(gd.regions) ? gd.regions : [];
    const done = getDoneRegionKeys(save);
    const unlocked = new Set(['kanto']);
    const order = regions.map((r) => r.key).filter(Boolean);
    for (let i = 0; i < order.length; i++) {
      if (done.has(order[i])) {
        unlocked.add(order[i]);
        if (order[i + 1]) unlocked.add(order[i + 1]);
      }
    }
    // 兼顾已拥有该地区图鉴/徽章的兜底判断
    if (save?.adv?.region) unlocked.add(save.adv.region);
    return unlocked;
  }

  function isRegionDexComplete(save, regKey) {
    const gd = global.PC_GAME_DATA || {};
    const reg = (gd.regions || []).find((r) => r.key === regKey);
    if (!reg || !Array.isArray(reg.shinyDexIds) || !reg.shinyDexIds.length) return false;
    const dex = save?.dex || {};
    for (const id of reg.shinyDexIds) {
      if (!dex[id]) return false;
    }
    return true;
  }

  function buildGeodePools(save) {
    const gd = global.PC_GAME_DATA || {};
    const dex = gd.pokedex || gd.dex || {};
    const pools = [new Set(), new Set(), new Set(), new Set(), new Set()];
    const doneKeys = getDoneRegionKeys(save);
    const useRegionFilter = doneKeys.size > 0;

    const baseIds = Object.keys(dex)
      .map(Number)
      .filter((id) => Number.isFinite(id) && id >= 1 && id <= 721)
      .sort((a, b) => a - b);

    for (const id of baseIds) {
      const mon = dex[id];
      if (!mon || !Array.isArray(mon.types)) continue;
      if (useRegionFilter && mon.region && !doneKeys.has(mon.region)) continue;
      let tier = Number.isInteger(mon.tier) ? mon.tier : (mon.legend || mon.legendary || mon.mythical ? 3 : 0);
      if (tier < 0 || tier > 3) continue;
      for (const tp of mon.types) pools[tier].add(`${tp}:${tier}`);
    }

    const addOwnedArceus = (monId) => {
      const sp = dex[monId];
      if (sp && sp.single === 493 && sp.id !== 493 && Array.isArray(sp.types)) {
        for (const tp of sp.types) pools[3].add(`${tp}:3`);
      }
    };
    if (save?.fmt === 2 && Array.isArray(save?.mz?.m)) {
      for (const row of save.mz.m) {
        if (Array.isArray(row) && row[1] != null) addOwnedArceus(row[1]);
      }
    } else if (Array.isArray(save?.mons)) {
      for (const m of save.mons) addOwnedArceus(m?.id);
    }
    if (Array.isArray(save?.pension?.mons)) {
      for (const p of save.pension.mons) addOwnedArceus(p?.mon?.id);
    }
    if (Array.isArray(save?.under?.slots)) {
      for (const s of save.under.slots) {
        for (const m of s?.mons || []) addOwnedArceus(m?.id);
      }
    }

    const supremeIds = Object.keys(dex)
      .map(Number)
      .filter((id) => dex[id]?.mega && dex[id]?.legend)
      .sort((a, b) => a - b);
    for (const id of supremeIds) {
      for (const tp of dex[id].types || []) pools[4].add(`${tp}:4`);
    }
    if (!pools[4].size) {
      for (const tp of ['psychic', 'fighting', 'dragon', 'flying', 'water', 'ground', 'fire', 'rock', 'fairy']) pools[4].add(`${tp}:4`);
    }
    for (let t = 0; t <= 3; t++) {
      if (!pools[t].size) {
        for (const tp of PUSH_SKY_DEF.gemTypes) pools[t].add(`${tp}:${t}`);
      }
    }
    return pools.map((s) => [...s]);
  }

  function formatTsLocal(ms) {
    const d = new Date(ms);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}-${dd} ${hh}:${mi}`;
  }

  function formatHourLocal(ms) {
    const d = new Date(ms);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    return `${mm}-${dd} ${hh}:00`;
  }

  function formatDurationMs(ms) {
    if (ms <= 0) return '已完成';
    const totalSec = Math.ceil(ms / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
    if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
    return `${s}s`;
  }

  // ---- 地下出征进行中实时解码（1:1 对齐 a.Underground.Ha & Ae）----
  function decodeActiveUndergroundRuns(save, nowMs) {
    const slots = Array.isArray(save?.under?.slots) ? save.under.slots : [];
    const fossilNStart = Math.max(0, Math.floor(+(save?.fossilN ?? 0)));
    let fossilCursor = 0;

    return slots.map((slot, idx) => {
      const res = slot.res || {};
      const atArr = Array.isArray(res.at) ? res.at : [];
      const lootArr = Array.isArray(res.loot) ? res.loot : [];
      const finalFloors = Math.max(0, Math.floor(+res.floors || lootArr.length || 0));
      const startMs = +slot.start || 0;
      const endMs = +slot.end || 0;
      const recalledMs = slot.recalled != null ? +slot.recalled : null;
      const effNow = recalledMs ?? nowMs;
      const elapsedSteps = startMs > 0 ? (effNow - startMs) / UNDER_STEP_MS : 0;

      let curFloor = 0;
      while (curFloor < atArr.length && atArr[curFloor] <= elapsedSteps) curFloor++;
      const done = recalledMs != null || (endMs > 0 && nowMs >= endMs);
      if (done && recalledMs == null) curFloor = finalFloors;
      const remainMs = done ? 0 : Math.max(0, endMs - nowMs);

      const totals = { money: 0, shards: 0, items: {}, geodes: [0, 0, 0, 0, 0], plates: [], fossils: [] };
      const curTotals = { money: 0, shards: 0, geodes: [0, 0, 0, 0, 0], plates: 0, fossils: 0 };
      const highlights = [];

      const effectiveEnd = recalledMs != null ? curFloor : finalFloors;
      for (let fIdx = 0; fIdx < Math.min(lootArr.length, effectiveEnd); fIdx++) {
        const floorNum = fIdx + 1;
        const arr = Array.isArray(lootArr[fIdx]) ? lootArr[fIdx] : [];
        const reached = floorNum <= curFloor;
        const notable = [];
        for (const e of arr) {
          if (!e || typeof e !== 'object') continue;
          if (e.k === 'money') {
            totals.money += e.n || 0;
            if (reached) curTotals.money += e.n || 0;
          } else if (e.k === 'shards') {
            totals.shards += e.n || 0;
            if (reached) curTotals.shards += e.n || 0;
          } else if (e.k === 'item') {
            totals.items[e.id] = (totals.items[e.id] || 0) + 1;
            if (['rare-candy', 'exp-candy-big', 'starf-berry', 'belue-berry', 'enigma-berry'].includes(e.id) || e.id.endsWith('-stone')) {
              notable.push(itemNameZh(e.id));
            }
          } else if (e.k === 'geode') {
            const t = Math.max(0, Math.min(4, +e.t || 0));
            totals.geodes[t]++;
            if (reached) curTotals.geodes[t]++;
            if (t >= 3) notable.push(`${TIER_ZH[t]}晶洞`);
          } else if (e.k === 'plate') {
            totals.plates.push({ floor: floorNum, type: e.type, typeZh: TYPE_ZH[e.type] || e.type, geodeTier: e.t ?? 0 });
            if (reached) curTotals.plates++;
            notable.push(`🏛️${TYPE_ZH[e.type] || e.type}石板`);
          } else if (e.k === 'fossil') {
            const fRollIdx = fossilNStart + fossilCursor++;
            const fRoll = fixedRoll(save, 'fossil', fRollIdx, 0);
            const regComplete = isRegionDexComplete(save, e.reg);
            const rate = BASE_SHINY_RATE * (regComplete ? 2 : 1);
            const shinyBase = fRoll < BASE_SHINY_RATE;
            const shiny2x = fRoll < BASE_SHINY_RATE * 2;
            const shinyActual = fRoll < rate;
            const fObj = {
              floor: floorNum,
              id: e.id,
              name: monNameZh(e.id),
              lv: e.lv,
              reg: e.reg,
              rollIndex: fRollIdx,
              shinyActual,
              shinyBase,
              shiny2x,
              regComplete,
            };
            totals.fossils.push(fObj);
            if (reached) curTotals.fossils++;
            notable.push(`🦴${fObj.name}${shinyActual ? '✨必闪!' : (shiny2x ? '(满图鉴闪!)' : '')}`);
          }
        }
        if (notable.length) {
          highlights.push({ floor: floorNum, reached, labels: notable });
        }
      }

      const teamDetails = (Array.isArray(slot.mons) ? slot.mons : []).map((m) => ({
        id: m.id,
        name: monNameZh(m.id),
        lv: m.level || 100,
        rank: m.rank || 0,
        shiny: !!m.shiny,
        lent: !!m.lent,
        lentName: m.lent?.name ? String(m.lent.name).split('#')[0] : '',
      }));
      const teamNames = teamDetails.map((m) => `${m.lent ? '🤝' : ''}${m.shiny ? '✦' : ''}${m.name}`);
      const fbPct = slot.fb > 0 ? Math.round(+slot.fb * 100) : 0;
      const themeObj = getUnderThemeByKey(slot.theme);

      return {
        index: idx + 1,
        id: slot.id,
        themeKey: themeObj.key,
        themeName: themeObj.name,
        from: slot.from || 1,
        start: startMs,
        end: endMs,
        recalledAt: recalledMs,
        curFloor,
        finalFloors: effectiveEnd,
        done,
        recalled: recalledMs != null,
        remainMs,
        remainStr: formatDurationMs(remainMs),
        endTimeStr: endMs ? formatTsLocal(endMs) : '',
        teamNames,
        teamDetails,
        fbPct,
        totals,
        curTotals,
        highlights,
      };
    });
  }

  // ---- 本地种子未来地下出征逐层预测（1:1 复刻 Ye(Ba, vt, jt, Ft)）----
  function predictUndergroundLocalRun(save, themeKey = 'flooded', startFloor = 1, maxFloor = 250) {
    if (!save || typeof save !== 'object') return null;
    const gd = global.PC_GAME_DATA || {};
    const theme = getUnderThemeByKey(themeKey) || getUnderThemes()[0];
    const runN = Number.isInteger(save?.under?.n) && save.under.n >= 0 ? save.under.n : 0;
    const unlockedRegs = getUnlockedRegionKeys(save);
    const hasMegaOpen = !!save?.mega && (Object.keys(save.mega.g || {}).length > 0 || Object.keys(save.mega.s || {}).length > 0 || (save.adv?.badges || []).some((b) => /Kalos/i.test(b)));
    const hasWorldBoss = !!(save?.wb?.live || save?.seen?.[493] || save?.dex?.[493] || Object.keys(save?.under?.plates || {}).length > 0);

    // 可用物品池（复刻 Va()）
    const itemAllowed = (itemId) => {
      if (itemId.endsWith('-stone') && !/^(fire|water|thunder|leaf|moon)-/.test(itemId)) {
        return unlockedRegs.has(itemId === 'sun-stone' ? 'johto' : 'sinnoh');
      }
      return true;
    };
    const fossilsPool = [];
    for (const [reg, list] of Object.entries(UNDER_LOOT_DEF.FOSSILS)) {
      if (!unlockedRegs.has(reg)) continue;
      for (const [id, lv] of list) {
        if (UNDER_LOOT_DEF.FOSSIL_AFTER.includes(reg)) {
          const fam = gd.pokedex?.[String(id)] ? [id] : [id];
          if (!fam.some((fid) => save?.dex?.[fid])) continue;
        }
        fossilsPool.push({ id, lv, reg });
      }
    }
    const itemsPool = UNDER_LOOT_DEF.ITEMS
      .map((it) => ({
        ...it,
        of: it.kind === 'item' ? (it.of || [it.id]).filter(itemAllowed) : it.kind === 'fossil' ? fossilsPool : null,
      }))
      .filter((it) => (!it.of || it.of.length) && (it.kind !== 'plate' || hasWorldBoss));

    // 未拥有的石板（复刻 va()）
    const inFlightPlates = new Set(
      (save?.under?.slots || []).flatMap((s) => (s.res?.loot || []).flat()).filter((e) => e?.k === 'plate').map((e) => e.type)
    );
    const ownedPlateMons = new Set();
    for (const m of save?.mons || []) {
      const sp = gd.pokedex?.[String(m?.id)];
      if (sp && sp.single === 493 && sp.id !== 493 && Array.isArray(sp.types)) {
        for (const tp of sp.types) ownedPlateMons.add(tp);
      }
    }
    const remPlates = UNDER_LOOT_DEF.PLATES.filter((tp) => !save?.under?.plates?.[tp] && !ownedPlateMons.has(tp) && !inFlightPlates.has(tp));

    const bandOf = (f) => {
      let b = 0;
      UNDER_LOOT_DEF.BANDS.forEach((v, i) => { if (f >= v) b = i; });
      return b;
    };

    const mult = (+UNDER_START_BONUS[startFloor] || 1) * UNDER_LOOT_MULT;
    const totals = { money: 0, shards: 0, items: {}, geodes: [0, 0, 0, 0, 0], plates: [], fossils: [] };
    const highlights = [];
    const safeMax = Math.max(startFloor, Math.min(1000, Math.floor(maxFloor || 250)));

    for (let floor = 1; floor <= safeMax; floor++) {
      if (floor < startFloor) continue;
      let sub = 0;
      const rng = () => fixedRoll(save, 'under', `${runN}:${floor}`, sub++);
      const pickW = (arr, wFn) => {
        const sum = arr.reduce((acc, x) => acc + wFn(x), 0);
        let r = rng() * sum;
        for (const x of arr) {
          r -= wFn(x);
          if (r < 0) return x;
        }
        return arr[arr.length - 1];
      };
      const rollInt = (base) => {
        const v = base * mult;
        return Math.floor(v) + (rng() < v % 1 ? 1 : 0);
      };
      const rollOne = (band, isGuard) => {
        const cand = itemsPool.filter((it) => it.w[band] > 0 && (!isGuard || it.guard) && (it.tier !== 4 || hasMegaOpen));
        if (!cand.length) return null;
        const chosen = pickW(cand, (it) => it.w[band]);
        const gMult = isGuard ? UNDER_LOOT_DEF.GUARD_MULT : 1;
        if (chosen.kind === 'money') return { k: 'money', n: UNDER_LOOT_DEF.MONEY[band] * gMult };
        if (chosen.kind === 'shards') return { k: 'shards', n: UNDER_LOOT_DEF.SHARDS[band] * gMult };
        if (chosen.kind === 'item') return { k: 'item', id: chosen.of[Math.floor(rng() * chosen.of.length)] };
        if (chosen.kind === 'geode') return { k: 'geode', t: chosen.tier };
        if (chosen.kind === 'fossil') {
          const f = chosen.of[Math.floor(rng() * chosen.of.length)];
          return { k: 'fossil', id: f.id, lv: f.lv, reg: f.reg };
        }
        if (chosen.kind === 'plate') {
          if (!remPlates.length) return null;
          const pType = pickW(remPlates, (tp) => (theme.types.includes(tp) ? UNDER_LOOT_DEF.PLATE_THEME : 1));
          remPlates.splice(remPlates.indexOf(pType), 1);
          const geoCand = cand.filter((it) => it.kind === 'geode');
          const gTier = geoCand.length ? (pickW(geoCand, (it) => it.w[band])?.tier ?? 0) : 0;
          return { k: 'plate', type: pType, t: gTier };
        }
        return null;
      };

      const band = bandOf(floor);
      const floorDrops = [{ k: 'money', n: rollInt(UNDER_LOOT_DEF.FIGHT[band]) }];
      const doRolls = (isGuard, count) => {
        for (let i = 0; i < count; i++) {
          const reps = rng() < mult - 1 ? 2 : 1;
          for (let r = 0; r < reps; r++) {
            const d = rollOne(band, isGuard);
            if (d) floorDrops.push(isGuard ? { ...d, guard: true } : d);
          }
        }
      };
      doRolls(false, UNDER_LOOT_DEF.WALL_ROLLS);
      if (UNDER_GUARD_EVERY && floor % UNDER_GUARD_EVERY === 0) {
        floorDrops.push({ k: 'shards', n: rollInt(UNDER_LOOT_DEF.GUARD_SHARDS[band]), guard: true });
        doRolls(true, UNDER_LOOT_DEF.GUARD_ROLLS);
      }

      const notable = [];
      for (const e of floorDrops) {
        if (e.k === 'money') totals.money += e.n;
        else if (e.k === 'shards') totals.shards += e.n;
        else if (e.k === 'item') {
          totals.items[e.id] = (totals.items[e.id] || 0) + 1;
          if (['rare-candy', 'exp-candy-big', 'starf-berry'].includes(e.id)) notable.push(itemNameZh(e.id));
        } else if (e.k === 'geode') {
          totals.geodes[e.t]++;
          if (e.t >= 3) notable.push(`${TIER_ZH[e.t]}晶洞`);
        } else if (e.k === 'plate') {
          totals.plates.push({ floor, type: e.type, typeZh: TYPE_ZH[e.type] || e.type });
          notable.push(`🏛️${TYPE_ZH[e.type] || e.type}石板`);
        } else if (e.k === 'fossil') {
          totals.fossils.push({ floor, id: e.id, name: monNameZh(e.id), reg: e.reg });
          notable.push(`🦴${monNameZh(e.id)}`);
        }
      }
      if (notable.length) highlights.push({ floor, labels: notable });
    }

    return {
      runN,
      themeKey: theme.key,
      themeName: theme.name,
      startFloor,
      maxFloor: safeMax,
      mult,
      totals,
      highlights,
    };
  }

  // ---- 赌场预测（老虎机 + 弹珠机神秘孔 + 弹珠机空中球 + 推币机天降）----
  function evalSlotSpin(stops, lineCount) {
    const mod = (a, b) => ((a % b) + b) % b;
    const grid = stops.map((pos, col) => [0, 1, 2].map((r) => SLOT_REELS[col][mod(pos + r, SLOT_LEN)]));
    const wins = [];
    for (const line of SLOT_LINES.slice(0, lineCount)) {
      const syms = line.rows.map((r, c) => grid[c][r]);
      if (syms[0] === syms[1] && syms[1] === syms[2]) {
        wins.push({ line: line.id, sym: syms[0], n: 3, pay: SLOT_PAY[syms[0]] || 0 });
      } else if (syms[0] === 'berry' && syms[1] === 'berry') {
        wins.push({ line: line.id, sym: 'berry', n: 2, pay: 2 });
      } else if (syms[0] === 'koki' && syms[1] === 'koki') {
        wins.push({ line: line.id, sym: 'koki', n: 2, pay: 1 });
      }
    }
    const total = wins.reduce((s, w) => s + w.pay, 0);
    return { grid, wins, total };
  }

  function predictCasino(save) {
    const sq = save?.casino?.n?.sq && typeof save.casino.n.sq === 'object' ? save.casino.n.sq : {};
    const defaultKeys = ['1x3', '10x3', '50x3', '100x3', '250x3'];
    const allKeys = [...new Set([...Object.keys(sq), ...defaultKeys])];
    // 按倍率降序排列常用档位
    allKeys.sort((a, b) => {
      const [ma, la] = a.split('x').map(Number);
      const [mb, lb] = b.split('x').map(Number);
      return (mb || 0) - (ma || 0) || (lb || 0) - (la || 0);
    });

    const slots = allKeys.slice(0, 8).map((key) => {
      const [multStr, lvlStr] = key.split('x');
      const betMult = Math.max(1, Number(multStr) || 1);
      const betLvl = Math.max(1, Math.min(3, Number(lvlStr) || 3));
      const lineCount = SLOT_LINE_COUNTS[betLvl] || 5;
      const curIdx = Math.max(0, Math.floor(+(sq[key] || 0)));
      const upcomingWins = [];
      let next777 = null;
      let nextBar = null;
      let nextBig = null;

      for (let step = 0; step < 120; step++) {
        const idx = curIdx + step;
        const stops = [0, 1, 2].map((c) => Math.min(SLOT_LEN - 1, Math.floor(fixedRoll(save, 'slot', `${key}:${idx}`, c) * SLOT_LEN)));
        const res = evalSlotSpin(stops, lineCount);
        if (res.total > 0) {
          const bestWin = res.wins.slice().sort((a, b) => b.pay - a.pay)[0];
          const has7 = res.wins.some((w) => w.sym === 'seven' && w.n === 3);
          const hasBar = res.wins.some((w) => w.sym === 'bar' && w.n === 3);
          const isBig = res.total >= 15;
          if (has7 && !next777) next777 = { inSpins: step + 1, totalPay: res.total };
          if (hasBar && !nextBar) nextBar = { inSpins: step + 1, totalPay: res.total };
          if (isBig && !nextBig) nextBig = { inSpins: step + 1, totalPay: res.total, sym: bestWin.sym };
          if (step < 50 && upcomingWins.length < 18) {
            upcomingWins.push({
              inSpins: step + 1,
              idx,
              totalPay: res.total,
              has7,
              hasBar,
              isBig,
              summary: res.wins.map((w) => `${SLOT_SYM_ZH[w.sym] || w.sym}×${w.n}(+${w.pay})`).join(' + '),
            });
          }
        }
      }
      return { key, betMult, betLvl, lineCount, curIdx, next777, nextBar, nextBig, upcomingWins };
    });

    // 弹珠机神秘孔（fixedRoll("mys", Ra)）
    const unlockedRegs = getUnlockedRegionKeys(save);
    const shopStones = MYS_STONES_ORDER.filter((s) => !s.region || unlockedRegs.has(s.region)).map((s) => s.id);
    const mysCur = Math.max(0, Math.floor(+(save?.casino?.n?.mys || 0)));
    const mys = [];
    for (let step = 0; step < 30; step++) {
      const idx = mysCur + step;
      let r = fixedRoll(save, 'mys', idx, 0) * 100;
      let picked = 'exp-candy-s';
      for (const [id, w] of MYS_TABLE) {
        r -= w;
        if (r < 0) { picked = id; break; }
      }
      let finalId = picked;
      if (picked === 'stone') {
        finalId = shopStones[Math.floor(fixedRoll(save, 'mys', idx, 1) * shopStones.length)] || 'fire-stone';
      }
      const isRare = ['rare-candy', 'exp-candy-xl', 'belue-berry', 'starf-berry'].includes(finalId) || picked === 'stone';
      mys.push({ inHits: step + 1, idx, id: finalId, label: itemNameZh(finalId), isStone: picked === 'stone', isRare });
    }

    // 弹珠机空中球（save.casino.fly）+ 未来新球离线落点
    const flyArr = Array.isArray(save?.casino?.fly) ? save.casino.fly : [];
    const flySummary = { count: flyArr.length, rare: 0, mys: 0, money: 0, miss: 0 };
    for (const b of flyArr) {
      if (!Number.isInteger(b?.n)) continue;
      const r = fixedRoll(save, 'pachi', b.n, 0);
      if (r < 0.012) flySummary.rare++;
      else if (r < 0.182) flySummary.mys++;
      else if (r < 0.752) flySummary.money++;
      else flySummary.miss++;
    }
    const shotN = Math.max(0, Math.floor(+(save?.casino?.shotN || 0)));
    const pachiNext = [];
    for (let step = 1; step <= 40; step++) {
      const n = shotN + step;
      const r = fixedRoll(save, 'pachi', n, 0);
      const outcome = r < 0.012 ? 'rare' : r < 0.182 ? 'mys' : r < 0.752 ? 'money' : 'miss';
      if (outcome === 'rare' || outcome === 'mys') {
        pachiNext.push({ inShots: step, n, outcome, label: outcome === 'rare' ? '🍬神奇糖果大奖' : '🌀神秘孔' });
      }
    }

    // 推币机天降（fixedRoll("pushsky", k)）
    const pushK = Math.max(0, Math.floor(+(save?.casino?.push?.k || 0)));
    const pushMc = Math.max(0, Math.floor(+(save?.casino?.push?.mc || 0)));
    const pushSky = [];
    for (let step = 0; step < 30; step++) {
      const idx = pushK + step;
      const roll = (sub) => fixedRoll(save, 'pushsky', idx, sub);
      let r0 = roll(0);
      let kind = 'gem';
      for (const [k, w] of Object.entries(PUSH_SKY_DEF.kinds)) {
        if ((r0 -= w) < 0) { kind = k; break; }
      }
      let label = '';
      if (kind === 'stone') {
        const st = PUSH_SKY_DEF.stones[Math.floor(roll(3) * PUSH_SKY_DEF.stones.length)];
        label = `进化石·${ITEM_ZH[st] || st}`;
      } else if (kind === 'evo') {
        const ev = PUSH_SKY_DEF.evoItems[Math.floor(roll(3) * PUSH_SKY_DEF.evoItems.length)];
        label = `进化道具·${ITEM_ZH[ev] || ev}`;
      } else {
        let ut = roll(1);
        let jt = 0;
        while (jt < PUSH_SKY_DEF.gemTiers.length - 1 && (ut -= PUSH_SKY_DEF.gemTiers[jt]) >= 0) jt++;
        const tp = PUSH_SKY_DEF.gemTypes[Math.floor(roll(2) * PUSH_SKY_DEF.gemTypes.length)];
        label = `宝石·${TYPE_ZH[tp] || tp}(${TIER_ZH[jt]})`;
      }
      pushSky.push({ inDrops: step + 1, k: idx, kind, label });
    }

    return {
      slots,
      mys: { cur: mysCur, list: mys },
      pachi: { shotN, flySummary, nextHits: pachiNext },
      push: { k: pushK, mc: pushMc, toNext: Math.max(1, PUSH_SKY_DEF.every - (pushMc % PUSH_SKY_DEF.every)), sky: pushSky },
    };
  }

  // ---- 战斗塔闪光蛋预测 ----
  function predictTowerEggs(save) {
    const gd = global.PC_GAME_DATA || {};
    const dex = gd.pokedex || {};
    const eggs = Array.isArray(save?.tower?.eggs) ? save.tower.eggs : [];
    const doneKeys = getDoneRegionKeys(save);
    doneKeys.add('kanto');

    const evolvedSet = new Set();
    for (const list of Object.values(gd.evolutions || {})) {
      if (!Array.isArray(list)) continue;
      for (const e of list) evolvedSet.add(Number(e.to));
    }

    const baseCandidates = Object.values(dex)
      .filter((p) => p && p.id >= 1 && p.id <= 721 && !p.legend && !p.mega && !evolvedSet.has(p.id) && !TOWER_NO_EGG.has(p.id) && doneKeys.has(p.region || 'kanto'))
      .map((p) => p.id);

    const ownedShinyIds = new Set();
    const ownedShinyRoots = new Set();
    for (const m of save?.mons || []) {
      if (!m?.shiny) continue;
      const b = baseSpeciesId(m.id);
      ownedShinyIds.add(b);
      ownedShinyRoots.add(eggSpeciesOfParent(b));
    }

    const notOwnedExact = baseCandidates.filter((id) => !ownedShinyIds.has(id));
    const notOwnedFam = notOwnedExact.filter((id) => !ownedShinyRoots.has(eggSpeciesOfParent(id)));
    const pool = (notOwnedFam.length ? notOwnedFam : notOwnedExact.length ? notOwnedExact : baseCandidates.length ? baseCandidates : [25]).slice().sort((a, b) => a - b);

    const pending = eggs.map((e, i) => {
      const key = `${e.w}:${e.f}`;
      const r = fixedRoll(save, 'tower', key, 0);
      const predId = pool[Math.floor(r * pool.length)] || 25;
      return {
        index: i + 1,
        week: e.w,
        floor: e.f,
        key,
        predId,
        predName: monNameZh(predId),
      };
    });

    return {
      bp: +(save?.tower?.bp || 0),
      topFloor: +(save?.tower?.top || 0),
      poolSize: pool.length,
      poolStage: notOwnedFam.length ? '全新未闪家族池' : notOwnedExact.length ? '未拥有闪光物种池' : '全候选池',
      pending,
    };
  }

  // ---- 未来 24h 通用气候天气表（复刻 a.WEATHER 哈希）----
  function predictClimateWeather(nowMs) {
    const curSlot = Math.floor(nowMs / WEATHER_SLOT_MS);
    const hours = [];
    for (let h = 0; h < 24; h++) {
      const s = curSlot + h;
      const ts = s * WEATHER_SLOT_MS;
      const d = new Date(ts);
      const hr = d.getHours();
      const isNight = hr < 6 || hr >= 20;
      const byClimate = {};
      for (const cl of CLIMATES_DEF) {
        const hit = (slot) => weatherHash(`${cl.key}|${slot}`) < WEATHER_CHANCE;
        let streak = 0;
        while (streak < 64 && hit(s - streak)) streak++;
        if (streak % 2 === 0) {
          byClimate[cl.key] = null;
          continue;
        }
        const entries = Object.entries(cl.weights).filter(([k]) => !(isNight && k === 'sun'));
        if (!entries.length) { byClimate[cl.key] = null; continue; }
        const sum = entries.reduce((acc, [, w]) => acc + w, 0);
        let r = weatherHash(`${s}|${cl.key}`) * sum;
        let chosen = entries[0][0];
        for (const [k, w] of entries) {
          r -= w;
          if (r <= 0) { chosen = k; break; }
        }
        byClimate[cl.key] = { key: chosen, label: WEATHER_ZH[chosen] || chosen };
      }
      hours.push({ inHours: h, timeStr: formatHourLocal(ts), isNight, byClimate });
    }
    return { climates: CLIMATES_DEF, hours };
  }

  function predictAll(save) {
    if (!save || typeof save !== 'object') return null;
    const nowMs = Date.now();
    const seed = trainerSeed(save);
    const battles = Math.max(0, Math.floor(+save.stats?.battles || 0));

    // 1. 野生掉落超级石（v0.6.252 保底递增）
    const megaDrops = MEGA_DROPS.map((item) => {
      const gems = Array.isArray(item.gem) ? item.gem : [item.gem];
      const tag = item.tag || item.gem;
      const currentN = Math.max(0, Math.floor(+(save.mega?.n?.[tag] || 0)));
      const owned = {};
      for (const g of gems) owned[g] = { n: megaFound(save, g, false), s: megaFound(save, g, true) };
      const remainingKeys = () => gems.filter((g) => !(owned[g].n && owned[g].s));
      const initialRemaining = gems.reduce((acc, g) => acc + (owned[g].n ? 0 : 1) + (owned[g].s ? 0 : 1), 0);
      const anyOwnedInitially = gems.some((g) => owned[g].n || owned[g].s);

      const savedNd = save.mega?.nd;
      let dryN = savedNd && (tag in savedNd)
        ? Math.max(0, Math.floor(+savedNd[tag] || 0))
        : (anyOwnedInitially ? 0 : currentN);
      const initialDry = dryN;
      const pityFrom = DROP_PITY.FROM[item.rate] ?? Math.round(1.5 / item.rate);
      const nextRate = Math.min(1, item.rate + Math.max(0, initialDry + 2 - pityFrom) * DROP_PITY.STEP);

      const upcoming = [];
      for (let step = 0; remainingKeys().length > 0 && step < 5000; step++) {
        const idx = currentN + step;
        const rateNow = Math.min(1, item.rate + Math.max(0, dryN + 2 - pityFrom) * DROP_PITY.STEP);
        const r0 = fixedRoll(save, `gem:${tag}`, idx, 0);
        if (r0 < rateNow) {
          dryN = 0;
          const rem = remainingKeys();
          const r1 = fixedRoll(save, `gem:${tag}`, idx, 1);
          const picked = rem[Math.min(rem.length - 1, Math.floor(r1 * rem.length))];
          const r2 = fixedRoll(save, `gem:${tag}`, idx, 2);
          const isShiny = owned[picked].n ? true : owned[picked].s ? false : r2 < SHINY_FIRST;
          if (isShiny) owned[picked].s = true;
          else owned[picked].n = true;
          upcoming.push({ inTries: step + 1, rollIndex: idx, key: picked, name: GEM_NAMES_ZH[picked] || picked, shiny: isShiny });
        } else {
          dryN++;
        }
      }
      return {
        tag,
        gems: gems.map((g) => ({ key: g, name: GEM_NAMES_ZH[g] || g, hasNormal: megaFound(save, g, false), hasShiny: megaFound(save, g, true) })),
        rate: item.rate,
        dry: initialDry,
        pityFrom,
        nextRate,
        where: item.where,
        when: item.when ? WEATHER_ZH[item.when] || item.when : '全天候',
        currentN,
        done: initialRemaining === 0,
        upcoming,
      };
    });

    // 2. 隐藏点「？」超级石（v0.6.252 保底递增）
    const megaSpots = MEGA_SPOTS.map((item) => {
      const g = item.gem;
      const currentQ = Math.max(0, Math.floor(+(save.mega?.q?.[g] || 0)));
      const lastBattle = save.mega?.qb?.[g];
      const hasCooldown = Number.isFinite(+lastBattle) && battles - +lastBattle < SPOT_GAP && battles >= +lastBattle;
      const battlesLeft = hasCooldown ? SPOT_GAP - (battles - +lastBattle) : 0;
      const waiting = save.mega?.wait && (g in save.mega.wait) ? { shiny: !!save.mega.wait[g] } : null;

      let hasN = megaFound(save, g, false);
      let hasS = megaFound(save, g, true);
      const done = hasN && hasS;
      const savedQd = save.mega?.qd;
      let dryQ = savedQd && (g in savedQd)
        ? Math.max(0, Math.floor(+savedQd[g] || 0))
        : ((hasN || hasS) ? 0 : currentQ);
      const initialDry = dryQ;
      const nextRate = Math.min(1, SPOT_RATE + Math.max(0, initialDry + 2 - SPOT_PITY.FROM) * SPOT_PITY.STEP);

      const upcoming = [];
      if (!done) {
        if (waiting) {
          if (waiting.shiny) hasS = true;
          else hasN = true;
        }
        for (let step = 0; !(hasN && hasS) && step < 5000; step++) {
          const idx = currentQ + step;
          const rateNow = Math.min(1, SPOT_RATE + Math.max(0, dryQ + 2 - SPOT_PITY.FROM) * SPOT_PITY.STEP);
          const r0 = fixedRoll(save, `spot:${g}`, idx, 0);
          if (r0 < rateNow) {
            dryQ = 0;
            const r1 = fixedRoll(save, `spot:${g}`, idx, 1);
            const isShiny = hasN ? true : hasS ? false : r1 < SHINY_FIRST;
            if (isShiny) hasS = true;
            else hasN = true;
            upcoming.push({ inTries: step + 1, rollIndex: idx, key: g, name: GEM_NAMES_ZH[g] || g, shiny: isShiny });
          } else {
            dryQ++;
          }
        }
      }
      return {
        key: g,
        name: GEM_NAMES_ZH[g] || g,
        where: item.where,
        team: item.team,
        when: item.when ? WEATHER_ZH[item.when] || item.when : '全天候',
        hasNormal: megaFound(save, g, false),
        hasShiny: megaFound(save, g, true),
        currentQ,
        dry: initialDry,
        nextRate,
        battlesLeft,
        waiting,
        done,
        upcoming,
      };
    });

    // 3. 章节 Mega Raid（v0.6.252 保底递增 + 必闪 + 未来 72h 天气表）
    const curSlot = Math.floor(nowMs / WEATHER_SLOT_MS);
    const raidTimeline = [];
    const megaRaids = MEGA_CHAPTERS.map((item) => {
      const g = item.key;
      const currentR = Math.max(0, Math.floor(+(save.mega?.r?.[g] || 0)));
      const fixedGemRate = item.gemRate != null ? item.gemRate : null;
      let hasN = megaFound(save, g, false);
      let hasS = megaFound(save, g, true);
      const done = item.shiny ? hasS : (hasN && hasS);

      const savedDry = save.mega?.dry?.[g];
      let dryN = savedDry ? Math.max(0, Math.floor(+savedDry.n || 0)) : currentR;
      let dryS = savedDry ? Math.max(0, Math.floor(+savedDry.s || 0)) : Math.floor(currentR * MEGA_CHAPTER_SHINY_RATE);
      const initDryN = dryN;
      const initDryS = dryS;

      const calcRate = (isShiny) => {
        if (fixedGemRate != null) return fixedGemRate;
        const ve = (isShiny ? dryS : dryN) + 1;
        const from = isShiny ? MEGA_CHAPTER_PITY.SHINY_FROM : MEGA_CHAPTER_PITY.FROM;
        const step = isShiny ? MEGA_CHAPTER_PITY.SHINY_STEP : MEGA_CHAPTER_PITY.STEP;
        return Math.min(1, MEGA_CHAPTER_GEM_RATE + Math.max(0, ve - from + 1) * step);
      };

      const upcomingDrops = [];
      for (let step = 0; step < 800; step++) {
        const idx = currentR + step;
        const isShiny = !!item.shiny || hasN || fixedRoll(save, `mraid:${g}`, idx, 0) < MEGA_CHAPTER_SHINY_RATE;
        const rateNow = calcRate(isShiny);
        const drops = fixedRoll(save, `mraid:${g}`, idx, 1) < rateNow;
        const alreadyHas = isShiny ? hasS : hasN;
        if (!alreadyHas) {
          if (isShiny) dryS = drops ? 0 : dryS + 1;
          else dryN = drops ? 0 : dryN + 1;
        }
        if (drops && !alreadyHas) {
          if (isShiny) hasS = true;
          else hasN = true;
          upcomingDrops.push({ inTries: step + 1, rollIndex: idx, shiny: isShiny });
          if ((item.shiny && hasS) || (!item.shiny && hasN && hasS)) break;
        }
      }

      const windows = [];
      if (item.when) {
        for (let h = 0; h < 72; h++) {
          const s = curSlot + h;
          if (megaRaidWeatherActive(g, s, MEGA_CHAPTER_EVENT_RATE)) {
            const wObj = { inHours: h, timeStr: formatHourLocal(s * WEATHER_SLOT_MS), slot: s };
            if (windows.length < 5) windows.push(wObj);
            if (h < 48) {
              raidTimeline.push({
                ...wObj,
                key: g,
                name: item.name,
                where: item.where,
                when: WEATHER_ZH[item.when] || item.when,
                done,
              });
            }
          }
        }
      }
      return {
        key: g,
        name: item.name,
        where: item.where,
        when: item.when ? WEATHER_ZH[item.when] || item.when : '常驻剧情',
        hasNormal: megaFound(save, g, false),
        hasShiny: megaFound(save, g, true),
        currentR,
        dryN: initDryN,
        dryS: initDryS,
        done,
        activeNow: windows.some((w) => w.inHours === 0),
        windows,
        upcomingDrops,
      };
    });
    raidTimeline.sort((a, b) => a.inHours - b.inHours || (a.done - b.done));

    // 4. 地下晶洞 + 至尊晶洞超级石 + 进行中出征透视
    const geodePools = buildGeodePools(save);
    const openedArr = Array.isArray(save.under?.opened) ? save.under.opened : [0, 0, 0, 0, 0];
    const stockArr = Array.isArray(save.under?.geodes) ? save.under.geodes : [0, 0, 0, 0, 0];
    const geodes = [0, 1, 2, 3, 4].map((tier) => {
      const cur = Math.max(0, Math.floor(+openedArr[tier] || 0));
      const stock = Math.max(0, Math.floor(+stockArr[tier] || 0));
      const preview = [];
      const stockCounts = {};
      for (let step = 0; step < 25; step++) {
        const idx = cur + step;
        const roll = (sub) => fixedRoll(save, `geode${tier}`, idx, sub);
        let finalTier = tier;
        while (finalTier < 3 && roll(finalTier) < GEODE_UP[finalTier]) finalTier++;
        let poolTier = finalTier;
        while (poolTier > 0 && !geodePools[poolTier].length) poolTier--;
        const pool = geodePools[poolTier];
        const gemKey = pool[Math.floor(roll(9) * pool.length)] || 'normal:0';
        const [gType, gTierStr] = gemKey.split(':');
        const label = `${TYPE_ZH[gType] || gType}·${TIER_ZH[+gTierStr] || gTierStr}`;
        if (step < stock) stockCounts[label] = (stockCounts[label] || 0) + 1;
        preview.push({
          inTries: step + 1,
          inStock: step < stock,
          upgraded: finalTier > tier,
          gemKey,
          gemLabel: label,
        });
      }
      return { tier, name: `${TIER_ZH[tier]}晶洞`, currentOpened: cur, stock, preview, stockCounts };
    });

    const geode4Cur = Math.max(0, Math.floor(+openedArr[4] || 0));
    const kalosDone = getDoneRegionKeys(save).has('kalos');
    const geoOwned = {};
    for (const k of GEODE_MEGA_STONES.KEYS) geoOwned[k] = { n: megaFound(save, k, false), s: megaFound(save, k, true) };
    const geoRem = () => GEODE_MEGA_STONES.KEYS.filter((k) => !(geoOwned[k].n && geoOwned[k].s));
    const anyGeoOwned = GEODE_MEGA_STONES.KEYS.some((k) => geoOwned[k].n || geoOwned[k].s);
    let stoneDry = !kalosDone
      ? 0
      : Number.isFinite(save.under?.stoneDry)
        ? Math.max(0, Math.floor(save.under.stoneDry))
        : (anyGeoOwned ? 0 : Math.max(0, geode4Cur - 1));
    const initStoneDry = stoneDry;
    const stoneNextRate = !kalosDone
      ? 0
      : Math.min(1, GEODE_MEGA_STONES.RATE + Math.max(0, initStoneDry + 2 - GEODE_MEGA_STONES.PITY.FROM) * GEODE_MEGA_STONES.PITY.STEP);
    const supremeGeodeStones = [];
    if (kalosDone) {
      for (let step = 0; step < 500 && geoRem().length > 0; step++) {
        const idx = geode4Cur + step;
        const roll = (sub) => fixedRoll(save, 'geode4', idx, sub);
        const rateNow = Math.min(1, GEODE_MEGA_STONES.RATE + Math.max(0, stoneDry + 2 - GEODE_MEGA_STONES.PITY.FROM) * GEODE_MEGA_STONES.PITY.STEP);
        if (roll(20) < rateNow) {
          stoneDry = 0;
          const rem = geoRem();
          const picked = rem[Math.min(rem.length - 1, Math.floor(roll(21) * rem.length))];
          const isShiny = geoOwned[picked].n ? true : geoOwned[picked].s ? false : roll(22) < SHINY_FIRST;
          if (isShiny) geoOwned[picked].s = true;
          else geoOwned[picked].n = true;
          supremeGeodeStones.push({ inTries: step + 1, rollIndex: idx, key: picked, name: GEM_NAMES_ZH[picked] || picked, shiny: isShiny });
        } else {
          stoneDry++;
        }
      }
    }

    const activeUnderRuns = decodeActiveUndergroundRuns(save, nowMs);

    // 5. 野生遇闪 & 化石复活闪
    const wildN = Math.max(0, Math.floor(+(save.wildN ?? save.stats?.battles ?? 0)));
    const wildHits = { base: [], dex2x: [], dex2xBerry2x: [] };
    for (let step = 0; step < 20000; step++) {
      const idx = wildN + step;
      const r = fixedRoll(save, 'wild', idx, 0);
      if (r < BASE_SHINY_RATE && wildHits.base.length < 8) wildHits.base.push({ inTries: step + 1, rollIndex: idx });
      if (r < BASE_SHINY_RATE * 2 && wildHits.dex2x.length < 10) wildHits.dex2x.push({ inTries: step + 1, rollIndex: idx });
      if (r < BASE_SHINY_RATE * 4 && wildHits.dex2xBerry2x.length < 12) wildHits.dex2xBerry2x.push({ inTries: step + 1, rollIndex: idx });
      if (wildHits.base.length >= 8 && wildHits.dex2x.length >= 10 && wildHits.dex2xBerry2x.length >= 12) break;
    }

    const fossilN = Math.max(0, Math.floor(+(save.fossilN ?? 0)));
    const fossilHits = { base: [], dex2x: [] };
    for (let step = 0; step < 20000; step++) {
      const idx = fossilN + step;
      const r = fixedRoll(save, 'fossil', idx, 0);
      if (r < BASE_SHINY_RATE && fossilHits.base.length < 6) fossilHits.base.push({ inTries: step + 1, rollIndex: idx });
      if (r < BASE_SHINY_RATE * 2 && fossilHits.dex2x.length < 8) fossilHits.dex2x.push({ inTries: step + 1, rollIndex: idx });
      if (fossilHits.base.length >= 6 && fossilHits.dex2x.length >= 8) break;
    }

    // 6. 培育屋孵蛋全预测（当前蛋箱 + 亲代池 + 未来逐颗物种/刺刺耳皮丘/闪光）
    const pen = save.pension || {};
    const penMons = Array.isArray(pen.mons) ? pen.mons : [];
    const firstDitto = penMons.find((m) => m?.mon?.id === 132)?.mon || null;
    const hasDitto = !!firstDitto;
    const gd = global.PC_GAME_DATA || {};
    const dex = gd.pokedex || {};
    const NO_EGG_FORMS = new Set([17201]);
    const QUEST_EGG = new Set([442, 479, 47901, 47902, 47903, 47904, 47905]);
    const canLayEgg = (mon) => {
      if (!mon || mon === firstDitto) return false;
      if (mon.noEgg || NO_EGG_FORMS.has(mon.id)) return false;
      const base = baseSpeciesId(mon.id);
      if (TOWER_NO_EGG.has(base)) {
        if (!QUEST_EGG.has(base)) return false;
        const root = eggSpeciesOfParent(base);
        if (!(save?.dex?.[base] && save?.dex?.[root])) return false;
      }
      if (PENSION_LAYS[mon.id] != null) return true;
      const sp = dex[String(base)] || dex[String(mon.id)];
      if (sp && (sp.legend || sp.tier >= 3)) return false;
      return true;
    };
    const breeders = penMons.filter((m) => canLayEgg(m?.mon)).map((m) => ({
      id: m.mon.id,
      name: monNameZh(m.mon.id),
      shiny: !!m.mon.shiny,
      eggId: eggSpeciesOfParent(m.mon.id),
      eggName: monNameZh(eggSpeciesOfParent(m.mon.id)),
    }));
    const bxCount = Math.max(0, Math.floor(+(pen.bx || 0)));
    const eggGoal = Math.max(1, +(pen.eggGoal || 14400000));
    const eggProgressMs = Math.max(0, +(pen.egg || 0));

    const curEggs = (Array.isArray(pen.eggs) ? pen.eggs : []).map((egg, i) => {
      const baseR = 1 / 512;
      const spR = egg.sp ? (+egg.sp === 2 ? 1 / 16 : 0.1) : 0;
      const rate = (spR ? Math.max(spR, baseR) : baseR) * (egg.bx ? 2 : 1);
      const val = Number.isInteger(egg.k) ? fixedRoll(save, 'egg', egg.k, 0) : hashRoll(String(egg.uid ?? egg.laidAt));
      const locked = 'shiny' in egg;
      const isShiny = locked ? !!egg.shiny : val < rate;
      const hatchAt = +egg.hatchAt || 0;
      const remainMs = hatchAt ? Math.max(0, hatchAt - nowMs) : 0;
      const ready = hatchAt > 0 && nowMs >= hatchAt;
      return {
        slot: i + 1,
        k: egg.k,
        id: egg.id,
        species: egg.id === 17201 ? '刺刺耳皮丘' : monNameZh(egg.id),
        spiky: egg.id === 17201,
        parentName: egg.pa?.id ? `${egg.pa.shiny ? '✦' : ''}${monNameZh(egg.pa.id)}` : null,
        shinyParent: !!egg.sp,
        hasBerry: !!egg.bx,
        locked,
        isShiny,
        ready,
        remainMs,
        remainStr: ready ? '✅ 可孵化' : (hatchAt ? formatDurationMs(remainMs) : '—'),
        rateLabel: `1/${Math.round(1 / rate)}`,
      };
    });

    const laid = Number.isFinite(pen.laid)
      ? pen.laid
      : (+save.stats?.hatched || 0) + (Array.isArray(pen.eggs) ? pen.eggs.length : 0);

    const predictEggAt = (idx, berryActive) => {
      const rShiny = fixedRoll(save, 'egg', idx, 0);
      let parent = null;
      let eggId = null;
      let eggName = '需放入非百变怪亲代';
      let spiky = false;
      if (breeders.length > 0) {
        const pIdx = Math.floor(fixedRoll(save, 'egg', idx, 1) * breeders.length);
        parent = breeders[Math.min(breeders.length - 1, pIdx)];
        eggId = parent.eggId;
        if (eggId === SPIKY_PICHU.egg && SPIKY_PICHU.parents.includes(parent.id) && fixedRoll(save, 'egg', idx, 2) < SPIKY_PICHU.rate) {
          eggId = SPIKY_PICHU.form;
          spiky = true;
        }
        eggName = spiky ? '刺刺耳皮丘' : monNameZh(eggId);
      }
      const parentShiny = !!parent?.shiny;
      const effRate = (parentShiny ? 1 / 16 : 1 / 512) * (berryActive ? 2 : 1);
      return {
        k: idx,
        parent,
        eggId,
        eggName,
        spiky,
        berryActive,
        shinyCurrentSetup: breeders.length > 0 && rShiny < effRate,
        shinyNormal: rShiny < 1 / 512,
        shinyNormalBerry: rShiny < 1 / 256,
        shinyParent: rShiny < 1 / 16,
        shinyParentBerry: rShiny < 1 / 8,
        roll: rShiny,
      };
    };

    const futureSequence = [];
    for (let step = 0; step < 24; step++) {
      futureSequence.push({ inEggs: step + 1, ...predictEggAt(laid + step, step < bxCount) });
    }

    const eggNext = { normal: [], normalBerry: [], shinyParent: [], shinyParentBerry: [], spiky: [] };
    for (let step = 0; step < 4000; step++) {
      const idx = laid + step;
      const r = fixedRoll(save, 'egg', idx, 0);
      const speciesHint = breeders.length
        ? breeders[Math.min(breeders.length - 1, Math.floor(fixedRoll(save, 'egg', idx, 1) * breeders.length))]
        : null;
      const hintName = speciesHint ? speciesHint.eggName : null;
      if (r < 1 / 512 && eggNext.normal.length < 6) eggNext.normal.push({ inEggs: step + 1, k: idx, species: hintName });
      if (r < 1 / 256 && eggNext.normalBerry.length < 8) eggNext.normalBerry.push({ inEggs: step + 1, k: idx, species: hintName });
      if (r < 1 / 16 && eggNext.shinyParent.length < 10) eggNext.shinyParent.push({ inEggs: step + 1, k: idx, species: hintName });
      if (r < 1 / 8 && eggNext.shinyParentBerry.length < 12) eggNext.shinyParentBerry.push({ inEggs: step + 1, k: idx, species: hintName });
      if (breeders.some((b) => SPIKY_PICHU.parents.includes(b.id)) && eggNext.spiky.length < 4) {
        if (speciesHint && SPIKY_PICHU.parents.includes(speciesHint.id) && fixedRoll(save, 'egg', idx, 2) < SPIKY_PICHU.rate) {
          eggNext.spiky.push({ inEggs: step + 1, k: idx });
        }
      }
      if (eggNext.normal.length >= 6 && (eggNext.spiky.length >= 2 || !breeders.some((b) => SPIKY_PICHU.parents.includes(b.id)))) break;
    }

    // 7. 赌场全预测
    const casino = predictCasino(save);

    // 8. 战斗塔闪光蛋 & 全图天气预报
    const tower = predictTowerEggs(save);
    const weather = {
      raidTimeline,
      climate: predictClimateWeather(nowMs),
    };

    let totalNormal = 0, totalShiny = 0;
    for (const k of Object.keys(GEM_NAMES_ZH)) {
      if (megaFound(save, k, false)) totalNormal++;
      if (megaFound(save, k, true)) totalShiny++;
    }

    // 9. 悬浮球 & 顶部高优先提醒摘要
    const summaryAlerts = [];
    const readyEggs = curEggs.filter((e) => e.ready).length;
    const shinyEggs = curEggs.filter((e) => e.isShiny).length;
    if (readyEggs > 0) summaryAlerts.push({ level: 'ok', tab: 'eggs', text: `🥚 ${readyEggs} 颗蛋可孵化` });
    if (shinyEggs > 0) summaryAlerts.push({ level: 'shiny', tab: 'eggs', text: `✨ 蛋箱含 ${shinyEggs} 颗闪光蛋` });
    const doneUnder = activeUnderRuns.filter((r) => r.done).length;
    const shinyUnderFossils = activeUnderRuns.reduce((s, r) => s + r.totals.fossils.filter((f) => f.shinyActual).length, 0);
    const platesUnder = activeUnderRuns.reduce((s, r) => s + r.totals.plates.length, 0);
    if (doneUnder > 0) summaryAlerts.push({ level: 'ok', tab: 'geodes', text: `⛏️ ${doneUnder} 队地下已完成` });
    if (shinyUnderFossils > 0) summaryAlerts.push({ level: 'shiny', tab: 'geodes', text: `🦴 地下含 ${shinyUnderFossils} 块必闪化石!` });
    if (platesUnder > 0) summaryAlerts.push({ level: 'purp', tab: 'geodes', text: `🏛️ 地下含 ${platesUnder} 块石板` });
    const activeRaids = megaRaids.filter((r) => !r.done && r.activeNow);
    if (activeRaids.length > 0) summaryAlerts.push({ level: 'warn', tab: 'raids', text: `⚡ ${activeRaids.map((r) => r.name.replace('进化石', '')).join('/')} Raid 天气进行中` });
    const waitingSpots = megaSpots.filter((s) => s.waiting);
    if (waitingSpots.length > 0) summaryAlerts.push({ level: 'purp', tab: 'spots', text: `❓ ${waitingSpots.length} 处隐藏点已出石待拾` });
    if (wildHits.dex2x[0] && wildHits.dex2x[0].inTries <= 30) {
      summaryAlerts.push({ level: 'shiny', tab: 'shiny', text: `✨ 满图鉴再打 ${wildHits.dex2x[0].inTries} 只野怪必闪` });
    }

    return {
      meta: {
        trainerName: save.trainer?.name || '训练家',
        seed,
        battles,
        wildN,
        fossilN,
        laidEggs: laid,
        pushK: casino.push.k,
        mysN: casino.mys.cur,
        underN: Number.isInteger(save.under?.n) ? save.under.n : 0,
        totalMegaNormal: totalNormal,
        totalMegaShiny: totalShiny,
        totalMegaTypes: Object.keys(GEM_NAMES_ZH).length,
      },
      summaryAlerts,
      megaDrops,
      megaSpots,
      megaRaids,
      geodes,
      supremeGeodeStones: {
        currentOpened: geode4Cur,
        stock: Math.max(0, Math.floor(+stockArr[4] || 0)),
        dry: initStoneDry,
        nextRate: stoneNextRate,
        lockedByKalos: !kalosDone,
        status: GEODE_MEGA_STONES.KEYS.map((k) => ({
          key: k, name: GEM_NAMES_ZH[k] || k,
          hasNormal: megaFound(save, k, false), hasShiny: megaFound(save, k, true),
        })),
        upcoming: supremeGeodeStones,
      },
      underground: {
        activeRuns: activeUnderRuns,
        runN: Number.isInteger(save.under?.n) ? save.under.n : 0,
        bestFloor: +(save.under?.best || 0),
        themes: getUnderThemes(),
      },
      wildHits,
      fossilHits,
      eggs: {
        current: curEggs,
        laid,
        hasDitto,
        breeders,
        bxCount,
        eggProgressPct: Math.min(100, Math.round((eggProgressMs / eggGoal) * 100)),
        futureSequence,
        next: eggNext,
      },
      casino,
      pushSky: casino.push.sky,
      tower,
      weather,
    };
  }

  // ---- 彩虹能量方块（mystery-candy）随机口味 1:1 预测（对齐 a.Game.useMystery & a.TASTES.draw）----
  function predictTasteRolls(save, mon, count = 10) {
    if (!save || !mon || !mon.uid) return null;
    const gd = global.PC_GAME_DATA || {};
    const sp = gd.pokedex?.[String(mon.id)] || null;
    const baseStats = sp?.base || sp?.stats || null;
    // 判断该物种偏向物攻还是特攻，用于自动高亮“推荐口味”
    const atkStat = +(baseStats?.atk || 0);
    const spaStat = +(baseStats?.spa || 0);
    const preferOff = atkStat > spaStat + 10 ? 'atk' : spaStat > atkStat + 10 ? 'spa' : null;
    const dumpOff = preferOff === 'atk' ? 'spa' : preferOff === 'spa' ? 'atk' : null;

    let prevH = mon.taste?.h || null;
    const startTd = Math.max(0, Math.floor(+(mon.td || 0)));
    const curUps = mon.taste?.up
      ? TASTE_ORDER.filter((k) => (mon.taste.up[k] || 0) > 0).sort((a, b) => (mon.taste.up[b] || 0) - (mon.taste.up[a] || 0))
      : [];

    const rolls = [];
    for (let step = 0; step < count; step++) {
      const td = startTd + step;
      let sub = 0;
      const rng = () => fixedRoll(save, 'taste', `${mon.uid}:${td}`, sub++);
      const hatePool = TASTE_ORDER.filter((k) => k !== prevH);
      const h = hatePool[Math.floor(rng() * hatePool.length)];
      const upPool = TASTE_ORDER.filter((k) => k !== h);
      const up = upPool[Math.floor(rng() * upPool.length)];
      prevH = h;

      // 评分高亮：+主力输出且-无用输出为极品(best)；-无用输出或+主力输出且不减主力为优质(good)；-主力输出为避雷(bad)
      let quality = 'normal';
      if (preferOff) {
        if (up === preferOff && h === dumpOff) quality = 'best';
        else if ((up === preferOff || up === 'spe') && h === dumpOff) quality = 'best';
        else if (h === dumpOff || (up === preferOff && h !== 'spe')) quality = 'good';
        else if (h === preferOff) quality = 'bad';
      } else if (up === 'spe' || up === 'atk' || up === 'spa') {
        quality = 'good';
      }

      rolls.push({
        step: step + 1,
        td,
        up,
        dn: h,
        upMeta: TASTE_META[up],
        dnMeta: TASTE_META[h],
        natureZh: TASTE_NATURE_ZH[up]?.[h] || `${TASTE_META[up].flavor}/${TASTE_META[h].flavor}`,
        quality,
      });
    }

    return {
      uid: mon.uid,
      id: mon.id,
      name: monNameZh(mon.id),
      shiny: !!mon.shiny,
      startTd,
      mysteryCount: +(save?.items?.['mystery-candy'] || 0),
      current: mon.taste?.h
        ? {
            dn: mon.taste.h,
            dnMeta: TASTE_META[mon.taste.h],
            ups: curUps.map((k) => ({ key: k, meta: TASTE_META[k], val: mon.taste.up[k] })),
          }
        : null,
      preferOff,
      dumpOff,
      rolls,
    };
  }

  // ---- 高性能 O(1) 递增缓存与按需单模块预测（避免页内轮询全量重算导致卡顿）----
  const _wildCache = new Map();   // seed -> { base: [{rollIndex}], dex2x: [...], dex2xBerry2x: [...], scannedTo }
  const _fossilCache = new Map(); // seed -> { base: [{rollIndex}], dex2x: [...], scannedTo }

  function predictWildNext(save) {
    if (!save || typeof save !== 'object') return { base: [], dex2x: [], dex2xBerry2x: [] };
    const seed = trainerSeed(save);
    const wildN = Math.max(0, Math.floor(+(save.wildN ?? save.stats?.battles ?? 0)));
    let c = _wildCache.get(seed);
    if (!c || c.startN > wildN) {
      c = { startN: wildN, scannedTo: wildN, base: [], dex2x: [], dex2xBerry2x: [] };
      _wildCache.set(seed, c);
    }
    // 剔除已经过期的索引
    while (c.base.length && c.base[0] < wildN) c.base.shift();
    while (c.dex2x.length && c.dex2x[0] < wildN) c.dex2x.shift();
    while (c.dex2xBerry2x.length && c.dex2xBerry2x[0] < wildN) c.dex2xBerry2x.shift();

    const maxScan = wildN + 20000;
    while (c.scannedTo < maxScan && (c.base.length < 8 || c.dex2x.length < 10 || c.dex2xBerry2x.length < 12)) {
      const idx = c.scannedTo++;
      const r = fixedRoll(save, 'wild', idx, 0);
      if (r < BASE_SHINY_RATE && c.base.length < 8) c.base.push(idx);
      if (r < BASE_SHINY_RATE * 2 && c.dex2x.length < 10) c.dex2x.push(idx);
      if (r < BASE_SHINY_RATE * 4 && c.dex2xBerry2x.length < 12) c.dex2xBerry2x.push(idx);
    }
    return {
      wildN,
      base: c.base.map((idx) => ({ inTries: idx - wildN + 1, rollIndex: idx })),
      dex2x: c.dex2x.map((idx) => ({ inTries: idx - wildN + 1, rollIndex: idx })),
      dex2xBerry2x: c.dex2xBerry2x.map((idx) => ({ inTries: idx - wildN + 1, rollIndex: idx })),
    };
  }

  function predictFossilNext(save) {
    if (!save || typeof save !== 'object') return { base: [], dex2x: [] };
    const seed = trainerSeed(save);
    const fossilN = Math.max(0, Math.floor(+(save.fossilN ?? 0)));
    let c = _fossilCache.get(seed);
    if (!c || c.startN > fossilN) {
      c = { startN: fossilN, scannedTo: fossilN, base: [], dex2x: [] };
      _fossilCache.set(seed, c);
    }
    while (c.base.length && c.base[0] < fossilN) c.base.shift();
    while (c.dex2x.length && c.dex2x[0] < fossilN) c.dex2x.shift();

    const maxScan = fossilN + 20000;
    while (c.scannedTo < maxScan && (c.base.length < 6 || c.dex2x.length < 8)) {
      const idx = c.scannedTo++;
      const r = fixedRoll(save, 'fossil', idx, 0);
      if (r < BASE_SHINY_RATE && c.base.length < 6) c.base.push(idx);
      if (r < BASE_SHINY_RATE * 2 && c.dex2x.length < 8) c.dex2x.push(idx);
    }
    return {
      fossilN,
      base: c.base.map((idx) => ({ inTries: idx - fossilN + 1, rollIndex: idx })),
      dex2x: c.dex2x.map((idx) => ({ inTries: idx - fossilN + 1, rollIndex: idx })),
    };
  }

  function predictEggsOnly(save) {
    if (!save || typeof save !== 'object') return null;
    const nowMs = Date.now();
    const pen = save.pension || {};
    const penMons = Array.isArray(pen.mons) ? pen.mons : [];
    const firstDitto = penMons.find((m) => m?.mon?.id === 132)?.mon || null;
    const hasDitto = !!firstDitto;
    const gd = global.PC_GAME_DATA || {};
    const dex = gd.pokedex || {};
    const NO_EGG_FORMS = new Set([17201]);
    const QUEST_EGG = new Set([442, 479, 47901, 47902, 47903, 47904, 47905]);
    const canLayEgg = (mon) => {
      if (!mon || mon === firstDitto) return false;
      if (mon.noEgg || NO_EGG_FORMS.has(mon.id)) return false;
      const base = baseSpeciesId(mon.id);
      if (TOWER_NO_EGG.has(base)) {
        if (!QUEST_EGG.has(base)) return false;
        const root = eggSpeciesOfParent(base);
        if (!(save?.dex?.[base] && save?.dex?.[root])) return false;
      }
      if (PENSION_LAYS[mon.id] != null) return true;
      const sp = dex[String(base)] || dex[String(mon.id)];
      if (sp && (sp.legend || sp.tier >= 3)) return false;
      return true;
    };
    const breeders = penMons.filter((m) => canLayEgg(m?.mon)).map((m) => ({
      id: m.mon.id,
      name: monNameZh(m.mon.id),
      shiny: !!m.mon.shiny,
      eggId: eggSpeciesOfParent(m.mon.id),
      eggName: monNameZh(eggSpeciesOfParent(m.mon.id)),
    }));
    const bxCount = Math.max(0, Math.floor(+(pen.bx || 0)));
    const eggGoal = Math.max(1, +(pen.eggGoal || 14400000));
    const eggProgressMs = Math.max(0, +(pen.egg || 0));

    const curEggs = (Array.isArray(pen.eggs) ? pen.eggs : []).map((egg, i) => {
      const baseR = 1 / 512;
      const spR = egg.sp ? (+egg.sp === 2 ? 1 / 16 : 0.1) : 0;
      const rate = (spR ? Math.max(spR, baseR) : baseR) * (egg.bx ? 2 : 1);
      const val = Number.isInteger(egg.k) ? fixedRoll(save, 'egg', egg.k, 0) : hashRoll(String(egg.uid ?? egg.laidAt));
      const locked = 'shiny' in egg;
      const isShiny = locked ? !!egg.shiny : val < rate;
      const hatchAt = +egg.hatchAt || 0;
      const remainMs = hatchAt ? Math.max(0, hatchAt - nowMs) : 0;
      const ready = hatchAt > 0 && nowMs >= hatchAt;
      return {
        slot: i + 1, k: egg.k, id: egg.id,
        species: egg.id === 17201 ? '刺刺耳皮丘' : monNameZh(egg.id),
        spiky: egg.id === 17201,
        parentName: egg.pa?.id ? `${egg.pa.shiny ? '✦' : ''}${monNameZh(egg.pa.id)}` : null,
        shinyParent: !!egg.sp, hasBerry: !!egg.bx, locked, isShiny, ready, remainMs,
        remainStr: ready ? '✅ 可孵化' : (hatchAt ? formatDurationMs(remainMs) : '—'),
        rateLabel: `1/${Math.round(1 / rate)}`,
      };
    });

    const laid = Number.isFinite(pen.laid)
      ? pen.laid
      : (+save.stats?.hatched || 0) + (Array.isArray(pen.eggs) ? pen.eggs.length : 0);

    const futureSequence = [];
    for (let step = 0; step < 12; step++) {
      const idx = laid + step;
      const rShiny = fixedRoll(save, 'egg', idx, 0);
      let parent = null, eggId = null, eggName = '需放入非百变怪亲代', spiky = false;
      if (breeders.length > 0) {
        parent = breeders[Math.min(breeders.length - 1, Math.floor(fixedRoll(save, 'egg', idx, 1) * breeders.length))];
        eggId = parent.eggId;
        if (eggId === SPIKY_PICHU.egg && SPIKY_PICHU.parents.includes(parent.id) && fixedRoll(save, 'egg', idx, 2) < SPIKY_PICHU.rate) {
          eggId = SPIKY_PICHU.form; spiky = true;
        }
        eggName = spiky ? '刺刺耳皮丘' : monNameZh(eggId);
      }
      const effRate = (parent?.shiny ? 1 / 16 : 1 / 512) * (step < bxCount ? 2 : 1);
      futureSequence.push({
        inEggs: step + 1, k: idx, parent, eggId, eggName, spiky, berryActive: step < bxCount,
        shinyCurrentSetup: breeders.length > 0 && rShiny < effRate,
        shinyParent: rShiny < 1 / 16, shinyParentBerry: rShiny < 1 / 8,
      });
    }

    const next = { normal: [], normalBerry: [], shinyParent: [], shinyParentBerry: [] };
    for (let step = 0; step < 2000; step++) {
      const idx = laid + step;
      const r = fixedRoll(save, 'egg', idx, 0);
      if (r < 1 / 512 && next.normal.length < 3) next.normal.push({ inEggs: step + 1, k: idx });
      if (r < 1 / 256 && next.normalBerry.length < 3) next.normalBerry.push({ inEggs: step + 1, k: idx });
      if (r < 1 / 16 && next.shinyParent.length < 4) next.shinyParent.push({ inEggs: step + 1, k: idx });
      if (r < 1 / 8 && next.shinyParentBerry.length < 4) next.shinyParentBerry.push({ inEggs: step + 1, k: idx });
      if (next.normal.length >= 2 && next.shinyParent.length >= 3) break;
    }

    return { current: curEggs, laid, hasDitto, breeders, bxCount, eggProgressPct: Math.min(100, Math.round((eggProgressMs / eggGoal) * 100)), futureSequence, next };
  }

  function predictGeodesOnly(save) {
    if (!save || typeof save !== 'object') return null;
    const geodePools = buildGeodePools(save);
    const openedArr = Array.isArray(save.under?.opened) ? save.under.opened : [0, 0, 0, 0, 0];
    const stockArr = Array.isArray(save.under?.geodes) ? save.under.geodes : [0, 0, 0, 0, 0];
    const geodes = [0, 1, 2, 3, 4].map((tier) => {
      const cur = Math.max(0, Math.floor(+openedArr[tier] || 0));
      const stock = Math.max(0, Math.floor(+stockArr[tier] || 0));
      const preview = [];
      for (let step = 0; step < 8; step++) {
        const idx = cur + step;
        const roll = (sub) => fixedRoll(save, `geode${tier}`, idx, sub);
        let finalTier = tier;
        while (finalTier < 3 && roll(finalTier) < GEODE_UP[finalTier]) finalTier++;
        let poolTier = finalTier;
        while (poolTier > 0 && !geodePools[poolTier].length) poolTier--;
        const pool = geodePools[poolTier];
        const gemKey = pool[Math.floor(roll(9) * pool.length)] || 'normal:0';
        const [gType, gTierStr] = gemKey.split(':');
        preview.push({ inTries: step + 1, inStock: step < stock, upgraded: finalTier > tier, gemKey, gemLabel: `${TYPE_ZH[gType] || gType}·${TIER_ZH[+gTierStr] || gTierStr}` });
      }
      return { tier, name: `${TIER_ZH[tier]}晶洞`, currentOpened: cur, stock, preview };
    });

    const geode4Cur = Math.max(0, Math.floor(+openedArr[4] || 0));
    const kalosDone = getDoneRegionKeys(save).has('kalos');
    const geoOwned = {};
    for (const k of GEODE_MEGA_STONES.KEYS) geoOwned[k] = { n: megaFound(save, k, false), s: megaFound(save, k, true) };
    const geoRem = () => GEODE_MEGA_STONES.KEYS.filter((k) => !(geoOwned[k].n && geoOwned[k].s));
    const anyGeoOwned = GEODE_MEGA_STONES.KEYS.some((k) => geoOwned[k].n || geoOwned[k].s);
    let stoneDry = !kalosDone
      ? 0
      : Number.isFinite(save.under?.stoneDry)
        ? Math.max(0, Math.floor(save.under.stoneDry))
        : (anyGeoOwned ? 0 : Math.max(0, geode4Cur - 1));
    const initStoneDry = stoneDry;
    const stoneNextRate = !kalosDone
      ? 0
      : Math.min(1, GEODE_MEGA_STONES.RATE + Math.max(0, initStoneDry + 2 - GEODE_MEGA_STONES.PITY.FROM) * GEODE_MEGA_STONES.PITY.STEP);
    const upcoming = [];
    if (kalosDone) {
      for (let step = 0; step < 250 && geoRem().length > 0 && upcoming.length < 4; step++) {
        const idx = geode4Cur + step;
        const roll = (sub) => fixedRoll(save, 'geode4', idx, sub);
        const rateNow = Math.min(1, GEODE_MEGA_STONES.RATE + Math.max(0, stoneDry + 2 - GEODE_MEGA_STONES.PITY.FROM) * GEODE_MEGA_STONES.PITY.STEP);
        if (roll(20) < rateNow) {
          stoneDry = 0;
          const rem = geoRem();
          const picked = rem[Math.min(rem.length - 1, Math.floor(roll(21) * rem.length))];
          const isShiny = geoOwned[picked].n ? true : geoOwned[picked].s ? false : roll(22) < SHINY_FIRST;
          if (isShiny) geoOwned[picked].s = true;
          else geoOwned[picked].n = true;
          upcoming.push({ inTries: step + 1, key: picked, name: GEM_NAMES_ZH[picked] || picked, shiny: isShiny });
        } else {
          stoneDry++;
        }
      }
    }
    return { geodes, supremeGeodeStones: { currentOpened: geode4Cur, stock: Math.max(0, Math.floor(+stockArr[4] || 0)), dry: initStoneDry, nextRate: stoneNextRate, lockedByKalos: !kalosDone, upcoming } };
  }

  // 极速提醒检查（< 0.5 ms，绝不跑 5000 步大循环，供悬浮球与野生顶部条实时轮询）
  function predictQuickAlerts(save) {
    if (!save || typeof save !== 'object') return [];
    const nowMs = Date.now();
    const alerts = [];

    // 1. 蛋箱（O(4)）
    const penEggs = Array.isArray(save.pension?.eggs) ? save.pension.eggs : [];
    let readyEggs = 0, shinyEggs = 0;
    for (const egg of penEggs) {
      if (!egg) continue;
      if (egg.hatchAt && nowMs >= egg.hatchAt) readyEggs++;
      const baseR = 1 / 512;
      const spR = egg.sp ? (+egg.sp === 2 ? 1 / 16 : 0.1) : 0;
      const rate = (spR ? Math.max(spR, baseR) : baseR) * (egg.bx ? 2 : 1);
      const val = Number.isInteger(egg.k) ? fixedRoll(save, 'egg', egg.k, 0) : hashRoll(String(egg.uid ?? egg.laidAt));
      const isShiny = 'shiny' in egg ? !!egg.shiny : val < rate;
      if (isShiny) shinyEggs++;
    }
    if (readyEggs > 0) alerts.push({ level: 'ok', tab: 'eggs', text: `🥚 ${readyEggs} 颗蛋可孵化` });
    if (shinyEggs > 0) alerts.push({ level: 'shiny', tab: 'eggs', text: `✨ 蛋箱含 ${shinyEggs} 颗闪光蛋` });

    // 2. 在途地下（仅在有出征槽位时扫描）
    if (Array.isArray(save.under?.slots) && save.under.slots.length) {
      const runs = decodeActiveUndergroundRuns(save, nowMs);
      const doneUnder = runs.filter((r) => r.done).length;
      const shinyFossils = runs.reduce((s, r) => s + r.totals.fossils.filter((f) => f.shinyActual).length, 0);
      const plates = runs.reduce((s, r) => s + r.totals.plates.length, 0);
      if (doneUnder > 0) alerts.push({ level: 'ok', tab: 'geodes', text: `⛏️ ${doneUnder} 队地下已完成` });
      if (shinyFossils > 0) alerts.push({ level: 'shiny', tab: 'geodes', text: `🦴 地下含 ${shinyFossils} 块必闪化石!` });
      if (plates > 0) alerts.push({ level: 'purp', tab: 'geodes', text: `🏛️ 地下含 ${plates} 块石板` });
    }

    // 3. 当前小时正在刷新的未集齐 Mega Raid 天气（O(10)）
    const curSlot = Math.floor(nowMs / WEATHER_SLOT_MS);
    const activeRaids = [];
    for (const item of MEGA_CHAPTERS) {
      if (!item.when) continue;
      const done = item.shiny ? megaFound(save, item.key, true) : (megaFound(save, item.key, false) && megaFound(save, item.key, true));
      if (!done && megaRaidWeatherActive(item.key, curSlot, MEGA_CHAPTER_EVENT_RATE)) {
        activeRaids.push(item.name.replace('进化石', ''));
      }
    }
    if (activeRaids.length) alerts.push({ level: 'warn', tab: 'raids', text: `⚡ ${activeRaids.join('/')} Raid 天气进行中` });

    // 4. 隐藏点待拾
    const waitCount = save.mega?.wait ? Object.keys(save.mega.wait).length : 0;
    if (waitCount > 0) alerts.push({ level: 'purp', tab: 'spots', text: `❓ ${waitCount} 处隐藏点已出石待拾` });

    // 5. O(1) 缓存野怪近闪
    const w = predictWildNext(save);
    if (w.dex2x[0] && w.dex2x[0].inTries <= 30) {
      alerts.push({ level: 'shiny', tab: 'shiny', text: `✨ 满图鉴再打 ${w.dex2x[0].inTries} 只野怪必闪` });
    }

    // 6. 世界交换挂单预警（100% 必流拍提醒）
    if (save.tradeOut || (Array.isArray(save.worldOuts) && save.worldOuts.length)) {
      const outs = predictActiveWorldOuts(save, nowMs);
      const doomed = outs.filter((o) => o.willSucceed === false && !o.expired);
      if (doomed.length > 0) {
        alerts.push({ level: 'warn', tab: 'trade', text: `⚠️ 世界交换有 ${doomed.length} 单 100% 必流拍，可立即撤单` });
      }
      const readySoon = outs.filter((o) => o.willSucceed === true && !o.claimed && o.readyAt && o.readyAt <= nowMs);
      if (readySoon.length > 0) {
        alerts.push({ level: 'ok', tab: 'trade', text: `🤝 世界交换 ${readySoon.length} 单已可成交` });
      }
    }
    return alerts;
  }

  /* ======================================================================
   * 8. 世界交换（WorldTrade）1:1 成功率预测、市场热潮与已挂单 100% 透视
   * ==================================================================== */

  const WT_ALPHA = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const WT_MOOD_ZH = ['冷清', '正常', '活跃', '狂热'];
  const WT_HOUR_MS = 3600000;
  const _wtMoodCache = new Map();
  let _wtPrevoMap = null;
  let _wtKidsMap = null;

  function wtFnv32(str) {
    let h = 2166136261;
    const s = String(str);
    for (let i = 0; i < s.length; i++) {
      h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    }
    return h >>> 0;
  }

  function wtMulberry(seed) {
    let n = seed | 0;
    return function () {
      n = (n + 1831565813) | 0;
      let u = Math.imul(n ^ (n >>> 15), 1 | n);
      u = (u + Math.imul(u ^ (u >>> 7), 61 | u)) ^ u;
      return ((u ^ (u >>> 14)) >>> 0) / 4294967296;
    };
  }

  function wtHashUnit(str) {
    let q = wtFnv32(str);
    q ^= q >>> 15;
    q = Math.imul(q, 2246822507);
    q ^= q >>> 13;
    return (q >>> 0) / 4294967296;
  }

  function wtMeta() {
    return (global.PC_GAME_DATA || {}).worldTrade || null;
  }

  function wtBaseOfId(id) {
    const dex = (global.PC_GAME_DATA || {}).pokedex || {};
    return dex[id]?.base ?? id;
  }

  function wtEnsureEvoMaps() {
    if (_wtPrevoMap && _wtKidsMap) return;
    const evos = (global.PC_GAME_DATA || {}).evolutions || {};
    _wtPrevoMap = {};
    _wtKidsMap = {};
    for (const [fromStr, list] of Object.entries(evos)) {
      const fromId = Number(fromStr);
      if (!Array.isArray(list)) continue;
      for (const e of list) {
        const toId = Number(e?.to);
        if (!toId) continue;
        if (_wtPrevoMap[toId] == null) _wtPrevoMap[toId] = fromId;
        if (!_wtKidsMap[fromId]) _wtKidsMap[fromId] = [];
        if (!_wtKidsMap[fromId].includes(toId)) _wtKidsMap[fromId].push(toId);
      }
    }
  }

  function getTradeMoodLevel(tsMs) {
    const wt = wtMeta();
    const moods = wt?.config?.SHINY_MOOD;
    if (!Array.isArray(moods) || !moods.length) return -1;
    const hourIdx = Math.floor(Math.floor(tsMs / 60000) / 60);
    if (_wtMoodCache.has(hourIdx)) return _wtMoodCache.get(hourIdx);
    let lv = 1;
    const isoPrefix = new Date(hourIdx * WT_HOUR_MS).toISOString().slice(0, 13);
    if (Array.isArray(wt.config.SHINY_GOLDEN) && wt.config.SHINY_GOLDEN.includes(isoPrefix)) {
      lv = moods.length - 1;
    } else {
      let r = wtMulberry(wtFnv32('mood:' + hourIdx))();
      for (let i = 0; i < moods.length; i++) {
        if (r < moods[i][0]) { lv = i; break; }
        r -= moods[i][0];
      }
    }
    if (_wtMoodCache.size > 2000) _wtMoodCache.clear();
    _wtMoodCache.set(hourIdx, lv);
    return lv;
  }

  function getTradeMoodInfo(tsMs = Date.now()) {
    const wt = wtMeta();
    const moods = wt?.config?.SHINY_MOOD;
    const hourIdx = Math.floor(tsMs / WT_HOUR_MS);
    const level = getTradeMoodLevel(tsMs);
    const row = Array.isArray(moods) && level >= 0 ? moods[level] : [1, 1, 1];
    return {
      level,
      label: WT_MOOD_ZH[level] || '正常',
      mult: row[1] || 1,
      speed: row[2] || 1,
      hourStartMs: hourIdx * WT_HOUR_MS,
      hourEndMs: (hourIdx + 1) * WT_HOUR_MS,
    };
  }

  function getTradeMoodSchedule(nowMs = Date.now(), hours = 24) {
    const baseHour = Math.floor(nowMs / WT_HOUR_MS);
    const list = [];
    for (let i = 0; i < hours; i++) {
      list.push(getTradeMoodInfo((baseHour + i) * WT_HOUR_MS));
    }
    return list;
  }

  function calcTradeBaseScore(id) {
    const wt = wtMeta();
    const bid = wtBaseOfId(Number(id));
    const v = wt?.baseScores?.[bid];
    return Number.isFinite(v) ? v : 1;
  }

  function calcTradeMonScore(mon) {
    const base = calcTradeBaseScore(mon?.id);
    const ivVals = mon?.ivs && typeof mon.ivs === 'object' ? Object.values(mon.ivs) : [];
    const ivRatio = ivVals.length ? ivVals.reduce((a, b) => a + b, 0) / (31 * ivVals.length) : 0.5;
    const lv = Math.min(100, Math.max(1, Number(mon?.level) || 1));
    return base * (0.9 + 0.2 * (lv / 100)) * (0.9 + 0.2 * ivRatio);
  }

  function calcTradeShinyLastMult(nowMs = Date.now()) {
    const wt = wtMeta();
    const cfg = wt?.config;
    const pe = cfg?.SHINY_LAST || 1;
    if (!wt?.lastRegSince) return pe;
    const days = Math.max(0, Math.floor((nowMs - Date.parse(wt.lastRegSince)) / 86400000));
    return 1 + (pe - 1) * Math.pow(0.5, days / (cfg?.SHINY_LAST_HALF || Infinity));
  }

  function calcTradeShinyScore(id, nowMs = Date.now()) {
    const wt = wtMeta();
    const dex = (global.PC_GAME_DATA || {}).pokedex || {};
    const bid = wtBaseOfId(Number(id));
    const ch = (wt?.worldShiny || '')[bid - 1] || '-';
    const idx = WT_ALPHA.indexOf(ch);
    const raw = idx < 0 ? 1 : Math.exp((idx / 61) * 3.6 - 1.8);
    const isLast = dex[bid]?.region === (wt?.lastReg || 'kalos');
    return isLast ? raw * calcTradeShinyLastMult(nowMs) : raw;
  }

  function calcTradeRatio(giveMon, wantId, nowMs = Date.now()) {
    const gBase = calcTradeBaseScore(giveMon.id);
    const wBase = calcTradeBaseScore(wantId);
    const gLv = Math.min(100, Math.max(1, Number(giveMon.level) || 1));
    const gScale = calcTradeMonScore(giveMon) / Math.max(1e-9, gBase);
    const wScale = calcTradeMonScore({ id: wantId, level: gLv, ivs: null }) / Math.max(1e-9, wBase);
    return (calcTradeShinyScore(giveMon.id, nowMs) / Math.max(1e-9, calcTradeShinyScore(wantId, nowMs))) * gScale / Math.max(1e-9, wScale);
  }

  function calcTradeDelayMin(giveMon, wantId, nowMs = Date.now()) {
    const cfg = wtMeta()?.config;
    if (!cfg) return null;
    if (giveMon?.shiny) {
      const ratio = calcTradeRatio(giveMon, wantId, nowMs);
      const dem = (cfg.SHINY_DEMAND || []).filter((th) => ratio >= th).length;
      if (!dem) return null;
      return Math.max(cfg.MIN, cfg.BASE * Math.pow((cfg.SHINY_WAIT || 1.5) / 1.2 / ratio, cfg.K));
    }
    const wantMock = { id: wantId, level: giveMon?.level || 1, ivs: null };
    const d = Math.max(cfg.MIN, cfg.BASE * Math.pow(calcTradeMonScore(wantMock) / Math.max(1e-9, calcTradeMonScore(giveMon)), cfg.K));
    return d > cfg.MAX ? null : d;
  }

  function wtPickScalar(v, dem) {
    return (Array.isArray(v) ? v[dem ?? 2] : v) || 0;
  }

  function getTradeSameTierPool(save, speciesId) {
    const gd = global.PC_GAME_DATA || {};
    const dex = gd.pokedex || {};
    const wt = gd.worldTrade || {};
    const targetTier = dex[speciesId]?.tier ?? 0;
    const unlocked = getUnlockedRegionKeys(save);
    const noShiny = new Set(wt.online?.NO_SHINY || []);
    const questSet = new Set(wt.online?.QUEST || []);
    const dexOwned = save?.dex || {};
    const pool = [];
    for (const p of Object.values(dex)) {
      if (!p || p.id >= 10000) continue;
      if ((p.base ?? p.id) !== p.id) continue;
      if (p.tier !== targetTier || p.tier > 2) continue;
      if (p.legend || p.mega) continue;
      if (!unlocked.has(p.region || 'kanto')) continue;
      if (noShiny.has(p.id)) continue;
      if (questSet.has(p.id) && !dexOwned[p.id]) continue;
      pool.push(p.id);
    }
    return pool;
  }

  function getTradeOwnedShinyFamilySet(save, extraMon) {
    wtEnsureEvoMaps();
    const owned = new Set();
    const collect = (m) => {
      if (m && m.shiny && m.id) {
        owned.add(m.id);
        const bid = wtBaseOfId(m.id);
        if (bid !== m.id) owned.add(bid);
      }
    };
    const unpackSrc = save?.fmt === 2 && save?.mz?.m ? null : save?.mons;
    if (Array.isArray(unpackSrc)) {
      for (const m of unpackSrc) collect(m);
    } else if (save?.fmt === 2 && Array.isArray(save?.mz?.m)) {
      for (const row of save.mz.m) {
        if (Array.isArray(row) && row[7]?.shiny) {
          owned.add(row[1]);
          const bid = wtBaseOfId(row[1]);
          if (bid !== row[1]) owned.add(bid);
        }
      }
    }
    if (Array.isArray(save?.pension?.mons)) {
      for (const slot of save.pension.mons) collect(slot?.mon);
    }
    if (Array.isArray(save?.under?.slots)) {
      for (const s of save.under.slots) {
        for (const m of s?.mons || []) collect(m);
      }
    }
    collect(extraMon);

    const fam = new Set();
    for (const id of owned) {
      fam.add(id);
      for (let prev = _wtPrevoMap[id]; prev != null; prev = _wtPrevoMap[prev]) fam.add(prev);
      let cur = id;
      for (let kids = _wtKidsMap[cur] || []; kids.length === 1; kids = _wtKidsMap[cur] || []) {
        cur = kids[0];
        fam.add(cur);
      }
    }
    return fam;
  }

  function getTradeMissingShinyPool(save, giveMon) {
    const fam = getTradeOwnedShinyFamilySet(save, giveMon);
    const sameTier = getTradeSameTierPool(save, giveMon.id).filter((id) => id !== giveMon.id && id !== wtBaseOfId(giveMon.id));
    const missing = sameTier.filter((id) => !fam.has(id));
    return missing.length ? missing : sameTier;
  }

  function wtMystPick(order, pool, band, label, fallback) {
    const cfg = wtMeta()?.config?.SHINY_MYST;
    if (!cfg || !pool.length) return null;
    const [lo, hi] = cfg.BANDS[band] || [0, Infinity];
    const ratioOf = (tid) => 1 / Math.max(1e-9, calcTradeRatio(order.mon, tid, order.at || Date.now()));
    let cands = pool.filter((tid) => tid !== order.mon.id && ratioOf(tid) >= lo && ratioOf(tid) <= hi);
    if (!cands.length && fallback) {
      cands = pool.filter((tid) => tid !== order.mon.id).sort((a, b) => ratioOf(a) - ratioOf(b)).slice(0, 1);
    }
    if (!cands.length) return null;
    const r = wtMulberry(wtFnv32(`${order.id}:${label}`))();
    return cands[Math.floor(r * cands.length)];
  }

  function wtMedianFromDist(dist) {
    if (!dist.length) return null;
    dist.sort((a, b) => a[0] - b[0]);
    const total = dist.reduce((s, x) => s + x[1], 0);
    if (total <= 0) return null;
    let acc = 0;
    const half = total * 0.5;
    for (const [t, p] of dist) {
      acc += p;
      if (acc >= half) return t;
    }
    return dist[dist.length - 1][0];
  }

  function wtSimSpecifiedAt(startMs, cfg, dem, delay) {
    const tx = wtPickScalar(cfg.SHINY_TICK, dem);
    const tp = wtPickScalar(cfg.SHINY_TICK_P, dem);
    const tfArr = cfg.SHINY_TICK_FIRST;
    const tf = Array.isArray(tfArr) && tfArr[dem] != null ? tfArr[dem] : tp;
    const tr = cfg.SHINY_TICK_DECAY || 0;
    const ta = cfg.SHINY_AFTER ?? 1;
    const sure = !!(cfg.SHINY_SURE || [])[dem];
    const tt = (cfg.SHINY_TARGET || [])[dem] || 0;
    const life = cfg.SHINY_LIFE || 180;
    const slow = wtPickScalar(cfg.SHINY_SLOW, dem) || 1;
    const minT = wtPickScalar(cfg.SHINY_MIN, dem) || 0;
    const jitter = cfg.JITTER || 0;
    const cutoff = startMs + (life - 5) * 60000;
    const targetMs = tt ? startMs + tt * 60000 : Infinity;

    const samples = [-1, -0.5, 0, 0.5, 1];
    let probSum = 0;
    const dist = [];

    for (const s of samples) {
      const ga = 1 + s * jitter;
      const t0 = delay == null ? 0 : Math.max(minT, delay * slow) * ga;
      let ke = startMs;
      let surv = 1;
      for (let rt = 0; rt < 1000; rt++) {
        const sp = getTradeMoodInfo(ke).speed || 1;
        ke += ((rt === 0 && t0) || tx) * 60000 / sp;
        if (sure && ke > Math.min(targetMs, cutoff)) {
          dist.push([(Math.min(targetMs, cutoff) - startMs) / 60000, surv / samples.length]);
          probSum += surv;
          surv = 0;
          break;
        }
        if (ke > cutoff) break;
        const p = Math.min(1, Math.max(tp, tf * Math.pow(tr, rt)) * (ke > targetMs ? ta : 1));
        const hit = surv * p;
        dist.push([(ke - startMs) / 60000, hit / samples.length]);
        probSum += hit;
        surv *= (1 - p);
        if (surv < 1e-6) break;
      }
    }
    return {
      prob: sure ? 1 : Math.min(1, probSum / samples.length),
      sure,
      medianMin: wtMedianFromDist(dist),
    };
  }

  function wtSimMystAt(startMs, cfg, pop, dem) {
    const mc = cfg.SHINY_MYST;
    const life = cfg.SHINY_LIFE || 180;
    const sure = !!(cfg.SHINY_SURE || [])[dem];
    const cutoff = startMs + (life - 5) * 60000;
    const third = (life * 60000) / 3;
    const pTick = Math.min(1, (mc.P[0] || 0) + (mc.P[1] || 0) * pop);

    const samples = [0, 0.25, 0.5, 0.75, 1];
    let probSum = 0;
    const dist = [];

    for (const s of samples) {
      let cur = startMs;
      let surv = 1;
      for (let k = 0; k < 1000; k++) {
        const stepMin = k === 0
          ? mc.FIRST[0] + (mc.FIRST[1] - mc.FIRST[0]) * s
          : mc.EVERY[Math.min(2, Math.floor((cur - startMs) / third))];
        const sp = getTradeMoodInfo(cur).speed || 1;
        cur += (stepMin * 60000) / sp;
        if (cur > cutoff) {
          if (sure) {
            dist.push([(cutoff - startMs) / 60000, surv / samples.length]);
            probSum += surv;
          }
          break;
        }
        const hit = surv * pTick;
        dist.push([(cur - startMs) / 60000, hit / samples.length]);
        probSum += hit;
        surv *= (1 - pTick);
        if (surv < 1e-6) break;
      }
    }
    return {
      prob: sure ? 1 : Math.min(1, probSum / samples.length),
      sure,
      medianMin: wtMedianFromDist(dist),
    };
  }

  function estimateTradeOdds(save, giveMon, wantId, nowMs = Date.now(), opts = {}) {
    const cfg = wtMeta()?.config;
    const mood = getTradeMoodInfo(nowMs);
    if (!cfg || !giveMon || !giveMon.id) {
      return { kind: 'unknown', dem: 0, prob: 0, guaranteed: false, medianMin: null, mood };
    }
    const wantNum = Number(wantId) || 0;
    const shinyScore = calcTradeShinyScore(giveMon.id, nowMs);
    const monScore = calcTradeMonScore(giveMon);

    // 1. 普通（非闪光）挂单：延迟 ≤ MAX 即 100% 必成
    if (!giveMon.shiny) {
      const delay = calcTradeDelayMin(giveMon, wantNum, nowMs);
      const dem = delay == null ? 0 : delay <= 5 ? 3 : delay <= 20 ? 2 : 1;
      const jitter = cfg.JITTER || 0;
      if (delay == null) {
        return { kind: 'normal', dem: 0, prob: 0, guaranteed: false, medianMin: null, monScore, shinyScore, mood };
      }
      return {
        kind: 'normal',
        dem,
        prob: 1,
        guaranteed: true,
        medianMin: delay,
        minMin: delay * (1 - jitter),
        maxMin: delay * (1 + jitter),
        monScore,
        shinyScore,
        mood,
      };
    }

    // 2. 神秘闪光挂单（wantId === 0）
    if (wantNum === 0) {
      const pool = getTradeSameTierPool(save, giveMon.id).filter((id) => id !== giveMon.id && id !== wtBaseOfId(giveMon.id));
      const pop = pool.length ? pool.filter((id) => calcTradeRatio(giveMon, id, nowMs) > 1).length / pool.length : 0;
      const dem = pop >= (cfg.SHINY_MYST?.POP ?? 2 / 3) ? 3 : 2;
      const cur = wtSimMystAt(nowMs, cfg, pop, dem);
      let bestWindow = null;
      if (opts.withBestWindow && !cur.sure) {
        const baseHour = Math.floor(nowMs / WT_HOUR_MS);
        let best = null;
        for (let i = 1; i <= 24; i++) {
          const ts = (baseHour + i) * WT_HOUR_MS;
          const m = getTradeMoodInfo(ts);
          if (m.level < 2) continue;
          const sim = wtSimMystAt(ts, cfg, pop, dem);
          if (!best || sim.prob > best.prob + 0.001) {
            best = { startMs: ts, prob: sim.prob, medianMin: sim.medianMin, mood: m };
          }
        }
        if (best && best.prob - cur.prob >= 0.03) bestWindow = best;
      }
      return {
        kind: 'myst',
        dem,
        pop,
        prob: cur.prob,
        guaranteed: cur.sure,
        medianMin: cur.medianMin,
        monScore,
        shinyScore,
        mood,
        bestWindow,
      };
    }

    // 3. 指定闪光挂单
    const ratio = calcTradeRatio(giveMon, wantNum, nowMs);
    const dem = (cfg.SHINY_DEMAND || []).filter((th) => ratio >= th).length;
    if (!dem || !wtPickScalar(cfg.SHINY_TICK, dem)) {
      return { kind: 'shiny', dem: 0, ratio, prob: 0, guaranteed: false, medianMin: null, monScore, shinyScore, mood };
    }
    const delay = calcTradeDelayMin(giveMon, wantNum, nowMs);
    const cur = wtSimSpecifiedAt(nowMs, cfg, dem, delay);
    let bestWindow = null;
    if (opts.withBestWindow && !cur.sure) {
      const baseHour = Math.floor(nowMs / WT_HOUR_MS);
      let best = null;
      for (let i = 1; i <= 24; i++) {
        const ts = (baseHour + i) * WT_HOUR_MS;
        const m = getTradeMoodInfo(ts);
        if (m.level < 2) continue;
        const sim = wtSimSpecifiedAt(ts, cfg, dem, delay);
        if (!best || sim.prob > best.prob + 0.001) {
          best = { startMs: ts, prob: sim.prob, medianMin: sim.medianMin, mood: m };
        }
      }
      if (best && best.prob - cur.prob >= 0.03) bestWindow = best;
    }
    return {
      kind: 'shiny',
      dem,
      ratio,
      prob: cur.prob,
      guaranteed: cur.sure,
      medianMin: cur.medianMin,
      monScore,
      shinyScore,
      mood,
      bestWindow,
    };
  }

  function predictActiveWorldOuts(save, nowMs = Date.now()) {
    const dex = (global.PC_GAME_DATA || {}).pokedex || {};
    const cfg = wtMeta()?.config;
    const rawList = [save?.tradeOut, ...(Array.isArray(save?.worldOuts) ? save.worldOuts : [])].filter(Boolean);
    const out = [];

    for (const o of rawList) {
      if (!o || !o.mon) continue;
      const expired = !!(o.expires && nowMs >= o.expires);
      const base = {
        id: o.id || '',
        giveId: o.mon.id,
        giveName: dex[o.mon.id]?.name || `#${o.mon.id}`,
        giveShiny: !!o.mon.shiny,
        wantId: o.want ?? 0,
        wantName: (o.want ?? 0) === 0 ? '神秘闪光' : (dex[o.want]?.name || `#${o.want}`),
        isMyst: !!o.myst,
        dem: o.dem ?? null,
        expires: o.expires || 0,
        expired,
        willSucceed: null,
        readyAt: o.ready || 0,
        byPity: false,
        anyId: o.anyId || null,
        anyName: o.anyId ? (dex[o.anyId]?.name || `#${o.anyId}`) : null,
      };

      // 已确定结果
      if (o.ready && (!o.expires || o.ready < o.expires) && o.no !== true) {
        base.willSucceed = true;
        base.readyAt = o.ready;
        out.push(base);
        continue;
      }
      if (o.no === true) {
        base.willSucceed = false;
        out.push(base);
        continue;
      }

      // 普通单：挂单时已确定 ready
      if (!o.mon.shiny) {
        base.willSucceed = !!(o.ready && (!o.expires || o.ready < o.expires));
        base.readyAt = o.ready || 0;
        out.push(base);
        continue;
      }

      // 神秘闪光单（1:1 复刻 WorldTrade.ot()）
      if (o.myst && o.at && cfg?.SHINY_MYST) {
        const mc = cfg.SHINY_MYST;
        const cutoff = o.expires - 5 * 60000;
        const third = (o.expires - o.at) / 3;
        const pool = getTradeMissingShinyPool(save, o.mon);
        let cur = o.mt || o.at;
        let resolved = false;
        for (let k = o.mk || 0; k < 1000; k++) {
          const rng = wtMulberry(wtFnv32(`${o.id}:${k}`));
          const roll = rng();
          const stepMin = k
            ? mc.EVERY[Math.min(2, Math.floor((cur - o.at) / third))]
            : mc.FIRST[0] + (mc.FIRST[1] - mc.FIRST[0]) * rng();
          cur += (stepMin * 60000) / (getTradeMoodInfo(cur).speed || 1);
          if (cur > cutoff) {
            if (o.sure) {
              const pid = wtMystPick(o, pool, 2, 'end', true);
              if (pid) {
                base.willSucceed = true;
                base.readyAt = Math.round(cutoff);
                base.byPity = true;
                base.anyId = pid;
                base.anyName = dex[pid]?.name || `#${pid}`;
                resolved = true;
              }
            }
            if (!resolved) {
              base.willSucceed = false;
              resolved = true;
            }
            break;
          }
          if (roll < mc.P[0] + mc.P[1] * (o.pop || 0)) {
            const band = Math.min(2, Math.floor((cur - o.at) / third));
            const pid = wtMystPick(o, pool, band, `${k}:pick`, false);
            if (pid) {
              base.willSucceed = true;
              base.readyAt = Math.round(cur);
              base.anyId = pid;
              base.anyName = dex[pid]?.name || `#${pid}`;
              base.band = band;
              resolved = true;
              break;
            }
          }
        }
        if (!resolved) base.willSucceed = false;
        out.push(base);
        continue;
      }

      // 指定闪光单（1:1 复刻 Screens.trade se()）
      if (o.tx && o.at) {
        const cutoff = o.expires - 5 * 60000;
        const targetMs = o.tt ? o.at + o.tt * 60000 : Infinity;
        let ke = o.at;
        let resolved = false;
        for (let rt = 0; rt < 1000; rt++) {
          ke += ((rt === 0 && o.t0) || o.tx) * 60000 / (getTradeMoodInfo(ke).speed || 1);
          if (o.sure && ke > Math.min(targetMs, cutoff)) {
            base.willSucceed = true;
            base.readyAt = Math.round(Math.min(targetMs, cutoff));
            base.byPity = true;
            base.hitTick = rt;
            resolved = true;
            break;
          }
          if (ke > cutoff) {
            base.willSucceed = false;
            base.totalTicks = rt;
            resolved = true;
            break;
          }
          const th = Math.max(o.tp || 0, (o.tf ?? o.tp ?? 0) * Math.pow(o.tr ?? 0, rt)) * (ke > targetMs ? (o.ta ?? 1) : 1);
          if (wtHashUnit(`${o.id}:${rt}`) < th) {
            base.willSucceed = true;
            base.readyAt = Math.round(ke);
            base.hitTick = rt;
            resolved = true;
            break;
          }
        }
        if (!resolved) base.willSucceed = false;
      } else {
        base.willSucceed = false;
      }
      out.push(base);
    }
    return out;
  }

  // ---- 地下出征历史记录（本地独立 key 存储，默认保留最近 30 次，绝不触碰游戏存档）----
  const UG_HIST_KEY = 'pc-aio-under-history-v1';
  const UG_HIST_MAX = 30;
  let _lastHistFp = '';

  function _readUgHistStore() {
    try {
      if (typeof localStorage === 'undefined') return { v: 1, bySeed: {} };
      const raw = localStorage.getItem(UG_HIST_KEY);
      if (!raw) return { v: 1, bySeed: {} };
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object' && obj.bySeed && typeof obj.bySeed === 'object') return obj;
    } catch (_) {}
    return { v: 1, bySeed: {} };
  }

  function _writeUgHistStore(store) {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(UG_HIST_KEY, JSON.stringify(store));
    } catch (_) {}
  }

  function recordUndergroundRuns(save, nowMs = Date.now()) {
    if (!save || typeof save !== 'object') return [];
    const seed = trainerSeed(save);
    if (!seed || seed === ':') return [];

    const slots = Array.isArray(save.under?.slots) ? save.under.slots : [];
    const fp = `${seed}|${slots.map((s) => `${s?.id || ''}:${s?.recalled ?? ''}:${s?.end ?? ''}:${s?.res?.floors ?? ''}`).join(',')}|${save.fossilN ?? 0}`;
    const store = _readUgHistStore();
    const list = Array.isArray(store.bySeed[seed]) ? store.bySeed[seed] : [];

    // 快速指纹跳过（仅在无未结算状态变化时跳过写入）
    const hasUnclaimed = list.some((x) => x.status === 'running' || x.status === 'done');
    if (fp === _lastHistFp && !hasUnclaimed) return list;

    const decoded = slots.length ? decodeActiveUndergroundRuns(save, nowMs) : [];
    const activeIds = new Set();
    let changed = false;

    const byId = new Map(list.map((e) => [e.id, e]));

    for (const run of decoded) {
      if (!run.id) continue;
      activeIds.add(run.id);
      const status = run.recalled ? 'recalled' : run.done ? 'done' : 'running';
      const endTs = run.recalledAt ?? run.end ?? nowMs;
      const durationMin = run.start > 0 && endTs >= run.start ? Math.max(1, Math.round((endTs - run.start) / 60000)) : 0;
      const cleared = run.finalFloors >= run.from ? run.finalFloors - run.from + 1 : 0;
      const nextEntry = {
        id: run.id,
        themeKey: run.themeKey,
        themeName: run.themeName,
        from: run.from,
        finalFloors: run.finalFloors,
        cleared,
        start: run.start || nowMs,
        end: endTs,
        recalled: !!run.recalled,
        status,
        durationMin,
        fbPct: run.fbPct || 0,
        team: run.teamDetails || [],
        totals: {
          money: run.totals.money || 0,
          shards: run.totals.shards || 0,
          geodes: Array.isArray(run.totals.geodes) ? [...run.totals.geodes] : [0, 0, 0, 0, 0],
          plates: (run.totals.plates || []).map((p) => ({ floor: p.floor, type: p.type, typeZh: p.typeZh })),
          fossils: (run.totals.fossils || []).map((f) => ({ floor: f.floor, id: f.id, name: f.name, shinyActual: !!f.shinyActual })),
          items: { ...(run.totals.items || {}) },
        },
        updatedAt: nowMs,
      };
      const prev = byId.get(run.id);
      if (
        !prev ||
        prev.status !== nextEntry.status ||
        prev.finalFloors !== nextEntry.finalFloors ||
        prev.totals?.money !== nextEntry.totals.money ||
        prev.totals?.shards !== nextEntry.totals.shards
      ) {
        byId.set(run.id, nextEntry);
        changed = true;
      }
    }

    // 已经从 under.slots 消失的旧记录，标记为已领取（claimed）
    for (const entry of byId.values()) {
      if (!activeIds.has(entry.id) && entry.status !== 'claimed') {
        entry.status = 'claimed';
        entry.updatedAt = nowMs;
        changed = true;
      }
    }

    const sorted = [...byId.values()]
      .sort((a, b) => (b.start || 0) - (a.start || 0))
      .slice(0, UG_HIST_MAX);

    _lastHistFp = fp;
    if (changed) {
      store.bySeed[seed] = sorted;
      _writeUgHistStore(store);
    }
    return sorted;
  }

  function getUndergroundHistory(save) {
    const store = _readUgHistStore();
    const seed = save ? trainerSeed(save) : '';
    if (seed && seed !== ':' && Array.isArray(store.bySeed[seed])) {
      return store.bySeed[seed];
    }
    // 兜底：若存档无 seed 则合并展示全部
    return Object.values(store.bySeed)
      .flat()
      .sort((a, b) => (b.start || 0) - (a.start || 0))
      .slice(0, UG_HIST_MAX);
  }

  function clearUndergroundHistory(save) {
    const store = _readUgHistStore();
    const seed = save ? trainerSeed(save) : '';
    if (seed && seed !== ':') {
      delete store.bySeed[seed];
    } else {
      store.bySeed = {};
    }
    _lastHistFp = '';
    _writeUgHistStore(store);
  }

  global.PCPredictor = {
    predictAll,
    predictUndergroundLocalRun,
    predictTasteRolls,
    predictWildNext,
    predictFossilNext,
    predictEggsOnly,
    predictGeodesOnly,
    predictCasino,
    predictTowerEggs,
    decodeActiveUndergroundRuns,
    predictQuickAlerts,
    recordUndergroundRuns,
    getUndergroundHistory,
    clearUndergroundHistory,
    getTradeMoodInfo,
    getTradeMoodSchedule,
    calcTradeBaseScore,
    calcTradeMonScore,
    calcTradeShinyScore,
    calcTradeDelayMin,
    estimateTradeOdds,
    predictActiveWorldOuts,
    itemNameZh,
    UNDER_THEMES,
    getUnderThemes,
    getUnderThemeByKey,
    TASTE_META,
  };
})(typeof window !== 'undefined' ? window : globalThis);
