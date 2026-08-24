'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../GymIQ.js');

const {
  STAT_KEYS,
  getRoles,
  normalizeCustomMultipliers,
  normalizeHistory,
  updateHistory,
  getEnergyWeekStart,
  getNextEnergyReset,
  normalizeWeeklyEnergy,
  applyEnergyTransition,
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
  getDisplayedEnergy,
} = core;

const BALDR_CASES = {
  str: { str: 100, spd: 80, def: 72, dex: 72 },
  spd: { spd: 100, str: 80, def: 72, dex: 72 },
  def: { def: 100, dex: 80, str: 72, spd: 72 },
  dex: { dex: 100, def: 80, str: 72, spd: 72 },
};

const HANK_CASES = {
  str: { str: 100, def: 80, dex: 80, spd: 28 },
  spd: { spd: 100, def: 80, dex: 80, str: 28 },
  def: { def: 100, str: 80, spd: 80, dex: 28 },
  dex: { dex: 100, str: 80, spd: 80, def: 28 },
};

function assertTargetsClose(actual, expected) {
  for (const key of STAT_KEYS) {
    assert.ok(
      Math.abs(actual[key] - expected[key]) < 1e-9,
      `${key}: expected ${expected[key]}, received ${actual[key]}`
    );
  }
}

for (const [highStat, expected] of Object.entries(BALDR_CASES)) {
  test(`Baldr targets and gym checks are correct for ${highStat} high`, () => {
    const targets = computeTargets(expected, 'baldr', highStat);
    assertTargetsClose(targets, expected);

    const eligibility = computeGymEligibility(expected, 'baldr', highStat);
    assert.equal(eligibility.available, true);
    assert.equal(eligibility.eligible, true);
    assert.equal(eligibility.checks.length, 2);
    assert.ok(eligibility.checks.every(check => check.margin === 0));
  });
}

for (const [highStat, expected] of Object.entries(HANK_CASES)) {
  test(`Hank targets, role topology, and gym checks are correct for ${highStat} high`, () => {
    const roles = getRoles('hank', highStat);
    assert.equal(roles.high, highStat);

    const expectedDump = highStat === 'str' ? 'spd'
      : highStat === 'spd' ? 'str'
      : highStat === 'def' ? 'dex'
      : 'def';
    assert.equal(roles.tert2, expectedDump);

    const targets = computeTargets(expected, 'hank', highStat);
    assertTargetsClose(targets, expected);

    const eligibility = computeGymEligibility(expected, 'hank', highStat);
    assert.equal(eligibility.available, true);
    assert.equal(eligibility.eligible, true);
    assert.ok(eligibility.checks.every(check => check.margin === 0));
  });
}

test('crossing the Baldr lower-stat boundary fails the combination-gym check', () => {
  const stats = { ...BALDR_CASES.str, def: 73 };
  const eligibility = computeGymEligibility(stats, 'baldr', 'str');
  const combo = eligibility.checks.find(check => check.id === 'combo');

  assert.equal(combo.gym, 'Frontline Fitness');
  assert.equal(combo.eligible, false);
  assert.equal(eligibility.eligible, false);
});

test('crossing the Hank dump boundary fails the opposite combination-gym check', () => {
  const stats = { ...HANK_CASES.def, dex: 29 };
  const eligibility = computeGymEligibility(stats, 'hank', 'def');
  const combo = eligibility.checks.find(check => check.id === 'combo');

  assert.equal(combo.gym, 'Frontline Fitness');
  assert.equal(combo.eligible, false);
  assert.equal(eligibility.eligible, false);
});

test('overall grade penalizes over-target stats instead of reporting a false A+', () => {
  const stats = { str: 100, spd: 95, def: 95, dex: 95 };
  const roles = getRoles('baldr', 'str');
  const targets = computeTargets(stats, 'baldr', 'str');
  const grade = overallGrade(stats, targets, roles, 'baldr');

  assert.ok(grade.score < 90, `expected score below 90, received ${grade.score}`);
  assert.notEqual(grade.letter, 'A+');
});

test('a Hank dump below its maximum does not lower ratio health', () => {
  const stats = { ...HANK_CASES.def, dex: 5 };
  const roles = getRoles('hank', 'def');
  const targets = computeTargets(stats, 'hank', 'def');
  const grade = overallGrade(stats, targets, roles, 'hank');

  assert.deepEqual(grade, { score: 100, letter: 'A+' });
  assert.equal(getStatus(5, 28, true).grade, 'A+');
  assert.equal(getStatus(35, 28, true).grade, 'F');
});

test('incomplete stats return unavailable targets, grade, and eligibility', () => {
  const stats = { str: 100, spd: 80, def: null, dex: 72 };
  const targets = computeTargets(stats, 'baldr', 'str');
  const grade = overallGrade(stats, targets, getRoles('baldr', 'str'), 'baldr');
  const eligibility = computeGymEligibility(stats, 'baldr', 'str');

  assert.deepEqual(grade, { score: null, letter: '-' });
  assert.equal(eligibility.available, false);
  assert.equal(getTrainingRecommendation(stats, 'baldr', 'str'), null);
});

test('recommendation selects an under-target stat that also restores combo-gym access', () => {
  const stats = { str: 100, spd: 60, def: 72, dex: 72 };
  const recommendation = getTrainingRecommendation(stats, 'baldr', 'str');

  assert.equal(recommendation.stat, 'spd');
  assert.equal(recommendation.reason, 'restore-gym-access');
  assert.equal(recommendation.gym, 'Frontline Fitness');
  assert.equal(recommendation.needed, 20);
});

test('recommendation raises the high stat when the single-stat gym requirement is broken', () => {
  const stats = { str: 100, spd: 95, def: 72, dex: 72 };
  const recommendation = getTrainingRecommendation(stats, 'baldr', 'str');

  assert.equal(recommendation.stat, 'str');
  assert.equal(recommendation.reason, 'restore-gym-access');
  assert.equal(recommendation.gym, 'Gym 3000');
  assert.equal(recommendation.needed, 18.75);
});

test('Hank recommends a medium stat—not the high stat—when the dump closes the combo gym', () => {
  const stats = { def: 100, str: 80, spd: 80, dex: 35 };
  const recommendation = getTrainingRecommendation(stats, 'hank', 'def');

  assert.ok(['str', 'spd'].includes(recommendation.stat));
  assert.equal(recommendation.reason, 'restore-gym-access');
  assert.equal(recommendation.gym, 'Frontline Fitness');
  assert.equal(recommendation.needed, 8.75);
});

test('balanced A+ builds receive a next-cycle training recommendation', () => {
  const baldr = getTrainingRecommendation(BALDR_CASES.str, 'baldr', 'str');
  assert.equal(baldr.stat, 'str');
  assert.equal(baldr.reason, 'maintain-ratio-cycle');
  assert.equal(baldr.needed, null);

  const hank = getTrainingRecommendation(HANK_CASES.def, 'hank', 'def');
  assert.ok(['str', 'spd'].includes(hank.stat));
  assert.equal(hank.reason, 'maintain-hank-cycle');
  assert.equal(hank.needed, null);
});

test('all built-in balanced cases keep Train Next available', () => {
  for (const [highStat, stats] of Object.entries(BALDR_CASES)) {
    const recommendation = getTrainingRecommendation(stats, 'baldr', highStat);
    assert.ok(recommendation);
    assert.equal(recommendation.stat, highStat);
    assert.equal(recommendation.reason, 'maintain-ratio-cycle');
  }

  for (const [highStat, stats] of Object.entries(HANK_CASES)) {
    const recommendation = getTrainingRecommendation(stats, 'hank', highStat);
    assert.ok(recommendation);
    assert.notEqual(recommendation.stat, highStat);
    assert.equal(recommendation.reason, 'maintain-hank-cycle');
  }
});

test('healthy custom builds fine-tune small deficits and overages', () => {
  const deficit = getTrainingRecommendation(
    { str: 100, spd: 79, def: 60, dex: 60 },
    'custom',
    'str'
  );
  assert.equal(deficit.stat, 'spd');
  assert.equal(deficit.reason, 'fine-tune-target');
  assert.equal(deficit.needed, 1);

  const overage = getTrainingRecommendation(
    { str: 100, spd: 81, def: 60, dex: 60 },
    'custom',
    'str'
  );
  assert.equal(overage.stat, 'str');
  assert.equal(overage.reason, 'fine-tune-overage');
  assert.equal(overage.needed, 1.25);
});

test('stat parsing accepts Torn-formatted values and rejects non-finite input', () => {
  assert.equal(parseStatValue('2,049.27'), 2049.27);
  assert.equal(parseStatValue('Strength: 0'), 0);
  assert.equal(parseStatValue('not available'), null);
  assert.equal(parseStatValue('9'.repeat(400)), null);
});

test('persisted custom multipliers are validated field by field', () => {
  assert.deepEqual(normalizeCustomMultipliers(null), {
    high: 1,
    secondary: 0.8,
    tert1: 0.6,
    tert2: 0.6,
  });
  assert.deepEqual(normalizeCustomMultipliers({
    high: 99,
    secondary: 0,
    tert1: 2,
    tert2: 0.25,
  }), {
    high: 1,
    secondary: 0,
    tert1: 0.6,
    tert2: 0.25,
  });
});

test('history normalization removes malformed entries and caps loaded data', () => {
  const validEntries = Array.from({ length: 35 }, (_, index) => ({
    ts: index,
    str: index,
    spd: index,
    def: index,
    dex: index,
    ignored: 'discard me',
  }));
  const normalized = normalizeHistory([
    { ts: 'bad', str: 1, spd: 1, def: 1, dex: 1 },
    ...validEntries,
  ]);

  assert.equal(normalized.length, 30);
  assert.equal(normalized[0].ts, 5);
  assert.equal(normalized[0].periodStart, 5);
  assert.equal(Object.hasOwn(normalized[0], 'ignored'), false);
});

test('history uses a fixed one-hour period instead of a sliding window', () => {
  const first = { str: 100, spd: 80, def: 72, dex: 72 };
  const second = { ...first, spd: 81 };
  const third = { ...second, spd: 82 };
  const fourth = { ...third, spd: 83 };

  let entries = updateHistory([], first, 0);
  entries = updateHistory(entries, second, 30 * 60 * 1000);
  entries = updateHistory(entries, third, 59 * 60 * 1000);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].periodStart, 0);
  assert.equal(entries[0].spd, 82);

  entries = updateHistory(entries, fourth, 61 * 60 * 1000);
  assert.equal(entries.length, 2);
  assert.equal(entries[1].periodStart, 61 * 60 * 1000);
  assert.equal(entries[1].spd, 83);
});

test('an unchanged history snapshot is not timestamped again', () => {
  const stats = { str: 100, spd: 80, def: 72, dex: 72 };
  const entries = updateHistory([], stats, 1000);
  const unchanged = updateHistory(entries, stats, 5000);

  assert.deepEqual(unchanged, entries);
});

test('weekly energy periods reset exactly Sunday at 18:00 TCT/UTC', () => {
  const previousReset = Date.UTC(2026, 7, 2, 18, 0, 0);
  const currentReset = Date.UTC(2026, 7, 9, 18, 0, 0);
  const justBefore = Date.UTC(2026, 7, 9, 17, 59, 59);
  const justAfter = Date.UTC(2026, 7, 9, 18, 0, 1);

  assert.equal(getEnergyWeekStart(justBefore), previousReset);
  assert.equal(getEnergyWeekStart(currentReset), currentReset);
  assert.equal(getEnergyWeekStart(justAfter), currentReset);
  assert.equal(getNextEnergyReset(justAfter), Date.UTC(2026, 7, 16, 18, 0, 0));
});

test('weekly energy transitions count decreases and deduplicate a second tab', () => {
  const now = Date.UTC(2026, 7, 9, 19, 0, 0);
  const first = applyEnergyTransition(null, 250, 240, now);
  assert.equal(first.added, 10);
  assert.equal(first.tracker.spent, 10);

  const duplicate = applyEnergyTransition(first.tracker, 250, 240, now + 1000);
  assert.equal(duplicate.added, 0);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.tracker.spent, 10);

  const second = applyEnergyTransition(duplicate.tracker, 240, 230, now + 2000);
  assert.equal(second.added, 10);
  assert.equal(second.tracker.spent, 20);
});

test('weekly energy normalization resets stale counters and ignores energy gains', () => {
  const now = Date.UTC(2026, 7, 9, 19, 0, 0);
  const stale = {
    periodStart: Date.UTC(2026, 7, 2, 18, 0, 0),
    spent: 900,
    lastTransition: null,
  };
  const normalized = normalizeWeeklyEnergy(stale, now);
  assert.equal(normalized.spent, 0);
  assert.equal(normalized.periodStart, Date.UTC(2026, 7, 9, 18, 0, 0));

  const gain = applyEnergyTransition(normalized, 100, 150, now);
  assert.equal(gain.added, 0);
  assert.equal(gain.tracker.spent, 0);
});

test('a train observed after reset is assigned only to the new energy week', () => {
  const now = Date.UTC(2026, 7, 9, 18, 0, 1);
  const oldWeek = {
    periodStart: Date.UTC(2026, 7, 2, 18, 0, 0),
    spent: 500,
    lastTransition: { from: 110, to: 100, at: Date.UTC(2026, 7, 9, 17, 59, 0) },
  };
  const result = applyEnergyTransition(oldWeek, 100, 90, now);

  assert.equal(result.added, 10);
  assert.equal(result.tracker.spent, 10);
  assert.equal(result.tracker.periodStart, Date.UTC(2026, 7, 9, 18, 0, 0));
});

test('energy detection ignores generic resource bars and supports stacked energy', () => {
  const queried = [];
  const root = {
    querySelectorAll(selector) {
      queried.push(selector);
      if (selector === '[class*="energy"] [class*="bar-value"]') {
        return [{ textContent: '1,250 / 150' }];
      }
      return [];
    },
  };

  assert.equal(getDisplayedEnergy(root), 1250);
  assert.equal(queried.includes('[class*="bar-value"]'), false);
});

test('energy detection ignores GymIQ tracker values inside its own panel', () => {
  const ownTrackerValue = {
    textContent: '900 / 1,000',
    closest: selector => selector === '#trh-wrapper' ? {} : null,
  };
  const tornEnergyValue = {
    textContent: '125 / 150',
    closest: () => null,
  };
  const root = {
    querySelectorAll(selector) {
      return selector === '[class*="energy"][class*="bar-value"]'
        ? [ownTrackerValue, tornEnergyValue]
        : [];
    },
  };

  assert.equal(getDisplayedEnergy(root), 125);
});

test('energy detection returns null when no energy-labelled value exists', () => {
  assert.equal(getDisplayedEnergy({ querySelectorAll: () => [] }), null);
  assert.equal(getDisplayedEnergy({
    querySelectorAll: () => [{ textContent: 'not a resource value' }],
  }), null);
});

test('overview keeps an actionable Train Next recommendation at the Baldr boundary', () => {
  const stats = BALDR_CASES.str;
  const roles = getRoles('baldr', 'str');
  const targets = computeTargets(stats, 'baldr', 'str');
  const html = renderOverview(stats, targets, roles);

  assert.match(html, /Specialist Gym Stat-Rule Check/);
  assert.match(html, /prerequisite unlocks or purchased memberships/);
  assert.match(html, /Weekly Gym Energy/);
  assert.match(html, /trh-overview-metrics/);
  assert.match(html, /trh-overview-energy[\s\S]*Gym-page drops only; no off-page history/);
  assert.doesNotMatch(html, /trh-energy-card/);
  assert.match(html, /Gym 3000/);
  assert.match(html, /Frontline Fitness/);
  assert.match(html, /<div class="trh-label">Train Next<\/div>/);
  assert.match(html, /Your ratio is balanced\. Train Strength next to begin the next ratio cycle\./);
  assert.doesNotMatch(html, /Need approximately \+0|\?\?\?/);
});

test('Info and Settings explain current tracker and eligibility limits', () => {
  const info = renderInfo();
  const settings = renderSettings();

  assert.match(info, /Sunday at 18:00 TCT/);
  assert.match(info, /cannot reconstruct energy spent/);
  assert.match(info, /stat-rule check, not confirmed gym access/i);
  assert.match(info, /prerequisite gym or bought the specialist gym's membership/);
  assert.match(info, /complete stat snapshot in each fixed one-hour period/);
  assert.match(info, /Train Next remains visible—even at A\+/);
  assert.match(info, /Hank builds a medium-stat buffer before raising the high stat/);

  assert.match(settings, /Weekly Energy Tracker/);
  assert.match(settings, /including balanced A\+ builds/);
  assert.match(settings, /trh-reset-energy/);
  assert.match(settings, /does not alter ratio targets or gym checks/);
  assert.match(settings, /cannot reconstruct historical or off-page spending/);
});

test('the shared What-If summary renderer produces the same validated health result', () => {
  const html = renderWhatIfSummary(BALDR_CASES.str, getRoles('baldr', 'str'));

  assert.match(html, /A\+/);
  assert.match(html, /100%/);
  assert.doesNotMatch(html, /NaN|undefined/);
});

test('incomplete overview output never serializes null, NaN, or undefined as a score', () => {
  const stats = { str: 100, spd: 80, def: null, dex: 72 };
  const roles = getRoles('baldr', 'str');
  const targets = computeTargets(stats, 'baldr', 'str');
  const html = renderOverview(stats, targets, roles);
  const exportText = buildExportText(stats, targets, roles);

  assert.match(html, /Some stats could not be read/);
  assert.doesNotMatch(html, /null%|NaN|undefined/);
  assert.match(exportText, /Health: N\/A/);
  assert.match(exportText, /TBS: \?\?\?/);
});

test('all public ratio calculations support every stat key', () => {
  assert.deepEqual([...STAT_KEYS].sort(), ['def', 'dex', 'spd', 'str']);
});
