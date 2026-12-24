/* =====================================================================
   CHARTS — ECharts configurations
   Every chart reads from the shared DATA object and filters.
   (v2.2: hero labels toggle, backtest drawdown/escala, history ±1σ)
   ===================================================================== */

const THEME = {
  bg: '#121317',
  text0: '#e8e6e0',
  text1: '#a8a39b',
  text2: '#6b6761',
  border: '#2a2d34',
  accent: '#c77d46',
  accentDim: '#8a5530',
  positive: '#7ca878',
  negative: '#b85a5a',
  neutral: '#6b80a8',
  qHunt: '#c77d46',
  qWonderful: '#7a8fb8',
  qTrap: '#8a6b4a',
  qAvoid: '#4a4743',
  font: 'Instrument Sans, system-ui, sans-serif',
  fontMono: 'JetBrains Mono, monospace',
};

const QUADRANT_COLOR = {
  hunting_ground: THEME.qHunt,
  wonderful_expensive: THEME.qWonderful,
  value_trap: THEME.qTrap,
  avoid: THEME.qAvoid,
  unknown: THEME.text2,
};

const QUADRANT_LABEL = {
  hunting_ground: 'Hunting Ground',
  wonderful_expensive: 'Wonderful · Expensive',
  value_trap: 'Value Trap Risk',
  avoid: 'Avoid',
  unknown: 'N/A',
};

const CATEGORY_COLORS = [
  '#c77d46', '#7a8fb8', '#7ca878', '#b85a5a', '#a88c5a',
  '#5a8a8a', '#8a5a8a', '#b88a46', '#6b80a8', '#8a7a5a',
  '#5a7a8a', '#a85a6b', '#7a5a8a', '#8a6b5a', '#5a8a6b',
];

/* ---------- Formatting helpers ---------- */
const fmt = {
  pct: (v, digits = 1) =>
    v == null || isNaN(v) ? '—' : (v * 100).toFixed(digits) + '%',
  num: (v, digits = 2) =>
    v == null || isNaN(v) ? '—' : v.toFixed(digits),
  multiple: (v, digits = 1) =>
    v == null || isNaN(v) ? '—' : v.toFixed(digits) + 'x',
  mcap: (v) => {
    if (v == null || isNaN(v)) return '—';
    if (v >= 1000) return (v / 1000).toFixed(1) + 'B';
    return v.toFixed(0) + 'M';
  },
  rating: (v) => (v == null || isNaN(v) ? '—' : v.toFixed(2)),
};

/* ---------- Base option shared across charts ---------- */
function baseOption() {
  return {
    backgroundColor: 'transparent',
    textStyle: { color: THEME.text0, fontFamily: THEME.font },
    animation: true,
    animationDuration: 600,
    animationEasing: 'cubicOut',
    grid: {
      left: 60,
      right: 30,
      top: 30,
      bottom: 50,
      containLabel: false,
    },
    tooltip: {
      backgroundColor: THEME.bg,
      borderColor: THEME.border,
      borderWidth: 1,
      padding: [8, 10],
      textStyle: {
        color: THEME.text0,
        fontFamily: THEME.fontMono,
        fontSize: 11,
      },
      extraCssText: 'box-shadow: 0 8px 24px rgba(0,0,0,0.6);',
    },
  };
}

function axisStyle() {
  return {
    axisLine: { lineStyle: { color: THEME.border } },
    axisTick: { lineStyle: { color: THEME.border } },
    axisLabel: {
      color: THEME.text2,
      fontFamily: THEME.fontMono,
      fontSize: 10,
    },
    splitLine: { lineStyle: { color: THEME.border, type: 'dashed', opacity: 0.5 } },
    nameTextStyle: {
      color: THEME.text2,
      fontFamily: THEME.fontMono,
      fontSize: 10,
    },
  };
}

/* =====================================================================
   Helper: compute smart axis bounds for log scale.
   Uses P2/P98 to trim outliers, falls back to full range with padding.
   Returns {min, max, outliers: [{value, ticker, side}]}.
   ===================================================================== */
function smartLogBounds(values, tickers, pMin = 0.02, pMax = 0.98, padFactor = 1.2) {
  if (!values.length) return { min: 1, max: 100, outliers: [] };
  const sorted = [...values.map((v, i) => ({ v, t: tickers[i] }))].sort((a, b) => a.v - b.v);
  const loIdx = Math.floor(sorted.length * pMin);
  const hiIdx = Math.min(sorted.length - 1, Math.ceil(sorted.length * pMax));
  const lo = sorted[loIdx].v;
  const hi = sorted[hiIdx].v;
  // Round to nice log boundaries
  const niceMin = Math.pow(10, Math.floor(Math.log10(lo / padFactor)));
  const niceMax = Math.pow(10, Math.ceil(Math.log10(hi * padFactor)));
  const outliers = sorted
    .filter((x) => x.v < niceMin || x.v > niceMax)
    .map((x) => ({ value: x.v, ticker: x.t, side: x.v < niceMin ? 'low' : 'high' }));
  return { min: niceMin, max: niceMax, outliers };
}

/* =====================================================================
   1. QUALITY-VALUE QUADRANT (headline scatter)
   ===================================================================== */
function quadrantChartOption(companies) {
  const THRESH_Q = 7.5;
  const THRESH_EV = 20;

  const valid = companies.filter(
    (c) => c.rating_composite != null && c.ev_fcf != null && c.ev_fcf > 0
  );

  // Smart bounds: trim extreme outliers so the cluster breathes
  const { min: xMin, max: xMax, outliers } = smartLogBounds(
    valid.map((c) => c.ev_fcf),
    valid.map((c) => c.ticker),
    0.02,
    0.95, // clip at P95 to keep chart readable
    1.15
  );

  // Clip outlier points to the edge, mark them visually so they aren't lost
  const data = valid.map((c) => {
    const clipped = Math.max(xMin * 1.02, Math.min(xMax * 0.98, c.ev_fcf));
    const isOutlier = c.ev_fcf > xMax;
    return {
      value: [clipped, c.rating_composite],
      name: c.ticker,
      company: c,
      itemStyle: {
        color: QUADRANT_COLOR[c.quadrant] || THEME.text2,
        borderColor:
          c.quadrant === 'hunting_ground'
            ? THEME.accent
            : isOutlier
            ? THEME.negative
            : 'transparent',
        borderWidth:
          c.quadrant === 'hunting_ground' || isOutlier ? 2 : 0,
        opacity: c.quadrant === 'hunting_ground' ? 1 : 0.75,
      },
      symbol: isOutlier ? 'triangle' : 'circle',
      symbolSize: Math.max(
        8,
        Math.min(28, Math.sqrt(Math.max((c.market_cap_usd_m ?? c.market_cap_m) || 1000, 100) / 500))
      ),
      _isOutlier: isOutlier,
    };
  });

  // Y-axis bounds from rating data
  const ratings = valid.map((c) => c.rating_composite);
  const yMin = Math.max(0, Math.floor(Math.min(...ratings) - 0.5));
  const yMax = Math.min(10, Math.ceil(Math.max(...ratings) + 0.5));

  return {
    ...baseOption(),
    grid: { left: 70, right: 30, top: 30, bottom: 55 },
    xAxis: {
      type: 'log',
      name: `EV / FCF (log) ${outliers.length ? `· ${outliers.length} outliers ▲` : ''}`,
      nameLocation: 'middle',
      nameGap: 32,
      min: xMin,
      max: xMax,
      ...axisStyle(),
    },
    yAxis: {
      type: 'value',
      name: 'Composite Rating',
      nameLocation: 'middle',
      nameGap: 42,
      min: yMin,
      max: yMax,
      ...axisStyle(),
    },
    tooltip: {
      ...baseOption().tooltip,
      formatter: (p) => {
        const c = p.data.company;
        const isOut = p.data._isOutlier;
        return `
          <div style="font-family:${THEME.font};margin-bottom:4px;">
            <span style="color:${THEME.accent};font-weight:500;">${c.ticker}</span>
            <span style="color:${THEME.text2};margin-left:6px;font-size:10px;">${c.category || ''}</span>
            ${isOut ? `<span style="color:${THEME.negative};margin-left:6px;font-size:10px;">▲ outlier</span>` : ''}
          </div>
          <div style="border-top:1px solid ${THEME.border};padding-top:4px;">
            Rating&nbsp;&nbsp; <b>${fmt.rating(c.rating_composite)}</b><br/>
            EV/FCF&nbsp;&nbsp; <b>${fmt.multiple(c.ev_fcf)}</b>${isOut ? ' <span style="color:'+THEME.negative+'">(off-chart)</span>' : ''}<br/>
            ROIC&nbsp;&nbsp;&nbsp;&nbsp; <b>${fmt.pct(c.roic)}</b><br/>
            MCap&nbsp;&nbsp;&nbsp;&nbsp; <b>${fmt.mcap(c.market_cap_usd_m ?? c.market_cap_m)}</b><br/>
            Best IRR&nbsp; <b style="color:${c.irr_best > 0.15 ? THEME.positive : THEME.text1}">${fmt.pct(c.irr_best)}</b><br/>
            <span style="color:${THEME.text2};font-size:10px;">${QUADRANT_LABEL[c.quadrant]}</span>
          </div>
        `;
      },
    },
    series: [
      {
        type: 'scatter',
        data,
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: THEME.accentDim, type: 'dashed', width: 1 },
          label: {
            color: THEME.text2,
            fontFamily: THEME.fontMono,
            fontSize: 9,
          },
          data: [
            { yAxis: THRESH_Q, label: { formatter: `Top Tier ${THRESH_Q}`, position: 'end' } },
            { xAxis: THRESH_EV, label: { formatter: `EV/FCF ${THRESH_EV}x`, position: 'end' } },
          ],
        },
        markArea: {
          silent: true,
          itemStyle: { color: 'rgba(199, 125, 70, 0.05)' },
          data: [
            [
              { xAxis: 5, yAxis: THRESH_Q, name: 'Hunting Ground',
                label: {
                  position: 'insideTopLeft',
                  color: THEME.accent,
                  fontFamily: THEME.fontMono,
                  fontSize: 10,
                  distance: 8,
                  formatter: 'HUNTING GROUND',
                } },
              { xAxis: THRESH_EV, yAxis: 10 },
            ],
          ],
        },
      },
    ],
  };
}

/* =====================================================================
   2. IRR ASYMMETRY DUMBBELL
   ===================================================================== */
function irrAsymmetryOption(companies, limit = 25) {
  const filtered = companies
    .filter((c) => c.irr_worst != null && c.irr_best != null)
    .sort((a, b) => (b.irr_asymmetry_ratio || 0) - (a.irr_asymmetry_ratio || 0))
    .slice(0, limit)
    .reverse(); // reverse para que el mejor quede arriba en barras horizontales

  const tickers = filtered.map((c) => c.ticker);
  const worstData = filtered.map((c) => c.irr_worst * 100);
  const bestData = filtered.map((c) => c.irr_best * 100);

  // Preparar líneas conectando worst con best por empresa
  const lineData = filtered.map((c, i) => [
    [c.irr_worst * 100, i],
    [c.irr_best * 100, i],
  ]);

  return {
    ...baseOption(),
    grid: { left: 65, right: 50, top: 20, bottom: 50 },
    xAxis: {
      type: 'value',
      name: 'IRR %',
      nameLocation: 'middle',
      nameGap: 30,
      axisLabel: {
        ...axisStyle().axisLabel,
        formatter: '{value}%',
      },
      ...axisStyle(),
    },
    yAxis: {
      type: 'category',
      data: tickers,
      axisLabel: {
        color: THEME.text1,
        fontFamily: THEME.fontMono,
        fontSize: 10,
      },
      axisLine: { lineStyle: { color: THEME.border } },
      axisTick: { show: false },
    },
    tooltip: {
      ...baseOption().tooltip,
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params) => {
        const c = filtered[params[0].dataIndex];
        return `
          <div>
            <span style="color:${THEME.accent};">${c.ticker}</span>
            <span style="color:${THEME.text2};margin-left:4px;">${c.category || ''}</span><br/>
            Worst <b style="color:${c.irr_worst > 0 ? THEME.positive : THEME.negative}">${fmt.pct(c.irr_worst)}</b><br/>
            Best&nbsp; <b style="color:${THEME.positive}">${fmt.pct(c.irr_best)}</b><br/>
            Ratio <b>${c.irr_asymmetry_ratio ? c.irr_asymmetry_ratio.toFixed(1) : '—'}x</b>
          </div>
        `;
      },
    },
    series: [
      // Connecting lines
      {
        type: 'custom',
        renderItem: (params, api) => {
          const x0 = api.coord([api.value(0), api.value(2)])[0];
          const x1 = api.coord([api.value(1), api.value(2)])[0];
          const y = api.coord([api.value(0), api.value(2)])[1];
          return {
            type: 'line',
            shape: { x1: x0, y1: y, x2: x1, y2: y },
            style: {
              stroke: THEME.accentDim,
              lineWidth: 1,
              opacity: 0.6,
            },
          };
        },
        data: filtered.map((c, i) => [c.irr_worst * 100, c.irr_best * 100, i]),
        z: 1,
      },
      // Worst IRR dot
      {
        type: 'scatter',
        name: 'Worst',
        data: worstData.map((v, i) => [v, i]),
        symbolSize: 9,
        itemStyle: {
          color: (p) => (p.value[0] >= 0 ? THEME.positive : THEME.negative),
          borderWidth: 0,
        },
        z: 2,
      },
      // Best IRR dot
      {
        type: 'scatter',
        name: 'Best',
        data: bestData.map((v, i) => [v, i]),
        symbolSize: 11,
        itemStyle: {
          color: THEME.accent,
          borderColor: THEME.accent,
          borderWidth: 1,
        },
        z: 3,
      },
      // Zero reference line
      {
        type: 'line',
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: THEME.border, type: 'solid', width: 1 },
          data: [{ xAxis: 0 }],
        },
      },
    ],
  };
}

/* =====================================================================
   3. ROIC vs EV/FCF BUBBLE
   ===================================================================== */
function roicVsValuationOption(companies) {
  const valid = companies.filter(
    (c) => c.roic != null && c.ev_fcf != null && c.ev_fcf > 0
  );

  const { min: xMin, max: xMax } = smartLogBounds(
    valid.map((c) => c.ev_fcf),
    valid.map((c) => c.ticker),
    0.02,
    0.95,
    1.15
  );

  // Y bounds from ROIC data (already in decimal, will ×100 for display)
  const roicValues = valid.map((c) => c.roic * 100);
  const yMin = Math.floor(Math.min(...roicValues, 0) / 10) * 10;
  const yMax = Math.ceil(Math.max(...roicValues) / 10) * 10;

  // Series por categoría para leyenda interactiva
  const byCategory = {};
  valid.forEach((c) => {
    if (!byCategory[c.category]) byCategory[c.category] = [];
    byCategory[c.category].push(c);
  });

  const series = Object.entries(byCategory).map(([cat, items], idx) => ({
    type: 'scatter',
    name: cat,
    data: items.map((c) => {
      const clipped = Math.max(xMin * 1.02, Math.min(xMax * 0.98, c.ev_fcf));
      const isOut = c.ev_fcf > xMax;
      return {
        value: [clipped, c.roic * 100, c.rating_composite, c.ticker],
        company: c,
        _isOutlier: isOut,
        symbol: isOut ? 'triangle' : 'circle',
      };
    }),
    symbolSize: (val) => Math.max(10, Math.min(38, val[2] * 3.5)),
    itemStyle: {
      color: CATEGORY_COLORS[idx % CATEGORY_COLORS.length],
      opacity: 0.75,
      borderColor: THEME.bg,
      borderWidth: 1,
    },
    emphasis: {
      itemStyle: { opacity: 1, borderColor: THEME.accent, borderWidth: 2 },
    },
  }));

  return {
    ...baseOption(),
    grid: { left: 70, right: 30, top: 40, bottom: 55 },
    legend: {
      type: 'scroll',
      top: 0,
      textStyle: { color: THEME.text1, fontFamily: THEME.fontMono, fontSize: 10 },
      pageTextStyle: { color: THEME.text2 },
      pageIconColor: THEME.accent,
      pageIconInactiveColor: THEME.text3,
    },
    xAxis: {
      type: 'log',
      name: 'EV / FCF (log)',
      nameLocation: 'middle',
      nameGap: 32,
      min: xMin,
      max: xMax,
      ...axisStyle(),
    },
    yAxis: {
      type: 'value',
      name: 'ROIC %',
      nameLocation: 'middle',
      nameGap: 45,
      min: yMin,
      max: yMax,
      axisLabel: { ...axisStyle().axisLabel, formatter: '{value}%' },
      ...axisStyle(),
    },
    tooltip: {
      ...baseOption().tooltip,
      formatter: (p) => {
        const c = p.data.company;
        const isOut = p.data._isOutlier;
        return `
          <div>
            <span style="color:${THEME.accent};">${c.ticker}</span>
            <span style="color:${THEME.text2};margin-left:4px;">${c.category}</span>
            ${isOut ? `<span style="color:${THEME.negative};margin-left:4px;">▲</span>` : ''}<br/>
            ROIC&nbsp;&nbsp;&nbsp; <b>${fmt.pct(c.roic)}</b><br/>
            EV/FCF&nbsp; <b>${fmt.multiple(c.ev_fcf)}</b>${isOut ? ' <span style="color:'+THEME.negative+'">(off-chart)</span>' : ''}<br/>
            Rating&nbsp; <b>${fmt.rating(c.rating_composite)}</b><br/>
            MCap&nbsp;&nbsp;&nbsp; <b>${fmt.mcap(c.market_cap_usd_m ?? c.market_cap_m)}</b>
          </div>
        `;
      },
    },
    series,
  };
}

/* =====================================================================
   4. RATING DECOMPOSITION RADAR (compare up to 4)
   ===================================================================== */
function radarOption(companies, selectedTickers) {
  const selected = companies.filter((c) => selectedTickers.includes(c.ticker));
  if (selected.length === 0) return null;

  // Usamos las 8 dims de R2 (la más rica)
  const indicators = [
    { name: 'Financials', max: 17, key: 'r2_financials' },
    { name: 'MOAT', max: 20, key: 'r2_moat' },
    { name: 'Potential', max: 18, key: 'r2_potential' },
    { name: 'Customers', max: 10, key: 'r2_customers' },
    { name: 'Rev Quality', max: 10, key: 'r2_revenue_quality' },
    { name: 'Mgmt', max: 14, key: 'r2_mgmt' },
    { name: 'Ownership', max: 11, key: 'r2_stock' },
    { name: 'Low Risk', max: 44, key: 'r2_risks', invert: true },
  ];

  return {
    ...baseOption(),
    legend: {
      top: 0,
      textStyle: { color: THEME.text1, fontFamily: THEME.fontMono, fontSize: 10 },
    },
    radar: {
      shape: 'polygon',
      indicator: indicators.map((i) => ({ name: i.name, max: i.max })),
      axisName: {
        color: THEME.text1,
        fontFamily: THEME.fontMono,
        fontSize: 10,
      },
      splitLine: { lineStyle: { color: THEME.border } },
      splitArea: { areaStyle: { color: ['transparent', 'rgba(255,255,255,0.015)'] } },
      axisLine: { lineStyle: { color: THEME.border } },
      radius: '60%',
    },
    tooltip: { ...baseOption().tooltip, trigger: 'item' },
    series: [
      {
        type: 'radar',
        data: selected.map((c, i) => ({
          value: indicators.map((ind) => {
            const v = c[ind.key] || 0;
            return ind.invert ? ind.max - Math.abs(v) : v;
          }),
          name: c.ticker,
          lineStyle: {
            color: CATEGORY_COLORS[i % CATEGORY_COLORS.length],
            width: 2,
          },
          areaStyle: {
            color: CATEGORY_COLORS[i % CATEGORY_COLORS.length],
            opacity: 0.1,
          },
          itemStyle: { color: CATEGORY_COLORS[i % CATEGORY_COLORS.length] },
        })),
      },
    ],
  };
}

/* =====================================================================
   5. CATEGORY × DIMENSION HEATMAP
   ===================================================================== */
function heatmapOption(companies) {
  const dims = [
    { name: 'R1 Struct', key: 'rating_1' },
    { name: 'R2 Econ', key: 'rating_2' },
    { name: 'R3 Durab', key: 'rating_3' },
    { name: 'Composite', key: 'rating_composite' },
  ];

  const categories = [...new Set(companies.map((c) => c.category).filter(Boolean))].sort();
  const data = [];

  categories.forEach((cat, y) => {
    dims.forEach((dim, x) => {
      const items = companies.filter((c) => c.category === cat && c[dim.key] != null);
      if (items.length === 0) {
        data.push([x, y, null, 0]);
        return;
      }
      const avg = items.reduce((s, c) => s + c[dim.key], 0) / items.length;
      data.push([x, y, +avg.toFixed(2), items.length]);
    });
  });

  return {
    ...baseOption(),
    grid: { left: 120, right: 40, top: 20, bottom: 40 },
    xAxis: {
      type: 'category',
      data: dims.map((d) => d.name),
      axisLabel: { color: THEME.text1, fontFamily: THEME.fontMono, fontSize: 10 },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'category',
      data: categories,
      axisLabel: { color: THEME.text1, fontFamily: THEME.fontMono, fontSize: 10 },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    visualMap: {
      min: 0,
      max: 10,
      show: true,
      orient: 'horizontal',
      bottom: 0,
      right: 10,
      itemWidth: 12,
      itemHeight: 80,
      textStyle: { color: THEME.text2, fontFamily: THEME.fontMono, fontSize: 9 },
      inRange: {
        color: ['#2a2d34', '#5a4a3a', '#8a6b4a', '#c77d46'],
      },
    },
    tooltip: {
      ...baseOption().tooltip,
      formatter: (p) => {
        const cat = categories[p.data[1]];
        const dim = dims[p.data[0]];
        return `
          <span style="color:${THEME.accent}">${cat}</span><br/>
          ${dim.name}: <b>${p.data[2] ?? '—'}</b><br/>
          <span style="color:${THEME.text2};font-size:10px">n = ${p.data[3]}</span>
        `;
      },
    },
    series: [
      {
        type: 'heatmap',
        data,
        label: {
          show: true,
          color: THEME.text0,
          fontFamily: THEME.fontMono,
          fontSize: 10,
          formatter: (p) => (p.data[2] == null ? '' : p.data[2].toFixed(1)),
        },
        itemStyle: { borderColor: THEME.bg, borderWidth: 2 },
      },
    ],
  };
}

/* =====================================================================
   6. CATEGORY SUNBURST (composition)
   ===================================================================== */
function sunburstOption(companies) {
  // Agrupa por categoría → estilo
  const byCat = {};
  companies.forEach((c) => {
    const cat = c.category || 'Unknown';
    const style = c.style || 'Unknown';
    if (!byCat[cat]) byCat[cat] = {};
    if (!byCat[cat][style]) byCat[cat][style] = [];
    byCat[cat][style].push(c);
  });

  const data = Object.entries(byCat).map(([cat, styles], ci) => ({
    name: cat,
    itemStyle: { color: CATEGORY_COLORS[ci % CATEGORY_COLORS.length] },
    children: Object.entries(styles).map(([style, items]) => ({
      name: style,
      value: items.length,
      itemStyle: { color: CATEGORY_COLORS[ci % CATEGORY_COLORS.length], opacity: 0.7 },
    })),
  }));

  return {
    ...baseOption(),
    tooltip: {
      ...baseOption().tooltip,
      formatter: (p) => `${p.name}: <b>${p.value}</b>`,
    },
    series: [
      {
        type: 'sunburst',
        radius: ['25%', '90%'],
        data,
        label: {
          color: THEME.text0,
          fontFamily: THEME.fontMono,
          fontSize: 10,
        },
        levels: [
          {},
          {
            r0: '25%', r: '55%',
            label: { rotate: 'tangential', fontSize: 10 },
          },
          {
            r0: '55%', r: '88%',
            label: { rotate: 'radial', fontSize: 9 },
          },
        ],
        emphasis: { focus: 'ancestor' },
      },
    ],
  };
}

/* =====================================================================
   7. BACKTEST — line chart, NAV evolution since 2020
   ===================================================================== */
function backtestChartOption(seriesData, activeSeries, opts = {}) {
  const scale = opts.scale === 'linear' ? 'value' : 'log';
  const showDD = !!opts.drawdown;

  const xData = new Set();
  Object.values(seriesData).forEach((s) => s.data.forEach((d) => xData.add(d.date)));
  const dates = [...xData].sort();

  const series = [];
  let colorIdx = 0;
  for (const [name, info] of Object.entries(seriesData)) {
    if (!activeSeries.includes(name)) continue;
    const map = new Map(info.data.map((d) => [d.date, d.nav]));
    const data = dates.map((d) => map.get(d) ?? null);

    // Benchmarks en gris/blanco, baskets en accent o per-category
    let color, dashStyle;
    if (info.type === 'benchmark') {
      color = name === 'S&P 500' ? THEME.text0
            : name === 'NASDAQ 100' ? THEME.neutral
            : THEME.text1;
      dashStyle = 'dashed';
    } else if (name === 'All Watchlist') {
      color = THEME.accent;
      dashStyle = 'solid';
    } else {
      color = CATEGORY_COLORS[colorIdx % CATEGORY_COLORS.length];
      colorIdx++;
      dashStyle = 'solid';
    }

    series.push({
      name,
      type: 'line',
      data,
      smooth: false,
      symbol: 'none',
      lineStyle: {
        color,
        width: name === 'All Watchlist' ? 2.5 : 1.5,
        type: dashStyle,
      },
      itemStyle: { color },
      emphasis: { lineStyle: { width: 3 } },
      connectNulls: true,
      xAxisIndex: 0,
      yAxisIndex: 0,
    });

    // Drawdown serie (panel inferior): dd = nav / running-max - 1
    if (showDD) {
      let runMax = null;
      const dd = data.map((v) => {
        if (v == null) return null;
        runMax = runMax == null ? v : Math.max(runMax, v);
        return ((v / runMax) - 1) * 100;
      });
      series.push({
        name: name + ' DD',
        type: 'line',
        data: dd,
        smooth: false,
        symbol: 'none',
        lineStyle: { color, width: 1, type: dashStyle },
        areaStyle: name === 'All Watchlist'
          ? { color, opacity: 0.12 }
          : undefined,
        itemStyle: { color },
        connectNulls: true,
        xAxisIndex: 1,
        yAxisIndex: 1,
        legendHoverLink: false,
        showSymbol: false,
        tooltip: { show: true },
      });
    }
  }

  const xAxisBase = {
    type: 'category',
    data: dates,
    axisLabel: {
      ...axisStyle().axisLabel,
      formatter: (v) => v.substring(0, 7), // YYYY-MM
      interval: Math.floor(dates.length / 12),
    },
    ...axisStyle(),
  };

  const grids = showDD
    ? [
        { left: 65, right: 30, top: 30, height: '52%' },
        { left: 65, right: 30, top: '72%', height: '20%' },
      ]
    : [{ left: 65, right: 30, top: 30, bottom: 50 }];

  const xAxes = showDD
    ? [
        { ...xAxisBase, gridIndex: 0, axisLabel: { ...xAxisBase.axisLabel, show: false } },
        { ...xAxisBase, gridIndex: 1 },
      ]
    : [{ ...xAxisBase, gridIndex: 0 }];

  const yAxes = [
    {
      type: scale,
      name: 'NAV (base 100)',
      nameLocation: 'middle',
      nameGap: 45,
      gridIndex: 0,
      axisLabel: { ...axisStyle().axisLabel, formatter: '{value}' },
      ...axisStyle(),
    },
  ];
  if (showDD) {
    yAxes.push({
      type: 'value',
      name: 'DD %',
      nameLocation: 'middle',
      nameGap: 45,
      gridIndex: 1,
      max: 0,
      axisLabel: { ...axisStyle().axisLabel, formatter: '{value}%' },
      ...axisStyle(),
    });
  }

  return {
    ...baseOption(),
    grid: grids,
    axisPointer: showDD ? { link: [{ xAxisIndex: 'all' }] } : undefined,
    legend: {
      type: 'scroll',
      top: 0,
      data: series.filter((s) => !s.name.endsWith(' DD')).map((s) => s.name),
      textStyle: { color: THEME.text1, fontFamily: THEME.fontMono, fontSize: 10 },
      pageTextStyle: { color: THEME.text2 },
      pageIconColor: THEME.accent,
      pageIconInactiveColor: THEME.text3,
    },
    xAxis: xAxes,
    yAxis: yAxes,
    tooltip: {
      ...baseOption().tooltip,
      trigger: 'axis',
      axisPointer: { type: 'cross', lineStyle: { color: THEME.border } },
      formatter: (params) => {
        const date = params[0].axisValue;
        let html = `<div style="margin-bottom:4px;color:${THEME.accent};">${date}</div>`;
        params
          .filter((p) => p.value != null)
          .sort((a, b) => b.value - a.value)
          .forEach((p) => {
            const isDD = p.seriesName.endsWith(' DD');
            html += `<div><span style="color:${p.color};">●</span> ${p.seriesName}: <b>${p.value.toFixed(1)}${isDD ? '%' : ''}</b></div>`;
          });
        return html;
      },
    },
    series,
  };
}

/* =====================================================================
   8. MULTIPLE HISTORY — historical EV/FCF, EV/Sales for selected ticker
   With forward projection cone
   ===================================================================== */
function multipleHistoryOption(historyData, ticker, metric = 'ev_fcf') {
  const company = historyData.companies[ticker];
  if (!company) return null;

  const histDates = company.history.map((p) => p.date);
  const histValues = company.history.map((p) => p[metric]);

  // Contexto estadístico: media ±1σ de la propia historia + z-score actual
  const cleanVals = histValues.filter((v) => v != null && isFinite(v));
  let stats = null;
  if (cleanVals.length >= 6) {
    const mean = cleanVals.reduce((a, b) => a + b, 0) / cleanVals.length;
    const sd = Math.sqrt(
      cleanVals.reduce((s, v) => s + (v - mean) ** 2, 0) / cleanVals.length
    );
    const last = [...histValues].reverse().find((v) => v != null && isFinite(v));
    const z = sd > 1e-9 && last != null ? (last - mean) / sd : null;
    stats = { mean, sd, z, last };
  }

  const fwdSeries = [];
  if (company.forward && company.forward.length > 0 && metric === 'ev_fcf') {
    const fwdDates = company.forward.map((p) => p.date);
    fwdSeries.push(
      {
        name: 'Bear projection',
        type: 'line',
        data: fwdDates.map((d, i) => [d, company.forward[i].ev_fcf_bear]),
        lineStyle: { color: THEME.negative, type: 'dashed', width: 1 },
        itemStyle: { color: THEME.negative },
        symbol: 'circle',
        symbolSize: 4,
      },
      {
        name: 'Base projection',
        type: 'line',
        data: fwdDates.map((d, i) => [d, company.forward[i].ev_fcf_base]),
        lineStyle: { color: THEME.text1, type: 'dashed', width: 1.5 },
        itemStyle: { color: THEME.text1 },
        symbol: 'circle',
        symbolSize: 4,
      },
      {
        name: 'Bull projection',
        type: 'line',
        data: fwdDates.map((d, i) => [d, company.forward[i].ev_fcf_bull]),
        lineStyle: { color: THEME.positive, type: 'dashed', width: 1 },
        itemStyle: { color: THEME.positive },
        symbol: 'circle',
        symbolSize: 4,
      }
    );
  }

  const metricLabel = {
    ev_fcf: 'EV / FCF',
    ev_sales: 'EV / Sales',
    ev_ebitda: 'EV / EBITDA',
  }[metric] || metric;

  const zColor = stats && stats.z != null
    ? (stats.z > 1 ? THEME.negative : stats.z < -1 ? THEME.positive : THEME.text1)
    : THEME.text2;
  const zLabel = stats && stats.z != null
    ? `μ ${stats.mean.toFixed(1)}x ± ${stats.sd.toFixed(1)} · ahora ${stats.last.toFixed(1)}x (z ${stats.z >= 0 ? '+' : ''}${stats.z.toFixed(1)}σ ${stats.z > 1 ? 'caro' : stats.z < -1 ? 'barato' : 'normal'} vs su historia)`
    : '';

  return {
    ...baseOption(),
    grid: { left: 65, right: 30, top: 30, bottom: 50 },
    title: zLabel ? {
      text: zLabel,
      right: 10,
      top: 2,
      textStyle: {
        color: zColor, fontFamily: THEME.fontMono,
        fontSize: 10, fontWeight: 400,
      },
    } : undefined,
    legend: {
      top: 0,
      left: 0,
      textStyle: { color: THEME.text1, fontFamily: THEME.fontMono, fontSize: 10 },
    },
    xAxis: {
      type: 'time',
      ...axisStyle(),
    },
    yAxis: {
      type: 'value',
      name: metricLabel,
      nameLocation: 'middle',
      nameGap: 45,
      ...axisStyle(),
    },
    tooltip: {
      ...baseOption().tooltip,
      trigger: 'axis',
      formatter: (params) => {
        let html = `<div style="margin-bottom:4px;color:${THEME.accent};">${params[0].axisValueLabel}</div>`;
        params.forEach((p) => {
          if (p.value == null) return;
          const v = Array.isArray(p.value) ? p.value[1] : p.value;
          html += `<div><span style="color:${p.color};">●</span> ${p.seriesName}: <b>${v != null ? v.toFixed(1) + 'x' : '—'}</b></div>`;
        });
        return html;
      },
    },
    series: [
      {
        name: `${ticker} ${metricLabel} (historical)`,
        type: 'line',
        data: histDates.map((d, i) => [d, histValues[i]]),
        lineStyle: { color: THEME.accent, width: 2 },
        itemStyle: { color: THEME.accent },
        symbol: 'circle',
        symbolSize: 6,
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: THEME.border, type: 'solid' },
          data: [
            {
              xAxis: new Date().toISOString().split('T')[0],
              label: {
                formatter: 'today',
                color: THEME.text2,
                fontFamily: THEME.fontMono,
                fontSize: 9,
                position: 'end',
              },
            },
            ...(stats ? [{
              yAxis: stats.mean,
              lineStyle: { color: THEME.neutral, type: 'dashed', width: 1 },
              label: {
                formatter: `μ ${stats.mean.toFixed(1)}x`,
                color: THEME.neutral,
                fontFamily: THEME.fontMono,
                fontSize: 9,
                position: 'insideEndTop',
              },
            }] : []),
          ],
        },
        markArea: stats ? {
          silent: true,
          itemStyle: { color: 'rgba(107, 128, 168, 0.07)' },
          label: {
            show: true,
            position: 'insideTopRight',
            color: 'rgba(107,128,168,0.55)',
            fontFamily: THEME.fontMono,
            fontSize: 9,
            formatter: '±1σ',
          },
          data: [[
            { yAxis: Math.max(0, stats.mean - stats.sd) },
            { yAxis: stats.mean + stats.sd },
          ]],
        } : undefined,
      },
      ...fwdSeries,
    ],
  };
}

/* Expose globals */
window.CHARTS = {
  quadrant: quadrantChartOption,
  asymmetryQualityConstellation: asymmetryQualityConstellationOption,
  irrAsymmetry: irrAsymmetryOption,
  roicVsValuation: roicVsValuationOption,
  radar: radarOption,
  heatmap: heatmapOption,
  sunburst: sunburstOption,
  backtest: backtestChartOption,
  multipleHistory: multipleHistoryOption,
  fmt,
  THEME,
  QUADRANT_COLOR,
  QUADRANT_LABEL,
  CATEGORY_COLORS,
};

/* =====================================================================
   ASYMMETRY-QUALITY CONSTELLATION (v2.1 headline chart)
   X = EV/FCF 5y base (log, inverted: barato a la derecha)
   Y = composite_geometric
   size = asymmetry_v2
   color = survival_score (visualMap rojo->verde)
   star = pure_upside ; hollow X = kill_flag ; glow = top-N por score_v2
   ===================================================================== */
function asymmetryQualityConstellationOption(companies, opts = {}) {
  const labelsAll = !!opts.labelsAll;
  const valid = companies.filter(
    (c) => c.composite_geometric != null &&
           c.ev_fcf_5y_base != null && c.ev_fcf_5y_base > 0 &&
           c.asymmetry_v2 != null
  );
  if (!valid.length) {
    return { ...baseOption(), title: { text: 'Sin datos v2.1', textStyle: { color: THEME.text2 } } };
  }

  // Top-N por score_v2 para el efecto glow
  const ranked = [...valid].sort((a, b) => (b.score_v2 || 0) - (a.score_v2 || 0));
  const topGlow = new Set(ranked.slice(0, 8).map((c) => c.ticker));

  // Bounds X (log, invertido). Clipamos a P95 para que respire.
  const { min: xMin, max: xMax, outliers } = smartLogBounds(
    valid.map((c) => c.ev_fcf_5y_base),
    valid.map((c) => c.ticker),
    0.02, 0.95, 1.15
  );

  // Survival -> color gradient (rojo -> ambar -> verde)
  const survColor = (s) => {
    if (s == null) return THEME.text2;
    // 0 -> rojo, 0.5 -> ambar, 1 -> verde
    const stops = [
      [0.0, [184, 90, 90]],
      [0.5, [199, 140, 70]],
      [0.7, [168, 156, 100]],
      [1.0, [124, 168, 120]],
    ];
    let lo = stops[0], hi = stops[stops.length - 1];
    for (let i = 0; i < stops.length - 1; i++) {
      if (s >= stops[i][0] && s <= stops[i + 1][0]) { lo = stops[i]; hi = stops[i + 1]; break; }
    }
    const t = (s - lo[0]) / Math.max(1e-6, hi[0] - lo[0]);
    const c = lo[1].map((v, i) => Math.round(v + t * (hi[1][i] - v)));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  };

  // symbolSize a partir de asymmetry_v2 (area ~ sqrt)
  const sizeOf = (asym) => {
    const a = Math.max(0, Math.min(30, asym || 0));
    return 10 + Math.sqrt(a) * 6;  // 10 (asym 0) -> ~43 (asym 30)
  };

  const data = valid.map((c) => {
    const clippedX = Math.max(xMin * 1.02, Math.min(xMax * 0.98, c.ev_fcf_5y_base));
    const kill = !!c.kill_flag;
    const pure = !!c.pure_upside;
    const glow = topGlow.has(c.ticker);
    return {
      value: [clippedX, c.composite_geometric],
      name: c.ticker,
      company: c,
      symbol: kill ? 'pin' : (pure ? 'diamond' : 'circle'),
      symbolSize: sizeOf(c.asymmetry_v2),
      itemStyle: {
        color: kill ? 'transparent' : survColor(c.survival_score),
        borderColor: kill ? THEME.negative
                          : (pure ? THEME.accent : 'rgba(232,230,224,0.25)'),
        borderWidth: kill ? 2 : (pure ? 2 : 0.5),
        borderType: kill ? 'dashed' : 'solid',
        opacity: kill ? 0.9 : 0.9,
        shadowBlur: glow ? 22 : 0,
        shadowColor: glow ? survColor(c.survival_score) : 'transparent',
      },
      label: (glow || labelsAll) ? {
        show: true, formatter: c.ticker, position: 'top',
        color: glow ? THEME.text0 : THEME.text1,
        fontFamily: THEME.fontMono, fontSize: glow ? 10 : 9, fontWeight: glow ? 500 : 400,
      } : { show: false },
    };
  });

  // Y bounds
  const ys = valid.map((c) => c.composite_geometric);
  const yMin = Math.max(0, Math.floor(Math.min(...ys) - 0.5));
  const yMax = Math.min(10, Math.ceil(Math.max(...ys) + 0.5));

  return {
    ...baseOption(),
    grid: { left: 70, right: 36, top: 36, bottom: 58 },
    visualMap: {
      show: true, type: 'continuous', min: 0, max: 1,
      dimension: null, seriesIndex: -1,  // solo leyenda, color lo ponemos manual
      calculable: false,
      orient: 'horizontal', left: 'center', bottom: 4,
      itemWidth: 10, itemHeight: 90,
      text: ['survival 1.0', '0.0'],
      textStyle: { color: THEME.text2, fontFamily: THEME.fontMono, fontSize: 9 },
      inRange: { color: ['#b85a5a', '#c78c46', '#a89c64', '#7ca878'] },
    },
    xAxis: {
      type: 'log', inverse: true,
      name: `EV/FCF a 5y (base, log) - barato ->  ${outliers.length ? '· ' + outliers.length + ' outliers' : ''}`,
      nameLocation: 'middle', nameGap: 34,
      min: xMin, max: xMax, ...axisStyle(),
    },
    yAxis: {
      type: 'value',
      name: 'Composite Geometrico (calidad x supervivencia)',
      nameLocation: 'middle', nameGap: 44,
      min: yMin, max: yMax, ...axisStyle(),
    },
    tooltip: {
      ...baseOption().tooltip,
      formatter: (p) => {
        const c = p.data.company;
        const flags = [];
        if (c.pure_upside) flags.push('<span style="color:'+THEME.accent+'">PURE UPSIDE</span>');
        if (c.kill_flag) flags.push('<span style="color:'+THEME.negative+'">KILL</span>');
        if (c.moat_erosion_flag) flags.push('<span style="color:'+THEME.accent+'">MARGEN DE FCF A LA BAJA</span>');
        return `
          <div style="font-family:${THEME.font};margin-bottom:4px;">
            <span style="color:${THEME.accent};font-weight:600;">${c.ticker}</span>
            <span style="color:${THEME.text2};margin-left:6px;font-size:10px;">${c.category || ''}</span>
            <span style="color:${THEME.text2};margin-left:6px;font-size:10px;">#${c.score_v2_rank ?? '—'} score</span>
          </div>
          <div style="border-top:1px solid ${THEME.border};padding-top:4px;line-height:1.6;">
            Score v2&nbsp;&nbsp;&nbsp; <b style="color:${THEME.accent}">${c.score_v2 != null ? c.score_v2.toFixed(1) : '—'}</b> / 100<br/>
            Composite&nbsp; <b>${fmt.rating(c.composite_geometric)}</b> geom<br/>
            Survival&nbsp;&nbsp; <b>${c.survival_score != null ? (c.survival_score*100).toFixed(0)+'%' : '—'}</b><br/>
            EV/FCF 5y&nbsp; <b>${fmt.multiple(c.ev_fcf_5y_base)}</b> <span style="color:${THEME.text2};font-size:10px;">(hoy ${fmt.multiple(c.ev_fcf)})</span><br/>
            Asym v2&nbsp;&nbsp; <b>${c.asymmetry_v2 != null ? c.asymmetry_v2.toFixed(1) : '—'}</b><br/>
            IRR&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; <b style="color:${c.irr_worst_repriced>0?THEME.positive:THEME.text1}">${fmt.pct(c.irr_worst_repriced)}</b> → <b style="color:${THEME.positive}">${fmt.pct(c.irr_best_repriced)}</b><br/>
            Weight&nbsp;&nbsp;&nbsp; <b style="color:${THEME.accent}">${c.suggested_weight_pct != null ? (c.suggested_weight_pct*100).toFixed(1)+'%' : '—'}</b><br/>
            ${flags.length ? '<div style="margin-top:4px;font-size:10px;">'+flags.join(' · ')+'</div>' : ''}
          </div>
        `;
      },
    },
    series: [
      {
        type: 'scatter',
        data,
        markArea: {
          silent: true,
          itemStyle: { color: 'rgba(124, 168, 120, 0.06)' },
          label: {
            show: true, position: 'insideTopRight',
            color: 'rgba(124,168,120,0.5)', fontFamily: THEME.fontMono,
            fontSize: 9, formatter: 'SWEET SPOT\ncalidad alta · barato 5y',
          },
          // Top-right en eje invertido = X bajo (barato) + Y alto (calidad)
          data: [[{ yAxis: 7.5, xAxis: 15 }, { yAxis: yMax, xAxis: xMin }]],
        },
        markLine: {
          silent: true, symbol: 'none',
          lineStyle: { color: THEME.accentDim, type: 'dashed', width: 1 },
          label: { color: THEME.text2, fontFamily: THEME.fontMono, fontSize: 9 },
          data: [
            { yAxis: 7.5, label: { formatter: 'geom 7.5', position: 'start' } },
            { xAxis: 15, label: { formatter: 'EV/FCF 5y 15x', position: 'middle' } },
          ],
        },
      },
    ],
  };
}
