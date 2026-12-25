/* =====================================================================
   APP — filter state, rendering, interactivity
   (v2.2: updates feed, deltas strip, calendario est., backtest dd)
   ===================================================================== */

const STATE = {
  raw: null,
  backtest: null,
  history: null,
  alerts: null,
  processBacktest: null,
  correlations: null,
  filtered: [],
  charts: {},
  filters: {
    categories: new Set(),
    styles: new Set(),
    exchanges: new Set(),
    minComposite: 0,
    maxEvFcf: 999,
    minBestIrr: -1,
    onlyPositiveWorst: false,
    onlyTopTier: false,
    onlyHuntingGround: false,
    search: '',
  },
  sortKey: 'rating_composite',
  sortDir: 'desc',
  radarSelection: [],
  // Backtest UI state
  backtestActive: new Set(['All Watchlist', 'S&P 500', 'NASDAQ 100']),
  backtestScale: 'log',        // 'log' | 'linear'
  backtestDrawdown: false,     // panel inferior de drawdown
  // History UI state
  historyTicker: null,
  historyMetric: 'ev_fcf',
  // Updates feed
  updates: null,
  // Hero chart
  heroLabelsAll: false,
};

/* ---------- Utilities ---------- */
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

function debounce(fn, ms = 150) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

/* =====================================================================
   DATA LOADING
   ===================================================================== */
async function loadData() {
  // watchlist.json es OBLIGATORIO. Los otros son opcionales.
  const [watchlist, backtest, history, alerts, processBacktest, correlations, updates] = await Promise.all([
    fetch('data/watchlist.json?v=' + Date.now()).then((r) => {
      if (!r.ok) throw new Error('No se pudo cargar watchlist.json');
      return r.json();
    }),
    fetch('data/backtest.json?v=' + Date.now()).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('data/history.json?v=' + Date.now()).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('data/alerts.json?v=' + Date.now()).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('data/process_backtest.json?v=' + Date.now()).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('data/correlations.json?v=' + Date.now()).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('data/updates.json?v=' + Date.now()).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  return { watchlist, backtest, history, alerts, processBacktest, correlations, updates };
}

/* =====================================================================
   FILTERING
   ===================================================================== */
function applyFilters() {
  const f = STATE.filters;
  STATE.filtered = STATE.raw.companies.filter((c) => {
    if (f.categories.size > 0 && !f.categories.has(c.category)) return false;
    if (f.styles.size > 0 && !f.styles.has(c.style)) return false;
    if (f.exchanges.size > 0 && !f.exchanges.has(c.exchange)) return false;
    if ((c.rating_composite || 0) < f.minComposite) return false;
    if (c.ev_fcf != null && c.ev_fcf > 0 && c.ev_fcf > f.maxEvFcf) return false;
    if ((c.irr_best || -1) < f.minBestIrr) return false;
    if (f.onlyPositiveWorst && !(c.irr_worst > 0)) return false;
    if (f.onlyTopTier && !(c.rating_composite >= 7.5)) return false;
    if (f.onlyHuntingGround && c.quadrant !== 'hunting_ground') return false;
    if (f.search) {
      const q = f.search.toLowerCase();
      if (
        !(c.ticker || '').toLowerCase().includes(q) &&
        !(c.name || '').toLowerCase().includes(q) &&
        !(c.category || '').toLowerCase().includes(q)
      )
        return false;
    }
    return true;
  });
}

/* =====================================================================
   RENDER: header & KPIs
   ===================================================================== */
function renderHeader() {
  const meta = STATE.raw.meta;
  const d = new Date(meta.generated_at);
  const dateStr = d.toISOString().split('T')[0];
  const timeStr = d.toISOString().split('T')[1].substring(0, 5);
  $('#topbar-meta').innerHTML = `
    <span>${STATE.filtered.length} <em style="color:var(--text-2)">of</em> ${meta.n_companies}</span>
    <span class="divider"></span>
    <span>${dateStr} · ${timeStr} UTC</span>
    <span class="divider"></span>
    <span style="color:${meta.enrichment_stats.yfinance > 0 ? 'var(--positive)' : 'var(--text-2)'}">
      yf: ${meta.enrichment_stats.yfinance}/${meta.n_companies}
    </span>
  `;
}

function renderKPIs() {
  const list = STATE.filtered;
  const n = list.length;
  if (n === 0) {
    $('#kpis').innerHTML = `<div class="kpi"><div class="kpi__label">Empty</div><div class="kpi__value">—</div></div>`;
    return;
  }
  const avg = (k) => list.reduce((s, c) => s + (c[k] || 0), 0) / n;
  const weightedRoic = (() => {
    // Pesos en USD: market_cap_m va en la moneda del precio (GBp, SEK...) y no se puede sumar
    const mc = (c) => c.market_cap_usd_m ?? c.market_cap_m;
    const items = list.filter((c) => mc(c) > 0 && c.roic != null);
    if (!items.length) return null;
    const sumW = items.reduce((s, c) => s + mc(c), 0);
    return items.reduce((s, c) => s + c.roic * mc(c), 0) / sumW;
  })();
  const medianEvFcf = (() => {
    const vals = list.filter((c) => c.ev_fcf > 0).map((c) => c.ev_fcf).sort((a, b) => a - b);
    return vals.length ? vals[Math.floor(vals.length / 2)] : null;
  })();
  const pctBullish = list.filter((c) => c.irr_best > 0.15).length / n;
  const topTier = list.filter((c) => c.rating_composite >= 7.5).length;
  const huntCount = list.filter((c) => c.quadrant === 'hunting_ground').length;

  const F = CHARTS.fmt;
  $('#kpis').innerHTML = `
    <div class="kpi">
      <div class="kpi__label">Companies</div>
      <div class="kpi__value">${n}<span class="unit">/ ${STATE.raw.meta.n_companies}</span></div>
      <div class="kpi__sub">${topTier} top tier · ${huntCount} hunt</div>
    </div>
    <div class="kpi">
      <div class="kpi__label">Avg Composite</div>
      <div class="kpi__value">${F.rating(avg('rating_composite'))}</div>
      <div class="kpi__sub">0 → 10 scale</div>
    </div>
    <div class="kpi">
      <div class="kpi__label">Weighted ROIC</div>
      <div class="kpi__value">${F.pct(weightedRoic, 1)}</div>
      <div class="kpi__sub">MCap-weighted</div>
    </div>
    <div class="kpi">
      <div class="kpi__label">Median EV/FCF</div>
      <div class="kpi__value">${F.multiple(medianEvFcf, 1)}</div>
      <div class="kpi__sub">positives only</div>
    </div>
    <div class="kpi">
      <div class="kpi__label">Best IRR &gt; 15%</div>
      <div class="kpi__value">${F.pct(pctBullish, 0)}</div>
      <div class="kpi__sub">${list.filter((c) => c.irr_best > 0.15).length} of ${n}</div>
    </div>
  `;
}

/* =====================================================================
   RENDER: sidebar filters
   ===================================================================== */
function renderSidebar() {
  const all = STATE.raw.companies;
  const categories = [...new Set(all.map((c) => c.category).filter(Boolean))].sort();
  const styles = [...new Set(all.map((c) => c.style).filter(Boolean))].sort();

  // Categories
  $('#filter-category').innerHTML = categories
    .map(
      (c) =>
        `<button class="chip ${STATE.filters.categories.has(c) ? 'active' : ''}" data-cat="${c}">${c}</button>`
    )
    .join('');
  $$('#filter-category .chip').forEach((el) => {
    el.addEventListener('click', () => {
      const cat = el.dataset.cat;
      STATE.filters.categories.has(cat)
        ? STATE.filters.categories.delete(cat)
        : STATE.filters.categories.add(cat);
      el.classList.toggle('active');
      refresh();
    });
  });

  // Styles
  $('#filter-style').innerHTML = styles
    .map(
      (s) =>
        `<button class="chip ${STATE.filters.styles.has(s) ? 'active' : ''}" data-style="${s}">${s}</button>`
    )
    .join('');
  $$('#filter-style .chip').forEach((el) => {
    el.addEventListener('click', () => {
      const s = el.dataset.style;
      STATE.filters.styles.has(s)
        ? STATE.filters.styles.delete(s)
        : STATE.filters.styles.add(s);
      el.classList.toggle('active');
      refresh();
    });
  });
}

/* =====================================================================
   RENDER: table
   ===================================================================== */
// 25-dic-2026: calidad nueva (24 preguntas), oficial. La nota es 80% de ella y 20% de R1-R3.
function moatTrend(v) {
  const cls = v === 'se ensancha' ? 'positive' : v === 'se erosiona' ? 'negative' : 'text-2';
  return v ? `<span style="color:var(--${cls});font-size:11px;white-space:nowrap;">${v}</span>` : '—';
}
const escText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const TABLE_COLS = [
  { key: 'composite_rank', label: '#', num: true, fmt: (v) => v ?? '—' },
  { key: 'ticker', label: 'Ticker', fmt: (v) => v },
  { key: 'category', label: 'Category', fmt: (v) => v || '—', cls: 'category' },
  {
    key: 'rating_composite',
    label: 'Rating',
    num: true,
    fmt: (v, c) =>
      `<span class="rating-badge tier-${c.rating_tier}">${CHARTS.fmt.rating(v)}</span>${c.moat_erosion_flag ? '<span class="moat-warn" title="Margen de FCF a la baja en su historial">!</span>' : ''}`,
  },
  {
    key: 'composite_geometric',
    label: 'Geom',
    num: true,
    fmt: (v) => v != null ? `<span class="rating-badge" style="color:var(--accent);border:1px solid var(--accent-dim);">${v.toFixed(2)}</span>` : '—',
  },
  {
    key: 'suggested_weight_pct',
    label: 'Weight',
    num: true,
    fmt: (v) => v != null && v > 0 ? `<span style="color:var(--accent);font-weight:500;">${(v*100).toFixed(1)}%</span>` : '—',
  },
  {
    key: 'kill_flag',
    label: 'Kill',
    fmt: (v) => v ? '<span style="color:var(--negative);font-family:var(--font-mono);font-size:10px;">KILL</span>' : '',
  },
  { key: 'quality_v3', label: 'Calidad', num: true, fmt: (v) => CHARTS.fmt.rating(v) },
  { key: 'moat_trend', label: 'Foso', fmt: (v) => moatTrend(v) },
  { key: 'rating_1', label: 'R1', num: true, fmt: (v) => CHARTS.fmt.rating(v) },
  { key: 'rating_2', label: 'R2', num: true, fmt: (v) => CHARTS.fmt.rating(v) },
  { key: 'rating_3', label: 'R3', num: true, fmt: (v) => CHARTS.fmt.rating(v) },
  { key: 'roic', label: 'ROIC', num: true, fmt: (v) => CHARTS.fmt.pct(v, 1) },
  { key: 'ev_fcf', label: 'EV/FCF', num: true, fmt: (v) => CHARTS.fmt.multiple(v, 1) },
  { key: 'ev_ebitda', label: 'EV/EBITDA', num: true, fmt: (v) => CHARTS.fmt.multiple(v, 1) },
  { key: 'irr_worst', label: 'Worst', num: true, fmt: (v) => CHARTS.fmt.pct(v, 1) },
  { key: 'irr_best', label: 'Best', num: true, fmt: (v) => CHARTS.fmt.pct(v, 1) },
  {
    key: 'irr_asymmetry_ratio',
    label: 'Asym',
    num: true,
    fmt: (v) => (v != null ? v.toFixed(1) + 'x' : '—'),
  },
  {
    key: 'quadrant',
    label: 'Quadrant',
    fmt: (v) => `<span class="quadrant-pill q-${v}">${CHARTS.QUADRANT_LABEL[v] || v}</span>`,
  },
  {
    key: 'quality_zone',
    label: 'Zone v2',
    fmt: (v) => `<span class="quadrant-pill q-${v}">${(CHARTS.QUADRANT_LABEL[v] || v || '—').replace(/_/g,' ')}</span>`,
  },
];

function renderTable() {
  // Header
  $('#table-head').innerHTML =
    '<tr>' +
    TABLE_COLS.map(
      (col) =>
        `<th class="${col.num ? 'num' : ''} ${STATE.sortKey === col.key ? 'sorted' : ''}" data-key="${col.key}">${col.label}${
          STATE.sortKey === col.key ? (STATE.sortDir === 'desc' ? ' ↓' : ' ↑') : ''
        }</th>`
    ).join('') +
    '</tr>';
  $$('#table-head th').forEach((th) => {
    th.addEventListener('click', () => {
      const k = th.dataset.key;
      if (STATE.sortKey === k) {
        STATE.sortDir = STATE.sortDir === 'desc' ? 'asc' : 'desc';
      } else {
        STATE.sortKey = k;
        STATE.sortDir = 'desc';
      }
      renderTable();
    });
  });

  // Sort
  const sorted = [...STATE.filtered].sort((a, b) => {
    const va = a[STATE.sortKey];
    const vb = b[STATE.sortKey];
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === 'string') {
      return STATE.sortDir === 'desc' ? vb.localeCompare(va) : va.localeCompare(vb);
    }
    return STATE.sortDir === 'desc' ? vb - va : va - vb;
  });

  // Body
  $('#table-body').innerHTML = sorted
    .map(
      (c) =>
        '<tr data-ticker="' +
        c.ticker +
        '">' +
        TABLE_COLS.map(
          (col) =>
            `<td class="${col.num ? 'num' : ''} ${col.cls || ''} ${col.key === 'ticker' ? 'ticker' : ''}">${
              col.fmt(c[col.key], c) ?? '—'
            }</td>`
        ).join('') +
        '</tr>'
    )
    .join('');

  $$('#table-body tr').forEach((tr) => {
    tr.addEventListener('click', () => openDrawer(tr.dataset.ticker));
  });
}

/* =====================================================================
   CHART RENDERING
   ===================================================================== */
function renderCharts() {
  const data = STATE.filtered;
  const allData = STATE.raw.companies;

  for (const [id, optFn, useAll] of [
    ['chart-quadrant', (d) => CHARTS.asymmetryQualityConstellation(d, { labelsAll: STATE.heroLabelsAll }), false],
    ['chart-asymmetry', CHARTS.irrAsymmetry, false],
    ['chart-bubble', CHARTS.roicVsValuation, false],
    ['chart-heatmap', CHARTS.heatmap, true],  // heatmap uses full universe
    ['chart-sunburst', CHARTS.sunburst, true],
  ]) {
    const el = document.getElementById(id);
    if (!el) continue;
    let chart = STATE.charts[id];
    if (!chart) {
      chart = echarts.init(el, null, { renderer: 'canvas' });
      STATE.charts[id] = chart;
      chart.on('click', (p) => {
        if (p.data && p.data.company) openDrawer(p.data.company.ticker);
      });
    }
    chart.setOption(optFn(useAll ? allData : data), true);
  }

  // Radar is special: uses selection state
  const radarEl = $('#chart-radar');
  if (radarEl) {
    if (!STATE.charts['chart-radar']) {
      STATE.charts['chart-radar'] = echarts.init(radarEl, null, { renderer: 'canvas' });
    }
    // Default: top 4 by composite if none selected
    if (STATE.radarSelection.length === 0) {
      STATE.radarSelection = [...STATE.filtered]
        .sort((a, b) => (b.rating_composite || 0) - (a.rating_composite || 0))
        .slice(0, 4)
        .map((c) => c.ticker);
    }
    const opt = CHARTS.radar(allData, STATE.radarSelection);
    if (opt) STATE.charts['chart-radar'].setOption(opt, true);
    renderRadarSelector();
  }
}

function renderRadarSelector() {
  const sel = $('#radar-selector');
  if (!sel) return;
  const tickers = STATE.filtered.map((c) => c.ticker).sort();
  sel.innerHTML = tickers
    .map(
      (t) =>
        `<button class="chip ${STATE.radarSelection.includes(t) ? 'active' : ''}" data-t="${t}">${t}</button>`
    )
    .join('');
  $$('#radar-selector .chip').forEach((el) => {
    el.addEventListener('click', () => {
      const t = el.dataset.t;
      if (STATE.radarSelection.includes(t)) {
        STATE.radarSelection = STATE.radarSelection.filter((x) => x !== t);
      } else if (STATE.radarSelection.length < 4) {
        STATE.radarSelection.push(t);
      } else {
        // rotate: drop oldest
        STATE.radarSelection.shift();
        STATE.radarSelection.push(t);
      }
      renderCharts();
    });
  });
}

/* =====================================================================
   DRAWER — company detail
   ===================================================================== */
function openDrawer(ticker) {
  const c = STATE.raw.companies.find((x) => x.ticker === ticker);
  if (!c) return;
  const F = CHARTS.fmt;

  const r1Dims = [
    { label: 'Mission', key: 'r1_mission', max: 2 },
    { label: 'MOAT', key: 'r1_moat', max: 8 },
    { label: 'Optionality', key: 'r1_optionality', max: 3 },
    { label: 'Financials', key: 'r1_financials', max: 1 },
    { label: 'Glassdoor', key: 'r1_glassdoor', max: 1 },
    { label: 'Founder/CEO', key: 'r1_founder', max: 1 },
    { label: 'Ownership', key: 'r1_ownership', max: 1 },
  ];

  const r2Dims = [
    { label: 'Financials', key: 'r2_financials', max: 17 },
    { label: 'MOAT', key: 'r2_moat', max: 20 },
    { label: 'Potential', key: 'r2_potential', max: 18 },
    { label: 'Customers', key: 'r2_customers', max: 10 },
    { label: 'Rev Quality', key: 'r2_revenue_quality', max: 10 },
    { label: 'Mgmt', key: 'r2_mgmt', max: 14 },
    { label: 'Ownership', key: 'r2_stock', max: 11 },
  ];

  const r3Dims = [
    { label: 'Durability', key: 'r3_durability', max: 15 },
    { label: 'Capital Alloc', key: 'r3_capital_alloc', max: 15 },
    { label: 'MOAT Struct', key: 'r3_moat_structural', max: 15 },
    { label: 'Incentives', key: 'r3_incentives', max: 10 },
    { label: 'Low Cap Int.', key: 'r3_capital_intensity', max: 10 },
    { label: 'Financing', key: 'r3_financing', max: 5 },
  ];

  const ratingBar = (d) => {
    const v = c[d.key];
    if (v == null) return '';
    const pct = Math.max(0, Math.min(100, (v / d.max) * 100));
    return `
      <div class="rating-bar">
        <div class="rating-bar__label">${d.label}</div>
        <div class="rating-bar__track"><div class="rating-bar__fill" style="width:${pct}%"></div></div>
        <div class="rating-bar__value">${v.toFixed(1)} / ${d.max}</div>
      </div>
    `;
  };

  // ── Earnings dates helpers ──────────────────────────────────────────
  const _calToday = new Date(); _calToday.setHours(0,0,0,0);
  const _fmtEDate = (iso) => {
    if (!iso) return null;
    const d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString('es-ES', { day:'2-digit', month:'short', year:'numeric' });
  };
  const _relDays = (iso) => {
    if (!iso) return null;
    const d = new Date(iso + 'T00:00:00'); d.setHours(0,0,0,0);
    const diff = Math.round((d - _calToday) / 86400000);
    if (diff === 0) return 'hoy';
    if (diff === 1) return 'mañana';
    if (diff === -1) return 'ayer';
    return diff > 0 ? `en ${diff}d` : `hace ${Math.abs(diff)}d`;
  };
  const _edCls = (iso) => {
    if (!iso) return '';
    const d = new Date(iso + 'T00:00:00'); d.setHours(0,0,0,0);
    const diff = Math.round((d - _calToday) / 86400000);
    if (diff < 0)  return 'earnings-badge__date--past';
    if (diff <= 14) return 'earnings-badge__date--soon';
    return 'earnings-badge__date--future';
  };
  const _ebadge = (label, iso) => `
    <div class="earnings-badge">
      <div class="earnings-badge__label">${label}</div>
      <div class="earnings-badge__date ${_edCls(iso)}">${_fmtEDate(iso) || 'N/D'}</div>
      ${iso ? `<div class="earnings-badge__rel">${_relDays(iso)}</div>` : ''}
    </div>`;

  $('#drawer').innerHTML = `
    <div class="drawer__header">
      <button class="drawer__close" aria-label="Close">✕</button>
      <div class="drawer__ticker">${c.ticker}</div>
      <div class="drawer__name">${c.name || c.ticker}</div>
      <div class="drawer__meta">
        ${c.category || '—'} · ${c.style || '—'} · ${c.exchange || '—'} · ${c.currency || ''}
      </div>
    </div>
    <div class="drawer__body">
      <div class="drawer__section">
        <h3>Earnings Calendar</h3>
        <div class="earnings-row">
          ${_ebadge('Última presentación', c.earnings_last_date)}
          ${_ebadge('Próxima presentación' + (c.earnings_next_estimated ? ' (est.)' : ''), c.earnings_next_date)}
        </div>
        ${c.earnings_updated_at ? `<div style="margin-top:6px;font-family:var(--font-mono);font-size:9px;color:var(--text-3);">actualizado ${c.earnings_updated_at} · fuente yfinance / IR${c.earnings_next_estimated ? ' · próxima fecha estimada' : ''}</div>` : ''}
      </div>

      ${(() => {
        const u = latestUpdateFor(c.ticker);
        if (!u) return '';
        return `
          <div class="drawer__section">
            <h3>Última publicación <em style="color:var(--text-2);font-size:10px;font-weight:400;">· updates log</em></h3>
            <div class="drawer-update">
              <div class="drawer-update__date">${u.date || ''}</div>
              <div class="drawer-update__summary">${u.summary || '—'}</div>
              <div class="drawer-update__source">${u.source || ''}</div>
            </div>
          </div>`;
      })()}

      ${c.quality_v3 != null ? `
      <div class="drawer__section">
        <h3>Calidad <em style="color:var(--text-2);font-size:10px;font-weight:400;">· 24 preguntas${c.quality_v3_date ? ' · ' + String(c.quality_v3_date).slice(0, 10) : ''}</em></h3>
        <div class="stat-grid">
          <div class="stat"><div class="stat__label">Nota de la watchlist</div><div class="stat__value">${F.rating(c.rating_composite)}</div></div>
          <div class="stat"><div class="stat__label">El foso hoy</div><div class="stat__value">${moatTrend(c.moat_trend)}</div></div>
          <div class="stat"><div class="stat__label">Calidad nueva (80%)</div><div class="stat__value">${F.rating(c.quality_v3)}</div></div>
          <div class="stat"><div class="stat__label">Calidad antigua, R1-R3 (20%)</div><div class="stat__value">${F.rating(c.rating_composite_prev)}</div></div>
          <div class="stat"><div class="stat__label">Caballo: el negocio</div><div class="stat__value">${F.rating(c.quality_business)}</div></div>
          <div class="stat"><div class="stat__label">Jinete: cultura y mando</div><div class="stat__value">${F.rating(c.quality_management)}</div></div>
        </div>
        ${c.next_earnings_watch ? `<div class="panel__hint" style="margin-top:8px;"><strong>Qué mirar en la próxima presentación.</strong> ${escText(c.next_earnings_watch)}</div>` : ''}
      </div>` : ''}

      <!-- v2.0 BANNER: composite geometric + flags destacados -->
      <div class="drawer__section">
        <h3>v2.0 - Asymmetry &amp; Terminal Safety</h3>
        ${c.kill_flag ? '<div class="v2-kill">KILL FLAG - terminal risk demasiado alto, no entra en Hunting Ground</div>' : ''}
        ${c.moat_erosion_flag ? '<div class="v2-moat">MARGEN DE FCF A LA BAJA en su historial: revisar si el foso se erosiona</div>' : ''}
        <div class="stat-grid">
          <div class="stat">
            <div class="stat__label">Composite Geom <em style="color:var(--accent);">(v2)</em></div>
            <div class="stat__value">${F.rating(c.composite_geometric)}
              <span style="color:var(--text-2);font-size:11px"> vs ${F.rating(c.rating_composite)} aritm.</span>
            </div>
          </div>
          <div class="stat">
            <div class="stat__label">Survival Score</div>
            <div class="stat__value ${c.survival_score >= 0.7 ? 'positive' : c.survival_score < 0.5 ? 'negative' : ''}">${c.survival_score != null ? (c.survival_score*100).toFixed(0) + '%' : '—'}</div>
          </div>
          <div class="stat">
            <div class="stat__label">Quality Zone <em style="color:var(--text-2);font-size:9px;">(adaptive)</em></div>
            <div class="stat__value" style="color:${CHARTS.QUADRANT_COLOR[c.quality_zone]||'var(--text-1)'}">${(CHARTS.QUADRANT_LABEL[c.quality_zone]||c.quality_zone||'—').replace(/_/g,' ')}</div>
          </div>
          <div class="stat">
            <div class="stat__label">Edge to Fair</div>
            <div class="stat__value ${c.edge_to_fair > 0 ? 'positive' : 'negative'}">${c.edge_to_fair != null ? (c.edge_to_fair*100).toFixed(0)+'%' : '—'}</div>
          </div>
          <div class="stat">
            <div class="stat__label">Suggested Weight <em style="color:var(--text-3);font-size:9px;">Kelly·Surv</em></div>
            <div class="stat__value" style="color:var(--accent);">${c.suggested_weight_pct != null ? (c.suggested_weight_pct*100).toFixed(1)+'%' : '—'}</div>
          </div>
          <div class="stat">
            <div class="stat__label">Rating Dispersion</div>
            <div class="stat__value">${c.rating_dispersion != null ? c.rating_dispersion.toFixed(2) : '—'} <span style="color:var(--text-2);font-size:10px;">${c.rating_dispersion > 0.8 ? 'CONTESTED' : 'consensus'}</span></div>
          </div>
        </div>
      </div>

      <div class="drawer__section">
        <h3>Rating Summary (legacy)</h3>
        <div class="stat-grid">
          <div class="stat">
            <div class="stat__label">Composite (aritm)</div>
            <div class="stat__value">${F.rating(c.rating_composite)} <span style="color:var(--text-2);font-size:11px">#${c.composite_rank ?? '—'}</span></div>
          </div>
          <div class="stat">
            <div class="stat__label">Quadrant (legacy)</div>
            <div class="stat__value" style="color:${CHARTS.QUADRANT_COLOR[c.quadrant]}">${CHARTS.QUADRANT_LABEL[c.quadrant]}</div>
          </div>
          <div class="stat">
            <div class="stat__label">R1 Structural</div>
            <div class="stat__value">${F.rating(c.rating_1)}</div>
          </div>
          <div class="stat">
            <div class="stat__label">R2 Economic</div>
            <div class="stat__value">${F.rating(c.rating_2)}</div>
          </div>
          <div class="stat">
            <div class="stat__label">R3 Durability</div>
            <div class="stat__value">${F.rating(c.rating_3)}</div>
          </div>
          <div class="stat">
            <div class="stat__label">Tier</div>
            <div class="stat__value"><span class="rating-badge tier-${c.rating_tier}">${(c.rating_tier || '').replace(/_/g, ' ')}</span></div>
          </div>
        </div>
      </div>

      <div class="drawer__section">
        <h3>Valuation Z-Scores</h3>
        <div class="stat-grid">
          <div class="stat">
            <div class="stat__label">EV/FCF vs Own 5y</div>
            <div class="stat__value ${c.ev_fcf_zscore_self_5y < -1 ? 'positive' : c.ev_fcf_zscore_self_5y > 1 ? 'negative' : ''}">${c.ev_fcf_zscore_self_5y != null ? c.ev_fcf_zscore_self_5y.toFixed(2) + ' σ' : '—'}</div>
            <div style="font-size:9px;color:var(--text-3);font-family:var(--font-mono);margin-top:2px;">${c.ev_fcf_zscore_self_5y != null ? (c.ev_fcf_zscore_self_5y < -1 ? 'cheap vs history' : c.ev_fcf_zscore_self_5y > 1 ? 'expensive vs history' : 'normal') : 'no history data'}</div>
          </div>
          <div class="stat">
            <div class="stat__label">EV/FCF vs Sector</div>
            <div class="stat__value ${c.ev_fcf_zscore_sector < -1 ? 'positive' : c.ev_fcf_zscore_sector > 1 ? 'negative' : ''}">${c.ev_fcf_zscore_sector != null ? c.ev_fcf_zscore_sector.toFixed(2) + ' σ' : '—'}</div>
            <div style="font-size:9px;color:var(--text-3);font-family:var(--font-mono);margin-top:2px;">${c.ev_fcf_zscore_sector != null ? (c.ev_fcf_zscore_sector < -1 ? 'cheap vs sector' : c.ev_fcf_zscore_sector > 1 ? 'expensive vs sector' : 'normal') : '—'}</div>
          </div>
          <div class="stat">
            <div class="stat__label">EV/FCF Mean 5y</div>
            <div class="stat__value">${c.ev_fcf_mean_5y != null ? c.ev_fcf_mean_5y.toFixed(1) + 'x' : '—'}</div>
          </div>
          <div class="stat">
            <div class="stat__label">Quality-Adjusted Mult</div>
            <div class="stat__value">${c.quality_adjusted_multiple != null ? c.quality_adjusted_multiple.toFixed(2) : '—'}</div>
            <div style="font-size:9px;color:var(--text-3);font-family:var(--font-mono);margin-top:2px;">50/50 EV/NOPAT/ROIC + EV/FCF/(g+1/dur)</div>
          </div>
        </div>
      </div>

      <div class="drawer__section">
        <h3>Shareholder Return</h3>
        <div class="stat-grid">
          <div class="stat">
            <div class="stat__label">Buyback Yield (TTM)</div>
            <div class="stat__value ${c.buyback_yield_ttm > 0 ? 'positive' : c.buyback_yield_ttm < 0 ? 'negative' : ''}">${c.buyback_yield_ttm != null ? (c.buyback_yield_ttm*100).toFixed(2)+'%' : '—'}</div>
          </div>
          <div class="stat">
            <div class="stat__label">Dividend Yield</div>
            <div class="stat__value positive">${c.dividend_yield != null ? (c.dividend_yield*100).toFixed(2)+'%' : '—'}</div>
          </div>
          <div class="stat">
            <div class="stat__label">SBC / Revenue</div>
            <div class="stat__value negative">${c.sbc_dilution_pct != null ? (c.sbc_dilution_pct*100).toFixed(2)+'%' : '—'}</div>
          </div>
          <div class="stat">
            <div class="stat__label">Net Shareholder Return</div>
            <div class="stat__value ${c.net_shareholder_return > 0 ? 'positive' : 'negative'}">${c.net_shareholder_return != null ? (c.net_shareholder_return*100).toFixed(2)+'%' : '—'}</div>
          </div>
        </div>
      </div>

      <div class="drawer__section">
        <h3>Valuation &amp; Returns (live + repriced)</h3>
        <div class="stat-grid">
          <div class="stat"><div class="stat__label">Price</div><div class="stat__value">${F.num(c.price)}</div></div>
          <div class="stat"><div class="stat__label">Market Cap (USD)</div><div class="stat__value">${F.mcap(c.market_cap_usd_m ?? c.market_cap_m)}</div></div>
          <div class="stat"><div class="stat__label">ROIC</div><div class="stat__value positive">${F.pct(c.roic)}</div></div>
          <div class="stat"><div class="stat__label">EV/FCF</div><div class="stat__value">${F.multiple(c.ev_fcf)}</div></div>
          <div class="stat"><div class="stat__label">EV/EBITDA</div><div class="stat__value">${F.multiple(c.ev_ebitda)}</div></div>
          <div class="stat"><div class="stat__label">EV/Sales</div><div class="stat__value">${F.multiple(c.ev_sales)}</div></div>
          <div class="stat"><div class="stat__label">Worst IRR (cached)</div><div class="stat__value ${c.irr_worst > 0 ? 'positive' : 'negative'}">${F.pct(c.irr_worst)}</div></div>
          <div class="stat"><div class="stat__label">Worst IRR <em style="color:var(--accent);font-size:9px;">repriced</em></div><div class="stat__value ${c.irr_worst_repriced > 0 ? 'positive' : 'negative'}">${F.pct(c.irr_worst_repriced)}</div></div>
          <div class="stat"><div class="stat__label">Best IRR (cached)</div><div class="stat__value positive">${F.pct(c.irr_best)}</div></div>
          <div class="stat"><div class="stat__label">Best IRR <em style="color:var(--accent);font-size:9px;">repriced</em></div><div class="stat__value positive">${F.pct(c.irr_best_repriced)}</div></div>
          <div class="stat"><div class="stat__label">IRR Asymmetry</div><div class="stat__value">${c.irr_asymmetry_ratio ? c.irr_asymmetry_ratio.toFixed(1) + 'x' : '—'}</div></div>
          <div class="stat"><div class="stat__label">FCF CAGR (5y)</div><div class="stat__value">${F.pct(c.fcf_min_cagr)} → ${F.pct(c.fcf_max_cagr)}</div></div>
        </div>
      </div>

      ${c.tir_required != null && !isNaN(c.tir_required) ? `
      <div class="drawer__section">
        <h3>TIR exigida y precios de compra</h3>
        <div class="stat-grid">
          <div class="stat"><div class="stat__label">TIR exigida</div><div class="stat__value">${F.pct(c.tir_required)}</div></div>
          <div class="stat"><div class="stat__label">Precio hoy</div><div class="stat__value">${buyPx(c.price)}</div></div>
          <div class="stat"><div class="stat__label">Compra MC (múltiplos)</div><div class="stat__value">${buyPx(c.buy_price_mc)}</div></div>
          <div class="stat"><div class="stat__label">Compra DCF</div><div class="stat__value">${buyPx(c.buy_price_dcf)}</div></div>
          <div class="stat"><div class="stat__label">TIR MC a precio de hoy</div><div class="stat__value ${c.margin_mc >= 0 ? 'positive' : 'negative'}">${F.pct(c.irr_mc_today)}</div></div>
          <div class="stat"><div class="stat__label">TIR DCF a precio de hoy</div><div class="stat__value ${c.margin_dcf >= 0 ? 'positive' : 'negative'}">${c.irr_dcf_floor ? '&lt;' : ''}${F.pct(c.irr_dcf_today)}</div></div>
          <div class="stat"><div class="stat__label">DCF bajista / alcista</div><div class="stat__value">${buyPx(c.dcf_bear)} / ${buyPx(c.dcf_bull)}</div></div>
          ${c.buy_price_mc_prev != null || c.buy_price_dcf_prev != null ? `<div class="stat"><div class="stat__label">Método anterior: MC / DCF</div><div class="stat__value">${buyPx(c.buy_price_mc_prev)} / ${buyPx(c.buy_price_dcf_prev)}</div></div>` : ''}
        </div>
        ${c.valuation_note ? `<div class="panel__hint" style="margin-top:8px;">${c.valuation_note}</div>` : ''}
      </div>` : ''}

            <div class="drawer__section">
        <h3>R1 — Structural Quality Breakdown <em style="color:var(--text-2);font-size:10px;font-weight:400;">· nota antigua</em></h3>
        ${r1Dims.map(ratingBar).join('')}
      </div>

      <div class="drawer__section">
        <h3>R2 — Economic Quality Breakdown <em style="color:var(--text-2);font-size:10px;font-weight:400;">· nota antigua</em></h3>
        ${r2Dims.map(ratingBar).join('')}
      </div>

      <div class="drawer__section">
        <h3>R3 — Durability Breakdown <em style="color:var(--text-2);font-size:10px;font-weight:400;">· nota antigua</em></h3>
        ${r3Dims.map(ratingBar).join('')}
      </div>
    </div>
  `;

  $('.drawer__close').addEventListener('click', closeDrawer);
  $('#drawer').classList.add('open');
  $('#drawer-backdrop').classList.add('open');
}

function closeDrawer() {
  $('#drawer').classList.remove('open');
  $('#drawer-backdrop').classList.remove('open');
}

/* =====================================================================
   ALERTS BANNER
   ===================================================================== */
function renderAlertsBanner() {
  const banner = $('#alerts-banner');
  if (!STATE.alerts || !STATE.alerts.alerts || STATE.alerts.alerts.length === 0) {
    banner.style.display = 'none';
    return;
  }
  const high = STATE.alerts.alerts.filter((a) => a.severity === 'high');
  const med = STATE.alerts.alerts.filter((a) => a.severity === 'medium');
  if (high.length === 0 && med.length === 0) {
    banner.style.display = 'none';
    return;
  }
  // Top 6 alertas como chips clicables
  const topAlerts = [...high, ...med].slice(0, 6);
  banner.innerHTML = `
    <div class="alerts-banner__icon">●</div>
    <div class="alerts-banner__text">
      <strong>${high.length} high</strong> · ${med.length} medium alerts
      <div class="alerts-banner__list">
        ${topAlerts
          .map(
            (a) =>
              `<span class="alerts-banner__chip" data-ticker="${a.ticker}" title="${a.message.replace(/"/g, '&quot;')}">
                <span class="ticker">${a.ticker}</span>${a.type.replace(/_/g, ' ')}
              </span>`
          )
          .join('')}
      </div>
    </div>
    <button class="alerts-banner__close">dismiss</button>
  `;
  banner.style.display = 'flex';
  // Click en un chip → abre el drawer de esa empresa
  banner.querySelectorAll('.alerts-banner__chip').forEach((chip) => {
    chip.addEventListener('click', () => openDrawer(chip.dataset.ticker));
  });
  banner.querySelector('.alerts-banner__close').addEventListener('click', () => {
    banner.style.display = 'none';
  });
}

/* =====================================================================
   DELTAS STRIP — qué ha cambiado vs snapshot anterior
   ===================================================================== */
function renderDeltasStrip() {
  const el = document.getElementById('deltas-strip');
  if (!el) return;
  const d = STATE.raw && STATE.raw.deltas;
  if (!d || !d.available) { el.style.display = 'none'; return; }

  const entered = d.entered || [];
  const exited = d.exited || [];
  const changes = [...(d.rating_changes || [])]
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, 8);

  if (!entered.length && !exited.length && !changes.length) {
    el.style.display = 'none';
    return;
  }

  const chip = (t, html, cls = '') =>
    `<button class="delta-chip ${cls}" data-ticker="${t}">${html}</button>`;

  let html = `<div class="deltas-strip__label">Δ vs snapshot anterior</div><div class="deltas-strip__chips">`;
  entered.forEach((t) => { html += chip(t, `<span class="arrow">＋</span>${t} <em>entra</em>`, 'delta-chip--in'); });
  exited.forEach((t) => { html += chip(t, `<span class="arrow">－</span>${t} <em>sale</em>`, 'delta-chip--out'); });
  changes.forEach((ch) => {
    const up = ch.delta > 0;
    html += chip(
      ch.ticker,
      `${ch.ticker} <span class="arrow">${up ? '▲' : '▼'}</span><em>${ch.from.toFixed(2)} → ${ch.to.toFixed(2)}</em>`,
      up ? 'delta-chip--up' : 'delta-chip--down'
    );
  });
  html += '</div>';
  el.innerHTML = html;
  el.style.display = 'flex';
  el.querySelectorAll('.delta-chip').forEach((c) => {
    c.addEventListener('click', () => openDrawer(c.dataset.ticker));
  });
}

/* =====================================================================
   UPDATES FEED — últimas publicaciones (hoja Updates Log del Excel)
   ===================================================================== */
function latestUpdateFor(ticker) {
  if (!STATE.updates || !STATE.updates.updates) return null;
  return STATE.updates.updates.find((u) => (u.tickers || [u.ticker]).includes(ticker)) || null;
}

function renderUpdatesFeed() {
  const target = document.getElementById('updates-panel');
  if (!target) return;
  if (!STATE.updates || !STATE.updates.updates || !STATE.updates.updates.length) {
    target.style.display = 'none';
    return;
  }
  const ups = STATE.updates.updates.slice(0, 14);
  const byTicker = Object.fromEntries(STATE.raw.companies.map((c) => [c.ticker, c]));

  let html = `
    <div class="panel__header">
      <div class="panel__title">últimas publicaciones <em>·</em> updates log</div>
      <div class="panel__hint">${STATE.updates.updates.length} updates registrados · click para ficha</div>
    </div>
    <div class="updates-feed">
  `;
  ups.forEach((u) => {
    const tk = (u.tickers || [u.ticker]).find((x) => byTicker[x]) || u.ticker;
    const c = byTicker[tk];
    const tier = c ? c.rating_tier : '';
    html += `
      <div class="update-card" data-ticker="${tk}">
        <div class="update-card__head">
          <span class="update-card__ticker">${u.ticker}</span>
          <span class="rating-badge tier-${tier}" style="font-size:9px;">${c ? CHARTS.fmt.rating(c.rating_composite) : ''}</span>
          <span class="update-card__date">${u.date || ''}</span>
        </div>
        <div class="update-card__summary">${u.summary || '—'}</div>
        <div class="update-card__source">${u.source || ''}</div>
      </div>`;
  });
  html += '</div>';
  target.innerHTML = html;
  target.style.display = 'block';
  target.querySelectorAll('.update-card').forEach((card) => {
    card.addEventListener('click', () => openDrawer(card.dataset.ticker));
  });
}

/* =====================================================================
   BACKTEST PANEL
   ===================================================================== */
function renderBacktestControls() {
  const el = document.getElementById('backtest-controls');
  if (!el || !STATE.backtest) return;
  el.innerHTML = `
    <button class="chip ${STATE.backtestScale === 'log' ? 'active' : ''}" data-ctl="log">log</button>
    <button class="chip ${STATE.backtestScale === 'linear' ? 'active' : ''}" data-ctl="linear">lineal</button>
    <span style="width:8px;"></span>
    <button class="chip ${STATE.backtestDrawdown ? 'active' : ''}" data-ctl="dd">drawdown</button>
  `;
  el.querySelectorAll('.chip').forEach((b) => {
    b.addEventListener('click', () => {
      const ctl = b.dataset.ctl;
      if (ctl === 'log' || ctl === 'linear') STATE.backtestScale = ctl;
      if (ctl === 'dd') STATE.backtestDrawdown = !STATE.backtestDrawdown;
      renderBacktestControls();
      renderBacktestChart();
    });
  });
}

function renderBacktestSelector() {
  const sel = $('#backtest-selector');
  if (!sel || !STATE.backtest) return;
  const series = Object.keys(STATE.backtest.series);
  sel.innerHTML = series
    .map(
      (name) =>
        `<button class="chip ${STATE.backtestActive.has(name) ? 'active' : ''}" data-series="${name.replace(/"/g, '&quot;')}">${name}</button>`
    )
    .join('');
  sel.querySelectorAll('.chip').forEach((el) => {
    el.addEventListener('click', () => {
      const name = el.dataset.series;
      STATE.backtestActive.has(name)
        ? STATE.backtestActive.delete(name)
        : STATE.backtestActive.add(name);
      el.classList.toggle('active');
      renderBacktestChart();
      renderBacktestStatsTable();
    });
  });
}

function renderBacktestChart() {
  if (!STATE.backtest) return;
  const el = $('#chart-backtest');
  if (!el) return;
  if (!STATE.charts['chart-backtest']) {
    STATE.charts['chart-backtest'] = echarts.init(el, null, { renderer: 'canvas' });
  }
  const opt = CHARTS.backtest(STATE.backtest.series, [...STATE.backtestActive], {
    scale: STATE.backtestScale,
    drawdown: STATE.backtestDrawdown,
  });
  STATE.charts['chart-backtest'].setOption(opt, true);
  // Header summary
  const meta = STATE.backtest.meta;
  $('#backtest-stats').textContent = `${meta.start_date} → ${meta.end_date} · ${meta.n_companies_total} empresas · ${meta.currencies_converted.length} FX`;
}

function renderBacktestStatsTable() {
  if (!STATE.backtest) return;
  const target = $('#backtest-stats-table');
  if (!target) return;
  const active = [...STATE.backtestActive];
  if (active.length === 0) {
    target.innerHTML = '';
    return;
  }
  const rows = active
    .map((name) => {
      const s = STATE.backtest.series[name];
      if (!s) return null;
      const st = s.stats;
      return { name, ...st, type: s.type };
    })
    .filter(Boolean)
    .sort((a, b) => b.cagr - a.cagr);

  let html = `
    <div class="stats-mini-table">
      <div class="header">Series</div>
      <div class="header num">CAGR</div>
      <div class="header num">Sharpe</div>
      <div class="header num">Max DD</div>
      <div class="header num">Total Return</div>
  `;
  rows.forEach((r) => {
    const isWatchlist = r.name === 'All Watchlist';
    const nameCls = isWatchlist ? 'name accent' : (r.type === 'benchmark' ? 'name' : 'name');
    html += `
      <div class="${nameCls}">${r.name}${r.type === 'benchmark' ? ' <span style="color:var(--text-2);font-size:9px;">[bench]</span>' : ''}</div>
      <div class="num ${r.cagr >= 0 ? 'positive' : 'negative'}">${(r.cagr * 100).toFixed(1)}%</div>
      <div class="num">${r.sharpe.toFixed(2)}</div>
      <div class="num negative">${(r.max_dd * 100).toFixed(1)}%</div>
      <div class="num ${r.total_return >= 0 ? 'positive' : 'negative'}">${(r.total_return * 100).toFixed(0)}%</div>
    `;
  });
  html += '</div>';
  target.innerHTML = html;
}

/* =====================================================================
   HISTORY PANEL
   ===================================================================== */
function renderHistorySelector() {
  if (!STATE.history) return;
  const sel = $('#history-ticker');
  if (!sel) return;
  const tickers = Object.keys(STATE.history.companies).sort();
  if (!STATE.historyTicker || !tickers.includes(STATE.historyTicker)) {
    // Default: la primera empresa de tu top tier
    const topTier = STATE.raw.companies
      .filter((c) => c.rating_composite >= 7.5 && tickers.includes(c.ticker))
      .sort((a, b) => b.rating_composite - a.rating_composite);
    STATE.historyTicker = topTier[0]?.ticker || tickers[0];
  }
  sel.innerHTML = tickers
    .map((t) => `<option value="${t}" ${t === STATE.historyTicker ? 'selected' : ''}>${t}</option>`)
    .join('');
  sel.addEventListener('change', () => {
    STATE.historyTicker = sel.value;
    renderHistoryChart();
  });

  // Metric chips
  $$('.metric-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      $$('.metric-chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      STATE.historyMetric = chip.dataset.metric;
      renderHistoryChart();
    });
  });
}

function renderHistoryChart() {
  if (!STATE.history || !STATE.historyTicker) return;
  const el = $('#chart-history');
  if (!el) return;
  if (!STATE.charts['chart-history']) {
    STATE.charts['chart-history'] = echarts.init(el, null, { renderer: 'canvas' });
  }
  const opt = CHARTS.multipleHistory(STATE.history, STATE.historyTicker, STATE.historyMetric);
  if (opt) {
    STATE.charts['chart-history'].setOption(opt, true);
  } else {
    STATE.charts['chart-history'].clear();
  }
}

/* =====================================================================
   EARNINGS CALENDAR
   ===================================================================== */
function renderEarningsCalendar() {
  const el = document.getElementById('earnings-calendar');
  if (!el) return;

  const allCompanies = STATE.raw.companies;
  const today = new Date(); today.setHours(0,0,0,0);
  const DAYS_BACK = 30;
  const DAYS_FWD  = 30;

  // Build day range: today-30 … today+30
  const days = [];
  for (let i = -DAYS_BACK; i <= DAYS_FWD; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() + i);
    days.push(d);
  }

  // Map iso date → list of companies (last or next)
  const events = {}; // { 'YYYY-MM-DD': [{ticker, name, rating_tier, rating_composite, type:'past'|'future', estimated}] }
  allCompanies.forEach((c) => {
    ['earnings_last_date', 'earnings_next_date'].forEach((field) => {
      const iso = c[field];
      if (!iso) return;
      const d = new Date(iso + 'T00:00:00'); d.setHours(0,0,0,0);
      const diffDays = Math.round((d - today) / 86400000);
      if (diffDays < -DAYS_BACK || diffDays > DAYS_FWD) return;
      if (!events[iso]) events[iso] = [];
      // Avoid duplicate if last == next
      const type = diffDays <= 0 ? 'past' : 'future';
      const estimated = field === 'earnings_next_date' && !!c.earnings_next_estimated;
      if (!events[iso].find((x) => x.ticker === c.ticker)) {
        events[iso].push({ ticker: c.ticker, name: c.name, rating_tier: c.rating_tier,
          rating_composite: c.rating_composite, type, estimated, diffDays });
      }
    });
  });

  // Tier color map (mirrors CSS tier classes)
  const TIER_COLOR = {
    best_in_class: '#6cbb8e',
    high: '#a8c88a',
    above_avg: '#c8c87a',
    mixed: '#c8a060',
    low: '#c07070',
  };
  const DOW = ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'];
  const MON = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];

  const fmtDayLabel = (d) => {
    const isToday = d.getTime() === today.getTime();
    const dow = DOW[d.getDay()];
    const dayNum = d.getDate();
    const mon = MON[d.getMonth()];
    return `<span class="cal-day__label-dow">${dow}</span>${dayNum} ${mon}${isToday ? ' ●' : ''}`;
  };

  // Build total event count for hint (+ próximos 7 días)
  const totalEvents = Object.values(events).reduce((s, arr) => s + arr.length, 0);
  const next7 = Object.values(events).reduce(
    (s, arr) => s + arr.filter((e) => e.diffDays > 0 && e.diffDays <= 7).length, 0);
  const reported14 = Object.values(events).reduce(
    (s, arr) => s + arr.filter((e) => e.diffDays <= 0 && e.diffDays >= -14).length, 0);
  const hintEl = document.getElementById('cal-hint');
  if (hintEl) {
    hintEl.innerHTML = `${totalEvents} presentaciones · ` +
      `<span style="color:var(--positive);">${next7} próximos 7d</span> · ` +
      `<span style="color:var(--accent);">${reported14} reportadas 14d</span> · click para detalle`;
  }

  // Legend
  const legend = `
    <div class="cal-legend">
      <span><span class="cal-legend__dot" style="background:var(--accent);opacity:0.9;"></span>Hoy</span>
      <span><span class="cal-legend__dot" style="background:var(--positive);"></span>Próximos</span>
      <span><span class="cal-legend__dot" style="background:var(--text-3);"></span>Pasados</span>
      <span style="color:var(--text-2);font-style:italic;">~ fecha estimada</span>
      <span style="color:var(--text-3);">Color = tier de calidad</span>
    </div>`;

  // Build days HTML — only render days that have events OR are today
  const daysCols = days.map((d) => {
    const iso = d.toISOString().split('T')[0];
    const isToday = d.getTime() === today.getTime();
    const isPast  = d < today;
    const dayEvts = events[iso] || [];

    if (!isToday && dayEvts.length === 0) return ''; // skip empty non-today days

    const evtCards = dayEvts
      .sort((a, b) => (b.rating_composite || 0) - (a.rating_composite || 0))
      .map((ev) => {
        const col = TIER_COLOR[ev.rating_tier] || 'var(--text-2)';
        const hasUpdate = ev.type === 'past' && typeof latestUpdateFor === 'function' && latestUpdateFor(ev.ticker);
        const cardCls = [
          'cal-card',
          ev.type === 'past' ? 'cal-card--past' : '',
          isToday ? 'cal-card--today' : '',
          ev.estimated ? 'cal-card--est' : '',
        ].filter(Boolean).join(' ');
        const titleTxt = (ev.name || ev.ticker) + (ev.estimated ? ' · fecha estimada' : '');
        return `
          <div class="${cardCls}" data-ticker="${ev.ticker}" title="${titleTxt}">
            <div class="cal-card__ticker">${ev.estimated ? '~' : ''}${ev.ticker}${hasUpdate ? ' <span class="cal-card__note" title="resumen disponible en la ficha">✓</span>' : ''}</div>
            <span class="cal-card__tier" style="background:${col}22;color:${col};">${(ev.rating_tier||'').replace(/_/g,' ')}</span>
          </div>`;
      }).join('');

    const dayCls = [
      'cal-day',
      isToday ? 'cal-day--today' : '',
      isPast  ? 'cal-day--past'  : '',
    ].filter(Boolean).join(' ');

    return `
      <div class="${dayCls}">
        <div class="cal-day__label">${fmtDayLabel(d)}</div>
        <div class="cal-events">${evtCards}</div>
      </div>`;
  }).filter(Boolean).join('');

  el.innerHTML = legend + `<div class="cal-scroll"><div class="cal-track">${daysCols}</div></div>`;

  // Wire click events on cal-cards
  el.querySelectorAll('.cal-card').forEach((card) => {
    card.addEventListener('click', () => openDrawer(card.dataset.ticker));
  });
}

/* =====================================================================
   PRECIOS DE COMPRA A LA TIR EXIGIDA (8-nov-2026)
   BU-BZ del Excel: TIR exigida de Roger y precio al que cada método la cumple.
   23-dic-2026: método nuevo (src/valuation_v2.py); en pequeño, los precios del anterior (CG-CJ), de respaldo.
   ===================================================================== */
const BUY = { zone: 'todas', showAll: false };
const BUY_ZONES = [
  ['todas', 'todas'], ['ambos', 'cumple por los dos'], ['uno', 'cumple por uno'],
  ['cerca', 'a menos del 10%'], ['lejos', 'lejos'],
];
function buyPx(v) {
  if (v == null || isNaN(v)) return '—';
  return v >= 1000 ? v.toLocaleString('es-ES', { maximumFractionDigits: 0 })
                   : v.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function buyGap(c) {
  const g = [c.buy_gap_mc, c.buy_gap_dcf].filter((x) => x != null && !isNaN(x));
  return g.length ? Math.max(...g) : null;
}
function buyBar(c) {
  const vals = [c.price, c.dcf_bull, c.buy_price_mc, c.buy_price_dcf].filter((x) => x != null && !isNaN(x) && x > 0);
  if (!vals.length || !(c.price > 0)) return '';
  const top = Math.max(...vals) * 1.08;
  const x = (v) => Math.max(0, Math.min(100, (v / top) * 100)).toFixed(2) + '%';
  let h = '';
  if (c.dcf_bear != null && c.dcf_bull != null && c.dcf_bull > 0) {
    h += `<span class="buybar__rng" style="left:${x(c.dcf_bear)};width:calc(${x(c.dcf_bull)} - ${x(c.dcf_bear)})" title="DCF bajista ${buyPx(c.dcf_bear)} · alcista ${buyPx(c.dcf_bull)}"></span>`;
  }
  if (c.buy_price_dcf > 0) h += `<span class="buybar__dcf" style="left:${x(c.buy_price_dcf)}" title="compra DCF ${buyPx(c.buy_price_dcf)}"></span>`;
  if (c.buy_price_mc > 0) h += `<span class="buybar__mc" style="left:${x(c.buy_price_mc)}" title="compra MC ${buyPx(c.buy_price_mc)}"></span>`;
  h += `<span class="buybar__px" style="left:${x(c.price)}" title="precio ${buyPx(c.price)}"></span>`;
  return `<div class="buybar">${h}</div>`;
}
function renderBuyPanel() {
  const target = document.getElementById('buy-panel');
  if (!target) return;
  const all = STATE.filtered.filter((c) => c.tir_required != null && !isNaN(c.tir_required));
  if (!all.length) { target.style.display = 'none'; return; }
  const counts = {};
  all.forEach((c) => { counts[c.buy_zone || 'lejos'] = (counts[c.buy_zone || 'lejos'] || 0) + 1; });
  let rows = BUY.zone === 'todas' ? all : all.filter((c) => (c.buy_zone || 'lejos') === BUY.zone);
  rows = [...rows].sort((a, b) => (buyGap(b) ?? -9) - (buyGap(a) ?? -9));
  const shown = BUY.showAll ? rows : rows.slice(0, 15);
  const F = CHARTS.fmt;
  const pctS = (v) => (v == null || isNaN(v) ? '—' : (v > 0 ? '+' : '') + (v * 100).toFixed(0) + '%');
  const cls = (v) => (v == null || isNaN(v) ? '' : v >= 0 ? 'positive' : 'negative');
  const prev = (v) => (v == null || isNaN(v) ? '' : `<div class="buy-nm">antes ${buyPx(v)}</div>`);
  let html = `
    <div class="panel__header">
      <div class="panel__title">precios de compra <em>·</em> tir exigida</div>
      <div class="panel__hint">precio al que cada método cumple la TIR que exiges a esa empresa · ordenado por distancia</div>
    </div>
    <div class="chip-row buy-zones">
      ${BUY_ZONES.map(([k, l]) => `<button class="chip ${BUY.zone === k ? 'active' : ''}" data-zone="${k}">${l} ${k === 'todas' ? all.length : (counts[k] || 0)}</button>`).join('')}
    </div>
    <div class="table-wrap">
      <table class="table buy-table">
        <thead><tr>
          <th>ticker</th><th class="num">exiges</th><th class="num">precio</th>
          <th class="num">compra MC</th><th class="num">compra DCF</th><th class="num">distancia</th>
          <th class="num">TIR MC hoy</th><th class="num">TIR DCF hoy</th><th class="buy-th-bar">DCF bajista–alcista · <span class="lg-mc">▮ MC</span> <span class="lg-dcf">▮ DCF</span> <span class="lg-px">● precio</span></th>
        </tr></thead><tbody>`;
  shown.forEach((c) => {
    const g = buyGap(c);
    const dcfT = c.irr_dcf_today == null || isNaN(c.irr_dcf_today) ? '—' : (c.irr_dcf_floor ? '&lt;' : '') + F.pct(c.irr_dcf_today, 1);
    html += `
      <tr data-ticker="${c.ticker}">
        <td><span class="buy-tk">${c.ticker}</span> <span class="buy-zone buy-zone--${c.buy_zone || 'lejos'}"></span>${/^OJO/.test(c.valuation_note || '') ? ` <span class="buy-warn" title="${c.valuation_note.split('. MC:')[0].replace(/"/g, '&quot;')}">⚠ dudosa</span>` : ''}${c.name && c.name !== c.ticker ? `<div class="buy-nm">${c.name}</div>` : ''}</td>
        <td class="num">${F.pct(c.tir_required, 1)}</td>
        <td class="num">${buyPx(c.price)}</td>
        <td class="num">${buyPx(c.buy_price_mc)}${prev(c.buy_price_mc_prev)}</td>
        <td class="num">${buyPx(c.buy_price_dcf)}${prev(c.buy_price_dcf_prev)}</td>
        <td class="num ${cls(g)}">${pctS(g)}</td>
        <td class="num ${cls(c.margin_mc)}">${F.pct(c.irr_mc_today, 1)}</td>
        <td class="num ${cls(c.margin_dcf)}">${dcfT}</td>
        <td class="buy-td-bar">${buyBar(c)}</td>
      </tr>`;
  });
  html += `</tbody></table></div>
    <div class="buy-foot">
      <span>distancia: lo que tiene que moverse el precio para llegar al mayor de los dos precios de compra (negativa = tiene que bajar).</span>
      <span>TIR hoy en verde si cumple la exigida. MC = múltiplos de salida en 2031 más la caja de cada año hasta entonces; DCF = la misma caja y lo que vale el negocio a partir de 2031.</span>
      <span>método del 23-dic-2026; «antes» = precio de compra del método anterior, de respaldo.</span>
      ${rows.length > 15 ? `<button class="chip" id="buy-more">${BUY.showAll ? 'ver solo 15' : 'ver las ' + rows.length}</button>` : ''}
    </div>`;
  target.innerHTML = html;
  target.style.display = 'block';
  target.querySelectorAll('[data-zone]').forEach((b) => b.addEventListener('click', () => { BUY.zone = b.dataset.zone; renderBuyPanel(); }));
  const more = target.querySelector('#buy-more');
  if (more) more.addEventListener('click', () => { BUY.showAll = !BUY.showAll; renderBuyPanel(); });
  target.querySelectorAll('tr[data-ticker]').forEach((tr) => tr.addEventListener('click', () => openDrawer(tr.dataset.ticker)));
}

/* =====================================================================
   REFRESH ORCHESTRATOR
   ===================================================================== */
function refresh() {
  applyFilters();
  renderHeader();
  renderKPIs();
  renderBuyPanel();
  renderTable();
  renderCharts();
  renderScoreV2Table();
  renderEarningsCalendar();
}

/* =====================================================================
   EVENT WIRING
   ===================================================================== */
function wireFilters() {
  $('#filter-min-composite').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    STATE.filters.minComposite = v;
    $('#filter-min-composite-value').textContent = v.toFixed(1);
    refresh();
  });
  $('#filter-max-evfcf').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    STATE.filters.maxEvFcf = v;
    $('#filter-max-evfcf-value').textContent = v === 200 ? '∞' : v.toFixed(0) + 'x';
    refresh();
  });
  $('#filter-min-best-irr').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    STATE.filters.minBestIrr = v;
    $('#filter-min-best-irr-value').textContent = (v * 100).toFixed(0) + '%';
    refresh();
  });
  $('#filter-positive-worst').addEventListener('change', (e) => {
    STATE.filters.onlyPositiveWorst = e.target.checked;
    refresh();
  });
  $('#filter-top-tier').addEventListener('change', (e) => {
    STATE.filters.onlyTopTier = e.target.checked;
    refresh();
  });
  $('#filter-hunting').addEventListener('change', (e) => {
    STATE.filters.onlyHuntingGround = e.target.checked;
    refresh();
  });
  $('#filter-search').addEventListener(
    'input',
    debounce((e) => {
      STATE.filters.search = e.target.value.trim();
      refresh();
    }, 200)
  );
  $('#filter-reset').addEventListener('click', () => {
    STATE.filters.categories.clear();
    STATE.filters.styles.clear();
    STATE.filters.exchanges.clear();
    STATE.filters.minComposite = 0;
    STATE.filters.maxEvFcf = 200;
    STATE.filters.minBestIrr = -1;
    STATE.filters.onlyPositiveWorst = false;
    STATE.filters.onlyTopTier = false;
    STATE.filters.onlyHuntingGround = false;
    STATE.filters.search = '';
    $('#filter-min-composite').value = 0;
    $('#filter-min-composite-value').textContent = '0.0';
    $('#filter-max-evfcf').value = 200;
    $('#filter-max-evfcf-value').textContent = '∞';
    $('#filter-min-best-irr').value = -1;
    $('#filter-min-best-irr-value').textContent = '-100%';
    $('#filter-positive-worst').checked = false;
    $('#filter-top-tier').checked = false;
    $('#filter-hunting').checked = false;
    $('#filter-search').value = '';
    renderSidebar();
    refresh();
  });
  $('#drawer-backdrop').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDrawer();
  });
  // Hero: toggle de etiquetas para todos los tickers
  const heroToggle = $('#hero-labels-toggle');
  if (heroToggle) {
    heroToggle.addEventListener('click', () => {
      STATE.heroLabelsAll = !STATE.heroLabelsAll;
      heroToggle.classList.toggle('active', STATE.heroLabelsAll);
      renderCharts();
    });
  }
  // Sidebar colapsable (móvil)
  const sbToggle = $('#sidebar-toggle');
  if (sbToggle) {
    sbToggle.addEventListener('click', () => {
      document.querySelector('.app').classList.toggle('sidebar-open');
    });
  }
  window.addEventListener(
    'resize',
    debounce(() => {
      Object.values(STATE.charts).forEach((ch) => ch.resize());
    }, 100)
  );
}

/* =====================================================================
   BOOT
   ===================================================================== */
async function boot() {
  try {
    const data = await loadData();
    // STATE.raw mantiene la forma antigua para compatibilidad con el resto del código
    STATE.raw = data.watchlist;
    STATE.backtest = data.backtest;
    STATE.history = data.history;
    STATE.alerts = data.alerts;
    STATE.processBacktest = data.processBacktest;
    STATE.correlations = data.correlations;
    STATE.updates = data.updates;

    renderSidebar();
    wireFilters();
    // CRITICAL: show shell BEFORE rendering charts. ECharts measures container
    // dims at init time; if container is display:none, canvas gets sized to ~0
    // and all data points collapse to a single pixel position.
    $('#loading').style.display = 'none';
    $('#app-shell').style.display = 'grid';
    // Force layout flush before ECharts reads dims
    void document.body.offsetHeight;
    refresh();

    // Render new panels (only if data is available)
    if (STATE.alerts) renderAlertsBanner();
    renderDeltasStrip();
    renderUpdatesFeed();
    if (STATE.backtest) {
      renderBacktestSelector();
      renderBacktestControls();
      renderBacktestChart();
      renderBacktestStatsTable();
    }
    if (STATE.history) {
      renderHistorySelector();
      renderHistoryChart();
    }
    if (STATE.processBacktest) renderProcessBacktest();
    if (STATE.correlations) renderCorrelations();

    // Extra safety: resize after one frame in case of any lingering size issues
    requestAnimationFrame(() => {
      Object.values(STATE.charts).forEach((ch) => ch.resize());
    });
  } catch (e) {
    $('#loading').textContent = 'Error: ' + e.message;
    console.error(e);
  }
}

document.addEventListener('DOMContentLoaded', boot);

/* =====================================================================
   V2.0 PANELS — Process Backtest + Correlations
   ===================================================================== */
function renderProcessBacktest() {
  const target = document.getElementById('process-backtest-panel');
  if (!target || !STATE.processBacktest) return;
  const pb = STATE.processBacktest;
  const meta = pb.meta || {};
  const drift = pb.drift_summary || [];

  let html = `
    <div class="panel__header">
      <div class="panel__title">process backtest <em>·</em> rating drift</div>
      <div class="panel__hint">${meta.n_snapshots ?? 0} snapshots · ${meta.first_snapshot || '—'} → ${meta.last_snapshot || '—'}</div>
    </div>
  `;
  if (!meta.has_enough_data) {
    html += `<div style="padding:24px;color:var(--text-2);font-family:var(--font-mono);font-size:12px;text-align:center;">
      <strong style="color:var(--accent);">Acumulando snapshots.</strong><br/>
      Cuando haya al menos 6 meses de snapshots semanales, este panel mostrará la correlación entre rating composite_geometric (en t) y forward return 3m/6m/12m.<br/>
      Hoy: <strong>${meta.n_snapshots}</strong> snapshots.<br/>
      ${drift.length > 0 ? 'Mientras tanto, mostramos drift de rating entre el primer y último snapshot disponible:' : ''}
    </div>`;
  }
  if (drift.length > 0) {
    html += `<div class="stats-mini-table" style="grid-template-columns: 1fr 1fr 1fr 1fr 1fr 1fr;">
      <div class="header">Ticker</div>
      <div class="header num">Rating Δ</div>
      <div class="header num">Geom Δ</div>
      <div class="header num">Price %</div>
      <div class="header num">From → To</div>
      <div class="header num">N obs</div>`;
    drift.slice(0, 30).forEach(d => {
      const ratingD = d.rating_delta != null ? d.rating_delta.toFixed(2) : '—';
      const geomD = d.geom_delta != null ? d.geom_delta.toFixed(2) : '—';
      const priceP = d.price_pct_change != null ? (d.price_pct_change*100).toFixed(1)+'%' : '—';
      const cls_r = d.rating_delta > 0 ? 'positive' : d.rating_delta < 0 ? 'negative' : '';
      const cls_g = d.geom_delta > 0 ? 'positive' : d.geom_delta < 0 ? 'negative' : '';
      const cls_p = d.price_pct_change > 0 ? 'positive' : d.price_pct_change < 0 ? 'negative' : '';
      html += `
        <div class="name accent">${d.ticker}</div>
        <div class="num ${cls_r}">${ratingD}</div>
        <div class="num ${cls_g}">${geomD}</div>
        <div class="num ${cls_p}">${priceP}</div>
        <div class="num" style="font-size:9px;color:var(--text-2);">${d.rating_first?.toFixed(1) ?? '—'} → ${d.rating_last?.toFixed(1) ?? '—'}</div>
        <div class="num">${d.n_obs}</div>
      `;
    });
    html += '</div>';
  }
  target.innerHTML = html;
}

function renderCorrelations() {
  const target = document.getElementById('correlations-panel');
  if (!target || !STATE.correlations) return;
  const c = STATE.correlations;
  const meta = c.meta || {};
  const redundant = c.redundant_with || {};
  const clusters = c.clusters || {};

  const clusterGroups = {};
  for (const [t, cl] of Object.entries(clusters)) {
    if (!clusterGroups[cl]) clusterGroups[cl] = [];
    clusterGroups[cl].push(t);
  }
  const nonTrivial = Object.entries(clusterGroups).filter(([, ts]) => ts.length >= 2);

  let html = `
    <div class="panel__header">
      <div class="panel__title">diversification <em>·</em> correlation clusters</div>
      <div class="panel__hint">${meta.n_tickers ?? 0} tickers · ${nonTrivial.length} clusters con >=2 names · |corr| > 0.75</div>
    </div>
  `;
  if (meta.error) {
    html += `<div style="padding:16px;color:var(--negative);font-family:var(--font-mono);font-size:12px;">Error: ${meta.error}</div>`;
  } else {
    if (nonTrivial.length === 0) {
      html += `<div style="padding:16px;color:var(--text-2);font-family:var(--font-mono);font-size:12px;">
        Ningun cluster de empresas con correlacion > 0.75 detectado. Buena diversificacion.
      </div>`;
    } else {
      html += `<div style="display:grid;grid-template-columns:repeat(auto-fill, minmax(280px, 1fr));gap:12px;padding:8px 0;">`;
      nonTrivial.forEach(([clId, tickers]) => {
        html += `<div class="cluster-card">
          <div class="cluster-card__head">Cluster #${clId}</div>
          <div class="cluster-card__list">${tickers.map(t => `<button class="chip cluster-chip" data-t="${t}">${t}</button>`).join('')}</div>
        </div>`;
      });
      html += '</div>';
    }
    const flatPairs = [];
    for (const [t, peers] of Object.entries(redundant)) {
      for (const p of peers) {
        if (t < p.ticker) flatPairs.push({ a: t, b: p.ticker, corr: p.corr });
      }
    }
    flatPairs.sort((x, y) => Math.abs(y.corr) - Math.abs(x.corr));
    if (flatPairs.length > 0) {
      html += `<div style="margin-top:14px;">
        <div style="font-family:var(--font-mono);font-size:10px;color:var(--text-2);letter-spacing:0.1em;text-transform:uppercase;margin-bottom:8px;">Top pares correlacionados</div>
        <div class="stats-mini-table" style="grid-template-columns: 1fr 1fr 1fr;">
          <div class="header">Ticker A</div><div class="header">Ticker B</div><div class="header num">Corr 1y</div>`;
      flatPairs.slice(0, 15).forEach(p => {
        html += `<div class="name accent">${p.a}</div><div class="name">${p.b}</div><div class="num ${Math.abs(p.corr) > 0.85 ? 'negative' : ''}">${p.corr.toFixed(2)}</div>`;
      });
      html += '</div></div>';
    }
  }
  target.innerHTML = html;
  target.querySelectorAll('.cluster-chip').forEach(el => {
    el.addEventListener('click', () => openDrawer(el.dataset.t));
  });
}
/* =====================================================================
   SCORE V2 — top 10 ranking table (under the constellation hero)
   ===================================================================== */
function renderScoreV2Table() {
  const target = document.getElementById('score-v2-table');
  if (!target) return;
  const ranked = [...STATE.filtered]
    .filter((c) => c.score_v2 != null)
    .sort((a, b) => (b.score_v2 || 0) - (a.score_v2 || 0))
    .slice(0, 10);
  if (!ranked.length) { target.innerHTML = ''; return; }
  const F = CHARTS.fmt;
  let html = `<div class="stats-mini-table" style="grid-template-columns: 28px 1.4fr 0.8fr 0.8fr 0.9fr 0.7fr 0.8fr 0.7fr;">
    <div class="header num">#</div>
    <div class="header">Ticker</div>
    <div class="header num">Score</div>
    <div class="header num">Geom</div>
    <div class="header num">Surv</div>
    <div class="header num">EV/FCF 5y</div>
    <div class="header num">Asym</div>
    <div class="header num">Weight</div>`;
  ranked.forEach((c, i) => {
    const flags = (c.pure_upside ? ' ★' : '') + (c.moat_erosion_flag ? ' !' : '');
    html += `
      <div class="num" style="color:var(--text-2);">${i + 1}</div>
      <div class="name accent" style="cursor:pointer;" data-ticker="${c.ticker}">${c.ticker}<span style="color:var(--accent);font-size:9px;">${flags}</span></div>
      <div class="num" style="color:var(--accent);font-weight:600;">${c.score_v2.toFixed(1)}</div>
      <div class="num">${F.rating(c.composite_geometric)}</div>
      <div class="num ${c.survival_score >= 0.7 ? 'positive' : c.survival_score < 0.5 ? 'negative' : ''}">${c.survival_score != null ? (c.survival_score*100).toFixed(0)+'%' : '—'}</div>
      <div class="num">${F.multiple(c.ev_fcf_5y_base)}</div>
      <div class="num">${c.asymmetry_v2 != null ? c.asymmetry_v2.toFixed(1) : '—'}</div>
      <div class="num" style="color:var(--accent);">${c.suggested_weight_pct != null ? (c.suggested_weight_pct*100).toFixed(1)+'%' : '—'}</div>
    `;
  });
  html += '</div>';
  target.innerHTML = html;
  target.querySelectorAll('[data-ticker]').forEach((el) => {
    el.addEventListener('click', () => openDrawer(el.dataset.ticker));
  });
}
