// ==UserScript==
// @name         GymIQ
// @namespace    torn-ratio-helper
// @version      5.2.0
// @description  Live Torn gym ratios with always-on Train Next guidance, specialist checks, history, and weekly energy tracking.
// @author       ClasixTV
// @match        https://www.torn.com/gym.php*
// @grant        none
// @license      MIT
// @homepageURL  https://github.com/CLASIX/GymIQ---Torn-Ratio-Helper
// @supportURL   https://github.com/CLASIX/GymIQ---Torn-Ratio-Helper/issues
// @run-at       document-end
// ==/UserScript==

(function () {
  'use strict';

  // GM storage fallback
  // TornPDA doesn't support GM_getValue/GM_setValue so we fall back to
  // localStorage if they're not available
  const store = {
    get: (key, def) => {
      if (typeof GM_getValue === 'function') return GM_getValue(key, def);
      try {
        if (typeof localStorage === 'undefined') return def;
        const v = localStorage.getItem('gymiq_' + key);
        return v !== null ? JSON.parse(v) : def;
      } catch(e) { return def; }
    },
    set: (key, val) => {
      if (typeof GM_setValue === 'function') return GM_setValue(key, val);
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('gymiq_' + key, JSON.stringify(val));
        }
      } catch(e) {}
    },
  };

  const DEFAULT_CUSTOM_MULTS = Object.freeze({
    high: 1.00,
    secondary: 0.80,
    tert1: 0.60,
    tert2: 0.60,
  });
  const ENERGY_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  const ENERGY_EVENT_DEDUPE_MS = 10000;

  // Persistent values are assigned after the validation helpers are defined.
  // Defaults here also make the pure calculation module safe to load in Node.
  let selectedRatio = 'baldr';
  let highStat = 'str';
  let customMults = { ...DEFAULT_CUSTOM_MULTS };
  let history = [];
  let weeklyEnergy = { periodStart: 0, spent: 0, lastTransition: null };
  let theme = 'dark';
  let warMode = false;
  let activeTab = 'overview';

  // Ratio definitions. The built-in targets are the maximum balanced values
  // that sit on both specialist-gym boundaries:
  //   Baldr: 100 / 80 / 72 / 72
  //   Hank:  100 / 80 / 80 / 28
  // Eligibility itself is calculated separately from Torn's 1.25x rules so a
  // user can see whether their real build qualifies even when it is off target.
  const RATIOS = {
    baldr: {
      label: "Baldr's Ratio",
      short: "Baldr's",
      desc:  "High : 80% : 72% : 72%",
      multipliers: { high: 1.00, secondary: 0.80, tert1: 0.72, tert2: 0.72 },
    },
    hank: {
      label: "Hank's Ratio",
      short: "Hank's",
      desc:  "High : 80% : 80% : 28% max",
      multipliers: { high: 1.00, secondary: 0.80, tert1: 0.80, tert2: 0.28 },
    },
    custom: {
      label: "Custom Ratio",
      short: "Custom",
      desc:  "Your own multipliers",
      get multipliers() { return customMults; },
    },
  };

  // Baldr trains the high stat in a single-stat gym and its natural partner in
  // the same-side combination gym. Custom ratios retain this intuitive order.
  const PAIRED_ROLES = {
    str: { high: 'str', secondary: 'spd', tert1: 'def', tert2: 'dex' },
    spd: { high: 'spd', secondary: 'str', tert1: 'def', tert2: 'dex' },
    def: { high: 'def', secondary: 'dex', tert1: 'str', tert2: 'spd' },
    dex: { high: 'dex', secondary: 'def', tert1: 'str', tert2: 'spd' },
  };

  // Hank uses the opposite combination gym: the high stat's natural partner is
  // the dump stat, while the other pair are the two medium stats. Keeping this
  // map separate prevents Baldr's pairing rules from leaking into Hank's build.
  const HANK_ROLES = {
    str: { high: 'str', secondary: 'def', tert1: 'dex', tert2: 'spd' },
    spd: { high: 'spd', secondary: 'def', tert1: 'dex', tert2: 'str' },
    def: { high: 'def', secondary: 'str', tert1: 'spd', tert2: 'dex' },
    dex: { high: 'dex', secondary: 'str', tert1: 'spd', tert2: 'def' },
  };

  const STAT_KEYS    = ['str', 'spd', 'def', 'dex'];
  const STAT_LABELS  = { str: 'Strength', spd: 'Speed', def: 'Defense', dex: 'Dexterity' };
  const STAT_COLORS  = { str: '#f97316', spd: '#22d3ee', def: '#a78bfa', dex: '#4ade80' };
  const OFFENSIVE_STATS = ['str', 'spd'];
  const DEFENSIVE_STATS = ['def', 'dex'];
  const SINGLE_STAT_GYMS = {
    str: 'Gym 3000',
    spd: 'Total Rebound',
    def: 'Mr. Isoyamas',
    dex: 'Elites',
  };

  // Helpers

  /**
   * Returns the stat-to-role mapping for a ratio strategy.
   * Hank deliberately uses a different topology from Baldr/custom because its
   * two medium stats must qualify for the opposite two-stat specialist gym.
   *
   * @param {'baldr'|'hank'|'custom'} ratioKey Active strategy.
   * @param {'str'|'spd'|'def'|'dex'} highStatKey Selected high stat.
   * @returns {{high:string, secondary:string, tert1:string, tert2:string}}
   */
  function getRoles(ratioKey, highStatKey) {
    const roleMap = ratioKey === 'hank' ? HANK_ROLES : PAIRED_ROLES;
    return roleMap[highStatKey] || roleMap.str;
  }

  /**
   * Reports whether all four battle stats are usable for calculations.
   * Zero is accepted for new or intentionally neglected stats.
   *
   * @param {object} stats Candidate stat object.
   * @returns {boolean}
   */
  function hasCompleteStats(stats) {
    return Boolean(stats) && STAT_KEYS.every(key =>
      Number.isFinite(stats[key]) && stats[key] >= 0
    );
  }

  /**
   * Validates custom multipliers loaded from storage or entered by the user.
   * Invalid fields are reset independently so one bad value does not destroy a
   * user's otherwise valid custom configuration.
   */
  function normalizeCustomMultipliers(value) {
    const result = { ...DEFAULT_CUSTOM_MULTS };
    if (!value || typeof value !== 'object') return result;

    for (const key of ['secondary', 'tert1', 'tert2']) {
      if (Number.isFinite(value[key]) && value[key] >= 0 && value[key] <= 1) {
        result[key] = value[key];
      }
    }
    return result;
  }

  /**
   * Sanitizes persisted snapshots and caps loaded history as well as newly
   * written history. Unknown properties are deliberately discarded.
   */
  function normalizeHistory(value) {
    if (!Array.isArray(value)) return [];

    return value
      .filter(entry => entry && Number.isFinite(entry.ts) && entry.ts >= 0 && hasCompleteStats(entry))
      .map(entry => {
        const periodStart = Number.isFinite(entry.periodStart)
          && entry.periodStart >= 0
          && entry.periodStart <= entry.ts
          ? entry.periodStart
          : entry.ts;
        return {
          ts: entry.ts,
          periodStart,
          str: entry.str,
          spd: entry.spd,
          def: entry.def,
          dex: entry.dex,
        };
      })
      .slice(-30);
  }

  /**
   * Returns the UTC timestamp for the most recent Sunday at 18:00 TCT.
   * Torn City Time follows UTC, so the boundary never shifts for daylight time.
   */
  function getEnergyWeekStart(timestamp = Date.now()) {
    if (!Number.isFinite(timestamp) || timestamp < 0) timestamp = Date.now();
    const date = new Date(timestamp);
    let reset = Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate() - date.getUTCDay(),
      18, 0, 0, 0
    );
    if (timestamp < reset) reset -= ENERGY_WEEK_MS;
    return reset;
  }

  function getNextEnergyReset(timestamp = Date.now()) {
    return getEnergyWeekStart(timestamp) + ENERGY_WEEK_MS;
  }

  /**
   * Validates the weekly energy counter and automatically opens a fresh period
   * after the Sunday 18:00 TCT boundary.
   */
  function normalizeWeeklyEnergy(value, now = Date.now()) {
    const periodStart = getEnergyWeekStart(now);
    if (!value || typeof value !== 'object' || value.periodStart !== periodStart) {
      return { periodStart, spent: 0, lastTransition: null };
    }

    const spent = Number.isFinite(value.spent) && value.spent >= 0
      ? Math.floor(value.spent)
      : 0;
    const transition = value.lastTransition;
    const lastTransition = transition
      && Number.isFinite(transition.from) && transition.from >= 0
      && Number.isFinite(transition.to) && transition.to >= 0
      && Number.isFinite(transition.at) && transition.at >= periodStart
      && transition.at <= now
      ? { from: transition.from, to: transition.to, at: transition.at }
      : null;

    return { periodStart, spent, lastTransition };
  }

  /**
   * Applies one observed energy transition. Identical near-simultaneous drops
   * are ignored to prevent two open Torn tabs from counting the same train.
   */
  function applyEnergyTransition(value, from, to, now = Date.now()) {
    const tracker = normalizeWeeklyEnergy(value, now);
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to < 0 || to >= from) {
      return { tracker, added: 0, duplicate: false };
    }

    const previous = tracker.lastTransition;
    const duplicate = Boolean(previous)
      && previous.from === from
      && previous.to === to
      && now >= previous.at
      && now - previous.at <= ENERGY_EVENT_DEDUPE_MS;
    if (duplicate) return { tracker, added: 0, duplicate: true };

    const added = Math.floor(from - to);
    return {
      tracker: {
        periodStart: tracker.periodStart,
        spent: tracker.spent + added,
        lastTransition: { from, to, at: now },
      },
      added,
      duplicate: false,
    };
  }

  function initializePersistentState() {
    const storedRatio = store.get('trh_ratio', 'baldr');
    const storedHighStat = store.get('trh_high', 'str');
    const storedTheme = store.get('trh_theme', 'dark');
    const storedWarMode = store.get('trh_war', false);

    selectedRatio = Object.prototype.hasOwnProperty.call(RATIOS, storedRatio) ? storedRatio : 'baldr';
    highStat = STAT_KEYS.includes(storedHighStat) ? storedHighStat : 'str';
    customMults = normalizeCustomMultipliers(store.get('trh_custom', DEFAULT_CUSTOM_MULTS));
    history = normalizeHistory(store.get('trh_history', []));
    weeklyEnergy = normalizeWeeklyEnergy(store.get('trh_weekly_energy', null));
    theme = ['dark', 'light'].includes(storedTheme) ? storedTheme : 'dark';
    warMode = typeof storedWarMode === 'boolean' ? storedWarMode : false;
  }

  initializePersistentState();

  /**
   * Identifies a one-way dump role. A Hank dump may safely remain below its
   * target ceiling; a custom zero multiplier is treated the same way.
   *
   * @param {string} ratioKey Active strategy.
   * @param {object} roles Role mapping returned by getRoles().
   * @param {string} statKey Stat to inspect.
   * @param {number} target Calculated target for the stat.
   * @returns {boolean}
   */
  function isDumpStat(ratioKey, roles, statKey, target) {
    if (roles.tert2 !== statKey) return false;
    return ratioKey === 'hank' || target === 0;
  }

  function parseStatValue(text) {
    if (!text) return null;
    const cleaned = String(text).replace(/,/g, '').match(/[\d.]+/);
    if (!cleaned) return null;
    const parsed = Number.parseFloat(cleaned[0]);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }

  function fmtNum(n) {
    if (!Number.isFinite(n)) return '???';
    return Math.round(n).toLocaleString();
  }

  function fmtDate(ts) {
    const d = new Date(ts);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function readWhatIfStats(baseStats) {
    const parseWhatIf = (key) => {
      const raw = document.getElementById(`trh-wi-${key}`)?.value;
      if (raw === '' || raw === null || raw === undefined) return baseStats[key] || 0;
      const parsed = Number.parseInt(raw, 10);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : (baseStats[key] || 0);
    };

    return {
      str: parseWhatIf('str'),
      spd: parseWhatIf('spd'),
      def: parseWhatIf('def'),
      dex: parseWhatIf('dex'),
    };
  }

  function readStatsFromPage() {
    const stats = { str: null, spd: null, def: null, dex: null };

    // Torn's gym page structure (class suffixes are randomised):
    // <div class="propertyTitle___XXXX">
    //   <h3 class="title___XXXX">Strength</h3>
    //   <span class="propertyValue___XXXX">2,049.27</span>
    // </div>
    const statNames = { str: 'strength', spd: 'speed', def: 'defense', dex: 'dexterity' };

    const titleBlocks = document.querySelectorAll('[class*="propertyTitle"]');
    for (const block of titleBlocks) {
      const h3 = block.querySelector('h3');
      if (!h3) continue;
      const label = h3.textContent.trim().toLowerCase();
      const valueEl = block.querySelector('[class*="propertyValue"]');
      if (!valueEl) continue;
      const v = parseStatValue(valueEl.textContent);
      if (v === null) continue;
      for (const [key, name] of Object.entries(statNames)) {
        if (label === name) { stats[key] = v; break; }
      }
    }

    // A second structured pass supports layouts where the value is a sibling of
    // the heading rather than nested in a propertyTitle block.
    if (Object.values(stats).some(v => v === null)) {
      for (const h3 of document.querySelectorAll('h3')) {
        const label = h3.textContent.trim().toLowerCase();
        const key = Object.entries(statNames).find(([, name]) => name === label)?.[0];
        if (!key || stats[key] !== null) continue;
        const valueEl = h3.parentElement?.querySelector('[class*="propertyValue"], span');
        const value = parseStatValue(valueEl?.textContent);
        if (value !== null) stats[key] = value;
      }
    }

    // Last-resort text parsing is intentionally conservative. If multiple
    // distinct numbers appear near a stat label, guessing the largest value can
    // silently persist the wrong battle stat, so ambiguous results are rejected.
    if (Object.values(stats).some(v => v === null)) {
      const patterns = {
        str: /\bstrength\b[\s\S]{0,40}?\b([\d,.]+)\b/i,
        spd: /\bspeed\b[\s\S]{0,40}?\b([\d,.]+)\b/i,
        def: /\bdefense\b[\s\S]{0,40}?\b([\d,.]+)\b/i,
        dex: /\bdexterity\b[\s\S]{0,40}?\b([\d,.]+)\b/i,
      };
      const gymArea = document.querySelector('.gym-content, #gym-root, #gymroot, [class*="gymContent"], main');
      const searchText = gymArea?.innerText || '';

      for (const [key, rx] of Object.entries(patterns)) {
        if (stats[key] !== null) continue;
        const candidates = [...searchText.matchAll(new RegExp(rx.source, 'gi'))]
          .map(match => parseStatValue(match[1]))
          .filter(value => value !== null);
        const uniqueCandidates = [...new Set(candidates)];
        if (uniqueCandidates.length === 1) stats[key] = uniqueCandidates[0];
      }
    }

    // Never reject a structured read merely because it is small. Very low dump
    // stats are legitimate—and expected—for some Hank builds.
    return stats;
  }

  /**
   * Calculates preferred target values relative to the configured high stat.
   * Returning null targets for incomplete input prevents missing page data from
   * being presented as real zero-value recommendations.
   *
   * @param {object} stats Current or hypothetical battle stats.
   * @param {'baldr'|'hank'|'custom'} ratioKey Active strategy.
   * @param {'str'|'spd'|'def'|'dex'} highStatKey Selected high stat.
   * @returns {object} Target value keyed by stat.
   */
  function computeTargets(stats, ratioKey, highStatKey) {
    const ratio = RATIOS[ratioKey] || RATIOS.baldr;
    const roles = getRoles(ratioKey, highStatKey);
    const mults = ratio.multipliers;
    const highVal = stats?.[highStatKey];
    const targets = { str: null, spd: null, def: null, dex: null };

    if (!Number.isFinite(highVal) || highVal < 0) return targets;

    for (const [role, statKey] of Object.entries(roles)) {
      const multiplier = mults[role];
      targets[statKey] = Number.isFinite(multiplier) && multiplier >= 0
        ? highVal * multiplier
        : null;
    }
    return targets;
  }

  /**
   * Returns the visual status for a stat relative to its preferred target.
   * Dump targets are ceilings: values below the ceiling remain healthy instead
   * of being penalized for being “under target.”
   */
  function getStatus(actual, target, isDump) {
    if (!Number.isFinite(actual) || actual < 0 || !Number.isFinite(target) || target < 0) {
      return { color: '#64748b', emoji: '-', grade: '-', label: 'N/A' };
    }

    if (isDump) {
      if (target === 0) {
        return actual === 0
          ? { color: '#4ade80', emoji: 'OK', grade: 'A+', label: 'Minimized' }
          : { color: '#f87171', emoji: 'X', grade: 'F', label: 'Above zero target' };
      }
      const pct = actual / target;
      if (pct <= 0.90) return { color: '#4ade80', emoji: 'OK', grade: 'A+', label: 'Safely below max' };
      if (pct <= 1.00) return { color: '#86efac', emoji: 'OK', grade: 'A', label: 'Within max' };
      if (pct <= 1.05) return { color: '#facc15', emoji: '!', grade: 'C', label: 'At risk' };
      if (pct <= 1.15) return { color: '#fb923c', emoji: '~', grade: 'D', label: 'Over max' };
      return { color: '#f87171', emoji: 'X', grade: 'F', label: 'Far over max' };
    }

    if (target === 0) {
      return actual === 0
        ? { color: '#4ade80', emoji: 'OK', grade: 'A+', label: 'Perfect' }
        : { color: '#f87171', emoji: 'X', grade: 'F', label: 'Above target' };
    }

    const pct = actual / target;
    if (pct >= 0.98 && pct <= 1.05) return { color: '#4ade80', emoji: 'OK', grade: 'A+', label: 'Perfect' };
    if (pct >= 0.95 && pct < 0.98)  return { color: '#86efac', emoji: 'OK', grade: 'A',  label: 'On target' };
    if (pct >= 0.90 && pct < 0.95)  return { color: '#bef264', emoji: '!', grade: 'B',  label: 'Close' };
    if (pct >= 0.85 && pct < 0.90)  return { color: '#facc15', emoji: '!', grade: 'C',  label: 'Low' };
    if (pct >= 0.70 && pct < 0.85)  return { color: '#fb923c', emoji: '~', grade: 'D',  label: 'Far off' };
    if (pct < 0.70)                  return { color: '#f87171', emoji: 'X', grade: 'F',  label: 'Very far off' };
    if (pct > 1.05 && pct <= 1.15)  return { color: '#fb923c', emoji: '~', grade: 'B',  label: 'Slightly over' };
    return { color: '#f87171', emoji: 'X', grade: 'D', label: 'Way over' };
  }

  /**
   * Produces a symmetric ratio-health score. Normal stats lose score when they
   * are either below or above target; dump stats only lose score above their
   * ceiling. This keeps the headline grade consistent with row-level statuses.
   */
  function overallGrade(stats, targets, roles, ratioKey) {
    if (!hasCompleteStats(stats) || !STAT_KEYS.every(key => Number.isFinite(targets[key]) && targets[key] >= 0)) {
      return { score: null, letter: '-' };
    }

    let totalCloseness = 0;
    for (const key of STAT_KEYS) {
      const actual = stats[key];
      const target = targets[key];
      const isDump = isDumpStat(ratioKey, roles, key, target);
      let closeness;

      if (target === 0) {
        closeness = actual === 0 ? 1 : 0;
      } else if (isDump && actual <= target) {
        closeness = 1;
      } else {
        closeness = Math.min(actual, target) / Math.max(actual, target);
      }
      totalCloseness += closeness;
    }

    const score = Math.round((totalCloseness / STAT_KEYS.length) * 100);
    const letter = score >= 98 ? 'A+' : score >= 93 ? 'A' : score >= 88 ? 'B+' : score >= 83 ? 'B'
                 : score >= 78 ? 'C+' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'F';
    return { score, letter };
  }

  /**
   * Evaluates the two specialist-gym requirements behind Baldr or Hank using
   * Torn's published 1.25x rules. These checks describe eligibility, while the
   * target multipliers describe the preferred balanced point.
   *
   * @returns {{available:boolean, eligible:boolean, checks:Array<object>}}
   */
  function computeGymEligibility(stats, ratioKey, highStatKey) {
    if (!hasCompleteStats(stats) || !['baldr', 'hank'].includes(ratioKey)) {
      return { available: false, eligible: false, checks: [] };
    }

    const total = STAT_KEYS.reduce((sum, key) => sum + stats[key], 0);
    if (total <= 0) return { available: false, eligible: false, checks: [] };

    const otherStats = STAT_KEYS.filter(key => key !== highStatKey);
    const secondHighest = Math.max(...otherStats.map(key => stats[key]));
    const singleActual = stats[highStatKey];
    const singleRequired = secondHighest * 1.25;

    const highIsOffensive = OFFENSIVE_STATS.includes(highStatKey);
    const highSide = highIsOffensive ? OFFENSIVE_STATS : DEFENSIVE_STATS;
    const oppositeSide = highIsOffensive ? DEFENSIVE_STATS : OFFENSIVE_STATS;
    const comboPrimary = ratioKey === 'hank' ? oppositeSide : highSide;
    const comboSecondary = ratioKey === 'hank' ? highSide : oppositeSide;
    const comboActual = comboPrimary.reduce((sum, key) => sum + stats[key], 0);
    const comboRequired = comboSecondary.reduce((sum, key) => sum + stats[key], 0) * 1.25;
    const comboGym = comboPrimary === OFFENSIVE_STATS ? 'Frontline Fitness' : 'Balboas Gym';

    const makeCheck = (id, gym, actual, required, qualifyingStats) => ({
      id,
      gym,
      actual,
      required,
      margin: actual - required,
      eligible: actual >= required,
      qualifyingStats: [...qualifyingStats],
    });

    const checks = [
      makeCheck('single', SINGLE_STAT_GYMS[highStatKey], singleActual, singleRequired, [highStatKey]),
      makeCheck('combo', comboGym, comboActual, comboRequired, comboPrimary),
    ];

    return {
      available: true,
      eligible: checks.every(check => check.eligible),
      checks,
    };
  }

  /**
   * Chooses one actionable stat whenever all four stats are available.
   * Access restoration and material deficits retain priority. Once a build is
   * balanced, the recommendation starts the next ratio-maintenance cycle rather
   * than disappearing: Baldr/custom advance the high stat, while Hank builds a
   * medium-stat buffer before increasing the high stat.
   */
  function getTrainingRecommendation(stats, ratioKey, highStatKey, useWarWeights = false) {
    if (!hasCompleteStats(stats)) return null;

    const ratio = RATIOS[ratioKey] || RATIOS.baldr;
    const roles = getRoles(ratioKey, highStatKey);
    const targets = computeTargets(stats, ratioKey, highStatKey);
    const warWeights = { str: 1, spd: 1, def: 1.5, dex: 1.5 };
    let bestDeficit = null;

    // Restore the two-stat gym first when a build is outside its requirements.
    // This ordering is especially important for Hank: training the high stat
    // while the opposite combination gym is closed makes that deficit worse.
    const eligibility = computeGymEligibility(stats, ratioKey, highStatKey);
    if (eligibility.available) {
      const failedCombo = eligibility.checks.find(check => check.id === 'combo' && !check.eligible);
      if (failedCombo) {
        const underTarget = failedCombo.qualifyingStats.filter(key =>
          Number.isFinite(targets[key]) && targets[key] > 0 && stats[key] < targets[key] * 0.98
        );
        const candidates = underTarget.length > 0 ? underTarget : failedCombo.qualifyingStats;
        const candidate = underTarget.length === 0 && candidates.includes(highStatKey)
          ? highStatKey
          : candidates.reduce((lowest, key) => {
              const target = targets[key] || 1;
              return stats[key] / target < stats[lowest] / (targets[lowest] || 1) ? key : lowest;
            });
        return {
          stat: candidate,
          needed: Math.abs(failedCombo.margin),
          severity: Math.abs(failedCombo.margin) / Math.max(failedCombo.required, 1),
          reason: 'restore-gym-access',
          gym: failedCombo.gym,
        };
      }

      const failedSingle = eligibility.checks.find(check => check.id === 'single' && !check.eligible);
      if (failedSingle) {
        return {
          stat: highStatKey,
          needed: Math.abs(failedSingle.margin),
          severity: Math.abs(failedSingle.margin) / Math.max(failedSingle.required, 1),
          reason: 'restore-gym-access',
          gym: failedSingle.gym,
        };
      }
    }

    for (const [role, statKey] of Object.entries(roles)) {
      if (role === 'high' || isDumpStat(ratioKey, roles, statKey, targets[statKey])) continue;
      const target = targets[statKey];
      const actual = stats[statKey];
      if (!Number.isFinite(target) || target <= 0 || actual >= target * 0.98) continue;

      const needed = target - actual;
      const severity = (needed / target) * (useWarWeights ? warWeights[statKey] : 1);
      if (!bestDeficit || severity > bestDeficit.severity) {
        bestDeficit = { stat: statKey, needed, severity, reason: 'below-target' };
      }
    }

    if (bestDeficit) return bestDeficit;

    const currentHigh = stats[highStatKey];
    let requiredHigh = currentHigh;
    for (const [role, statKey] of Object.entries(roles)) {
      if (role === 'high') continue;
      const multiplier = ratio.multipliers[role];
      if (!Number.isFinite(multiplier) || multiplier <= 0) continue;
      const dump = isDumpStat(ratioKey, roles, statKey, targets[statKey]);
      const upperTolerance = dump ? 1 : 1.05;
      requiredHigh = Math.max(requiredHigh, stats[statKey] / (multiplier * upperTolerance));
    }

    if (requiredHigh > currentHigh * 1.001) {
      if (ratioKey === 'hank') {
        let preparation = null;
        for (const role of ['secondary', 'tert1']) {
          const statKey = roles[role];
          const futureTarget = requiredHigh * ratio.multipliers[role];
          if (stats[statKey] >= futureTarget * 0.98) continue;
          const needed = futureTarget - stats[statKey];
          const severity = (needed / futureTarget) * (useWarWeights ? warWeights[statKey] : 1);
          if (!preparation || severity > preparation.severity) {
            preparation = { stat: statKey, needed, severity, reason: 'prepare-hank-rebalance' };
          }
        }
        if (preparation) return preparation;
      }

      return {
        stat: highStatKey,
        needed: requiredHigh - currentHigh,
        severity: (requiredHigh - currentHigh) / Math.max(currentHigh, 1),
        reason: 'rebalance-overage',
      };
    }

    // The broad 2% deficit tolerance above prevents noisy recommendations while
    // a build is healthy. Before starting a new cycle, however, use any real
    // remaining gap large enough to display as at least one whole stat point.
    let fineTune = null;
    let exactRequiredHigh = currentHigh;
    for (const [role, statKey] of Object.entries(roles)) {
      if (role === 'high' || isDumpStat(ratioKey, roles, statKey, targets[statKey])) continue;
      const target = targets[statKey];
      const actual = stats[statKey];
      const multiplier = ratio.multipliers[role];
      if (!Number.isFinite(target) || target <= 0 || !Number.isFinite(multiplier) || multiplier <= 0) continue;

      const needed = target - actual;
      if (needed >= 0.5) {
        const severity = (needed / target) * (useWarWeights ? warWeights[statKey] : 1);
        if (!fineTune || severity > fineTune.severity) {
          fineTune = { stat: statKey, needed, severity, reason: 'fine-tune-target' };
        }
      }
      if (actual > target) exactRequiredHigh = Math.max(exactRequiredHigh, actual / multiplier);
    }
    if (fineTune) return fineTune;

    if (exactRequiredHigh - currentHigh >= 0.5) {
      return {
        stat: highStatKey,
        needed: exactRequiredHigh - currentHigh,
        severity: (exactRequiredHigh - currentHigh) / Math.max(currentHigh, 1),
        reason: 'fine-tune-overage',
      };
    }

    if (ratioKey === 'hank') {
      const mediumRoles = ['secondary', 'tert1'];
      const nextRole = mediumRoles.reduce((bestRole, role) => {
        const statKey = roles[role];
        const bestStatKey = roles[bestRole];
        const target = targets[statKey] || 1;
        const bestTarget = targets[bestStatKey] || 1;
        const score = (stats[statKey] / target) / (useWarWeights ? warWeights[statKey] : 1);
        const bestScore = (stats[bestStatKey] / bestTarget) / (useWarWeights ? warWeights[bestStatKey] : 1);
        return score < bestScore ? role : bestRole;
      });
      return {
        stat: roles[nextRole],
        needed: null,
        severity: 0,
        reason: 'maintain-hank-cycle',
      };
    }

    return {
      stat: highStatKey,
      needed: null,
      severity: 0,
      reason: 'maintain-ratio-cycle',
    };
  }

  /**
   * Returns updated snapshot history without mutating the caller's array.
   * Entries inside one fixed one-hour period replace that period's latest
   * snapshot while preserving periodStart. Unlike the old sliding timestamp,
   * continuous training can therefore create a new bucket after one hour.
   */
  function updateHistory(entries, stats, now = Date.now()) {
    const next = normalizeHistory(entries);
    if (!hasCompleteStats(stats) || !Number.isFinite(now) || now < 0) return next;

    const lastEntry = next[next.length - 1];
    if (lastEntry && STAT_KEYS.every(key => lastEntry[key] === stats[key])) {
      return next;
    }

    const snapshot = {
      ts: now,
      periodStart: now,
      str: stats.str,
      spd: stats.spd,
      def: stats.def,
      dex: stats.dex,
    };

    if (lastEntry && now >= lastEntry.periodStart && now - lastEntry.periodStart < 3600000) {
      snapshot.periodStart = lastEntry.periodStart;
      next[next.length - 1] = snapshot;
    } else {
      next.push(snapshot);
    }

    return next.slice(-30);
  }

  function recordHistory(stats) {
    if (!hasCompleteStats(stats)) return;
    history = updateHistory(history, stats);
    store.set('trh_history', history);
  }

  function getWeeklyEnergySnapshot(now = Date.now()) {
    const normalized = normalizeWeeklyEnergy(weeklyEnergy, now);
    if (normalized.periodStart !== weeklyEnergy.periodStart) {
      weeklyEnergy = normalized;
      store.set('trh_weekly_energy', weeklyEnergy);
    }
    return { ...weeklyEnergy };
  }

  function recordWeeklyEnergyTransition(from, to, now = Date.now()) {
    // Re-read shared storage to reduce duplicate counts across multiple tabs.
    const latest = store.get('trh_weekly_energy', weeklyEnergy);
    const result = applyEnergyTransition(latest, from, to, now);
    weeklyEnergy = result.tracker;
    store.set('trh_weekly_energy', weeklyEnergy);
    return result;
  }

  function resetWeeklyEnergy(now = Date.now()) {
    weeklyEnergy = {
      periodStart: getEnergyWeekStart(now),
      spent: 0,
      lastTransition: null,
    };
    store.set('trh_weekly_energy', weeklyEnergy);
  }

  function fmtTornDateTime(timestamp) {
    if (!Number.isFinite(timestamp)) return 'Unknown';
    return new Date(timestamp).toLocaleString(undefined, {
      timeZone: 'UTC',
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }) + ' TCT';
  }

  // CSS
  const CSS = `
    #trh-root * { box-sizing: border-box; }
    #trh-root {
      --trh-muted: #93aabd;
      --trh-subtle: #7897b1;
      --trh-secondary-text: #b6cadb;
      --trh-strong-text: #edf6fc;
      --trh-surface-soft: #0d1b2b;
      --trh-border-strong: #29425c;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;
      font-size: 13px;
      line-height: 1.45;
      background: #080c14;
      border: 1px solid #1a2535;
      border-top: 3px solid #00c4ff;
      border-radius: 10px;
      padding: 0;
      margin: 14px 0;
      max-width: 680px;
      box-shadow: 0 0 30px rgba(0,196,255,0.08), 0 4px 20px rgba(0,0,0,0.6);
      color: #d8e6f1;
      overflow: visible;
    }
    #trh-header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 14px;
      background: #0b1220;
      border-bottom: 1px solid #1a2535;
      border-radius: 8px 8px 0 0;
      overflow: hidden;
    }
    #trh-title { font-size: 14px; font-weight: 750; color: #43d3ff; letter-spacing: 1.6px; text-transform: uppercase; }
    #trh-tabs { display: flex; gap: 1px; background: #0b1220; border-bottom: 1px solid #1a2535; padding-left: 10px; overflow-x: auto; scrollbar-width: none; }
    #trh-tabs::-webkit-scrollbar { display: none; }
    .trh-tab {
      flex: 0 0 auto; min-height: 40px; padding: 9px 14px; font-size: 11px; font-family: inherit;
      font-weight: 700; text-align: center; cursor: pointer; color: var(--trh-muted); background: #080c14;
      border: none; text-transform: uppercase; letter-spacing: .8px;
      transition: all 0.15s; border-bottom: 2px solid transparent; white-space: nowrap;
    }
    .trh-tab:hover { color: #cae4f5; background: #0d1826; }
    .trh-tab:focus-visible { color: #43d3ff; outline: 2px solid #00c4ff; outline-offset: -2px; }
    .trh-tab.active { color: #43d3ff; border-bottom: 2px solid #00c4ff; background: #0a1520; }
    #trh-body { padding: 16px; }
    .trh-section { margin-bottom: 16px; }
    .trh-label { font-size: 11px; font-weight: 700; color: var(--trh-subtle); letter-spacing: 1.35px; text-transform: uppercase; margin-bottom: 7px; }
    .trh-stat-row { margin-bottom: 10px; }
    .trh-stat-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px; }
    .trh-stat-name { font-size: 12px; font-weight: 700; letter-spacing: 1px; }
    .trh-stat-nums { font-size: 12px; color: var(--trh-muted); }
    .trh-stat-nums span { color: var(--trh-secondary-text); }
    .trh-bar-bg { height: 6px; background: #0d1826; border-radius: 3px; overflow: hidden; }
    .trh-bar-fill { height: 100%; border-radius: 3px; transition: width 0.4s ease; }
    .trh-stat-status { font-size: 10px; margin-top: 3px; }
    .trh-grade { font-size: 28px; font-weight: 900; line-height: 1; font-family: 'Courier New', monospace; }
    .trh-score-row { display: flex; align-items: center; gap: 14px; }
    .trh-score-detail { font-size: 12px; color: var(--trh-muted); }
    .trh-score-detail strong { color: var(--trh-secondary-text); }
    .trh-rec-box {
      background: #0a1828; border: 1px solid #1a3050; border-left: 3px solid #00c4ff;
      border-radius: 4px; padding: 10px 12px; font-size: 12px;
    }
    .trh-rec-box .trh-rec-stat { font-size: 15px; font-weight: 700; margin-bottom: 4px; }
    .trh-ctrl-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 10px; }
    .trh-btn {
      background: #0d1826; border: 1px solid var(--trh-border-strong); color: var(--trh-secondary-text);
      border-radius: 5px; min-height: 34px; padding: 6px 11px; font-size: 11px; cursor: pointer;
      font-family: inherit; font-weight: 700; letter-spacing: .7px;
      transition: all 0.15s; text-transform: uppercase; white-space: nowrap;
    }
    .trh-btn:hover, .trh-btn:focus-visible { background: #1a2e48; border-color: #00c4ff; color: #43d3ff; outline: none; }
    .trh-btn.active { background: #002a40; border-color: #00c4ff; color: #43d3ff; }
    .trh-energy-card {
      display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center;
      background: linear-gradient(135deg, #0a1d2d, #0d1724); border: 1px solid var(--trh-border-strong);
      border-left: 3px solid #38d9a9; border-radius: 6px; padding: 12px 14px;
    }
    .trh-energy-value { color: #70f0c5; font-size: 25px; font-weight: 800; line-height: 1; }
    .trh-energy-unit { color: var(--trh-muted); font-size: 11px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; }
    .trh-energy-meta { margin-top: 5px; color: var(--trh-muted); font-size: 11px; }
    .trh-overview .trh-section { margin-bottom: 10px; }
    .trh-overview > .trh-divider { margin: 9px 0; }
    .trh-overview .trh-stat-row { margin-bottom: 7px; }
    .trh-overview .trh-rec-box { padding: 8px 10px; }
    .trh-overview-metrics {
      display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, .8fr) minmax(0, 1.15fr);
      gap: 14px; align-items: center;
    }
    .trh-overview-energy { border-left: 1px solid var(--trh-border-strong); padding-left: 14px; }
    .trh-overview-energy .trh-energy-value { font-size: 21px; }
    .trh-overview-note { color: var(--trh-muted); font-size: 11px; line-height: 1.35; margin-bottom: 6px; }
    .trh-overview-scope { color: var(--trh-muted); font-size: 10px; line-height: 1.35; margin-top: 7px; }
    .trh-note {
      color: var(--trh-secondary-text); background: var(--trh-surface-soft); border: 1px solid var(--trh-border-strong);
      border-radius: 5px; padding: 9px 10px; font-size: 12px; line-height: 1.5;
    }
    .trh-info-card { background: var(--trh-surface-soft); border: 1px solid var(--trh-border-strong); border-radius: 6px; padding: 11px 12px; margin-bottom: 10px; }
    .trh-info-card strong { color: var(--trh-strong-text); }
    .trh-info-card p { color: var(--trh-secondary-text); margin: 5px 0 0; font-size: 12px; line-height: 1.55; }
    .trh-settings-row {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      background: var(--trh-surface-soft); border: 1px solid var(--trh-border-strong); border-radius: 6px;
      padding: 10px 12px; margin-bottom: 8px;
    }
    .trh-settings-copy { min-width: 0; color: var(--trh-secondary-text); font-size: 12px; line-height: 1.45; }
    .trh-settings-copy strong { display: block; color: var(--trh-strong-text); margin-bottom: 2px; }
    @media (max-width: 480px) {
      #trh-body { padding: 13px; }
      .trh-ctrl-row { flex-direction: column; align-items: stretch; }
      .trh-btn { text-align: center; width: 100%; }
      .trh-whatif-grid, .trh-custom-grid { grid-template-columns: 1fr; }
      .trh-energy-card { grid-template-columns: 1fr; }
      .trh-overview-metrics { grid-template-columns: 1fr 1fr; gap: 10px 12px; }
      .trh-overview-energy {
        grid-column: 1 / -1; border-left: none; border-top: 1px solid var(--trh-border-strong);
        padding: 8px 0 0;
      }
      .trh-settings-row { align-items: stretch; flex-direction: column; }
    }
    .trh-select {
      background: #0d1826; border: 1px solid var(--trh-border-strong); color: var(--trh-secondary-text);
      border-radius: 4px; padding: 6px 8px; font-size: 12px; cursor: pointer;
      font-family: inherit;
    }
    .trh-whatif-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .trh-whatif-field { display: flex; flex-direction: column; gap: 3px; }
    .trh-whatif-field label { font-size: 10px; color: var(--trh-subtle); letter-spacing: 1px; text-transform: uppercase; }
    .trh-whatif-field input {
      background: #0d1826; border: 1px solid #1a3050; color: #c8d8e8;
      border-radius: 4px; padding: 6px 8px; font-size: 12px; width: 100%;
      font-family: 'Courier New', monospace;
    }
    .trh-whatif-field input:focus { outline: none; border-color: #00c4ff; }
    .trh-history-row { display: flex; gap: 6px; align-items: center; font-size: 11px; padding: 5px 0; border-bottom: 1px solid #0d1826; }
    .trh-history-date { color: var(--trh-subtle); width: 60px; flex-shrink: 0; }
    .trh-history-stat { flex: 1; text-align: right; }
    .trh-history-delta { font-size: 10px; }
    .trh-custom-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .trh-custom-field { display: flex; flex-direction: column; gap: 3px; }
    .trh-custom-field label { font-size: 10px; color: var(--trh-subtle); letter-spacing: 1px; text-transform: uppercase; }
    .trh-custom-field input {
      background: #0d1826; border: 1px solid #1a3050; color: #c8d8e8;
      border-radius: 4px; padding: 6px 8px; font-size: 12px; width: 100%;
      font-family: 'Courier New', monospace;
    }
    .trh-custom-field input:focus { outline: none; border-color: #00c4ff; }
    .trh-tbs { font-size: 22px; font-weight: 700; color: #00c4ff; letter-spacing: -1px; }
    .trh-tbs-label { font-size: 10px; color: var(--trh-subtle); letter-spacing: 1.2px; text-transform: uppercase; margin-top: 2px; }
    .trh-divider { border: none; border-top: 1px solid #1a2c3e; margin: 14px 0; }
    .trh-warn { font-size: 12px; color: #fde047; padding: 8px 10px; background: #1a1400; border-radius: 4px; margin-bottom: 10px; }
    .trh-no-history { font-size: 12px; color: var(--trh-subtle); text-align: center; padding: 20px; }
    .trh-war-badge {
      font-size: 10px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase;
      padding: 2px 7px; border-radius: 3px; background: #4a0a0a; color: #f87171;
      border: 1px solid #7a1a1a; animation: trh-pulse 2s infinite;
    }
    @keyframes trh-pulse { 0%,100%{opacity:1} 50%{opacity:0.6} }
    .trh-drift-alert {
      font-size: 11px; color: #fb923c; padding: 6px 10px;
      background: #1a0e00; border-radius: 4px; margin-bottom: 10px;
      border: 1px solid #4a2800;
    }
    .trh-export-box {
      background: #0a1828; border: 1px solid #1a3050; border-radius: 4px;
      padding: 10px; font-size: 11px; color: var(--trh-muted); font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      white-space: pre; overflow-x: auto; margin-top: 8px; line-height: 1.6;
    }
    #trh-root.trh-light {
      --trh-muted: #526b82;
      --trh-subtle: #48657f;
      --trh-secondary-text: #334e68;
      --trh-strong-text: #102a43;
      --trh-surface-soft: #f1f5f9;
      --trh-border-strong: #cbd5e1;
      background: #f8fafc; border-color: #d4dee8; border-top-color: #0284c7;
      box-shadow: 0 2px 12px rgba(0,0,0,0.1); color: #1e3a5f;
    }
    #trh-root.trh-light #trh-header { background: #f1f5f9; border-bottom-color: #e2e8f0; }
    #trh-root.trh-light #trh-title { color: #0284c7; }
    #trh-root.trh-light #trh-tabs { background: #f1f5f9; border-bottom-color: #e2e8f0; }
    #trh-root.trh-light .trh-tab { color: var(--trh-muted); background: #f8fafc; }
    #trh-root.trh-light .trh-tab:hover { color: #0369a1; background: #e0f2fe; }
    #trh-root.trh-light .trh-tab.active { color: #0369a1; border-bottom-color: #0284c7; background: #e0f2fe; }
    #trh-root.trh-light .trh-label { color: var(--trh-subtle); }
    #trh-root.trh-light .trh-divider { border-top-color: #e2e8f0; }
    #trh-root.trh-light .trh-btn { background: #f1f5f9; border-color: #e2e8f0; color: #334155; }
    #trh-root.trh-light .trh-btn:hover { background: #e0f2fe; border-color: #0284c7; color: #0284c7; }
    #trh-root.trh-light .trh-btn.active { background: #bae6fd; border-color: #0284c7; color: #0284c7; }
    #trh-root.trh-light .trh-bar-bg { background: #e2e8f0; }
    #trh-root.trh-light .trh-rec-box { background: #f0f9ff; border-color: #bae6fd; }
    #trh-root.trh-light .trh-score-detail { color: #64748b; }
    #trh-root.trh-light .trh-score-detail strong { color: #1e3a5f; }
    #trh-root.trh-light .trh-stat-nums { color: #64748b; }
    #trh-root.trh-light .trh-export-box { background: #f1f5f9; border-color: #e2e8f0; color: #64748b; }
    #trh-root.trh-light .trh-tbs { color: #0284c7; }
    #trh-root.trh-light .trh-no-history { color: var(--trh-subtle); }
    #trh-root.trh-light .trh-warn { background: #fefce8; color: #854d0e; }
    #trh-root.trh-light .trh-drift-alert { background: #fff7ed; color: #c2410c; border-color: #fed7aa; }
    #trh-root.trh-light .trh-history-date { color: var(--trh-subtle); }
    #trh-root.trh-light .trh-history-row { border-bottom-color: #e2e8f0; }
    #trh-root.trh-light .trh-energy-card { background: linear-gradient(135deg, #ecfdf5, #f1f5f9); }
    #trh-root.trh-light .trh-energy-value { color: #047857; }
    #trh-root.trh-light .trh-custom-field input,
    #trh-root.trh-light .trh-whatif-field input {
      background: #f1f5f9; border-color: #e2e8f0; color: #1e3a5f;
    }
    #trh-root.trh-light .trh-custom-field input:focus,
    #trh-root.trh-light .trh-whatif-field input:focus { border-color: #0284c7; }
  `;

  // Feature helpers

  function getDriftWarnings(stats, targets, roles) {
    if (history.length < 2) return [];
    const prev = history[history.length - 2];
    const prevTargets = computeTargets(prev, selectedRatio, highStat);
    const warnings = [];
    for (const [key] of Object.entries(STAT_LABELS)) {
      const isDump = isDumpStat(selectedRatio, roles, key, targets[key]);
      if (isDump || !targets[key] || !prevTargets[key]) continue;
      const currPct = (stats[key] || 0) / targets[key];
      const prevPct = (prev[key] || 0) / prevTargets[key];
      if (prevPct >= 0.90 && currPct < prevPct - 0.05) {
        warnings.push({ key, currPct, prevPct });
      }
    }
    return warnings;
  }

  function buildExportText(stats, targets, roles) {
    const tbs = hasCompleteStats(stats)
      ? Object.values(stats).reduce((sum, value) => sum + value, 0)
      : null;
    const grade = overallGrade(stats, targets, roles, selectedRatio);
    const pad = (s, n) => String(s).padEnd(n);
    return [
      `=== GymIQ Export ===`,
      `Date:   ${new Date().toLocaleString()}`,
      `Ratio:  ${RATIOS[selectedRatio].label} | High: ${STAT_LABELS[highStat]}`,
      `Health: ${grade.score === null ? 'N/A' : `${grade.letter} (${grade.score}%)`} | TBS: ${fmtNum(tbs)}`,
      ``,
      `${pad('STAT',12)} ${pad('CURRENT',12)} ${pad('TARGET',12)} STATUS`,
      ...Object.entries(STAT_LABELS).map(([key, label]) => {
        const actual = stats[key];
        const target = targets[key];
        const isDump = isDumpStat(selectedRatio, roles, key, target);
        const status = getStatus(actual, target, isDump);
        const targetText = isDump ? `max ${fmtNum(target)}` : fmtNum(target);
        return `${pad(label,12)} ${pad(fmtNum(actual),12)} ${pad(targetText,12)} ${status.label}`;
      }),
    ].join('\n');
  }

  // Render tabs

  function renderOverview(stats, targets, roles) {
    const rec = getTrainingRecommendation(stats, selectedRatio, highStat, warMode);
    const grade = overallGrade(stats, targets, roles, selectedRatio);
    const gymEligibility = computeGymEligibility(stats, selectedRatio, highStat);
    const tbs = hasCompleteStats(stats) ? Object.values(stats).reduce((a, v) => a + v, 0) : null;
    const energyTracker = getWeeklyEnergySnapshot();
    const allFound = hasCompleteStats(stats);
    const driftWarnings = allFound ? getDriftWarnings(stats, targets, roles) : [];
    const gradeColor = grade.score === null ? '#64748b'
                     : grade.score >= 90 ? '#4ade80'
                     : grade.score >= 75 ? '#facc15'
                     : '#f87171';

    const statRows = Object.entries(STAT_LABELS).map(([key, label]) => {
      const actual  = stats[key];
      const target  = targets[key];
      const isDump  = isDumpStat(selectedRatio, roles, key, target);
      const isHigh  = roles.high === key;
      const is2nd   = roles.secondary === key;
      const is3rd   = roles.tert1 === key;
      const status  = getStatus(actual, target, isDump);
      const pct = Number.isFinite(actual) && Number.isFinite(target) && target > 0
        ? Math.min((actual / target) * 100, 115)
        : 0;
      const diff = Number.isFinite(actual) && Number.isFinite(target)
        ? Math.round(target - actual)
        : null;
      const diffStr = diff === null ? '<span style="color:#64748b">unavailable</span>'
                    : isDump && diff >= 0 ? `<span style="color:#4ade80">${fmtNum(diff)} below max</span>`
                    : isDump ? `<span style="color:#f87171">${fmtNum(Math.abs(diff))} above max</span>`
                    : diff > 0 ? `<span style="color:#f87171">+${fmtNum(diff)} needed</span>`
                    : diff < 0 ? `<span style="color:#fb923c">${fmtNum(Math.abs(diff))} over</span>`
                    : `<span style="color:#4ade80">perfect</span>`;

      const roleBadge = isHigh ? '<span style="font-size:9px;color:#00c4ff;letter-spacing:1px;margin-left:4px">1ST</span>'
                      : is2nd  ? '<span style="font-size:9px;color:var(--trh-secondary-text);letter-spacing:1px;margin-left:4px">2ND</span>'
                      : is3rd  ? '<span style="font-size:9px;color:var(--trh-muted);letter-spacing:1px;margin-left:4px">3RD</span>'
                      : isDump ? '<span style="font-size:9px;color:#f87171;letter-spacing:1px;margin-left:4px">DUMP</span>'
                      :          '<span style="font-size:9px;color:var(--trh-muted);letter-spacing:1px;margin-left:4px">4TH</span>';

      return `
        <div class="trh-stat-row">
          <div class="trh-stat-top">
            <div class="trh-stat-name" style="color:${STAT_COLORS[key]}">
              ${label}${roleBadge}
            </div>
            <div class="trh-stat-nums">
              <span>${fmtNum(actual)}</span> / ${fmtNum(target)}
              &nbsp;<span style="color:${status.color}">${status.grade}</span>
            </div>
          </div>
          <div class="trh-bar-bg">
            <div class="trh-bar-fill" style="width:${Math.min(pct, 100)}%;background:${status.color};${pct > 105 ? 'box-shadow:0 0 6px '+status.color : ''}"></div>
          </div>
          <div class="trh-stat-status" style="color:${status.color}">${status.emoji} ${status.label} - ${diffStr}</div>
        </div>`;
    }).join('');

    const lastEntry = allFound && history.length >= 2 ? history[history.length - 2] : null;
    const statKeys = Object.keys(STAT_LABELS);
    const tbsDelta = lastEntry ? tbs - statKeys.reduce((a, k) => a + (lastEntry[k] || 0), 0) : null;
    const recommendationDetail = !rec ? ''
      : rec.reason === 'maintain-hank-cycle'
        ? `Your ratio is balanced. Train ${STAT_LABELS[rec.stat]} next to build a medium-stat buffer before raising ${STAT_LABELS[highStat]}.`
      : rec.reason === 'maintain-ratio-cycle'
        ? `Your ratio is balanced. Train ${STAT_LABELS[rec.stat]} next to begin the next ratio cycle.`
      : rec.reason === 'restore-gym-access'
        ? `Currently at ${fmtNum(stats[rec.stat])} — need approximately +${fmtNum(rec.needed)} to work back toward ${rec.gym} access.`
      : rec.reason === 'prepare-hank-rebalance'
        ? `Currently at ${fmtNum(stats[rec.stat])} — need approximately +${fmtNum(rec.needed)} before raising the high stat, protecting the opposite combination-gym balance.`
      : rec.reason === 'rebalance-overage'
        ? `Currently at ${fmtNum(stats[rec.stat])} — need approximately +${fmtNum(rec.needed)} to raise the ratio ceiling for an over-target stat.`
      : rec.reason === 'fine-tune-overage'
        ? `Currently at ${fmtNum(stats[rec.stat])} — need approximately +${fmtNum(rec.needed)} to absorb a small overage and fine-tune the ratio.`
      : `Currently at ${fmtNum(stats[rec.stat])} — need approximately +${fmtNum(rec.needed)} to reach the preferred ratio target.`;
    const gymEligibilityHtml = gymEligibility.available ? `
      <div class="trh-section">
        <div class="trh-label">Specialist Gym Stat-Rule Check</div>
        <div class="trh-overview-note">Stat rules only — GymIQ cannot detect prerequisite unlocks or purchased memberships.</div>
        ${gymEligibility.checks.map(check => {
          const atLimit = check.eligible && check.margin <= Math.max(check.required * 0.005, 1);
          const color = !check.eligible ? '#f87171' : atLimit ? '#facc15' : '#4ade80';
          const detail = check.eligible
            ? `${fmtNum(check.margin)} above requirement${atLimit ? ' - build a safety margin' : ''}`
            : `Need +${fmtNum(Math.abs(check.margin))} on the qualifying side`;
          return `<div style="display:flex;justify-content:space-between;gap:10px;padding:5px 0;border-bottom:1px solid #0d1826;font-size:11px">
            <span style="color:var(--trh-secondary-text)">${check.gym}</span>
            <span style="color:${color};text-align:right">${check.eligible ? (atLimit ? 'AT LIMIT' : 'ELIGIBLE') : 'NOT ELIGIBLE'}<br><span style="color:var(--trh-muted)">${detail}</span></span>
          </div>`;
        }).join('')}
      </div>` : '';

    return `
      <div class="trh-overview">
      ${!allFound ? '<div class="trh-warn">Warning: Some stats could not be read from this page. Try refreshing.</div>' : ''}
      ${driftWarnings.map(w => `<div class="trh-drift-alert">Drift: <strong>${STAT_LABELS[w.key]}</strong> was ${Math.round(w.prevPct*100)}% of target, now ${Math.round(w.currPct*100)}%. Consider rebalancing.</div>`).join('')}

      <div class="trh-section">
        <div class="trh-overview-metrics">
          <div>
            <div class="trh-label" style="display:flex;align-items:center;gap:8px">
              Ratio Health
              ${warMode ? '<span class="trh-war-badge">WAR MODE</span>' : ''}
            </div>
            <div class="trh-score-row">
              <div class="trh-grade" style="color:${gradeColor}">${grade.letter}</div>
              <div class="trh-score-detail">
                <div><strong>${grade.score === null ? 'N/A' : `${grade.score}%`}</strong> in ratio</div>
                <div style="margin-top:2px">${RATIOS[selectedRatio].label}</div>
              </div>
            </div>
          </div>
          <div style="text-align:right">
            <div class="trh-label">Total Battle Stats</div>
            <div class="trh-tbs">${fmtNum(tbs)}</div>
            ${tbsDelta !== null ? `<div class="trh-tbs-label" style="color:${tbsDelta>=0?'#4ade80':'#f87171'}">${tbsDelta>=0?'+':''}${fmtNum(tbsDelta)} since last visit</div>` : '<div class="trh-tbs-label">TBS</div>'}
          </div>
          <div class="trh-overview-energy">
            <div class="trh-label">Weekly Gym Energy</div>
            <div><span class="trh-energy-value">${fmtNum(energyTracker.spent)}</span> <span class="trh-energy-unit">observed</span></div>
            <div class="trh-energy-meta">Resets ${fmtTornDateTime(getNextEnergyReset())}</div>
            <div class="trh-overview-scope">Gym-page drops only; no off-page history.</div>
          </div>
        </div>
      </div>

      ${gymEligibilityHtml ? `<hr class="trh-divider">${gymEligibilityHtml}` : ''}

      <hr class="trh-divider">

      ${rec ? `
      <div class="trh-section">
        <div class="trh-label">Train Next</div>
        <div class="trh-rec-box">
          <div class="trh-rec-stat" style="color:${STAT_COLORS[rec.stat]}">${STAT_LABELS[rec.stat]}</div>
          <div style="font-size:11px;color:#4a7090">
            ${recommendationDetail}
          </div>
        </div>
      </div>
      <hr class="trh-divider">` : ''}

      <div class="trh-section">
        <div class="trh-label">Stats</div>
        ${statRows}
      </div>
      </div>`;
  }

  function renderWhatIfSummary(currentWi, roles) {
    const wiTargets = computeTargets(currentWi, selectedRatio, highStat);
    const wiGrade = overallGrade(currentWi, wiTargets, roles, selectedRatio);
    const wiTbs = hasCompleteStats(currentWi)
      ? Object.values(currentWi).reduce((sum, value) => sum + value, 0)
      : null;
    const gradeColor = wiGrade.score === null ? '#64748b'
                     : wiGrade.score >= 90 ? '#4ade80'
                     : wiGrade.score >= 75 ? '#facc15'
                     : '#f87171';

    const wiRows = Object.entries(STAT_LABELS).map(([key, label]) => {
      const actual = currentWi[key];
      const target = wiTargets[key];
      const isDump = isDumpStat(selectedRatio, roles, key, target);
      const status = getStatus(actual, target, isDump);
      return `<div style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid #0d1826;font-size:12px">
        <span style="flex:1;color:${STAT_COLORS[key]}">${label}</span>
        <span style="color:var(--trh-muted)">${isDump ? 'max ' : ''}${fmtNum(target)}</span>
        <span style="color:${status.color};width:20px;text-align:center">${status.emoji}</span>
      </div>`;
    }).join('');

    return `
      <div class="trh-label">Projected Ratio Health</div>
      <div style="display:flex;gap:16px;align-items:center;margin-bottom:10px">
        <div class="trh-grade" style="color:${gradeColor}">${wiGrade.letter}</div>
        <div class="trh-score-detail">
          <div><strong>${wiGrade.score === null ? 'N/A' : `${wiGrade.score}%`}</strong> in ratio</div>
          <div>TBS: <strong style="color:#00c4ff">${fmtNum(wiTbs)}</strong></div>
        </div>
      </div>
      ${wiRows}`;
  }

  function renderWhatIf(stats, roles) {
    const wi = readWhatIfStats(stats);
    return `
      <div class="trh-section">
        <div class="trh-label">Enter Hypothetical Stats</div>
        <div class="trh-whatif-grid" id="trh-wi-grid">
          ${Object.entries(STAT_LABELS).map(([key, label]) => `
            <div class="trh-whatif-field">
              <label style="color:${STAT_COLORS[key]}">${label}</label>
              <input id="trh-wi-${key}" type="number" min="0" value="${stats[key] ?? ''}" placeholder="e.g. 50000">
            </div>`).join('')}
        </div>
      </div>
      <hr class="trh-divider">
      <div class="trh-section">
        <div id="trh-wi-summary">${renderWhatIfSummary(wi, roles)}</div>
      </div>`;
  }

  function renderHistory() {
    if (history.length === 0) {
      return `<div class="trh-no-history">No history yet.<br>Stats are recorded each time you visit this page.<br>Check back after training!</div>`;
    }
    const sorted = [...history].reverse().slice(0, 15);
    const headerRow = `
      <div class="trh-history-row" style="font-size:10px;color:var(--trh-subtle);text-transform:uppercase;letter-spacing:1px">
        <div class="trh-history-date">Date</div>
        ${Object.entries(STAT_LABELS).map(([k, label])=>`<div class="trh-history-stat" style="color:${STAT_COLORS[k]}">${label}</div>`).join('')}
        <div class="trh-history-stat">TBS</div>
      </div>`;
    const rows = sorted.map((entry, i) => {
      const prev = sorted[i + 1];
      const tbs = Object.keys(STAT_LABELS).reduce((a, k) => a + (entry[k] || 0), 0);
      const prevTbs = prev ? Object.keys(STAT_LABELS).reduce((a, k) => a + (prev[k] || 0), 0) : null;
      const tbsDelta = prevTbs !== null ? tbs - prevTbs : null;
      return `
        <div class="trh-history-row">
          <div class="trh-history-date">${fmtDate(entry.ts)}</div>
          ${Object.keys(STAT_LABELS).map(k => {
            const delta = prev ? (entry[k]||0) - (prev[k]||0) : null;
            return `<div class="trh-history-stat" style="color:${STAT_COLORS[k]}">
              ${fmtNum(entry[k])}
              ${delta !== null && delta !== 0 ? `<div class="trh-history-delta" style="color:${delta>0?'#4ade80':'#f87171'}">${delta>0?'+':''}${fmtNum(delta)}</div>` : ''}
            </div>`;
          }).join('')}
          <div class="trh-history-stat" style="color:#00c4ff">
            ${fmtNum(tbs)}
            ${tbsDelta !== null && tbsDelta !== 0 ? `<div class="trh-history-delta" style="color:${tbsDelta>0?'#4ade80':'#f87171'}">${tbsDelta>0?'+':''}${fmtNum(tbsDelta)}</div>` : ''}
          </div>
        </div>`;
    }).join('');

    return `
      <div class="trh-section">
        <div class="trh-label">Stat History (last ${sorted.length} snapshots)</div>
        ${headerRow}${rows}
      </div>
      <div style="text-align:right;margin-top:8px">
        <button class="trh-btn" id="trh-clear-history">Clear History</button>
      </div>`;
  }

  function renderExport(stats, targets, roles) {
    const exportText = buildExportText(stats, targets, roles);

    return `
      <div class="trh-section">
        <div class="trh-label">Export Snapshot</div>
        <div style="font-size:11px;color:var(--trh-muted);margin-bottom:8px">
          Copy a plain-text summary of your current ratio health and target stats.
        </div>
        <div style="display:flex;justify-content:flex-end">
          <button class="trh-btn" id="trh-copy-export">Copy to Clipboard</button>
        </div>
        <pre id="trh-export-text" class="trh-export-box">${escapeHtml(exportText)}</pre>
      </div>`;
  }

  function renderSettings() {
    const mults = RATIOS.custom.multipliers;
    const roles = getRoles(selectedRatio, highStat);
    const customRoles = getRoles('custom', highStat);
    const ratio = RATIOS[selectedRatio];
    const energyTracker = getWeeklyEnergySnapshot();

    const slotOrder = [
      { role: 'high',      label: '1st - highest', mult: 1.00 },
      { role: 'secondary', label: '2nd',            mult: ratio.multipliers.secondary },
      { role: 'tert1',     label: '3rd',            mult: ratio.multipliers.tert1 },
      { role: 'tert2',     label: selectedRatio === 'hank' ? '4th - dump/max' : '4th - lowest', mult: ratio.multipliers.tert2 },
    ];

    const mappingRows = slotOrder.map(({ role, label, mult }) => {
      const statKey = roles[role];
      const isDump = role === 'tert2' && (selectedRatio === 'hank' || mult === 0);
      return `
        <div style="display:flex;align-items:center;gap:10px;padding:7px 9px;background:var(--trh-surface-soft);border:1px solid var(--trh-border-strong);border-radius:5px;margin-bottom:5px;font-size:12px">
          <span style="color:var(--trh-subtle);width:110px;flex-shrink:0;font-size:10px;text-transform:uppercase;letter-spacing:1px">${label}</span>
          <span style="flex:1;color:${STAT_COLORS[statKey]};font-weight:700">${STAT_LABELS[statKey]}</span>
          <span style="color:${isDump ? '#f87171' : 'var(--trh-muted)'};font-size:11px">${isDump ? `dump (max x${mult.toFixed(2)})` : 'x' + mult.toFixed(2)}</span>
        </div>`;
    }).join('');

    return `
      <div class="trh-section">
        <div class="trh-label">Active Ratio</div>
        <div class="trh-ctrl-row">
          ${Object.entries(RATIOS).map(([k, r]) =>
            `<button class="trh-btn ${selectedRatio === k ? 'active' : ''}" data-trh-ratio="${k}">${r.short}</button>`
          ).join('')}
        </div>
      </div>
      <div class="trh-section">
        <div class="trh-label">Your Highest Stat</div>
        <div class="trh-note" style="margin-bottom:9px">
          Choose the stat intended to be your highest. GymIQ assigns the remaining role slots automatically; use Custom Ratio below to set different multipliers.
        </div>
        <div class="trh-ctrl-row">
          ${Object.entries(STAT_LABELS).map(([k, l]) =>
            `<button class="trh-btn ${highStat === k ? 'active' : ''}" data-trh-high="${k}">${l}</button>`
          ).join('')}
        </div>
      </div>
      <div class="trh-section">
        <div class="trh-label">Current Stat Order for ${ratio.label}</div>
        <div class="trh-note" style="margin-bottom:9px">
          Each multiplier shows the preferred target as a fraction of the first stat. Hank's fourth value is a maximum dump-stat ceiling, not a target to train upward.
        </div>
        ${mappingRows}
      </div>
      <hr class="trh-divider">
      <div class="trh-section">
        <div class="trh-label">Display</div>
        <div class="trh-ctrl-row">
          <button class="trh-btn ${theme==='dark'?'active':''}" data-trh-theme="dark">Dark</button>
          <button class="trh-btn ${theme==='light'?'active':''}" data-trh-theme="light">Light</button>
        </div>
      </div>
      <div class="trh-section">
        <div class="trh-label">Recommendation Behavior</div>
        <div class="trh-settings-row">
          <div class="trh-settings-copy">
            <strong>Always-on Train Next & Faction War Mode</strong>
            Train Next remains available for every complete stat read, including balanced A+ builds. War Mode reweights only that recommendation toward Defense and Dexterity; it does not alter ratio targets or gym checks.
          </div>
          <button class="trh-btn ${warMode?'active':''}" id="trh-war-toggle">
            ${warMode ? 'War Mode ON' : 'War Mode OFF'}
          </button>
        </div>
      </div>
      <hr class="trh-divider">
      <div class="trh-section">
        <div class="trh-label">Weekly Energy Tracker</div>
        <div class="trh-settings-row">
          <div class="trh-settings-copy">
            <strong>${fmtNum(energyTracker.spent)} energy observed this week</strong>
            Started ${fmtTornDateTime(energyTracker.periodStart)}. Next automatic reset: ${fmtTornDateTime(getNextEnergyReset())}.
          </div>
          <button class="trh-btn" id="trh-reset-energy">Reset Counter</button>
        </div>
        <div class="trh-note">GymIQ counts energy decreases it observes from gym training while this page is open and refreshes the panel after a detected train. The counter persists across visits, resets every Sunday at 18:00 TCT, and cannot reconstruct historical or off-page spending.</div>
      </div>
      <hr class="trh-divider">
      <div class="trh-section">
        <div class="trh-label">Custom Ratio Multipliers</div>
        <div class="trh-note" style="margin-bottom:9px">
          Each value must be between 0.00 and 1.00 relative to the first stat. For example, 0.80 targets 80% of the first stat; set the fourth value to 0 for an unrestricted dump stat. Use descending values for a conventional highest-to-lowest build.
        </div>
        <div class="trh-custom-grid">
          <div class="trh-custom-field">
            <label style="color:${STAT_COLORS[customRoles.high]}">1st - ${STAT_LABELS[customRoles.high]} (always 1.0)</label>
            <input type="number" value="1.00" disabled style="opacity:0.4">
          </div>
          <div class="trh-custom-field">
            <label style="color:${STAT_COLORS[customRoles.secondary]}">2nd - ${STAT_LABELS[customRoles.secondary]}</label>
            <input id="trh-c-secondary" type="number" step="0.01" min="0" max="1" value="${mults.secondary}">
          </div>
          <div class="trh-custom-field">
            <label style="color:${STAT_COLORS[customRoles.tert1]}">3rd - ${STAT_LABELS[customRoles.tert1]}</label>
            <input id="trh-c-tert1" type="number" step="0.01" min="0" max="1" value="${mults.tert1}">
          </div>
          <div class="trh-custom-field">
            <label style="color:${STAT_COLORS[customRoles.tert2]}">4th / Dump - ${STAT_LABELS[customRoles.tert2]}</label>
            <input id="trh-c-tert2" type="number" step="0.01" min="0" max="1" value="${mults.tert2}">
          </div>
        </div>
        <div style="margin-top:8px">
          <button class="trh-btn" id="trh-save-custom">Save Custom Ratio</button>
        </div>
      </div>`;
  }

  // Info tab
  function renderInfo() {
    return `
      <div class="trh-section">
        <div class="trh-label">What GymIQ Does</div>
        <div class="trh-info-card">
          <strong>Reads the four battle stats shown on Torn's gym page</strong>
          <p>GymIQ does not use an API or invent missing values. A complete read is required before it records history or shows calculations that depend on all four stats. If Torn's page is still loading or its markup cannot be read safely, affected results stay unavailable and the panel asks you to refresh.</p>
        </div>
        <div class="trh-info-card">
          <strong>Builds preferred ratio targets</strong>
          <p>Choose the stat intended to be highest. Baldr uses a balanced 100 : 80 : 72 : 72 target. Hank uses 100 : 80 : 80 with the fourth stat treated as a maximum dump-stat ceiling near 28, not a target to train upward. Custom uses your saved role multipliers after validating each value from 0.00 to 1.00.</p>
        </div>
        <div class="trh-info-card">
          <strong>Scores both shortfalls and overages</strong>
          <p>Ratio Health measures how closely your current values match the preferred topology. Being too far above a normal target can hurt the score just like being below it; a Hank or zero-multiplier dump stat is evaluated against its ceiling instead.</p>
        </div>
      </div>

      <hr class="trh-divider">

      <div class="trh-section">
        <div class="trh-label">Specialist Gym Estimates</div>
        <div class="trh-info-card">
          <strong>A stat-rule check, not confirmed gym access</strong>
          <p>GymIQ evaluates the published 25% battle-stat requirements: combination gyms compare the qualifying pair's sum with the opposite pair, while single-stat gyms compare the selected stat with the second-highest stat. A boundary result is flagged so you can build a safety margin.</p>
          <p><strong>Important:</strong> Torn's page does not give GymIQ enough information to know whether you unlocked the prerequisite gym or bought the specialist gym's membership. “Eligible” therefore means your stats pass the ratio rule only.</p>
        </div>
      </div>

      <div class="trh-section">
        <div class="trh-label">Train Next & War Mode</div>
        <div class="trh-info-card">
          <strong>Always-on guidance protects access before starting the next cycle</strong>
          <p>Whenever all four stats are available, Train Next remains visible—even at A+. It first restores a failed combination-gym rule, then a failed single-stat rule, and then addresses target deficits or overages. Once balanced, Baldr and Custom begin the next cycle with the selected high stat; Hank builds a medium-stat buffer before raising the high stat so the opposite combination-gym ratio is not weakened immediately.</p>
          <p>War Mode only increases the recommendation weight for Defense and Dexterity; it does not change your targets, health score, or gym-rule calculations. If stat data is incomplete, GymIQ withholds the recommendation instead of guessing.</p>
        </div>
      </div>

      <hr class="trh-divider">

      <div class="trh-section">
        <div class="trh-label">Weekly Energy Tracking</div>
        <div class="trh-info-card">
          <strong>Observed energy, Sunday 18:00 TCT reset</strong>
          <p>When GymIQ sees the displayed energy decrease after gym training, it adds the decrease to this week's persistent counter and refreshes the panel. Torn City Time follows UTC, so every tracking week runs from Sunday at 18:00 TCT through the next Sunday at 18:00 TCT.</p>
          <p>The counter cannot reconstruct energy spent before installation, while GymIQ was inactive, or away from the gym page. An identical near-simultaneous transition from another open tab is ignored to reduce duplicate counting. You can manually reset the current counter in Settings.</p>
        </div>
      </div>

      <div class="trh-section">
        <div class="trh-label">History & Local Data</div>
        <div class="trh-info-card">
          <strong>Up to 30 complete snapshots</strong>
          <p>GymIQ keeps the latest complete stat snapshot in each fixed one-hour period and stores up to 30 periods. Identical readings do not add another entry. Ratio settings, theme, history, and weekly energy are saved in your userscript manager or browser storage; GymIQ does not send them to an external service.</p>
        </div>
      </div>`;
  }

  // Main render
  function render(stats) {
    const roles   = getRoles(selectedRatio, highStat);
    const targets = computeTargets(stats, selectedRatio, highStat);

    let tabContent = '';
    if (activeTab === 'overview')        tabContent = renderOverview(stats, targets, roles);
    else if (activeTab === 'whatif')     tabContent = renderWhatIf(stats, roles);
    else if (activeTab === 'history')    tabContent = renderHistory();
    else if (activeTab === 'export')     tabContent = renderExport(stats, targets, roles);
    else if (activeTab === 'settings')   tabContent = renderSettings();
    else if (activeTab === 'info')       tabContent = renderInfo();

    const tabs = [
      { id: 'overview',  label: 'Overview' },
      { id: 'whatif',    label: 'What-If' },
      { id: 'history',   label: 'History' },
      { id: 'export',    label: 'Export' },
      { id: 'settings',  label: 'Settings' },
      { id: 'info',      label: 'Info' },
    ];

    return `
      <div id="trh-root" class="${theme === 'light' ? 'trh-light' : ''}">
        <div id="trh-header">
          <div id="trh-title">GymIQ</div>
          <div style="display:flex;align-items:center;gap:8px">
            ${warMode ? '<span class="trh-war-badge">WAR</span>' : ''}
            <div style="font-size:10px;color:var(--trh-subtle);letter-spacing:1px">
              ${RATIOS[selectedRatio].short.toUpperCase()} - ${STAT_LABELS[highStat].toUpperCase()} HIGH
            </div>
          </div>
        </div>
        <div id="trh-tabs">
          ${tabs.map(t => `<button class="trh-tab ${activeTab === t.id ? 'active' : ''}" data-trh-tab="${t.id}">${t.label}</button>`).join('')}
        </div>
        <div id="trh-body">
          ${tabContent}
        </div>
      </div>`;
  }

  // Inject
  function injectPanel({ recordSnapshot = true } = {}) {
    const old = document.getElementById('trh-wrapper');
    if (old) old.remove();

    const stats = readStatsFromPage();
    if (recordSnapshot) recordHistory(stats);

    if (!document.getElementById('trh-style')) {
      const style = document.createElement('style');
      style.id = 'trh-style';
      style.textContent = CSS;
      (document.head || document.documentElement || document.body).appendChild(style);
    }

    const wrapper = document.createElement('div');
    wrapper.id = 'trh-wrapper';
    wrapper.innerHTML = render(stats);

    const host = [
      document.querySelector('.gym-content'),
      document.querySelector('#gym-root'),
      document.querySelector('#gymroot'),
      document.querySelector('[class*="gymContent"]'),
      document.querySelector('.stats-info'),
      document.querySelector('main'),
      document.querySelector('#mainContainer'),
      document.querySelector('#react-root'),
      document.querySelector('.profile-wrapper'),
      document.querySelector('.content-title'),
      document.body,
    ].find(el => el !== null) || document.documentElement;

    host.insertBefore(wrapper, host.firstChild);
    panelHasAttached = true;
    attachEvents(wrapper, stats);
  }

  function attachEvents(wrapper, stats) {
    wrapper.addEventListener('click', (e) => {
      const btn = e.target.closest('button, [data-trh-tab], [data-trh-ratio], [data-trh-high], [data-trh-theme]');
      if (!btn) return;

      if (btn.dataset.trhTab)   { activeTab = btn.dataset.trhTab; injectPanel(); return; }
      if (btn.dataset.trhRatio) { selectedRatio = btn.dataset.trhRatio; store.set('trh_ratio', selectedRatio); injectPanel(); return; }
      if (btn.dataset.trhHigh)  { highStat = btn.dataset.trhHigh; store.set('trh_high', highStat); injectPanel(); return; }
      if (btn.dataset.trhTheme) { theme = btn.dataset.trhTheme; store.set('trh_theme', theme); injectPanel(); return; }

      const id = btn.id;

      if (id === 'trh-war-toggle') {
        warMode = !warMode;
        store.set('trh_war', warMode);
        injectPanel();
        return;
      }

      if (id === 'trh-save-custom') {
        const candidate = {
          high: 1.00,
          secondary: Number.parseFloat(document.getElementById('trh-c-secondary')?.value),
          tert1: Number.parseFloat(document.getElementById('trh-c-tert1')?.value),
          tert2: Number.parseFloat(document.getElementById('trh-c-tert2')?.value),
        };
        const invalid = ['secondary', 'tert1', 'tert2'].some(key =>
          !Number.isFinite(candidate[key]) || candidate[key] < 0 || candidate[key] > 1
        );
        if (invalid) {
          btn.textContent = 'Use values from 0 to 1';
          setTimeout(() => { btn.textContent = 'Save Custom Ratio'; }, 2500);
          return;
        }

        customMults = normalizeCustomMultipliers(candidate);
        store.set('trh_custom', customMults);
        selectedRatio = 'custom';
        store.set('trh_ratio', 'custom');
        injectPanel();
        return;
      }

      if (id === 'trh-reset-energy') {
        let confirmed = false;
        try { confirmed = confirm('Reset this week\'s observed gym energy counter to zero?'); } catch(e) { confirmed = false; }
        if (confirmed) {
          resetWeeklyEnergy();
          injectPanel({ recordSnapshot: false });
        }
        return;
      }

      if (id === 'trh-clear-history') {
        let confirmed = false;
        try { confirmed = confirm('Clear all stat history?'); } catch(e) { confirmed = false; }
        if (confirmed) {
          history = [];
          store.set('trh_history', []);
          injectPanel({ recordSnapshot: false });
        }
        return;
      }

      if (id === 'trh-copy-export') {
        const text = document.getElementById('trh-export-text')?.textContent || '';
        const tryClipboard = () => {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            return navigator.clipboard.writeText(text);
          }
          return Promise.reject('clipboard API not available');
        };
        const fallbackCopy = () => {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.focus();
          ta.select();
          let copied = false;
          try { copied = document.execCommand('copy'); } catch(e) {}
          document.body.removeChild(ta);
          return copied;
        };

        Promise.resolve()
          .then(() => tryClipboard())
          .catch(() => {
            if (!fallbackCopy()) throw new Error('copy failed');
          })
          .then(() => {
            btn.textContent = 'Copied!';
          })
          .catch(() => {
            btn.textContent = 'Manual copy below';
          })
          .finally(() => {
            setTimeout(() => { btn.textContent = 'Copy to Clipboard'; }, 2000);
          });
        return;
      }

    });

    wrapper.addEventListener('input', (e) => {
      if (!e.target.id?.startsWith('trh-wi-')) return;
      const wi = readWhatIfStats(stats);
      const roles = getRoles(selectedRatio, highStat);
      const summaryEl = wrapper.querySelector('#trh-wi-summary');
      if (summaryEl) summaryEl.innerHTML = renderWhatIfSummary(wi, roles);
    });
  }

  // Node's built-in test runner imports calculations and renderers directly.
  // Returning here avoids observers and other DOM side effects outside a browser.
  if (typeof window === 'undefined' && typeof module !== 'undefined' && module.exports) {
    module.exports = Object.freeze({
      RATIOS,
      PAIRED_ROLES,
      HANK_ROLES,
      STAT_KEYS,
      getRoles,
      hasCompleteStats,
      normalizeCustomMultipliers,
      normalizeHistory,
      updateHistory,
      getEnergyWeekStart,
      getNextEnergyReset,
      normalizeWeeklyEnergy,
      applyEnergyTransition,
      isDumpStat,
      parseStatValue,
      computeTargets,
      getStatus,
      overallGrade,
      computeGymEligibility,
      getTrainingRecommendation,
      buildExportText,
      renderOverview,
      renderWhatIfSummary,
      renderSettings,
      renderInfo,
      render,
      getDisplayedEnergy,
    });
    return;
  }

  // Init

  function isGymPage() {
    return location.pathname.toLowerCase() === '/gym.php';
  }

  function removePanel() {
    const el = document.getElementById('trh-wrapper');
    if (el) el.remove();
    panelHasAttached = false;
  }

  function waitAndInject(attempts = 0) {
    if (!isGymPage()) { removePanel(); return; }

    const domReady = document.querySelector('.gym-content, #gym-root, #gymroot, [class*="gymContent"], .stats-info, main');
    if (!domReady && attempts < 40) {
      return setTimeout(() => waitAndInject(attempts + 1), 300);
    }

    const stats = readStatsFromPage();
    const statsReady = hasCompleteStats(stats);

    if (!statsReady && attempts < 60) {
      return setTimeout(() => waitAndInject(attempts + 1), 500);
    }

    injectPanel();
    if (!statsReady) setTimeout(() => backgroundStatWatch(0), 600);
  }

  function backgroundStatWatch(attempt = 0) {
    if (attempt >= 20 || !isGymPage() || !document.getElementById('trh-wrapper')) return;
    const warningVisible = document.querySelector('#trh-wrapper .trh-warn');
    if (!warningVisible) return;

    const stats = readStatsFromPage();
    if (hasCompleteStats(stats)) {
      injectPanel();
      return;
    }
    setTimeout(() => backgroundStatWatch(attempt + 1), 500);
  }

  // Watch the energy bar - it drops every time you train, so we use it
  // to detect when a train completes and refresh the panel automatically
  let trainObserver = null;
  let energyScanDebounce = null;
  let refreshDebounce = null;
  let lastEnergyValue = null;
  let observerPaused = false;

  /**
   * Reads only values nested under an energy-identified container. The previous
   * generic bar selector could return life or nerve based solely on DOM order.
   * No artificial upper bound is applied because stacked energy can exceed the
   * normal bar maximum.
   */
  function getDisplayedEnergy(root = document) {
    const selectors = [
      '[data-resource="energy"][class*="bar-value"]',
      '[data-resource="energy"] [class*="bar-value"]',
      '[data-resource="energy"] [class*="value"]',
      '[aria-label*="energy" i][class*="bar-value"]',
      '[aria-label*="energy" i] [class*="bar-value"]',
      '[aria-label*="energy" i] [class*="value"]',
      '[class*="energy"][class*="bar-value"]',
      '[class*="energy"] [class*="bar-value"]',
      '[class*="energy"] [class*="value"]',
    ];

    for (const selector of selectors) {
      let elements;
      try {
        elements = root.querySelectorAll(selector);
      } catch(e) {
        continue;
      }
      for (const element of elements) {
        if (typeof element.closest === 'function' && element.closest('#trh-wrapper')) continue;
        const match = String(element.textContent).replace(/,/g, '').match(/(\d+)\s*\/\s*(\d+)/);
        if (!match) continue;
        const current = Number.parseInt(match[1], 10);
        const maximum = Number.parseInt(match[2], 10);
        if (Number.isFinite(current) && current >= 0 && Number.isFinite(maximum) && maximum > 0) {
          return current;
        }
      }
    }
    return null;
  }

  function syncEnergyBaseline() {
    const energy = getDisplayedEnergy();
    if (energy !== null) lastEnergyValue = energy;
  }

  function checkForCompletedTrain() {
    if (!isGymPage() || observerPaused) return;
    const currentEnergy = getDisplayedEnergy();
    if (currentEnergy === null) return;

    if (lastEnergyValue !== null && currentEnergy < lastEnergyValue) {
      const previousEnergy = lastEnergyValue;
      recordWeeklyEnergyTransition(previousEnergy, currentEnergy);
      lastEnergyValue = currentEnergy;
      clearTimeout(refreshDebounce);
      refreshDebounce = setTimeout(() => {
        if (!isGymPage() || !document.getElementById('trh-wrapper')) return;
        observerPaused = true;
        injectPanel();
        setTimeout(() => { syncEnergyBaseline(); observerPaused = false; }, 500);
      }, 800);
    } else {
      lastEnergyValue = currentEnergy;
    }
  }

  function startTrainObserver() {
    if (trainObserver) return;
    syncEnergyBaseline();

    trainObserver = new MutationObserver(() => {
      clearTimeout(energyScanDebounce);
      energyScanDebounce = setTimeout(checkForCompletedTrain, 100);
    });

    // The exact energy subtree is replaced by some Torn renders. Observing the
    // body keeps detection resilient, while the debounce ensures a mutation
    // burst performs at most one energy query every 100 ms.
    trainObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function stopTrainObserver() {
    if (trainObserver) trainObserver.disconnect();
    trainObserver = null;
    clearTimeout(energyScanDebounce);
    clearTimeout(refreshDebounce);
    energyScanDebounce = null;
    refreshDebounce = null;
    lastEnergyValue = null;
    observerPaused = false;
  }

  let weeklyEnergyResetTimer = null;

  function scheduleWeeklyEnergyReset() {
    clearTimeout(weeklyEnergyResetTimer);
    const now = Date.now();
    const delay = Math.max(50, getNextEnergyReset(now) - now + 50);
    weeklyEnergyResetTimer = setTimeout(() => {
      // Preserve any new-period energy already written by another open tab.
      weeklyEnergy = normalizeWeeklyEnergy(store.get('trh_weekly_energy', weeklyEnergy));
      store.set('trh_weekly_energy', weeklyEnergy);
      if (isGymPage() && document.getElementById('trh-wrapper')) {
        injectPanel({ recordSnapshot: false });
      }
      scheduleWeeklyEnergyReset();
    }, delay);
  }

  // Watch for page navigation and restore the panel if Torn replaces its host
  // subtree without changing the URL.
  let lastUrl = location.href;
  let panelHasAttached = false;
  let panelRestoreDebounce = null;

  function schedulePanelInjection(delay = 500, force = false) {
    if ((!panelHasAttached && !force) || panelRestoreDebounce !== null) return;
    panelRestoreDebounce = setTimeout(() => {
      panelRestoreDebounce = null;
      if (isGymPage() && !document.getElementById('trh-wrapper')) waitAndInject();
    }, delay);
  }

  new MutationObserver(() => {
    const currentUrl = location.href;
    if (currentUrl !== lastUrl) {
      lastUrl = currentUrl;
      if (isGymPage()) {
        schedulePanelInjection(800, true);
        startTrainObserver();
      } else {
        clearTimeout(panelRestoreDebounce);
        panelRestoreDebounce = null;
        removePanel();
        stopTrainObserver();
      }
      return;
    }

    if (isGymPage() && !document.getElementById('trh-wrapper')) {
      schedulePanelInjection();
    }
  }).observe(document.body, { childList: true, subtree: true });

  window.addEventListener('storage', (event) => {
    if (event.key !== 'gymiq_trh_weekly_energy' || !event.newValue) return;
    try {
      weeklyEnergy = normalizeWeeklyEnergy(JSON.parse(event.newValue));
      if (isGymPage() && document.getElementById('trh-wrapper')) {
        injectPanel({ recordSnapshot: false });
      }
    } catch(e) {
      // Ignore malformed external writes; the next local read self-heals them.
    }
  });

  scheduleWeeklyEnergyReset();

  if (isGymPage()) {
    waitAndInject();
    startTrainObserver();
  }

})();
