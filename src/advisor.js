// PokeCatch 推荐养成引擎（闪光 / Rank 进阶 / 喂口味 ROI 评估）
// 使用同随机种子对照模拟（Common Random Numbers），计算每项养成操作对
// 精英神兽/联盟胜率、地下通道层数、糖果工厂奖励、方块首领奖励的真实增量

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PCAdvisor = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const BLOCK_META = {
    atk: { stat: '攻击', color: '红方块', short: '红(攻)' },
    def: { stat: '防御', color: '黄方块', short: '黄(防)' },
    spa: { stat: '特攻', color: '蓝方块', short: '蓝(特攻)' },
    spd: { stat: '特防', color: '绿方块', short: '绿(特防)' },
    spe: { stat: '速度', color: '粉方块', short: '粉(速)' },
  };
  const GEM_TIER_NAMES = ['普通', '罕见', '稀有', '传说', '至尊'];

  function createAdvisor(engine, modes) {
    const DATA = engine.DATA;
    const DEX = DATA.pokedex;
    const MOVES = DATA.moves;
    const TYPES = DATA.types;
    const C = DATA.config;

    function cloneMon(m) {
      return {
        uid: m.uid,
        ...(m._origUid ? { _origUid: m._origUid } : {}),
        ...(m._megaSwap ? { _megaSwap: { ...m._megaSwap } } : {}),
        id: m.id,
        level: m.level,
        shiny: !!m.shiny,
        ...(m._shinyBonus != null ? { _shinyBonus: m._shinyBonus } : {}),
        rank: engine.rankOf(m),
        taste: m.taste ? JSON.parse(JSON.stringify(m.taste)) : null,
        ban: Array.isArray(m.ban) && m.ban.length ? [...m.ban] : null,
        _source: m._source,
      };
    }

    // 推断宝可梦的主攻类别（phys / spec）并构造严格合法（总加成 ≤ +20%）的最优候选口味方案
    function candidateTastesFor(mon, goal) {
      const spec = DEX[mon.id];
      let physBest = 0, specBest = 0;
      for (const [lv, key] of engine.learnOf(mon)) {
        if (lv > mon.level) continue;
        const m = MOVES[key];
        const pw = engine.movePower(key);
        if (!m || pw <= 0) continue;
        const stab = spec.types.includes(m.type) ? 1.5 : 1;
        const sc = pw * stab * (m.cat === 'phys' ? spec.stats.atk : spec.stats.spa);
        if (m.cat === 'phys') physBest = Math.max(physBest, sc);
        else specBest = Math.max(specBest, sc);
      }
      const mainOff = physBest >= specBest ? 'atk' : 'spa';
      const dumpOff = mainOff === 'atk' ? 'spa' : 'atk';
      const defBest = spec.stats.def >= spec.stats.spd ? 'def' : 'spd';

      // 按游戏 TASTES.feed() 总上限 CAP=20% 约束：J(25)=20.00%，J(11.3)+J(6.95)=12.00%+8.00%=20.00%
      const opts = [
        {
          label: `拉满${BLOCK_META[mainOff].short}+20%，讨厌${BLOCK_META[dumpOff].short}-20%`,
          taste: { h: dumpOff, up: { [mainOff]: 25 }, sw: {}, n: 25 },
          isPure: true,
        },
        {
          label: `拉满${BLOCK_META[defBest].short}+20%（承伤向），讨厌${BLOCK_META[dumpOff].short}-20%`,
          taste: { h: dumpOff, up: { [defBest]: 25 }, sw: {}, n: 25 },
          isPure: true,
        },
        {
          label: `${BLOCK_META[mainOff].short}+12% / ${BLOCK_META[defBest].short}+8% 攻防兼顾，讨厌${BLOCK_META[dumpOff].short}-20%`,
          taste: { h: dumpOff, up: { [mainOff]: 11.3, [defBest]: 6.95 }, sw: {}, n: 20 },
          isPure: false,
        },
      ];
      // 方块首领我方攻击间隔固定，速度 0 收益，不推荐速度口味
      if (goal !== 'bloc') {
        opts.push({
          label: `${BLOCK_META[mainOff].short}+12% / ${BLOCK_META.spe.short}+8%（仅卡当前速度线，泛用优先纯主攻）`,
          taste: { h: dumpOff, up: { [mainOff]: 11.3, spe: 6.95 }, sw: {}, n: 20 },
          isSpeedSplit: true,
        });
      }
      return opts;
    }

    // 检查某只精灵升下一阶 Rank 所需宝石与存档库存情况
    function gemCostInfo(mon, savedGems) {
      const curRank = engine.rankOf(mon);
      const nextRank = curRank + 1;
      if (curRank >= C.RANK_MAX) return null;
      const spec = DEX[mon.id];
      const tier = spec.tier ?? (spec.mega ? 4 : spec.legend ? 3 : 1);
      const keys = [...new Set(spec.types.map((t) => `${t}:${tier}`))];
      const names = [...new Set(spec.types.map((t) => tier === 4 ? `${TYPES[t]?.name || t}至尊宝石` : `${TYPES[t]?.name || t}${GEM_TIER_NAMES[tier]}宝石`))];
      let have = null;
      if (savedGems && typeof savedGems === 'object') {
        have = keys.reduce((acc, k) => acc + (+savedGems[k] || 0), 0);
      }
      return {
        curRank,
        nextRank,
        need: nextRank,
        tier,
        tierName: GEM_TIER_NAMES[tier],
        gemLabel: names.join(' / '),
        have,
        canAfford: have != null ? have >= nextRank : null,
      };
    }

    function shinyObtainInfo(spec) {
      if (!spec) return { label: '不可刷闪', tagClass: '' };
      if (spec.mega && spec.legend) return { label: '周二超级✦捕捉', tagClass: 'legend' };
      if (spec.mega) return { label: '异色超级石进化', tagClass: 'rank' };
      if (spec.legend) return { label: '精英✦捕捉', tagClass: 'legend' };
      if (!spec.noEgg) return { label: '可培育屋孵蛋', tagClass: 'new-clear' };
      return { label: '野外/活动刷闪', tagClass: '' };
    }

    function medianRankOf(team, predicate) {
      const ranks = team.filter(predicate).map((m) => engine.rankOf(m)).sort((a, b) => a - b);
      if (!ranks.length) {
        const all = team.map((m) => engine.rankOf(m)).sort((a, b) => a - b);
        return all.length ? all[Math.floor(all.length / 2)] : 0;
      }
      return ranks[Math.floor(ranks.length / 2)];
    }

    const FINAL_DEX_SPECIES = Object.values(DEX).filter((d) =>
      d.id < 90000 && !d.noShiny && (!DATA.evolutions?.[d.id]?.length || d.id === 132 || d.id === 113)
    );

    // 针对单个目标（精英神兽/精英联盟/地下通道/糖果工厂/方块首领）做统一基准与对照评估
    async function analyzeUpgradesAsync(poolMons, options = {}) {
      const yieldTick = () => new Promise((r) => setTimeout(r, 0));
      const onProgress = options.onProgress || (() => {});
      const isCancelled = options.isCancelled || (() => false);
      const goal = options.goal || 'elite-boss'; // 'elite-boss' | 'elite-league' | 'underground' | 'candy' | 'bloc'
      const savedGems = options.savedGems || null;

      const validPool = poolMons.filter((m) => m && DEX[m.id]);
      if (!validPool.length) return null;

      onProgress(5, '正在确定基准最优阵容…');
      await yieldTick();
      if (isCancelled()) return null;

      let baseTeam = [];
      let benchCandidates = [];
      let extraShinyTargets = [];
      let customTargets = null;
      let displayBaseTeam = null;
      let evalTeam;
      let goalTitle = '';
      let unitLabel = '';
      let formatBase;
      let formatDelta;
      let isEliteBoss = false;
      let targetMeta = null;

      if (goal === 'elite-boss') {
        isEliteBoss = true;
        const boss = DATA.bosses.find((b) => b.key === options.bossKey) || DATA.bosses[0];
        const eliteTier = options.eliteTier ?? 5;
        const isNight = options.isNight ?? (boss.when === 'night' || !!boss.moon);
        const weather = options.weather !== undefined ? options.weather : boss.weather;
        const runs = options.runs || 240;
        goalTitle = `${boss.name} · ${eliteTier === 6 ? '精英 ✦（异色）' : (eliteTier ? '精英 ' + ['', 'I', 'II', 'III', 'IV', 'V'][eliteTier] : '普通')}`;
        unitLabel = '胜率提升';
        targetMeta = { kind: 'boss', key: boss.key, eliteTier, isNight, weather };

        if (options.customTeam?.length) {
          baseTeam = options.customTeam.map(cloneMon);
        } else {
          const recs = await engine.findBestTeamsAsync(validPool, boss, {
            eliteTier, isNight, weather, fastRuns: 25, midRuns: 70, verifyRuns: 150, topK: 1, allowMegaSwap: !!options.allowMegaSwap, isCancelled,
          });
          baseTeam = recs[0]?.mons?.map(cloneMon) || [];
        }
        const inBase = new Set(baseTeam.map((m) => m.uid));
        const inBaseShinySpecies = new Set(baseTeam.filter((m) => m.shiny).map((m) => m.id));
        const scoredPool = validPool
          .filter((m) => !inBase.has(m.uid))
          .map((m) => ({ m, s: engine.scoreMonAgainstBoss({ ...m, rank: Math.min(5, engine.rankOf(m) + 1) }, boss, { eliteTier, isNight, weather }).totalScore }))
          .sort((a, b) => b.s - a.s);
        benchCandidates = scoredPool.slice(0, 5).map((x) => cloneMon(x.m));

        // 额外筛选：盒子内未闪潜力替补（按闪光后评分）+ 全图鉴全新异色培养候选（按当前主力同阶练度）
        const refNonLegRank = medianRankOf(baseTeam, (m) => !DEX[m.id]?.legend && !DEX[m.id]?.mega);
        const refLegRank = medianRankOf(baseTeam, (m) => !!DEX[m.id]?.legend);
        const refMegaRank = medianRankOf(baseTeam, (m) => !!DEX[m.id]?.mega);
        const benchShiny = validPool
          .filter((m) => !inBase.has(m.uid) && !m.shiny && !DEX[m.id]?.noShiny)
          .map((m) => ({ m, s: engine.scoreMonAgainstBoss({ ...m, shiny: true }, boss, { eliteTier, isNight, weather }).totalScore }))
          .sort((a, b) => b.s - a.s);
        const seenExtraIds = new Set([...baseTeam.map((m) => m.id), ...benchCandidates.map((m) => m.id)]);
        for (const x of benchShiny) {
          if (extraShinyTargets.length >= 4) break;
          if (seenExtraIds.has(x.m.id)) continue;
          seenExtraIds.add(x.m.id);
          extraShinyTargets.push({ mon: cloneMon(x.m), inTeamIdx: -1, sourceKind: 'bench' });
        }
        const newDexScored = FINAL_DEX_SPECIES
          .filter((d) => !inBaseShinySpecies.has(d.id))
          .map((d) => {
            const rk = d.mega ? refMegaRank : (d.legend ? refLegRank : refNonLegRank);
            const mock = { uid: `new_shiny_${d.id}`, id: d.id, level: 100, shiny: true, rank: rk, taste: null, _source: 'tpl' };
            return { d, mock, s: engine.scoreMonAgainstBoss(mock, boss, { eliteTier, isNight, weather }).totalScore };
          })
          .sort((a, b) => b.s - a.s);
        const pickedNewIds = new Set(baseTeam.map((m) => m.id));
        const addNewBucket = (arr, limit) => {
          let cnt = 0;
          for (const x of arr) {
            if (cnt >= limit) break;
            if (pickedNewIds.has(x.d.id)) continue;
            pickedNewIds.add(x.d.id);
            extraShinyTargets.push({ mon: { ...x.mock, shiny: false }, presetUpgraded: x.mock, inTeamIdx: -1, sourceKind: 'new', refRank: x.mock.rank });
            cnt++;
          }
        };
        addNewBucket(newDexScored.filter((x) => !x.d.legend && !x.d.mega), 4);
        addNewBucket(newDexScored.filter((x) => x.d.legend && !x.d.mega), 2);
        addNewBucket(newDexScored.filter((x) => x.d.mega), 2);

        evalTeam = (team) => {
          const res = engine.simulateTeam(team, boss, { eliteTier, isNight, weather, runs, seed: 314159, meter: false });
          // 综合指标：胜率为主，若 0% 胜率则用 Boss 掉血进度（1 - 剩血%）衡量提升，若 100% 胜率则用存活数微调
          const score = res.winRate * 100 + (res.winRate < 1 ? (1 - res.avgLossBossHpPct) * 8 : 8 + res.avgSurvivors * 0.4);
          return {
            score,
            primary: res.winRate * 100,
            secondary: (1 - res.avgLossBossHpPct) * 100,
            raw: res,
          };
        };
        formatBase = (ev) => `基准胜率 ${ev.primary.toFixed(1)}%${ev.primary < 100 ? `（败局 Boss 剩 ${(100 - ev.secondary).toFixed(1)}% 血）` : ''}`;
        formatDelta = (ev, base) => {
          const dWr = ev.primary - base.primary;
          const dDmg = ev.secondary - base.secondary;
          if (Math.abs(dWr) >= 0.3) return `${dWr >= 0 ? '+' : ''}${dWr.toFixed(1)}% 胜率（→ ${ev.primary.toFixed(1)}%）`;
          if (base.primary < 100) return `胜率 ${ev.primary.toFixed(1)}%，Boss 多打掉 ${dDmg >= 0 ? '+' : ''}${dDmg.toFixed(1)}% 血`;
          return `保持 100% 胜率（存活 ${ev.raw.avgSurvivors.toFixed(2)} 只）`;
        };
      } else if (goal === 'elite-league') {
        const league = (DATA.leagues || []).find((l) => l.key === options.leagueKey) || DATA.leagues[0];
        const eliteTier = Math.max(1, options.eliteTier || 3);
        const isNight = !!options.isNight;
        const runs = options.runs || 140;
        goalTitle = `${league.name} · 精英 ${['', 'I', 'II', 'III', 'IV', 'V'][eliteTier]}`;
        unitLabel = '通关率提升';
        targetMeta = { kind: 'league', key: league.key, eliteTier, isNight };

        if (options.customTeam?.length) {
          baseTeam = options.customTeam.map(cloneMon);
        } else {
          const recs = await engine.findBestLeagueTeamsAsync(validPool, league, {
            eliteTier, isNight, fastRuns: 20, midRuns: 50, verifyRuns: 100, topK: 1, allowMegaSwap: !!options.allowMegaSwap, isCancelled,
          });
          baseTeam = recs[0]?.mons?.map(cloneMon) || [];
        }
        const inBase = new Set(baseTeam.map((m) => m.uid));
        const inBaseShinySpecies = new Set(baseTeam.filter((m) => m.shiny).map((m) => m.id));
        benchCandidates = validPool
          .filter((m) => !inBase.has(m.uid))
          .map((m) => ({ m, s: engine.scoreMonAgainstLeague({ ...m, rank: Math.min(5, engine.rankOf(m) + 1) }, league, { eliteTier, isNight }).totalScore }))
          .sort((a, b) => b.s - a.s)
          .slice(0, 5)
          .map((x) => cloneMon(x.m));

        const refNonLegRank = medianRankOf(baseTeam, (m) => !DEX[m.id]?.legend && !DEX[m.id]?.mega);
        const refLegRank = medianRankOf(baseTeam, (m) => !!DEX[m.id]?.legend);
        const refMegaRank = medianRankOf(baseTeam, (m) => !!DEX[m.id]?.mega);
        const seenExtraIds = new Set([...baseTeam.map((m) => m.id), ...benchCandidates.map((m) => m.id)]);
        const benchShiny = validPool
          .filter((m) => !inBase.has(m.uid) && !m.shiny && !DEX[m.id]?.noShiny)
          .map((m) => ({ m, s: engine.scoreMonAgainstLeague({ ...m, shiny: true }, league, { eliteTier, isNight }).totalScore }))
          .sort((a, b) => b.s - a.s);
        for (const x of benchShiny) {
          if (extraShinyTargets.length >= 4) break;
          if (seenExtraIds.has(x.m.id)) continue;
          seenExtraIds.add(x.m.id);
          extraShinyTargets.push({ mon: cloneMon(x.m), inTeamIdx: -1, sourceKind: 'bench' });
        }
        const newDexScored = FINAL_DEX_SPECIES
          .filter((d) => !inBaseShinySpecies.has(d.id))
          .map((d) => {
            const rk = d.mega ? refMegaRank : (d.legend ? refLegRank : refNonLegRank);
            const mock = { uid: `new_shiny_${d.id}`, id: d.id, level: 100, shiny: true, rank: rk, taste: null, _source: 'tpl' };
            return { d, mock, s: engine.scoreMonAgainstLeague(mock, league, { eliteTier, isNight }).totalScore };
          })
          .sort((a, b) => b.s - a.s);
        const pickedNewIds = new Set(baseTeam.map((m) => m.id));
        const addNewBucket = (arr, limit) => {
          let cnt = 0;
          for (const x of arr) {
            if (cnt >= limit) break;
            if (pickedNewIds.has(x.d.id)) continue;
            pickedNewIds.add(x.d.id);
            extraShinyTargets.push({ mon: { ...x.mock, shiny: false }, presetUpgraded: x.mock, inTeamIdx: -1, sourceKind: 'new', refRank: x.mock.rank });
            cnt++;
          }
        };
        addNewBucket(newDexScored.filter((x) => !x.d.legend && !x.d.mega), 4);
        addNewBucket(newDexScored.filter((x) => x.d.legend && !x.d.mega), 2);
        addNewBucket(newDexScored.filter((x) => x.d.mega), 2);

        evalTeam = (team) => {
          const res = engine.simulateLeague(team, league, { eliteTier, isNight, autoSwitch: true, runs, seed: 271828, meter: false });
          const minWr = Math.min(...res.members.map((m) => m.winRate)) * 100;
          const avgWr = (res.members.reduce((a, m) => a + m.winRate, 0) / res.members.length) * 100;
          const score = res.winRate * 100 + minWr * 0.15 + avgWr * 0.05;
          return { score, primary: res.winRate * 100, secondary: minWr, raw: res };
        };
        formatBase = (ev) => `基准通关率 ${ev.primary.toFixed(1)}%（最弱关 ${ev.secondary.toFixed(1)}%）`;
        formatDelta = (ev, base) => {
          const dWr = ev.primary - base.primary;
          const dMin = ev.secondary - base.secondary;
          if (Math.abs(dWr) >= 0.4) return `${dWr >= 0 ? '+' : ''}${dWr.toFixed(1)}% 通关率（→ ${ev.primary.toFixed(1)}%）`;
          return `通关率 ${ev.primary.toFixed(1)}%（最弱关 ${dMin >= 0 ? '+' : ''}${dMin.toFixed(1)}%）`;
        };
      } else if (goal === 'underground') {
        const themeKey = options.themeKey || 'all';
        const startFloor = options.startFloor || 100;
        const themeName = themeKey === 'all' ? `全 ${DATA.underground.THEMES.length} 主题综合` : (DATA.underground.THEMES.find((t) => t.key === themeKey)?.name || themeKey);
        goalTitle = `地下通道 · ${themeName}（${startFloor} 层起）`;
        unitLabel = '层数提升';

        const rec = modes.recommendUndergroundTeams(validPool, themeKey, { startFloor, numTeams: 1, runs: 6, allowMegaSwap: !!options.allowMegaSwap });
        baseTeam = rec.teams[0]?.mons?.map(cloneMon) || [];
        const inBase = new Set(baseTeam.map((m) => m.uid));
        benchCandidates = rec.ranked.filter((x) => !inBase.has(x.mon.uid)).slice(0, 5).map((x) => cloneMon(x.mon));

        // 新异色培养候选（地下通道：允许与普通原体双上，仅排除主力已有闪光或同 single 组的物种）
        const refRankUg = medianRankOf(baseTeam, () => true);
        const baseShinyBeingUg = new Set(baseTeam.filter((m) => m.shiny || DEX[m.id]?.single).map((m) => DEX[m.id]?.single || m.id));
        const dexUgPool = FINAL_DEX_SPECIES
          .filter((d) => !baseShinyBeingUg.has(d.single || d.id))
          .map((d) => ({ uid: `new_shiny_${d.id}`, id: d.id, level: 100, shiny: true, rank: refRankUg, taste: null, _source: 'tpl' }));
        const dexUgRec = modes.recommendUndergroundTeams(dexUgPool, themeKey, { startFloor, numTeams: 1, runs: 2 });
        for (const x of (dexUgRec.ranked || []).slice(0, 5)) {
          extraShinyTargets.push({ mon: { ...x.mon, shiny: false }, presetUpgraded: x.mon, inTeamIdx: -1, sourceKind: 'new', refRank: refRankUg });
        }

        const runs = themeKey === 'all' ? 3 : 10;
        evalTeam = (team) => {
          const res = modes.evaluateUndergroundTeam(team, themeKey, { startFloor, runs, seed: 51515 });
          return { score: res.avgFloor, primary: res.avgFloor, secondary: res.estShards, raw: res };
        };
        formatBase = (ev) => `基准均推至 ${ev.primary.toFixed(1)} 层（预估 ${ev.secondary} 碎片）`;
        formatDelta = (ev, base) => {
          const dFl = ev.primary - base.primary;
          const dSh = ev.secondary - base.secondary;
          return `${dFl >= 0 ? '+' : ''}${dFl.toFixed(1)} 层（→ ${ev.primary.toFixed(1)} 层${dSh > 0 ? `，+${dSh} 碎片` : ''}）`;
        };
      } else if (goal === 'candy') {
        const typeKey = options.typeKey || 'all';
        const typeName = typeKey === 'all' ? '全 18 属性日综合' : `${TYPES[typeKey]?.name || typeKey}属性日`;
        goalTitle = `糖果工厂 · ${typeName}`;
        unitLabel = '糖果奖励提升';

        const rec = modes.recommendCandyTeam(validPool, typeKey, { runs: typeKey === 'all' ? 1 : 4, allowMegaSwap: !!options.allowMegaSwap });
        baseTeam = rec.mons.map(cloneMon);
        const inBase = new Set(baseTeam.map((m) => m.uid));
        benchCandidates = rec.ranked.filter((x) => !inBase.has(x.mon.uid)).slice(0, 5).map((x) => cloneMon(x.mon));

        const refRankCd = medianRankOf(baseTeam, () => true);
        const baseShinyBeingCd = new Set(baseTeam.filter((m) => m.shiny || DEX[m.id]?.single).map((m) => DEX[m.id]?.single || m.id));
        const dexCdPool = FINAL_DEX_SPECIES
          .filter((d) => !baseShinyBeingCd.has(d.single || d.id))
          .map((d) => ({ uid: `new_shiny_${d.id}`, id: d.id, level: 100, shiny: true, rank: refRankCd, taste: null, _source: 'tpl' }));
        const dexCdRec = modes.recommendCandyTeam(dexCdPool, typeKey, { runs: 1 });
        for (const x of (dexCdRec.ranked || []).slice(0, 5)) {
          extraShinyTargets.push({ mon: { ...x.mon, shiny: false }, presetUpgraded: x.mon, inTeamIdx: -1, sourceKind: 'new', refRank: refRankCd });
        }

        const runs = typeKey === 'all' ? 2 : 8;
        evalTeam = (team) => {
          const res = modes.evaluateCandyTeam(team, typeKey, { runs, seed: 81818 });
          return { score: res.rewardScore, primary: res.avgBig, secondary: res.avgFloor, raw: res };
        };
        formatBase = (ev) => `基准均推 ${ev.secondary.toFixed(1)} 层（Big糖 ${ev.primary.toFixed(1)} 颗 · 神奇糖 ${ev.raw.avgRare.toFixed(1)} 颗）`;
        formatDelta = (ev, base) => {
          const dBig = ev.primary - base.primary;
          const dFl = ev.secondary - base.secondary;
          const dXp = (ev.raw.avgXp - base.raw.avgXp) / 1e6;
          return `${dBig >= 0 ? '+' : ''}${dBig.toFixed(1)} 颗大糖 / ${dFl >= 0 ? '+' : ''}${dFl.toFixed(1)} 层（+${dXp.toFixed(1)}M XP）`;
        };
      } else if (goal === 'tower') {
        const weekMode = options.weekMode || 'week'; // 'week' | 'multi-week'
        const weekKey = options.weekKey || modes.towerWeekKey();
        const runs = options.runs || 6;
        goalTitle = `对战塔 · ${weekMode === 'multi-week' ? '多周泛用推塔均值' : `本周实塔（${weekKey}）`}`;
        unitLabel = '对战塔层数提升';

        const rosterItems = modes.prepareTowerRoster(validPool);
        baseTeam = rosterItems.map((x) => cloneMon(x.mon));
        displayBaseTeam = baseTeam.slice(0, 12);
        // 选取最关键的 16 只候选评估对象：前排主力 Top 12 + 后排高种族未满阶潜力宠 Top 4
        const pickedIdx = new Set();
        const tList = [];
        for (let i = 0; i < Math.min(12, baseTeam.length); i++) {
          pickedIdx.add(i);
          tList.push({ mon: baseTeam[i], inTeamIdx: i });
        }
        const extra = [];
        for (let i = 12; i < Math.min(50, baseTeam.length); i++) {
          const m = baseTeam[i];
          const sp = DEX[m.id]?.stats;
          if (!sp) continue;
          const bst = sp.hp + sp.atk + sp.def + sp.spa + sp.spd + sp.spe;
          if (engine.rankOf(m) < C.RANK_MAX || (!m.shiny && !DEX[m.id]?.noShiny)) {
            extra.push({ mon: m, inTeamIdx: i, bst });
          }
        }
        extra.sort((a, b) => b.bst - a.bst);
        for (const x of extra.slice(0, 4)) {
          if (!pickedIdx.has(x.inTeamIdx)) tList.push({ mon: x.mon, inTeamIdx: x.inTeamIdx });
        }
        customTargets = tList;

        evalTeam = (roster) => {
          const res = modes.evaluateTowerBox(roster, { runs, seed: 314165, weekMode, weekKey });
          return {
            score: res.avgFloor * 10 + res.avgTotalBp * 0.01 + res.avgEggs * 20,
            primary: res.avgFloor,
            secondary: res.avgTotalBp,
            raw: res,
          };
        };
        formatBase = (ev) => `基准均推 ${ev.primary.toFixed(1)} 层（参战去重 ${ev.raw.rosterCount} 种 · 周均 ${Math.round(ev.secondary)} BP · 蛋 ${ev.raw.avgEggs.toFixed(2)} 颗）`;
        formatDelta = (ev, base) => {
          const dFl = ev.primary - base.primary;
          const dBp = Math.round(ev.secondary - base.secondary);
          const dEgg = ev.raw.avgEggs - base.raw.avgEggs;
          const parts = [`${dFl >= 0 ? '+' : ''}${dFl.toFixed(1)} 层`];
          if (Math.abs(dBp) >= 5) parts.push(`${dBp >= 0 ? '+' : ''}${dBp} BP`);
          if (Math.abs(dEgg) >= 0.05) parts.push(`${dEgg >= 0 ? '+' : ''}${dEgg.toFixed(2)} 蛋`);
          return parts.join(' · ');
        };
      } else {
        // bloc boss
        const bossId = options.bossId || 'all';
        const taste = options.taste || 'all';
        const bName = bossId === 'all' ? '全 16 只首领综合' : (DEX[bossId]?.name || bossId);
        const tName = taste === 'all' ? '周末彩虹全味' : taste === 'single-avg' ? '平日五味均值' : (BLOCK_META[taste]?.short || taste);
        goalTitle = `方块首领 · ${bName}（${tName}）`;
        unitLabel = '方块奖励提升';

        const rec = modes.recommendBlocBossTeam(validPool, { bossId, taste, runs: bossId === 'all' ? 2 : 6, allowMegaSwap: !!options.allowMegaSwap });
        baseTeam = rec.mons.map(cloneMon);
        const inBase = new Set(baseTeam.map((m) => m.uid));
        benchCandidates = rec.ranked.filter((x) => !inBase.has(x.mon.uid)).slice(0, 6).map((x) => cloneMon(x.mon));

        const refRankBb = medianRankOf(baseTeam, () => true);
        const baseShinyBeingBb = new Set(baseTeam.filter((m) => m.shiny || DEX[m.id]?.single).map((m) => DEX[m.id]?.single || m.id));
        const dexBbPool = FINAL_DEX_SPECIES
          .filter((d) => !baseShinyBeingBb.has(d.single || d.id))
          .map((d) => ({ uid: `new_shiny_${d.id}`, id: d.id, level: 100, shiny: true, rank: refRankBb, taste: null, _source: 'tpl' }));
        const dexBbRec = modes.recommendBlocBossTeam(dexBbPool, { bossId, taste, runs: 1 });
        for (const x of (dexBbRec.ranked || []).slice(0, 5)) {
          extraShinyTargets.push({ mon: { ...x.mon, shiny: false }, presetUpgraded: x.mon, inTeamIdx: -1, sourceKind: 'new', refRank: refRankBb });
        }

        const runs = bossId === 'all' ? 2 : 10;
        evalTeam = (team) => {
          const res = modes.evaluateBlocBossTeam(team, { bossId, taste, runs });
          return { score: res.rewardValue * 10 + res.avgDmg / 1e5, primary: res.avgGot, secondary: res.avgRb, raw: res };
        };
        formatBase = (ev) => `基准阶 ${ev.raw.avgStep.toFixed(1)}（方块 ${ev.primary.toFixed(1)} · 彩虹 ${ev.secondary.toFixed(1)} · 均伤 ${Math.round(ev.raw.avgDmg).toLocaleString()}）`;
        formatDelta = (ev, base) => {
          const dGot = ev.primary - base.primary;
          const dRb = ev.secondary - base.secondary;
          const dDmg = Math.round(ev.raw.avgDmg - base.raw.avgDmg);
          const parts = [];
          if (Math.abs(dGot) >= 0.05) parts.push(`${dGot >= 0 ? '+' : ''}${dGot.toFixed(1)} 方块`);
          if (Math.abs(dRb) >= 0.05) parts.push(`${dRb >= 0 ? '+' : ''}${dRb.toFixed(2)} 彩虹`);
          parts.push(`伤 ${dDmg >= 0 ? '+' : ''}${dDmg.toLocaleString()}`);
          return parts.join(' · ');
        };
      }

      if (!baseTeam.length) return null;
      const baseEval = evalTeam(baseTeam);

      // 辅助：将升级后的某只精灵放进队伍（若已在队则原地替换；若在替补/新培养则遍历全部合法槽位找最优替换）
      function evalWithUpgradedMon(upgradedMon, inTeamIdx) {
        if (inTeamIdx >= 0) {
          const next = baseTeam.map((m, idx) => (idx === inTeamIdx ? upgradedMon : m));
          return { evalRes: evalTeam(next), team: next, replaced: null };
        }
        let bestEv = null, bestTeam = null, bestReplaced = null;
        const upSpec = DEX[upgradedMon.id];
        for (let s = baseTeam.length - 1; s >= 0; s--) {
          const candTeam = baseTeam.map((m, idx) => (idx === s ? upgradedMon : m));
          if (goal === 'elite-boss' || goal === 'elite-league') {
            const v = engine.validateTeam(candTeam, options.eliteTier ?? 5, goal === 'elite-league' ? 'league' : 'boss');
            if (!v.ok) continue;
          } else {
            // 地下/糖果/方块首领：1:1 复刻游戏 beingOf（最多 1 只 Mega、同 single 形态组限 1 只、允许同种「闪光 + 普通原体」同队、遵守 TEAM_APART 与同物理个体互斥）
            const seenBeing = new Set();
            const seenOrig = new Set();
            let valid = true;
            for (let a = 0; a < candTeam.length; a++) {
              const cm = candTeam[a];
              const oUid = engine.origUidOf ? engine.origUidOf(cm) : cm.uid;
              const bk = DEX[cm.id]?.mega ? 'mega' : (DEX[cm.id]?.single || ((cm.shiny ? 'shiny:' : 'mon:') + cm.id));
              if (seenBeing.has(bk) || (oUid && seenOrig.has(oUid))) { valid = false; break; }
              seenBeing.add(bk);
              if (oUid) seenOrig.add(oUid);
              for (let b = a + 1; b < candTeam.length; b++) {
                const bid = candTeam[b].id;
                if ((C.TEAM_APART || []).some(([ldr, grp]) => (cm.id === ldr && grp.includes(bid)) || (bid === ldr && grp.includes(cm.id)))) {
                  valid = false;
                  break;
                }
              }
              if (!valid) break;
            }
            if (!valid) continue;
          }
          const ev = evalTeam(candTeam);
          if (!bestEv || ev.score > bestEv.score) {
            bestEv = ev; bestTeam = candTeam; bestReplaced = baseTeam[s];
          }
        }
        return bestEv ? { evalRes: bestEv, team: bestTeam, replaced: bestReplaced } : null;
      }

      // 合并待评估列表（主力队全员 + 潜力替补；对战塔为全箱前排主力 + 潜力宠）
      const targets = customTargets || [
        ...baseTeam.map((m, idx) => ({ mon: m, inTeamIdx: idx, sourceKind: 'team' })),
        ...benchCandidates.map((m) => ({ mon: m, inTeamIdx: -1, sourceKind: 'bench' })),
      ];

      const shinyRecs = [];
      const rankRecs = [];
      const tasteRecs = [];
      const totalSteps = targets.length + extraShinyTargets.length;
      const seenShinyKey = new Set();

      function pushShinyEval(mon, upMon, inTeamIdx, sourceKind, refRank) {
        const spec = DEX[mon.id];
        if (!spec || spec.noShiny) return;
        const dedupKey = `${sourceKind === 'new' ? 'new' : mon.uid}:${mon.id}`;
        if (seenShinyKey.has(dedupKey)) return;
        seenShinyKey.add(dedupKey);
        const r = evalWithUpgradedMon(upMon, inTeamIdx);
        if (r && r.evalRes.score > baseEval.score + 1e-6) {
          const obtain = shinyObtainInfo(spec);
          shinyRecs.push({
            mon,
            upgraded: upMon,
            inTeam: inTeamIdx >= 0,
            sourceKind: sourceKind || (inTeamIdx >= 0 ? 'team' : 'bench'),
            refRank: refRank ?? engine.rankOf(upMon),
            replaced: r.replaced,
            breedable: !spec.noEgg && !spec.legend && !spec.mega,
            shinySource: obtain.label,
            shinySourceClass: obtain.tagClass,
            shinyBonusPct: Math.round((engine.shinyBonusOf(upMon) || 0) * 100),
            deltaScore: r.evalRes.score - baseEval.score,
            deltaText: formatDelta(r.evalRes, baseEval),
            afterEval: r.evalRes,
            team: r.team,
          });
        }
      }

      for (let i = 0; i < targets.length; i++) {
        if (isCancelled()) return null;
        const { mon, inTeamIdx, sourceKind } = targets[i];
        const spec = DEX[mon.id];
        const pct = 15 + Math.round(((i + 1) / Math.max(1, totalSteps)) * 80);
        onProgress(pct, `评估 ${i + 1}/${totalSteps}：${spec.name}（闪光 / 进阶 / 口味）…`);
        await yieldTick();
        if (isCancelled()) return null;

        // 1. ✨ 闪光评估（含普通宠、传说/幻兽✦捕捉与超级进化异色石）
        if (!mon.shiny && !spec.noShiny) {
          const upMon = { ...cloneMon(mon), shiny: true };
          pushShinyEval(mon, upMon, inTeamIdx, sourceKind, engine.rankOf(mon));
        }

        // 2. 💎 进阶 Rank +1 评估
        const curRank = engine.rankOf(mon);
        if (curRank < C.RANK_MAX) {
          const upMon = { ...cloneMon(mon), rank: curRank + 1, level: Math.max(mon.level, 100) };
          const r = evalWithUpgradedMon(upMon, inTeamIdx);
          if (r && r.evalRes.score > baseEval.score + 1e-6) {
            const gemInfo = gemCostInfo(mon, savedGems);
            const deltaScore = r.evalRes.score - baseEval.score;
            rankRecs.push({
              mon,
              upgraded: upMon,
              inTeam: inTeamIdx >= 0,
              replaced: r.replaced,
              gemInfo,
              deltaScore,
              roiPerGem: deltaScore / Math.max(1, gemInfo.need),
              deltaText: formatDelta(r.evalRes, baseEval),
              afterEval: r.evalRes,
              team: r.team,
            });
          }
        }

        // 3. 🍬 喂口味评估（测试最优候选口味方案，取增量最大者；速度双修须显著优于纯主攻才推荐）
        const tasteOpts = candidateTastesFor(mon, goal);
        let bestTasteHit = null;
        for (const opt of tasteOpts) {
          const upMon = { ...cloneMon(mon), taste: opt.taste };
          const r = evalWithUpgradedMon(upMon, inTeamIdx);
          if (r && r.evalRes.score > baseEval.score + 1e-6) {
            const ds = r.evalRes.score - baseEval.score;
            const threshold = bestTasteHit ? (opt.isSpeedSplit ? bestTasteHit.deltaScore * 1.08 : bestTasteHit.deltaScore) : -Infinity;
            if (!bestTasteHit || ds > threshold) {
              bestTasteHit = {
                mon,
                upgraded: upMon,
                inTeam: inTeamIdx >= 0,
                replaced: r.replaced,
                tasteLabel: opt.label,
                deltaScore: ds,
                deltaText: formatDelta(r.evalRes, baseEval),
                afterEval: r.evalRes,
                team: r.team,
              };
            }
          }
        }
        if (bestTasteHit) tasteRecs.push(bestTasteHit);
      }

      // 额外评估：盒子内未闪替补 & 全图鉴新物种异色培养
      for (let j = 0; j < extraShinyTargets.length; j++) {
        if (isCancelled()) return null;
        const item = extraShinyTargets[j];
        const spec = DEX[item.mon.id];
        if (!spec) continue;
        const stepIdx = targets.length + j + 1;
        const pct = 15 + Math.round((stepIdx / Math.max(1, totalSteps)) * 80);
        onProgress(pct, `评估新异色培养 ${j + 1}/${extraShinyTargets.length}：${spec.name}…`);
        await yieldTick();
        if (isCancelled()) return null;
        const upMon = item.presetUpgraded || { ...cloneMon(item.mon), shiny: true };
        pushShinyEval(item.mon, upMon, item.inTeamIdx, item.sourceKind, item.refRank);
      }

      shinyRecs.sort((a, b) => (b.deltaScore - a.deltaScore) || ((a.sourceKind !== 'new') - (b.sourceKind !== 'new')));
      // 同物种去重（保留增量最大的一条；相同时优先盒子已有宠）
      const dedupShiny = [];
      const seenShinySp = new Set();
      for (const rec of shinyRecs) {
        if (seenShinySp.has(rec.mon.id)) continue;
        seenShinySp.add(rec.mon.id);
        dedupShiny.push(rec);
      }
      rankRecs.sort((a, b) => b.deltaScore - a.deltaScore);
      tasteRecs.sort((a, b) => b.deltaScore - a.deltaScore);

      onProgress(100, '养成推荐计算完成');
      return {
        goal,
        goalTitle,
        unitLabel,
        isEliteBoss,
        targetMeta,
        baseTeam: displayBaseTeam || baseTeam,
        baseEval,
        baseSummary: formatBase(baseEval),
        shinyRecs: dedupShiny.slice(0, 10),
        rankRecs: rankRecs.slice(0, 8),
        rankByRoi: [...rankRecs].sort((a, b) => b.roiPerGem - a.roiPerGem).slice(0, 8),
        tasteRecs: tasteRecs.slice(0, 8),
      };
    }

    return {
      BLOCK_META,
      gemCostInfo,
      candidateTastesFor,
      analyzeUpgradesAsync,
    };
  }

  return { createAdvisor };
});
