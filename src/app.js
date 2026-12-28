(() => {
  'use strict';

  const DATA = window.PC_GAME_DATA;
  const EngineMod = window.PCBossEngine;
  const engine = EngineMod.createEngine(DATA);
  const modes = window.PCModes.createModes(engine);
  const advisor = window.PCAdvisor.createAdvisor(engine, modes);
  const DEX = DATA.pokedex;
  const MOVES = DATA.moves;
  const TYPES = DATA.types;
  const C = DATA.config;
  const LEAGUES = DATA.leagues || [];

  const TIER_ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', '✦'];
  const STAT_LABELS = { atk: '攻击', def: '防御', spa: '特攻', spd: '特防', spe: '速度' };
  const REGION_NAMES = Object.fromEntries((DATA.regions || []).filter((r) => r.key).map((r) => [r.key, r.name]));

  const state = {
    view: 'sim',          // 'sim' | 'scan' | 'farm' | 'advise'
    save: null,
    box: [],
    lvMode: 'rank100',    // 'rank100'（已转生R1+按100级）| 'all100'（全盒子按100级）| 'real'（严格实时等级）
    shinyMode: 'auto',    // 'auto'（按存档地区异色图鉴 0~+20%）| 'max20'（拉满 +20%）| 'legacy10'（固定 +10%）| 'custom'（自定义 0~20%）
    shinyCustomPct: 14,   // 全局自定义闪光加成百分比（0..20）
    targetKindFilter: 'all', // 'all' | 'boss' | 'league'
    targetGemFilter: 'all',  // 'all' | 传说宝石属性 key
    targetOnlyUnlocked: false,
    targetOnlyUnclaimed: true,
    region: 'all',
    bossSearch: '',
    targetKind: 'boss',   // 'boss' | 'league'
    targetKey: DATA.bosses.find((b) => b.key === '150:150')?.key || DATA.bosses[0].key,
    eliteTier: 5,         // 0=普通(仅神兽), 1..5=精英I..V
    weather: '',
    isNight: false,
    autoSwitch: true,
    runs: 500,
    team: [],
    pickerTab: 'box',
    pickerSearch: '',
    pickerSort: 'boss',
    shinyOnly: false,
    noLegend: false,
    includeAway: true,
    autoPoolMode: 'box',
    searchPriority: 'winrate', // 'winrate'（胜率优先）| 'speed'（速度优先，≥95% 稳赢前提下最小化回合与动作数）
    allowMegaSwap: !!engine.DEFAULT_ALLOW_MEGA_SWAP, // v0.6.24+ 默认关闭拆石；勾选即可恢复拆装预演
    autoRunning: false,
    autoCancelled: false,
    lastSim: null,
    lastAuto: null,
    editSlotIdx: -1,
    editTarget: 'sim',    // 'sim' | 'custom-ug' | 'custom-candy'
    scoreCacheKey: '',
    scoreCache: new Map(),

    // Box 全量扫描状态
    scanThreshold: 80,    // 1..100
    scanTargetTier: 'max',
    scanScope: 'all',
    scanRegion: 'all',
    scanGemFilter: 'all',
    scanOnlyUnlocked: true,
    scanOnlyUnclaimed: true,
    scanSkippedLocked: 0,
    scanSkippedClaimed: 0,
    scanVerifyRuns: 150,
    scanFilter: 'passed', // 'passed' | 'upgrade' | 'all' | 'failed'
    scanRunning: false,
    scanCancelled: false,
    scanResults: [],
    scanStartAt: 0,

    // 视图 3：地下通道 / 糖果工厂 / 方块首领
    farmMode: 'underground', // 'underground' | 'candy' | 'bloc'
    farmUgTheme: 'all',
    farmUgStart: 'auto-fast',
    farmUgMaxStart: 150,
    farmUgTeams: 10,
    farmUgExcludeUsed: true,
    farmUgAllowBorrow: true,
    farmUgReserveRecord: true,
    farmUgMegaLegMode: 'unowned',
    farmUgIncludeUpgrades: false,
    farmUgParkMode: 'auto-2',
    farmUgParkedThemes: ['ancient', 'dark'],
    farmUgPrecision: 'std',
    farmRunning: false,
    farmCancelled: false,
    farmCandyType: 'all',
    farmBlocBoss: 'all',
    farmBlocTaste: 'all',
    farmTowerWeekMode: 'week',
    farmTowerRuns: 30,
    lastFarmUgTeams: [],
    lastFarmCandyMons: [],
    lastFarmTowerRoster: [],

    // 自定义精灵模拟层数
    customUgTheme: 'flooded',
    customUgStart: 150,
    customCandyType: 'all',
    customTowerWeekMode: 'week',
    customRuns: 200,
    customPickerSrc: 'dex-max',
    customSearch: '',
    customUgTeam: [],
    customCandyTeam: [],
    customTowerTeam: [],
    customRunning: false,
    customCancelled: false,
    lastCustomResult: null,

    // 视图 4：推荐养成
    adviseGoal: 'elite-boss',
    adviseBossKey: DATA.bosses.find((b) => b.key === '150:150')?.key || DATA.bosses[0].key,
    adviseLeagueKey: (DATA.leagues || [])[0]?.key || 'league:kanto',
    adviseTier: 3,
    adviseUgTheme: 'all',
    adviseUgStart: 100,
    adviseCandyType: 'all',
    adviseBlocBoss: 'all',
    adviseBlocTaste: 'all',
    adviseTowerWeekMode: 'week',
    adviseRankSort: 'total', // 'total' | 'roi'
    adviseRunning: false,
    adviseCancelled: false,
    lastAdvise: null,
  };

  /* ---------------- 常用 DOM 工具 ---------------- */

  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function currentBoss() {
    return DATA.bosses.find((b) => b.key === state.targetKey) || DATA.bosses[0];
  }
  function currentLeague() {
    return LEAGUES.find((l) => l.key === state.targetKey) || LEAGUES[0];
  }
  function isLeagueMode() {
    return state.targetKind === 'league';
  }

  function typeChipHtml(typeKey) {
    const info = TYPES[typeKey] || { name: typeKey, color: '#666' };
    return `<span class="type-chip" style="background:${info.color}">${esc(info.name)}</span>`;
  }

  function wrClass(wr) {
    if (wr >= 0.9) return 'hi';
    if (wr >= 0.6) return 'mid';
    if (wr >= 0.3) return 'low';
    return 'bad';
  }

  function tierLabel(tier) {
    if (tier < 0) return '未达标';
    if (tier === 0) return '普通';
    return '精英 ' + TIER_ROMAN[tier];
  }

  function cloneMon(m, uidOverride) {
    return {
      uid: uidOverride || m.uid || ('m_' + Math.random().toString(36).slice(2, 9)),
      _origUid: m._origUid || m.uid || undefined,
      _megaSwap: m._megaSwap ? { ...m._megaSwap } : undefined,
      _borrowed: m._borrowed ? true : undefined,
      id: m.id,
      level: m.level ?? 100,
      _origLevel: m._origLevel,
      shiny: !!m.shiny,
      ...(m._shinyBonus != null ? { _shinyBonus: m._shinyBonus } : {}),
      rank: engine.rankOf(m),
      taste: m.taste ? JSON.parse(JSON.stringify(m.taste)) : null,
      ban: Array.isArray(m.ban) && m.ban.length ? [...m.ban] : null,
      _source: m._source || 'manual',
    };
  }

  const MEGA_BY_BASE = Object.create(null);
  const MEGA_BY_MEGA = Object.create(null);
  for (const g of (DATA.megaGems || [])) {
    if (!DEX[g.mega] || !DEX[g.base]) continue;
    MEGA_BY_MEGA[g.mega] = g;
    if (!MEGA_BY_BASE[g.base]) MEGA_BY_BASE[g.base] = [];
    MEGA_BY_BASE[g.base].push(g);
  }

  function megaFamilyOf(id) {
    const baseId = MEGA_BY_MEGA[id]?.base ?? (MEGA_BY_BASE[id] ? id : null);
    if (!baseId || !MEGA_BY_BASE[baseId]?.length) return null;
    return { baseId, gems: MEGA_BY_BASE[baseId] };
  }

  function megaStoneBagState(gemKey, shiny) {
    const bag = state.save?.raw?.mega;
    if (!bag || !gemKey) return null;
    const entry = (shiny ? bag.s : bag.g)?.[gemKey];
    if (!Array.isArray(entry)) return { ready: 0, used: 0 };
    return { ready: entry[0] || 0, used: entry[1] || 0 };
  }

  function applyMegaFormChange(mon, newId) {
    const targetId = Number(newId);
    if (!mon || !DEX[targetId] || mon.id === targetId) return;
    const origUid = engine.origUidOf(mon);
    const boxMon = origUid ? state.box.find((x) => x.uid === origUid) : null;
    const origId = boxMon ? boxMon.id : (mon._megaSwap?.fromId || mon.id);
    mon.id = targetId;
    if (origId === targetId) {
      delete mon._megaSwap;
    } else if (!DEX[targetId]?.mega && DEX[origId]?.mega) {
      mon._megaSwap = { kind: 'demega', fromId: origId, toId: targetId, gemKey: MEGA_BY_MEGA[origId]?.key || '' };
    } else if (DEX[targetId]?.mega && !DEX[origId]?.mega) {
      mon._megaSwap = { kind: 'equip', fromId: origId, toId: targetId, gemKey: MEGA_BY_MEGA[targetId]?.key || '' };
    } else {
      mon._megaSwap = { kind: 'swap', fromId: origId, toId: targetId, gemKey: MEGA_BY_MEGA[targetId]?.key || '' };
    }
  }

  function slotMegaButtonsHtml(m, slotIdx, attrName = 'data-mega-to', compact = false) {
    const fam = megaFamilyOf(m.id);
    if (!fam) return '';
    const isMega = !!DEX[m.id]?.mega;
    const cls = compact ? 'btn ghost xs' : 'slot-edit-btn';
    const shortSuffix = (megaId) => {
      const nm = DEX[megaId]?.name || '';
      const tail = nm.match(/[XY]$/);
      return tail ? tail[0] : '';
    };
    const btns = [];
    if (!isMega) {
      for (const g of fam.gems) {
        const suf = shortSuffix(g.mega);
        const label = compact
          ? (suf ? `💎超级${suf}` : '💎超级')
          : (suf ? `💎 切换超级 ${suf}` : '💎 切换为超级形态');
        const bag = megaStoneBagState(g.key, !!m.shiny);
        const bagTip = bag ? (bag.ready > 0 ? '（背包有闲置超级石）' : bag.used > 0 ? '（同款超级石已在其他宠身上）' : '（模拟预演，背包暂未持有对应超级石）') : '';
        btns.push(`<button class="${cls}" style="${compact ? '' : 'flex:1;margin-top:0;'}background:rgba(105,219,255,0.12);border-color:rgba(105,219,255,0.38);color:#9ce7ff;" ${attrName}="${slotIdx}:${g.mega}" title="直接切换为「${esc(DEX[g.mega]?.name || '')}」${bagTip}">${label}</button>`);
      }
    } else {
      btns.push(`<button class="${cls}" style="${compact ? '' : 'flex:1;margin-top:0;'}background:rgba(255,168,76,0.13);border-color:rgba(255,168,76,0.42);color:#ffd29d;" ${attrName}="${slotIdx}:${fam.baseId}" title="切换为普通形态「${esc(DEX[fam.baseId]?.name || '')}」（v0.6.24+ 游戏暂不可拆石，仅作模拟预演）">${compact ? '🔧普通' : '🔧 切换普通(预演)'}</button>`);
      for (const g of fam.gems) {
        if (g.mega === m.id) continue;
        const suf = shortSuffix(g.mega);
        btns.push(`<button class="${cls}" style="${compact ? '' : 'margin-top:0;'}background:rgba(192,132,252,0.13);border-color:rgba(192,132,252,0.42);color:#e2c6ff;" ${attrName}="${slotIdx}:${g.mega}" title="更换超级石变为「${esc(DEX[g.mega]?.name || '')}」">${compact ? `🔄${suf || '换'}` : `🔄 换 ${suf || '另一形态'}`}</button>`);
      }
    }
    return compact
      ? btns.join('')
      : `<div style="display:flex;gap:4px;margin-top:6px;">${btns.join('')}</div>`;
  }

  function megaSwapBadgeHtml(m) {
    const sw = m?._megaSwap;
    if (!sw) return '';
    const fromName = DEX[sw.fromId]?.name || sw.fromId;
    const toName = DEX[sw.toId]?.name || sw.toId;
    if (sw.kind === 'demega') {
      return `<span class="tag gem-tag" style="background:rgba(255,168,76,0.18);border-color:rgba(255,168,76,0.45);color:#ffd29d;" title="需将「${esc(fromName)}」拆下超级石变为「${esc(toName)}」（可随时免费拆装）">🔧拆石</span>`;
    }
    if (sw.kind === 'equip') {
      return `<span class="tag gem-tag" style="background:rgba(105,219,255,0.18);border-color:rgba(105,219,255,0.45);color:#9ce7ff;" title="需给「${esc(fromName)}」戴上闲置超级石变为「${esc(toName)}」">💎戴石</span>`;
    }
    if (sw.kind === 'swap') {
      return `<span class="tag gem-tag" style="background:rgba(192,132,252,0.18);border-color:rgba(192,132,252,0.45);color:#e2c6ff;" title="需将「${esc(fromName)}」更换超级石变为「${esc(toName)}」">🔄换石</span>`;
    }
    return '';
  }

  function megaSwapBannerHtml(mons) {
    const swaps = (mons || []).filter((m) => m?._megaSwap);
    if (!swaps.length) return '';
    const parts = swaps.map((m) => {
      const sw = m._megaSwap;
      const fromName = DEX[sw.fromId]?.name || sw.fromId;
      const toName = DEX[sw.toId]?.name || sw.toId;
      const star = m.shiny ? '★' : '';
      if (sw.kind === 'demega') return `<b>${esc(fromName)}${star}</b> 拆下超级石 → <b>${esc(toName)}${star}</b>`;
      if (sw.kind === 'equip') return `<b>${esc(fromName)}${star}</b> 戴上闲置超级石 → <b>${esc(toName)}${star}</b>`;
      return `<b>${esc(fromName)}${star}</b> 更换超级石 → <b>${esc(toName)}${star}</b>`;
    });
    return `<div style="margin-top:6px;padding:5px 8px;border-radius:6px;background:rgba(255,168,76,0.09);border:1px solid rgba(255,168,76,0.28);font-size:11.5px;color:#ffe2be;">🔧 <b>超级石调整（预演）</b>：${parts.join('；')}（注：v0.6.24+ 游戏已暂移除拆下超级石功能）</div>`;
  }

  function applyLvPolicy(m) {
    if (!m) return m;
    const orig = m.level ?? 100;
    if (state.lvMode === 'all100' && orig < 100) {
      return { ...m, level: 100, _origLevel: orig };
    }
    if (state.lvMode === 'rank100' && engine.rankOf(m) > 0 && orig < 100) {
      return { ...m, level: 100, _origLevel: orig };
    }
    return { ...m, _origLevel: undefined };
  }

  function effectiveBox() {
    return state.box.map(applyLvPolicy);
  }

  function lvBadgeText(m) {
    return m._origLevel != null && m._origLevel < m.level
      ? `Lv.${m.level}(原${m._origLevel})`
      : `Lv.${m.level}`;
  }

  /* ---------------- 视图切换 ---------------- */

  function switchView(view) {
    state.view = view;
    $('#view-sim').hidden = view !== 'sim';
    $('#view-scan').hidden = view !== 'scan';
    $('#view-farm').hidden = view !== 'farm';
    $('#view-advise').hidden = view !== 'advise';
    if ($('#view-predict')) $('#view-predict').hidden = view !== 'predict';
    $('#main-nav').querySelectorAll('.nav-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === view);
    });
    if (view === 'predict') renderPredictView();
    if (window.innerWidth <= 768) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }

  /* ---------------- 目标列表（神兽 + 精英联盟）与环境 ---------------- */

  function renderRegionTabs() {
    const regs = [{ key: 'all', name: '全部' }, ...DATA.regions.filter((r) => r.key && DATA.bosses.some((b) => b.region === r.key))];
    $('#region-tabs').innerHTML = regs
      .map((r) => `<button class="reg-btn ${state.region === r.key ? 'active' : ''}" data-reg="${r.key}">${esc(r.name)}</button>`)
      .join('');
    $('#region-tabs').querySelectorAll('.reg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.region = btn.dataset.reg;
        renderRegionTabs();
        renderTargetList();
      });
    });
  }

  function renderWeatherSelect() {
    const opts = [
      '<option value="">晴朗 / 无天气加成</option>',
      ...Object.values(DATA.weather).map((w) => {
        const effs = Object.entries(w.damage || {}).map(([t, m]) => `${TYPES[t]?.name || t}×${m}`).join(' ');
        return `<option value="${w.key}">${esc(w.icon)} ${esc(w.name)}${effs ? `（${effs}）` : ''}</option>`;
      }),
    ];
    $('#env-weather').innerHTML = opts.join('');
  }

  function syncTargetDefaults() {
    if (isLeagueMode()) {
      if (state.eliteTier === 0 || state.eliteTier === 6) state.eliteTier = 5;
      $('#field-weather').hidden = true;
      $('#field-autoswitch').hidden = false;
      $('#env-autoswitch').value = state.autoSwitch ? '1' : '0';
      $('#env-night').value = state.isNight ? '1' : '0';
    } else {
      const boss = currentBoss();
      if (boss.noElite && state.eliteTier > 0) state.eliteTier = 0;
      state.weather = boss.weather || '';
      state.isNight = boss.when === 'night' || !!boss.moon;
      $('#field-weather').hidden = false;
      $('#field-autoswitch').hidden = true;
      $('#env-weather').value = state.weather;
      $('#env-night').value = state.isNight ? '1' : '0';
    }
    renderTierBar();
    renderTargetDetail();
    renderTeamSlots();
    invalidateScoreCache();
    renderPicker();
  }

  function renderTargetList() {
    const q = state.bossSearch.trim().toLowerCase();
    const kf = state.targetKindFilter;
    const eliteProg = state.save?.elite || {};
    const leagueProg = state.save?.eliteLeague || {};
    const hasRealSave = !!(state.save?.raw?.dex || state.save?.raw?.adv);
    const gemF = state.targetGemFilter;
    const onlyUnl = state.targetOnlyUnlocked && hasRealSave;
    const onlyUnclaimed = state.targetOnlyUnclaimed && hasRealSave;
    const items = [];

    if (kf === 'all' || kf === 'league') {
      for (const lg of LEAGUES) {
        if (state.region !== 'all' && lg.region !== state.region) continue;
        const lgGems = engine.leagueEliteGemTypes(lg);
        if (gemF !== 'all' && !lgGems.includes(gemF)) continue;
        const unlocked = engine.isLeagueEliteUnlocked(lg, state.save);
        if (onlyUnl && !unlocked) continue;
        const remTiers = hasRealSave ? engine.leagueUnclaimedGemTiers(lg, state.save) : [];
        if (onlyUnclaimed && !remTiers.length) continue;
        if (q) {
          const hit = lg.name.toLowerCase().includes(q) ||
            lg.members.some((m) => m.leader.toLowerCase().includes(q));
          if (!hit) continue;
        }
        const cleared = leagueProg[lg.region]?.t || 0;
        const active = state.targetKind === 'league' && state.targetKey === lg.key;
        const lockTag = hasRealSave && !unlocked ? '<span class="tag locked-tag" title="该地区尚未通关联盟，精英模式未解锁">🔒</span>' : '';
        const remTag = hasRealSave
          ? (remTiers.length
              ? `<span class="tag new-clear" title="尚未领取的精英联盟自选传说宝石阶数">💎可领 E${remTiers.map((t) => TIER_ROMAN[t]).join('/')}</span>`
              : '<span class="tag">✓已领完</span>')
          : '';
        items.push(`
          <button class="boss-item ${active ? 'active' : ''}" data-kind="league" data-key="${lg.key}">
            <div class="boss-item-main">
              <div class="boss-item-name">🏆 ${esc(lg.name)}</div>
              <div class="boss-item-sub">
                <span>${lg.members.map((m) => m.leader).join(' → ')}</span>
              </div>
            </div>
            <div class="boss-item-right">
              ${lockTag}
              ${remTag}
              ${cleared ? `<span class="tag rank">E${TIER_ROMAN[cleared]}</span>` : ''}
              <span class="tag league-tag">${lg.members.length}连战</span>
            </div>
          </button>
        `);
      }
    }

    if (kf === 'all' || kf === 'boss') {
      for (const b of DATA.bosses) {
        if (state.region !== 'all' && b.region !== state.region) continue;
        const bGems = engine.bossEliteGemTypes(b);
        if (gemF !== 'all' && !bGems.includes(gemF)) continue;
        const unlocked = engine.isBossEliteUnlocked(b, state.save);
        if (onlyUnl && !unlocked) continue;
        const rew = hasRealSave ? engine.bossUnclaimedRewards(b, state.save) : null;
        if (onlyUnclaimed && rew) {
          if (gemF !== 'all') {
            if (!rew.gems.some((g) => g.type === gemF)) continue;
          } else if (!rew.hasAny) {
            continue;
          }
        }
        if (q) {
          const hit = b.name.toLowerCase().includes(q) ||
            b.zoneName.toLowerCase().includes(q) ||
            String(b.foeId).includes(q);
          if (!hit) continue;
        }
        const spec = DEX[b.foeId];
        const cleared = engine.bossEliteCleared(b.zoneId, state.save);
        const chromaStage = hasRealSave ? engine.bossChromaStage(b, state.save) : 0;
        const flags = [];
        if (b.mega) flags.push('💎周二至尊');
        if (b.roam) flags.push('游走');
        if (b.wb) flags.push('世界首领');
        if (b.when === 'night' || b.moon) flags.push('🌙');
        if (b.weather && DATA.weather[b.weather]) flags.push(DATA.weather[b.weather].icon);
        if (bGems.length) flags.push(`💎${bGems.map((t) => TYPES[t]?.name || t).join('/')}`);
        const active = state.targetKind === 'boss' && state.targetKey === b.key;
        const lockTag = hasRealSave && !b.noElite && !b.wb && !unlocked
          ? '<span class="tag locked-tag" title="尚未捕获该神兽，精英模式未解锁">🔒</span>'
          : '';
        let remTag = '';
        if (hasRealSave && rew && !b.noElite && !b.wb) {
          if (!rew.hasAny) {
            remTag = '<span class="tag">✓全完成</span>';
          } else {
            const parts = [];
            if (rew.capture) parts.push('E1捕');
            if (rew.gems.length) {
              const gStr = rew.gems.map((g) => `E${TIER_ROMAN[g.tier]}${g.isSecondary ? `(${TYPES[g.type]?.name || g.type})` : ''}`).join('/');
              parts.push(`💎${gStr}`);
            }
            if (rew.items.length) parts.push(`🎁E${rew.items.map((t) => TIER_ROMAN[t]).join('/')}`);
            if (rew.frame) parts.push(`🖼️E${TIER_ROMAN[rew.frameTier]}`);
            if (rew.chroma.needed) {
              parts.push(chromaStage === 2 ? '✦待抓闪' : chromaStage === 1 ? '✦待打闪' : '✦未抓闪');
            }
            const shownParts = parts.slice(0, 2).join(' ');
            const fullTip = `尚未完成：${parts.join(' · ')}`;
            remTag = `<span class="tag new-clear" title="${esc(fullTip)}">${esc(shownParts)}</span>`;
          }
        }
        const progTag = chromaStage === 3
          ? '<span class="tag shiny" title="已捕获该区异色传说">✦已抓</span>'
          : chromaStage === 2
            ? '<span class="tag new-clear" title="已解锁 1% 异色捕捉">✦待捕</span>'
            : chromaStage === 1
              ? '<span class="tag rank" title="已过 E5，可挑战 ✦ 异色">EⅤ</span>'
              : cleared > 0
                ? `<span class="tag rank">E${TIER_ROMAN[cleared]}</span>`
                : '';
        items.push(`
          <button class="boss-item ${active ? 'active' : ''}" data-kind="boss" data-key="${b.key}">
            <div class="boss-item-main">
              <div class="boss-item-name">${esc(b.name)}</div>
              <div class="boss-item-sub">
                <span>${esc(b.zoneName)}</span>
                ${flags.length ? `<span>${flags.join(' ')}</span>` : ''}
              </div>
            </div>
            <div class="boss-item-right">
              ${lockTag}
              ${remTag}
              ${progTag}
              ${spec ? spec.types.map(typeChipHtml).join('') : ''}
            </div>
          </button>
        `);
      }
    }

    $('#boss-count').textContent = `${items.length} 个`;
    $('#boss-list').innerHTML = items.join('') || '<div class="empty-hint">无匹配目标</div>';

    $('#boss-list').querySelectorAll('.boss-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.targetKind = btn.dataset.kind;
        state.targetKey = btn.dataset.key;
        state.lastSim = null;
        state.lastAuto = null;
        renderTargetList();
        syncTargetDefaults();
        renderSimResult();
        renderAutoResults();
      });
    });
  }

  function renderTierBar() {
    const isLg = isLeagueMode();
    const boss = isLg ? null : currentBoss();
    $('#tier-bar').querySelectorAll('.tier-btn').forEach((btn) => {
      const t = Number(btn.dataset.tier);
      btn.disabled = isLg ? (t === 0 || t === 6) : (boss.noElite && t > 0);
      btn.classList.toggle('active', state.eliteTier === t);
    });
  }

  function renderTargetDetail() {
    if (isLeagueMode()) {
      const lg = currentLeague();
      const tier = Math.max(1, state.eliteTier);
      const resistPct = Math.round((C.ELITE.RESIST[tier] ?? 1) * 100) + '%';
      const memRows = lg.members.map((m, idx) => {
        const cfg = engine.getLeagueMemberConfig(m, tier, state.isNight);
        const monNames = cfg.enemyMons.map((em) => DEX[em.id]?.name || em.id).join('、');
        return `
          <div class="lg-mem-row">
            <div class="lg-mem-hd">
              <span><b>${idx + 1}. ${esc(m.leader)}</b> ${m.champion ? '<span class="tag shiny">冠军</span>' : ''} ${m.type ? typeChipHtml(m.type) : ''}</span>
              <span class="muted">伤害×${cfg.enemyDamageMult.toFixed(2)} · 血量 ${cfg.totalHp.toLocaleString()}</span>
            </div>
            <div class="lg-mem-team">${esc(monNames)}</div>
          </div>
        `;
      }).join('');

      $('#boss-detail').innerHTML = `
        <div class="boss-card-hd">
          <div>
            <b>🏆 ${esc(lg.name)}</b> <span class="tag shiny">精英 ${TIER_ROMAN[tier]}</span>
          </div>
          <span class="muted">1v1 连战</span>
        </div>
        <div class="kv-grid">
          <div class="kv"><span>敌方练度</span><b>Lv.100 · R${tier}</b></div>
          <div class="kv"><span>异常命中率</span><b>${resistPct}</b></div>
          <div class="kv"><span>战间回复</span><b>每战前满血</b></div>
          <div class="kv"><span>队伍规则</span><b>禁重复 · 不限神兽</b></div>
          <div class="kv" style="grid-column:1/-1;"><span>💎 可自选传说宝石</span><b>${engine.leagueEliteGemTypes(lg).map((t) => TYPES[t]?.name || t).join(' / ')}</b></div>
        </div>
        <div class="league-members">${memRows}</div>
      `;
      return;
    }

    const boss = currentBoss();
    const spec = DEX[boss.foeId];
    const cfg = engine.getBossConfig(boss, state.eliteTier, state.team);
    const tLabel = state.eliteTier === 6 ? '精英 ✦（异色）' : (state.eliteTier ? `精英 ${TIER_ROMAN[state.eliteTier]}` : '普通传说战');
    const burstName = boss.burst ? (MOVES[boss.burst]?.name || boss.burst) : '自动最强技';
    const counterName = boss.counter ? (MOVES[boss.counter]?.name || boss.counter) : '本系中位技';
    const resistPct = cfg.elite ? Math.round((C.ELITE.RESIST[cfg.elite] ?? 1) * 100) + '%' : '100%';
    const hurtDiv = cfg.elite ? (C.ELITE.HURT[cfg.elite] ?? DATA.status.bossStatus.HURT) : DATA.status.bossStatus.HURT;
    const curCleared = engine.bossEliteCleared(boss.zoneId, state.save);
    const oldCleared = engine.bossEliteLegacyCleared(boss.zoneId, state.save);
    const chromaStage = state.save ? engine.bossChromaStage(boss, state.save) : 0;
    const progText = !state.save
      ? ''
      : (chromaStage === 3 ? '✦ 已捕获异色' : chromaStage === 2 ? '✦ 已解锁捕捉（待 1% 抓闪）' : chromaStage === 1 ? 'EⅤ 已过（待挑战 ✦ 异色）' : curCleared > 0 ? `当前 E${TIER_ROMAN[curCleared]}` : '当前未重打（E0）')
        + (oldCleared > curCleared ? ` · 旧版历史 E${TIER_ROMAN[oldCleared]}` : '');
    const gem1 = engine.bossEliteGemType(boss, 1);
    const gemSecTier = boss.mega ? 5 : 3;
    const gemSec = engine.bossEliteGemType(boss, gemSecTier);
    const rew = state.save ? engine.bossUnclaimedRewards(boss, state.save) : null;
    const gemKindName = boss.mega ? '至尊宝石' : '传说宝石';
    const gemDesc = !gem1
      ? ''
      : (gemSec && gemSec !== gem1
          ? `${TYPES[gem1]?.name || gem1}（主）/ ${TYPES[gemSec]?.name || gemSec}（E${TIER_ROMAN[gemSecTier]}副属性）${gemKindName}`
          : `${TYPES[gem1]?.name || gem1}${gemKindName}`);
    let unclaimedHint = '';
    if (rew && !boss.noElite && !boss.wb) {
      if (!rew.hasAny) {
        unclaimedHint = ' · 全部奖励与异色捕捉已完成';
      } else {
        const todo = [];
        if (rew.capture) todo.push('EⅠ捕捉');
        if (rew.gems.length) {
          todo.push('宝石 ' + rew.gems.map((g) => `E${TIER_ROMAN[g.tier]}(${TYPES[g.type]?.name || g.type})`).join('/'));
        }
        if (rew.items.length) todo.push('专属道具 ' + rew.items.map((t) => 'E' + TIER_ROMAN[t]).join('/'));
        if (rew.frame) todo.push(`E${TIER_ROMAN[rew.frameTier]}头像框`);
        if (rew.chroma.needed) todo.push(chromaStage === 2 ? '✦待抓异色' : chromaStage === 1 ? '✦待打异色并抓闪' : '✦未抓异色');
        unclaimedHint = ` · 未完成：${todo.join('、')}`;
      }
    }
    const gemLabel = gemDesc ? `${gemDesc}${unclaimedHint}` : (unclaimedHint ? unclaimedHint.replace(/^ · /, '') : '');

    $('#boss-detail').innerHTML = `
      <div class="boss-card-hd">
        <div>
          <b>${esc(boss.name)}</b> <span class="tag ${state.eliteTier ? 'shiny' : ''}">${tLabel}</span>
          <div style="margin-top:4px;display:flex;gap:4px;">${spec.types.map(typeChipHtml).join('')}</div>
        </div>
        <div style="text-align:right;">
          <div class="muted" style="font-size:10.5px;">实战总血量</div>
          <div class="boss-hp">${cfg.bossHp.toLocaleString()}</div>
        </div>
      </div>
      <div class="stat-mini">
        <div><small>HP</small><b>${cfg.bossStats.hp}</b></div>
        <div><small>攻击</small><b>${cfg.bossStats.atk}</b></div>
        <div><small>防御</small><b>${cfg.bossStats.def}</b></div>
        <div><small>特攻</small><b>${cfg.bossStats.spa}</b></div>
        <div><small>特防</small><b>${cfg.bossStats.spd}</b></div>
        <div><small>速度</small><b>${cfg.bossStats.spe}</b></div>
      </div>
      <div class="kv-grid">
        <div class="kv"><span>等级 / Rank</span><b>Lv.${cfg.zoneLevel} · R${cfg.elite}${cfg.chroma ? '★' : ''}</b></div>
        <div class="kv"><span>伤害倍率</span><b>×${cfg.enemyPower.toFixed(3)}</b></div>
        <div class="kv"><span>异常命中率</span><b>${resistPct}</b></div>
        <div class="kv"><span>灼毒单跳</span><b>HP/${hurtDiv} (${Math.floor(cfg.bossHp / hurtDiv)})</b></div>
        <div class="kv"><span>反击技能</span><b>${esc(counterName)}</b></div>
        <div class="kv"><span>满怒爆发</span><b>${esc(burstName)}</b></div>
        ${boss.weatherDamage && (state.weather || null) === (boss.weather || null)
          ? `<div class="kv" style="grid-column:1/-1;"><span>🌦️ 专属天气倍率覆写</span><b>${Object.entries(boss.weatherDamage).map(([k, v]) => `${TYPES[k]?.name || k} ×${v}`).join(' · ')}</b></div>`
          : ''
        }
        ${state.eliteTier === 0
          ? `<div class="kv" style="grid-column:1/-1;"><span>普通气场 Aura（受非闪高Rank影响）</span><b>×${cfg.aura.toFixed(3)}</b></div>`
          : `<div class="kv" style="grid-column:1/-1;"><span>精英规则（v0.6+）</span><b>限 ${C.ELITE.LEGENDS} 神兽 / 1 Mega · 超阶按 1/10 计</b></div>`
        }
        ${gemLabel
          ? `<div class="kv" style="grid-column:1/-1;"><span>💎 精英首通奖励宝石</span><b>${esc(gemLabel)}</b></div>`
          : ''
        }
        ${progText && !boss.noElite
          ? `<div class="kv" style="grid-column:1/-1;"><span>📌 存档进度（v0.6+ 重置后）</span><b>${esc(progText)}</b></div>`
          : ''
        }
      </div>
    `;
  }

  /* ---------------- 阵容 6 槽渲染 ---------------- */

  function renderTeamSlots() {
    const isLg = isLeagueMode();
    const check = engine.validateTeam(state.team, state.eliteTier, isLg ? 'league' : 'boss');
    const ruleHint = (isLg || state.eliteTier)
      ? ` · 神兽 ${check.legends}/${C.ELITE.LEGENDS} · Mega ${check.megas}/1`
      : (check.megas ? ` · Mega ${check.megas}/1` : '');
    $('#team-meta').textContent = `（${state.team.length} / ${C.TEAM_SIZE}${ruleHint}）`;

    const warnEl = $('#team-warn');
    if (state.team.length && !check.ok) {
      warnEl.hidden = false;
      warnEl.innerHTML = '⚠️ <b>规则冲突：</b>' + check.errors.map(esc).join('；');
    } else {
      warnEl.hidden = true;
    }

    const boss = isLg ? null : currentBoss();
    const html = [];
    for (let i = 0; i < C.TEAM_SIZE; i++) {
      const m = state.team[i];
      if (!m) {
        html.push(`<div class="slot-card empty">槽位 ${i + 1}<br><span style="font-size:11px;opacity:.7;">从下方点击添加</span></div>`);
        continue;
      }
      const spec = DEX[m.id];
      let subLine = '';
      if (isLg) {
        const sc = getCachedScore(m);
        subLine = `联盟均势比：${sc.avgRatio.toFixed(2)}×`;
      } else {
        const sc = engine.scoreMonAgainstBoss(m, boss, {
          eliteTier: state.eliteTier,
          isNight: state.isNight,
          weather: state.weather || null,
        });
        const bestMv = sc.bestMoveKey ? MOVES[sc.bestMoveKey]?.name : '—';
        const stMv = sc.statusMoveKey ? MOVES[sc.statusMoveKey]?.name : null;
        subLine = `主攻：${bestMv}${stMv ? ` · ${stMv}` : ''}`;
      }
      html.push(`
        <div class="slot-card ${spec.legend ? 'legend' : ''}">
          <div>
            <div class="slot-top">
              <div class="slot-name">${esc(spec.name)}</div>
              <button class="slot-rm" data-rm="${i}" title="移出">✕</button>
            </div>
            <div class="slot-tags" style="margin-top:4px;">
              ${spec.types.map(typeChipHtml).join('')}
              <span class="tag">${esc(lvBadgeText(m))}</span>
              <span class="tag rank">R${engine.rankOf(m)}</span>
              ${m.shiny ? `<span class="tag shiny" title="${m._shinyBonus != null ? '单宠自定义闪光加成' : '当前生效的闪光全属性加成'}">★闪+${Math.round((engine.shinyBonusOf(m) || 0) * 1000) / 10}%</span>` : ''}
              ${spec.legend ? '<span class="tag legend">神兽</span>' : ''}
              ${megaSwapBadgeHtml(m)}
              ${m.ban?.length ? `<span class="tag ban">禁${m.ban.length}招</span>` : ''}
            </div>
            <div class="slot-meta" style="margin-top:5px;">
              <div>味：${esc(engine.tasteSummary(m.taste))}</div>
              <div>${esc(subLine)}</div>
              ${m._megaSwap ? `<div style="color:#ffd29d;">${m._megaSwap.kind === 'demega' ? '🔧拆石' : m._megaSwap.kind === 'equip' ? '💎戴石' : '🔄换石'}：${esc(DEX[m._megaSwap.fromId]?.name || '')} → ${esc(spec.name)}</div>` : ''}
            </div>
          </div>
          <div>
            ${slotMegaButtonsHtml(m, i, 'data-mega-to', false)}
            <button class="slot-edit-btn" style="margin-top:5px;" data-edit="${i}">调整练度 / 味道 / 禁招</button>
          </div>
        </div>
      `);
    }
    $('#team-slots').innerHTML = html.join('');

    $('#team-slots').querySelectorAll('[data-rm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.team.splice(Number(btn.dataset.rm), 1);
        state.lastSim = null;
        renderTeamSlots();
        renderTargetDetail();
        renderPicker();
        renderSimResult();
      });
    });
    $('#team-slots').querySelectorAll('[data-mega-to]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [idxStr, idStr] = btn.dataset.megaTo.split(':');
        const m = state.team[Number(idxStr)];
        if (!m) return;
        applyMegaFormChange(m, Number(idStr));
        state.lastSim = null;
        renderTeamSlots();
        renderTargetDetail();
        renderPicker();
        renderSimResult();
      });
    });
    $('#team-slots').querySelectorAll('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', () => openEditModal(Number(btn.dataset.edit)));
    });
  }

  /* ---------------- 单目标模拟执行 & 战报渲染 ---------------- */

  function runCurrentSim() {
    if (!state.team.length) {
      alert('请先往测试阵容里添加至少 1 只宝可梦。');
      return;
    }
    const t0 = performance.now();
    let res;
    if (isLeagueMode()) {
      res = engine.simulateLeague(state.team, currentLeague(), {
        eliteTier: Math.max(1, state.eliteTier),
        isNight: state.isNight,
        autoSwitch: state.autoSwitch,
        runs: state.runs,
        seed: Math.floor(Math.random() * 1e9) + 1,
        meter: true,
      });
    } else {
      res = engine.simulateTeam(state.team, currentBoss(), {
        eliteTier: state.eliteTier,
        isNight: state.isNight,
        weather: state.weather || null,
        runs: state.runs,
        seed: Math.floor(Math.random() * 1e9) + 1,
        meter: true,
      });
    }
    const ms = Math.round(performance.now() - t0);
    state.lastSim = { res, ms };
    renderSimResult();
  }

  function renderSimResult() {
    const body = $('#sim-result-body');
    const el = $('#sim-elapsed');
    if (!state.lastSim) {
      el.textContent = '';
      body.innerHTML = '<div class="empty-hint">配置 1～6 只宝可梦，点击「▶ 开始模拟胜率」立即跑本地 1:1 蒙特卡洛模拟。</div>';
      return;
    }
    const { res, ms } = state.lastSim;
    el.textContent = `${res.runs} 场耗时 ${ms} ms`;
    const pct = (res.winRate * 100).toFixed(1);
    const margin = (res.margin95 * 100).toFixed(1);
    const cls = wrClass(res.winRate);
    const totalDealt = res.perMon.reduce((a, m) => a + m.avgDealt, 0) || 1;
    const verdict = res.winRate >= 0.9 ? '稳过' : res.winRate >= 0.6 ? '高胜率可过' : res.winRate >= 0.3 ? '可凹暴击/异常' : res.winRate > 0 ? '极低概率翻盘' : '当前配置无法通关';

    let leagueBreakdown = '';
    if (res.isLeague && res.members?.length) {
      const minWr = Math.min(...res.members.map((m) => m.winRate));
      leagueBreakdown = `
        <div class="section-label">逐关胜率拆解（红框为当前最大卡点）</div>
        <div class="member-wr-grid">
          ${res.members.map((m) => {
            const isBottleneck = m.winRate < 0.95 && m.winRate <= minWr + 0.02;
            return `
              <div class="member-wr-box ${isBottleneck ? 'bottleneck' : ''}">
                <div class="nm"><span>${esc(m.leader)}${m.champion ? '👑' : ''}</span><span>${m.avgTurns.toFixed(0)}回</span></div>
                <div class="val wr-big ${wrClass(m.winRate)}" style="font-size:16px;">${(m.winRate * 100).toFixed(1)}%</div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    const rows = [...res.perMon].sort((a, b) => b.avgDealt - a.avgDealt).map((m) => {
      const share = (m.avgDealt / totalDealt) * 100;
      const monObj = state.team.find((x) => x.uid === m.uid);
      return `
        <tr>
          <td><b>${esc(DEX[m.id]?.name || m.id)}</b>${monObj ? ` <span class="muted">R${monObj.rank}${monObj.shiny ? '★' : ''}</span>` : ''}</td>
          <td>
            <div>${Math.round(m.avgDealt).toLocaleString()} <span class="muted">(${share.toFixed(0)}%)</span></div>
            <div class="bar-mini"><i style="width:${Math.min(100, share).toFixed(1)}%"></i></div>
          </td>
          <td>${m.avgDot > 0 ? Math.round(m.avgDot).toLocaleString() : '—'}</td>
          <td>${Math.round(m.avgTaken).toLocaleString()}</td>
          <td>${(m.koRate * 100).toFixed(0)}%</td>
        </tr>
      `;
    }).join('');

    body.innerHTML = `
      <div class="wr-hero">
        <div>
          <div class="wr-big ${cls}">${pct}%</div>
          <div class="wr-sub">${res.isLeague ? '全连战通关率 · ' : ''}${verdict} · 95% 区间 ±${margin}%（${res.wins} 胜 / ${res.losses} 负）</div>
        </div>
        <div class="wr-kpis">
          <div title="${!res.isLeague && res.avgActions ? `场均总动作数约 ${res.avgActions.toFixed(1)}（含攻防/反击/爆发动画）` : ''}"><span>平均回合</span><b>${res.avgTurns.toFixed(1)}${!res.isLeague && res.avgWinActions && res.wins ? ` <small class="muted" style="font-weight:400;font-size:11px;">(${Math.round(res.avgWinActions)}动)</small>` : ''}</b></div>
          <div><span>胜局存活</span><b>${res.wins ? res.avgSurvivors.toFixed(2) + ' 只' : '—'}</b></div>
          ${res.isLeague
            ? `<div><span>最弱关胜率</span><b>${((1 - res.avgLossBossHpPct) * 100).toFixed(1)}%</b></div>`
            : `<div><span>败局剩血</span><b>${res.losses ? (res.avgLossBossHpPct * 100).toFixed(1) + '%' : '0%'}</b></div>`
          }
          <div><span>僵局超时</span><b>${res.stalls} 场</b></div>
        </div>
      </div>
      ${leagueBreakdown}
      <div class="table-scroll"><table class="meter-table">
        <thead>
          <tr>
            <th>宝可梦</th>
            <th>场均总伤</th>
            <th>其中灼毒</th>
            <th>场均承伤</th>
            <th>${res.isLeague ? '单战阵亡率' : '阵亡率'}</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table></div>
    `;
  }

  /* ---------------- 自动高胜率阵容搜索 ---------------- */

  function getAutoPool() {
    const mode = state.autoPoolMode;
    if (mode === 'box') {
      return effectiveBox().filter((m) => state.includeAway || m._source === 'pc');
    }
    const isMax = mode === 'dex-max';
    const rank = (isMax || mode === 'dex-r5') ? 5 : mode === 'dex-r3' ? 3 : 0;
    const out = [];
    for (const d of Object.values(DEX)) {
      if (d.id >= 90000 || (DATA.evolutions[d.id]?.length && d.id !== 132 && d.id !== 113)) continue;
      let taste = null;
      if (isMax) {
        const main = d.stats.atk >= d.stats.spa ? 'atk' : 'spa';
        const dump = main === 'atk' ? 'spa' : 'atk';
        taste = { h: dump, up: { [main]: 25 }, sw: {}, n: 25 };
      }
      out.push({
        uid: `tpl_${d.id}`,
        id: d.id,
        level: 100,
        shiny: isMax ? !d.noShiny : false,
        rank,
        taste,
        _source: 'tpl',
      });
      // 全图鉴满配同时提供非闪原体：地下通道 / 糖果工厂 / 方块首领 / 普通神兽按实机 beingOf 规则可「闪光 + 普通原体」同队双上
      // （精英模式与对战塔会自动按 speciesOf / single||id 去重，仅保留更强的闪光体）
      if (isMax && !d.noShiny && !d.single && !d.mega) {
        out.push({
          uid: `tpl_${d.id}_n`,
          id: d.id,
          level: 100,
          shiny: false,
          rank,
          taste: taste ? JSON.parse(JSON.stringify(taste)) : null,
          _source: 'tpl',
        });
      }
    }
    return out;
  }

  function syncPoolModeUI() {
    if ($('#auto-pool-mode')) $('#auto-pool-mode').value = state.autoPoolMode;
    if ($('#farm-pool-mode')) {
      const fVal = ['box', 'dex-r5', 'dex-max'].includes(state.autoPoolMode) ? state.autoPoolMode : 'box';
      $('#farm-pool-mode').value = fVal;
    }
    renderUndergroundStatusBar();
  }

  function getUndergroundUsageStatus() {
    return modes.getUndergroundSaveStatus(state.save?.raw || null);
  }

  function getActiveUndergroundThemes() {
    return getUndergroundUsageStatus().activeThemes;
  }

  function renderUndergroundStatusBar() {
    const bar = $('#farm-ug-usage-bar');
    if (!bar) return;
    bar.hidden = state.farmMode !== 'underground';
    const textEl = $('#farm-ug-status-text');
    const remainBtn = $('#btn-ug-use-remain');
    const detailsEl = $('#farm-ug-blocked-details');
    const summaryEl = $('#farm-ug-blocked-summary');
    const listEl = $('#farm-ug-blocked-list');
    const st = getUndergroundUsageStatus();

    bar.classList.toggle('all-done', st.hasSave && st.remainingRuns === 0);

    if (!st.hasSave) {
      textEl.innerHTML = '<span class="muted">📅 未导入存档：导入后可自动读取「今日已用 / 在途 / 糖果工厂占用」精灵与今日剩余远征次数。</span>';
      if (remainBtn) remainBtn.hidden = true;
      if (detailsEl) detailsEl.hidden = true;
      return;
    }

    const thMap = Object.fromEntries(DATA.underground.THEMES.map((x) => [x.key, x]));
    const thIcons = {
      flooded: '🌊', volcanic: '🌋', crystal: '❄️', dark: '🌑', ancient: '🐉', galleries: '⛏️',
      lush: '🌿', industrial: '⚙️', frozen: '🧊', ossuary: '💀', hideout: '🥊', meteor: '☄️',
    };

    const blockedItems = [];
    let usedBoxCnt = 0, flightBoxCnt = 0, candyBoxCnt = 0;
    for (const m of state.box) {
      const inFlight = st.inFlightSet.has(m.uid) || m._source === 'under';
      const usedToday = st.usedTodaySet.has(m.uid);
      const inCandy = st.inCandySet.has(m.uid);
      if (!inFlight && !usedToday && !inCandy) continue;
      if (inFlight) flightBoxCnt++;
      if (usedToday) usedBoxCnt++;
      if (inCandy) candyBoxCnt++;
      const reason = inFlight ? '在途' : inCandy ? '糖果中' : '今日已用';
      const cls = inFlight ? 'shiny' : inCandy ? 'gem-tag' : 'ban';
      blockedItems.push({ mon: m, reason, cls });
    }

    const dateHtml = (st.saveDay && !st.isToday)
      ? `<span>📅 巴黎日 <b>${esc(st.todayParis)}</b> 已跨日刷新 <span class="muted">（存档记录 ${esc(st.saveDay)}，今日已重置为 0 / ${st.dailyMax} 次）</span></span>`
      : `<span>📅 巴黎日 <b>${esc(st.todayParis)}</b> · 今日已派 <b>${st.sentToday} / ${st.dailyMax}</b> 次 · 剩余 <b style="color:${st.remainingRuns > 0 ? 'var(--ok)' : 'var(--gold)'};">${st.remainingRuns}</b> 次</span>`;

    const exclDesc = state.autoPoolMode !== 'box'
      ? '<span class="tag">当前为全图鉴池（排除仅对存档盒子生效）</span>'
      : state.farmUgExcludeUsed
        ? `<span class="tag ${blockedItems.length ? 'rank' : 'new-clear'}">已自动排除 ${blockedItems.length} 只（已用 ${usedBoxCnt} · 在途 ${flightBoxCnt} · 糖果 ${candyBoxCnt}）</span>`
        : `<span class="tag ban">未排除（含 ${blockedItems.length} 只今日已用/占用精灵）</span>`;

    const openHtml = st.openWaitingThemes.length
      ? `<span class="ug-open-bays">📍 空闲待派：${st.openWaitingThemes.map((k) => `<button type="button" class="ug-bay-pill" data-bay-dyn="${k}" title="点击立即按当前剩余盒子动态推荐此地形">${thIcons[k] || ''}${esc(thMap[k]?.name || k)}</button>`).join('')}</span>`
      : '';
    const flightHtml = st.inFlightThemes.length
      ? `<span class="tag">⛏️ 探索中：${st.inFlightThemes.map((k) => `${thIcons[k] || ''}${esc(thMap[k]?.name || k)}`).join(' / ')}</span>`
      : '';

    textEl.innerHTML = `${dateHtml} ${exclDesc} ${openHtml} ${flightHtml}`;
    textEl.querySelectorAll('[data-bay-dyn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.bayDyn;
        state.farmUgTeams = 'dynamic';
        state.farmUgTheme = k;
        if ($('#farm-ug-teams')) $('#farm-ug-teams').value = 'dynamic';
        if ($('#farm-ug-theme')) $('#farm-ug-theme').value = k;
        renderUndergroundStatusBar();
        runFarmRecommend();
      });
    });

    if (remainBtn) {
      remainBtn.hidden = state.autoPoolMode !== 'box';
      if (st.remainingRuns > 0) {
        remainBtn.disabled = false;
        remainBtn.textContent = state.farmUgTeams === 'remain'
          ? `✅ 已选今日剩余 ${st.remainingRuns} 队（点此生成）`
          : `🎯 仅排今日剩余 ${st.remainingRuns} 队`;
      } else {
        remainBtn.disabled = true;
        remainBtn.textContent = `✅ 今日 ${st.dailyMax}/${st.dailyMax} 已派满`;
      }
    }

    if (detailsEl && summaryEl && listEl) {
      if (!blockedItems.length) {
        detailsEl.hidden = true;
      } else {
        detailsEl.hidden = false;
        summaryEl.textContent = `👀 查看存档中今日不可再派的 ${blockedItems.length} 只精灵（今日已用 ${usedBoxCnt} · 在途 ${flightBoxCnt} · 糖果工厂 ${candyBoxCnt}）`;
        listEl.innerHTML = blockedItems.map(({ mon, reason, cls }) => {
          const d = DEX[mon.id];
          return `<span class="rec-mon-chip"><b>${esc(d?.name || mon.id)}</b><span class="muted">R${engine.rankOf(mon)}${mon.shiny ? '★' : ''}</span><span class="tag ${cls}">${reason}</span></span>`;
        }).join('');
      }
    }
  }

  async function runAutoSearch() {
    if (state.autoRunning) return;
    if (state.autoPoolMode === 'box' && !state.box.length) {
      openImportModal();
      return;
    }
    const pool = getAutoPool();
    if (!pool.length) {
      alert('候选池为空，请先导入存档或切换到全图鉴模板池。');
      return;
    }

    state.autoRunning = true;
    state.autoCancelled = false;
    $('#btn-auto-team').disabled = true;
    $('#auto-progress').hidden = false;
    $('#auto-progress-fill').style.width = '5%';
    $('#auto-progress-text').textContent = '开始搜索…';

    const t0 = performance.now();
    const speedPriority = state.searchPriority === 'speed';
    try {
      let results;
      if (isLeagueMode()) {
        results = await engine.findBestLeagueTeamsAsync(pool, currentLeague(), {
          eliteTier: Math.max(1, state.eliteTier),
          isNight: state.isNight,
          autoSwitch: state.autoSwitch,
          allowMegaSwap: state.allowMegaSwap,
          speedPriority,
          fastRuns: 25,
          midRuns: 80,
          verifyRuns: Math.max(200, Math.min(state.runs, 400)),
          topK: 3,
          isCancelled: () => state.autoCancelled,
          onProgress: (pct, text) => {
            $('#auto-progress-fill').style.width = pct + '%';
            $('#auto-progress-text').textContent = text;
          },
        });
      } else {
        results = await engine.findBestTeamsAsync(pool, currentBoss(), {
          eliteTier: state.eliteTier,
          isNight: state.isNight,
          weather: state.weather || null,
          allowMegaSwap: state.allowMegaSwap,
          speedPriority,
          fastRuns: 40,
          midRuns: 120,
          verifyRuns: Math.max(300, Math.min(state.runs, 600)),
          topK: 3,
          isCancelled: () => state.autoCancelled,
          onProgress: (pct, text) => {
            $('#auto-progress-fill').style.width = pct + '%';
            $('#auto-progress-text').textContent = text;
          },
        });
      }
      if (!state.autoCancelled) {
        state.lastAuto = { results, ms: Math.round(performance.now() - t0), speedPriority };
        renderAutoResults();
      }
    } finally {
      state.autoRunning = false;
      $('#btn-auto-team').disabled = false;
      $('#auto-progress').hidden = true;
    }
  }

  function renderAutoResults() {
    const body = $('#auto-results-body');
    const isSpeedUI = state.searchPriority === 'speed';
    if (!state.lastAuto) {
      body.innerHTML = `
        <div class="empty-hint">
          ${isSpeedUI
            ? '当前已开启 <b>🚀 速度优先（速刷）</b>：点击「🚀 自动搜索速刷阵容」，算法会在确保稳赢（≥95% 胜率）的前提下极力压缩回合数与总动作数，并自动检测拖慢节奏的变化技禁招优化。'
            : '点击「⚡ 自动搜索高胜率阵容」，算法会自动遵守对应规则（精英神兽与精英联盟均限 1 神兽 + 1 Mega、禁止重复物种），从你的盒子或全图鉴里搜出 Top 3 最高胜率阵容，并自动检测可禁用的干扰变化技。（勾选上方「🔧 允许超级石拆装」可预演拆石/换石组合）'}
        </div>`;
      return;
    }
    const { results, ms, speedPriority } = state.lastAuto;
    if (!results.length) {
      body.innerHTML = '<div class="empty-hint">未找到符合规则的可用阵容。</div>';
      return;
    }

    body.innerHTML = `
      <div class="muted small" style="margin-bottom:8px;">搜索完成（耗时 ${(ms / 1000).toFixed(2)} 秒），${speedPriority ? '<b>🚀 速度优先</b>（≥95% 胜率下按最短回合与最少动作排序）' : '按精确复验胜率排序'}：</div>
      <div class="rec-list">
        ${results.map((r, idx) => {
          const wr = r.stats.winRate;
          const cls = wrClass(wr);
          const actStr = (!r.stats.isLeague && r.stats.avgWinActions > 0) ? ` / 约 ${Math.round(r.stats.avgWinActions)} 动作` : '';
          const subText = r.stats.isLeague
            ? `最弱关 ${((1 - r.stats.avgLossBossHpPct) * 100).toFixed(0)}% · 均 ${r.stats.avgTurns.toFixed(1)} 回合`
            : (wr > 0 ? `胜局均 ${r.stats.avgWinTurns.toFixed(1)} 回合${actStr} · 存活 ${r.stats.avgSurvivors.toFixed(1)} 只` : `败局 Boss 剩血 ${(r.stats.avgLossBossHpPct * 100).toFixed(1)}%`);
          const speedTag = (speedPriority && wr > 0)
            ? `<span class="tag new-clear" style="margin-left:6px;">🚀 ${(r.stats.isLeague ? r.stats.avgTurns : r.stats.avgWinTurns).toFixed(1)} 回合</span>`
            : '';
          const banTips = Array.isArray(r.banTips) ? r.banTips : [];
          const banHtml = banTips.length ? `
            <div style="margin-top:6px;padding:6px 8px;border-radius:6px;background:rgba(245,197,24,0.08);border:1px solid rgba(245,197,24,0.25);font-size:11.5px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <span>💡 <b>禁招优化</b>：${banTips.map((bt) => {
                const effDesc = bt.speedGain
                  ? `提速 -${(bt.deltaTurns || 0).toFixed(1)} 回合${bt.deltaActions >= 1 ? ` / -${Math.round(bt.deltaActions)} 动作` : ''} → ${(bt.afterTurns || 0).toFixed(1)} 回合`
                  : (bt.deltaWr >= 0.01
                    ? `+${(bt.deltaWr * 100).toFixed(1)}% 胜率 → ${(bt.afterWr * 100).toFixed(1)}%`
                    : `Boss 多掉 ${(bt.deltaLossHp * 100).toFixed(1)}% 血`);
                return `禁用 <b>${esc(bt.monName)}</b> 的「${esc(bt.moveName)}」(${effDesc})`;
              }).join('；')}</span>
              <button class="btn ghost xs" data-apply-ban="${idx}">套用禁招并重测</button>
            </div>
          ` : '';
          return `
            <div class="rec-card">
              <div class="rec-hd">
                <div>
                  <span class="tag rank">推荐 #${idx + 1}</span>
                  <span class="rec-wr wr-big ${cls}" style="font-size:19px;margin-left:6px;">${(wr * 100).toFixed(1)}%</span>${speedTag}
                  <span class="muted small" style="margin-left:6px;">${subText}</span>
                </div>
                <button class="btn primary small" data-apply-rec="${idx}">一键套用</button>
              </div>
              <div class="rec-mons">
                ${r.mons.map((m) => `
                  <span class="rec-mon-chip">
                    ${megaSwapBadgeHtml(m)}<b>${esc(DEX[m.id]?.name)}</b>
                    <span class="muted">Lv.${m.level} R${engine.rankOf(m)}${m.shiny ? '★' : ''}</span>
                  </span>
                `).join('')}
              </div>
              ${megaSwapBannerHtml(r.mons)}
              ${banHtml}
            </div>
          `;
        }).join('')}
      </div>
    `;

    body.querySelectorAll('[data-apply-rec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rec = results[Number(btn.dataset.applyRec)];
        state.team = rec.mons.map((m) => cloneMon(m));
        state.lastSim = { res: rec.stats, ms: 0 };
        renderTeamSlots();
        renderTargetDetail();
        renderSimResult();
        renderPicker();
      });
    });

    body.querySelectorAll('[data-apply-ban]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rec = results[Number(btn.dataset.applyBan)];
        const tips = rec?.banTips || [];
        state.team = rec.mons.map((m) => {
          const copy = cloneMon(m);
          const extra = tips.filter((t) => t.uid === m.uid).map((t) => t.moveKey);
          if (extra.length) copy.ban = [...new Set([...(copy.ban || []), ...extra])];
          return copy;
        });
        renderTeamSlots();
        renderTargetDetail();
        renderPicker();
        runManualSim();
      });
    });
  }

  /* ---------------- 视图 2：当前 Box 全量通关扫描 ---------------- */

  function savedClearedTier(item) {
    if (!state.save) return 0;
    if (item.kind === 'league') return state.save.eliteLeague?.[item.region]?.t || 0;
    return engine.bossEliteCleared(item.zoneId, state.save);
  }

  function itemUnclaimedGemTiers(item) {
    if (!state.save) return [];
    if (item.kind === 'league') {
      const lg = LEAGUES.find((l) => l.key === item.key);
      return lg ? engine.leagueUnclaimedGemTiers(lg, state.save) : [];
    }
    const b = DATA.bosses.find((x) => x.key === item.key);
    return b ? engine.bossUnclaimedGemTiers(b, state.save, false).map((x) => x.tier) : [];
  }

  function isNewUpgrade(item) {
    if (!item.passed || item.bestTier <= 0) return false;
    if (item.kind === 'boss' && state.save) {
      const b = DATA.bosses.find((x) => x.key === item.key);
      if (b) {
        const rew = engine.bossUnclaimedRewards(b, state.save);
        if (rew.gems.some((g) => g.tier <= item.bestTier)) return true;
        if (rew.items.some((t) => t <= item.bestTier)) return true;
        if (rew.capture && item.bestTier >= 1) return true;
        if (rew.frame && item.bestTier >= rew.frameTier) return true;
        if (rew.chroma.needed && (item.bestTier >= 6 || (b.mega && item.bestTier >= 5))) return true;
      }
    }
    const rem = itemUnclaimedGemTiers(item);
    if (state.save && rem.length) return rem.some((t) => t <= item.bestTier);
    return item.bestTier > savedClearedTier(item);
  }

  async function startBoxScan() {
    if (state.scanRunning) return;
    if (state.autoPoolMode === 'box' && !state.box.length) {
      openImportModal();
      return;
    }
    const pool = getAutoPool();
    if (!pool.length) {
      alert('候选池为空，请先导入存档或在单目标页切换为全图鉴模板池。');
      return;
    }

    const thPct = Math.max(1, Math.min(100, Number($('#scan-threshold').value) || 80));
    state.scanThreshold = thPct;
    $('#scan-threshold').value = thPct;

    state.scanRunning = true;
    state.scanCancelled = false;
    state.scanResults = [];
    state.scanSkippedLocked = 0;
    state.scanSkippedClaimed = 0;
    state.scanStartAt = performance.now();

    $('#btn-start-scan').disabled = true;
    $('#btn-cancel-scan').hidden = false;
    $('#scan-progress').hidden = false;
    $('#scan-kpis').hidden = false;
    $('#scan-progress-fill').style.width = '2%';
    $('#scan-progress-text').textContent = '准备扫描…';
    $('#scan-progress-eta').textContent = '';
    renderScanResults();

    const targetTierRaw = state.scanTargetTier;
    const targetTier = targetTierRaw === 'max' ? 'max' : Number(targetTierRaw);

    try {
      await engine.scanBoxClearancesAsync(pool, {
        threshold: thPct / 100,
        scope: state.scanScope,
        region: state.scanRegion,
        gemType: state.scanGemFilter,
        save: state.save,
        onlyUnlocked: state.scanOnlyUnlocked,
        onlyUnclaimed: state.scanOnlyUnclaimed,
        targetTier,
        verifyRuns: state.scanVerifyRuns,
        isNight: state.isNight,
        allowMegaSwap: state.allowMegaSwap,
        isCancelled: () => state.scanCancelled,
        onMeta: ({ skippedLocked, skippedClaimed }) => {
          state.scanSkippedLocked = skippedLocked || 0;
          state.scanSkippedClaimed = skippedClaimed || 0;
        },
        onProgress: (pct, text) => {
          $('#scan-progress-fill').style.width = pct + '%';
          $('#scan-progress-text').textContent = text;
        },
        onItem: (item, done, total) => {
          state.scanResults.push(item);
          const elapsedS = (performance.now() - state.scanStartAt) / 1000;
          const remainS = done < total ? Math.max(1, Math.round((elapsedS / done) * (total - done))) : 0;
          $('#scan-progress-eta').textContent = done < total
            ? `已用 ${elapsedS.toFixed(0)}s · 预计剩余 ~${remainS}s`
            : `总耗时 ${elapsedS.toFixed(1)}s`;
          renderScanResults();
        },
      });
    } finally {
      state.scanRunning = false;
      $('#btn-start-scan').disabled = false;
      $('#btn-cancel-scan').hidden = true;
      renderScanResults();
    }
  }

  function renderScanResults() {
    const all = state.scanResults;
    const passed = all.filter((x) => x.passed);
    const passedLeagues = passed.filter((x) => x.kind === 'league');
    const passedEliteBosses = passed.filter((x) => x.kind === 'boss' && x.bestTier > 0);
    const upgrades = all.filter(isNewUpgrade);

    if (all.length) {
      $('#scan-kpis').hidden = false;
      $('#scan-kpis').innerHTML = `
        <div class="kpi-card ok">
          <small>能打过目标（≥ ${state.scanThreshold}% 胜率）</small>
          <b>${passed.length} / ${all.length}</b>
        </div>
        <div class="kpi-card gold">
          <small>可打过精英联盟</small>
          <b>${passedLeagues.length} / ${all.filter((x) => x.kind === 'league').length}</b>
        </div>
        <div class="kpi-card blue">
          <small>可打过精英神兽（E1～E5 / ✦）</small>
          <b>${passedEliteBosses.length} / ${all.filter((x) => x.kind === 'boss').length}</b>
        </div>
        <div class="kpi-card ok">
          <small>🌟 可新突破（高于存档已过记录）</small>
          <b>${state.save ? upgrades.length : '—'}</b>
        </div>
      `;
    }

    const sf = state.scanFilter;
    let shown = all;
    if (sf === 'passed') shown = passed;
    else if (sf === 'upgrade') shown = upgrades;
    else if (sf === 'failed') shown = all.filter((x) => !x.passed);

    // 排序：精英联盟优先，其次按可过最高阶降序，再按胜率降序
    shown = [...shown].sort((a, b) =>
      (b.passed - a.passed) ||
      ((b.kind === 'league') - (a.kind === 'league')) ||
      (b.bestTier - a.bestTier) ||
      (b.winRate - a.winRate)
    );

    const skipParts = [];
    if (state.scanSkippedLocked > 0) skipParts.push(`未解锁 ${state.scanSkippedLocked} 个`);
    if (state.scanSkippedClaimed > 0) skipParts.push(`奖励与抓闪已完成 ${state.scanSkippedClaimed} 个`);
    const skipText = skipParts.length ? ` · 已跳过 ${skipParts.join('、')}` : '';
    $('#scan-summary-line').textContent = all.length
      ? `当前显示 ${shown.length} 项（阈值 ${state.scanThreshold}%${skipText}）`
      : (skipParts.length ? `当前筛选条件下无可扫描目标（已跳过 ${skipParts.join('、')}）` : '');

    const wrap = $('#scan-table-wrap');
    if (!all.length) {
      wrap.innerHTML = state.scanSkippedLocked > 0
        ? `<div class="empty-hint">当前筛选条件下共有 ${state.scanSkippedLocked} 个目标尚未在你的存档里解锁（未捕获该神兽或未通关对应地区联盟）。<br>如需预演未解锁目标，可取消勾选上方「仅扫描存档已解锁的精英神兽 / 联盟」。</div>`
        : `<div class="empty-hint">
            请先导入你的游戏存档，设置想要的胜率阈值（如 80%），点击上方「🚀 开始扫描当前 Box」。<br>
            扫描完成后，点击任意一行的「套用并细测」即可带着推荐阵容直接跳回模拟器看详细战报。
          </div>`;
      return;
    }
    if (!shown.length) {
      wrap.innerHTML = `<div class="empty-hint">当前筛选标签下暂无匹配项（可切换到「全部扫描结果」或调低胜率阈值重试）。</div>`;
      return;
    }

    wrap.innerHTML = `
      <table class="scan-table">
        <thead>
          <tr>
            <th>类型</th>
            <th>目标 / 地区</th>
            <th>存档进度</th>
            <th>可打过最高阶</th>
            <th>模拟胜率</th>
            <th>推荐 6 宠阵容</th>
            <th style="text-align:right;">操作</th>
          </tr>
        </thead>
        <tbody>
          ${shown.map((item) => {
            const origIdx = all.indexOf(item);
            const cleared = savedClearedTier(item);
            const bossObj = item.kind === 'boss' ? DATA.bosses.find((x) => x.key === item.key) : null;
            const rew = bossObj && state.save ? engine.bossUnclaimedRewards(bossObj, state.save) : null;
            const remTiers = itemUnclaimedGemTiers(item);
            const claimableNow = item.passed ? remTiers.filter((t) => t <= item.bestTier) : [];
            const canChromaNow = !!(item.passed && rew?.chroma?.needed && (item.bestTier >= 6 || (bossObj?.mega && item.bestTier >= 5)));
            const up = isNewUpgrade(item);
            const claimBadges = [];
            if (claimableNow.length) claimBadges.push(`<span class="tag new-clear">💎可领 ${claimableNow.map((t) => 'E' + TIER_ROMAN[t]).join('/')}</span>`);
            if (canChromaNow) claimBadges.push('<span class="tag shiny">✦可抓闪!</span>');
            if (!claimBadges.length && up) claimBadges.push('<span class="tag new-clear">可新突破!</span>');
            const tierBadge = item.passed
              ? `<span class="tag ${item.bestTier > 0 ? 'shiny' : 'rank'}">${tierLabel(item.bestTier)}</span>${claimBadges.length ? ' ' + claimBadges.join(' ') : ''}`
              : `<span class="tag ban">未过 ${tierLabel(item.testedTier)}</span>`;
            const monsHtml = (item.mons || []).map((m) =>
              `<span class="rec-mon-chip" style="padding:2px 6px;font-size:11px;">${megaSwapBadgeHtml(m)}<b>${esc(DEX[m.id]?.name)}</b><span class="muted">R${engine.rankOf(m)}${m.shiny ? '★' : ''}</span></span>`
            ).join('');
            const gemInfoHtml = item.kind === 'league'
              ? (() => {
                  const lg = LEAGUES.find((l) => l.key === item.key);
                  const ts = lg ? engine.leagueEliteGemTypes(lg) : [];
                  return ts.length ? ` · 💎${ts.map((t) => TYPES[t]?.name || t).join('/')}` : '';
                })()
              : (() => {
                  const gts = bossObj ? engine.bossEliteGemTypes(bossObj) : [];
                  return gts.length ? ` · 💎${bossObj.mega ? '至尊' : ''}${gts.map((t) => TYPES[t]?.name || t).join('/')}` : '';
                })();
            let progCell = '<span class="muted">—</span>';
            if (state.save) {
              if (bossObj && rew) {
                const cStage = rew.chroma.stage;
                const head = cStage === 3
                  ? '<span class="tag shiny">✦已抓闪</span>'
                  : cStage === 2
                    ? '<span class="tag new-clear">✦待1%抓闪</span>'
                    : cleared
                      ? `<span class="tag rank">已过 E${TIER_ROMAN[cleared]}</span>`
                      : '<span class="muted">未过精英</span>';
                const todo = [];
                if (rew.capture) todo.push('E1捕');
                if (rew.gems.length) todo.push(rew.gems.map((g) => `E${TIER_ROMAN[g.tier]}${g.isSecondary ? `(${TYPES[g.type]?.name || g.type})` : ''}`).join('/'));
                if (rew.items.length) todo.push(`道具E${rew.items.map((t) => TIER_ROMAN[t]).join('/')}`);
                if (rew.frame) todo.push(`框E${TIER_ROMAN[rew.frameTier]}`);
                if (rew.chroma.needed) todo.push(cStage === 2 ? '待抓闪' : cStage === 1 ? '待打✦战' : '未抓闪');
                progCell = `${head}<div class="muted" style="font-size:10.5px;margin-top:2px;">${todo.length ? '未完成: ' + esc(todo.join(' · ')) : '全部已完成'}</div>`;
              } else {
                progCell = `${cleared ? `<span class="tag rank">已过 E${TIER_ROMAN[cleared]}</span>` : '<span class="muted">未过精英</span>'}${remTiers.length ? `<div class="muted" style="font-size:10.5px;margin-top:2px;">未领: ${remTiers.map((t) => 'E' + TIER_ROMAN[t]).join('/')}</div>` : '<div class="muted" style="font-size:10.5px;margin-top:2px;">宝石已领完</div>'}`;
              }
            }
            return `
              <tr>
                <td>${item.kind === 'league' ? '<span class="tag league-tag">🏆 联盟</span>' : (bossObj?.mega ? '<span class="tag shiny">💎超级</span>' : '<span class="tag">神兽</span>')}</td>
                <td>
                  <b>${esc(item.name)}</b>
                  <div class="muted" style="font-size:11px;">${esc(REGION_NAMES[item.region] || item.region)} · ${esc(item.zoneName)}${esc(gemInfoHtml)}</div>
                </td>
                <td>${progCell}</td>
                <td>${tierBadge}</td>
                <td><b class="wr-big ${wrClass(item.winRate)}" style="font-size:15px;">${(item.winRate * 100).toFixed(1)}%</b></td>
                <td><div class="rec-mons">${monsHtml}</div></td>
                <td style="text-align:right;">
                  <button class="btn primary small" data-jump-scan="${origIdx}">套用并细测</button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;

    wrap.querySelectorAll('[data-jump-scan]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = state.scanResults[Number(btn.dataset.jumpScan)];
        if (!item) return;
        state.targetKind = item.kind;
        state.targetKey = item.key;
        state.eliteTier = item.passed ? item.bestTier : item.testedTier;
        state.team = (item.mons || []).map((m) => cloneMon(m));
        state.lastSim = null;
        state.lastAuto = null;
        switchView('sim');
        renderTargetList();
        syncTargetDefaults();
        runCurrentSim();
      });
    });
  }

  /* ---------------- 视图 3：地下通道 / 糖果工厂 / 方块首领推荐 ---------------- */

  function initFarmSelectors() {
    const nUgThemes = DATA.underground.THEMES.length;
    const ugThemes = [
      `<option value="all">🗺️ 全 ${nUgThemes} 地形轮换每日规划（模拟多坑位刷新，推荐）</option>`,
      ...DATA.underground.THEMES.map((th) => `<option value="${th.key}">单地形：${esc(th.name)}（${th.types.map((t) => TYPES[t]?.name || t).join('/')}）</option>`),
    ];
    $('#farm-ug-theme').innerHTML = ugThemes.join('');
    $('#farm-ug-theme').value = state.farmUgTheme;

    const candyOpts = [
      '<option value="all">全 18 属性日综合通用队</option>',
      ...Object.values(TYPES).map((t) => `<option value="${t.key}">${esc(t.name)}属性日</option>`),
    ];
    $('#farm-candy-type').innerHTML = candyOpts.join('');
    $('#farm-candy-type').value = state.farmCandyType;

    // 同步初始化自定义层数模拟的地形与属性日下拉框
    if ($('#custom-ug-theme')) {
      $('#custom-ug-theme').innerHTML = [
        ...DATA.underground.THEMES.map((th) => `<option value="${th.key}">${esc(th.name)}（${th.types.map((t) => TYPES[t]?.name || t).join('/')}）</option>`),
        `<option value="all">全部 ${nUgThemes} 地形轮换均值</option>`,
      ].join('');
      $('#custom-ug-theme').value = state.customUgTheme;
    }
    if ($('#custom-candy-type')) {
      $('#custom-candy-type').innerHTML = candyOpts.join('');
      $('#custom-candy-type').value = state.customCandyType;
    }

    const blocOpts = [
      '<option value="all">全 16 只首领综合通用队</option>',
      ...DATA.blocBoss.BOSSES.map((id) => {
        const d = DEX[id];
        return `<option value="${id}">${esc(d?.name || id)}（${(d?.types || []).map((t) => TYPES[t]?.name || t).join('/')}）</option>`;
      }),
    ];
    $('#farm-bloc-boss').innerHTML = blocOpts.join('');
    $('#farm-bloc-boss').value = state.farmBlocBoss;
    updateBlocMovesHint();
  }

  function updateBlocMovesHint() {
    const el = $('#farm-bloc-moves');
    if (state.farmBlocBoss === 'all') {
      el.innerHTML = '16 只首领轮换，每只固定 3 个技能循环释放（部分含 <b>AOE 全屏技</b>）。';
      return;
    }
    const id = Number(state.farmBlocBoss);
    const mvs = DATA.blocBoss.MOVES[id] || [];
    el.innerHTML = 'Boss 技能循环：' + mvs.map((k) => {
      const m = MOVES[k];
      const sp = DATA.blocBoss.SPREAD.includes(k);
      return `<span class="tag ${sp ? 'ban' : ''}">${esc(m?.name || k)}${sp ? '·AOE' : ''}</span>`;
    }).join(' ');
  }

  function switchFarmMode(fm) {
    state.farmMode = fm;
    $('#farm-mode-tabs').querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.fm === fm));
    $('#farm-ctrl-underground').hidden = fm !== 'underground';
    if ($('#farm-ctrl-ug-adv')) $('#farm-ctrl-ug-adv').hidden = fm !== 'underground';
    if ($('#farm-ug-park-chips')) $('#farm-ug-park-chips').hidden = fm !== 'underground' || state.farmUgParkMode !== 'custom';
    if ($('#farm-ug-usage-bar')) $('#farm-ug-usage-bar').hidden = fm !== 'underground';
    $('#farm-ctrl-candy').hidden = fm !== 'candy';
    $('#farm-ctrl-bloc').hidden = fm !== 'bloc';
    if ($('#farm-ctrl-tower')) $('#farm-ctrl-tower').hidden = fm !== 'tower';
    if ($('#btn-run-farm')) {
      $('#btn-run-farm').textContent = fm === 'tower' ? '🗼 模拟整箱对战塔层数' : '⚡ 生成推荐阵容';
    }
    renderUndergroundStatusBar();
    updateCustomPanelMode();
  }

  /* ---------------- 自定义精灵模拟层数（地下通道 3 宠 / 糖果工厂 6 宠 / 对战塔 1~18 宠） ---------------- */

  function currentCustomTeam() {
    if (state.farmMode === 'candy') return state.customCandyTeam;
    if (state.farmMode === 'tower') return state.customTowerTeam;
    return state.customUgTeam;
  }
  function currentCustomMaxSlots() {
    if (state.farmMode === 'candy') return DATA.candyRun.TEAM;
    if (state.farmMode === 'tower') return 18;
    return DATA.underground.TEAM;
  }

  function updateCustomPanelMode() {
    const panel = $('#farm-custom-panel');
    if (!panel) return;
    const isUg = state.farmMode === 'underground';
    const isCandy = state.farmMode === 'candy';
    const isTower = state.farmMode === 'tower';
    panel.hidden = !(isUg || isCandy || isTower);
    if (!isUg && !isCandy && !isTower) return;

    $('#custom-mode-badge').textContent = isUg
      ? '地下通道 · 最多 3 只'
      : isCandy
        ? '糖果工厂 · 最多 6 只'
        : '对战塔自定义精简队 · 最多 18 只（上方按钮为整箱模拟）';
    $('#custom-ug-theme-wrap').hidden = !isUg;
    $('#custom-ug-start-wrap').hidden = !isUg;
    $('#custom-candy-type-wrap').hidden = !isCandy;
    if ($('#custom-tower-week-wrap')) $('#custom-tower-week-wrap').hidden = !isTower;
    renderCustomSlots();
    renderCustomSuggestions();
    renderCustomResult();
  }

  function getCustomPickerPool() {
    const src = state.customPickerSrc;
    if (src === 'box') {
      return effectiveBox().filter((m) => state.includeAway || m._source === 'pc');
    }
    const isMax = src === 'dex-max';
    const rank = (isMax || src === 'dex-r5') ? 5 : 0;
    return Object.values(DEX)
      .filter((d) => d.id < 90000)
      .map((d) => {
        let taste = null;
        if (isMax) {
          const main = d.stats.atk >= d.stats.spa ? 'atk' : 'spa';
          const dump = main === 'atk' ? 'spa' : 'atk';
          taste = { h: dump, up: { [main]: 25 }, sw: {}, n: 25 };
        }
        return {
          uid: `cust_${d.id}_${Math.random().toString(36).slice(2, 6)}`,
          id: d.id,
          level: 100,
          shiny: isMax ? !d.noShiny : false,
          rank,
          taste,
          _source: 'tpl',
        };
      });
  }

  function renderCustomSlots() {
    const el = $('#farm-custom-slots');
    if (!el) return;
    const team = currentCustomTeam();
    const maxSlots = currentCustomMaxSlots();
    const editTarget = state.farmMode === 'candy'
      ? 'custom-candy'
      : state.farmMode === 'tower'
        ? 'custom-tower'
        : 'custom-ug';
    const visibleSlots = state.farmMode === 'tower' ? Math.min(maxSlots, Math.max(6, team.length + 1)) : maxSlots;
    const html = [];
    for (let i = 0; i < visibleSlots; i++) {
      const m = team[i];
      if (!m) {
        html.push(`<div class="slot empty"><span>槽位 ${i + 1}（下方搜索添加）</span></div>`);
        continue;
      }
      const d = DEX[m.id];
      const rk = engine.rankOf(m);
      const tasteTxt = engine.tasteSummary(m.taste);
      html.push(`
        <div class="slot">
          <div class="slot-top">
            <div>
              <div class="slot-name">${esc(d?.name || m.id)}</div>
              <div style="display:flex;gap:3px;margin-top:3px;">${d ? d.types.map(typeChipHtml).join('') : ''}</div>
            </div>
            <div class="slot-actions">
              ${slotMegaButtonsHtml(m, i, 'data-cmega-to', true)}
              <button class="btn ghost xs" data-cedit="${i}">编辑</button>
              <button class="btn ghost xs danger" data-crm="${i}">×</button>
            </div>
          </div>
          <div class="slot-tags">
            <span class="tag">${esc(lvBadgeText(m))}</span>
            ${rk ? `<span class="tag rank">R${rk}</span>` : ''}
            ${m.shiny ? `<span class="tag shiny" title="${m._shinyBonus != null ? '单宠自定义闪光加成' : '当前生效的闪光全属性加成'}">★闪+${Math.round((engine.shinyBonusOf(m) || 0) * 1000) / 10}%</span>` : ''}
            ${megaSwapBadgeHtml(m)}
            ${tasteTxt !== '无味' ? `<span class="tag">${esc(tasteTxt)}</span>` : ''}
            ${m.ban?.length ? `<span class="tag ban">禁${m.ban.length}招</span>` : ''}
          </div>
        </div>
      `);
    }
    el.innerHTML = html.join('');
    el.querySelectorAll('[data-cmega-to]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [idxStr, idStr] = btn.dataset.cmegaTo.split(':');
        const m = team[Number(idxStr)];
        if (!m) return;
        applyMegaFormChange(m, Number(idStr));
        state.lastCustomResult = null;
        renderCustomSlots();
        renderCustomResult();
      });
    });
    el.querySelectorAll('[data-cedit]').forEach((btn) => {
      btn.addEventListener('click', () => openEditModal(Number(btn.dataset.cedit), editTarget));
    });
    el.querySelectorAll('[data-crm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        team.splice(Number(btn.dataset.crm), 1);
        state.lastCustomResult = null;
        renderCustomSlots();
        renderCustomResult();
      });
    });
  }

  function renderCustomSuggestions() {
    const el = $('#custom-mon-suggest');
    if (!el) return;
    const pool = getCustomPickerPool();
    if (!pool.length) {
      el.innerHTML = '<span class="muted small">当前来源暂无宝可梦（未导入存档时可切换为「全图鉴满配」）。</span>';
      return;
    }
    const ugStatus = (state.farmMode === 'underground' && state.customPickerSrc === 'box')
      ? getUndergroundUsageStatus()
      : null;
    const isUgBusy = (m) => {
      if (!ugStatus || !ugStatus.hasSave) return false;
      return ugStatus.blockedSet.has(m.uid) || m._source === 'under';
    };
    const q = state.customSearch.trim().toLowerCase();
    let list = pool;
    if (q) {
      list = pool.filter((m) => {
        const d = DEX[m.id];
        if (!d) return false;
        return d.name.toLowerCase().includes(q) ||
          String(d.id).includes(q) ||
          d.types.some((t) => (TYPES[t]?.name || t).toLowerCase().includes(q) || t.includes(q));
      });
    } else {
      // 未输入关键词时按种族值/Rank 优先展示热门强宠前 24 只；地下通道且勾选排除时优先排今日可用精灵
      list = [...pool].sort((a, b) => {
        if (ugStatus && state.farmUgExcludeUsed) {
          const ba = isUgBusy(a) ? 1 : 0;
          const bb = isUgBusy(b) ? 1 : 0;
          if (ba !== bb) return ba - bb;
        }
        const ra = engine.rankOf(a), rb = engine.rankOf(b);
        const sa = DEX[a.id].stats, sb = DEX[b.id].stats;
        const ba = sa.hp + sa.atk + sa.def + sa.spa + sa.spd + sa.spe;
        const bb = sb.hp + sb.atk + sb.def + sb.spa + sb.spd + sb.spe;
        return (rb - ra) || (bb - ba);
      });
    }
    const shown = list.slice(0, 24);
    if (!shown.length) {
      el.innerHTML = '<span class="muted small">无匹配宝可梦</span>';
      return;
    }
    el.innerHTML = shown.map((m, i) => {
      const d = DEX[m.id];
      const rk = engine.rankOf(m);
      let busyBadge = '';
      let busyCls = '';
      if (ugStatus && ugStatus.hasSave) {
        if (ugStatus.inFlightSet.has(m.uid) || m._source === 'under') {
          busyBadge = '<span class="tag shiny">在途</span>';
          busyCls = ' is-ug-busy';
        } else if (ugStatus.inCandySet.has(m.uid)) {
          busyBadge = '<span class="tag gem-tag">糖果中</span>';
          busyCls = ' is-ug-busy';
        } else if (ugStatus.usedTodaySet.has(m.uid)) {
          busyBadge = '<span class="tag ban">今日已用</span>';
          busyCls = ' is-ug-busy';
        }
      }
      return `<button class="custom-pick-btn${busyCls}" data-cpick="${i}" title="点击加入自定义队伍">
        <b>+ ${esc(d.name)}</b>
        ${d.types.map(typeChipHtml).join('')}
        <span class="muted">R${rk}${m.shiny ? '★' : ''}</span>
        ${busyBadge}
      </button>`;
    }).join('');
    el.querySelectorAll('[data-cpick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = shown[Number(btn.dataset.cpick)];
        if (!picked) return;
        const team = currentCustomTeam();
        const maxSlots = currentCustomMaxSlots();
        if (team.length >= maxSlots) {
          alert(`当前模式最多上阵 ${maxSlots} 只，请先点槽位「×」移出再添加。`);
          return;
        }
        if (state.customPickerSrc === 'box' && team.some((x) => x.uid === picked.uid)) {
          alert('这只存档精灵已在队伍中。');
          return;
        }
        team.push(cloneMon(picked, state.customPickerSrc === 'box' ? picked.uid : undefined));
        state.lastCustomResult = null;
        renderCustomSlots();
        renderCustomResult();
      });
    });
  }

  function applyTeamToCustom(mons, ugThemeKey = null, ugStartFloor = null) {
    if (state.farmMode === 'candy') {
      state.customCandyTeam = (mons || []).slice(0, DATA.candyRun.TEAM).map((m) => cloneMon(m));
    } else if (state.farmMode === 'tower') {
      state.customTowerTeam = (mons || []).slice(0, 18).map((m) => cloneMon(m));
    } else {
      state.customUgTeam = (mons || []).slice(0, DATA.underground.TEAM).map((m) => cloneMon(m));
      if (ugThemeKey && ugThemeKey !== 'all') {
        state.customUgTheme = ugThemeKey;
        if ($('#custom-ug-theme')) $('#custom-ug-theme').value = ugThemeKey;
      }
      if (ugStartFloor) {
        state.customUgStart = ugStartFloor;
        if ($('#custom-ug-start')) $('#custom-ug-start').value = String(ugStartFloor);
      }
    }
    state.lastCustomResult = null;
    updateCustomPanelMode();
    $('#farm-custom-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function runCustomFloorSim() {
    if (state.customRunning) return;
    const team = currentCustomTeam();
    if (!team.length) {
      alert('请先在下方搜索添加 1 只以上精灵，或点击推荐队伍里的「🧪 套用到自定义细测」。');
      return;
    }

    state.customRunning = true;
    state.customCancelled = false;
    $('#btn-run-custom-floor').disabled = true;
    $('#btn-cancel-custom').hidden = false;
    $('#custom-progress').hidden = false;
    $('#custom-progress-fill').style.width = '2%';
    $('#custom-progress-text').textContent = '准备开始模拟…';
    $('#custom-progress-eta').textContent = '';

    const t0 = performance.now();
    try {
      let res;
      if (state.farmMode === 'candy') {
        res = await modes.simulateCandyCustomAsync(team, state.customCandyType, {
          runs: state.customRuns,
          isCancelled: () => state.customCancelled,
          onProgress: (pct, text) => {
            $('#custom-progress-fill').style.width = pct + '%';
            $('#custom-progress-text').textContent = text;
            const el = (performance.now() - t0) / 1000;
            $('#custom-progress-eta').textContent = `已用 ${el.toFixed(1)}s`;
          },
        });
        if (res) state.lastCustomResult = { kind: 'candy', res, ms: Math.round(performance.now() - t0) };
      } else if (state.farmMode === 'tower') {
        res = await modes.simulateTowerCustomAsync(team, {
          weekMode: state.customTowerWeekMode,
          runs: Math.min(100, state.customRuns),
          isCancelled: () => state.customCancelled,
          onProgress: (pct, text) => {
            $('#custom-progress-fill').style.width = pct + '%';
            $('#custom-progress-text').textContent = text;
            const el = (performance.now() - t0) / 1000;
            $('#custom-progress-eta').textContent = `已用 ${el.toFixed(1)}s`;
          },
        });
        if (res) state.lastCustomResult = { kind: 'tower', res, ms: Math.round(performance.now() - t0) };
      } else {
        res = await modes.simulateUndergroundCustomAsync(team, state.customUgTheme, {
          startFloor: state.customUgStart,
          runs: state.customRuns,
          isCancelled: () => state.customCancelled,
          onProgress: (pct, text) => {
            $('#custom-progress-fill').style.width = pct + '%';
            $('#custom-progress-text').textContent = text;
            const el = (performance.now() - t0) / 1000;
            $('#custom-progress-eta').textContent = `已用 ${el.toFixed(1)}s`;
          },
        });
        if (res) state.lastCustomResult = { kind: 'underground', res, ms: Math.round(performance.now() - t0) };
      }
      renderCustomResult();
    } finally {
      state.customRunning = false;
      $('#btn-run-custom-floor').disabled = false;
      $('#btn-cancel-custom').hidden = true;
      $('#custom-progress').hidden = true;
    }
  }

  function renderCustomResult() {
    const wrap = $('#farm-custom-result');
    if (!wrap) return;
    const item = state.lastCustomResult;
    if (!item || item.kind !== state.farmMode) {
      wrap.innerHTML = '';
      return;
    }
    const r = item.res;
    if (item.kind === 'underground') {
      const thName = r.themeKey === 'all'
        ? `全 ${DATA.underground.THEMES.length} 地形轮换`
        : (DATA.underground.THEMES.find((x) => x.key === r.themeKey)?.name || r.themeKey);
      const l = r.loot;
      const killersHtml = r.topKillers.length
        ? r.topKillers.map((k) => `<span class="tag ${k.isGuard ? 'ban' : ''}">${k.isGuard ? '守卫·' : '野怪·'}${esc(k.name)} ${(k.pct * 100).toFixed(1)}%</span>`).join(' ')
        : '<span class="tag new-clear">全部满层通关，无翻车记录！</span>';
      wrap.innerHTML = `
        <div class="divider"></div>
        <div class="panel-hd" style="margin-bottom:8px;">
          <b>📊 自定义模拟报告 · ${esc(thName)}（${r.startFloor}F 起 · ${r.runs} 场）</b>
          <span class="muted small">耗时 ${(item.ms / 1000).toFixed(2)}s</span>
        </div>
        <div class="scan-kpis" style="margin-bottom:10px;">
          <div class="kpi-card gold"><small>中位层数（Median）</small><b>${r.medianFloor} 层</b></div>
          <div class="kpi-card ok"><small>平均层数（Mean）</small><b>${r.avgFloor.toFixed(1)} 层</b></div>
          <div class="kpi-card blue"><small>最高 / 最低（P25～P75）</small><b>${r.maxFloor} / ${r.minFloor}</b></div>
          <div class="kpi-card"><small>500F+ 突破率 · 传说/超级晶洞</small><b>${(r.clear500Rate * 100).toFixed(1)}% · ${l.g3.toFixed(2)}/${(l.g4 || 0).toFixed(2)}</b></div>
        </div>
        <div class="kv-grid" style="margin-bottom:8px;">
          <div class="kv"><span>25%～75% 分位区间</span><b>${r.p25Floor}F ～ ${r.p75Floor}F</b></div>
          <div class="kv"><span>守卫战败占比 / 均过守卫</span><b>${(r.guardLossRate * 100).toFixed(1)}% · ${r.avgGuards.toFixed(1)} 守</b></div>
          <div class="kv"><span>场均超级 / 传说 / 稀有晶洞</span><b>${(l.g4 || 0).toFixed(2)} / ${l.g3.toFixed(2)} / ${l.g2.toFixed(2)} 个</b></div>
          <div class="kv"><span>场均碎片 / 星桃果 / 耗时</span><b>${Math.round(l.shards)} 碎 · ${l.starf.toFixed(1)}果 · ~${l.estMin}分</b></div>
        </div>
        <div class="dist-bars">
          ${r.buckets.map((b) => `
            <div class="dist-col">
              <span class="muted">${b.label}</span>
              <b>${(b.pct * 100).toFixed(1)}%</b>
              <div class="dist-bar-bg"><i style="width:${(b.pct * 100).toFixed(1)}%"></i></div>
            </div>
          `).join('')}
        </div>
        <div style="margin-top:10px;font-size:12px;">
          <span class="muted">高频翻车对手：</span> ${killersHtml}
        </div>
      `;
    } else if (item.kind === 'tower') {
      const modeLbl = r.weekMode === 'multi-week' ? '多周随机泛用均值' : `本周实塔（${r.weekKey}）`;
      const failHtml = r.topFailBands.length
        ? r.topFailBands.map((b) => `<span class="tag ban">${esc(b.band)}（${b.theme.map((t) => TYPES[t]?.name || t).join('/')}） ${(b.pct * 100).toFixed(0)}%</span>`).join(' ')
        : '<span class="tag new-clear">全程未翻车</span>';
      wrap.innerHTML = `
        <div class="divider"></div>
        <div class="panel-hd" style="margin-bottom:8px;">
          <b>📊 对战塔自定义精简队模拟 · ${esc(modeLbl)}（${r.runs} 场 · 去重 ${r.rosterCount} 只）</b>
          <span class="muted small">耗时 ${(item.ms / 1000).toFixed(2)}s</span>
        </div>
        <div class="scan-kpis" style="margin-bottom:10px;">
          <div class="kpi-card gold"><small>中位层数（Median）</small><b>${r.medianFloor} 层</b></div>
          <div class="kpi-card ok"><small>平均层数（Mean）</small><b>${r.avgFloor.toFixed(1)} 层</b></div>
          <div class="kpi-card blue"><small>最高 / 最低（P25～P75）</small><b>${r.maxFloor} / ${r.minFloor}</b></div>
          <div class="kpi-card"><small>周均总 BP / 里程碑蛋</small><b>${Math.round(r.avgTotalBp)} BP · ${r.avgEggs.toFixed(2)} 蛋</b></div>
        </div>
        <div class="kv-grid" style="margin-bottom:8px;">
          <div class="kv"><span>80F(1蛋) / 100F(金框) 达成率</span><b>${(r.reach80Rate * 100).toFixed(0)}% / ${(r.reach100Rate * 100).toFixed(0)}%</b></div>
          <div class="kv"><span>150F(2蛋) / 200F(3蛋) 达成率</span><b>${(r.reach150Rate * 100).toFixed(0)}% / ${(r.reach200Rate * 100).toFixed(0)}%</b></div>
        </div>
        <div class="dist-bars" style="grid-template-columns:repeat(5,minmax(0,1fr));">
          ${r.buckets.map((b) => `
            <div class="dist-col">
              <span class="muted">${b.label}</span>
              <b>${(b.pct * 100).toFixed(1)}%</b>
              <div class="dist-bar-bg"><i style="width:${(b.pct * 100).toFixed(1)}%"></i></div>
            </div>
          `).join('')}
        </div>
        <div style="margin-top:10px;font-size:12px;"><span class="muted">高频卡点层段：</span> ${failHtml}</div>
      `;
    } else {
      const tpName = r.typeKey === 'all' ? '全 18 属性综合' : `${TYPES[r.typeKey]?.name || r.typeKey}属性日`;
      wrap.innerHTML = `
        <div class="divider"></div>
        <div class="panel-hd" style="margin-bottom:8px;">
          <b>📊 糖果工厂自定义模拟报告 · ${esc(tpName)}（${r.runs} 场）</b>
          <span class="muted small">耗时 ${(item.ms / 1000).toFixed(2)}s</span>
        </div>
        <div class="scan-kpis" style="margin-bottom:10px;">
          <div class="kpi-card gold"><small>中位层数（Median）</small><b>${r.medianFloor} 层</b></div>
          <div class="kpi-card ok"><small>平均层数（Mean）</small><b>${r.avgFloor.toFixed(1)} 层</b></div>
          <div class="kpi-card blue"><small>最高 / 最低（P25～P75）</small><b>${r.maxFloor} / ${r.minFloor}</b></div>
          <div class="kpi-card"><small>均大糖果 / 神奇糖果 / 经验</small><b>${r.avgBig.toFixed(1)} / ${r.avgRare.toFixed(1)} / ${(r.avgTotalXp / 1e6).toFixed(1)}M</b></div>
        </div>
        <div class="dist-bars" style="grid-template-columns:repeat(5,minmax(0,1fr));">
          ${r.buckets.map((b) => `
            <div class="dist-col">
              <span class="muted">${b.label}</span>
              <b>${(b.pct * 100).toFixed(1)}%</b>
              <div class="dist-bar-bg"><i style="width:${(b.pct * 100).toFixed(1)}%"></i></div>
            </div>
          `).join('')}
        </div>
      `;
    }
  }

  function renderUgParkChips() {
    const wrap = $('#farm-ug-park-chips');
    if (!wrap) return;
    wrap.hidden = state.farmMode !== 'underground' || state.farmUgParkMode !== 'custom';
    if (wrap.hidden) return;
    const set = new Set(state.farmUgParkedThemes || []);
    const thIcons = {
      flooded: '🌊', volcanic: '🌋', crystal: '❄️', dark: '🌑', ancient: '🐉', galleries: '⛏️',
      lush: '🌿', industrial: '⚙️', frozen: '🧊', ossuary: '💀', hideout: '🥊', meteor: '☄️',
    };
    wrap.innerHTML = `<span class="muted small" style="margin-right:4px;">点击切换要停靠不打的烂图（已选 ${set.size} 张）：</span>` +
      DATA.underground.THEMES.map((th) =>
        `<button type="button" class="ug-park-chip ${set.has(th.key) ? 'active' : ''}" data-park-th="${th.key}">${thIcons[th.key] || ''} ${esc(th.name)}</button>`
      ).join('');
    wrap.querySelectorAll('[data-park-th]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.parkTh;
        const cur = new Set(state.farmUgParkedThemes || []);
        if (cur.has(k)) cur.delete(k);
        else cur.add(k);
        state.farmUgParkedThemes = [...cur];
        renderUgParkChips();
      });
    });
  }

  function monChipHtml(m, extraText = '') {
    const d = DEX[m.id];
    const isBor = !!(m._borrowed || m.lent || m._source === 'lent' || String(m.uid || '').startsWith('bor:'));
    const borBadge = isBor ? '<span class="tag borrow-tag" title="好友借宠（自动继承你的地区闪图鉴，无禁技）">借</span>' : '';
    const megaBadge = d?.mega ? '<span class="tag gem-tag">M</span>' : '';
    const upBadge = m._upgradeTag ? `<span class="tag upgrade-tag" title="${esc(m._gemNote || m._upgradeTag)}">${esc(m._upgradeTag)}</span>` : '';
    return `
      <span class="rec-mon-chip">
        ${borBadge}${megaBadge}${megaSwapBadgeHtml(m)}<b>${esc(d?.name || m.id)}</b>${upBadge}
        ${d ? d.types.map(typeChipHtml).join('') : ''}
        <span class="muted">${esc(lvBadgeText(m))} R${engine.rankOf(m)}${m.shiny ? '★' : ''}${extraText ? ' · ' + esc(extraText) : ''}</span>
      </span>
    `;
  }

  async function runFarmRecommend() {
    if (state.farmRunning) return;
    if (state.autoPoolMode === 'box' && !state.box.length) {
      openImportModal();
      return;
    }
    const pool = getAutoPool();
    if (!pool.length) { alert('候选池为空，请先导入存档。'); return; }

    const wrap = $('#farm-result-wrap');
    if (state.farmMode === 'underground') {
      const ugStatus = getUndergroundUsageStatus();
      const applyExclude = state.autoPoolMode === 'box' && state.farmUgExcludeUsed && ugStatus.hasSave;
      let ugPool = pool;
      let excludedCount = 0;
      let exclUsed = 0, exclFlight = 0, exclCandy = 0;
      if (applyExclude) {
        ugPool = [];
        for (const m of pool) {
          const inFlight = ugStatus.inFlightSet.has(m.uid) || m._source === 'under';
          const usedToday = ugStatus.usedTodaySet.has(m.uid);
          const inCandy = ugStatus.inCandySet.has(m.uid);
          if (inFlight || usedToday || inCandy) {
            excludedCount++;
            if (inFlight) exclFlight++;
            else if (inCandy) exclCandy++;
            else exclUsed++;
          } else {
            ugPool.push(m);
          }
        }
      }
      const isRemainMode = state.farmUgTeams === 'remain';
      const isDynamicMode = state.farmUgTeams === 'dynamic';
      const targetNumTeams = isRemainMode
        ? (state.autoPoolMode === 'box' && ugStatus.hasSave ? ugStatus.remainingRuns : (ugStatus.hasSave ? ugStatus.dailyMax : 10))
        : isDynamicMode
          ? 3
          : (Number(state.farmUgTeams) || 10);

      if (targetNumTeams <= 0) {
        wrap.innerHTML = `
          <div class="panel">
            <div class="panel-hd">
              <div>
                <h2>✅ 今日 ${ugStatus.sentToday} / ${ugStatus.dailyMax} 次地下通道远征已全部派完</h2>
                <div class="muted small" style="margin-top:4px;">按游戏巴黎日历（${esc(ugStatus.todayParis)}），今天已没有剩余可派次数。如果你想提前预演明天重置后的满额编队，可以点右侧按钮。</div>
              </div>
              <button class="btn accent" id="btn-ug-preview-tomorrow">🔮 预演明日全 ${ugStatus.dailyMax} 队（含今日已用）</button>
            </div>
          </div>
        `;
        $('#btn-ug-preview-tomorrow')?.addEventListener('click', () => {
          state.farmUgExcludeUsed = false;
          state.farmUgTeams = ugStatus.dailyMax;
          if ($('#farm-ug-exclude-used')) $('#farm-ug-exclude-used').checked = false;
          if ($('#farm-ug-teams')) $('#farm-ug-teams').value = String(ugStatus.dailyMax);
          renderUndergroundStatusBar();
          renderCustomSuggestions();
          runFarmRecommend();
        });
        return;
      }

      if (ugPool.length < DATA.underground.TEAM) {
        wrap.innerHTML = `
          <div class="panel">
            <div class="panel-hd">
              <div>
                <h2>⚠️ 今日可用精灵不足 3 只（剩余 ${ugPool.length} 只）</h2>
                <div class="muted small" style="margin-top:4px;">已排除 ${excludedCount} 只占用精灵（今日已用 ${exclUsed} · 在途 ${exclFlight} · 糖果工厂 ${exclCandy}）。可取消勾选「排除今日已用」来预演明日完整编队。</div>
              </div>
              <button class="btn ghost" id="btn-ug-uncheck-retry">取消排除并重新生成</button>
            </div>
          </div>
        `;
        $('#btn-ug-uncheck-retry')?.addEventListener('click', () => {
          state.farmUgExcludeUsed = false;
          if ($('#farm-ug-exclude-used')) $('#farm-ug-exclude-used').checked = false;
          renderUndergroundStatusBar();
          renderCustomSuggestions();
          runFarmRecommend();
        });
        return;
      }

      state.farmRunning = true;
      state.farmCancelled = false;
      $('#btn-run-farm').disabled = true;
      $('#farm-progress').hidden = false;
      $('#farm-progress-fill').style.width = '5%';
      $('#farm-progress-text').textContent = '开始规划每日远征编队…';
      const t0 = performance.now();
      try {
        const activeThemes = ugStatus.activeThemes;
        const ugRaw = state.save?.raw?.under || {};
        const recordAlreadyUsed = !!(ugRaw.log && ugStatus.isToday && ugStatus.usedTodaySet.size > 0 && state.farmUgReserveRecord && false);
        const defaultParkArr = state.farmUgParkMode === 'custom'
          ? (state.farmUgParkedThemes || [])
          : state.farmUgParkMode === 'auto-3'
            ? ['ancient', 'dark', 'ossuary']
            : state.farmUgParkMode === 'auto-1'
              ? ['dark']
              : state.farmUgParkMode === 'none'
                ? []
                : ['ancient', 'dark'];
        const defaultParkSet = new Set(defaultParkArr);
        const firstPlayableBay = ugStatus.openWaitingThemes.find((k) => !defaultParkSet.has(k));
        const effTheme = (isDynamicMode && state.farmUgTheme === 'all')
          ? (firstPlayableBay || ugStatus.openWaitingThemes[0] || ugStatus.activeThemes[0] || 'lush')
          : state.farmUgTheme;
        const res = await modes.recommendUndergroundDailyPlanAsync(ugPool, effTheme, {
          numTeams: targetNumTeams,
          startMode: state.farmUgStart,
          maxStartFloor: state.farmUgMaxStart,
          runs: state.farmUgPrecision === 'high' ? 30 : state.farmUgPrecision === 'fast' ? 10 : 14,
          activeThemes,
          openWaitingThemes: ugStatus.openWaitingThemes,
          allowMegaSwap: state.allowMegaSwap,
          allowBorrow: state.farmUgAllowBorrow,
          excludeMegaLegends: state.farmUgMegaLegMode,
          includeUpgrades: state.farmUgIncludeUpgrades,
          reserveRecordTeam: state.farmUgReserveRecord,
          parkMode: state.farmUgParkMode,
          parkedThemes: state.farmUgParkedThemes,
          planMode: isDynamicMode ? 'dynamic' : 'global',
          precision: state.farmUgPrecision,
          remainingRuns: ugStatus.hasSave ? ugStatus.remainingRuns : 10,
          recordAlreadyUsed,
          saveRaw: state.save?.raw || null,
          isCancelled: () => state.farmCancelled,
          onProgress: (pct, text) => {
            $('#farm-progress-fill').style.width = pct + '%';
            $('#farm-progress-text').textContent = text;
          },
        });
        if (!res || state.farmCancelled) return;
        state.lastFarmUgTeams = res.teams;
        const ms = Math.round(performance.now() - t0);
        const thMap = Object.fromEntries(DATA.underground.THEMES.map((x) => [x.key, x]));
        const thIcons = {
          flooded: '🌊', volcanic: '🌋', crystal: '❄️', dark: '🌑', ancient: '🐉', galleries: '⛏️',
          lush: '🌿', industrial: '⚙️', frozen: '🧊', ossuary: '💀', hideout: '🥊', meteor: '☄️',
        };
        const thName = isDynamicMode
          ? `实时动态派队 · ${thMap[res.dynamicThemeKey]?.name || res.dynamicThemeKey}`
          : res.isMultiTerrain
            ? `全 ${res.parkedThemes?.length ? (DATA.underground.THEMES.length - res.parkedThemes.length) + ' 活跃' : DATA.underground.THEMES.length} 地形优化规划`
            : `单地形 · ${thMap[state.farmUgTheme]?.name || state.farmUgTheme}`;
        const tot = res.totals;
        const roleMeta = {
          record: { label: '🏆 冲高纪录队', cls: 'record-tag' },
          spearhead: { label: '🔥 尖刀冲深队', cls: 'shiny' },
          core: { label: '💎 中坚产晶队', cls: 'rank' },
          filler: { label: '📦 凑次练级队', cls: '' },
        };
        let activeBanner = '';
        if (ugStatus.hasSave) {
          const curBayMap = state.save?.raw?.under?.next || {};
          const busyBayMap = new Map();
          for (const sl of ugStatus.slots || []) {
            if (sl && sl.bay != null) busyBayMap.set(Number(sl.bay), sl.theme);
          }
          const parkedSet = new Set(
            (res.parkedThemes && res.parkedThemes.length)
              ? res.parkedThemes
              : defaultParkArr
          );
          const bayChips = [];
          for (let bay = 0; bay < ugStatus.totalBays; bay++) {
            if (busyBayMap.has(bay)) {
              const bk = busyBayMap.get(bay);
              bayChips.push(`<span class="ug-bay-chip is-busy">${bay}号槽 ${thIcons[bk] || ''}${esc(thMap[bk]?.name || bk)} · ⛏️探索中</span>`);
              continue;
            }
            const bk = curBayMap[bay] ?? curBayMap[String(bay)];
            if (!bk) continue;
            if (parkedSet.has(bk)) {
              bayChips.push(`<span class="ug-bay-chip is-park">${bay}号槽 ${thIcons[bk] || ''}${esc(thMap[bk]?.name || bk)} → 🅿️停靠别打</span>`);
            } else {
              bayChips.push(`<button type="button" class="ug-bay-chip is-play" data-dyn-th="${bk}" title="点击立即动态推荐此槽位阵容">${bay}号槽 ${thIcons[bk] || ''}${esc(thMap[bk]?.name || bk)} → ▶️可直接打</button>`);
            }
          }
          if (bayChips.length) {
            activeBanner = `<div class="ug-bay-strip"><span class="muted small">📍 当前存档槽位：</span>${bayChips.join('')}</div>`;
          }
        }
        let parkBanner = '';
        if (res.parkedThemes && res.parkedThemes.length) {
          const curBayMap = state.save?.raw?.under?.next || {};
          const bayHits = [];
          const bayMiss = [];
          for (const pk of res.parkedThemes) {
            const pName = `${thIcons[pk] || ''}${thMap[pk]?.name || pk}`;
            const hitEntry = Object.entries(curBayMap).find(([, v]) => v === pk);
            if (hitEntry) bayHits.push(`${pName}(锁死${hitEntry[0]}号槽)`);
            else bayMiss.push(pName);
          }
          const hitHint = ugStatus.hasSave
            ? ` · 存档对比：${bayHits.length ? `✅ 已到位 <b>${bayHits.join(' / ')}</b>` : '暂无到位'}${bayMiss.length ? `；⏳ 待刷出后锁死 <b>${bayMiss.join(' / ')}</b>` : ''}`
            : '';
          parkBanner = `<div class="ug-park-banner">🅿️ <b>推荐停靠 ${res.parkedThemes.length} 张最差图：${res.parkedThemes.map((k) => `${thIcons[k] || ''}${thMap[k]?.name || k}`).join(' + ')}</b>${hitHint}</div>`;
        }
        let dynBanner = '';
        if (isDynamicMode) {
          const recHint = res.recordInfo
            ? (res.recReleased
                ? `🔓 今日仅剩最后 1 次远征，已自动<b>释放冲高队</b>（${esc(res.recordInfo.themeName)}）成员参战！`
                : res.recHeld
                  ? `🔒 已保护冲高纪录队（${thIcons[res.recordInfo.themeKey] || ''}${esc(res.recordInfo.themeName)} · 均 ${res.recordInfo.stats.avgFloor.toFixed(1)}F：${res.recordInfo.mons.map((m) => esc(DEX[m.id]?.name)).join('+')}）`
                  : `🏆 当前正是冲高图，方案 1 直接派冲高纪录队！`)
            : '';
          const baySet = new Set(ugStatus.activeThemes || []);
          const quickBtns = DATA.underground.THEMES.map((th) => {
            const isBay = baySet.has(th.key);
            const isCur = th.key === res.dynamicThemeKey;
            return `<button type="button" class="ug-quick-theme-btn ${isBay ? 'is-bay' : ''} ${isCur ? 'active' : ''}" data-dyn-th="${th.key}">${thIcons[th.key] || ''}${esc(th.name)}${isBay ? '·槽' : ''}</button>`;
          }).join('');
          dynBanner = `
            <div class="ug-park-banner">
              ⚡ <b>实时动态派队指引</b>：第 1~6 趟建议按 A 队保底，第 7~9 趟遇重复图直接点下方当前刷出的图抽调闲置主力，第 10 趟自动释放未出场冲高队。${recHint ? `<div style="margin-top:4px;">${recHint}</div>` : ''}
              <div class="ug-quick-theme-row">${quickBtns}</div>
            </div>
          `;
        }
        const excludeBanner = applyExclude
          ? `<div style="margin-top:4px;font-size:12px;color:var(--ok);">🛡️ 已按存档（巴黎日 ${esc(ugStatus.todayParis)}）自动排除 <b>${excludedCount}</b> 只占用精灵（今日已用 ${exclUsed} · 在途 ${exclFlight} · 糖果工厂 ${exclCandy}），从剩余 <b>${ugPool.length}</b> 只可用精灵中规划${isRemainMode ? `（对应今日剩余 ${ugStatus.remainingRuns}/${ugStatus.dailyMax} 次）` : ''}</div>`
          : '';
        const poolLabel = state.autoPoolMode === 'dex-max' ? '全图鉴满配（R5+满味+全员闪光含神兽）'
          : state.autoPoolMode === 'dex-r5' ? '全图鉴 R5'
          : state.autoPoolMode === 'box' ? '我的存档盒子' : state.autoPoolMode;

        const recSummaryCard = res.recordInfo
          ? `<div class="kpi-card gold"><small>🏆 冲高天花板（${thIcons[res.recordInfo.themeKey] || ''}${esc(res.recordInfo.themeName)}）</small><b>${res.recordInfo.stats.avgFloor.toFixed(1)}F <span class="small muted">P95 ${res.recordInfo.p95Floor} / Max ${res.recordInfo.maxFloor}</span></b></div>`
          : `<div class="kpi-card gold"><small>日均传说 / 超级晶洞（${res.teams.length} 队）</small><b>${tot.g3.toFixed(2)} / ${(tot.g4 || 0).toFixed(2)} 个</b></div>`;

        const parkedBackupHtml = (res.parkedBackups && res.parkedBackups.length)
          ? `
            <details class="panel" style="margin-top:12px;">
              <summary style="cursor:pointer;font-weight:700;font-size:13.5px;">🛟 停靠图零冲突临时备用队（仅用未上场的剩余宠，不占主力）</summary>
              <div class="farm-team-grid" style="margin-top:10px;">
                ${res.parkedBackups.map((bk) => `
                  <div class="rec-card">
                    <div class="rec-hd">
                      <span class="tag gem-tag">${thIcons[bk.themeKey] || ''}${esc(bk.themeName)} 备用</span>
                      <span class="tag rank">${bk.startFloor}F → 均 ${bk.avgFloor.toFixed(1)}F</span>
                    </div>
                    <div class="rec-mons">${bk.mons.map((m) => monChipHtml(m)).join('')}</div>
                  </div>
                `).join('')}
              </div>
            </details>
          `
          : '';

        const upgradeBoxHtml = (res.upgradeChecklist && res.upgradeChecklist.length)
          ? `
            <div class="panel ug-upgrade-box" style="margin-bottom:12px;">
              <div class="panel-hd" style="margin-bottom:8px;">
                <h2>🌱 本方案需要新练 / 装石 / 抓闪清单（共 ${res.upgradeChecklist.length} 只）</h2>
                <span class="muted small">已自动排除未拥有的 Mega 神兽</span>
              </div>
              <div class="ug-upgrade-list">
                ${res.upgradeChecklist.map((u) => {
                  const kBadge = u.kind === 'stone' ? '💎 装石' : u.kind === 'catch' ? '🎯 抓闪' : '🍬 升阶';
                  return `<div class="ug-upgrade-item">
                    <b>${kBadge} ${esc(u.name)}${u.shiny ? '★' : ''}</b>
                    <span class="tag upgrade-tag">${esc(u.tag)}</span>
                    <span class="tag gem-tag">${thIcons[u.themeKey] || ''}打【${esc(u.themeName)}】</span>
                    <span class="muted small">${esc(u.gemNote)}</span>
                  </div>`;
                }).join('')}
              </div>
            </div>
          `
          : '';

        wrap.innerHTML = `
          <div class="scan-kpis">
            ${recSummaryCard}
            <div class="kpi-card blue"><small>传说 / 超级 / 稀有晶洞</small><b>${tot.g3.toFixed(2)} / ${(tot.g4 || 0).toFixed(2)} / ${tot.g2.toFixed(1)}</b></div>
            <div class="kpi-card ok"><small>${isDynamicMode ? '推荐方案 1 均层' : `总推进层数（${res.teams.length} 队）`}</small><b>${isDynamicMode ? (res.teams[0]?.stats.avgFloor.toFixed(1) + 'F') : (tot.cleared + ' 层')}</b></div>
            <div class="kpi-card"><small>${res.recordInfo ? '平均单趟 / 碎片' : '梯队构成（冲高/尖刀/中坚/凑次）'}</small><b>${res.recordInfo ? `${(res.teams.reduce((s, t) => s + t.stats.avgFloor, 0) / Math.max(1, res.teams.length)).toFixed(1)}F · ${Math.round(tot.shards)}碎` : `${tot.record || 0}/${tot.spearhead}/${tot.core}/${tot.filler}`}</b></div>
          </div>
          ${upgradeBoxHtml}

          <div class="panel">
            <div class="panel-hd">
              <div>
                <h2>⛏️ 地下通道${isDynamicMode ? '' : (isRemainMode && state.autoPoolMode === 'box' ? '今日剩余 ' : '每日 ')}${isDynamicMode ? '' : `${res.teams.length} 队`}最优编队 · ${esc(thName)} <span class="tag">${esc(poolLabel)}</span></h2>
                <div class="muted small" style="margin-top:2px;">v0.6.35 规则：12 地形最深 1000 层（250F 起 5s/层 + 额外野怪），每日 10 次 ×1.2 收益${res.allowBorrow ? ' · 已启用好友借宠（每队 ≤1 借宠 + ≤1 Mega）' : ''}${res.excludeMegaLegends === 'all' ? ' · 已排除全部 8 只 Mega 神兽' : res.excludeMegaLegends === 'unowned' ? ' · 已排除未拥有 Mega 神兽' : ''} · 星桃果 ${tot.starf.toFixed(1)} · 石板 ${tot.plate.toFixed(2)}</div>
                ${activeBanner}
                ${parkBanner}
                ${dynBanner}
                ${excludeBanner}
              </div>
              <span class="muted small">耗时 ${(ms / 1000).toFixed(2)} s</span>
            </div>
            <div class="farm-team-grid">
              ${res.teams.map((t, idx) => {
                const rm = roleMeta[t.role] || roleMeta.filler;
                const l = t.stats.loot;
                const tIcon = thIcons[t.themeKey] || '🗺️';
                const waveLabel = res.isMultiTerrain ? (t.wave === 1 ? 'A队 · ' : `B队(第${t.wave}轮) · `) : '';
                const altHtml = (t.altBorrows && t.altBorrows.length)
                  ? `<div class="ug-alt-borrows">🤝 <b>借宠前三（实测排序）</b>：${t.altBorrows.map((a, ai) => `${ai === 0 ? '★' : ''}${esc(a.name)}${a.shiny ? '★' : ''}(${a.avgFloor.toFixed(1)}F)`).join(' / ')}</div>`
                  : '';
                const recExtra = t.isRecordTeam && t.stats.p95Floor
                  ? `<div class="kv"><span>冲高分位（P90/P95/≥400F）</span><b>${t.stats.p90Floor} / ${t.stats.p95Floor}F · ${(t.stats.ge400Rate * 100).toFixed(1)}%</b></div>`
                  : `<div class="kv"><span>有效倍率(含×1.2) / 金币</span><b>×${l.bonus.toFixed(2)} · ${(l.money / 1000).toFixed(1)}k₽</b></div>`;
                return `
                  <div class="rec-card ${t.isRecordTeam ? 'is-record' : ''}">
                    <div class="rec-hd">
                      <div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;">
                        <span class="tag gem-tag">${tIcon} ${waveLabel}${esc(t.themeName)}（${t.themeTypes.map((x) => TYPES[x]?.name || x).join('/')}）</span>
                        ${t.isOpenBay ? '<span class="tag new-clear">📍 当前槽位可直接打</span>' : t.isActiveBay ? '<span class="tag">⛏️ 探索中</span>' : (res.isMultiTerrain ? '<span class="tag" style="opacity:0.78;">🔄 后续刷出时用</span>' : '')}
                        <span class="tag ${rm.cls}">${t.label ? esc(t.label) : `第 ${idx + 1} 队 · ${rm.label}`}</span>
                        ${t.overflowSaved ? `<span class="tag new-clear" title="已接近满层上限，自动将溢出强宠留给下一队">释放溢出:${esc(DEX[t.overflowSaved.id]?.name)}</span>` : ''}
                      </div>
                      <span class="tag rank">${t.stats.startFloor}F → 均 ${t.stats.avgFloor.toFixed(1)}F</span>
                    </div>
                    <div class="kv-grid" style="margin-bottom:8px;">
                      <div class="kv"><span>传说 / 超级 / 稀有晶洞</span><b>${l.g3.toFixed(2)} / ${(l.g4 || 0).toFixed(2)} / ${l.g2.toFixed(2)}</b></div>
                      <div class="kv"><span>预估碎片 / 耗时</span><b>${Math.round(l.shards)} 碎 · ~${l.estMin}分</b></div>
                      <div class="kv"><span>推进区间 / 守卫</span><b>${t.stats.minFloor}～${t.stats.maxFloor}F · ${t.stats.avgGuards.toFixed(1)}守</b></div>
                      ${recExtra}
                    </div>
                    <div class="rec-mons">${t.mons.map((m) => monChipHtml(m)).join('')}</div>
                    ${altHtml}
                    ${megaSwapBannerHtml(t.mons)}
                    <div style="margin-top:8px;text-align:right;">
                      <button class="btn ghost xs" data-apply-ug-custom="${idx}">🧪 套用到自定义细测</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
          ${parkedBackupHtml}
          <div class="panel">
            <div class="panel-hd"><h2>单宠地下通道综合战力榜（Top 18，含最擅长地形标注）</h2></div>
            <div class="farm-rank-grid">
              ${res.ranked.map((x, i) => `
                <div class="advise-card" style="margin:0;">
                  <div class="advise-card-hd">
                    <b>#${i + 1} ${esc(DEX[x.mon.id]?.name)}</b>
                    <span class="score-pill">${Math.round(x.score)}</span>
                  </div>
                  <div class="slot-tags">
                    ${DEX[x.mon.id].types.map(typeChipHtml).join('')}
                    ${x.bestThemeName ? `<span class="tag gem-tag">${thIcons[x.bestTheme] || ''}${esc(x.bestThemeName)}强</span>` : ''}
                    <span class="tag">${esc(lvBadgeText(x.mon))}</span>
                    <span class="tag rank">R${engine.rankOf(x.mon)}</span>
                    ${x.mon.shiny ? '<span class="tag shiny">★</span>' : ''}
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        `;
        wrap.querySelectorAll('[data-apply-ug-custom]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const t = state.lastFarmUgTeams[Number(btn.dataset.applyUgCustom)];
            if (t) applyTeamToCustom(t.mons, t.themeKey, t.stats.startFloor);
          });
        });
        wrap.querySelectorAll('[data-dyn-th]').forEach((btn) => {
          btn.addEventListener('click', () => {
            state.farmUgTeams = 'dynamic';
            state.farmUgTheme = btn.dataset.dynTh;
            if ($('#farm-ug-teams')) $('#farm-ug-teams').value = 'dynamic';
            if ($('#farm-ug-theme')) $('#farm-ug-theme').value = state.farmUgTheme;
            renderUndergroundStatusBar();
            runFarmRecommend();
          });
        });
      } finally {
        state.farmRunning = false;
        $('#btn-run-farm').disabled = false;
        $('#farm-progress').hidden = true;
      }
      return;
    }

    if (state.farmMode === 'tower') {
      state.farmRunning = true;
      state.farmCancelled = false;
      $('#btn-run-farm').disabled = true;
      $('#farm-progress').hidden = false;
      $('#farm-progress-fill').style.width = '5%';
      $('#farm-progress-text').textContent = '正在准备整箱对战塔队列…';
      const t0 = performance.now();
      try {
        const res = await modes.simulateTowerCustomAsync(pool, {
          weekMode: state.farmTowerWeekMode,
          runs: state.farmTowerRuns,
          isCancelled: () => state.farmCancelled,
          onProgress: (pct, text) => {
            $('#farm-progress-fill').style.width = pct + '%';
            $('#farm-progress-text').textContent = text;
          },
        });
        if (!res || state.farmCancelled) return;
        state.lastFarmTowerRoster = res.rosterPreview || [];
        const ms = Math.round(performance.now() - t0);
        const modeLbl = res.weekMode === 'multi-week' ? '多周随机泛用均值' : `本周实塔（${res.weekKey}）`;
        const poolLabel = state.autoPoolMode === 'dex-max' ? '全图鉴满配（R5+满味+全员闪光含神兽）'
          : state.autoPoolMode === 'dex-r5' ? '全图鉴 R5'
          : state.autoPoolMode === 'box' ? '我的存档盒子' : state.autoPoolMode;
        const failHtml = res.topFailBands.length
          ? res.topFailBands.map((b) => `<span class="tag ban">${esc(b.band)}（${b.theme.map((t) => TYPES[t]?.name || t).join('/')}） ${(b.pct * 100).toFixed(0)}%${b.bossFails ? ` · 含Boss ${b.bossFails}次` : ''}</span>`).join(' ')
          : '<span class="tag new-clear">全部打穿 260 层！</span>';

        wrap.innerHTML = `
          <div class="scan-kpis">
            <div class="kpi-card gold"><small>中位层数（${res.runs} 场）</small><b>${res.medianFloor} 层</b></div>
            <div class="kpi-card ok"><small>平均层数（最低～最高）</small><b>${res.avgFloor.toFixed(1)} 层 <span class="muted small">(${res.minFloor}～${res.maxFloor})</span></b></div>
            <div class="kpi-card blue"><small>周均总 BP（逐层 + 里程碑）</small><b>${Math.round(res.avgTotalBp)} BP</b></div>
            <div class="kpi-card"><small>周均里程碑蛋（80/150/200F）</small><b>${res.avgEggs.toFixed(2)} 颗</b></div>
          </div>

          <div class="panel">
            <div class="panel-hd">
              <div>
                <h2>🗼 对战塔整箱推层报告 · ${esc(modeLbl)} <span class="tag">${esc(poolLabel)}</span></h2>
                <div class="muted small" style="margin-top:2px;">参战去重物种 ${res.rosterCount} 种（其中 Lv.90+ 可打 35F+ 共 ${res.lv90Count} 种）· 场均阵亡 ${res.avgKoCount.toFixed(1)} 只 · 逐层 ${Math.round(res.avgFloorBp)} BP + 里程碑 ${Math.round(res.avgStepBp)} BP</div>
              </div>
              <div class="hd-btns">
                <button class="btn ghost small" id="btn-apply-tower-custom">🧪 载入前 12 主力到自定义</button>
                <span class="muted small">耗时 ${(ms / 1000).toFixed(2)} s</span>
              </div>
            </div>
            <div class="kv-grid" style="margin-bottom:8px;">
              <div class="kv"><span>25%～75% 分位区间</span><b>${res.p25Floor}F ～ ${res.p75Floor}F</b></div>
              <div class="kv"><span>80F(1蛋) / 100F(金框) 达成率</span><b>${(res.reach80Rate * 100).toFixed(0)}% / ${(res.reach100Rate * 100).toFixed(0)}%</b></div>
              <div class="kv"><span>150F(2蛋) / 200F(3蛋) 达成率</span><b>${(res.reach150Rate * 100).toFixed(0)}% / ${(res.reach200Rate * 100).toFixed(0)}%</b></div>
              <div class="kv"><span>存档对战塔历史最高</span><b>${state.save?.raw?.tower?.top || state.save?.raw?.tower?.best?.floor || '—'} 层</b></div>
            </div>
            <div class="dist-bars cols-5">
              ${res.buckets.map((b) => `
                <div class="dist-col">
                  <span class="muted">${b.label}</span>
                  <b>${(b.pct * 100).toFixed(1)}%</b>
                  <div class="dist-bar-bg"><i style="width:${(b.pct * 100).toFixed(1)}%"></i></div>
                </div>
              `).join('')}
            </div>
            <div style="margin-top:10px;font-size:12px;"><span class="muted">高频翻车层段与主题：</span> ${failHtml}</div>
          </div>

          <div class="panel">
            <div class="panel-hd"><h2>🔥 本箱推塔核心 MVP 贡献榜（Top 12）</h2></div>
            <div class="farm-rank-grid">
              ${res.topMvps.map((x, i) => `
                <div class="advise-card" style="margin:0;">
                  <div class="advise-card-hd">
                    <b>#${i + 1} ${esc(DEX[x.id]?.name)}</b>
                    <span class="score-pill">${x.avgKoFloor ? `均倒 ${Math.round(x.avgKoFloor)}F` : '全程存活'}</span>
                  </div>
                  <div class="slot-tags">
                    ${DEX[x.id].types.map(typeChipHtml).join('')}
                    <span class="tag">Lv.${x.level}</span>
                    <span class="tag rank">R${x.rank}</span>
                    ${x.shiny ? '<span class="tag shiny">★</span>' : ''}
                  </div>
                </div>
              `).join('')}
            </div>
          </div>

          <div class="panel">
            <div class="panel-hd">
              <h2>📋 本周（${esc(res.weekKey)}）1～200F 每 10 层双属性主题 &amp; 首发 18 顺位</h2>
              <span class="muted small">首发按 6 维属性总和降序 + 物种去重（前 6 先上，倒下自动替补）</span>
            </div>
            <div class="rec-mons" style="margin-bottom:10px;">${res.rosterPreview.map((m, idx) => monChipHtml(m, `#${idx + 1}`)).join('')}</div>
            <div class="farm-rank-grid">
              ${res.weekThemes.map((wt) => `
                <div class="advise-card" style="margin:0;padding:7px 9px;">
                  <div class="advise-card-hd" style="margin-bottom:4px;">
                    <b>${wt.from}～${wt.to}F</b>
                    ${[80, 150, 200].includes(wt.to) ? '<span class="tag new-clear">🥚蛋层</span>' : wt.to === 100 ? '<span class="tag shiny">🏆金框</span>' : '<span class="muted small">Boss</span>'}
                  </div>
                  <div style="display:flex;gap:4px;">${wt.theme.map(typeChipHtml).join('')}</div>
                </div>
              `).join('')}
            </div>
          </div>
        `;
        $('#btn-apply-tower-custom')?.addEventListener('click', () => {
          applyTeamToCustom(state.lastFarmTowerRoster.slice(0, 12));
        });
      } finally {
        state.farmRunning = false;
        $('#btn-run-farm').disabled = false;
        $('#farm-progress').hidden = true;
      }
      return;
    }

    wrap.innerHTML = '<div class="panel"><div class="empty-hint">正在按 1:1 真实规则计算最优阵容…</div></div>';

    setTimeout(() => {
      const t0 = performance.now();
      if (state.farmMode === 'candy') {
        const res = modes.recommendCandyTeam(pool, state.farmCandyType, {
          runs: state.farmCandyType === 'all' ? 2 : 8,
          allowMegaSwap: state.allowMegaSwap,
          saveRaw: state.save?.raw || null,
        });
        state.lastFarmCandyMons = res.mons;
        const ms = Math.round(performance.now() - t0);
        const tpName = state.farmCandyType === 'all' ? '全 18 属性综合通用' : `${TYPES[state.farmCandyType]?.name || state.farmCandyType}属性日`;
        const st = res.stats;
        wrap.innerHTML = `
          <div class="panel">
            <div class="panel-hd">
              <h2>🍬 糖果工厂推荐 6 宠队 · ${esc(tpName)}</h2>
              <div class="hd-btns">
                <button class="btn ghost small" id="btn-apply-candy-custom">🧪 套用到自定义细测</button>
                <span class="muted small">耗时 ${ms} ms</span>
              </div>
            </div>
            <div class="scan-kpis" style="margin-bottom:12px;">
              <div class="kpi-card ok"><small>预期推进层数</small><b>${st.avgFloor.toFixed(1)} 层</b></div>
              <div class="kpi-card gold"><small>Big 大糖果（100万 XP）</small><b>${st.avgBig.toFixed(1)} 颗</b></div>
              <div class="kpi-card blue"><small>神奇糖果（无日限）</small><b>${st.avgRare.toFixed(1)} 颗</b></div>
              <div class="kpi-card"><small>总预估经验 XP</small><b>${(st.avgXp / 1e6).toFixed(1)} M</b></div>
            </div>
            <div class="rec-mons">${res.mons.map((m) => monChipHtml(m)).join('')}</div>
            ${megaSwapBannerHtml(res.mons)}
          </div>
          <div class="panel">
            <div class="panel-hd"><h2>单宠糖果工厂适配榜（Top 18）</h2></div>
            <div class="farm-rank-grid">
              ${res.ranked.map((x, i) => `
                <div class="advise-card" style="margin:0;">
                  <div class="advise-card-hd">
                    <b>#${i + 1} ${esc(DEX[x.mon.id]?.name)}</b>
                    <span class="score-pill">${Math.round(x.score)}</span>
                  </div>
                  <div class="slot-tags">
                    ${DEX[x.mon.id].types.map(typeChipHtml).join('')}
                    <span class="tag">Lv.${x.mon.level}</span>
                    <span class="tag rank">R${engine.rankOf(x.mon)}</span>
                    ${x.mon.shiny ? '<span class="tag shiny">★</span>' : ''}
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        `;
        if ($('#btn-apply-candy-custom')) {
          $('#btn-apply-candy-custom').addEventListener('click', () => {
            applyTeamToCustom(state.lastFarmCandyMons);
          });
        }
      } else {
        const res = modes.recommendBlocBossTeam(pool, {
          bossId: state.farmBlocBoss,
          taste: state.farmBlocTaste,
          runs: state.farmBlocBoss === 'all' ? 2 : 12,
          allowMegaSwap: state.allowMegaSwap,
          saveRaw: state.save?.raw || null,
        });
        const ms = Math.round(performance.now() - t0);
        const st = res.stats;
        const bName = state.farmBlocBoss === 'all' ? '全 16 只首领综合' : (DEX[Number(state.farmBlocBoss)]?.name || state.farmBlocBoss);
        const totalDealt = st.perMon.reduce((a, m) => a + m.avgDealt, 0) || 1;
        const rows = [...st.perMon].sort((a, b) => b.avgDealt - a.avgDealt).map((pm, idx) => {
          const share = (pm.avgDealt / totalDealt) * 100;
          const mObj = res.mons.find((x) => x.uid === pm.uid);
          return `
            <tr>
              <td>#${idx + 1} ${megaSwapBadgeHtml(mObj)}<b>${esc(DEX[pm.id]?.name)}</b> <span class="muted">R${mObj ? engine.rankOf(mObj) : 0}${mObj?.shiny ? '★' : ''}</span></td>
              <td>${DEX[pm.id].types.map(typeChipHtml).join(' ')}</td>
              <td>
                <div>${Math.round(pm.avgDealt).toLocaleString()} <span class="muted">(${share.toFixed(1)}%)</span></div>
                <div class="bar-mini"><i style="width:${Math.min(100, share * 2.5).toFixed(1)}%"></i></div>
              </td>
              <td>${(pm.koRate * 100).toFixed(0)}%</td>
            </tr>
          `;
        }).join('');

        wrap.innerHTML = `
          <div class="panel">
            <div class="panel-hd">
              <h2>🧊 方块首领推荐 10 宠队 · ${esc(bName)}</h2>
              <span class="muted small">耗时 ${ms} ms · 1:1 实时 150 秒引擎</span>
            </div>
            <div class="scan-kpis" style="margin-bottom:12px;">
              <div class="kpi-card ok"><small>预期突破阶数</small><b>阶 ${st.avgStep.toFixed(1)} (${esc(st.stepName)})</b></div>
              <div class="kpi-card gold"><small>单日普通方块</small><b>${st.avgGot.toFixed(1)} 个</b></div>
              <div class="kpi-card blue"><small>彩虹方块（mystery）</small><b>${st.avgRb.toFixed(2)} 个</b></div>
              <div class="kpi-card"><small>150 秒场均总伤害</small><b>${Math.round(st.avgDmg).toLocaleString()}</b></div>
            </div>
            ${megaSwapBannerHtml(res.mons)}
            <div class="table-scroll" style="margin-top:8px;"><table class="meter-table">
              <thead><tr><th>10 宠出场顺位</th><th>属性</th><th>150 秒场均输出</th><th>阵亡率</th></tr></thead>
              <tbody>${rows}</tbody>
            </table></div>
          </div>
        `;
      }
    }, 10);
  }

  /* ---------------- 视图 4：推荐养成（闪光 / 进阶 / 喂口味 ROI） ---------------- */

  function renderAdviseSubControls() {
    const wrap = $('#advise-sub-controls');
    const g = state.adviseGoal;
    if (g === 'elite-boss') {
      wrap.innerHTML = `
        <label class="field">
          <span>目标神兽</span>
          <select id="adv-boss-key">
            ${DATA.bosses.map((b) => `<option value="${b.key}" ${b.key === state.adviseBossKey ? 'selected' : ''}>${esc(b.name)}（${esc(b.zoneName)}）</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>目标难度</span>
          <select id="adv-tier">
            <option value="0" ${state.adviseTier === 0 ? 'selected' : ''}>普通传说战</option>
            ${[1, 2, 3, 4, 5].map((t) => `<option value="${t}" ${state.adviseTier === t ? 'selected' : ''}>精英 ${TIER_ROMAN[t]}</option>`).join('')}
            <option value="6" ${state.adviseTier === 6 ? 'selected' : ''}>精英 ✦（异色）</option>
          </select>
        </label>
        <div class="muted small" style="align-self:center;">提示：自动以当前 Box 最强阵容为基准，除评估主力/替补升级外，也会从全图鉴中搜索值得新培养的异色（含神兽与 Mega）。</div>
      `;
      $('#adv-boss-key').addEventListener('change', (e) => { state.adviseBossKey = e.target.value; });
      $('#adv-tier').addEventListener('change', (e) => { state.adviseTier = Number(e.target.value); });
    } else if (g === 'elite-league') {
      if (state.adviseTier < 1 || state.adviseTier > 5) state.adviseTier = Math.min(5, Math.max(1, state.adviseTier));
      wrap.innerHTML = `
        <label class="field">
          <span>目标精英联盟</span>
          <select id="adv-league-key">
            ${LEAGUES.map((l) => `<option value="${l.key}" ${l.key === state.adviseLeagueKey ? 'selected' : ''}>🏆 ${esc(l.name)}</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>目标难度</span>
          <select id="adv-tier">
            ${[1, 2, 3, 4, 5].map((t) => `<option value="${t}" ${state.adviseTier === t ? 'selected' : ''}>精英 ${TIER_ROMAN[t]}</option>`).join('')}
          </select>
        </label>
        <div class="muted small" style="align-self:center;">提示：评估每项养成对全联盟 5～6 场连战通关率及最弱卡点关的真实提升。</div>
      `;
      $('#adv-league-key').addEventListener('change', (e) => { state.adviseLeagueKey = e.target.value; });
      $('#adv-tier').addEventListener('change', (e) => { state.adviseTier = Number(e.target.value); });
    } else if (g === 'underground') {
      wrap.innerHTML = `
        <label class="field">
          <span>地下通道主题</span>
          <select id="adv-ug-theme">
            <option value="all" ${state.adviseUgTheme === 'all' ? 'selected' : ''}>全部 ${DATA.underground.THEMES.length} 主题综合</option>
            ${DATA.underground.THEMES.map((th) => `<option value="${th.key}" ${th.key === state.adviseUgTheme ? 'selected' : ''}>${esc(th.name)}</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>起始层数</span>
          <select id="adv-ug-start">
            ${[1, 25, 50, 75, 100, 150].map((fl) => `<option value="${fl}" ${fl === state.adviseUgStart ? 'selected' : ''}>第 ${fl} 层起</option>`).join('')}
          </select>
        </label>
        <div class="muted small" style="align-self:center;">按预期推进层数与守卫碎片增量排序。</div>
      `;
      $('#adv-ug-theme').addEventListener('change', (e) => { state.adviseUgTheme = e.target.value; });
      $('#adv-ug-start').addEventListener('change', (e) => { state.adviseUgStart = Number(e.target.value); });
    } else if (g === 'candy') {
      wrap.innerHTML = `
        <label class="field">
          <span>糖果工厂属性日</span>
          <select id="adv-candy-type">
            <option value="all" ${state.adviseCandyType === 'all' ? 'selected' : ''}>全 18 属性综合</option>
            ${Object.values(TYPES).map((t) => `<option value="${t.key}" ${t.key === state.adviseCandyType ? 'selected' : ''}>${esc(t.name)}属性日</option>`).join('')}
          </select>
        </label>
        <div class="muted small" style="grid-column:span 2;align-self:center;">按预期 Big 大糖果、神奇糖果及总 XP 奖励增量排序。</div>
      `;
      $('#adv-candy-type').addEventListener('change', (e) => { state.adviseCandyType = e.target.value; });
    } else if (g === 'tower') {
      wrap.innerHTML = `
        <label class="field">
          <span>对战塔周种子</span>
          <select id="adv-tower-week-mode">
            <option value="week" ${state.adviseTowerWeekMode === 'week' ? 'selected' : ''}>本周实塔（${esc(modes.towerWeekKey())}）</option>
            <option value="multi-week" ${state.adviseTowerWeekMode === 'multi-week' ? 'selected' : ''}>多周随机泛用均值（跨多周主题）</option>
          </select>
        </label>
        <div class="muted small" style="grid-column:span 2;align-self:center;">基于整箱车轮战同种子对照：评估前排主力与高种族潜力宠「补闪光 / 升 Rank+1 / 喂满口味」后整箱推塔层数、BP 与蛋收益的真实提升。</div>
      `;
      $('#adv-tower-week-mode').addEventListener('change', (e) => { state.adviseTowerWeekMode = e.target.value; });
    } else {
      wrap.innerHTML = `
        <label class="field">
          <span>方块首领</span>
          <select id="adv-bloc-boss">
            <option value="all" ${state.adviseBlocBoss === 'all' ? 'selected' : ''}>全 16 只首领综合</option>
            ${DATA.blocBoss.BOSSES.map((id) => `<option value="${id}" ${String(id) === String(state.adviseBlocBoss) ? 'selected' : ''}>${esc(DEX[id]?.name || id)}</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>口味日</span>
          <select id="adv-bloc-taste">
            <option value="all" ${state.adviseBlocTaste === 'all' ? 'selected' : ''}>🌈 周末彩虹全味</option>
            <option value="single-avg" ${state.adviseBlocTaste === 'single-avg' ? 'selected' : ''}>平日五味均值</option>
            <option value="atk" ${state.adviseBlocTaste === 'atk' ? 'selected' : ''}>🔴 攻击口味</option>
            <option value="def" ${state.adviseBlocTaste === 'def' ? 'selected' : ''}>🟡 防御口味</option>
            <option value="spa" ${state.adviseBlocTaste === 'spa' ? 'selected' : ''}>🔵 特攻口味</option>
            <option value="spd" ${state.adviseBlocTaste === 'spd' ? 'selected' : ''}>🟢 特防口味</option>
            <option value="spe" ${state.adviseBlocTaste === 'spe' ? 'selected' : ''}>🩷 速度口味</option>
          </select>
        </label>
        <div class="muted small" style="align-self:center;">按普通方块、彩虹方块及 150 秒总伤害增量排序。</div>
      `;
      $('#adv-bloc-boss').addEventListener('change', (e) => { state.adviseBlocBoss = e.target.value; });
      $('#adv-bloc-taste').addEventListener('change', (e) => { state.adviseBlocTaste = e.target.value; });
    }
  }

  async function runAdviseAnalysis() {
    if (state.adviseRunning) return;
    if (state.autoPoolMode === 'box' && !state.box.length) {
      openImportModal();
      return;
    }
    const pool = getAutoPool();
    if (!pool.length) { alert('候选池为空，请先导入存档。'); return; }

    state.adviseRunning = true;
    state.adviseCancelled = false;
    $('#btn-run-advise').disabled = true;
    $('#btn-cancel-advise').hidden = false;
    $('#advise-progress').hidden = false;
    $('#advise-progress-fill').style.width = '5%';

    const savedGems = state.save?.raw?.under?.gems || null;
    try {
      const res = await advisor.analyzeUpgradesAsync(pool, {
        goal: state.adviseGoal,
        bossKey: state.adviseBossKey,
        leagueKey: state.adviseLeagueKey,
        eliteTier: state.adviseTier,
        themeKey: state.adviseUgTheme,
        startFloor: state.adviseUgStart,
        typeKey: state.adviseCandyType,
        bossId: state.adviseBlocBoss,
        taste: state.adviseBlocTaste,
        weekMode: state.adviseTowerWeekMode,
        allowMegaSwap: state.allowMegaSwap,
        savedGems,
        isCancelled: () => state.adviseCancelled,
        onProgress: (pct, text) => {
          $('#advise-progress-fill').style.width = pct + '%';
          $('#advise-progress-text').textContent = text;
        },
      });
      if (res && !state.adviseCancelled) {
        state.lastAdvise = res;
        renderAdviseResults();
      }
    } finally {
      state.adviseRunning = false;
      $('#btn-run-advise').disabled = false;
      $('#btn-cancel-advise').hidden = true;
      $('#advise-progress').hidden = true;
    }
  }

  function renderAdviseResults() {
    const wrap = $('#advise-result-wrap');
    const r = state.lastAdvise;
    if (!r) return;

    const rankList = state.adviseRankSort === 'roi' ? r.rankByRoi : r.rankRecs;
    const roleTag = (it) => {
      if (it.sourceKind === 'new') {
        return `<span class="tag shiny" title="不在当前主力中的全新异色培养目标（按 Lv.100 R${it.refRank} 评估）">🆕 新育异色(R${it.refRank})→换${esc(DEX[it.replaced?.id]?.name || '')}</span>`;
      }
      return it.inTeam
        ? '<span class="tag rank">主力</span>'
        : `<span class="tag">替补→换${esc(DEX[it.replaced?.id]?.name || '')}</span>`;
    };
    const canApplyToSim = !!(r.targetMeta && (r.goal === 'elite-boss' || r.goal === 'elite-league'));
    const shinyModeHint = state.shinyMode === 'custom'
      ? `自定义 +${state.shinyCustomPct}%`
      : state.shinyMode === 'max20'
        ? '满闪图鉴 +20%'
        : state.shinyMode === 'legacy10'
          ? '固定 +10%'
          : '按地区异色图鉴 0~+20%';

    wrap.innerHTML = `
      <div class="panel">
        <div class="panel-hd">
          <div>
            <h2>基准参考 · ${esc(r.goalTitle)}</h2>
            <div class="muted small" style="margin-top:2px;">${esc(r.baseSummary)}</div>
          </div>
          <div class="rec-mons">${r.baseTeam.map((m) => monChipHtml(m)).join('')}</div>
        </div>
      </div>

      <div class="advise-cols">
        <!-- 1. 闪光 / 新育异色推荐 -->
        <div class="panel">
          <div class="panel-hd">
            <h2>✨ 推荐刷闪 / 新育异色榜</h2>
            <span class="muted small">${shinyModeHint}</span>
          </div>
          ${r.shinyRecs.length ? r.shinyRecs.map((it, idx) => `
            <div class="advise-card">
              <div class="advise-card-hd">
                <span><b>#${idx + 1} ${esc(DEX[it.mon.id]?.name)}</b> <span class="muted">R${it.sourceKind === 'new' ? it.refRank : engine.rankOf(it.mon)}${it.shinyBonusPct != null ? ` · ✨+${it.shinyBonusPct}%` : ''}</span></span>
                <span>
                  ${roleTag(it)}
                  <span class="tag ${esc(it.shinySourceClass || '')}">${esc(it.shinySource || (it.breedable ? '可培育屋孵蛋' : '不可孵蛋'))}</span>
                </span>
              </div>
              <div class="advise-delta">${esc(it.deltaText)}</div>
              <div class="advise-sub" style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                <span>${DEX[it.mon.id].types.map(typeChipHtml).join(' ')}</span>
                ${canApplyToSim && it.team?.length ? `<button class="btn ghost xs" data-apply-advise="shiny:${idx}">套用到模拟器</button>` : ''}
              </div>
            </div>
          `).join('') : '<div class="empty-hint">当前主力与潜力新宠异色化后对当前目标无明显增量。</div>'}
        </div>

        <!-- 2. 进阶 Rank 推荐 -->
        <div class="panel">
          <div class="panel-hd">
            <h2>💎 推荐进阶 Rank 榜</h2>
            <div class="preset-btns">
              <button class="reg-btn ${state.adviseRankSort === 'total' ? 'active' : ''}" data-rsort="total">按总提升</button>
              <button class="reg-btn ${state.adviseRankSort === 'roi' ? 'active' : ''}" data-rsort="roi">按单宝石性价比</button>
            </div>
          </div>
          ${rankList.length ? rankList.map((it, idx) => {
            const g = it.gemInfo;
            const affordTag = g.canAfford === true
              ? `<span class="tag new-clear">库存够(${g.have}/${g.need})</span>`
              : g.canAfford === false
                ? `<span class="tag ban">缺 ${g.need - g.have} 颗(${g.have}/${g.need})</span>`
                : `<span class="tag">需 ${g.need} 颗</span>`;
            return `
              <div class="advise-card">
                <div class="advise-card-hd">
                  <span><b>#${idx + 1} ${esc(DEX[it.mon.id]?.name)}</b> <span class="tag rank">R${g.curRank} → R${g.nextRank}</span></span>
                  <span>${roleTag(it)} ${affordTag}</span>
                </div>
                <div class="advise-delta">${esc(it.deltaText)}</div>
                <div class="advise-sub" style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                  <span>消耗：${esc(g.gemLabel)} × ${g.need}</span>
                  ${canApplyToSim && it.team?.length ? `<button class="btn ghost xs" data-apply-advise="rank:${idx}">套用到模拟器</button>` : ''}
                </div>
              </div>
            `;
          }).join('') : '<div class="empty-hint">主力均已满阶 R5，或单次进阶对当前目标无明显增量。</div>'}
        </div>

        <!-- 3. 喂口味推荐 -->
        <div class="panel">
          <div class="panel-hd">
            <h2>🍬 推荐喂口味（Pokébloc）榜</h2>
            <span class="muted small">至高 +20% 关键属性</span>
          </div>
          ${r.tasteRecs.length ? r.tasteRecs.map((it, idx) => `
            <div class="advise-card">
              <div class="advise-card-hd">
                <span><b>#${idx + 1} ${esc(DEX[it.mon.id]?.name)}</b> <span class="muted">R${engine.rankOf(it.mon)}</span></span>
                <span>${roleTag(it)}</span>
              </div>
              <div class="advise-delta">${esc(it.deltaText)}</div>
              <div class="advise-sub">
                <div>当前：${esc(engine.tasteSummary(it.mon.taste))}</div>
                <div style="color:#ffd670;margin-top:2px;display:flex;justify-content:space-between;align-items:center;gap:6px;">
                  <span>建议：${esc(it.tasteLabel)}</span>
                  ${canApplyToSim && it.team?.length ? `<button class="btn ghost xs" data-apply-advise="taste:${idx}">套用到模拟器</button>` : ''}
                </div>
              </div>
            </div>
          `).join('') : '<div class="empty-hint">主力口味已接近最优，或喂味对当前目标无明显增量。</div>'}
        </div>
      </div>
    `;

    wrap.querySelectorAll('[data-rsort]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.adviseRankSort = btn.dataset.rsort;
        renderAdviseResults();
      });
    });

    wrap.querySelectorAll('[data-apply-advise]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [cat, idxStr] = btn.dataset.applyAdvise.split(':');
        const list = cat === 'shiny' ? r.shinyRecs : cat === 'rank' ? rankList : r.tasteRecs;
        const item = list[Number(idxStr)];
        if (!item?.team?.length || !r.targetMeta) return;
        state.targetKind = r.targetMeta.kind;
        state.targetKey = r.targetMeta.key;
        state.eliteTier = r.targetMeta.eliteTier;
        state.isNight = !!r.targetMeta.isNight;
        if (r.targetMeta.kind === 'boss') state.weather = r.targetMeta.weather;
        state.team = item.team.map((m) => cloneMon(m));
        state.lastSim = null;
        switchView('sim');
        renderTargetList();
        renderTargetDetail();
        renderTeamSlots();
        renderPicker();
        runManualSim();
      });
    });
  }

  /* ---------------- 底部盒子 / 图鉴挑选器 ---------------- */

  function invalidateScoreCache() {
    state.scoreCacheKey = '';
    state.scoreCache.clear();
  }

  function getCachedScore(mon) {
    const isLg = isLeagueMode();
    const key = `${state.targetKind}|${state.targetKey}|${state.eliteTier}|${state.weather}|${state.isNight}`;
    if (state.scoreCacheKey !== key) {
      state.scoreCacheKey = key;
      state.scoreCache.clear();
    }
    const mKey = `${mon.uid}|${mon.id}|${mon.level}|${mon.rank || 0}|${mon.shiny ? 1 : 0}`;
    if (!state.scoreCache.has(mKey)) {
      if (isLg) {
        state.scoreCache.set(mKey, engine.scoreMonAgainstLeague(mon, currentLeague(), {
          eliteTier: Math.max(1, state.eliteTier),
          isNight: state.isNight,
        }));
      } else {
        state.scoreCache.set(mKey, engine.scoreMonAgainstBoss(mon, currentBoss(), {
          eliteTier: state.eliteTier,
          isNight: state.isNight,
          weather: state.weather || null,
        }));
      }
    }
    return state.scoreCache.get(mKey);
  }

  function renderPicker() {
    const grid = $('#picker-grid');
    $('#box-count-badge').textContent = state.box.length;
    const q = state.pickerSearch.trim().toLowerCase();

    let sourceList;
    if (state.pickerTab === 'box') {
      if (!state.box.length) {
        grid.innerHTML = `<div class="empty-hint" style="grid-column:1/-1;">尚未导入存档。点击右上角「导入游戏存档」，或切换到「手动自选 / 全图鉴」标签自由配队。</div>`;
        return;
      }
      sourceList = effectiveBox().filter((m) => state.includeAway || m._source === 'pc');
    } else {
      sourceList = Object.values(DEX).map((d) => ({
        uid: `dex_${d.id}`,
        id: d.id,
        level: 100,
        shiny: false,
        rank: 0,
        taste: null,
        _source: 'dex',
      }));
    }

    const filtered = sourceList.filter((m) => {
      const d = DEX[m.id];
      if (!d) return false;
      if (state.shinyOnly && !m.shiny) return false;
      if (state.noLegend && d.legend) return false;
      if (!q) return true;
      return d.name.toLowerCase().includes(q) ||
        String(d.id).includes(q) ||
        d.types.some((t) => (TYPES[t]?.name || t).toLowerCase().includes(q));
    });

    const sortMode = state.pickerSort;
    const decorated = filtered.map((m) => {
      const d = DEX[m.id];
      const bst = d.stats.hp + d.stats.atk + d.stats.def + d.stats.spa + d.stats.spd + d.stats.spe;
      const sc = sortMode === 'boss' ? getCachedScore(m) : null;
      return { m, d, bst, sc };
    });

    decorated.sort((a, b) => {
      if (sortMode === 'boss') return b.sc.totalScore - a.sc.totalScore;
      if (sortMode === 'rank') return (engine.rankOf(b.m) - engine.rankOf(a.m)) || (b.m.level - a.m.level) || (b.bst - a.bst);
      if (sortMode === 'level') return (b.m.level - a.m.level) || (engine.rankOf(b.m) - engine.rankOf(a.m)) || (b.bst - a.bst);
      if (sortMode === 'bst') return b.bst - a.bst;
      return a.d.id - b.d.id;
    });

    const teamUids = new Set(state.team.map((x) => engine.origUidOf(x)));
    const shown = decorated.slice(0, 120);
    const isLg = isLeagueMode();

    grid.innerHTML = shown.map(({ m, d, sc }) => {
      const scoreObj = sc || getCachedScore(m);
      const inTeam = teamUids.has(engine.origUidOf(m));
      const srcTag = m._source === 'pension' ? '<span class="tag">培育屋</span>' : m._source === 'under' ? '<span class="tag">地下</span>' : '';
      const footLeft = isLg
        ? `联盟均势 ${scoreObj.avgRatio.toFixed(2)}×`
        : `${scoreObj.bestMoveKey ? MOVES[scoreObj.bestMoveKey]?.name : '—'}${scoreObj.statusMoveKey ? ' · ' + MOVES[scoreObj.statusMoveKey]?.name : ''}`;
      return `
        <div class="mon-card ${inTeam ? 'in-team' : ''}" data-pick-uid="${esc(m.uid)}" data-pick-id="${m.id}">
          <div class="mon-card-hd">
            <b>${esc(d.name)}</b>
            <span class="score-pill" title="对当前目标单宠启发评分">评 ${Math.round(scoreObj.totalScore).toLocaleString()}</span>
          </div>
          <div class="slot-tags">
            ${d.types.map(typeChipHtml).join('')}
            <span class="tag">${esc(lvBadgeText(m))}</span>
            ${engine.rankOf(m) > 0 ? `<span class="tag rank">R${engine.rankOf(m)}</span>` : ''}
            ${m.shiny ? '<span class="tag shiny">★</span>' : ''}
            ${d.legend ? '<span class="tag legend">神兽</span>' : ''}
            ${srcTag}
          </div>
          <div class="muted" style="font-size:11px;display:flex;justify-content:space-between;">
            <span>${esc(footLeft)}</span>
            <span>${inTeam ? '✓ 已在队' : '+ 加入'}</span>
          </div>
        </div>
      `;
    }).join('') || '<div class="empty-hint" style="grid-column:1/-1;">没有匹配的宝可梦。</div>';

    if (decorated.length > shown.length) {
      grid.insertAdjacentHTML('beforeend', `<div class="muted small" style="grid-column:1/-1;text-align:center;padding:8px;">仅展示前 ${shown.length} 条（共 ${decorated.length} 条），可用搜索框进一步筛选。</div>`);
    }

    grid.querySelectorAll('.mon-card').forEach((card) => {
      card.addEventListener('click', () => {
        const uid = card.dataset.pickUid;
        const id = Number(card.dataset.pickId);
        const existIdx = state.team.findIndex((x) => engine.origUidOf(x) === uid);
        if (existIdx >= 0 && state.pickerTab === 'box') {
          state.team.splice(existIdx, 1);
        } else {
          if (state.team.length >= C.TEAM_SIZE) {
            alert(`队伍已满 ${C.TEAM_SIZE} 只，请先移出一只再添加。`);
            return;
          }
          if (state.pickerTab === 'box') {
            const orig = effectiveBox().find((x) => x.uid === uid);
            if (orig) state.team.push(cloneMon(orig, orig.uid));
          } else {
            state.team.push(cloneMon({ id, level: 100, rank: 0, shiny: false }));
          }
        }
        state.lastSim = null;
        renderTeamSlots();
        renderTargetDetail();
        renderPicker();
        renderSimResult();
      });
    });
  }

  /* ---------------- 存档导入弹窗 ---------------- */

  function openImportModal() {
    $('#import-err').hidden = true;
    $('#import-modal').hidden = false;
  }
  function closeImportModal() { $('#import-modal').hidden = true; }

  const SAVE_CACHE_KEY = 'pc-boss-sim-last-save-v1';

  function formatSavedTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function persistSaveCache(rawText) {
    try {
      const payload = JSON.stringify({ raw: rawText, savedAt: Date.now() });
      localStorage.setItem(SAVE_CACHE_KEY, payload);
    } catch (_) { /* ignore quota / private mode */ }
  }

  function loadCachedSave() {
    try {
      const s = localStorage.getItem(SAVE_CACHE_KEY);
      if (!s) return null;
      const obj = JSON.parse(s);
      return obj && typeof obj.raw === 'string' ? obj : null;
    } catch (_) { return null; }
  }

  function applyImportedSave(rawText, opts = {}) {
    try {
      const unpacked = EngineMod.unpackSave(rawText);
      if (!unpacked.mons.length) throw new Error('存档里未读取到任何宝可梦，请确认粘贴的是完整的 gachamon-save-v1 JSON。');
      state.save = unpacked;
      engine.setShinyDexSave(unpacked.raw || null);
      state.box = unpacked.mons.filter((m) => DEX[m.id]);
      state.pickerTab = 'box';
      state.autoPoolMode = 'box';
      state.customPickerSrc = 'box';
      if ($('#custom-picker-src')) $('#custom-picker-src').value = 'box';
      syncPoolModeUI();
      renderCustomSuggestions();
      $('#btn-load-active-team').disabled = false;

      if (!opts.skipPersist && !opts.isDemo) persistSaveCache(rawText);

      const tName = unpacked.trainer?.name || '训练家';
      const pad2 = (n) => String(n).padStart(2, '0');
      const nowD = new Date();
      const hms = `${pad2(nowD.getHours())}:${pad2(nowD.getMinutes())}:${pad2(nowD.getSeconds())}`;
      const timeStr = opts.liveSync
        ? ` · 实时 ${hms}`
        : (opts.savedAt ? ` · 缓存 ${formatSavedTime(opts.savedAt)}` : (!opts.isDemo ? ` · 已记忆 ${formatSavedTime(Date.now())}` : ''));
      const pill = $('#save-pill');
      pill.textContent = `${opts.liveSync ? '🟢 ' : ''}${tName} · 盒子 ${state.box.length} 只${timeStr}`;
      pill.className = 'pill ok';

      // 自动根据存档同步地下通道已解锁的最高起始层与今日剩余/每日次数（基础 8 + 槽位增量）
      const ugBest = unpacked.raw?.under?.best || 0;
      const unlockedStarts = [1, 25, 50, 75, 100, 150].filter((sf) => sf === 1 || ugBest >= sf);
      const maxSf = unlockedStarts[unlockedStarts.length - 1] || 1;
      if (ugBest > 0) {
        state.farmUgMaxStart = maxSf;
        if ($('#farm-ug-max-start')) $('#farm-ug-max-start').value = String(maxSf);
      }
      const ugStatus = getUndergroundUsageStatus();
      if (ugStatus.sentToday > 0 && ugStatus.remainingRuns > 0) {
        state.farmUgTeams = 'remain';
        if ($('#farm-ug-teams')) $('#farm-ug-teams').value = 'remain';
      } else if ([8, 9, 10].includes(ugStatus.dailyMax)) {
        state.farmUgTeams = ugStatus.dailyMax;
        if ($('#farm-ug-teams')) $('#farm-ug-teams').value = String(ugStatus.dailyMax);
      }
      renderUndergroundStatusBar();

      if (!state.team.length) loadActiveTeamFromSave();

      $('#picker-tabs').querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === 'box'));
      renderGemFilterSelects();
      renderTargetList();
      renderTargetDetail();
      invalidateScoreCache();
      renderPicker();
      renderScanResults();
      state.predCache = null;
      renderPredictView();
      if (!opts.liveSync) closeImportModal();
      // 插件模式：将高优先预测提醒同步回宿主页悬浮球
      if (window.PC_PLUGIN_MODE && window.parent && window.parent !== window && state.predCache?.data) {
        try {
          window.parent.postMessage({
            type: 'PC_SUMMARY_ALERTS',
            alerts: state.predCache.data.summaryAlerts || [],
            meta: state.predCache.data.meta || null,
          }, '*');
        } catch (_) {}
      }
    } catch (err) {
      if (opts.silent) return;
      const el = $('#import-err');
      el.hidden = false;
      el.textContent = '导入失败：' + (err?.message || String(err));
    }
  }

  function loadActiveTeamFromSave() {
    if (!state.save) return;
    let uids = [];
    if (isLeagueMode()) {
      const lg = currentLeague();
      uids = state.save.eventTeams?.['league:' + lg.region] || state.save.team || [];
    } else {
      const boss = currentBoss();
      uids = state.save.eventTeams?.['zone:' + boss.zoneId] || state.save.team || [];
    }
    const effBox = effectiveBox();
    const lentByUid = state.save.lentByUid || {};
    const found = uids.map((u) => effBox.find((m) => m.uid === u) || lentByUid[u]).filter(Boolean).slice(0, C.TEAM_SIZE);
    if (!found.length) {
      alert('存档里未找到对应的出战队伍，请从下方盒子点选。');
      return;
    }
    state.team = found.map((m) => cloneMon(m, m.uid));
    state.lastSim = null;
    renderTeamSlots();
    renderTargetDetail();
    renderPicker();
    renderSimResult();
  }

  function loadDemoBox() {
    const demoIds = [
      3, 6, 9, 59, 65, 68, 94, 130, 131, 143, 149,
      212, 214, 229, 242, 248, 254, 257, 260, 282, 286, 289, 306, 330, 350, 373, 376,
      392, 395, 398, 405, 407, 445, 448, 461, 462, 464, 466, 467, 468, 473, 475,
      530, 534, 553, 555, 571, 609, 612, 625, 635, 637,
      150, 250, 382, 383, 384, 483, 48701, 64602,
    ];
    const demoSave = {
      v: 2,
      trainer: { name: '示例盒子' },
      team: ['demo_248', 'demo_625', 'demo_464', 'demo_212', 'demo_286', 'demo_64602'],
      elite: { 150: { t: 1 }, 250: { t: 1 }, 145: { t: 1 } },
      eliteLeague: { kanto: { t: 1 } },
      mons: demoIds.map((id, i) => ({
        uid: `demo_${id}`,
        id,
        level: 100,
        shiny: i % 5 === 0,
        rank: 2 + (i % 4),
        taste: i % 2 === 0 ? { h: 'spd', up: { atk: 20, spa: 20 }, sw: {}, n: 20 } : null,
      })),
    };
    applyImportedSave(JSON.stringify(demoSave), { isDemo: true, skipPersist: true });
  }

  /* ---------------- 单槽详细编辑弹窗 ---------------- */

  let editBanSet = new Set();

  function openEditModal(slotIdx, target = 'sim') {
    const arr = target === 'custom-ug'
      ? state.customUgTeam
      : target === 'custom-candy'
        ? state.customCandyTeam
        : target === 'custom-tower'
          ? state.customTowerTeam
          : state.team;
    const m = arr[slotIdx];
    if (!m) return;
    state.editSlotIdx = slotIdx;
    state.editTarget = target;
    const d = DEX[m.id];
    editBanSet = new Set(m.ban || []);

    $('#edit-title').textContent = `调整参数 · ${d.name}`;
    const taste = m.taste || null;
    const tasteUpEntries = taste?.up ? Object.entries(taste.up).sort((a, b) => b[1] - a[1]) : [];
    const up1Stat = tasteUpEntries[0]?.[0] || '';
    const up1Val = tasteUpEntries[0]?.[1] || 0;
    const up2Stat = tasteUpEntries[1]?.[0] || '';
    const up2Val = tasteUpEntries[1]?.[1] || 0;
    const hateStat = taste?.h || '';

    const statOpts = (selected, emptyLabel) => [
      `<option value="">${emptyLabel}</option>`,
      ...DATA.tastes.order.map((s) => `<option value="${s}" ${s === selected ? 'selected' : ''}>${STAT_LABELS[s]}</option>`),
    ].join('');

    const learnMoves = d.learnAll.filter(([lv]) => lv <= m.level);
    const megaFam = megaFamilyOf(m.id);
    const megaFieldHtml = megaFam ? (() => {
      const opts = [
        `<option value="${megaFam.baseId}" ${m.id === megaFam.baseId ? 'selected' : ''}>普通形态 · ${esc(DEX[megaFam.baseId]?.name || '')}${DEX[m.id]?.mega ? '（拆下超级石）' : ''}</option>`,
        ...megaFam.gems.map((g) => {
          const bag = megaStoneBagState(g.key, !!m.shiny);
          let hint = '';
          if (m.id === g.mega) hint = '（当前）';
          else if (bag) hint = bag.ready > 0 ? '（背包有石）' : bag.used > 0 ? '（石在别宠身上）' : '（未持石·模拟预演）';
          return `<option value="${g.mega}" ${m.id === g.mega ? 'selected' : ''}>超级形态 · ${esc(DEX[g.mega]?.name || '')}${hint}</option>`;
        }),
      ];
      return `
        <label class="field" style="grid-column:1/-1;">
          <span>超级石 / 形态切换（模拟预演 · v0.6.24+ 游戏已暂移除拆石，保留等级/等阶/闪光/口味/禁招）</span>
          <select id="ed-mega-form">${opts.join('')}</select>
        </label>
      `;
    })() : '';

    $('#edit-body').innerHTML = `
      <div class="edit-grid">
        ${megaFieldHtml}
        <label class="field">
          <span>等级（1～100）</span>
          <input type="number" id="ed-level" min="1" max="100" value="${m.level}" />
        </label>
        <label class="field">
          <span>突破阶数 Rank（0～${C.RANK_MAX}）</span>
          <select id="ed-rank">
            ${Array.from({ length: C.RANK_MAX + 1 }, (_, r) => `<option value="${r}" ${r === engine.rankOf(m) ? 'selected' : ''}>R${r}（全属性 ×${(C.RANK_STAT ** r).toFixed(2)}）</option>`).join('')}
          </select>
        </label>
        <label class="chk" style="grid-column:1/-1;">
          <input type="checkbox" id="ed-shiny" ${m.shiny ? 'checked' : ''} />
          <span>闪光宝可梦（普通模式不涨气场 Aura）</span>
        </label>
        <label class="field" style="grid-column:1/-1;" id="ed-shiny-pct-wrap">
          <span>单宠自定义闪光加成（0%～20%，留空则跟随顶部全局设置：当前 +${Math.round((engine.shinyBonusOf({ ...m, shiny: true, _shinyBonus: undefined }) || 0) * 1000) / 10}%）</span>
          <input type="number" id="ed-shiny-pct" min="0" max="20" step="2" placeholder="0～20，留空 = 跟随全局（如填 16 表示该宠按 +16% 计算）" value="${m._shinyBonus != null ? Math.round(m._shinyBonus * 1000) / 10 : ''}" ${m.shiny ? '' : 'disabled'} />
        </label>
      </div>

      <div class="divider"></div>
      <div class="section-label">味道 / 性格加成（讨厌属性 -20%，最多提升 2 项至满级 25 = +20%）</div>
      <div class="edit-grid">
        <label class="field">
          <span>讨厌属性（-20%）</span>
          <select id="ed-hate">${statOpts(hateStat, '无味（全属性 ×1）')}</select>
        </label>
        <div class="edit-spacer"></div>
        <label class="field">
          <span>主提升属性</span>
          <select id="ed-up1-stat">${statOpts(up1Stat, '不提升')}</select>
        </label>
        <label class="field">
          <span>主提升级数（0～25）</span>
          <input type="number" id="ed-up1-val" min="0" max="25" step="1" value="${Math.round(up1Val)}" />
        </label>
        <label class="field">
          <span>副提升属性</span>
          <select id="ed-up2-stat">${statOpts(up2Stat, '不提升')}</select>
        </label>
        <label class="field">
          <span>副提升级数（0～25）</span>
          <input type="number" id="ed-up2-val" min="0" max="25" step="1" value="${Math.round(up2Val)}" />
        </label>
      </div>

      <div class="divider"></div>
      <div class="section-label">禁用技能（点击切换禁用，与游戏内 ban 招式机制一致）</div>
      <div class="move-ban-list" id="ed-ban-list">
        ${learnMoves.map(([lv, key]) => {
          const mv = MOVES[key];
          const pw = engine.movePower(key);
          const banned = editBanSet.has(key);
          return `<span class="move-ban-chip ${banned ? 'banned' : ''}" data-mv="${key}">Lv.${lv} ${esc(mv?.name || key)} (${pw > 0 ? '威' + Math.round(pw) : '变化'})</span>`;
        }).join('')}
      </div>
    `;

    const bindBanChips = () => {
      $('#ed-ban-list').querySelectorAll('.move-ban-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          const k = chip.dataset.mv;
          if (editBanSet.has(k)) { editBanSet.delete(k); chip.classList.remove('banned'); }
          else { editBanSet.add(k); chip.classList.add('banned'); }
        });
      });
    };
    bindBanChips();

    if ($('#ed-shiny') && $('#ed-shiny-pct')) {
      $('#ed-shiny').addEventListener('change', () => {
        $('#ed-shiny-pct').disabled = !$('#ed-shiny').checked;
      });
    }

    if ($('#ed-mega-form')) {
      $('#ed-mega-form').addEventListener('change', () => {
        const nextId = Number($('#ed-mega-form').value);
        const nd = DEX[nextId];
        if (!nd) return;
        $('#edit-title').textContent = `调整参数 · ${nd.name}`;
        const lvVal = Math.max(1, Math.min(100, Math.round(Number($('#ed-level').value) || m.level)));
        const nextMoves = nd.learnAll.filter(([lv]) => lv <= lvVal);
        $('#ed-ban-list').innerHTML = nextMoves.map(([lv, key]) => {
          const mv = MOVES[key];
          const pw = engine.movePower(key);
          const banned = editBanSet.has(key);
          return `<span class="move-ban-chip ${banned ? 'banned' : ''}" data-mv="${key}">Lv.${lv} ${esc(mv?.name || key)} (${pw > 0 ? '威' + Math.round(pw) : '变化'})</span>`;
        }).join('');
        bindBanChips();
      });
    }

    $('#edit-modal').hidden = false;
  }

  function closeEditModal() { $('#edit-modal').hidden = true; state.editSlotIdx = -1; }

  function saveEditModal() {
    const arr = state.editTarget === 'custom-ug'
      ? state.customUgTeam
      : state.editTarget === 'custom-candy'
        ? state.customCandyTeam
        : state.editTarget === 'custom-tower'
          ? state.customTowerTeam
          : state.team;
    const m = arr[state.editSlotIdx];
    if (!m) return;
    if ($('#ed-shiny') && $('#ed-shiny-pct')) {
      $('#ed-shiny').addEventListener('change', () => {
        $('#ed-shiny-pct').disabled = !$('#ed-shiny').checked;
      });
    }

    if ($('#ed-mega-form')) {
      applyMegaFormChange(m, Number($('#ed-mega-form').value));
    }
    m.level = Math.max(1, Math.min(100, Math.round(Number($('#ed-level').value) || 100)));
    m.rank = Number($('#ed-rank').value) || 0;
    m.shiny = $('#ed-shiny').checked;
    const rawShinyPct = $('#ed-shiny-pct')?.value?.trim();
    if (m.shiny && rawShinyPct !== '' && rawShinyPct != null && Number.isFinite(Number(rawShinyPct))) {
      const clampedPct = Math.max(0, Math.min(20, Number(rawShinyPct)));
      m._shinyBonus = clampedPct / 100;
    } else {
      delete m._shinyBonus;
    }

    const hate = $('#ed-hate').value;
    if (!hate) {
      m.taste = null;
    } else {
      const up = {};
      const u1s = $('#ed-up1-stat').value;
      const u1v = Math.max(0, Math.min(25, Number($('#ed-up1-val').value) || 0));
      const u2s = $('#ed-up2-stat').value;
      const u2v = Math.max(0, Math.min(25, Number($('#ed-up2-val').value) || 0));
      if (u1s && u1s !== hate && u1v > 0) up[u1s] = u1v;
      if (u2s && u2s !== hate && u2s !== u1s && u2v > 0) up[u2s] = u2v;
      m.taste = { h: hate, up, sw: {}, n: 0 };
    }

    m.ban = editBanSet.size ? [...editBanSet] : null;
    const wasTarget = state.editTarget;
    closeEditModal();
    if (wasTarget === 'custom-ug' || wasTarget === 'custom-candy' || wasTarget === 'custom-tower') {
      state.lastCustomResult = null;
      renderCustomSlots();
      renderCustomResult();
    } else {
      state.lastSim = null;
      renderTeamSlots();
      renderTargetDetail();
      renderSimResult();
    }
  }

  function renderGemFilterSelects() {
    // 统计每种属性对应的精英神兽（含第一+第二属性传说宝石与周二至尊宝石）+ 精英联盟数量
    const hasRealSave = !!(state.save?.raw?.dex || state.save?.raw?.adv);
    const buildOpts = (onlyUnclaimed, onlyUnlocked) => {
      const counts = {};
      const filterUncl = onlyUnclaimed && hasRealSave;
      const filterUnl = onlyUnlocked && hasRealSave;
      for (const b of DATA.bosses) {
        const gts = engine.bossEliteGemTypes(b);
        if (!gts.length) continue;
        if (filterUnl && !engine.isBossEliteUnlocked(b, state.save)) continue;
        if (filterUncl) {
          const unclaimedTypes = [...new Set(engine.bossUnclaimedGemTiers(b, state.save, false).map((g) => g.type))];
          for (const gt of unclaimedTypes) counts[gt] = (counts[gt] || 0) + 1;
        } else {
          for (const gt of gts) counts[gt] = (counts[gt] || 0) + 1;
        }
      }
      for (const lg of LEAGUES) {
        if (filterUnl && !engine.isLeagueEliteUnlocked(lg, state.save)) continue;
        if (filterUncl && !engine.leagueUnclaimedGemTiers(lg, state.save).length) continue;
        for (const gt of engine.leagueEliteGemTypes(lg)) {
          counts[gt] = (counts[gt] || 0) + 1;
        }
      }
      const suffix = filterUncl ? '个可领' : '个目标';
      return [
        `<option value="all">💎✦ 全部目标（${filterUncl ? '含未领宝石/框/抓闪' : '不限属性'}）</option>`,
        ...Object.values(TYPES)
          .filter((t) => counts[t.key] > 0)
          .map((t) => `<option value="${t.key}">💎 ${esc(t.name)}宝石（${counts[t.key]} ${suffix}）</option>`),
      ].join('');
    };
    if ($('#target-gem-filter')) {
      $('#target-gem-filter').innerHTML = buildOpts(state.targetOnlyUnclaimed, state.targetOnlyUnlocked);
      if (![...$('#target-gem-filter').options].some((o) => o.value === state.targetGemFilter)) state.targetGemFilter = 'all';
      $('#target-gem-filter').value = state.targetGemFilter;
    }
    if ($('#scan-gem-filter')) {
      $('#scan-gem-filter').innerHTML = buildOpts(state.scanOnlyUnclaimed, state.scanOnlyUnlocked);
      if (![...$('#scan-gem-filter').options].some((o) => o.value === state.scanGemFilter)) state.scanGemFilter = 'all';
      $('#scan-gem-filter').value = state.scanGemFilter;
    }
  }

  /* ---------------- 事件绑定 & 初始化 ---------------- */

  function init() {
    $('#meta-line').textContent = `游戏构建 ${DATA.meta.build} (${DATA.meta.version || 'v0.6.x'}) · ${DATA.bosses.length} 神兽/超级首领 + ${LEAGUES.length} 精英联盟 · 1:1 引擎`;

    // 顶部导航
    $('#main-nav').querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // 全局异色图鉴加成策略（v0.6.0 地区异色图鉴 +0%~+20%，或手动自定义百分比）
    const applyGlobalShinyUI = () => {
      const wrap = $('#global-shiny-custom-wrap');
      if (wrap) wrap.hidden = state.shinyMode !== 'custom';
      engine.setShinyDexOverride(state.shinyMode, state.shinyCustomPct);
      state.lastSim = null;
      state.lastAuto = null;
      invalidateScoreCache();
      renderTeamSlots();
      renderCustomSlots();
      renderTargetDetail();
      renderPicker();
      renderSimResult();
      renderAutoResults();
    };
    $('#global-shiny-mode')?.addEventListener('change', (e) => {
      state.shinyMode = e.target.value;
      applyGlobalShinyUI();
    });
    const onCustomShinyPctChange = (e) => {
      const v = Number(e.target.value);
      if (!Number.isFinite(v)) return;
      state.shinyCustomPct = Math.max(0, Math.min(20, v));
      if (state.shinyMode === 'custom') applyGlobalShinyUI();
    };
    $('#global-shiny-custom-pct')?.addEventListener('input', onCustomShinyPctChange);
    $('#global-shiny-custom-pct')?.addEventListener('change', (e) => {
      const v = Number(e.target.value);
      state.shinyCustomPct = Number.isFinite(v) ? Math.max(0, Math.min(20, v)) : 10;
      e.target.value = String(state.shinyCustomPct);
      if (state.shinyMode === 'custom') applyGlobalShinyUI();
    });

    // 全局等级策略（解决转生重置为 Lv.5 导致结果失真）
    $('#global-lv-mode').addEventListener('change', (e) => {
      state.lvMode = e.target.value;
      // 同步刷新当前测试阵容中来自盒子的精灵等级
      if (state.box.length) {
        const effMap = new Map(effectiveBox().map((m) => [m.uid, m]));
        state.team = state.team.map((m) => {
          const updated = effMap.get(m.uid);
          return updated ? { ...m, level: updated.level, _origLevel: updated._origLevel } : m;
        });
      }
      state.lastSim = null;
      state.lastAuto = null;
      invalidateScoreCache();
      renderTeamSlots();
      renderTargetDetail();
      renderPicker();
      renderSimResult();
      renderAutoResults();
    });

    // 目标类型筛选（全部 / 神兽 / 精英联盟）
    $('#target-kind-tabs').querySelectorAll('.kind-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.targetKindFilter = btn.dataset.kind;
        $('#target-kind-tabs').querySelectorAll('.kind-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderTargetList();
      });
    });

    renderRegionTabs();
    renderGemFilterSelects();
    renderWeatherSelect();
    renderTargetList();
    syncTargetDefaults();
    renderSimResult();
    renderAutoResults();

    $('#boss-search').addEventListener('input', (e) => {
      state.bossSearch = e.target.value;
      renderTargetList();
    });
    $('#target-gem-filter').addEventListener('change', (e) => {
      state.targetGemFilter = e.target.value;
      renderTargetList();
    });
    $('#target-only-unlocked').addEventListener('change', (e) => {
      state.targetOnlyUnlocked = e.target.checked;
      renderGemFilterSelects();
      renderTargetList();
    });
    $('#target-only-unclaimed')?.addEventListener('change', (e) => {
      state.targetOnlyUnclaimed = e.target.checked;
      renderGemFilterSelects();
      renderTargetList();
    });

    $('#tier-bar').querySelectorAll('.tier-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        state.eliteTier = Number(btn.dataset.tier);
        state.lastSim = null;
        state.lastAuto = null;
        renderTierBar();
        renderTargetDetail();
        renderTeamSlots();
        invalidateScoreCache();
        renderPicker();
        renderSimResult();
        renderAutoResults();
      });
    });

    $('#env-weather').addEventListener('change', (e) => {
      state.weather = e.target.value;
      state.lastSim = null;
      invalidateScoreCache();
      renderTargetDetail();
      renderTeamSlots();
      renderPicker();
      renderSimResult();
    });

    $('#env-autoswitch').addEventListener('change', (e) => {
      state.autoSwitch = e.target.value === '1';
      state.lastSim = null;
      renderSimResult();
    });

    $('#env-night').addEventListener('change', (e) => {
      state.isNight = e.target.value === '1';
      state.lastSim = null;
      invalidateScoreCache();
      renderTargetDetail();
      renderTeamSlots();
      renderPicker();
      renderSimResult();
    });

    $('#sim-runs').addEventListener('change', (e) => {
      state.runs = Number(e.target.value) || 500;
    });

    $('#btn-clear-team').addEventListener('click', () => {
      state.team = [];
      state.lastSim = null;
      renderTeamSlots();
      renderTargetDetail();
      renderPicker();
      renderSimResult();
    });

    $('#btn-run-sim').addEventListener('click', runCurrentSim);
    $('#btn-auto-team').addEventListener('click', runAutoSearch);
    $('#btn-cancel-auto').addEventListener('click', () => { state.autoCancelled = true; });
    $('#opt-include-away').addEventListener('change', (e) => {
      state.includeAway = e.target.checked;
      renderPicker();
    });
    $('#opt-search-priority')?.addEventListener('change', (e) => {
      state.searchPriority = e.target.value === 'speed' ? 'speed' : 'winrate';
      const isSpd = state.searchPriority === 'speed';
      if ($('#btn-auto-team')) $('#btn-auto-team').textContent = isSpd ? '🚀 自动搜索速刷阵容' : '⚡ 自动搜索高胜率阵容';
      if ($('#auto-panel-title')) $('#auto-panel-title').textContent = isSpd ? '🚀 自动速刷阵容推荐' : '⚡ 自动高胜率阵容推荐';
      if (!state.lastAuto) renderAutoResults();
    });
    $('#auto-pool-mode').addEventListener('change', (e) => {
      state.autoPoolMode = e.target.value;
      syncPoolModeUI();
    });
    if ($('#farm-pool-mode')) {
      $('#farm-pool-mode').addEventListener('change', (e) => {
        state.autoPoolMode = e.target.value;
        syncPoolModeUI();
      });
    }

    // Scan view events
    $('#threshold-presets').querySelectorAll('.reg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = Number(btn.dataset.th);
        state.scanThreshold = val;
        $('#scan-threshold').value = val;
        $('#threshold-presets').querySelectorAll('.reg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        // 如果已有单阶扫描结果，立刻重判 passed 状态
        if (state.scanResults.length && state.scanTargetTier !== 'max') {
          const th = val / 100;
          for (const item of state.scanResults) {
            item.passed = item.winRate >= th;
            item.bestTier = item.passed ? item.testedTier : -1;
          }
          renderScanResults();
        }
      });
    });

    $('#scan-threshold').addEventListener('input', (e) => {
      const val = Math.max(1, Math.min(100, Number(e.target.value) || 80));
      state.scanThreshold = val;
      $('#threshold-presets').querySelectorAll('.reg-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.th) === val));
    });

    $('#scan-target-tier').addEventListener('change', (e) => { state.scanTargetTier = e.target.value; });
    $('#scan-scope').addEventListener('change', (e) => { state.scanScope = e.target.value; });
    $('#scan-region').addEventListener('change', (e) => { state.scanRegion = e.target.value; });
    $('#scan-gem-filter').addEventListener('change', (e) => { state.scanGemFilter = e.target.value; });
    $('#scan-only-unlocked').addEventListener('change', (e) => {
      state.scanOnlyUnlocked = e.target.checked;
      renderGemFilterSelects();
    });
    $('#scan-only-unclaimed')?.addEventListener('change', (e) => {
      state.scanOnlyUnclaimed = e.target.checked;
      renderGemFilterSelects();
    });
    $('#scan-verify-runs').addEventListener('change', (e) => { state.scanVerifyRuns = Number(e.target.value) || 150; });
    $('#btn-start-scan').addEventListener('click', startBoxScan);
    $('#btn-cancel-scan').addEventListener('click', () => { state.scanCancelled = true; });

    $('#scan-filter-tabs').querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.scanFilter = tab.dataset.sf;
        $('#scan-filter-tabs').querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
        renderScanResults();
      });
    });

    // View 3: 地下通道 / 糖果工厂 / 方块首领
    initFarmSelectors();
    updateCustomPanelMode();
    $('#farm-mode-tabs').querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => switchFarmMode(tab.dataset.fm));
    });
    $('#custom-ug-theme')?.addEventListener('change', (e) => { state.customUgTheme = e.target.value; });
    $('#custom-ug-start')?.addEventListener('change', (e) => { state.customUgStart = Number(e.target.value) || 150; });
    $('#custom-candy-type')?.addEventListener('change', (e) => { state.customCandyType = e.target.value; });
    $('#custom-tower-week-mode')?.addEventListener('change', (e) => { state.customTowerWeekMode = e.target.value; });
    $('#custom-runs')?.addEventListener('change', (e) => { state.customRuns = Number(e.target.value) || 200; });
    $('#custom-picker-src')?.addEventListener('change', (e) => { state.customPickerSrc = e.target.value; renderCustomSuggestions(); });
    $('#custom-mon-search')?.addEventListener('input', (e) => { state.customSearch = e.target.value; renderCustomSuggestions(); });
    $('#btn-run-custom-floor')?.addEventListener('click', runCustomFloorSim);
    $('#btn-cancel-custom')?.addEventListener('click', () => { state.customCancelled = true; });
    $('#btn-custom-clear')?.addEventListener('click', () => {
      currentCustomTeam().length = 0;
      state.lastCustomResult = null;
      renderCustomSlots();
      renderCustomResult();
    });
    $('#btn-custom-max-taste')?.addEventListener('click', () => {
      const team = currentCustomTeam();
      for (const m of team) {
        const sp = DEX[m.id]?.stats;
        if (!sp) continue;
        const main = sp.atk >= sp.spa ? 'atk' : 'spa';
        const dump = main === 'atk' ? 'spa' : 'atk';
        m.taste = { h: dump, up: { [main]: 25 }, sw: {}, n: 25 };
      }
      state.lastCustomResult = null;
      renderCustomSlots();
      renderCustomResult();
    });
    $('#btn-custom-max-r5')?.addEventListener('click', () => {
      const team = currentCustomTeam();
      for (const m of team) {
        const d = DEX[m.id];
        if (!d) continue;
        m.level = 100;
        m.rank = C.RANK_MAX;
        m.shiny = !d.noShiny;
      }
      state.lastCustomResult = null;
      renderCustomSlots();
      renderCustomResult();
    });
    $('#farm-ug-theme').addEventListener('change', (e) => { state.farmUgTheme = e.target.value; });
    $('#farm-ug-start').addEventListener('change', (e) => { state.farmUgStart = e.target.value; });
    $('#farm-ug-max-start').addEventListener('change', (e) => { state.farmUgMaxStart = Number(e.target.value) || 150; });
    $('#farm-ug-teams').addEventListener('change', (e) => {
      const v = e.target.value;
      state.farmUgTeams = (v === 'remain' || v === 'dynamic') ? v : (Number(v) || 10);
      renderUndergroundStatusBar();
    });
    $('#farm-ug-allow-borrow')?.addEventListener('change', (e) => { state.farmUgAllowBorrow = e.target.checked; });
    $('#farm-ug-reserve-record')?.addEventListener('change', (e) => { state.farmUgReserveRecord = e.target.checked; });
    $('#farm-ug-include-upgrades')?.addEventListener('change', (e) => { state.farmUgIncludeUpgrades = e.target.checked; });
    $('#farm-ug-mega-leg-mode')?.addEventListener('change', (e) => { state.farmUgMegaLegMode = e.target.value; });
    $('#farm-ug-park-mode')?.addEventListener('change', (e) => {
      state.farmUgParkMode = e.target.value;
      // 若当前队数处于标准档位（9/10/11/12），自动同步队数匹配活跃图数
      const syncMap = { 'auto-3': 9, 'auto-2': 10, 'auto-1': 11, none: 12 };
      if (syncMap[state.farmUgParkMode] && [9, 10, 11, 12].includes(Number(state.farmUgTeams))) {
        state.farmUgTeams = syncMap[state.farmUgParkMode];
        if ($('#farm-ug-teams')) $('#farm-ug-teams').value = String(state.farmUgTeams);
      }
      renderUgParkChips();
    });
    $('#farm-ug-precision')?.addEventListener('change', (e) => { state.farmUgPrecision = e.target.value; });
    renderUgParkChips();
    $('#farm-ug-exclude-used')?.addEventListener('change', (e) => {
      state.farmUgExcludeUsed = e.target.checked;
      renderUndergroundStatusBar();
      renderCustomSuggestions();
    });
    $('#btn-ug-use-remain')?.addEventListener('click', () => {
      state.farmUgTeams = 'remain';
      if ($('#farm-ug-teams')) $('#farm-ug-teams').value = 'remain';
      renderUndergroundStatusBar();
      runFarmRecommend();
    });
    renderUndergroundStatusBar();
    $('#btn-cancel-farm').addEventListener('click', () => { state.farmCancelled = true; });
    $('#farm-candy-type').addEventListener('change', (e) => { state.farmCandyType = e.target.value; });
    $('#farm-bloc-boss').addEventListener('change', (e) => { state.farmBlocBoss = e.target.value; updateBlocMovesHint(); });
    $('#farm-bloc-taste').addEventListener('change', (e) => { state.farmBlocTaste = e.target.value; });
    $('#farm-tower-week-mode')?.addEventListener('change', (e) => { state.farmTowerWeekMode = e.target.value; });
    $('#farm-tower-runs')?.addEventListener('change', (e) => { state.farmTowerRuns = Number(e.target.value) || 30; });
    $('#btn-run-farm').addEventListener('click', runFarmRecommend);
    $('#btn-farm-to-advise').addEventListener('click', () => {
      state.adviseGoal = state.farmMode;
      state.adviseUgTheme = state.farmUgTheme;
      state.adviseUgStart = Number(state.farmUgStart) || state.farmUgMaxStart || 100;
      state.adviseCandyType = state.farmCandyType;
      state.adviseBlocBoss = state.farmBlocBoss;
      state.adviseBlocTaste = state.farmBlocTaste;
      state.adviseTowerWeekMode = state.farmTowerWeekMode;
      $('#advise-goal-tabs').querySelectorAll('.kind-btn').forEach((b) => b.classList.toggle('active', b.dataset.goal === state.adviseGoal));
      renderAdviseSubControls();
      switchView('advise');
    });

    // View 4: 推荐养成
    renderAdviseSubControls();
    $('#advise-goal-tabs').querySelectorAll('.kind-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.adviseGoal = btn.dataset.goal;
        $('#advise-goal-tabs').querySelectorAll('.kind-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderAdviseSubControls();
      });
    });
    $('#btn-run-advise').addEventListener('click', runAdviseAnalysis);
    $('#btn-cancel-advise').addEventListener('click', () => { state.adviseCancelled = true; });

    // Picker tabs & filters
    $('#picker-tabs').querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.pickerTab = tab.dataset.tab;
        $('#picker-tabs').querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
        renderPicker();
      });
    });
    $('#picker-search').addEventListener('input', (e) => { state.pickerSearch = e.target.value; renderPicker(); });
    $('#picker-sort').addEventListener('change', (e) => { state.pickerSort = e.target.value; renderPicker(); });
    $('#picker-shiny-only').addEventListener('change', (e) => { state.shinyOnly = e.target.checked; renderPicker(); });
    $('#picker-nolegend').addEventListener('change', (e) => { state.noLegend = e.target.checked; renderPicker(); });

    // 同步全局「允许超级石拆装」开关（v0.6.24+ 默认关闭，若作者恢复可一键全局开启）
    const syncMegaSwapUI = () => {
      for (const id of ['#opt-allow-mega-swap', '#scan-allow-mega-swap', '#farm-allow-mega-swap']) {
        const el = $(id);
        if (el) el.checked = !!state.allowMegaSwap;
      }
    };
    syncMegaSwapUI();
    for (const id of ['#opt-allow-mega-swap', '#scan-allow-mega-swap', '#farm-allow-mega-swap']) {
      $(id)?.addEventListener('change', (e) => {
        state.allowMegaSwap = !!e.target.checked;
        syncMegaSwapUI();
      });
    }

    // Import modal & one-click clipboard / global Ctrl+V import
    $('#btn-open-import').addEventListener('click', openImportModal);
    $('#btn-close-import').addEventListener('click', closeImportModal);
    $('#btn-cancel-import').addEventListener('click', closeImportModal);
    $('#btn-confirm-import').addEventListener('click', () => applyImportedSave($('#save-textarea').value));
    $('#btn-load-demo').addEventListener('click', loadDemoBox);
    $('#btn-load-active-team').addEventListener('click', loadActiveTeamFromSave);

    $('#btn-paste-import')?.addEventListener('click', async () => {
      try {
        if (!navigator.clipboard?.readText) throw new Error('no-clipboard-api');
        const txt = (await navigator.clipboard.readText() || '').trim();
        if (txt && txt.startsWith('{') && (txt.includes('"mons"') || txt.includes('"mz"'))) {
          applyImportedSave(txt);
          return;
        }
        throw new Error('not-save');
      } catch (_) {
        openImportModal();
        const ta = $('#save-textarea');
        if (ta) { ta.value = ''; ta.focus(); }
      }
    });

    $('#save-textarea')?.addEventListener('paste', () => {
      setTimeout(() => {
        const val = ($('#save-textarea').value || '').trim();
        if (val.startsWith('{') && (val.includes('"mons"') || val.includes('"mz"'))) {
          applyImportedSave(val);
        }
      }, 20);
    });

    // 全局 Ctrl+V 快捷导入（焦点不在输入框时直接粘贴存档 JSON 自动解析）
    document.addEventListener('paste', (e) => {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      const txt = (e.clipboardData?.getData('text') || '').trim();
      if (txt.startsWith('{') && (txt.includes('"mons"') || txt.includes('"mz"'))) {
        e.preventDefault();
        applyImportedSave(txt);
      }
    });

    const copyBookmarkletCode = (code, btnEl, okText) => {
      if (!code) return;
      const done = () => { if (btnEl) btnEl.textContent = okText; };
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(code).then(done).catch(() => {
          try {
            const ta = document.createElement('textarea');
            ta.value = code;
            ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            if (ok) done();
            else prompt('请长按全选复制下面代码作为书签网址：', code);
          } catch (_) {
            prompt('请长按全选复制下面代码作为书签网址：', code);
          }
        });
      } else {
        prompt('请长按全选复制下面代码作为书签网址：', code);
      }
    };

    $('#btn-copy-bookmarklet')?.addEventListener('click', () => {
      const href = $('#bookmarklet-link')?.getAttribute('href') || '';
      copyBookmarkletCode(href, $('#btn-copy-bookmarklet'), '✅ 已复制！去书签栏新建粘贴为网址');
    });

    $('#btn-copy-mobile-bookmarklet')?.addEventListener('click', () => {
      const href = $('#mobile-bookmarklet-link')?.getAttribute('href') || '';
      copyBookmarkletCode(href, $('#btn-copy-mobile-bookmarklet'), '✅ 已复制！去编辑书签粘贴为网址');
    });

    // 手机端打开导入教程时，默认展开手机教程、折叠电脑教程
    if (window.innerWidth <= 768) {
      if ($('#guide-mobile-details')) $('#guide-mobile-details').open = true;
      if ($('#guide-desktop-details')) $('#guide-desktop-details').open = false;
    }

    // 自动恢复上次记忆的存档（插件模式直接由宿主页实时推送，不写 localStorage 缓存）
    if (!window.PC_PLUGIN_MODE) {
      const cachedSave = loadCachedSave();
      if (cachedSave?.raw) {
        applyImportedSave(cachedSave.raw, { skipPersist: true, savedAt: cachedSave.savedAt });
      }
    }

    const fileInput = $('#save-file-input');
    fileInput.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        $('#save-textarea').value = String(reader.result || '');
        applyImportedSave($('#save-textarea').value);
      };
      reader.readAsText(f);
      fileInput.value = '';
    });

    const drop = $('#file-drop');
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.style.borderColor = 'var(--ok)'; });
    drop.addEventListener('dragleave', () => { drop.style.borderColor = ''; });
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.style.borderColor = '';
      const f = e.dataTransfer?.files?.[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        $('#save-textarea').value = String(reader.result || '');
        applyImportedSave($('#save-textarea').value);
      };
      reader.readAsText(f);
    });

    // Edit modal
    $('#btn-close-edit').addEventListener('click', closeEditModal);
    $('#btn-cancel-edit').addEventListener('click', closeEditModal);
    $('#btn-save-edit').addEventListener('click', saveEditModal);
    $('#btn-edit-remove').addEventListener('click', () => {
      if (state.editSlotIdx >= 0) {
        const wasTarget = state.editTarget;
        const arr = wasTarget === 'custom-ug'
          ? state.customUgTeam
          : wasTarget === 'custom-candy'
            ? state.customCandyTeam
            : wasTarget === 'custom-tower'
              ? state.customTowerTeam
              : state.team;
        arr.splice(state.editSlotIdx, 1);
        closeEditModal();
        if (wasTarget === 'custom-ug' || wasTarget === 'custom-candy' || wasTarget === 'custom-tower') {
          state.lastCustomResult = null;
          renderCustomSlots();
          renderCustomResult();
        } else {
          state.lastSim = null;
          renderTeamSlots();
          renderTargetDetail();
          renderPicker();
          renderSimResult();
        }
      }
    });
    // 全量预测标签页交互
    state.predTab = state.predTab || 'eggs';
    state.predUnderTheme = state.predUnderTheme || 'flooded';
    state.predUnderStart = state.predUnderStart || 150;
    state.predUnderMax = state.predUnderMax || 300;
    const predTabs = $('#pred-sub-tabs');
    if (predTabs) {
      predTabs.querySelectorAll('.kind-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.predTab = btn.dataset.ptab || 'eggs';
          predTabs.querySelectorAll('.kind-btn').forEach((b) => b.classList.toggle('active', b === btn));
          renderPredictView();
        });
      });
    }
    if ($('#pred-only-missing')) {
      $('#pred-only-missing').addEventListener('change', () => renderPredictView());
    }
    if ($('#btn-pred-refresh')) {
      $('#btn-pred-refresh').addEventListener('click', () => {
        state.predCache = null;
        if (window.PC_PLUGIN_MODE && window.parent && window.parent !== window) {
          window.parent.postMessage({ type: 'PC_REQUEST_LIVE_SAVE' }, '*');
        }
        renderPredictView();
      });
    }

    // 油猴插件模式：实时桥接宿主页存档
    if (window.PC_PLUGIN_MODE) {
      document.body.classList.add('plugin-mode');
      if ($('#btn-plugin-sync')) {
        $('#btn-plugin-sync').hidden = false;
        $('#btn-plugin-sync').addEventListener('click', () => {
          window.parent?.postMessage({ type: 'PC_REQUEST_LIVE_SAVE', force: true }, '*');
        });
      }
      if ($('#btn-paste-import')) $('#btn-paste-import').hidden = true;
      if ($('#btn-open-import')) $('#btn-open-import').textContent = '手动导入';

      window.addEventListener('message', (ev) => {
        const msg = ev.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'PC_LIVE_SAVE' && typeof msg.raw === 'string' && msg.raw.length > 10) {
          applyImportedSave(msg.raw, { skipPersist: true, liveSync: true, silent: !!msg.silent });
        } else if (msg.type === 'PC_OPEN_VIEW' && msg.view) {
          switchView(msg.view);
          if (msg.predTab && msg.view === 'predict') {
            state.predTab = msg.predTab;
            $('#pred-sub-tabs')?.querySelectorAll('.kind-btn').forEach((b) => b.classList.toggle('active', b.dataset.ptab === state.predTab));
            renderPredictView();
          }
          if (msg.view === 'sim' && msg.targetKind && msg.targetKey) {
            state.targetKind = msg.targetKind;
            state.targetKey = String(msg.targetKey);
            if (Number.isInteger(msg.tier)) state.eliteTier = msg.tier;
            syncTargetDefaults();
            renderTargetList();
            loadActiveTeamFromSave();
          }
        }
      });

      switchView('predict');
      try {
        window.parent?.postMessage({ type: 'PC_ASSISTANT_READY' }, '*');
      } catch (_) {}
    }
  }

  /* ---------------- 视图 5：全量可预测机制渲染 ---------------- */

  function renderPredictView() {
    const contentEl = $('#pred-content');
    const metaEl = $('#pred-meta');
    const alertsEl = $('#pred-alerts');
    if (!contentEl || !metaEl) return;

    const raw = state.save?.raw;
    if (!raw || !raw.trainer || !window.PCPredictor) {
      metaEl.innerHTML = '';
      if (alertsEl) alertsEl.hidden = true;
      contentEl.innerHTML = window.PC_PLUGIN_MODE
        ? '<div class="empty-hint">等待从当前游戏页面读取实时存档 <code>gachamon-save-v1</code>… 若尚未进入游戏存档或当前页无存档，可点击顶部「🔄 同步实时存档」或「手动导入」。</div>'
        : '<div class="empty-hint">请先点击顶部 <b>「📋 一键剪贴板导入」</b> 或按 <code>Ctrl+V</code> 导入你的真实游戏存档（示例盒子不含随机种子），即可立即查看全量预测结果。</div>';
      return;
    }

    if (!state.predCache || state.predCache._raw !== raw) {
      const data = window.PCPredictor.predictAll(raw);
      state.predCache = { _raw: raw, data };
    }
    const D = state.predCache.data;
    const m = D.meta;
    metaEl.innerHTML = [
      ['训练家', esc(m.trainerName)],
      ['存档 Seed', esc(m.seed)],
      ['战斗 / 野生计数', `${m.battles.toLocaleString()} / ${m.wildN.toLocaleString()}`],
      ['超级石收集', `普 ${m.totalMegaNormal}/${m.totalMegaTypes} · 闪 ${m.totalMegaShiny}/${m.totalMegaTypes}`],
      ['已生蛋 / 化石计数', `${m.laidEggs} / ${m.fossilN}`],
      ['地下次 / 神秘孔 / 推币', `${m.underN} / ${m.mysN} / ${m.pushK}`],
    ].map(([k, v]) => `<div class="pred-stat"><small>${k}</small><b>${v}</b></div>`).join('');

    if (alertsEl) {
      const alerts = D.summaryAlerts || [];
      if (alerts.length) {
        alertsEl.hidden = false;
        alertsEl.innerHTML = `<span class="muted small" style="align-self:center;margin-right:4px;">🔔 实时提醒：</span>` +
          alerts.map((a) => `<button class="pred-alert-btn ${a.level}" data-jump-ptab="${a.tab}">${esc(a.text)}</button>`).join('');
        alertsEl.querySelectorAll('[data-jump-ptab]').forEach((btn) => {
          btn.addEventListener('click', () => {
            state.predTab = btn.dataset.jumpPtab || 'eggs';
            $('#pred-sub-tabs')?.querySelectorAll('.kind-btn').forEach((b) => b.classList.toggle('active', b.dataset.ptab === state.predTab));
            renderPredictView();
          });
        });
      } else {
        alertsEl.hidden = true;
      }
    }

    const tab = state.predTab || 'eggs';
    $('#pred-sub-tabs')?.querySelectorAll('.kind-btn').forEach((b) => b.classList.toggle('active', b.dataset.ptab === tab));
    const onlyMissing = !!$('#pred-only-missing')?.checked;

    if (tab === 'eggs') {
      const e = D.eggs;
      const breederHtml = e.breeders.length
        ? e.breeders.map((b) => `<span class="pred-badge ${b.shiny ? 'shiny' : 'done'}">${b.shiny ? '✦' : ''}${esc(b.name)} → 蛋:${esc(b.eggName)}</span>`).join('')
        : '<span class="pred-badge warn">当前培育屋无产蛋亲代（神兽/不可产蛋物种仅产出糖果）</span>';

      const curHtml = e.current.length
        ? `<div class="pred-table-wrap"><table class="pred-table"><thead><tr>
            <th>蛋槽</th><th>蛋种</th><th>亲代</th><th>概率 / 加成</th><th>孵化状态</th><th>闪光判定</th>
          </tr></thead><tbody>${e.current.map((x) => `<tr>
            <td>#${x.slot}${Number.isInteger(x.k) ? ` <span class="muted small">(k=${x.k})</span>` : ''}</td>
            <td><b>${esc(x.species)}</b>${x.spiky ? ' <span class="pred-badge purp">刺刺耳!</span>' : ''}</td>
            <td>${x.parentName ? esc(x.parentName) : '<span class="muted">—</span>'}</td>
            <td>${esc(x.rateLabel)}${x.hasBerry ? ' <span class="pred-badge ok">靛莓×2</span>' : ''}</td>
            <td><span class="pred-badge ${x.ready ? 'ok' : 'done'}">${esc(x.remainStr)}</span></td>
            <td>${x.isShiny ? '<span class="pred-badge shiny">✨ 必闪!</span>' : '<span class="pred-badge done">普通</span>'} <span class="muted small">${x.locked ? '实机已定' : '本地PRNG'}</span></td>
          </tr>`).join('')}</tbody></table></div>`
        : '<div class="muted small">孵化器当前无蛋</div>';

      const seqHtml = `<div class="pred-egg-seq">${e.futureSequence.map((x) => {
        const cls = x.shinyCurrentSetup ? 'hit-cur' : (x.shinyParentBerry ? 'hit-sp' : '');
        const flags = [
          x.shinyCurrentSetup ? '<span class="pred-badge shiny">✨当前必闪</span>' : '',
          !x.shinyCurrentSetup && x.shinyParent ? '<span class="pred-badge norm">闪亲闪</span>' : '',
          !x.shinyCurrentSetup && !x.shinyParent && x.shinyParentBerry ? '<span class="pred-badge ok">闪亲+果闪</span>' : '',
          x.spiky ? '<span class="pred-badge purp">刺刺耳皮丘!</span>' : '',
          x.berryActive ? '<span class="pred-badge ok">含待用闪果</span>' : '',
        ].filter(Boolean).join('');
        return `<div class="pred-egg-item ${cls}">
          <div><b>第 ${x.inEggs} 颗</b> <span class="muted small">k=${x.k}</span></div>
          <div style="margin:3px 0;">${esc(x.eggName)}</div>
          <div>${flags || '<span class="muted small">普通</span>'}</div>
        </div>`;
      }).join('')}</div>`;

      const fmtNext = (list, cls) => list.length
        ? list.map((x) => `<span class="pred-badge ${cls}">第 ${x.inEggs} 颗${x.species ? `(${esc(x.species)})` : ''}</span>`).join('')
        : '<span class="muted small">4000 颗内未命中</span>';

      contentEl.innerHTML = `
        <div class="pred-note">
          <b>算法说明：</b>① 哪只亲代产蛋（蛋种序列）与 <b>刺刺耳皮丘</b> 均为 <b>100% 本地固定值</b>（无论云端/离线皆精确）；② 闪光判定在离线/单机模式下 <b>100% 本地精确</b>，云端登录状态下开蛋时会由服务端 <code>eggOpen</code> 独立签发（已签发写入存档的蛋则直接显示实机锁定结果）。
        </div>
        <div class="pred-subcard" style="margin-bottom:12px;">
          <h3>🥚 培育屋实时状态 &amp; 当前孵化器（laid = ${e.laid}）</h3>
          <div style="margin-bottom:8px;">
            <span class="pred-badge ${e.hasDitto ? 'ok' : 'warn'}">${e.hasDitto ? '百变怪在岗 ✓' : '缺少百变怪 ✗'}</span>
            <span class="pred-badge ${e.bxCount > 0 ? 'purp' : 'done'}">待用闪果(靛莓): ${e.bxCount}</span>
            <span class="pred-badge norm">下颗蛋进度: ${e.eggProgressPct}%</span>
          </div>
          <div style="margin-bottom:10px;"><b>当前产蛋亲代：</b> ${breederHtml}</div>
          ${curHtml}
        </div>
        <div class="pred-subcard" style="margin-bottom:12px;">
          <h3>🔮 未来 24 颗产蛋逐颗序列（按当前亲代池精确推算）</h3>
          ${seqHtml}
        </div>
        <div class="pred-subcard">
          <h3>✨ 后续各档位必闪蛋位置速查（前 4000 颗）</h3>
          <p><b>普通亲代 (1/512)：</b> ${fmtNext(e.next.normal, 'done')}</p>
          <p><b>普通亲代 + 闪果 (1/256)：</b> ${fmtNext(e.next.normalBerry, 'norm')}</p>
          <p><b>闪光亲代 (1/16)：</b> ${fmtNext(e.next.shinyParent, 'shiny')}</p>
          <p><b>闪光亲代 + 闪果 (1/8)：</b> ${fmtNext(e.next.shinyParentBerry, 'ok')}</p>
          ${e.next.spiky.length ? `<p><b>⚡ 刺刺耳皮丘 (1%)：</b> ${e.next.spiky.map((x) => `<span class="pred-badge purp">第 ${x.inEggs} 颗 (k=${x.k})</span>`).join('')}</p>` : ''}
        </div>`;
    } else if (tab === 'geodes') {
      const ug = D.underground;
      const sg = D.supremeGeodeStones;

      // A. 进行中出征实时透视
      const activeRunsHtml = ug.activeRuns.length
        ? ug.activeRuns.map((run) => {
            const t = run.totals;
            const geoStr = t.geodes.map((n, i) => n > 0 ? `<span class="pred-badge ${i >= 3 ? 'purp' : 'done'}">${['普', '罕', '稀', '传', '至'][i]}晶洞×${n}</span>` : '').join('');
            const plateStr = t.plates.map((p) => `<span class="pred-badge purp">🏛️${esc(p.typeZh)}石板(F${p.floor})</span>`).join('');
            const fossilStr = t.fossils.map((f) => `<span class="pred-badge ${f.shinyActual ? 'shiny' : f.shiny2x ? 'norm' : 'done'}">🦴${esc(f.name)}(F${f.floor})${f.shinyActual ? ' ✨必闪!' : f.shiny2x ? ' (满图鉴闪)' : ''}</span>`).join('');
            const topItems = Object.entries(t.items).sort((a, b) => b[1] - a[1]).slice(0, 10)
              .map(([k, v]) => `<span class="pred-badge done">${esc(k)}×${v}</span>`).join('');
            const hlHtml = run.highlights.length
              ? `<details style="margin-top:6px;"><summary class="small muted" style="cursor:pointer;">查看高价值掉落楼层明细（共 ${run.highlights.length} 层含石板/高阶晶洞/化石/稀有道具）</summary>
                 <div style="margin-top:6px;">${run.highlights.map((h) => `<span class="pred-badge ${h.reached ? 'ok' : 'norm'}">F${h.floor}${h.reached ? '✓' : ''}: ${h.labels.map(esc).join(' / ')}</span>`).join('')}</div></details>`
              : '';
            return `<div class="pred-run-card">
              <div class="pred-run-hd">
                <div><b>槽位 #${run.index} · ${esc(run.themeName)}</b> <span class="muted small">(${run.teamNames.map(esc).join(' / ')})</span></div>
                <div>
                  <span class="pred-badge ${run.done ? 'ok' : 'norm'}">${run.from}F → 当前 ${run.curFloor}F / 最终 ${run.finalFloors}F</span>
                  <span class="pred-badge ${run.done ? 'ok' : 'done'}">${esc(run.remainStr)}${!run.done && run.endTimeStr ? ` (${esc(run.endTimeStr)})` : ''}</span>
                </div>
              </div>
              <div>
                <span class="pred-badge norm">💰 ${t.money.toLocaleString()} ₽</span>
                <span class="pred-badge ok">✨ 活动碎片 ×${t.shards}</span>
                ${geoStr}${plateStr}${fossilStr}
              </div>
              ${topItems ? `<div style="margin-top:4px;">${topItems}</div>` : ''}
              ${hlHtml}
            </div>`;
          }).join('')
        : '<div class="muted small">当前没有正在进行的地下出征。一旦在游戏内派出队伍，此处将 <b>100% 精确透视</b> 整趟出征到达层数、全部收益、石板/晶洞楼层以及每块化石是否必闪！</div>';

      // B. 本地种子未来出征预览
      const localPrev = window.PCPredictor.predictUndergroundLocalRun(raw, state.predUnderTheme, state.predUnderStart, state.predUnderMax);
      const lt = localPrev?.totals;
      const localHtml = `<div class="pred-subcard" style="margin-bottom:12px;">
        <h3>🧭 下一趟地下出征逐层奖励预览（本地种子 under.n = ${ug.runN}）</h3>
        <div class="pred-note" style="margin-bottom:8px;">单机/离线模式下 100% 精确；云端登录时出发瞬间由服务端 <code>underSeed</code> 注入随机盐，<b>出发后上方「进行中出征透视」会立即 100% 精确展示实机整趟掉落！</b></div>
        <div class="pred-controls">
          <label class="small muted">主题：<select id="pred-ug-theme">${ug.themes.map((t) => `<option value="${t.key}" ${t.key === state.predUnderTheme ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
          <label class="small muted">起始层：<select id="pred-ug-start">${[1, 25, 50, 75, 100, 150].map((sf) => `<option value="${sf}" ${sf === state.predUnderStart ? 'selected' : ''}>${sf}F</option>`).join('')}</select></label>
          <label class="small muted">预计打到：<select id="pred-ug-max">${[100, 150, 200, 250, 300, 350, 400, 500].map((mf) => `<option value="${mf}" ${mf === state.predUnderMax ? 'selected' : ''}>${mf}F</option>`).join('')}</select></label>
        </div>
        ${lt ? `<div>
          <span class="pred-badge norm">💰 ${lt.money.toLocaleString()} ₽</span>
          <span class="pred-badge ok">✨ 碎片 ×${lt.shards}</span>
          ${lt.geodes.map((n, i) => n > 0 ? `<span class="pred-badge ${i >= 3 ? 'purp' : 'done'}">${['普', '罕', '稀', '传', '至'][i]}晶洞×${n}</span>` : '').join('')}
          ${lt.plates.map((p) => `<span class="pred-badge purp">🏛️${esc(p.typeZh)}石板(F${p.floor})</span>`).join('')}
          <span class="pred-badge shiny">🦴 化石 ×${lt.fossils.length}</span>
        </div>
        ${localPrev.highlights.length ? `<details style="margin-top:6px;"><summary class="small muted" style="cursor:pointer;">查看高价值楼层（${localPrev.highlights.length} 层）</summary><div style="margin-top:5px;">${localPrev.highlights.slice(0, 40).map((h) => `<span class="pred-badge done">F${h.floor}: ${h.labels.map(esc).join('/')}</span>`).join('')}</div></details>` : ''}` : ''}
      </div>`;

      // C. 至尊晶洞超级石
      const sgHtml = `<div class="pred-subcard" style="margin-bottom:12px;">
        <h3>💎 至尊晶洞 · 3 颗超级石预测（100% 本地精确 · 已开 ${sg.currentOpened} / 库存 ${sg.stock} · 保底干涸 ${sg.dry} · 下抽 ${(sg.nextRate * 100).toFixed(1)}%）</h3>
        <div style="margin-bottom:6px;">${sg.status.map((s) =>
          `<b>${esc(s.name)}</b> ${s.hasNormal ? '<span class="pred-badge norm">普✓</span>' : '<span class="pred-badge done">普✗</span>'}${s.hasShiny ? '<span class="pred-badge shiny">闪✓</span>' : '<span class="pred-badge done">闪✗</span>'}`
        ).join(' &nbsp; ')}</div>
        <div>${sg.upcoming.length
          ? sg.upcoming.map((u) => `<span class="pred-badge ${u.shiny ? 'shiny' : 'norm'}">第 ${u.inTries} 个 → ${u.shiny ? '✨异色' : '普通'}${esc(u.name)}</span>`).join('')
          : '<span class="pred-badge ok">已全部集齐</span>'}</div>
      </div>`;

      // D. 5 档晶洞开奖
      const cards = D.geodes.map((g) => {
        const stockEntries = Object.entries(g.stockCounts || {});
        const stockSum = stockEntries.length
          ? `<div class="small muted" style="margin-bottom:6px;">库存 ${g.stock} 个预计开出：${stockEntries.map(([k, v]) => `${esc(k)}×${v}`).join(' · ')}</div>`
          : '';
        return `<div class="pred-subcard">
          <h3>${esc(g.name)}（已开 ${g.currentOpened} · 库存 ${g.stock}）</h3>
          ${stockSum}
          <div>${g.preview.map((p) => `<span class="pred-badge ${p.upgraded ? 'purp' : p.inStock ? 'ok' : 'done'} ${p.inStock ? 'pred-stock-hi' : ''}">#${p.inTries} ${esc(p.gemLabel)}${p.upgraded ? ' ↑' : ''}</span>`).join('')}</div>
        </div>`;
      }).join('');

      // A2. 最近地下出征历史记录（自动记录最近 30 次）
      window.PCPredictor.recordUndergroundRuns?.(raw, Date.now());
      const ugHistAll = window.PCPredictor.getUndergroundHistory?.(raw) || [];
      const ugHistTheme = state.predUgHistTheme || 'all';
      const ugHistFiltered = ugHistTheme === 'all' ? ugHistAll : ugHistAll.filter((h) => h.themeKey === ugHistTheme);
      const ugHistShown = state.predUgHistAll ? ugHistFiltered : ugHistFiltered.slice(0, 10);
      const itemZh = window.PCPredictor.itemNameZh || ((k) => k);
      const fmtHistTs = (ms) => {
        if (!ms) return '—';
        const d = new Date(ms);
        const p2 = (n) => String(n).padStart(2, '0');
        return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
      };
      const histStatusLabel = (st) => st === 'running' ? '<span class="pred-badge shiny">探索中</span>' : st === 'done' ? '<span class="pred-badge ok">待领取</span>' : st === 'recalled' ? '<span class="pred-badge warn">已召回</span>' : '<span class="pred-badge done">已领取</span>';
      const histSummaryHtml = ugHistShown.length ? (() => {
        const avgF = Math.round(ugHistShown.reduce((s, r) => s + (r.finalFloors || 0), 0) / ugHistShown.length);
        const totM = ugHistShown.reduce((s, r) => s + (r.totals?.money || 0), 0);
        const totS = ugHistShown.reduce((s, r) => s + (r.totals?.shards || 0), 0);
        const gArr = [0, 0, 0, 0, 0];
        let pCnt = 0, fCnt = 0;
        for (const r of ugHistShown) {
          (r.totals?.geodes || []).forEach((n, i) => { if (i < 5) gArr[i] += (n || 0); });
          pCnt += (r.totals?.plates || []).length;
          fCnt += (r.totals?.fossils || []).length;
        }
        const gTxt = gArr.map((n, i) => n > 0 ? `${['普', '罕', '稀', '传', '至'][i]}×${n}` : '').filter(Boolean).join(' ');
        return `<div style="margin-bottom:8px;">
          <span class="pred-badge ok">近 ${ugHistShown.length} 次均层 ${avgF}F</span>
          <span class="pred-badge norm">💰 ${totM.toLocaleString()} ₽</span>
          <span class="pred-badge shiny">✨ 碎片 ×${totS}</span>
          ${gTxt ? `<span class="pred-badge purp">💎 晶洞[${gTxt}]</span>` : ''}
          ${pCnt ? `<span class="pred-badge purp">🏛️ 石板 ×${pCnt}</span>` : ''}
          ${fCnt ? `<span class="pred-badge shiny">🦴 化石 ×${fCnt}</span>` : ''}
        </div>`;
      })() : '';
      const histTableHtml = ugHistShown.length
        ? `<div class="pred-table-wrap"><table class="pred-table"><thead><tr>
            <th># / 时间</th><th>主题 / 状态</th><th>层数 / 耗时</th><th>出征阵容</th><th>实际奖励</th>
          </tr></thead><tbody>${ugHistShown.map((r, i) => {
            const t = r.totals || {};
            const teamStr = (r.team || []).map((m) =>
              `<span class="pred-badge ${m.lent ? 'purp' : m.shiny ? 'shiny' : 'done'}">${m.lent ? '🤝' : ''}${m.shiny ? '✦' : ''}${esc(m.name)}${m.rank ? ` R${m.rank}` : ''}${m.lentName ? `(${esc(m.lentName)})` : ''}</span>`
            ).join('');
            const geoStr = (t.geodes || []).map((n, idx) => n > 0 ? `<span class="pred-badge ${idx >= 3 ? 'purp' : 'done'}">${['普', '罕', '稀', '传', '至'][idx]}×${n}</span>` : '').join('');
            const plateStr = (t.plates || []).map((p) => `<span class="pred-badge purp">🏛️${esc(p.typeZh)}石板(F${p.floor})</span>`).join('');
            const fossilStr = (t.fossils || []).map((f) => `<span class="pred-badge ${f.shinyActual ? 'shiny' : 'done'}">🦴${esc(f.name)}(F${f.floor})${f.shinyActual ? '✨' : ''}</span>`).join('');
            const itemsStr = Object.entries(t.items || {})
              .filter(([k]) => ['rare-candy', 'exp-candy-big', 'exp-candy-xl', 'starf-berry', 'belue-berry', 'enigma-berry'].includes(k) || k.endsWith('-stone'))
              .sort((a, b) => b[1] - a[1]).slice(0, 6)
              .map(([k, v]) => `<span class="pred-badge done">${esc(itemZh(k))}×${v}</span>`).join('');
            return `<tr>
              <td><b>#${i + 1}</b><br><span class="muted small">${esc(fmtHistTs(r.start))}</span></td>
              <td><b>${esc(r.themeName)}</b><br>${histStatusLabel(r.status)}${r.fbPct > 0 ? ` <span class="pred-badge purp">🤝+${r.fbPct}%</span>` : ''}</td>
              <td><b>${r.from}F → ${r.finalFloors}F</b>${r.cleared ? `<br><span class="muted small">+${r.cleared}层${r.durationMin ? ` · ${r.durationMin}分` : ''}</span>` : ''}</td>
              <td>${teamStr}</td>
              <td><span class="pred-badge norm">💰${(t.money || 0).toLocaleString()}₽</span><span class="pred-badge ok">✨碎片×${t.shards || 0}</span>${geoStr}${plateStr}${fossilStr}${itemsStr}</td>
            </tr>`;
          }).join('')}</tbody></table></div>`
        : '<div class="muted small">暂无历史记录——在游戏内每次派出地下队伍后将自动记录最近 30 次层数、阵容与全部奖励。</div>';
      const histCardHtml = `<div class="pred-subcard" style="margin-bottom:12px;">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <h3 style="margin:0;">📜 最近地下出征历史记录（显示 ${ugHistShown.length}/${ugHistFiltered.length} · 最多存 30 次）</h3>
          <div class="pred-controls" style="margin:0;">
            <select id="pred-ug-hist-theme">
              <option value="all" ${ugHistTheme === 'all' ? 'selected' : ''}>全部主题</option>
              ${ug.themes.map((th) => `<option value="${esc(th.key)}" ${ugHistTheme === th.key ? 'selected' : ''}>${esc(th.name)}</option>`).join('')}
            </select>
            ${ugHistFiltered.length > 10 ? `<button class="btn ghost xs" id="btn-ug-hist-toggle">${state.predUgHistAll ? '仅看最近 10 次' : `展开全部 (${ugHistFiltered.length})`}</button>` : ''}
            ${ugHistAll.length > 0 ? '<button class="btn ghost xs" id="btn-ug-hist-clear">清空记录</button>' : ''}
          </div>
        </div>
        ${histSummaryHtml}
        ${histTableHtml}
      </div>`;

      contentEl.innerHTML = `
        <div class="pred-subcard" style="margin-bottom:12px;">
          <h3>⛏️ 进行中地下出征 · 100% 实机逐层奖励透视（含化石必闪联动）</h3>
          ${activeRunsHtml}
        </div>
        ${histCardHtml}
        ${localHtml}
        ${sgHtml}
        <div class="pred-grid2">${cards}</div>`;

      $('#pred-ug-theme')?.addEventListener('change', (ev) => { state.predUnderTheme = ev.target.value; renderPredictView(); });
      $('#pred-ug-start')?.addEventListener('change', (ev) => { state.predUnderStart = Number(ev.target.value) || 1; renderPredictView(); });
      $('#pred-ug-max')?.addEventListener('change', (ev) => { state.predUnderMax = Number(ev.target.value) || 250; renderPredictView(); });
      $('#pred-ug-hist-theme')?.addEventListener('change', (ev) => { state.predUgHistTheme = ev.target.value; renderPredictView(); });
      $('#btn-ug-hist-toggle')?.addEventListener('click', () => { state.predUgHistAll = !state.predUgHistAll; renderPredictView(); });
      $('#btn-ug-hist-clear')?.addEventListener('click', () => {
        if (!confirm('确认清空当前账号的地下出征历史记录？')) return;
        window.PCPredictor.clearUndergroundHistory?.(raw);
        renderPredictView();
      });
    } else if (tab === 'tastes') {
      const allMons = [
        ...(Array.isArray(raw.mons) ? raw.mons : []),
        ...(Array.isArray(raw.pension?.mons) ? raw.pension.mons.map((x) => x?.mon).filter(Boolean) : []),
        ...(Array.isArray(raw.under?.slots) ? raw.under.slots.flatMap((s) => s?.mons || []) : []),
      ];
      const q = (state.predTasteQuery || '').trim().toLowerCase();
      const sorted = allMons
        .filter((mon) => mon && mon.uid && (!q || (DEX[mon.id]?.name || '').toLowerCase().includes(q) || String(mon.id).includes(q)))
        .sort((a, b) => (b.rank || 0) - (a.rank || 0) || (b.shiny ? 1 : 0) - (a.shiny ? 1 : 0) || (b.level || 0) - (a.level || 0));
      const picked = sorted.find((x) => x.uid === state.predTasteUid) || sorted[0] || null;
      const tr = picked ? window.PCPredictor.predictTasteRolls(raw, picked, 12) : null;
      const qBadge = (qual) => qual === 'best' ? '<span class="pred-badge ok">极品推荐</span>' : qual === 'good' ? '<span class="pred-badge shiny">不错</span>' : qual === 'bad' ? '<span class="pred-badge warn">避雷(-主攻)</span>' : '';
      contentEl.innerHTML = `
        <div class="pred-note">
          <b>100% 本地固定值：</b>每只宝可梦喂 <b>彩虹能量方块（mystery-candy）</b> 的口味序列由 <code>fixedRoll("taste", uid:td)</code> 决定，且每次「讨厌的口味」必与上一次不同。在游戏内直接点开任意宝可梦的「口味」界面时也会自动就地显示。
        </div>
        <div class="pred-subcard">
          <h3>🍬 彩虹能量方块随机口味预测（库存：${+(raw.items?.['mystery-candy'] || 0)} 个）</h3>
          <div class="pred-controls">
            <input type="search" id="pred-taste-q" placeholder="搜索宝可梦名称或编号…" value="${esc(state.predTasteQuery || '')}" />
            <select id="pred-taste-sel" style="min-width:220px;">
              ${sorted.slice(0, 120).map((mon) => `<option value="${esc(mon.uid)}" ${picked && mon.uid === picked.uid ? 'selected' : ''}>${mon.shiny ? '✦' : ''}${esc(DEX[mon.id]?.name || '#' + mon.id)} · Lv.${mon.level || 1} R${mon.rank || 0}${mon.td ? ` (已洗${mon.td}次)` : ''}</option>`).join('')}
            </select>
          </div>
          ${tr ? `
            <div style="margin-bottom:8px;">
              <b>${tr.shiny ? '✦' : ''}${esc(tr.name)}</b> <span class="muted small">已洗 ${tr.startTd} 次</span>
              ${tr.current ? ` · 当前：<span class="pred-badge norm">↑${tr.current.ups.map((u) => esc(u.meta.flavor + '(' + u.meta.stat + ')')).join('/')}</span><span class="pred-badge warn">↓${esc(tr.current.dnMeta.flavor + '(' + tr.current.dnMeta.stat + ')')}</span>` : ' · <span class="muted small">尚未揭示口味</span>'}
            </div>
            <div class="pred-table-wrap"><table class="pred-table"><thead><tr>
              <th>第 N 个彩虹方块</th><th>喜欢 (+10% 可升+20%)</th><th>讨厌 (-20%)</th><th>对应性格</th><th>适配评估</th>
            </tr></thead><tbody>${tr.rolls.map((r) => `<tr>
              <td><b>第 ${r.step} 次</b> <span class="muted small">(td=${r.td})</span></td>
              <td><span class="pred-badge" style="background:${r.upMeta.color}24;color:${r.upMeta.color};border:1px solid ${r.upMeta.color}66;">↑ ${esc(r.upMeta.flavor)} · ${esc(r.upMeta.stat)}</span></td>
              <td><span class="pred-badge" style="background:${r.dnMeta.color}1a;color:${r.dnMeta.color};">↓ ${esc(r.dnMeta.flavor)} · ${esc(r.dnMeta.stat)}</span></td>
              <td><b>${esc(r.natureZh)}</b></td>
              <td>${qBadge(r.quality)}</td>
            </tr>`).join('')}</tbody></table></div>
          ` : '<div class="muted small">未找到匹配宝可梦</div>'}
        </div>`;
      $('#pred-taste-q')?.addEventListener('input', (ev) => { state.predTasteQuery = ev.target.value; renderPredictView(); });
      $('#pred-taste-sel')?.addEventListener('change', (ev) => { state.predTasteUid = ev.target.value; renderPredictView(); });
    } else if (tab === 'drops') {
      const rows = D.megaDrops.filter((x) => !onlyMissing || !x.done);
      contentEl.innerHTML = `<div class="pred-table-wrap"><table class="pred-table"><thead><tr>
        <th>超级石</th><th>当前拥有</th><th>已刷 / 干涸</th><th>下抽率 / 条件</th><th>刷取地点</th><th>后续掉落预测（100% 本地精确 · 含保底）</th>
      </tr></thead><tbody>${rows.map((d) => {
        const names = d.gems.map((g) => esc(g.name)).join(' / ');
        const owned = d.gems.map((g) =>
          (g.hasNormal ? '<span class="pred-badge norm">普✓</span>' : '<span class="pred-badge done">普✗</span>') +
          (g.hasShiny ? '<span class="pred-badge shiny">闪✓</span>' : '<span class="pred-badge done">闪✗</span>')
        ).join('<br>');
        const pred = d.done
          ? '<span class="pred-badge ok">已集齐</span>'
          : d.upcoming.map((u) =>
              `<span class="pred-badge ${u.shiny ? 'shiny' : 'norm'}">第 ${u.inTries} 只 → ${u.shiny ? '✨异色' : '普通'}${d.gems.length > 1 ? ' ' + esc(u.name) : ''}</span>`
            ).join('');
        return `<tr><td><b>${names}</b></td><td>${owned}</td><td>${d.currentN} / <span class="muted">${d.dry}</span></td><td>${(d.nextRate * 100).toFixed(1)}% · ${esc(d.when)}</td><td>${esc(d.where)}</td><td>${pred}</td></tr>`;
      }).join('')}</tbody></table></div>`;
    } else if (tab === 'spots') {
      const rows = D.megaSpots.filter((x) => !onlyMissing || !x.done);
      contentEl.innerHTML = `<div class="pred-table-wrap"><table class="pred-table"><thead><tr>
        <th>超级石</th><th>拥有</th><th>已判 / 干涸</th><th>下抽率 / 冷却</th><th>必备队伍 / 条件</th><th>地点</th><th>后续掉落预测（100% 本地精确）</th>
      </tr></thead><tbody>${rows.map((s) => {
        const owned = (s.hasNormal ? '<span class="pred-badge norm">普✓</span>' : '<span class="pred-badge done">普✗</span>') +
                      (s.hasShiny ? '<span class="pred-badge shiny">闪✓</span>' : '<span class="pred-badge done">闪✗</span>');
        const cd = s.battlesLeft > 0 ? `<span class="pred-badge warn">差 ${s.battlesLeft} 场</span>` : '<span class="pred-badge ok">已就绪</span>';
        const waitHtml = s.waiting ? `<span class="pred-badge purp">图里已出待拾(${s.waiting.shiny ? '闪' : '普'})</span>` : '';
        const pred = s.done
          ? '<span class="pred-badge ok">已集齐</span>'
          : waitHtml + s.upcoming.map((u) => `<span class="pred-badge ${u.shiny ? 'shiny' : 'norm'}">第 ${u.inTries} 次 → ${u.shiny ? '✨异色' : '普通'}</span>`).join('');
        return `<tr><td><b>${esc(s.name)}</b></td><td>${owned}</td><td>${s.currentQ} / <span class="muted">${s.dry}</span></td><td>${(s.nextRate * 100).toFixed(1)}% ${cd}</td><td>${esc(s.team)} · ${esc(s.when)}</td><td>${esc(s.where)}</td><td>${pred}</td></tr>`;
      }).join('')}</tbody></table></div>`;
    } else if (tab === 'raids') {
      const rows = D.megaRaids.filter((x) => !onlyMissing || !x.done);
      contentEl.innerHTML = `<div class="pred-table-wrap"><table class="pred-table"><thead><tr>
        <th>超级石</th><th>拥有</th><th>已打</th><th>触发天气 / 地点</th><th>未来 72h 刷新（本地时间）</th><th>后续掉落预测（100% 本地精确）</th>
      </tr></thead><tbody>${rows.map((r) => {
        const owned = (r.hasNormal ? '<span class="pred-badge norm">普✓</span>' : '<span class="pred-badge done">普✗</span>') +
                      (r.hasShiny ? '<span class="pred-badge shiny">闪✓</span>' : '<span class="pred-badge done">闪✗</span>');
        const wins = r.when === '常驻剧情'
          ? '<span class="pred-badge ok">常驻</span>'
          : (r.windows.length
              ? r.windows.map((w) => `<span class="pred-badge ${w.inHours === 0 ? 'warn' : 'done'}">${esc(w.timeStr)}${w.inHours === 0 ? ' 🔥正在刷!' : ''}</span>`).join('')
              : '<span class="pred-badge done">72h内无</span>');
        const pred = r.done
          ? '<span class="pred-badge ok">已集齐</span>'
          : r.upcomingDrops.map((u) => `<span class="pred-badge ${u.shiny ? 'shiny' : 'norm'}">第 ${u.inTries} 场 → ${u.shiny ? '✨异色' : '普通'}</span>`).join('');
        return `<tr><td><b>${esc(r.name)}</b></td><td>${owned}</td><td>${r.currentR}</td><td>${esc(r.when)} · ${esc(r.where)}</td><td>${wins}</td><td>${pred}</td></tr>`;
      }).join('')}</tbody></table></div>`;
    } else if (tab === 'shiny') {
      const w = D.wildHits, f = D.fossilHits;
      contentEl.innerHTML = `<div class="pred-grid2">
        <div class="pred-subcard">
          <h3>✨ 野生遇闪预测（100% 本地精确 · wildN = ${m.wildN.toLocaleString()}）</h3>
          <p><b>基础 1/2048：</b><br>${w.base.map((x) => `<span class="pred-badge shiny">+${x.inTries} 只 (#${x.rollIndex})</span>`).join('')}</p>
          <p><b>满地区图鉴 1/1024：</b><br>${w.dex2x.map((x) => `<span class="pred-badge norm">+${x.inTries} 只 (#${x.rollIndex})</span>`).join('')}</p>
          <p><b>满图鉴 + 闪果×2 (1/512)：</b><br>${w.dex2xBerry2x.map((x) => `<span class="pred-badge ok">+${x.inTries} 只 (#${x.rollIndex})</span>`).join('')}</p>
        </div>
        <div class="pred-subcard">
          <h3>🦴 化石复活闪光预测（100% 本地精确 · fossilN = ${m.fossilN}）</h3>
          <p><b>基础 1/2048：</b><br>${f.base.map((x) => `<span class="pred-badge shiny">第 ${x.inTries} 个 (#${x.rollIndex})</span>`).join('')}</p>
          <p><b>满地区图鉴 1/1024：</b><br>${f.dex2x.map((x) => `<span class="pred-badge norm">第 ${x.inTries} 个 (#${x.rollIndex})</span>`).join('')}</p>
        </div>
      </div>`;
    } else if (tab === 'casino') {
      const c = D.casino;
      const slotRows = c.slots.map((s) => `<tr>
        <td><b>${esc(s.key)}</b> <span class="muted small">(${s.lineCount}线)</span></td>
        <td>${s.curIdx}</td>
        <td>${s.next777 ? `<span class="pred-badge shiny">第 ${s.next777.inSpins} 转 (+${s.next777.totalPay}×)</span>` : '<span class="muted small">120转内无</span>'}</td>
        <td>${s.nextBar ? `<span class="pred-badge purp">第 ${s.nextBar.inSpins} 转 (+${s.nextBar.totalPay}×)</span>` : '<span class="muted small">120转内无</span>'}</td>
        <td>${s.upcomingWins.slice(0, 6).map((w) => `<span class="pred-badge ${w.has7 ? 'shiny' : w.hasBar ? 'purp' : w.isBig ? 'norm' : 'done'}">#${w.inSpins} ${esc(w.summary)}</span>`).join('') || '<span class="muted small">50转内未中</span>'}</td>
      </tr>`).join('');

      const fly = c.pachi.flySummary;
      contentEl.innerHTML = `
        <div class="pred-subcard" style="margin-bottom:12px;">
          <h3>🎰 老虎机各档位未来中奖预测（100% 本地精确 · 前 120 转速览）</h3>
          <div class="pred-table-wrap"><table class="pred-table"><thead><tr>
            <th>倍率×档位</th><th>当前转次</th><th>下个 777 (×220)</th><th>下个 BAR (×66)</th><th>近期中奖明细（前 50 转）</th>
          </tr></thead><tbody>${slotRows}</tbody></table></div>
        </div>
        <div class="pred-grid2" style="margin-bottom:12px;">
          <div class="pred-subcard">
            <h3>🌀 弹珠机神秘孔 · 未来 30 次精准产出（mys = ${c.mys.cur}）</h3>
            <div>${c.mys.list.map((x) => `<span class="pred-badge ${x.isStone ? 'norm' : x.isRare ? 'shiny' : 'done'}">#${x.inHits} ${esc(x.label)}</span>`).join('')}</div>
          </div>
          <div class="pred-subcard">
            <h3>⚪ 弹珠机空中球 &amp; 未来射球落点（shotN = ${c.pachi.shotN}）</h3>
            <p><b>当前滞空球 (${fly.count} 颗) 离线回落预计：</b>
              <span class="pred-badge shiny">🍬糖果大奖×${fly.rare}</span>
              <span class="pred-badge purp">🌀神秘孔×${fly.mys}</span>
              <span class="pred-badge norm">💰金币×${fly.money}</span>
              <span class="pred-badge done">空×${fly.miss}</span>
            </p>
            <p><b>未来 40 颗新射球离线高价值落点：</b><br>
              ${c.pachi.nextHits.map((h) => `<span class="pred-badge ${h.outcome === 'rare' ? 'shiny' : 'purp'}">+${h.inShots}球 ${esc(h.label)}</span>`).join('') || '<span class="muted small">40球内无</span>'}
            </p>
          </div>
        </div>
        <div class="pred-subcard">
          <h3>🪙 推币机天降 · 未来 30 次奖励（每 50 币 1 次 · push.k = ${c.push.k} · 距下次还差 ${c.push.toNext} 币）</h3>
          <div>${c.push.sky.map((x) => `<span class="pred-badge ${x.kind === 'stone' ? 'norm' : x.kind === 'evo' ? 'purp' : 'done'}">#${x.inDrops} ${esc(x.label)}</span>`).join('')}</div>
        </div>`;
    } else if (tab === 'tower') {
      const tw = D.tower;
      const w = D.weather;
      const raidTlHtml = w.raidTimeline.length
        ? `<div class="pred-table-wrap"><table class="pred-table"><thead><tr><th>时间（本地）</th><th>倒计时</th><th>章节 Mega Raid</th><th>天气</th><th>地点</th></tr></thead><tbody>${w.raidTimeline.slice(0, 24).map((x) => `<tr>
            <td><b>${esc(x.timeStr)}</b></td>
            <td><span class="pred-badge ${x.inHours === 0 ? 'warn' : 'done'}">${x.inHours === 0 ? '🔥进行中' : `+${x.inHours}h`}</span></td>
            <td>${esc(x.name)} ${x.done ? '<span class="pred-badge ok">已集齐</span>' : '<span class="pred-badge shiny">未齐</span>'}</td>
            <td>${esc(x.when)}</td>
            <td>${esc(x.where)}</td>
          </tr>`).join('')}</tbody></table></div>`
        : '<div class="muted small">未来 48h 暂无章节 Mega Raid 刷新。</div>';

      const climateHtml = `<div class="pred-table-wrap"><table class="pred-table"><thead><tr>
        <th>时段</th>${w.climate.climates.map((cl) => `<th>${esc(cl.name)}</th>`).join('')}
      </tr></thead><tbody>${w.climate.hours.slice(0, 16).map((hr) => `<tr>
        <td><b>${esc(hr.timeStr)}</b>${hr.inHours === 0 ? ' <span class="pred-badge ok">当前</span>' : ''}</td>
        ${w.climate.climates.map((cl) => {
          const val = hr.byClimate[cl.key];
          return `<td>${val ? `<span class="pred-badge norm">${esc(val.label)}</span>` : '<span class="muted small">晴朗</span>'}</td>`;
        }).join('')}
      </tr>`).join('')}</tbody></table></div>`;

      contentEl.innerHTML = `
        <div class="pred-subcard" style="margin-bottom:12px;">
          <h3>🗼 战斗塔闪光蛋预测（BP: ${tw.bp.toLocaleString()} · 最高 ${tw.topFloor}F · 当前蛋池: ${esc(tw.poolStage)} ${tw.poolSize} 种）</h3>
          <div class="pred-note" style="margin-bottom:8px;">战斗塔闪光蛋在云端模式下由服务端 <code>towerEgg</code> 从当前候选池（${tw.poolSize} 种）抽取，离线/本地模式使用 <code>fixedRoll("tower", w:f)</code>。</div>
          ${tw.pending.length
            ? tw.pending.map((e) => `<span class="pred-badge shiny">蛋#${e.index} (${esc(e.week)} F${e.floor}) → 本地预测: ${esc(e.predName)}</span>`).join('')
            : '<div class="muted small">当前无待领取的战斗塔闪光蛋。</div>'}
        </div>
        <div class="pred-subcard" style="margin-bottom:12px;">
          <h3>⚡ 未来 48h 章节 Mega Raid 刷新时间轴（按时间排序）</h3>
          ${raidTlHtml}
        </div>
        <div class="pred-subcard">
          <h3>🌦️ 未来 16h 通用气候天气预报（按地形类别）</h3>
          ${climateHtml}
        </div>`;
    }
  }

  init();
})();
