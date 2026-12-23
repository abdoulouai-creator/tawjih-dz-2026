// ============================================================================
// Tawjih DZ v2 — Interactive Client Application Controller
// Features: Simulator, Smart Advisor, Side-by-Side Comparison, Wishlist Balance
// Analyzer, localStorage Auto-Save, Strict Input Validation, SVG Charts & A4 PDF
// ============================================================================

import {
  YEARS,
  BAC_STATS,
  STREAMS,
  TM_BRANCHES,
  SUBJECTS,
  PATHWAYS,
  INTEREST_GROUPS,
  WILAYAS
} from './data.js';

import {
  validateGradeInput,
  getWilayaByCode,
  evaluateAllSpecialties,
  computeStreamSummaryWeighted,
  analyzeWishlist,
  generateAdvisorRecommendations
} from './engine.js';

const STORAGE_KEY = 'tawjih_dz_v2_state';

const DEFAULT_STATE = {
  activeTab: 'simulator',
  stream: 'SE',
  tmBranch: 'TM_GC',
  generalAvg: 14.5,
  grades: {},
  useWeighted: true,
  wilayaCode: '16',
  yearKey: 'unified',
  pathway: 'all',
  scopeFilter: 'all',
  priorityMode: 'auto',
  statusFilter: 'all',
  search: '',
  sortBy: 'default',
  wishlist: [],
  compareA: 'med-nat',
  compareB: 'esi-alg',
  advisorPrefs: {
    interests: ['cs_ai', 'engineering'],
    mobility: 'any',
    goal: 'balanced'
  }
};

let state = loadState();
let evaluatedCache = [];
let searchTimer = null;
let mobileFiltersOpen = false;
const PAGE_SIZE = 60;
let visibleLimit = PAGE_SIZE;

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    const merged = {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      grades: parsed.grades && typeof parsed.grades === 'object' ? parsed.grades : {},
      wishlist: Array.isArray(parsed.wishlist) ? parsed.wishlist.slice(0, 10) : [],
      advisorPrefs: {
        ...DEFAULT_STATE.advisorPrefs,
        ...(parsed.advisorPrefs || {})
      }
    };
    const vAvg = validateGradeInput(merged.generalAvg, { required: true, min: 0, max: 20 });
    merged.generalAvg = vAvg.valid ? vAvg.value : 14.5;
    // Sanitize saved grades
    const cleanGrades = {};
    for (const [k, v] of Object.entries(merged.grades)) {
      const check = validateGradeInput(v, { required: false, min: 0, max: 20 });
      if (check.valid && check.value !== null) cleanGrades[k] = check.value;
    }
    merged.grades = cleanGrades;
    return merged;
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in restricted browsing modes
  }
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2600);
}

function scopeBadge(scope) {
  if (scope === 'national') return '<span class="badge badge-nat">تسجيل وطني</span>';
  if (scope === 'regional') return '<span class="badge badge-reg">قطب جهوي</span>';
  return '<span class="badge badge-loc">دائرة محلية</span>';
}

function statusBadge(item) {
  const map = {
    safe: 'badge-safe',
    accepted: 'badge-accepted',
    close: 'badge-close',
    rejected: 'badge-rejected',
    condition_failed: 'badge-blocked'
  };
  return `<span class="badge ${map[item.statusKey] || 'badge-loc'}">${esc(item.statusLabel)}</span>`;
}

function trendBadge(trend) {
  const cls =
    trend.direction === 'rising'
      ? 'trend-rising'
      : trend.direction === 'falling'
      ? 'trend-falling'
      : 'trend-stable';
  const sign = trend.deltaRecent > 0 ? '+' : '';
  return `<span class="trend-pill ${cls}" title="تغير متوسط 2024–2026 مقارنة بـ 2019–2021 (${sign}${trend.deltaRecent.toFixed(2)})">${trend.arrow} ${trend.label}</span>`;
}

function buildSparkline(historySeries, userScore) {
  const vals = YEARS.map((y) => historySeries[y]);
  const allVals = [...vals, userScore];
  const minV = Math.min(...allVals) - 0.3;
  const maxV = Math.max(...allVals) + 0.3;
  const range = Math.max(0.5, maxV - minV);
  const w = 72;
  const h = 24;
  const pts = vals
    .map((v, idx) => {
      const x = (idx / (vals.length - 1)) * (w - 4) + 2;
      const y = h - 3 - ((v - minV) / range) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const uY = h - 3 - ((userScore - minV) / range) * (h - 6);
  return `<svg class="sparkline-svg" viewBox="0 0 ${w} ${h}" aria-hidden="true">
    <line x1="2" y1="${uY.toFixed(1)}" x2="${w - 2}" y2="${uY.toFixed(1)}" stroke="#10b981" stroke-width="1" stroke-dasharray="2,2" opacity="0.7" />
    <polyline fill="none" stroke="#0f766e" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" points="${pts}" />
  </svg>`;
}

function conditionBadgesHtml(conditionsInfo) {
  if (!conditionsInfo.items.length) return '';
  return conditionsInfo.items
    .map((c) => {
      const cls =
        c.status === 'passed'
          ? 'badge-cond-ok'
          : c.status === 'failed'
          ? 'badge-cond-fail'
          : c.status === 'unverified'
          ? 'badge-cond-warn'
          : 'badge-cond-spec';
      const icon =
        c.status === 'passed' ? '✓' : c.status === 'failed' ? '✗' : c.status === 'unverified' ? '!' : '★';
      return `<span class="badge ${cls}" title="${esc(c.detail)}">${icon} ${esc(c.label)}</span>`;
    })
    .join('');
}

// ==================== Populate Static Selectors ====================
function populateSelectors() {
  const streamSel = document.getElementById('streamSelect');
  streamSel.innerHTML =
    '<option value="all">جميع الشعب</option>' +
    STREAMS.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');

  const tmSel = document.getElementById('tmBranchSelect');
  tmSel.innerHTML = TM_BRANCHES.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join('');

  const wilayaSel = document.getElementById('wilayaSelect');
  wilayaSel.innerHTML =
    '<option value="all">جميع الولايات (58 ولاية — عرض مرجعي)</option>' +
    WILAYAS.map((w) => `<option value="${w.code}">${w.code} - ${esc(w.name)}</option>`).join('');

  const yearSel = document.getElementById('yearSelect');
  yearSel.innerHTML =
    '<option value="unified">قاعدة موحدة (2019–2026)</option>' +
    [...YEARS].reverse().map((y) => `<option value="${y}">دورة بكالوريا ${y}</option>`).join('');

  const pathwaySel = document.getElementById('pathwaySelect');
  pathwaySel.innerHTML = PATHWAYS.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');

  syncControlsFromState();
}

function syncControlsFromState() {
  document.getElementById('streamSelect').value = state.stream;
  document.getElementById('tmBranchSelect').value = state.tmBranch;
  document.getElementById('tmBranchWrap').style.display = state.stream === 'TM' ? 'flex' : 'none';
  document.getElementById('avgInput').value = state.generalAvg.toFixed(2);
  document.getElementById('wilayaSelect').value = state.wilayaCode;
  document.getElementById('yearSelect').value = String(state.yearKey);
  document.getElementById('pathwaySelect').value = state.pathway;
  document.getElementById('scopeSelect').value = state.scopeFilter;
  document.getElementById('prioritySelect').value = state.priorityMode;
  document.getElementById('statusSelect').value = state.statusFilter;
  document.getElementById('searchInput').value = state.search;
  document.getElementById('sortSelect').value = state.sortBy;
  document.getElementById('useWeightedCheckbox').checked = !!state.useWeighted;

  document.getElementById('advisorMobility').value = state.advisorPrefs.mobility;
  document.getElementById('advisorGoal').value = state.advisorPrefs.goal;

  // Sync active tab
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${state.activeTab}`);
  });
}

// ==================== Main Render Pipeline ====================
function recalculateAndRender() {
  evaluatedCache = evaluateAllSpecialties(state);
  renderWilayaHint();
  renderWeightedSummaryBar();
  renderHeaderWishlistBadge();

  if (state.activeTab === 'simulator') {
    renderSimulator();
  } else if (state.activeTab === 'advisor') {
    renderAdvisor();
  } else if (state.activeTab === 'compare') {
    renderCompare();
  } else if (state.activeTab === 'wishlist') {
    renderWishlistTab();
  }
}

function renderWilayaHint() {
  const hint = document.getElementById('wilayaHint');
  const w = getWilayaByCode(state.wilayaCode);
  if (!w) {
    hint.innerHTML =
      '<span>📍 <strong>التغطية الجغرافية:</strong> جميع الولايات الـ 58. اختر ولاية البكالوريا لتحديد جامعتك المحلية والقطب الجهوي للمدارس العليا للأساتذة بدقة.</span>';
    return;
  }
  const offsetText =
    w.offset > 0
      ? `طلب مرتفع نسبياً (+${w.offset.toFixed(2)} محلياً)`
      : w.offset < 0
      ? `مرونة تنافسية محلية (${w.offset.toFixed(2)})`
      : 'معدل مرجعي متوازن';
  hint.innerHTML = `
    <span>🏛️ <strong>الجامعة المحلية:</strong> ${esc(w.uni)}</span>
    <span>🎓 <strong>قطب الأساتذة (ENS):</strong> ${esc(w.ensPole)}</span>
    <span>🩺 <strong>قطب الطب:</strong> ${esc(w.medPole)}</span>
    <span>📊 <strong>المؤشر الجهوي:</strong> ${esc(offsetText)}</span>
  `;
}

// Always updates dynamically whenever stream, TM branch, general average, or grades change!
function renderWeightedSummaryBar() {
  const summary = computeStreamSummaryWeighted(
    state.stream,
    state.tmBranch,
    state.generalAvg,
    state.grades
  );
  const labelEl = document.getElementById('weightedLabel');
  const badgeEl = document.getElementById('weightedBadgeValue');
  const subEl = document.getElementById('weightedSubnote');
  const enteredCount = Object.keys(state.grades).length;

  labelEl.textContent = `المعدل الموزون المرجعي — ${summary.label}:`;
  badgeEl.textContent = summary.hasGrades ? summary.value.toFixed(2) : `${state.generalAvg.toFixed(2)} (عام)`;
  subEl.textContent = summary.hasGrades
    ? `${summary.detail} • عدد العلامات المدخلة: ${enteredCount}`
    : summary.detail;
}

function renderHeaderWishlistBadge() {
  const analysis = analyzeWishlist(state.wishlist, evaluatedCache);
  const pills = document.querySelectorAll('.js-wishlist-count');
  pills.forEach((p) => {
    p.textContent = `${state.wishlist.length}/10`;
    p.classList.remove('warn', 'danger');
    if (analysis.health === 'danger') p.classList.add('danger');
    else if (analysis.health === 'warning') p.classList.add('warn');
  });
}

function getFilteredSpecialties() {
  const q = state.search.trim().toLowerCase();
  let list = evaluatedCache.filter((item) => {
    if (state.pathway !== 'all' && item.pathway !== state.pathway) return false;
    if (state.scopeFilter !== 'all' && item.scope !== state.scopeFilter) return false;
    if (state.statusFilter === 'accepted_only' && item.statusKey !== 'safe' && item.statusKey !== 'accepted') return false;
    if (state.statusFilter === 'safe_only' && item.statusKey !== 'safe') return false;
    if (state.statusFilter === 'close_only' && item.statusKey !== 'close') return false;
    if (state.statusFilter === 'blocked_only' && item.statusKey !== 'condition_failed') return false;
    if (q) {
      const hay = `${item.name} ${item.frName || ''} ${item.codeFil || ''} ${item.resolvedInstitution} ${item.careers} ${item.degree}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (state.sortBy === 'cutoff_desc') {
    list = [...list].sort((a, b) => b.targetCutoff - a.targetCutoff);
  } else if (state.sortBy === 'cutoff_asc') {
    list = [...list].sort((a, b) => a.targetCutoff - b.targetCutoff);
  } else if (state.sortBy === 'diff_desc') {
    list = [...list].sort((a, b) => b.diff - a.diff);
  } else if (state.sortBy === 'priority') {
    list = [...list].sort((a, b) => a.effectivePriority - b.effectivePriority || b.diff - a.diff);
  }
  return list;
}

function renderSimulator() {
  const list = getFilteredSpecialties();

  // KPIs
  const totalCount = list.length;
  const acceptedCount = list.filter((x) => x.statusKey === 'safe' || x.statusKey === 'accepted').length;
  const safeCount = list.filter((x) => x.statusKey === 'safe').length;
  const closeCount = list.filter((x) => x.statusKey === 'close').length;
  const blockedCount = list.filter((x) => x.statusKey === 'condition_failed').length;

  document.getElementById('kpiTotal').textContent = String(totalCount);
  document.getElementById('kpiTotalSub').textContent =
    blockedCount > 0 ? `منها ${blockedCount} بشرط مادة غير مستوفى` : 'وفق الشعبة والولاية والفلاتر';

  document.getElementById('kpiAccepted').textContent = String(acceptedCount);
  document.getElementById('kpiAcceptedSub').textContent = `منها ${safeCount} خياراً آمناً (+0.50 فأكثر)`;

  document.getElementById('kpiClose').textContent = String(closeCount);
  document.getElementById('kpiCloseSub').textContent = 'خيارات طموحة قريبة من العتبة';

  const statYear = state.yearKey === 'unified' ? 2026 : Number(state.yearKey);
  const bac = BAC_STATS[statYear] || BAC_STATS[2026];
  document.getElementById('kpiBacVal').textContent = bac.passed
    ? `${bac.passed.toLocaleString('en-US')} (${statYear})`
    : `${bac.rate.toFixed(2)}% (${statYear})`;
  document.getElementById('kpiBacSub').textContent = bac.passed
    ? `نسبة ${bac.rate.toFixed(2)}% من ${bac.candidates.toLocaleString('en-US')} مترشحاً`
    : `${bac.note}`;

  const shownList = list.slice(0, visibleLimit);
  const remaining = list.length - shownList.length;

  document.getElementById('resultsSummaryText').textContent =
    remaining > 0
      ? `عرض ${shownList.length} من أصل ${totalCount} تخصصاً مطابقاً (${evaluatedCache.length} متاحة لشعبتك)`
      : `عرض ${totalCount} تخصصاً من أصل ${evaluatedCache.length} متاحة لشعبتك`;

  const tbody = document.getElementById('specTableBody');
  const mobileWrap = document.getElementById('mobileCardsWrap');

  if (list.length === 0) {
    const emptyHtml = `
      <div style="padding:36px 16px; text-align:center; color:var(--ink-muted);">
        <div style="font-size:1.8rem; margin-bottom:8px;">🔎</div>
        <strong>لا توجد تخصصات مطابقة لمعايير التصفية الحالية.</strong>
        <p style="margin:6px 0 0; font-size:0.84rem;">جرّب مسح كلمة البحث أو اختيار «جميع المسارات».</p>
      </div>`;
    tbody.innerHTML = `<tr><td colspan="7">${emptyHtml}</td></tr>`;
    mobileWrap.innerHTML = emptyHtml;
    return;
  }

  const wishSet = new Set(state.wishlist);
  const loadMoreHtml =
    remaining > 0
      ? `<div class="load-more-bar">
          <button type="button" class="btn btn-outline btn-sm" data-action="load-more">عرض ${Math.min(PAGE_SIZE, remaining)} تخصصاً إضافياً (تبقّى ${remaining})</button>
          <button type="button" class="btn btn-primary btn-sm" data-action="load-all">عرض الكل (${totalCount})</button>
        </div>`
      : '';

  // Desktop Table
  tbody.innerHTML =
    shownList
      .map((item) => {
        const inWish = wishSet.has(item.id);
        const diffCls = item.diff >= 0 ? 'diff-pos' : item.diff >= -0.5 ? 'diff-warn' : 'diff-neg';
        const diffTxt = `${item.diff >= 0 ? '+' : ''}${item.diff.toFixed(2)}`;
        const codeTag = item.codeFil && !item.codeFil.startsWith('APP-')
          ? `<span class="badge badge-code num" title="الرمز الوزاري الرسمي">${esc(item.codeFil)}</span>`
          : '';
        const officialTag = item.cutoffs.isOfficial2026
          ? '<span class="badge badge-official" title="معدل رسمي مستخرج من ملف توجيه بكالوريا 2026">رسمي 2026</span>'
          : '';
        const frSubtitle = item.frName ? `<div class="spec-fr" dir="ltr">${esc(item.frName)}</div>` : '';
        return `
      <tr>
        <td>
          <div class="spec-name">${esc(item.name)}</div>
          ${frSubtitle}
          <div class="spec-inst">${esc(item.resolvedInstitution)} • ${esc(item.duration)}</div>
          <div class="spec-badges">
            ${scopeBadge(item.scope)}
            ${officialTag}
            ${codeTag}
            ${conditionBadgesHtml(item.conditionsInfo)}
          </div>
        </td>
        <td class="cutoff-cell">
          <div class="cutoff-main num">${item.targetCutoff.toFixed(2)}</div>
          <div class="cutoff-sub">${esc(item.priorityGapNote)}</div>
          <div class="cutoff-sub num" title="معدلات الأولويات الثلاث">أ1: ${item.cutoffs.min1.toFixed(2)} | أ2: ${item.cutoffs.min2.toFixed(2)} | أ3: ${item.cutoffs.min3.toFixed(2)}</div>
        </td>
        <td>
          <button type="button" class="score-trigger" data-action="formula" data-id="${item.id}" title="اضغط لعرض طريقة الحساب بالتفصيل">
            <span class="num">${item.scoreInfo.score.toFixed(2)}</span>
            <small>${esc(item.scoreInfo.formulaShort)} ⓘ</small>
          </button>
        </td>
        <td class="num ${diffCls}">${diffTxt}</td>
        <td>${statusBadge(item)}</td>
        <td>
          ${trendBadge(item.trend)}
          ${buildSparkline(item.historySeries, item.scoreInfo.score)}
        </td>
        <td>
          <div class="row-actions">
            <button type="button" class="btn btn-xs ${inWish ? 'btn-dark' : 'btn-primary'}" data-action="wish" data-id="${item.id}">
              ${inWish ? '✓ مضاف' : '+ رغبة'}
            </button>
            <button type="button" class="btn btn-xs btn-outline" data-action="trend" data-id="${item.id}">2019–2026</button>
            <button type="button" class="btn btn-xs btn-outline" data-action="compare" data-id="${item.id}">قارن</button>
          </div>
        </td>
      </tr>`;
      })
      .join('') +
    (loadMoreHtml ? `<tr><td colspan="7">${loadMoreHtml}</td></tr>` : '');

  // Mobile Cards
  mobileWrap.innerHTML =
    shownList
      .map((item) => {
        const inWish = wishSet.has(item.id);
        const diffCls = item.diff >= 0 ? 'diff-pos' : item.diff >= -0.5 ? 'diff-warn' : 'diff-neg';
        const diffTxt = `${item.diff >= 0 ? '+' : ''}${item.diff.toFixed(2)}`;
        const codeTag = item.codeFil && !item.codeFil.startsWith('APP-')
          ? `<span class="badge badge-code num">${esc(item.codeFil)}</span>`
          : '';
        const officialTag = item.cutoffs.isOfficial2026
          ? '<span class="badge badge-official">رسمي 2026</span>'
          : '';
        return `
      <article class="spec-card">
        <div class="spec-card-head">
          <div>
            <div class="spec-name">${esc(item.name)}</div>
            <div class="spec-inst">${esc(item.resolvedInstitution)}</div>
          </div>
          ${statusBadge(item)}
        </div>
        <div class="spec-badges">
          ${scopeBadge(item.scope)}
          ${officialTag}
          ${codeTag}
          ${trendBadge(item.trend)}
          ${conditionBadgesHtml(item.conditionsInfo)}
        </div>
        <div class="spec-card-metrics">
          <div><span>معدل القبول (أ${item.effectivePriority})</span><strong class="num">${item.targetCutoff.toFixed(2)}</strong></div>
          <div><span>معدلك المحتسب</span><strong class="num">${item.scoreInfo.score.toFixed(2)}</strong></div>
          <div><span>الفارق</span><strong class="num ${diffCls}">${diffTxt}</strong></div>
        </div>
        <div style="font-size:0.76rem; color:var(--ink-muted); margin-bottom:6px;">
          ${esc(item.scoreInfo.breakdown)}
        </div>
        <div class="spec-card-foot">
          <button type="button" class="btn btn-sm ${inWish ? 'btn-dark' : 'btn-primary'}" style="flex:1;" data-action="wish" data-id="${item.id}">
            ${inWish ? '✓ في بطاقة الرغبات' : '+ أضف للرغبات'}
          </button>
          <button type="button" class="btn btn-sm btn-outline" data-action="trend" data-id="${item.id}">التطور</button>
          <button type="button" class="btn btn-sm btn-outline" data-action="compare" data-id="${item.id}">قارن</button>
        </div>
      </article>`;
      })
      .join('') + loadMoreHtml;
}

// ==================== Smart Orientation Advisor ====================
function renderAdvisor() {
  const chipsWrap = document.getElementById('interestChips');
  chipsWrap.innerHTML = INTEREST_GROUPS.map((g) => {
    const selected = state.advisorPrefs.interests.includes(g.id);
    return `<button type="button" class="interest-chip ${selected ? 'selected' : ''}" data-interest="${g.id}">
      <span>${g.icon}</span>
      <span>${esc(g.label)}</span>
    </button>`;
  }).join('');

  const { recommendations, counts } = generateAdvisorRecommendations(evaluatedCache, state.advisorPrefs);
  const summaryEl = document.getElementById('advisorSummary');
  summaryEl.innerHTML = `
    <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px;">
      <div>
        <strong>بطاقة مقترحة متوازنة (${recommendations.length} رغبات):</strong>
        <span class="badge badge-close">طموح مدروس: ${counts.stretch}</span>
        <span class="badge badge-accepted">واقعي: ${counts.target}</span>
        <span class="badge badge-safe">آمن ومضمون: ${counts.safe}</span>
      </div>
      <button type="button" class="btn btn-primary" id="applyAdvisorBtn" ${recommendations.length === 0 ? 'disabled' : ''}>
        ✓ اعتماد هذه القائمة في بطاقة الرغبات
      </button>
    </div>
  `;

  const listEl = document.getElementById('advisorResults');
  if (recommendations.length === 0) {
    listEl.innerHTML = '<p style="color:var(--ink-muted);">لم يتم العثور على خيارات مطابقة؛ جرّب توسيع خيار التنقل الجغرافي أو الميول.</p>';
    return;
  }

  listEl.innerHTML = recommendations
    .map((item, idx) => {
      const bucketBadge =
        item.bucket === 'safe'
          ? '<span class="badge badge-safe">آمن ومضمون</span>'
          : item.bucket === 'target'
          ? '<span class="badge badge-accepted">واقعي ومناسب</span>'
          : '<span class="badge badge-close">طموح مدروس</span>';
      const diffTxt = `${item.diff >= 0 ? '+' : ''}${item.diff.toFixed(2)}`;
      return `
      <div class="advisor-item">
        <div style="display:flex; align-items:flex-start; gap:10px; flex:1; min-width:220px;">
          <span class="advisor-rank num">${idx + 1}</span>
          <div>
            <div class="spec-name">${esc(item.name)}</div>
            <div class="spec-inst">${esc(item.resolvedInstitution)} • ${esc(item.priorityGapNote)}</div>
            <div class="spec-badges">${bucketBadge} ${scopeBadge(item.scope)} ${trendBadge(item.trend)}</div>
          </div>
        </div>
        <div style="text-align:left; font-size:0.84rem;">
          <div>معدلك: <strong class="num">${item.scoreInfo.score.toFixed(2)}</strong> | القبول: <strong class="num">${item.targetCutoff.toFixed(2)}</strong></div>
          <div>الفارق: <strong class="num ${item.diff >= 0 ? 'diff-pos' : 'diff-warn'}">${diffTxt}</strong></div>
        </div>
      </div>`;
    })
    .join('');

  const applyBtn = document.getElementById('applyAdvisorBtn');
  if (applyBtn) {
    applyBtn.onclick = () => {
      state.wishlist = recommendations.map((r) => r.id).slice(0, 10);
      saveState();
      renderHeaderWishlistBadge();
      showToast(`تم اعتماد ${state.wishlist.length} رغبات متوازنة في بطاقة الرغبات!`);
      switchTab('wishlist');
    };
  }
}

// ==================== Side-by-Side Comparison ====================
function renderCompare() {
  const selA = document.getElementById('compareSelectA');
  const selB = document.getElementById('compareSelectB');

  const optionsHtml = evaluatedCache
    .map((item) => `<option value="${item.id}">${esc(item.name)} (${item.targetCutoff.toFixed(2)})</option>`)
    .join('');

  selA.innerHTML = optionsHtml;
  selB.innerHTML = optionsHtml;

  if (!evaluatedCache.some((x) => x.id === state.compareA) && evaluatedCache[0]) {
    state.compareA = evaluatedCache[0].id;
  }
  if (!evaluatedCache.some((x) => x.id === state.compareB) && evaluatedCache[1]) {
    state.compareB = evaluatedCache[1].id;
  }

  selA.value = state.compareA;
  selB.value = state.compareB;

  const itemA = evaluatedCache.find((x) => x.id === state.compareA);
  const itemB = evaluatedCache.find((x) => x.id === state.compareB);
  const grid = document.getElementById('compareGrid');
  const chartBox = document.getElementById('compareChartBox');

  if (!itemA || !itemB) {
    grid.innerHTML = '<p style="color:var(--ink-muted);">اختر تخصصين للمقارنة بينهما.</p>';
    chartBox.innerHTML = '';
    return;
  }

  const renderCol = (item, cls, colorLabel) => {
    const diffTxt = `${item.diff >= 0 ? '+' : ''}${item.diff.toFixed(2)}`;
    const condText = item.conditionsInfo.items.length
      ? item.conditionsInfo.items.map((c) => c.label).join(' • ')
      : 'لا توجد شروط إقصائية خاصة';
    return `
      <div class="compare-col ${cls}">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:10px;">
          <div>
            <span class="badge ${cls === 'col-a' ? 'badge-safe' : 'badge-accepted'}">${colorLabel}</span>
            <h3 style="margin:6px 0 2px; font-size:1.05rem;">${esc(item.name)}</h3>
            <div style="font-size:0.8rem; color:var(--ink-muted);">${esc(item.resolvedInstitution)}</div>
          </div>
          ${statusBadge(item)}
        </div>
        <div class="compare-row"><span>معدلك المحتسب</span><strong class="num">${item.scoreInfo.score.toFixed(2)}</strong></div>
        <div class="compare-row"><span>صيغة الحساب</span><strong>${esc(item.scoreInfo.formulaShort)}</strong></div>
        <div class="compare-row"><span>معدل القبول (${item.priorityGapNote})</span><strong class="num">${item.targetCutoff.toFixed(2)}</strong></div>
        <div class="compare-row"><span>الفارق عن العتبة</span><strong class="num ${item.diff >= 0 ? 'diff-pos' : 'diff-neg'}">${diffTxt}</strong></div>
        <div class="compare-row"><span>معدلات الأولويات (أ1 / أ2 / أ3)</span><strong class="num">${item.cutoffs.min1.toFixed(2)} / ${item.cutoffs.min2.toFixed(2)} / ${item.cutoffs.min3.toFixed(2)}</strong></div>
        <div class="compare-row"><span>الاتجاه التاريخي (2019–2026)</span><strong>${trendBadge(item.trend)} (متوسط ${item.trend.avg.toFixed(2)})</strong></div>
        <div class="compare-row"><span>النطاق الجغرافي</span><strong>${scopeBadge(item.scope)}</strong></div>
        <div class="compare-row"><span>المدة والشهادة</span><strong>${esc(item.duration)} — ${esc(item.degree)}</strong></div>
        <div class="compare-row"><span>الشروط الخاصة</span><strong>${esc(condText)}</strong></div>
        <div class="compare-row"><span>الآفاق المهنية</span><strong>${esc(item.careers)}</strong></div>
        <div style="margin-top:10px; font-size:0.78rem; background:var(--surface-subtle); padding:8px 10px; border-radius:8px; color:var(--ink-secondary);">
          <strong>تفاصيل حسابك:</strong> ${esc(item.scoreInfo.breakdown)}
        </div>
      </div>`;
  };

  grid.innerHTML = renderCol(itemA, 'col-a', 'التخصص الأول') + renderCol(itemB, 'col-b', 'التخصص الثاني');
  chartBox.innerHTML = buildDualTrendChartSvg(itemA, itemB);
}

function buildDualTrendChartSvg(itemA, itemB) {
  const valsA = YEARS.map((y) => itemA.historySeries[y]);
  const valsB = YEARS.map((y) => itemB.historySeries[y]);
  const all = [...valsA, ...valsB, itemA.scoreInfo.score, itemB.scoreInfo.score];
  const minV = Math.floor((Math.min(...all) - 0.5) * 2) / 2;
  const maxV = Math.ceil((Math.max(...all) + 0.5) * 2) / 2;
  const range = Math.max(1, maxV - minV);

  const W = 720;
  const H = 260;
  const padL = 46;
  const padR = 24;
  const padT = 22;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xPos = (idx) => padL + (idx / (YEARS.length - 1)) * plotW;
  const yPos = (v) => padT + plotH - ((v - minV) / range) * plotH;

  const lineA = valsA.map((v, i) => `${xPos(i).toFixed(1)},${yPos(v).toFixed(1)}`).join(' ');
  const lineB = valsB.map((v, i) => `${xPos(i).toFixed(1)},${yPos(v).toFixed(1)}`).join(' ');

  const gridLines = [];
  const steps = 4;
  for (let i = 0; i <= steps; i++) {
    const val = minV + (range * i) / steps;
    const y = yPos(val);
    gridLines.push(`
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />
      <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#64748b">${val.toFixed(1)}</text>
    `);
  }

  const xLabels = YEARS.map(
    (y, i) => `<text x="${xPos(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="11" font-weight="700" fill="#475569">${y}</text>`
  ).join('');

  const dotsA = valsA
    .map((v, i) => `<circle cx="${xPos(i).toFixed(1)}" cy="${yPos(v).toFixed(1)}" r="4" fill="#0f766e" /><title>${itemA.name} (${YEARS[i]}): ${v.toFixed(2)}</title>`)
    .join('');
  const dotsB = valsB
    .map((v, i) => `<circle cx="${xPos(i).toFixed(1)}" cy="${yPos(v).toFixed(1)}" r="4" fill="#2563eb" /><title>${itemB.name} (${YEARS[i]}): ${v.toFixed(2)}</title>`)
    .join('');

  const uY = yPos(state.generalAvg);

  return `
    <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px;">
      <strong style="font-size:0.95rem;">المقارنة التاريخية لمعدلات القبول (2019–2026)</strong>
      <div style="display:flex; flex-wrap:wrap; gap:12px; font-size:0.8rem;">
        <span style="color:#0f766e; font-weight:700;">● ${esc(itemA.name)}</span>
        <span style="color:#2563eb; font-weight:700;">● ${esc(itemB.name)}</span>
        <span style="color:#d97706; font-weight:700;">--- معدلك العام (${state.generalAvg.toFixed(2)})</span>
      </div>
    </div>
    <svg viewBox="0 0 ${W} ${H}" style="width:100%; height:auto; min-width:460px; display:block;" role="img" aria-label="مخطط مقارنة معدلات القبول 2019 إلى 2026">
      ${gridLines.join('')}
      ${xLabels}
      <line x1="${padL}" y1="${uY.toFixed(1)}" x2="${W - padR}" y2="${uY.toFixed(1)}" stroke="#d97706" stroke-width="1.6" stroke-dasharray="5,4" />
      <polyline fill="none" stroke="#0f766e" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" points="${lineA}" />
      <polyline fill="none" stroke="#2563eb" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" points="${lineB}" />
      ${dotsA}
      ${dotsB}
    </svg>
  `;
}

// ==================== Wishlist Tab & Balance Analyzer ====================
function renderWishlistTab() {
  const analysis = analyzeWishlist(state.wishlist, evaluatedCache);
  const balanceWrap = document.getElementById('wishlistBalanceCard');
  const listWrap = document.getElementById('wishlistItemsWrap');

  const meterColor =
    analysis.health === 'excellent' ? '#059669' : analysis.health === 'warning' ? '#d97706' : '#e11d48';

  balanceWrap.className = `balance-card ${analysis.health}`;
  balanceWrap.innerHTML = `
    <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px;">
      <div>
        <strong style="font-size:1rem;">مؤشر توازن بطاقة الرغبات: ${analysis.score}%</strong>
        <div style="font-size:0.86rem; margin-top:2px;">${esc(analysis.summary)}</div>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:6px;">
        <span class="badge badge-safe">آمنة: ${analysis.counts.safe}</span>
        <span class="badge badge-accepted">واقعية: ${analysis.counts.realistic}</span>
        <span class="badge badge-close">طموحة: ${analysis.counts.ambitious}</span>
        ${analysis.counts.blocked > 0 ? `<span class="badge badge-blocked">شرط غير مستوفى: ${analysis.counts.blocked}</span>` : ''}
      </div>
    </div>
    <div class="meter-track"><div class="meter-fill" style="width:${analysis.score}%; background:${meterColor};"></div></div>
    ${
      analysis.alerts.length > 0
        ? `<div class="alert-list">${analysis.alerts
            .map(
              (a) => `<div class="alert-item ${a.level}"><strong>${esc(a.title)}</strong><span>${esc(a.text)}</span></div>`
            )
            .join('')}</div>`
        : ''
    }
  `;

  if (analysis.items.length === 0) {
    listWrap.innerHTML = `
      <div style="text-align:center; padding:34px 16px; color:var(--ink-muted);">
        <div style="font-size:2rem; margin-bottom:8px;">📋</div>
        <strong>بطاقة الرغبات فارغة حالياً (0/10)</strong>
        <p style="margin:6px 0 14px; font-size:0.86rem;">أضف تخصصات من المحاكي أو استخدم «المستشار الذكي» لبناء بطاقة رغبات متوازنة تلقائياً.</p>
        <button type="button" class="btn btn-primary" id="goAdvisorFromEmpty">الذهاب إلى المستشار الذكي</button>
      </div>`;
    const btn = document.getElementById('goAdvisorFromEmpty');
    if (btn) btn.onclick = () => switchTab('advisor');
    return;
  }

  listWrap.innerHTML = analysis.items
    .map((item, idx) => {
      const diffTxt = `${item.diff >= 0 ? '+' : ''}${item.diff.toFixed(2)}`;
      return `
      <div class="wishlist-item">
        <div style="display:flex; align-items:flex-start; gap:10px; flex:1; min-width:230px;">
          <span class="advisor-rank num">${idx + 1}</span>
          <div>
            <div class="spec-name">${esc(item.name)}</div>
            <div class="spec-inst">${esc(item.resolvedInstitution)} • ${esc(item.priorityGapNote)}</div>
            <div class="spec-badges">${statusBadge(item)} ${scopeBadge(item.scope)} ${conditionBadgesHtml(item.conditionsInfo)}</div>
          </div>
        </div>
        <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px;">
          <div style="font-size:0.82rem; text-align:left;">
            <div>معدلك: <strong class="num">${item.scoreInfo.score.toFixed(2)}</strong> / عتبة: <strong class="num">${item.targetCutoff.toFixed(2)}</strong></div>
            <div>الفارق: <strong class="num ${item.diff >= 0 ? 'diff-pos' : 'diff-neg'}">${diffTxt}</strong></div>
          </div>
          <div style="display:flex; gap:4px;">
            <button type="button" class="btn btn-xs btn-outline" data-wish-move="${idx}" data-dir="-1" ${idx === 0 ? 'disabled' : ''} title="رفع لأعلى">▲</button>
            <button type="button" class="btn btn-xs btn-outline" data-wish-move="${idx}" data-dir="1" ${idx === analysis.items.length - 1 ? 'disabled' : ''} title="إنزال لأسفل">▼</button>
            <button type="button" class="btn btn-xs btn-danger-outline" data-wish-remove="${item.id}">حذف</button>
          </div>
        </div>
      </div>`;
    })
    .join('');
}

// ==================== Modals: Grades & Trend ====================
function openGradesModal() {
  const modal = document.getElementById('gradesModal');
  const body = document.getElementById('gradesModalBody');

  const streamSubjects = SUBJECTS.filter((s) => state.stream === 'all' || s.streams.includes(state.stream));
  const otherSubjects = SUBJECTS.filter((s) => !streamSubjects.includes(s));

  const renderInputs = (arr) =>
    `<div class="grades-grid">${arr
      .map((s) => {
        const val = Number.isFinite(state.grades[s.id]) ? state.grades[s.id] : '';
        return `
        <div class="field">
          <label for="grade_${s.id}">${esc(s.name)} <span style="color:var(--ink-muted); font-weight:600;">(0–20)</span></label>
          <input type="number" id="grade_${s.id}" data-subject="${s.id}" min="0" max="20" step="0.25" placeholder="مثال: 15.5" value="${val}" />
          <div class="field-error" id="err_${s.id}"></div>
        </div>`;
      })
      .join('')}</div>`;

  body.innerHTML = `
    <p style="margin:0 0 10px; font-size:0.84rem; color:var(--ink-secondary);">
      أدخل علاماتك في المواد الأساسية لحساب <strong>المعدل الموزون الدقيق لكل تخصص</strong> والتحقق تلقائياً من <strong>العلامات الإقصائية</strong> (مثل شرط الرياضيات ≥ 14 أو العلوم ≥ 14 أو الإنجليزية ≥ 12).
    </p>
    <div class="section-subhead">المواد الأساسية لشعبتك</div>
    ${renderInputs(streamSubjects)}
    ${otherSubjects.length ? `<div class="section-subhead">مواد إضافية (اختيارية)</div>${renderInputs(otherSubjects)}` : ''}
  `;

  modal.classList.add('open');
}

function saveGradesFromModal() {
  const inputs = document.querySelectorAll('#gradesModalBody input[data-subject]');
  const nextGrades = {};
  let hasError = false;

  inputs.forEach((inp) => {
    const subj = inp.dataset.subject;
    const errEl = document.getElementById(`err_${subj}`);
    const check = validateGradeInput(inp.value, { required: false, min: 0, max: 20 });
    if (!check.valid) {
      hasError = true;
      inp.classList.add('is-invalid');
      if (errEl) errEl.textContent = check.error;
    } else {
      inp.classList.remove('is-invalid');
      if (errEl) errEl.textContent = '';
      if (check.value !== null) nextGrades[subj] = check.value;
    }
  });

  if (hasError) {
    showToast('يرجى تصحيح العلامات غير الصالحة (يجب أن تكون بين 0 و 20).');
    return;
  }

  state.grades = nextGrades;
  state.useWeighted = true;
  saveState();
  document.getElementById('useWeightedCheckbox').checked = true;
  document.getElementById('gradesModal').classList.remove('open');
  recalculateAndRender();
  showToast('تم حفظ العلامات وتحديث المعدلات الموزونة والشروط الإقصائية.');
}

function openTrendModal(specId) {
  const item = evaluatedCache.find((x) => x.id === specId);
  if (!item) return;

  const modal = document.getElementById('trendModal');
  document.getElementById('trendModalTitle').textContent = `${item.name}`;

  const vals = YEARS.map((y) => item.historySeries[y]);
  const maxV = Math.max(...vals, item.scoreInfo.score, 18);
  const minV = 9.5;

  const barsHtml = YEARS.map((y) => {
    const v = item.historySeries[y];
    const pct = Math.max(8, Math.min(100, ((v - minV) / (maxV - minV)) * 100));
    const isPassed = item.scoreInfo.score >= v;
    const bac = BAC_STATS[y];
    return `
      <div style="display:grid; grid-template-columns:48px 1fr 56px 90px; align-items:center; gap:8px; margin-bottom:7px; font-size:0.83rem;">
        <strong class="num">${y}</strong>
        <div style="background:#f1f5f9; border-radius:6px; height:18px; overflow:hidden; position:relative;">
          <div style="width:${pct.toFixed(1)}%; height:100%; background:${isPassed ? '#0f766e' : '#e11d48'}; border-radius:6px;"></div>
        </div>
        <strong class="num" style="text-align:left;">${v.toFixed(2)}</strong>
        <span style="font-size:0.74rem; color:var(--ink-muted);">نجاح: ${bac.rate.toFixed(1)}%</span>
      </div>`;
  }).join('');

  const condList = item.conditionsInfo.items.length
    ? item.conditionsInfo.items
        .map((c) => `<li><strong>${esc(c.label)}:</strong> ${esc(c.detail)}</li>`)
        .join('')
    : '<li>لا توجد شروط علامة إقصائية أو مقابلة خاصة.</li>';

  document.getElementById('trendModalBody').innerHTML = `
    <div style="margin-bottom:12px;">
      <div style="font-size:0.84rem; color:var(--ink-muted); margin-bottom:6px;">${esc(item.resolvedInstitution)} • ${esc(item.duration)} • ${esc(item.degree)}</div>
      <div class="spec-badges">${statusBadge(item)} ${scopeBadge(item.scope)} ${trendBadge(item.trend)}</div>
    </div>

    <div style="background:var(--primary-soft); border:1px solid var(--primary-border); border-radius:10px; padding:11px 13px; margin-bottom:14px; font-size:0.84rem;">
      <strong>طريقة حساب معدلك لهذا التخصص:</strong><br/>
      <span>${esc(item.scoreInfo.formulaLabel)}</span><br/>
      <span style="color:var(--primary-deep); font-weight:700;">${esc(item.scoreInfo.breakdown)}</span>
    </div>

    <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-bottom:14px; text-align:center;">
      <div style="background:var(--surface-subtle); padding:8px; border-radius:8px; border:1px solid var(--border);">
        <div style="font-size:0.74rem; color:var(--ink-muted);">أدنى عتبة (8 سنوات)</div>
        <strong class="num">${item.trend.min.toFixed(2)}</strong>
      </div>
      <div style="background:var(--surface-subtle); padding:8px; border-radius:8px; border:1px solid var(--border);">
        <div style="font-size:0.74rem; color:var(--ink-muted);">متوسط 2019–2026</div>
        <strong class="num">${item.trend.avg.toFixed(2)}</strong>
      </div>
      <div style="background:var(--surface-subtle); padding:8px; border-radius:8px; border:1px solid var(--border);">
        <div style="font-size:0.74rem; color:var(--ink-muted);">أعلى عتبة</div>
        <strong class="num">${item.trend.max.toFixed(2)}</strong>
      </div>
    </div>

    <div class="section-subhead">تطور معدل القبول (${esc(item.priorityGapNote)}) مقارنة بمعدلك (${item.scoreInfo.score.toFixed(2)})</div>
    ${barsHtml}

    <div class="section-subhead">الشروط الخاصة والعلامات الإقصائية</div>
    <ul style="margin:0; padding-right:18px; font-size:0.84rem;">${condList}</ul>

    <div class="section-subhead">الآفاق المهنية</div>
    <p style="margin:0; font-size:0.84rem; color:var(--ink-secondary);">${esc(item.careers)}</p>
  `;

  modal.classList.add('open');
}

// ==================== Exports: CSV & Print-Ready A4 PDF ====================
function exportWishlistCsv() {
  const analysis = analyzeWishlist(state.wishlist, evaluatedCache);
  if (analysis.items.length === 0) {
    showToast('بطاقة الرغبات فارغة، أضف رغبات أولاً للتصدير.');
    return;
  }
  const headers = ['الترتيب', 'التخصص', 'المؤسسة الجامعية', 'النطاق', 'الأولوية', 'معدلك المحتسب', 'معدل القبول', 'الفارق', 'الحالة', 'الشروط'];
  const rows = analysis.items.map((item, idx) => [
    idx + 1,
    item.name,
    item.resolvedInstitution,
    item.scope === 'national' ? 'وطني' : item.scope === 'regional' ? 'جهوي' : 'محلي',
    `الأولوية ${item.effectivePriority}`,
    item.scoreInfo.score.toFixed(2),
    item.targetCutoff.toFixed(2),
    `${item.diff >= 0 ? '+' : ''}${item.diff.toFixed(2)}`,
    item.statusLabel,
    item.conditionsInfo.items.map((c) => c.label).join(' | ') || 'لا يوجد'
  ]);

  const csvCell = (val) => `"${String(val).replace(/"/g, '""')}"`;
  const csvBody = [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob(['\uFEFF' + csvBody], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `tawjih_wishlist_${state.stream}_2026.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast('تم تحميل ملف CSV متوافق مع Excel باللغة العربية.');
}

function printWishlistA4() {
  const analysis = analyzeWishlist(state.wishlist, evaluatedCache);
  if (analysis.items.length === 0) {
    showToast('أضف رغبات إلى بطاقتك أولاً قبل التصدير بصيغة PDF.');
    return;
  }
  const streamObj = STREAMS.find((s) => s.id === state.stream);
  const branchObj = TM_BRANCHES.find((b) => b.id === state.tmBranch);
  const wilaya = getWilayaByCode(state.wilayaCode);
  const streamText =
    state.stream === 'TM' && branchObj
      ? `${streamObj.name} (${branchObj.name})`
      : streamObj
      ? streamObj.name
      : 'جميع الشعب';

  const gradesSummary = Object.entries(state.grades)
    .map(([k, v]) => {
      const s = SUBJECTS.find((item) => item.id === k);
      return `${s ? s.name : k}: ${v}`;
    })
    .join(' | ');

  const sheet = document.getElementById('printSheet');
  sheet.innerHTML = `
    <div class="print-head">
      <div>
        <h2>بطاقة الرغبات المقترحة — محاكي التوجيه الجامعي الجزائري</h2>
        <div style="font-size:9.5pt; color:#475569;">قاعدة بيانات موحدة (2019–2026) • تقييم توازن البطاقة: ${analysis.score}%</div>
      </div>
      <div style="font-size:9pt; color:#334155;">تاريخ الطباعة: ${new Date().toLocaleDateString('ar-DZ')}</div>
    </div>

    <div class="print-meta">
      <div><strong>الشعبة:</strong> ${esc(streamText)}</div>
      <div><strong>المعدل العام:</strong> ${state.generalAvg.toFixed(2)} / 20</div>
      <div><strong>الولاية:</strong> ${wilaya ? `${wilaya.code} - ${esc(wilaya.name)}` : 'غير محددة'}</div>
      <div style="grid-column: span 3;"><strong>العلامات المدخلة:</strong> ${esc(gradesSummary || 'لم تُدخل علامات مواد فرعية (اعتماد المعدل العام)')}</div>
      <div style="grid-column: span 3;"><strong>ملخص التوازن:</strong> آمنة (${analysis.counts.safe}) • واقعية (${analysis.counts.realistic}) • طموحة (${analysis.counts.ambitious}) — ${esc(analysis.summary)}</div>
    </div>

    <table class="print-table">
      <thead>
        <tr>
          <th style="width:36px;">#</th>
          <th>التخصص / الميدان</th>
          <th>المؤسسة الجامعية</th>
          <th>النطاق</th>
          <th>الأولوية</th>
          <th>معدلك</th>
          <th>العتبة</th>
          <th>الفارق</th>
          <th>التقييم</th>
        </tr>
      </thead>
      <tbody>
        ${analysis.items
          .map(
            (item, idx) => `
          <tr>
            <td><strong>${idx + 1}</strong></td>
            <td><strong>${esc(item.name)}</strong>${item.conditionsInfo.items.length ? `<br/><small>${esc(item.conditionsInfo.items.map((c) => c.label).join('، '))}</small>` : ''}</td>
            <td>${esc(item.resolvedInstitution)}</td>
            <td>${item.scope === 'national' ? 'وطني' : item.scope === 'regional' ? 'جهوي' : 'محلي'}</td>
            <td>أولوية ${item.effectivePriority}</td>
            <td>${item.scoreInfo.score.toFixed(2)}</td>
            <td>${item.targetCutoff.toFixed(2)}</td>
            <td>${item.diff >= 0 ? '+' : ''}${item.diff.toFixed(2)}</td>
            <td>${esc(item.statusLabel)}</td>
          </tr>`
          )
          .join('')}
      </tbody>
    </table>

    <div class="print-disclaimer">
      <strong>تنويه وإخلاء مسؤولية:</strong> هذه البطاقة استرشادية مبنية على معدلات القبول للسنوات السابقة (2019–2026) وصيغ الحساب الترجيحية المعتمدة. تبقى شروط التوجيه النهائية والدوائر الجغرافية خاضعة حصراً للمنشور الوزاري الرسمي الصادر عن وزارة التعليم العالي والبحث العلمي (MESRS) للموسم الجامعي الجديد.
    </div>
  `;

  window.print();
}

// ==================== Actions & Event Wiring ====================
function switchTab(tabId) {
  state.activeTab = tabId;
  saveState();
  syncControlsFromState();
  recalculateAndRender();
}

function toggleWishlist(specId) {
  const idx = state.wishlist.indexOf(specId);
  if (idx !== -1) {
    state.wishlist.splice(idx, 1);
    showToast('تمت إزالة التخصص من بطاقة الرغبات.');
  } else {
    if (state.wishlist.length >= 10) {
      showToast('بلغت الحد الأقصى لبطاقة الرغبات (10/10). احذف رغبة أولاً.');
      return;
    }
    state.wishlist.push(specId);
    showToast(`تمت الإضافة إلى بطاقة الرغبات (${state.wishlist.length}/10).`);
  }
  saveState();
  recalculateAndRender();
}

function autoSortWishlist() {
  const byId = new Map(evaluatedCache.map((e) => [e.id, e]));
  const tierRank = { ambitious: 1, realistic: 2, safe: 3, blocked: 4 };
  state.wishlist.sort((a, b) => {
    const ia = byId.get(a);
    const ib = byId.get(b);
    if (!ia || !ib) return 0;
    const ra = tierRank[ia.riskTier] ?? 3;
    const rb = tierRank[ib.riskTier] ?? 3;
    if (ra !== rb) return ra - rb;
    return ib.targetCutoff - ia.targetCutoff;
  });
  saveState();
  renderWishlistTab();
  showToast('تم ترتيب الرغبات تلقائياً من الأكثر طموحاً إلى الأكثر أماناً.');
}

function bindEvents() {
  // Navigation tabs
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('headerWishlistBtn').addEventListener('click', () => switchTab('wishlist'));
  document.getElementById('headerGradesBtn').addEventListener('click', openGradesModal);
  document.getElementById('openGradesBtn').addEventListener('click', openGradesModal);
  document.getElementById('editGradesBarBtn').addEventListener('click', openGradesModal);

  document.getElementById('resetAllBtn').addEventListener('click', () => {
    state = structuredClone(DEFAULT_STATE);
    saveState();
    syncControlsFromState();
    recalculateAndRender();
    showToast('تمت إعادة ضبط جميع البيانات إلى الإعدادات الافتراضية.');
  });

  // Profile & filter inputs
  document.getElementById('streamSelect').addEventListener('change', (e) => {
    state.stream = e.target.value;
    document.getElementById('tmBranchWrap').style.display = state.stream === 'TM' ? 'flex' : 'none';
    saveState();
    recalculateAndRender();
  });

  document.getElementById('tmBranchSelect').addEventListener('change', (e) => {
    state.tmBranch = e.target.value;
    saveState();
    recalculateAndRender();
  });

  const avgInput = document.getElementById('avgInput');
  const avgErr = document.getElementById('avgError');
  avgInput.addEventListener('input', () => {
    const check = validateGradeInput(avgInput.value, { required: true, min: 0, max: 20 });
    if (!check.valid) {
      avgInput.classList.add('is-invalid');
      avgErr.textContent = check.error;
      return;
    }
    avgInput.classList.remove('is-invalid');
    if (check.value < 10) {
      avgErr.textContent = 'تنبيه: معدل النجاح في البكالوريا هو 10.00/20 (عرض استكشافي فقط).';
    } else {
      avgErr.textContent = '';
    }
    state.generalAvg = check.value;
    saveState();
    recalculateAndRender();
  });

  document.getElementById('wilayaSelect').addEventListener('change', (e) => {
    state.wilayaCode = e.target.value;
    saveState();
    recalculateAndRender();
  });

  document.getElementById('useWeightedCheckbox').addEventListener('change', (e) => {
    state.useWeighted = e.target.checked;
    saveState();
    recalculateAndRender();
  });

  document.getElementById('yearSelect').addEventListener('change', (e) => {
    state.yearKey = e.target.value === 'unified' ? 'unified' : Number(e.target.value);
    saveState();
    recalculateAndRender();
  });

  document.getElementById('pathwaySelect').addEventListener('change', (e) => {
    state.pathway = e.target.value;
    saveState();
    renderSimulator();
  });

  document.getElementById('scopeSelect').addEventListener('change', (e) => {
    state.scopeFilter = e.target.value;
    visibleLimit = PAGE_SIZE;
    saveState();
    renderSimulator();
  });

  document.getElementById('prioritySelect').addEventListener('change', (e) => {
    state.priorityMode = e.target.value;
    visibleLimit = PAGE_SIZE;
    saveState();
    recalculateAndRender();
  });

  document.getElementById('statusSelect').addEventListener('change', (e) => {
    state.statusFilter = e.target.value;
    visibleLimit = PAGE_SIZE;
    saveState();
    renderSimulator();
  });

  document.getElementById('sortSelect').addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    visibleLimit = PAGE_SIZE;
    saveState();
    renderSimulator();
  });

  document.getElementById('searchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = e.target.value;
      visibleLimit = PAGE_SIZE;
      saveState();
      renderSimulator();
    }, 120);
  });

  // Mobile secondary filters collapse toggle
  document.getElementById('mobileFilterToggle').addEventListener('click', () => {
    mobileFiltersOpen = !mobileFiltersOpen;
    const fg = document.getElementById('secondaryFilterGrid');
    fg.classList.toggle('collapsed-mobile', !mobileFiltersOpen);
    document.getElementById('mobileFilterToggle').textContent = mobileFiltersOpen
      ? '▲ إخفاء فلاتر البحث المتقدمة'
      : '▼ إظهار فلاتر البحث المتقدمة (السنة، المسار، النطاق، الترتيب)';
  });

  // Delegated simulator actions (wish, trend, formula, compare, load-more, load-all)
  const handleSpecAction = (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const id = btn.dataset.id;
    if (action === 'load-more') {
      visibleLimit += PAGE_SIZE;
      renderSimulator();
    } else if (action === 'load-all') {
      visibleLimit = 9999;
      renderSimulator();
    } else if (action === 'wish') toggleWishlist(id);
    else if (action === 'trend' || action === 'formula') openTrendModal(id);
    else if (action === 'compare') {
      if (state.compareA !== id) {
        state.compareB = state.compareA;
        state.compareA = id;
      }
      saveState();
      switchTab('compare');
    }
  };
  document.getElementById('specTableBody').addEventListener('click', handleSpecAction);
  document.getElementById('mobileCardsWrap').addEventListener('click', handleSpecAction);

  // Advisor controls
  document.getElementById('interestChips').addEventListener('click', (e) => {
    const chip = e.target.closest('button[data-interest]');
    if (!chip) return;
    const id = chip.dataset.interest;
    const idx = state.advisorPrefs.interests.indexOf(id);
    if (idx !== -1) state.advisorPrefs.interests.splice(idx, 1);
    else state.advisorPrefs.interests.push(id);
    saveState();
    renderAdvisor();
  });

  document.getElementById('advisorMobility').addEventListener('change', (e) => {
    state.advisorPrefs.mobility = e.target.value;
    saveState();
    renderAdvisor();
  });

  document.getElementById('advisorGoal').addEventListener('change', (e) => {
    state.advisorPrefs.goal = e.target.value;
    saveState();
    renderAdvisor();
  });

  // Compare selectors
  document.getElementById('compareSelectA').addEventListener('change', (e) => {
    state.compareA = e.target.value;
    saveState();
    renderCompare();
  });
  document.getElementById('compareSelectB').addEventListener('change', (e) => {
    state.compareB = e.target.value;
    saveState();
    renderCompare();
  });

  // Wishlist actions
  document.getElementById('wishlistItemsWrap').addEventListener('click', (e) => {
    const moveBtn = e.target.closest('button[data-wish-move]');
    if (moveBtn) {
      const idx = Number(moveBtn.dataset.wishMove);
      const dir = Number(moveBtn.dataset.dir);
      const next = idx + dir;
      if (next >= 0 && next < state.wishlist.length) {
        [state.wishlist[idx], state.wishlist[next]] = [state.wishlist[next], state.wishlist[idx]];
        saveState();
        renderWishlistTab();
      }
      return;
    }
    const remBtn = e.target.closest('button[data-wish-remove]');
    if (remBtn) {
      state.wishlist = state.wishlist.filter((id) => id !== remBtn.dataset.wishRemove);
      saveState();
      renderHeaderWishlistBadge();
      renderWishlistTab();
    }
  });

  document.getElementById('autoSortWishlistBtn').addEventListener('click', autoSortWishlist);
  document.getElementById('clearWishlistBtn').addEventListener('click', () => {
    state.wishlist = [];
    saveState();
    renderHeaderWishlistBadge();
    renderWishlistTab();
    showToast('تم مسح بطاقة الرغبات.');
  });
  document.getElementById('exportCsvBtn').addEventListener('click', exportWishlistCsv);
  document.getElementById('printPdfBtn').addEventListener('click', printWishlistA4);

  // Grades modal controls
  document.getElementById('saveGradesBtn').addEventListener('click', saveGradesFromModal);
  document.getElementById('clearGradesBtn').addEventListener('click', () => {
    document.querySelectorAll('#gradesModalBody input[data-subject]').forEach((i) => {
      i.value = '';
      i.classList.remove('is-invalid');
    });
    document.querySelectorAll('#gradesModalBody .field-error').forEach((e) => (e.textContent = ''));
    state.grades = {};
    saveState();
    recalculateAndRender();
    showToast('تم مسح علامات المواد.');
  });

  // Close modals
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.closeModal).classList.remove('open');
    });
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.classList.remove('open');
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop.open').forEach((m) => m.classList.remove('open'));
    }
  });
}

// ==================== PWA Install & Offline Service Worker ====================
let deferredInstallPrompt = null;

function initPwaInstall() {
  const btn = document.getElementById('installPwaBtn');
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

  if (btn && isStandalone) {
    btn.style.display = 'none';
  }

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (btn) btn.style.display = '';
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    if (btn) btn.style.display = 'none';
    showToast('✓ تم تثبيت تطبيق Tawjih DZ على هاتفك بنجاح!');
  });

  if (btn) {
    btn.addEventListener('click', async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice?.outcome === 'accepted') {
          showToast('جاري تثبيت التطبيق على شاشة هاتفك...');
        }
        deferredInstallPrompt = null;
        return;
      }
      const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
      if (isIos) {
        showToast('على آيفون: اضغط زر المشاركة (⬆️) في سفاري ثم اختر «إضافة إلى الشاشة الرئيسية».');
      } else {
        showToast('من قائمة المتصفح (⋮) اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».');
      }
    });
  }
}

// ==================== Bootstrap ====================
export function initTawjihApp() {
  populateSelectors();
  bindEvents();
  initPwaInstall();
  recalculateAndRender();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTawjihApp);
  } else {
    initTawjihApp();
  }
}
