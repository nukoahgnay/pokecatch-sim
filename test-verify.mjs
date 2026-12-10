// 1:1 真实游戏引擎交叉校验测试
// 直接在 Node VM 里跑 pokecatch-online.app 的真实 Adventure 引擎，
// 与 src/engine.js 对比属性、Boss 血量、同种子逐场战斗结果以及自动配队器！

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runGameCoreInSandbox } from './sync-data.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, 'src/game-data.json'), 'utf8'));
const { createEngine, createRng, unpackSave } = require('./src/engine.js');
const engine = createEngine(DATA);

// 找到 app.js / lang-zh.js（优先用命令行 --from-dir，否则默认读 data/live-app.js 与 data/live-lang-zh.js）
const dirIdx = process.argv.indexOf('--from-dir');
const appPath = dirIdx >= 0
  ? path.join(process.argv[dirIdx + 1], 'app.js')
  : path.join(__dirname, 'data/live-app.js');
const zhPath = dirIdx >= 0
  ? path.join(process.argv[dirIdx + 1], 'lang-zh.js')
  : path.join(__dirname, 'data/live-lang-zh.js');
if (!fs.existsSync(appPath) || !fs.existsSync(zhPath)) {
  console.error(
    `[verify] 缺少实机脚本缓存文件：\n  ${appPath}\n  ${zhPath}\n` +
    `请先运行 "npm run sync:force"（或 "node sync-data.mjs --force"）拉取最新官网脚本后再执行校验。`
  );
  process.exit(1);
}
const appCode = fs.readFileSync(appPath, 'utf8');
const zhCode = fs.readFileSync(zhPath, 'utf8');
const { G, win } = runGameCoreInSandbox(appCode, zhCode);

// 初始化真实游戏状态
G.Game.load();
G.Game.S.adv = {
  chapter: 0,
  unlocked: 99,
  badges: ['Maître Kanto', 'Maître Johto', 'Maître Hoenn', 'Maître Sinnoh', 'Maître Unys', 'Forêt'],
  nodes: [],
  node: 0,
  battle: null,
  gifts: {},
  capture: { on: false },
};
G.Game.S.autoSwitch = false;
G.Game.S.under = { day: null, sent: 0, used: {}, slots: [], gems: {} };

// 构造辅助函数：在真实游戏里运行一场神兽战（使用指定 Math.random）
function runRealGameBattle(teamInputs, boss, eliteTier, isNight, rngSeed) {
  const rng = createRng(rngSeed);
  win.Math.random = rng;
  G.DAYTIME.force(isNight ? 'night' : 'day');
  G.WEATHER.force('clear');

  // 写入玩家盒子与队伍
  G.Game.S.mons = teamInputs.map((m, idx) => ({
    uid: m.uid || `ally:${idx}`,
    id: m.id,
    level: m.level,
    xp: 0,
    shiny: !!m.shiny,
    rank: m.rank || 0,
    taste: m.taste ? JSON.parse(JSON.stringify(m.taste)) : undefined,
    ban: m.ban ? [...m.ban] : undefined,
    reg: 'kanto',
    hp: null,
  }));
  G.Game.S.team = G.Game.S.mons.map((m) => m.uid);
  G.Game.S.road = [...G.Game.S.team];
  G.Game.S.eventTeams = {};
  delete G.Game.S.link;

  // 解锁所有前置以允许进入
  const z = G.LegendZones.get(boss.zoneId);
  const foeId = boss.foeId;
  const zoneLevel = eliteTier ? G.CONFIG.MAX_LEVEL : z.level;

  const node = {
    name: z.zone,
    bg: z.bg,
    fallback: z.fallback,
    scene: z.scene,
    sky: z.sky,
    habitat: z.habitat,
    ch: 0,
    type: 'static',
    id: foeId,
    level: zoneLevel,
    zone: z.id,
    ...('weather' in z ? { weather: z.weather } : {}),
    ...(eliteTier ? { elite: eliteTier } : {}),
  };

  G.Game.S.adv.zone = {
    id: z.id,
    foe: foeId,
    level: zoneLevel,
    back: 0,
    ...(eliteTier ? { elite: eliteTier } : {}),
  };
  G.Game.S.adv.nodes = [node];
  G.Game.S.adv.node = 0;
  G.Game.S.adv.battle = null;
  G.Game.S.adv.pending = null;
  G.Game.S.elite = {};
  // 标记已拥有图鉴，确保进入普通/精英逻辑无碍
  G.Game.S.dex[foeId] = { caught: 1, n: 1 };

  G.Game.healTeam();

  // 第 1 步触发 battleStart（推进模拟时钟绕过 30 步/秒节流桶）
  win.__now += 5000;
  G.Adventure.step();
  const b = G.Game.S.adv.battle;
  assert.ok(b, '真实引擎未成功进入战斗');
  const realBossMaxHp = G.Game.maxHp(b.enemies[0]);

  let won = false;
  let guard = 0;
  let finalTurns = 0;
  let finalBossHp = b.enemies[0].hp;

  while (G.Game.S.adv.battle && guard++ < 5000) {
    win.__now += 1000;
    const evs = G.Adventure.step();
    finalTurns = b.turn;
    finalBossHp = b.enemies[0].hp;
    for (const ev of evs) {
      if (ev.type === 'victory' || ev.type === 'eliteWin') won = true;
    }
  }
  assert.ok(guard < 5000, '真实引擎陷入死循环');
  const survivors = G.Game.S.mons.filter((m) => G.Game.curHp(m) > 0).length;
  return { won, turns: finalTurns, bossHpLeft: finalBossHp, bossMaxHp: realBossMaxHp, survivors };
}

/* ======================================================================
 * 测试 1：基础数值、味道、Rank、闪光、Boss 血量 100% 精准一致
 * ==================================================================== */

const sampleTeam = [
  { uid: 'u1', id: 248, level: 100, shiny: true, rank: 3, taste: { h: 'spa', up: { atk: 25, spe: 10 }, sw: {}, n: 30 } }, // 班基拉斯
  { uid: 'u2', id: 625, level: 100, shiny: false, rank: 2, taste: { h: 'spa', up: { atk: 18 }, sw: {}, n: 18 } },          // 劈斩司令
  { uid: 'u3', id: 464, level: 95, shiny: false, rank: 5 },                                                                // 超甲狂犀
  { uid: 'u4', id: 212, level: 100, shiny: true, rank: 0, ban: ['fury-cutter'] },                                          // 巨钳螳螂
  { uid: 'u5', id: 286, level: 100, shiny: false, rank: 1 },                                                               // 斗笠菇（蘑菇孢子）
  { uid: 'u6', id: 64602, level: 100, shiny: false, rank: 4, taste: { h: 'atk', up: { spa: 25 }, sw: {}, n: 25 } },        // 焰白酋雷姆
];

const testCases = [
  { key: '150:150', elite: 5, night: false },   // 超梦 精英V
  { key: '150:150', elite: 1, night: false },   // 超梦 精英I
  { key: '250:250', elite: 3, night: false },   // 凤王 精英III（神圣之火灼伤）
  { key: '382:382', elite: 5, night: false },   // 盖欧卡 精英V（暴雨天气）
  { key: '383:383', elite: 4, night: false },   // 固拉多 精英IV（烈日天气）
  { key: '483:483', elite: 5, night: false },   // 帝牙卢卡 精英V
  { key: '484:484', elite: 5, night: true },    // 帕路奇亚 精英V（夜晚暗/幽灵加成）
  { key: '48701:48701', elite: 5, night: false }, // 骑拉帝纳起源 精英V
  { key: '386:38601', elite: 2, night: false }, // 代欧奇希斯攻击形态 精英II
  { key: '145:145', elite: 0, night: false },   // 闪电鸟 普通模式（带气场 Aura！）
  { key: '64602:64602', elite: 5, night: false }, // 焰白酋雷姆 精英V
  { key: '245:245', elite: 3, night: false },   // 水君（游走神兽）精英III
];

// 先检查每只宝可梦的 6 项面板与 maxHp（含 E1 超阶压制、E5 满阶与异色 Mega 地区异色图鉴加成）
const sampleDex = {};
for (let id = 1; id <= 151; id++) sampleDex[id] = { caught: 1, shiny: 1 }; // 关都满闪 +20%，卡洛斯 0%
G.Game.S.dex = { ...sampleDex };
engine.setShinyDexSave({ dex: sampleDex });
const megaCharX = { uid: 'mcx', id: 70061, level: 100, shiny: true, rank: 5 };
const testTeamCheck = [...sampleTeam, megaCharX];
G.Game.S.mons = testTeamCheck.map((m) => ({ ...m, xp: 0, reg: 'kanto', hp: null }));
for (const tierCheck of [1, 5]) {
  G.Game.S.adv.zone = { id: 150, foe: 150, level: 100, back: 0, elite: tierCheck };
  for (const m of testTeamCheck) {
    const realSt = G.Game.statsOf(m);
    const simSt = engine.statsOf(m, 100, tierCheck);
    assert.deepEqual(simSt, { ...realSt }, `面板不一致 id=${m.id} E${tierCheck}`);
    assert.equal(engine.maxHpOf(m, 100, true, tierCheck), G.Game.maxHp(m), `maxHp 不一致 id=${m.id} E${tierCheck}`);
  }
}
G.Game.S.dex = {};
engine.setShinyDexSave({ dex: {} });
console.log('[PASS] 全部宝可梦（含 E1 超阶折算 + 异色超级喷火龙X按关都闪图鉴加成）6 维面板与 maxHp 100% 逐字一致');

/* ======================================================================
 * 测试 2：同种子逐场战斗 1:1 完全对齐（HP、回合、胜负、存活数全相等）
 * ==================================================================== */

let totalChecked = 0;
let exactMatches = 0;
for (const tc of testCases) {
  const boss = DATA.bosses.find((b) => b.key === tc.key);
  assert.ok(boss, `找不到 Boss ${tc.key}`);
  for (const seed of [101, 202, 303]) {
    totalChecked++;
    const real = runRealGameBattle(sampleTeam, boss, tc.elite, tc.night, seed);
    // 真实游戏在 Ft() 生成敌方 uid 时会消耗 1 次 Math.random()，这里先对齐 1 次
    const simRng = createRng(seed);
    simRng();
    const sim = engine.simulateOneBattle(sampleTeam, boss, {
      eliteTier: tc.elite,
      isNight: tc.night,
      rng: simRng,
      meter: true,
    });
    assert.equal(sim.bossMaxHp, real.bossMaxHp, `[${tc.key} E${tc.elite}] bossMaxHp 不一致`);
    assert.equal(sim.won, real.won, `[${tc.key} E${tc.elite} seed=${seed}] won 不一致: sim=${sim.won} real=${real.won}`);
    assert.equal(sim.turns, real.turns, `[${tc.key} E${tc.elite} seed=${seed}] turns 不一致: sim=${sim.turns} real=${real.turns}`);
    assert.equal(sim.bossHpLeft, real.bossHpLeft, `[${tc.key} E${tc.elite} seed=${seed}] bossHpLeft 不一致: sim=${sim.bossHpLeft} real=${real.bossHpLeft}`);
    assert.equal(sim.survivors, real.survivors, `[${tc.key} E${tc.elite} seed=${seed}] survivors 不一致: sim=${sim.survivors} real=${real.survivors}`);
    exactMatches++;
  }
}
console.log(`[PASS] ${exactMatches}/${totalChecked} 场真实跨神兽/精英 I~V/天气/气场/异常状态战斗 100% 逐数值完全一致！`);

/* ======================================================================
 * 测试 3：自动高胜率配队搜索（性能与规则合规）
 * ==================================================================== */

const mockBoxIds = [
  3, 6, 9, 59, 65, 68, 94, 130, 131, 143, 149,
  212, 214, 229, 242, 248, 254, 257, 260, 282, 286, 289, 306, 330, 350, 373, 376,
  392, 395, 398, 405, 407, 445, 448, 461, 462, 464, 466, 467, 468, 473, 475,
  530, 534, 553, 555, 571, 609, 612, 625, 635, 637,
  // 几只神兽
  150, 250, 382, 383, 384, 483, 48701, 64602,
];
const mockBox = mockBoxIds.map((id, i) => ({
  uid: `box_${i}_${id}`,
  id,
  level: 100,
  shiny: i % 7 === 0,
  rank: i % 4,
  taste: i % 3 === 0 ? { h: 'def', up: { atk: 15, spa: 15 }, sw: {}, n: 15 } : null,
}));

const mewtwo = DATA.bosses.find((b) => b.key === '150:150');
const t0 = Date.now();
const bestTeams = engine.findBestTeams(mockBox, mewtwo, {
  eliteTier: 5,
  fastRuns: 60,
  verifyRuns: 200,
  topK: 3,
});
const dt = Date.now() - t0;
assert.ok(bestTeams.length > 0, '自动配队返回为空');
for (const rec of bestTeams) {
  const check = engine.validateTeam(rec.mons, 5);
  assert.ok(check.ok, '推荐阵容违反精英规则: ' + check.errors.join(', '));
}
console.log(`[PASS] 自动配队完成（60只盒子 → 超梦精英V，耗时 ${dt}ms）：`);
bestTeams.forEach((r, idx) => {
  const names = r.mons.map((m) => `${DATA.pokedex[m.id].name}(R${m.rank}${m.shiny ? '★' : ''})`).join(' + ');
  console.log(`  Top ${idx + 1}: 胜率 ${(r.stats.winRate * 100).toFixed(1)}% | 平均${r.stats.avgTurns.toFixed(1)}回合 | ${names}`);
});

/* ======================================================================
 * 测试 4：SaveWire fmt:2 存档解包验证
 * ==================================================================== */

const packedSample = {
  v: 2,
  fmt: 2,
  trainer: { name: 'Tester', id: '00001' },
  team: ['m0000001abc'],
  elite: { 150: { t: 3 } },
  mz: {
    r: ['kanto', 'unova'],
    w: ['Route 1'],
    m: [
      ['m0000001abc', 248, 100, 0, 0, 0, 0, { shiny: true, rank: 4, taste: { h: 'spa', up: { atk: 20 }, sw: {}, n: 20 } }],
      ['m0000002def', 625, 92, 500, 1, 0, 0],
    ],
  },
};
const unpacked = unpackSave(JSON.stringify(packedSample));
assert.equal(unpacked.mons.length, 2);
assert.equal(unpacked.mons[0].id, 248);
assert.equal(unpacked.mons[0].shiny, true);
assert.equal(unpacked.mons[0].rank, 4);
assert.equal(unpacked.mons[1].id, 625);
assert.equal(unpacked.mons[1].reg, 'unova');
console.log('[PASS] SaveWire fmt:2 存档解包校验通过');

/* ======================================================================
 * 测试 5：精英联盟（Ligue Élite）1:1 真实游戏交叉校验（含 autoSwitch & N 昼夜）
 * ==================================================================== */

function runRealLeagueGymBattle(teamInputs, leagueReg, memberIdx, eliteTier, isNight, autoSwitch, rngSeed) {
  const rng = createRng(rngSeed);
  win.Math.random = rng;
  G.DAYTIME.force(isNight ? 'night' : 'day');
  G.WEATHER.force('clear');
  G.Game.S.autoSwitch = autoSwitch;

  G.Game.S.mons = teamInputs.map((m, idx) => ({
    uid: m.uid || `ally:${idx}`,
    id: m.id,
    level: m.level,
    xp: 0,
    shiny: !!m.shiny,
    rank: m.rank || 0,
    taste: m.taste ? JSON.parse(JSON.stringify(m.taste)) : undefined,
    ban: m.ban ? [...m.ban] : undefined,
    reg: 'kanto',
    hp: null,
  }));
  G.Game.S.team = G.Game.S.mons.map((m) => m.uid);
  G.Game.S.road = [...G.Game.S.team];
  G.Game.S.eventTeams = {};
  delete G.Game.S.link;

  const chs = G.STORY.chaptersOf(leagueReg).filter((c) => G.STORY.CHAPTERS[c].league);
  const ch = chs[memberIdx];
  const rawGym = G.STORY.CHAPTERS[ch].steps.find((s) => s.kind === 'gym');
  const resolvedGym = rawGym.atNight && isNight ? { ...rawGym, ...rawGym.atNight } : rawGym;

  G.Game.S.adv.zone = null;
  G.Game.S.adv.event = null;
  G.Game.S.adv.tower = null;
  G.Game.S.adv.league = { reg: leagueReg, tier: eliteTier, back: 0, tries: 1, team: [...G.Game.S.team] };
  G.Game.S.adv.nodes = [{
    name: resolvedGym.name,
    bg: resolvedGym.bg,
    fallback: resolvedGym.fallback,
    scene: resolvedGym.scene,
    ch,
    type: 'gym',
    gym: { ...resolvedGym, badge: null, keep: false, power: (resolvedGym.power || 1) * (G.CONFIG.ELITE.LEAGUE.POWER[eliteTier] ?? 1) },
    leagueElite: eliteTier,
    team: resolvedGym.team.map(([id]) => [id, G.CONFIG.MAX_LEVEL]),
  }];
  G.Game.S.adv.node = 0;
  G.Game.S.adv.battle = null;
  G.Game.S.adv.pending = null;
  G.Game.healTeam();

  win.__now += 5000;
  G.Adventure.step();
  const b = G.Game.S.adv.battle;
  assert.ok(b, `真实引擎未进入精英联盟战 ${leagueReg}[${memberIdx}]`);
  const realEnemyHps = b.enemies.map((e) => G.Game.maxHp(e));

  let won = false;
  let guard = 0;
  let finalTurns = 0;
  while (G.Game.S.adv.battle && guard++ < 5000) {
    win.__now += 1000;
    const evs = G.Adventure.step();
    finalTurns = b.turn;
    for (const ev of evs) {
      if (ev.type === 'victory') won = true;
    }
  }
  assert.ok(guard < 5000, '精英联盟真实引擎陷入死循环');
  const survivors = won ? G.Game.S.mons.filter((m) => G.Game.curHp(m) > 0).length : 0;
  const enemiesLeft = b.enemies.filter((e) => e.hp > 0).length;
  return { won, turns: finalTurns, survivors, enemiesLeft, realEnemyHps };
}

const leagueTests = [
  { reg: 'kanto', mIdx: 4, tier: 3, night: false, autoSwitch: true },   // 关都冠军 青绿 E3 autoSwitch
  { reg: 'kanto', mIdx: 4, tier: 3, night: false, autoSwitch: false },  // 关都冠军 青绿 E3 固定顺序
  { reg: 'johto', mIdx: 4, tier: 4, night: false, autoSwitch: true },   // 城都冠军 阿渡 E4
  { reg: 'hoenn', mIdx: 4, tier: 2, night: false, autoSwitch: true },   // 丰缘冠军 大吾 E2
  { reg: 'sinnoh', mIdx: 4, tier: 5, night: false, autoSwitch: true },  // 神奥冠军 竹兰 E5
  { reg: 'unova', mIdx: 4, tier: 3, night: false, autoSwitch: true },   // 合众 N（白天莱希拉姆）E3
  { reg: 'unova', mIdx: 4, tier: 3, night: true, autoSwitch: true },    // 合众 N（夜晚捷克罗姆+暗/鬼×1.1）E3
  { reg: 'unova', mIdx: 5, tier: 4, night: true, autoSwitch: true },    // 合众 魁奇思 E4 夜晚
];

let lgChecked = 0;
for (const tc of leagueTests) {
  const lg = DATA.leagues.find((l) => l.region === tc.reg);
  const mem = lg.members[tc.mIdx];
  const cfg = engine.getLeagueMemberConfig(mem, tc.tier, tc.night);
  for (const seed of [501, 602]) {
    lgChecked++;
    const real = runRealLeagueGymBattle(sampleTeam, tc.reg, tc.mIdx, tc.tier, tc.night, tc.autoSwitch, seed);
    assert.deepEqual(cfg.enemyMons.map((e) => e.maxHp), [...real.realEnemyHps], `精英联盟敌方血量不一致 ${tc.reg}[${tc.mIdx}]`);
    // 真实游戏为每个敌方宝可梦调 Ft() 生成 uid 时会各消耗 1 次 Math.random()
    const simRng = createRng(seed);
    for (let k = 0; k < cfg.enemyMons.length; k++) simRng();
    const sim = engine.simulateLeagueGym(sampleTeam, mem, {
      eliteTier: tc.tier,
      isNight: tc.night,
      autoSwitch: tc.autoSwitch,
      rng: simRng,
      meter: true,
    });
    assert.equal(sim.won, real.won, `[league ${tc.reg}[${tc.mIdx}] E${tc.tier} sw=${tc.autoSwitch} seed=${seed}] won 不一致`);
    assert.equal(sim.turns, real.turns, `[league ${tc.reg}[${tc.mIdx}] E${tc.tier} sw=${tc.autoSwitch} seed=${seed}] turns 不一致: sim=${sim.turns} real=${real.turns}`);
    assert.equal(sim.survivors, real.survivors, `[league ${tc.reg}[${tc.mIdx}] E${tc.tier} sw=${tc.autoSwitch} seed=${seed}] survivors 不一致`);
    assert.equal(sim.enemiesLeft, real.enemiesLeft, `[league ${tc.reg}[${tc.mIdx}] E${tc.tier} sw=${tc.autoSwitch} seed=${seed}] enemiesLeft 不一致`);
  }
}
console.log(`[PASS] ${lgChecked}/${lgChecked} 场真实精英联盟战（含 5 大冠军、N 昼夜变阵、autoSwitch 智能换宠）100% 逐数值完全一致！`);

/* ======================================================================
 * 测试 6：精英联盟自动配队 & Box 通关扫描（关都地区）
 * ==================================================================== */
const kantoLg = DATA.leagues.find((l) => l.region === 'kanto');
const tLg0 = Date.now();
const bestLg = await engine.findBestLeagueTeamsAsync(mockBox, kantoLg, {
  eliteTier: 2,
  fastRuns: 20,
  midRuns: 50,
  verifyRuns: 100,
  topK: 2,
});
assert.ok(bestLg.length > 0);
assert.ok(engine.validateTeam(bestLg[0].mons, 2, 'league').ok);
console.log(`[PASS] 关都精英联盟 E2 自动配队（${Date.now() - tLg0}ms）=> Top1 通关率 ${(bestLg[0].stats.winRate * 100).toFixed(1)}%`);

const tScan0 = Date.now();
const scanRes = await engine.scanBoxClearancesAsync(mockBox, {
  threshold: 0.7,
  scope: 'all',
  region: 'kanto',
  targetTier: 'max',
  verifyRuns: 60,
});
assert.ok(scanRes.length >= 6);
const passedCnt = scanRes.filter((x) => x.passed).length;
console.log(`[PASS] 关都区 Box 通关扫描（${scanRes.length} 项，耗时 ${Date.now() - tScan0}ms）：可打过 ${passedCnt}/${scanRes.length} 项（阈值 70%）`);
scanRes.forEach((x) => {
  const tLabel = x.bestTier < 0 ? '未过' : x.bestTier === 0 ? '普通' : 'E' + x.bestTier;
  console.log(`  - [${x.kind === 'league' ? '联盟' : '神兽'}] ${x.name}: ${tLabel} (${(x.winRate * 100).toFixed(0)}%)`);
});
