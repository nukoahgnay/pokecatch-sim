/* ==========================================================================
 * Poké'Catch 全量可预测机制引擎（1:1 复刻 v0.6.252 实机 PRNG）
 * 覆盖：野生超级石 / 隐藏点「？」超级石 / 章节 Mega Raid + 72h 天气表 /
 *       地下 5 种晶洞 + 至尊晶洞超级石 / 野生遇闪 / 化石闪 / 培育屋孵蛋闪 / 推币机天降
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

  const TYPE_ZH = {
    normal: '一般', fire: '火', water: '水', grass: '草', electric: '电', ice: '冰',
    fighting: '格斗', poison: '毒', ground: '地面', flying: '飞行', psychic: '超能力',
    bug: '虫', rock: '岩石', ghost: '幽灵', dragon: '龙', dark: '恶', steel: '钢', fairy: '妖精',
  };
  const TIER_ZH = ['普通', '罕见', '稀有', '传说', '至尊'];
  const WEATHER_ZH = {
    day: '白天', night: '夜晚', rain: '雨天', storm: '暴风雨',
    sun: '晴天', snow: '下雪', blizzard: '暴风雪', gale: '强风', fog: '浓雾',
  };

  const GEM_NAMES_ZH = {
    venusaurite: '妙蛙花进化石',
    'charizardite-x': '喷火龙进化石X',
    'charizardite-y': '喷火龙进化石Y',
    blastoisinite: '水箭龟进化石',
    beedrillite: '大针蜂进化石',
    pidgeotite: '大比鸟进化石',
    alakazite: '胡地进化石',
    slowbronite: '呆壳兽进化石',
    gengarite: '耿鬼进化石',
    kangaskhanite: '袋兽进化石',
    pinsirite: '凯罗斯进化石',
    gyaradosite: '暴鲤龙进化石',
    aerodactylite: '化石翼龙进化石',
    ampharosite: '电龙进化石',
    steelixite: '大钢蛇进化石',
    scizorite: '巨钳螳螂进化石',
    heracronite: '赫拉克罗斯进化石',
    houndoominite: '黑鲁加进化石',
    tyranitarite: '班基拉斯进化石',
    sceptilite: '蜥蜴王进化石',
    blazikenite: '火焰鸡进化石',
    swampertite: '巨沼怪进化石',
    gardevoirite: '沙奈朵进化石',
    sablenite: '勾魂眼进化石',
    mawilite: '大嘴娃进化石',
    aggronite: '波士可多拉进化石',
    medichamite: '恰雷姆进化石',
    manectite: '雷电兽进化石',
    sharpedonite: '巨牙鲨进化石',
    cameruptite: '喷火驼进化石',
    altarianite: '七夕青鸟进化石',
    banettite: '诅咒娃娃进化石',
    absolite: '阿勃梭鲁进化石',
    glalitite: '冰鬼护进化石',
    salamencite: '暴飞龙进化石',
    metagrossite: '巨金怪进化石',
    lopunnite: '长耳兔进化石',
    garchompite: '烈咬陆鲨进化石',
    lucarionite: '路卡利欧进化石',
    abomasite: '暴雪王进化石',
    galladite: '艾路雷朵进化石',
    audinite: '差不多娃娃进化石',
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
    'fire-stone': '火之石', 'water-stone': '水之石', 'thunder-stone': '雷之石',
    'leaf-stone': '叶之石', 'moon-stone': '月之石', 'sun-stone': '日之石',
    'shiny-stone': '光之石', 'dusk-stone': '暗之石', 'dawn-stone': '觉醒之石', 'ice-stone': '冰之石',
  };

  function monNameZh(id) {
    const gd = global.PC_GAME_DATA || {};
    return gd.pokedex?.[String(id)]?.name || gd.zhNames?.[String(id)] || gd.dex?.[String(id)]?.nameZh || gd.dex?.[String(id)]?.name || `#${id}`;
  }

  function megaFound(save, key, shiny) {
    const bucket = shiny ? save?.mega?.s : save?.mega?.g;
    const v = bucket?.[key];
    if (Array.isArray(v)) return (v[0] || 0) + (v[1] || 0) > 0;
    return (v || 0) > 0;
  }

  function buildGeodePools(save) {
    const gd = global.PC_GAME_DATA || {};
    const dex = gd.pokedex || gd.dex || {};
    const pools = [new Set(), new Set(), new Set(), new Set(), new Set()];

    // 按实机 a.Underground.gemPool / gemKinds 顺序：按图鉴号升序遍历已解锁地区物种（1..721）
    const regions = Array.isArray(gd.regions) ? gd.regions : [];
    const badges = new Set(save?.adv?.badges || []);
    const doneKeys = new Set();
    for (const r of regions) {
      if (r.champBadge && badges.has(r.champBadge)) doneKeys.add(r.key);
    }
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

    // 玩家已拥有的阿尔宙斯石板形态补充进传说池（tier 3）
    const ownedMons = Array.isArray(save?.mons) ? save.mons : [];
    for (const m of ownedMons) {
      const sp = dex[m?.id];
      if (sp && sp.single === 493 && sp.id !== 493 && Array.isArray(sp.types)) {
        for (const tp of sp.types) pools[3].add(`${tp}:3`);
      }
    }

    // 至尊晶洞池（tier 4）：8 只至尊传说 Mega 的属性顺序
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
    return `${mm}-${dd} ${hh}:00`;
  }

  function predictAll(save) {
    if (!save || typeof save !== 'object') return null;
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
      const pityFrom = DROP_PITY.FROM[item.rate] ?? Math.round(1.5 / item.rate);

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
        battlesLeft,
        waiting,
        done,
        upcoming,
      };
    });

    // 3. 章节 Mega Raid（v0.6.252 保底递增 + 必闪 + 未来 72h 天气表）
    const nowMs = Date.now();
    const curSlot = Math.floor(nowMs / WEATHER_SLOT_MS);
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
        for (let h = 0; h < 72 && windows.length < 4; h++) {
          const s = curSlot + h;
          if (megaRaidWeatherActive(g, s, MEGA_CHAPTER_EVENT_RATE)) {
            windows.push({ inHours: h, timeStr: formatTsLocal(s * WEATHER_SLOT_MS) });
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
        done,
        windows,
        upcomingDrops,
      };
    });

    // 4. 地下晶洞 + 至尊晶洞超级石（v0.6.252 保底递增）
    const geodePools = buildGeodePools(save);
    const openedArr = Array.isArray(save.under?.opened) ? save.under.opened : [0, 0, 0, 0, 0];
    const stockArr = Array.isArray(save.under?.geodes) ? save.under.geodes : [0, 0, 0, 0, 0];
    const geodes = [0, 1, 2, 3, 4].map((tier) => {
      const cur = Math.max(0, Math.floor(+openedArr[tier] || 0));
      const stock = Math.max(0, Math.floor(+stockArr[tier] || 0));
      const preview = [];
      for (let step = 0; step < 15; step++) {
        const idx = cur + step;
        const roll = (sub) => fixedRoll(save, `geode${tier}`, idx, sub);
        let finalTier = tier;
        while (finalTier < 3 && roll(finalTier) < GEODE_UP[finalTier]) finalTier++;
        let poolTier = finalTier;
        while (poolTier > 0 && !geodePools[poolTier].length) poolTier--;
        const pool = geodePools[poolTier];
        const gemKey = pool[Math.floor(roll(9) * pool.length)] || 'normal:0';
        const [gType, gTierStr] = gemKey.split(':');
        preview.push({
          inTries: step + 1,
          upgraded: finalTier > tier,
          gemLabel: `${TYPE_ZH[gType] || gType}·${TIER_ZH[+gTierStr] || gTierStr}`,
        });
      }
      return { tier, name: `${TIER_ZH[tier]}晶洞`, currentOpened: cur, stock, preview };
    });

    const geode4Cur = Math.max(0, Math.floor(+openedArr[4] || 0));
    const geoOwned = {};
    for (const k of GEODE_MEGA_STONES.KEYS) geoOwned[k] = { n: megaFound(save, k, false), s: megaFound(save, k, true) };
    const geoRem = () => GEODE_MEGA_STONES.KEYS.filter((k) => !(geoOwned[k].n && geoOwned[k].s));
    const anyGeoOwned = GEODE_MEGA_STONES.KEYS.some((k) => geoOwned[k].n || geoOwned[k].s);
    let stoneDry = Number.isFinite(save.under?.stoneDry)
      ? Math.max(0, Math.floor(save.under.stoneDry))
      : (anyGeoOwned ? 0 : geode4Cur);
    const supremeGeodeStones = [];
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
      if (r < BASE_SHINY_RATE && fossilHits.base.length < 5) fossilHits.base.push({ inTries: step + 1, rollIndex: idx });
      if (r < BASE_SHINY_RATE * 2 && fossilHits.dex2x.length < 8) fossilHits.dex2x.push({ inTries: step + 1, rollIndex: idx });
      if (fossilHits.base.length >= 5 && fossilHits.dex2x.length >= 8) break;
    }

    // 6. 培育屋孵蛋闪光
    const pen = save.pension || {};
    const curEggs = (Array.isArray(pen.eggs) ? pen.eggs : []).map((egg, i) => {
      const baseR = 1 / 512;
      const spR = egg.sp ? (+egg.sp === 2 ? 1 / 16 : 0.1) : 0;
      const rate = (spR ? Math.max(spR, baseR) : baseR) * (egg.bx ? 2 : 1);
      const val = Number.isInteger(egg.k) ? fixedRoll(save, 'egg', egg.k, 0) : hashRoll(String(egg.uid ?? egg.laidAt));
      const isShiny = 'shiny' in egg ? !!egg.shiny : val < rate;
      return { slot: i + 1, species: monNameZh(egg.id), isShiny, rateLabel: `1/${Math.round(1 / rate)}` };
    });
    const laid = Number.isFinite(pen.laid)
      ? pen.laid
      : (+save.stats?.hatched || 0) + (Array.isArray(pen.eggs) ? pen.eggs.length : 0);
    const eggNext = { normal: [], normalBerry: [], shinyParent: [], shinyParentBerry: [] };
    for (let step = 0; step < 4000; step++) {
      const idx = laid + step;
      const r = fixedRoll(save, 'egg', idx, 0);
      if (r < 1 / 512 && eggNext.normal.length < 6) eggNext.normal.push({ inEggs: step + 1, k: idx });
      if (r < 1 / 256 && eggNext.normalBerry.length < 8) eggNext.normalBerry.push({ inEggs: step + 1, k: idx });
      if (r < 1 / 16 && eggNext.shinyParent.length < 10) eggNext.shinyParent.push({ inEggs: step + 1, k: idx });
      if (r < 1 / 8 && eggNext.shinyParentBerry.length < 12) eggNext.shinyParentBerry.push({ inEggs: step + 1, k: idx });
      if (eggNext.normal.length >= 6) break;
    }

    // 7. 推币机天降（v0.6.251 every: 50）
    const pushK = Math.max(0, Math.floor(+(save.casino?.push?.k || 0)));
    const pushSky = [];
    for (let step = 0; step < 25; step++) {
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

    let totalNormal = 0, totalShiny = 0;
    for (const k of Object.keys(GEM_NAMES_ZH)) {
      if (megaFound(save, k, false)) totalNormal++;
      if (megaFound(save, k, true)) totalShiny++;
    }

    return {
      meta: {
        trainerName: save.trainer?.name || '训练家',
        seed,
        battles,
        wildN,
        fossilN,
        laidEggs: laid,
        pushK,
        totalMegaNormal: totalNormal,
        totalMegaShiny: totalShiny,
        totalMegaTypes: Object.keys(GEM_NAMES_ZH).length,
      },
      megaDrops,
      megaSpots,
      megaRaids,
      geodes,
      supremeGeodeStones: {
        currentOpened: geode4Cur,
        stock: Math.max(0, Math.floor(+stockArr[4] || 0)),
        status: GEODE_MEGA_STONES.KEYS.map((k) => ({
          key: k, name: GEM_NAMES_ZH[k] || k,
          hasNormal: megaFound(save, k, false), hasShiny: megaFound(save, k, true),
        })),
        upcoming: supremeGeodeStones,
      },
      wildHits,
      fossilHits,
      eggs: { current: curEggs, laid, next: eggNext },
      pushSky,
    };
  }

  global.PCPredictor = { predictAll };
})(window);
