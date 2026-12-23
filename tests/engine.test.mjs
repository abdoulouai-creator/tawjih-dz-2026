import assert from 'node:assert/strict';
import { WILAYAS, STREAMS, TM_BRANCHES, SPECIALTIES } from '../src/data.js';
import {
  validateGradeInput,
  evaluateAllSpecialties,
  computeStreamSummaryWeighted,
  analyzeWishlist,
  generateAdvisorRecommendations
} from '../src/engine.js';

// 1. Dataset completeness & ZERO-duplication checks
assert.equal(WILAYAS.length, 58, 'Must include all 58 Algerian wilayas');
assert.equal(STREAMS.length, 6, 'Must include all 6 Bac streams');
assert.equal(TM_BRANCHES.length, 4, 'Must include all 4 Technical Math sub-branches');
assert.ok(SPECIALTIES.length >= 320, `Expected >=320 deduplicated specialties from 2026 PDF + app, got ${SPECIALTIES.length}`);

// Strict zero-duplication guarantees (IDs and Arabic titles)
const idSet = new Set(SPECIALTIES.map((s) => s.id));
const nameSet = new Set(SPECIALTIES.map((s) => s.name.trim()));
assert.equal(idSet.size, SPECIALTIES.length, 'Specialty IDs MUST be 100% unique (no duplicates)');
assert.equal(nameSet.size, SPECIALTIES.length, 'Specialty Arabic names MUST be 100% unique (no duplicates)');

// Verify exact official 2026 PDF cutoffs (National & Per-Wilaya)
const allAlgiers = evaluateAllSpecialties({ stream: 'all', generalAvg: 15.0, wilayaCode: '16', yearKey: 2026 });
const byIdAlgiers = new Map(allAlgiers.map((x) => [x.id, x]));
assert.equal(byIdAlgiers.get('med-nat').cutoffs.min1, 16.33, 'Medicine 2026 Min1 must be 16.33');
assert.equal(byIdAlgiers.get('med-nat').cutoffs.min2, 16.82, 'Medicine 2026 Min2 must be 16.82');
assert.equal(byIdAlgiers.get('pharm-nat').cutoffs.min1, 16.03, 'Pharmacy 2026 Min1 must be 16.03');
assert.equal(byIdAlgiers.get('dent-nat').cutoffs.min1, 16.81, 'Dentistry 2026 Min1 must be 16.81');
assert.equal(byIdAlgiers.get('ensia-nat').cutoffs.min1, 18.44, 'ENSIA 2026 Min1 must be 18.44');
assert.equal(byIdAlgiers.get('ensia-nat').cutoffs.min2, 18.81, 'ENSIA 2026 Min2 must be 18.81');
assert.equal(byIdAlgiers.get('ensia-nat').cutoffs.min3, 19.21, 'ENSIA 2026 Min3 must be 19.21');
assert.equal(byIdAlgiers.get('esi-alg').cutoffs.min1, 18.13, 'ESI Alger 2026 Min1 must be 18.13');
assert.equal(byIdAlgiers.get('enscs-nat').cutoffs.min1, 18.10, 'ENSCS 2026 Min1 must be 18.10');
assert.equal(byIdAlgiers.get('enssa-alg').cutoffs.min1, 18.06, 'ENSSA 2026 Min1 must be 18.06');
assert.equal(byIdAlgiers.get('ensnano-alg').cutoffs.min1, 17.69, 'ENSNano 2026 Min1 must be 17.69');
assert.equal(byIdAlgiers.get('inelec-boum').cutoffs.min1, 16.72, 'INELEC Boumerdes 2026 Min1 must be 16.72');
assert.equal(byIdAlgiers.get('ensticp-alg').cutoffs.min1, 17.18, 'ENSTICP 2026 Min1 must be 17.18');

// Verify per-wilaya official 2026 cutoffs (e.g., Sage-Femme Mostaganem 27 = 14.80/15.93, Adrar 01 = 14.30)
const mostaRes = evaluateAllSpecialties({ stream: 'SE', generalAvg: 15.0, wilayaCode: '27', yearKey: 2026 });
const sfMosta = mostaRes.find((x) => x.id === 'paramed-sage-femme');
assert.equal(sfMosta.cutoffs.min1, 14.80, 'Sage-Femme Mostaganem 2026 Min1 must be 14.80');
assert.equal(sfMosta.cutoffs.min2, 15.93, 'Sage-Femme Mostaganem 2026 Min2 must be 15.93');

const adrarRes = evaluateAllSpecialties({ stream: 'SE', generalAvg: 15.0, wilayaCode: '01', yearKey: 2026 });
const sfAdrar = adrarRes.find((x) => x.id === 'paramed-sage-femme');
assert.equal(sfAdrar.cutoffs.min1, 14.30, 'Sage-Femme Adrar 2026 Min1 must be 14.30');

// Verify every single stream has rich coverage (>= 50 specialties each!) and zero NaN
for (const stream of STREAMS) {
  const res = evaluateAllSpecialties({ stream: stream.id, generalAvg: 14.0, wilayaCode: '16' });
  assert.ok(res.length >= 50, `Stream ${stream.id} should have >=50 specialties, got ${res.length}`);
  for (const r of res) {
    assert.ok(Number.isFinite(r.targetCutoff), `NaN targetCutoff in ${r.id}`);
    assert.ok(Number.isFinite(r.scoreInfo.score), `NaN score in ${r.id}`);
    assert.ok(Number.isFinite(r.diff), `NaN diff in ${r.id}`);
  }
}

// Verify all 4 TM sub-branches give Priority 1 to their own engineering specialty
const tmExpectedP1 = {
  TM_GC: 'eng-gc-local',
  TM_GM: 'eng-gm-local',
  TM_GE: 'eng-ge-local',
  TM_GP: 'eng-gp-local'
};
for (const [branch, specId] of Object.entries(tmExpectedP1)) {
  const res = evaluateAllSpecialties({ stream: 'TM', tmBranch: branch, generalAvg: 14.0, wilayaCode: '41' });
  const item = res.find((x) => x.id === specId);
  assert.ok(item, `Missing ${specId} for ${branch}`);
  assert.equal(item.effectivePriority, 1, `${branch} must have Priority 1 for ${specId}`);
}

// Verify all 58 wilayas produce local university entries with real names and zero NaN
for (const w of WILAYAS) {
  const res = evaluateAllSpecialties({ stream: 'SE', generalAvg: 13.5, wilayaCode: w.code });
  const localItems = res.filter((x) => x.scope === 'local');
  assert.ok(localItems.length >= 20, `Wilaya ${w.code} (${w.name}) should have >=20 local specialties`);
  assert.ok(localItems[0].resolvedInstitution.includes(w.name), `Local institution must reference ${w.name}`);
}

// 2. Strict input validation checks
assert.equal(validateGradeInput('-1').valid, false);
assert.equal(validateGradeInput('20.5').valid, false);
assert.equal(validateGradeInput('abc').valid, false);
assert.equal(validateGradeInput('', { required: true }).valid, false);
assert.equal(validateGradeInput('', { required: false }).valid, true);
assert.equal(validateGradeInput('15,75').value, 15.75);

// 3. Weighted average accuracy & NO stale badge bug when switching stream
const grades = { math: 17, science: 16, physics: 15, arabic: 12, philosophy: 11, french: 13, english: 14 };
const seSummary = computeStreamSummaryWeighted('SE', 'TM_GC', 14.5, grades);
const lpSummary = computeStreamSummaryWeighted('LP', 'TM_GC', 14.5, grades);
const leSummary = computeStreamSummaryWeighted('LE', 'TM_GC', 14.5, grades);
assert.notEqual(seSummary.value, lpSummary.value, 'Stream weighted summary MUST change on stream switch');
assert.notEqual(seSummary.value, leSummary.value, 'Stream weighted summary MUST change on stream switch');
// Verify exact formula: (2*14.5 + (16+17)/2)/3 = (29 + 16.5)/3 = 15.17
assert.equal(seSummary.value, 15.17);
// Verify exact Medicine formula: (2*14.5 + 16)/3 = 15.00
const seSpecs = evaluateAllSpecialties({ stream: 'SE', generalAvg: 14.5, grades, useWeighted: true, wilayaCode: '16' });
const med = seSpecs.find((x) => x.id === 'med-nat');
assert.equal(med.scoreInfo.score, 15.0);

// 4. Eliminatory condition enforcement
const failMathSpecs = evaluateAllSpecialties({
  stream: 'M',
  generalAvg: 18.0,
  grades: { math: 12, english: 15 }, // High GPA 18.0, but Math=12 < 13 required by ENSIA
  useWeighted: false,
  wilayaCode: '16'
});
const ensia = failMathSpecs.find((x) => x.id === 'ensia-nat');
assert.equal(ensia.statusKey, 'condition_failed', 'High GPA with failed eliminatory Math grade must flag condition_failed');

// 5. Wishlist balance analyzer warns on all-ambitious cards
const allAmbitious = analyzeWishlist(['med-nat', 'dent-nat', 'pharm-nat', 'ensia-nat', 'esi-alg', 'enp-alg'], seSpecs);
assert.equal(allAmbitious.health, 'danger', 'All-ambitious card must trigger danger health status');
assert.ok(allAmbitious.alerts.some((a) => a.level === 'danger'), 'Must warn when 0 safe choices');

// 6. Smart Advisor builds balanced wishlist
const advice = generateAdvisorRecommendations(seSpecs, { interests: ['cs_ai', 'engineering'], mobility: 'any', goal: 'balanced' });
assert.ok(advice.recommendations.length >= 6 && advice.recommendations.length <= 10);
const advisedAnalysis = analyzeWishlist(advice.recommendations.map((r) => r.id), seSpecs);
assert.equal(advisedAnalysis.health, 'excellent', `Advisor wishlist should be balanced/excellent, got ${advisedAnalysis.health}`);

console.log('ALL ENGINE TESTS PASSED! Specialties:', SPECIALTIES.length, '| Wilayas:', WILAYAS.length);
