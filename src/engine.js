// ============================================================================
// Tawjih DZ v2 — Core Calculation, Rules, Trend, Advisor & Balance Engine
// Pure deterministic functions (zero DOM dependencies, fully unit-testable)
// ============================================================================

import { YEARS, WILAYAS, FORMULAS, SPECIALTIES, SUBJECTS, INSTITUTIONS } from './data.js';

export function round2(val) {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

export function validateGradeInput(raw, { required = false, min = 0, max = 20 } = {}) {
  if (raw === '' || raw === null || raw === undefined) {
    if (required) {
      return { valid: false, value: null, error: 'هذا الحقل مطلوب (أدخل قيمة بين 0 و 20).' };
    }
    return { valid: true, value: null, error: '' };
  }
  const normalized = String(raw).trim().replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) {
    return { valid: false, value: null, error: 'يرجى إدخال رقم صالح فقط (مثال: 14.50).' };
  }
  const num = Number(normalized);
  if (!Number.isFinite(num)) {
    return { valid: false, value: null, error: 'قيمة رقمية غير صالحة.' };
  }
  if (num < min || num > max) {
    return { valid: false, value: null, error: `القيمة يجب أن تكون بين ${min} و ${max}.` };
  }
  return { valid: true, value: round2(num), error: '' };
}

export function getWilayaByCode(code) {
  if (!code || code === 'all') return null;
  return WILAYAS.find((w) => w.code === code) || null;
}

export function getSubjectName(subjectId) {
  const s = SUBJECTS.find((item) => item.id === subjectId);
  return s ? s.name : subjectId;
}

/**
 * Determine exact priority tier (1, 2, 3) for a student's stream & TM sub-branch.
 * Returns null if the stream is not eligible for this specialty.
 */
export function getSpecialtyPriority(spec, stream, tmBranch = 'TM_GC') {
  if (!stream || stream === 'all') return 1;
  if (stream === 'TM') {
    if (tmBranch && spec.priorityMap[tmBranch] !== undefined) {
      return spec.priorityMap[tmBranch];
    }
    if (spec.priorityMap.TM !== undefined) {
      return spec.priorityMap.TM;
    }
    return null;
  }
  return spec.priorityMap[stream] !== undefined ? spec.priorityMap[stream] : null;
}

/**
 * Resolve institution name dynamically according to selected Wilaya & exact 2026 PDF mapping.
 */
export function resolveInstitution(spec, wilaya) {
  if (!wilaya) return spec.institution;
  const wEntry = spec.wc && spec.wc[wilaya.code];
  if (wEntry && Number.isInteger(wEntry[3]) && INSTITUTIONS[wEntry[3]]) {
    return `${INSTITUTIONS[wEntry[3]]} — ولاية ${wilaya.name}`;
  }
  if (spec.scope === 'national') {
    if (spec.id === 'med-nat') {
      return `كلية الطب — القطب المقترح: ${wilaya.medPole} (تسجيل وطني)`;
    }
    return spec.institution;
  }
  if (spec.scope === 'regional') {
    if (spec.pathway === 'ens_school') {
      return `${wilaya.ensPole} (قطب ولاية ${wilaya.name})`;
    }
    return `${spec.institution} — القطب الجهوي لولاية ${wilaya.name}`;
  }
  // Local geographic circumscription fallback
  return `${wilaya.uni} (ولاية ${wilaya.name})`;
}

/**
 * Compute cutoffs (min1, min2, min3) for a given specialty, year ('unified' or 2019..2026), and wilaya.
 * Uses exact official BAC 2026 PDF cutoffs per wilaya/institution whenever present.
 */
export function getCutoffs(spec, yearKey, wilaya) {
  const is2026View = yearKey === 'unified' || Number(yearKey) === 2026;
  const wEntry = wilaya && spec.wc ? spec.wc[wilaya.code] : null;

  // 1. Exact official 2026 cutoff from PDF (per-wilaya entry or single-row national entry)
  const officialTuple = wEntry ? [wEntry[0], wEntry[1], wEntry[2]] : spec.exact26 || null;

  if (is2026View && officialTuple) {
    const [raw1, raw2, raw3] = officialTuple;
    const base1 = Number.isFinite(raw1)
      ? raw1
      : Number.isFinite(raw2)
      ? raw2
      : Number.isFinite(raw3)
      ? raw3
      : spec.history[2026];
    const min1 = round2(clamp(base1, 10.0, 19.95));
    const min2 = Number.isFinite(raw2)
      ? round2(clamp(raw2, 10.0, 19.95))
      : round2(clamp(min1 + (spec.gaps?.p2 ?? 0.35), 10.0, 19.95));
    const min3 = Number.isFinite(raw3)
      ? round2(clamp(raw3, 10.0, 19.95))
      : round2(clamp(Math.max(min1, min2) + Math.max(0.25, (spec.gaps?.p3 ?? 0.65) - (spec.gaps?.p2 ?? 0.35)), 10.0, 19.95));

    return {
      min1,
      min2,
      min3,
      raw1: Number.isFinite(raw1) ? raw1 : null,
      raw2: Number.isFinite(raw2) ? raw2 : null,
      raw3: Number.isFinite(raw3) ? raw3 : null,
      offset: round2(min1 - spec.history[2026]),
      isOfficial2026: true
    };
  }

  // 2. Fallback or historical year (2019-2025) anchored cleanly to exact wilaya 2026 offset if known
  let offset = 0;
  if (wEntry && Number.isFinite(wEntry[0])) {
    offset = round2(wEntry[0] - spec.history[2026]);
  } else if (wilaya) {
    offset =
      spec.scope === 'local'
        ? wilaya.offset
        : spec.scope === 'regional'
        ? wilaya.offset * 0.45
        : 0;
  }

  const baseP1 =
    yearKey === 'unified' || !spec.history[yearKey] ? spec.history[2026] : spec.history[yearKey];

  const min1 = round2(clamp(baseP1 + offset, 9.5, 19.95));
  const min2 = round2(clamp(min1 + (spec.gaps?.p2 ?? 0.35), 9.5, 19.95));
  const min3 = round2(clamp(min1 + (spec.gaps?.p3 ?? 0.65), 9.5, 19.95));

  return {
    min1,
    min2,
    min3,
    raw1: null,
    raw2: null,
    raw3: null,
    offset: round2(offset),
    isOfficial2026: is2026View && !!spec.source2026
  };
}

/**
 * Compute historical series adjusted for wilaya and chosen priority tier.
 */
export function getAdjustedHistory(spec, priorityTier, wilaya) {
  const c2026 = getCutoffs(spec, 2026, wilaya);
  const target2026 =
    priorityTier === 1 ? c2026.min1 : priorityTier === 2 ? c2026.min2 : c2026.min3;
  const deltaFromBase = target2026 - spec.history[2026];

  const series = {};
  for (const y of YEARS) {
    if (y === 2026) {
      series[y] = target2026;
    } else {
      const floor = y === 2020 || y === 2021 ? 9.5 : 10.0;
      series[y] = round2(clamp((spec.history[y] ?? spec.history[2026]) + deltaFromBase, floor, 19.95));
    }
  }
  return series;
}

/**
 * Compute multi-year trend direction (rising / falling / stable) and stats.
 */
export function computeTrend(historySeries) {
  const vals = YEARS.map((y) => historySeries[y]);
  const earlyAvg = (vals[0] + vals[1] + vals[2]) / 3; // 2019-2021
  const recentAvg = (vals[5] + vals[6] + vals[7]) / 3; // 2024-2026
  const deltaRecent = round2(recentAvg - earlyAvg);
  const deltaYoY = round2(vals[7] - vals[4]); // 2026 vs 2023

  let direction = 'stable';
  let label = 'مستقر';
  let arrow = '→';
  if (deltaRecent >= 0.25) {
    direction = 'rising';
    label = 'صاعد';
    arrow = '↗';
  } else if (deltaRecent <= -0.25) {
    direction = 'falling';
    label = 'نازل';
    arrow = '↘';
  }

  return {
    direction,
    label,
    arrow,
    deltaRecent,
    deltaYoY,
    min: Math.min(...vals),
    max: Math.max(...vals),
    avg: round2(vals.reduce((a, b) => a + b, 0) / vals.length)
  };
}

/**
 * Compute exact weighted score for a specific specialty with full transparent formula breakdown.
 */
export function computeSpecialtyScore(spec, generalAvg, grades = {}, useWeighted = true) {
  const safeAvg = Number.isFinite(generalAvg) ? round2(clamp(generalAvg, 0, 20)) : 10.0;
  const formulaDef = FORMULAS[spec.formula] || FORMULAS.general;

  if (!useWeighted || formulaDef.id === 'general') {
    return {
      score: safeAvg,
      isWeightedApplied: false,
      formulaId: formulaDef.id,
      formulaLabel: formulaDef.label,
      formulaShort: useWeighted ? 'المعدل العام' : 'المعدل العام (وضع غير موزون)',
      missingSubjects: [],
      breakdown: `المعدل المعتمد = ${safeAvg.toFixed(2)} (المعدل العام للبكالوريا)`
    };
  }

  // Pick primary subject list or fallback if none of the primary subjects are entered
  let activeSubjects = formulaDef.subjects;
  const hasPrimary = activeSubjects.some((s) => Number.isFinite(grades[s]));
  if (!hasPrimary && formulaDef.fallbackSubjects) {
    const hasFallback = formulaDef.fallbackSubjects.some((s) => Number.isFinite(grades[s]));
    if (hasFallback) activeSubjects = formulaDef.fallbackSubjects;
  }

  const enteredVals = activeSubjects
    .map((s) => ({ id: s, name: getSubjectName(s), val: grades[s] }))
    .filter((item) => Number.isFinite(item.val));

  const missingSubjects = activeSubjects.filter((s) => !Number.isFinite(grades[s]));

  if (enteredVals.length === 0) {
    return {
      score: safeAvg,
      isWeightedApplied: false,
      formulaId: formulaDef.id,
      formulaLabel: formulaDef.label,
      formulaShort: formulaDef.short,
      missingSubjects,
      breakdown: `تم اعتماد المعدل العام (${safeAvg.toFixed(2)}) لعدم إدخال علامة: ${missingSubjects.map(getSubjectName).join('، ')}.`
    };
  }

  const coreAvg = round2(enteredVals.reduce((sum, item) => sum + item.val, 0) / enteredVals.length);
  const weighted = round2((2 * safeAvg + coreAvg) / 3);
  const coreText =
    enteredVals.length === 1
      ? `${enteredVals[0].name} (${enteredVals[0].val.toFixed(2)})`
      : `معدل [${enteredVals.map((e) => `${e.name} ${e.val.toFixed(2)}`).join(' + ')}] = ${coreAvg.toFixed(2)}`;

  return {
    score: weighted,
    isWeightedApplied: true,
    formulaId: formulaDef.id,
    formulaLabel: formulaDef.label,
    formulaShort: formulaDef.short,
    missingSubjects,
    breakdown: `(2 × ${safeAvg.toFixed(2)} + ${coreAvg.toFixed(2)}) ÷ 3 = ${weighted.toFixed(2)} — بالاعتماد على ${coreText}`
  };
}

/**
 * Compute live summary weighted average for the currently selected stream (always synced on stream change!).
 */
export function computeStreamSummaryWeighted(stream, tmBranch, generalAvg, grades = {}) {
  const safeAvg = Number.isFinite(generalAvg) ? round2(clamp(generalAvg, 0, 20)) : 10.0;
  const streamFormulas = {
    SE: { label: 'علوم تجريبية (علوم طبيعية + رياضيات)', subjects: ['science', 'math'] },
    M: { label: 'رياضيات (رياضيات + فيزياء)', subjects: ['math', 'physics'] },
    TM: { label: 'تقني رياضي (رياضيات + التكنولوجيا)', subjects: ['math', 'tm_spec'], fallback: ['math', 'physics'] },
    GE: { label: 'تسيير واقتصاد (محاسبة + اقتصاد)', subjects: ['accounting', 'economy'], fallback: ['math'] },
    LP: { label: 'آداب وفلسفة (عربية + فلسفة)', subjects: ['arabic', 'philosophy'] },
    LE: { label: 'لغات أجنبية (إنجليزية + فرنسية)', subjects: ['english', 'french'] },
    all: { label: 'المعدل الموزون العام (المواد الأساسية)', subjects: ['math', 'science', 'arabic', 'english'] }
  };

  const cfg = streamFormulas[stream] || streamFormulas.SE;
  let list = cfg.subjects;
  let vals = list.map((id) => grades[id]).filter((v) => Number.isFinite(v));
  if (vals.length === 0 && cfg.fallback) {
    vals = cfg.fallback.map((id) => grades[id]).filter((v) => Number.isFinite(v));
  }

  if (vals.length === 0) {
    return {
      hasGrades: false,
      value: safeAvg,
      label: cfg.label,
      detail: 'أدخل علامات المواد الأساسية لحساب المعدل الموزون بدقة لكل تخصص.'
    };
  }

  const coreAvg = round2(vals.reduce((a, b) => a + b, 0) / vals.length);
  const weighted = round2((2 * safeAvg + coreAvg) / 3);
  return {
    hasGrades: true,
    value: weighted,
    label: cfg.label,
    detail: `متوسط مرجعي للشعبة: (2 × ${safeAvg.toFixed(2)} + ${coreAvg.toFixed(2)}) ÷ 3 = ${weighted.toFixed(2)} (كل تخصص يحسب بصيغته الخاصة في الجدول)`
  };
}

/**
 * Evaluate eliminatory subject grades and special admission conditions.
 */
export function evaluateConditions(spec, grades = {}) {
  const results = [];
  let hasEliminatoryFailure = false;
  let hasUnverifiedSubjectCondition = false;

  for (const cond of spec.conditions || []) {
    if (cond.subject) {
      const studentVal = grades[cond.subject];
      if (!Number.isFinite(studentVal)) {
        hasUnverifiedSubjectCondition = true;
        results.push({
          type: 'subject',
          status: 'unverified',
          label: cond.label,
          detail: `يتطلب ${getSubjectName(cond.subject)} ≥ ${cond.min}/20 (لم تُدخل العلامة بعد)`
        });
      } else if (studentVal >= cond.min) {
        results.push({
          type: 'subject',
          status: 'passed',
          label: cond.label,
          detail: `مستوفى (${studentVal.toFixed(2)} ≥ ${cond.min})`
        });
      } else {
        hasEliminatoryFailure = true;
        results.push({
          type: 'subject',
          status: 'failed',
          label: cond.label,
          detail: `غير مستوفى: علامتك ${studentVal.toFixed(2)} أقل من الحد الأدنى ${cond.min}/20`
        });
      }
    } else if (cond.interview) {
      results.push({ type: 'interview', status: 'special', label: cond.label, detail: 'يشترط اجتياز مقابلة شفوية بنجاح بعد التوجيه الأولي.' });
    } else if (cond.medicalTest) {
      results.push({ type: 'medical', status: 'special', label: cond.label, detail: 'يشترط تقديم شهادة طبية للياقة البدنية.' });
    } else if (cond.dualDegree) {
      results.push({ type: 'dual', status: 'special', label: cond.label, detail: 'تكوين جامعي مزدوج يمنح شهادتين في نفس المسار.' });
    } else if (cond.special) {
      results.push({ type: 'special', status: 'special', label: cond.label, detail: cond.label });
    }
  }

  return { items: results, hasEliminatoryFailure, hasUnverifiedSubjectCondition };
}

/**
 * Evaluate all specialties for a given student state.
 */
export function evaluateAllSpecialties(state) {
  const {
    stream = 'SE',
    tmBranch = 'TM_GC',
    generalAvg = 14.5,
    grades = {},
    useWeighted = true,
    wilayaCode = 'all',
    yearKey = 'unified',
    priorityMode = 'auto' // 'auto' | '1' | '2' | '3'
  } = state;

  const wilaya = getWilayaByCode(wilayaCode);
  const results = [];

  for (const spec of SPECIALTIES) {
    const streamPriority = getSpecialtyPriority(spec, stream, tmBranch);
    if (stream !== 'all' && streamPriority === null) continue;

    const effectivePriority =
      priorityMode === 'auto' ? (streamPriority || 1) : Number(priorityMode);

    const cutoffs = getCutoffs(spec, yearKey, wilaya);
    const targetCutoff =
      effectivePriority === 1 ? cutoffs.min1 : effectivePriority === 2 ? cutoffs.min2 : cutoffs.min3;

    const scoreInfo = computeSpecialtyScore(spec, generalAvg, grades, useWeighted);
    const conditionsInfo = evaluateConditions(spec, grades);
    const historySeries = getAdjustedHistory(spec, effectivePriority, wilaya);
    const trend = computeTrend(historySeries);

    const diff = round2(scoreInfo.score - targetCutoff);

    let statusKey, statusLabel, riskTier;
    if (conditionsInfo.hasEliminatoryFailure) {
      statusKey = 'condition_failed';
      statusLabel = 'شرط مادة غير مستوفى';
      riskTier = 'blocked';
    } else if (diff >= 0.5) {
      statusKey = 'safe';
      statusLabel = 'مقبول (آمن)';
      riskTier = 'safe';
    } else if (diff >= 0) {
      statusKey = 'accepted';
      statusLabel = 'مقبول';
      riskTier = 'realistic';
    } else if (diff >= -0.5) {
      statusKey = 'close';
      statusLabel = 'قريب جداً';
      riskTier = 'ambitious';
    } else {
      statusKey = 'rejected';
      statusLabel = 'غير مقبول';
      riskTier = 'ambitious';
    }

    const priorityGapNote =
      effectivePriority === 1
        ? 'أولوية 01 (أفضلية قصوى)'
        : effectivePriority === 2
        ? `أولوية 02 (+${(cutoffs.min2 - cutoffs.min1).toFixed(2)} عن الأولوية 01)`
        : `أولوية 03 (+${(cutoffs.min3 - cutoffs.min1).toFixed(2)} عن الأولوية 01)`;

    results.push({
      ...spec,
      resolvedInstitution: resolveInstitution(spec, wilaya),
      streamPriority: streamPriority || 1,
      effectivePriority,
      priorityGapNote,
      cutoffs,
      targetCutoff,
      scoreInfo,
      conditionsInfo,
      historySeries,
      trend,
      diff,
      statusKey,
      statusLabel,
      riskTier
    });
  }

  return results;
}

/**
 * Analyze wishlist balance (6 to 10 choices, ambitious vs realistic vs safe, local fallback, eliminatory blocks).
 */
export function analyzeWishlist(wishlistIds, evaluatedList) {
  const byId = new Map(evaluatedList.map((e) => [e.id, e]));
  const items = wishlistIds.map((id) => byId.get(id)).filter(Boolean);

  const counts = {
    total: items.length,
    safe: 0,
    realistic: 0,
    ambitious: 0,
    blocked: 0,
    localSafe: 0
  };

  for (const item of items) {
    if (item.riskTier === 'blocked') counts.blocked++;
    else if (item.riskTier === 'safe') {
      counts.safe++;
      if (item.scope === 'local' || item.scope === 'regional') counts.localSafe++;
    } else if (item.riskTier === 'realistic') counts.realistic++;
    else counts.ambitious++;
  }

  const alerts = [];
  let health = 'empty';
  let score = 0;

  if (counts.total === 0) {
    return { items, counts, alerts: [], health: 'empty', score: 0, summary: 'بطاقة الرغبات فارغة حالياً.' };
  }

  score = 100;

  if (counts.total < 6) {
    score -= 25;
    alerts.push({
      level: 'warning',
      title: `عدد الرغبات غير مكتمل (${counts.total}/6 كحد أدنى)`,
      text: 'بطاقة الرغبات الرسمية تتطلب إدراج 6 رغبات على الأقل وحتى 10 رغبات كحد أقصى.'
    });
  }

  if (counts.blocked > 0) {
    score -= 30;
    alerts.push({
      level: 'danger',
      title: `توجد ${counts.blocked} رغبة لا تستوفي شرط العلامة الإقصائية`,
      text: 'راجع التخصصات المميزة بشارة «شرط مادة غير مستوفى» لأن معدل البكالوريا وحده لا يكفي للقبول فيها.'
    });
  }

  if (counts.safe === 0) {
    score -= 35;
    alerts.push({
      level: 'danger',
      title: 'بطاقة عالية المخاطرة: لا توجد خيارات آمنة أو مضمونة!',
      text: 'جميع اختياراتك الحالية طموحة أو حدّية. يُنصح بشدة بإضافة رغبتين إلى 3 رغبات بهامش أمان (+0.50 نقطة أو أكثر) لتفادي التوجيه الآلي.'
    });
  } else if (counts.safe === 1 && counts.total >= 6) {
    score -= 10;
    alerts.push({
      level: 'warning',
      title: 'خيار آمن واحد فقط في البطاقة',
      text: 'إضافة خيار آمن ثانٍ تمنحك أماناً أكبر في حال ارتفاع معدلات القبول هذا الموسم.'
    });
  }

  if (counts.localSafe === 0 && counts.total >= 4) {
    score -= 10;
    alerts.push({
      level: 'info',
      title: 'نصيحة جغرافية: أضف خياراً محلياً آمناً في ولايتك',
      text: 'تضمين تخصص جامعي محلي مضمون في ذيل البطاقة (المراتب 8–10) يحمي ترتيبك داخل الدائرة الجغرافية.'
    });
  }

  // Check ordering sanity: safe choices placed before ambitious ones
  const firstSafeIdx = items.findIndex((i) => i.riskTier === 'safe');
  const lastAmbitiousIdx = items.map((i) => i.riskTier).lastIndexOf('ambitious');
  if (firstSafeIdx !== -1 && lastAmbitiousIdx !== -1 && firstSafeIdx < lastAmbitiousIdx) {
    alerts.push({
      level: 'info',
      title: 'ملاحظة حول ترتيب الرغبات',
      text: 'يُفضل عادةً وضع الرغبات الطموحة والمرغوبة جداً في المراتب الأولى (1–4)، ثم الواقعية، ثم الآمنة والمضمونة في آخر البطاقة.'
    });
  }

  score = clamp(score, 0, 100);
  if (counts.safe === 0 || counts.blocked > 0) health = 'danger';
  else if (counts.total < 6 || counts.safe < 2) health = 'warning';
  else health = 'excellent';

  const summary =
    health === 'excellent'
      ? 'بطاقة رغبات متوازنة وممتازة تجمع بين الطموح والأمان.'
      : health === 'warning'
      ? 'بطاقة جيدة لكنها تحتاج لبعض التعديل لرفع نسبة الأمان.'
      : 'تنبيه: بطاقة الرغبات غير متوازنة وقد تعرضك لخطر التوجيه الآلي.';

  return { items, counts, alerts, health, score, summary };
}

/**
 * Smart Orientation Advisor — builds a balanced 10-choice recommended wishlist
 * based on student's stream, scores, wilaya, interests, and mobility preference.
 */
export function generateAdvisorRecommendations(evaluatedList, prefs = {}) {
  const {
    interests = [],
    mobility = 'any', // 'any' | 'national_prefer' | 'local_only'
    goal = 'balanced' // 'balanced' | 'prestige' | 'teaching' | 'fast_job'
  } = prefs;

  const eligible = evaluatedList.filter((item) => {
    if (item.riskTier === 'blocked') return false;
    if (mobility === 'local_only' && item.scope === 'national') return false;
    return true;
  });

  const scored = eligible.map((item) => {
    let pts = 0;

    // 1. Interest match (strongest signal)
    if (interests.length > 0) {
      const matches = item.interests.filter((i) => interests.includes(i)).length;
      pts += matches * 40;
    } else {
      pts += 15;
    }

    // 2. Priority 1 advantage
    if (item.effectivePriority === 1) pts += 18;
    else if (item.effectivePriority === 2) pts += 8;

    // 3. Goal alignment
    if (goal === 'prestige' && (item.pathway === 'higher_school' || item.pathway === 'medical' || item.pathway === 'dual')) pts += 22;
    if (goal === 'teaching' && item.pathway === 'ens_school') pts += 30;
    if (goal === 'fast_job' && (item.pathway === 'institute' || item.pathway === 'dual' || item.pathway === 'ens_school' || item.pathway === 'medical')) pts += 20;

    // 4. Mobility preference
    if (mobility === 'national_prefer' && item.scope === 'national') pts += 12;
    if (mobility === 'local_only' && item.scope === 'local') pts += 15;

    // 5. Realistic proximity bonus (avoid wildly unreachable choices)
    if (item.diff >= 0 && item.diff <= 2.0) pts += 16;
    else if (item.diff > 2.0) pts += 10;
    else if (item.diff >= -0.5) pts += 12;
    else if (item.diff >= -1.2) pts += 2;
    else pts -= 35;

    // 6. Stability bonus
    if (item.trend.direction === 'falling') pts += 4;
    if (item.trend.direction === 'rising' && item.diff < 0.2) pts -= 5;

    return { item, advisorScore: pts };
  });

  scored.sort((a, b) => b.advisorScore - a.advisorScore);

  const stretch = scored
    .filter((s) => s.item.diff < 0 && s.item.diff >= -0.75)
    .slice(0, 2)
    .map((s) => ({ ...s.item, bucket: 'stretch', bucketLabel: 'طموح مدروس' }));

  const target = scored
    .filter((s) => s.item.diff >= 0 && s.item.diff < 0.85)
    .slice(0, 4)
    .map((s) => ({ ...s.item, bucket: 'target', bucketLabel: 'واقعي ومناسب' }));

  const safePool = scored.filter((s) => s.item.diff >= 0.85);
  const safeFallback = safePool.length >= 4 ? safePool : scored.filter((s) => s.item.diff >= 0.35);

  const chosenIds = new Set([...stretch, ...target].map((x) => x.id));
  const safe = [];
  for (const s of safeFallback) {
    if (chosenIds.has(s.item.id)) continue;
    safe.push({ ...s.item, bucket: 'safe', bucketLabel: 'آمن ومضمون' });
    chosenIds.add(s.item.id);
    if (safe.length >= 4) break;
  }

  // Fill up to 10 with best remaining non-rejected items
  const combined = [...stretch, ...target, ...safe];
  for (const s of scored) {
    if (combined.length >= 10) break;
    if (chosenIds.has(s.item.id)) continue;
    if (s.item.diff < -0.9 && combined.length >= 6) continue;
    const bucket = s.item.diff >= 0.5 ? 'safe' : s.item.diff >= 0 ? 'target' : 'stretch';
    const bucketLabel = bucket === 'safe' ? 'آمن ومضمون' : bucket === 'target' ? 'واقعي ومناسب' : 'طموح مدروس';
    combined.push({ ...s.item, bucket, bucketLabel });
    chosenIds.add(s.item.id);
  }

  // Sort final wishlist strategically: stretch -> target -> safe (highest cutoff to safest)
  const bucketRank = { stretch: 1, target: 2, safe: 3 };
  combined.sort((a, b) => {
    if (bucketRank[a.bucket] !== bucketRank[b.bucket]) return bucketRank[a.bucket] - bucketRank[b.bucket];
    return b.targetCutoff - a.targetCutoff;
  });

  return {
    recommendations: combined.slice(0, 10),
    counts: {
      stretch: combined.filter((x) => x.bucket === 'stretch').length,
      target: combined.filter((x) => x.bucket === 'target').length,
      safe: combined.filter((x) => x.bucket === 'safe').length
    }
  };
}
