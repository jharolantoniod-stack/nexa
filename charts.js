// =========================================================
// MÓDULO DE GRÁFICOS (TRADINGVIEW LIGHTWEIGHT + CHART.JS)
// =========================================================
import { round2 } from './db.js';

let tvChart = null;
let tvLineSeries = null;
let tvMonthPrimitive = null;
let tvResizeObserver = null;
let tvPointsData = []; // Almacena los puntos ordenados para zoom
let tvTimeMap = new Map(); // unixSeconds -> movimiento real
let tvFlatMap = new Map(); // unixSeconds -> saldo mantenido (morado)

let donutSummaryChart = null;
let donutCategoriesChart = null;
let barComparisonChart = null;

const COLOR_VENTA = '#16a34a';      // Verde
const COLOR_COMPRA = '#dc2626';     // Rojo
const COLOR_HORIZONTAL = '#9333ea'; // Morado
const COLOR_MES_AMARILLO = '#eab308'; // Amarillo punteado mensual

function formatPEN(val) {
  const num = Number(val || 0);
  const sign = num < 0 ? '-' : '';
  return `${sign}S/ ${Math.abs(num).toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

function getCssVar(name, fallback) {
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

function isDarkMode() {
  return document.documentElement.getAttribute('data-theme') === 'dark';
}

function formatDateTimePE(ms) {
  return new Date(ms).toLocaleString('es-PE', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// =========================================================
// PRIMITIVA TRADINGVIEW: LÍNEAS VERTICALES PUNTEADAS POR MES
// =========================================================
class MonthBoundaryRenderer {
  constructor(items) {
    this._items = items; // [{ x, label }]
  }

  draw(target) {
    target.useMediaCoordinateSpace((scope) => {
      const ctx = scope.context;
      const height = scope.mediaSize.height;
      if (!this._items.length || height <= 0) return;

      ctx.save();
      for (const item of this._items) {
        if (item.x === null || item.x === undefined) continue;
        const x = Math.round(item.x) + 0.5;

        // Línea punteada vertical amarilla
        ctx.beginPath();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = COLOR_MES_AMARILLO;
        ctx.lineWidth = 1.6;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();

        // Etiqueta discreta del mes arriba
        if (item.label) {
          ctx.setLineDash([]);
          ctx.font = '700 10px Inter, sans-serif';
          const padX = 5;
          const textW = ctx.measureText(item.label).width;
          const boxW = textW + padX * 2;
          const boxX = Math.max(4, x - boxW / 2);

          ctx.fillStyle = 'rgba(234, 179, 8, 0.2)';
          ctx.fillRect(boxX, 6, boxW, 16);
          ctx.strokeStyle = 'rgba(234, 179, 8, 0.75)';
          ctx.lineWidth = 1;
          ctx.strokeRect(boxX, 6, boxW, 16);

          ctx.fillStyle = isDarkMode() ? '#fde047' : '#a16207';
          ctx.textBaseline = 'middle';
          ctx.fillText(item.label, boxX + padX, 14);
        }
      }
      ctx.restore();
    });
  }
}

class MonthBoundaryPaneView {
  constructor(source) {
    this._source = source;
    this._items = [];
  }

  update() {
    const timeScale = this._source._chart.timeScale();
    this._items = this._source._boundaries.map((b) => ({
      x: timeScale.timeToCoordinate(b.time),
      label: b.label
    }));
  }

  renderer() {
    return new MonthBoundaryRenderer(this._items);
  }

  zOrder() {
    return 'bottom';
  }
}

class MonthBoundaryPrimitive {
  constructor(chart) {
    this._chart = chart;
    this._boundaries = [];
    this._paneViews = [new MonthBoundaryPaneView(this)];
    this._requestUpdate = null;
  }

  attached({ requestUpdate }) {
    this._requestUpdate = requestUpdate;
  }

  detached() {
    this._requestUpdate = null;
  }

  setBoundaries(boundaries) {
    this._boundaries = boundaries;
    this.updateAllViews();
    this._requestUpdate?.();
  }

  updateAllViews() {
    this._paneViews.forEach((v) => v.update());
  }

  paneViews() {
    return this._paneViews;
  }
}

function getMonthBoundariesBetween(startSec, endSec) {
  const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const result = [];
  const startDate = new Date(startSec * 1000);
  // Empieza en el 1ro del mes siguiente al inicio, o del mismo mes si coincide exacto
  let cursor = new Date(startDate.getFullYear(), startDate.getMonth(), 1, 0, 0, 0, 0);
  if (Math.floor(cursor.getTime() / 1000) < startSec) {
    cursor = new Date(startDate.getFullYear(), startDate.getMonth() + 1, 1, 0, 0, 0, 0);
  }

  while (true) {
    const sec = Math.floor(cursor.getTime() / 1000);
    if (sec > endSec) break;
    result.push({
      time: sec,
      label: `${monthNames[cursor.getMonth()]} ${String(cursor.getFullYear()).slice(-2)}`
    });
    cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1, 0, 0, 0, 0);
  }
  return result;
}

// =========================================================
// 1. GRÁFICO PRINCIPAL ESTILO TRADINGVIEW
// =========================================================
function ensureTvChart() {
  const container = document.getElementById('tv-chart-container');
  const tooltip = document.getElementById('tv-chart-tooltip');
  if (!container || typeof window.LightweightCharts === 'undefined') return null;

  if (tvChart) return tvChart;

  const dark = isDarkMode();
  const textColor = getCssVar('--text-muted', dark ? '#94a3b8' : '#64748b');
  const gridColor = dark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.06)';

  tvChart = window.LightweightCharts.createChart(container, {
    width: container.clientWidth || 600,
    height: container.clientHeight || 350,
    layout: {
      background: { type: 'solid', color: 'transparent' },
      textColor,
      fontFamily: "'Inter', sans-serif"
    },
    grid: {
      vertLines: { color: gridColor },
      horzLines: { color: gridColor }
    },
    crosshair: {
      mode: window.LightweightCharts.CrosshairMode.Normal
    },
    rightPriceScale: {
      borderColor: gridColor,
      scaleMargins: { top: 0.14, bottom: 0.12 }
    },
    timeScale: {
      borderColor: gridColor,
      timeVisible: true,
      secondsVisible: false,
      rightOffset: 4
    },
    localization: {
      locale: 'es-PE',
      priceFormatter: (price) => formatPEN(price)
    }
  });

  // Línea principal segmentada por color (Verde venta / Rojo compra / Morado horizontal)
  tvLineSeries = tvChart.addLineSeries({
    color: COLOR_HORIZONTAL,
    lineWidth: 3,
    crosshairMarkerVisible: true,
    crosshairMarkerRadius: 5,
    priceLineVisible: true,
    lastValueVisible: true
  });

  // Primitiva para líneas punteadas verticales amarillas por mes
  tvMonthPrimitive = new MonthBoundaryPrimitive(tvChart);
  tvLineSeries.attachPrimitive(tvMonthPrimitive);

  // Tooltip interactivo al pasar cursor o tocar en móvil
  tvChart.subscribeCrosshairMove((param) => {
    if (!tooltip) return;
    if (
      !param.point ||
      param.time === undefined ||
      param.point.x < 0 ||
      param.point.y < 0 ||
      param.point.x > container.clientWidth ||
      param.point.y > container.clientHeight
    ) {
      tooltip.classList.add('hidden');
      return;
    }

    const t = Number(param.time);
    const mov = tvTimeMap.get(t);
    const flat = tvFlatMap.get(t);

    if (!mov && !flat) {
      tooltip.classList.add('hidden');
      return;
    }

    if (mov) {
      const isSale = mov.type === 'venta';
      const typeLabel = isSale ? 'VENTA' : 'COMPRA';
      const typeColor = isSale ? COLOR_VENTA : COLOR_COMPRA;
      const amount = Number(mov.totalAmount || 0);

      tooltip.innerHTML = `
        <div class="tv-tooltip-title">
          <span style="color:${typeColor};">${typeLabel}</span>
          <span>${formatDateTimePE(mov.timestamp)}</span>
        </div>
        <div><strong>${escapeHtml(mov.productName)}</strong> <small>(${escapeHtml(mov.productSku)})</small></div>
        <div style="margin-top:4px;display:flex;justify-content:space-between;gap:10px;">
          <span>Cantidad: <b>${mov.quantity} u.</b></span>
          <span style="color:${typeColor};font-weight:700;">${isSale ? '+' : '-'}${formatPEN(amount)}</span>
        </div>
        ${
          isSale
            ? `<div style="margin-top:2px;font-size:0.74rem;">Ganancia: <b style="color:${COLOR_VENTA};">${formatPEN(mov.profit)}</b></div>`
            : ''
        }
        <div style="margin-top:3px;padding-top:3px;border-top:1px solid var(--border);display:flex;justify-content:space-between;gap:8px;font-size:0.73rem;">
          <span>Saldo caja:</span>
          <b>${formatPEN(mov.runningBalance)}</b>
        </div>
      `;
    } else if (flat) {
      tooltip.innerHTML = `
        <div class="tv-tooltip-title">
          <span style="color:${COLOR_HORIZONTAL};">SIN MOVIMIENTO</span>
          <span>${formatDateTimePE(t * 1000)}</span>
        </div>
        <div style="font-size:0.76rem;display:flex;justify-content:space-between;gap:8px;">
          <span>Saldo mantenido:</span>
          <b>${formatPEN(flat.balance)}</b>
        </div>
      `;
    }

    tooltip.classList.remove('hidden');

    const tipW = tooltip.offsetWidth || 220;
    const tipH = tooltip.offsetHeight || 110;
    let left = param.point.x + 14;
    let top = param.point.y - tipH - 12;

    if (left + tipW > container.clientWidth) {
      left = Math.max(8, param.point.x - tipW - 14);
    }
    if (top < 8) {
      top = Math.min(container.clientHeight - tipH - 8, param.point.y + 16);
    }

    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  });

  if (typeof ResizeObserver !== 'undefined') {
    tvResizeObserver = new ResizeObserver((entries) => {
      if (!tvChart || !entries.length) return;
      const { width, height } = entries[0].contentRect;
      if (width > 0 && height > 0) {
        tvChart.applyOptions({ width, height });
        tvMonthPrimitive?.updateAllViews();
      }
    });
    tvResizeObserver.observe(container);
  }

  return tvChart;
}

export function renderTradingViewChart(movements = [], rangeDays = '30') {
  const emptyEl = document.getElementById('tv-chart-empty');
  const tooltip = document.getElementById('tv-chart-tooltip');

  const activeMovs = movements
    .filter((m) => m.status !== 'anulado')
    .slice()
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

  if (activeMovs.length === 0) {
    emptyEl?.classList.remove('hidden');
    tooltip?.classList.add('hidden');
    if (tvLineSeries) {
      tvLineSeries.setData([]);
      tvLineSeries.setMarkers([]);
    }
    tvMonthPrimitive?.setBoundaries([]);
    tvPointsData = [];
    tvTimeMap.clear();
    tvFlatMap.clear();
    return;
  }

  emptyEl?.classList.add('hidden');
  const chart = ensureTvChart();
  if (!chart) return;

  tvTimeMap.clear();
  tvFlatMap.clear();

  const lineData = [];
  const markers = [];
  const monthBoundaries = [];

  const firstMovSec = Math.floor((Number(activeMovs[0].timestamp) || Date.now()) / 1000);
  const lastMovSec = Math.floor((Number(activeMovs[activeMovs.length - 1].timestamp) || Date.now()) / 1000);
  const nowSec = Math.floor(Date.now() / 1000);
  const timelineEndSec = Math.max(lastMovSec, nowSec);

  // Calcula todos los inicios de mes dentro del rango (incluyendo el 1ro del mes inicial si es cercano)
  const firstDate = new Date(firstMovSec * 1000);
  const initialMonthStartSec = Math.floor(
    new Date(firstDate.getFullYear(), firstDate.getMonth(), 1, 0, 0, 0, 0).getTime() / 1000
  );
  const allMonthBounds = getMonthBoundariesBetween(firstMovSec, timelineEndSec);

  let runningBalance = 0;
  let lastPushedTime = 0;

  // Ancla Whitespace al 1ro del mes inicial para dibujar su línea amarilla sin inventar saldo previo
  if (initialMonthStartSec < firstMovSec - 2) {
    lineData.push({ time: initialMonthStartSec });
    monthBoundaries.push({
      time: initialMonthStartSec,
      label: `${['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'][firstDate.getMonth()]} ${String(firstDate.getFullYear()).slice(-2)}`
    });
    lastPushedTime = initialMonthStartSec;
  }

  // Punto inicial en S/ 0.00 justo 1 segundo antes del primer movimiento para dibujar el primer trazo con su color
  const anchorStartSec = Math.max(lastPushedTime + 1, firstMovSec - 1);
  lineData.push({
    time: anchorStartSec,
    value: 0,
    color: COLOR_HORIZONTAL
  });
  tvFlatMap.set(anchorStartSec, { balance: 0 });
  lastPushedTime = anchorStartSec;

  let boundIdx = 0;

  for (const m of activeMovs) {
    const isSale = m.type === 'venta';
    const amount = Number(m.totalAmount || 0);
    let targetSec = Math.floor((Number(m.timestamp) || Date.now()) / 1000);
    if (targetSec <= lastPushedTime) {
      targetSec = lastPushedTime + 1;
    }

    // Inserta delimitadores de mes (en morado horizontal) entre el punto anterior y este movimiento
    while (boundIdx < allMonthBounds.length && allMonthBounds[boundIdx].time < targetSec) {
      const b = allMonthBounds[boundIdx];
      boundIdx += 1;
      if (b.time > lastPushedTime && b.time < targetSec - 1) {
        lineData.push({
          time: b.time,
          value: runningBalance,
          color: COLOR_HORIZONTAL
        });
        tvFlatMap.set(b.time, { balance: runningBalance });
        monthBoundaries.push(b);
        lastPushedTime = b.time;
      }
    }

    // Si pasaron más de 5 segundos desde el último punto, sostiene horizontalmente en MORADO hasta 1s antes del movimiento
    if (targetSec - lastPushedTime > 5) {
      const plateauTime = targetSec - 1;
      lineData.push({
        time: plateauTime,
        value: runningBalance,
        color: COLOR_HORIZONTAL
      });
      tvFlatMap.set(plateauTime, { balance: runningBalance });
      lastPushedTime = plateauTime;
    }

    const newBalance = round2(runningBalance + (isSale ? amount : -amount));
    const segmentColor =
      newBalance === runningBalance
        ? COLOR_HORIZONTAL
        : isSale
        ? COLOR_VENTA
        : COLOR_COMPRA;

    const movTime = Math.max(targetSec, lastPushedTime + 1);
    lineData.push({
      time: movTime,
      value: newBalance,
      color: segmentColor
    });

    const enriched = { ...m, runningBalance: newBalance };
    tvTimeMap.set(movTime, enriched);

    markers.push({
      time: movTime,
      position: isSale ? 'aboveBar' : 'belowBar',
      color: segmentColor,
      shape: isSale ? 'arrowUp' : 'arrowDown',
      text: `${isSale ? '+' : '-'}S/${Math.round(amount)}`
    });

    runningBalance = newBalance;
    lastPushedTime = movTime;
  }

  // Extiende línea horizontal en MORADO hasta hoy si ha pasado más de 1 minuto desde el último movimiento
  if (nowSec - lastPushedTime > 60) {
    while (boundIdx < allMonthBounds.length && allMonthBounds[boundIdx].time <= nowSec) {
      const b = allMonthBounds[boundIdx];
      boundIdx += 1;
      if (b.time > lastPushedTime && b.time < nowSec) {
        lineData.push({
          time: b.time,
          value: runningBalance,
          color: COLOR_HORIZONTAL
        });
        tvFlatMap.set(b.time, { balance: runningBalance });
        monthBoundaries.push(b);
        lastPushedTime = b.time;
      }
    }

    if (nowSec > lastPushedTime) {
      lineData.push({
        time: nowSec,
        value: runningBalance,
        color: COLOR_HORIZONTAL
      });
      tvFlatMap.set(nowSec, { balance: runningBalance });
    }
  }

  tvPointsData = lineData.filter((pt) => pt.value !== undefined);
  tvLineSeries.setData(lineData);
  tvLineSeries.setMarkers(markers);
  tvMonthPrimitive.setBoundaries(monthBoundaries);

  setTvRange(rangeDays);
}

export function setTvRange(rangeDays = '30') {
  if (!tvChart || tvPointsData.length === 0) return;

  if (rangeDays === 'all' || tvPointsData.length === 1) {
    tvChart.timeScale().fitContent();
    tvMonthPrimitive?.updateAllViews();
    return;
  }

  const days = Number(rangeDays) || 30;
  const lastTime = tvPointsData[tvPointsData.length - 1].time;
  const firstTime = tvPointsData[0].time;
  const fromTime = lastTime - days * 86400;

  if (fromTime <= firstTime) {
    tvChart.timeScale().fitContent();
  } else {
    try {
      tvChart.timeScale().setVisibleRange({
        from: fromTime,
        to: lastTime + 3600
      });
    } catch (_) {
      tvChart.timeScale().fitContent();
    }
  }
  tvMonthPrimitive?.updateAllViews();
}

// =========================================================
// 2. GRÁFICOS ANALÍTICOS (DONAS Y BARRAS QUINCENAL/MENSUAL)
// =========================================================
function getPeriodKey(ms, periodMode) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const mm = String(m).padStart(2, '0');
  if (periodMode === 'mensual') {
    return `${y}-${mm}`;
  }
  const q = d.getDate() <= 15 ? 'Q1' : 'Q2';
  return `${y}-${mm}-${q}`;
}

function getRecentPeriodBuckets(periodMode, count = 6) {
  const now = new Date();
  const buckets = [];
  const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  if (periodMode === 'mensual') {
    for (let i = count - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const y = d.getFullYear();
      const m = d.getMonth();
      const key = `${y}-${String(m + 1).padStart(2, '0')}`;
      buckets.push({
        key,
        label: `${monthNames[m]} ${String(y).slice(-2)}`,
        sales: 0,
        purchases: 0,
        profit: 0
      });
    }
    return buckets;
  }

  let y = now.getFullYear();
  let m = now.getMonth();
  let q = now.getDate() <= 15 ? 1 : 2;

  for (let i = 0; i < count; i++) {
    const mm = String(m + 1).padStart(2, '0');
    const key = `${y}-${mm}-Q${q}`;
    const lastDay = new Date(y, m + 1, 0).getDate();
    const label = q === 1 ? `1-15 ${monthNames[m]}` : `16-${lastDay} ${monthNames[m]}`;
    buckets.unshift({
      key,
      label,
      sales: 0,
      purchases: 0,
      profit: 0
    });

    if (q === 2) {
      q = 1;
    } else {
      q = 2;
      m -= 1;
      if (m < 0) {
        m = 11;
        y -= 1;
      }
    }
  }
  return buckets;
}

function renderCustomLegend(containerId, items) {
  const el = document.getElementById(containerId);
  if (!el) return;
  if (!items.length) {
    el.innerHTML = '<span class="text-muted">Sin movimientos en este período.</span>';
    return;
  }
  el.innerHTML = items
    .map(
      (item) => `
      <span class="legend-item">
        <span class="legend-swatch" style="background:${item.color};"></span>
        <span>${escapeHtml(item.label)}: <b>${item.pct}%</b> (${formatPEN(item.value)})</span>
      </span>`
    )
    .join('');
}

export function renderAnalyticalCharts(movements = [], periodMode = 'quincenal') {
  if (typeof window.Chart === 'undefined') return;

  const activeMovs = movements.filter((m) => m.status !== 'anulado');
  const currentKey = getPeriodKey(Date.now(), periodMode);
  const dark = isDarkMode();
  const textColor = getCssVar('--text-muted', dark ? '#94a3b8' : '#64748b');
  const gridColor = dark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.07)';
  const primary = getCssVar('--primary', '#10b981');

  const periodLabelEl = document.getElementById('donut-period-label');
  const barLabelEl = document.getElementById('bar-period-label');
  if (periodLabelEl) {
    periodLabelEl.textContent = periodMode === 'quincenal' ? 'Quincena actual' : 'Mes actual';
  }
  if (barLabelEl) {
    barLabelEl.textContent = periodMode === 'quincenal' ? 'Últimas 6 quincenas' : 'Últimos 6 meses';
  }

  let curSales = 0;
  let curPurchases = 0;
  let curProfit = 0;
  const catSalesMap = new Map();
  const catPurchasesMap = new Map();

  for (const m of activeMovs) {
    if (getPeriodKey(m.timestamp || 0, periodMode) !== currentKey) continue;
    const amt = Number(m.totalAmount || 0);
    const cat = m.categoryName || 'General';
    if (m.type === 'venta') {
      curSales += amt;
      curProfit += Math.max(0, Number(m.profit || 0));
      catSalesMap.set(cat, (catSalesMap.get(cat) || 0) + amt);
    } else {
      curPurchases += amt;
      catPurchasesMap.set(cat, (catPurchasesMap.get(cat) || 0) + amt);
    }
  }

  const summaryCanvas = document.getElementById('donut-summary-canvas');
  if (summaryCanvas) {
    if (donutSummaryChart) donutSummaryChart.destroy();

    const totalSum = curPurchases + curSales + curProfit;
    const hasData = totalSum > 0;
    const summaryItems = hasData
      ? [
          { label: 'Ventas', value: round2(curSales), color: COLOR_VENTA },
          { label: 'Compras', value: round2(curPurchases), color: COLOR_COMPRA },
          { label: 'Ganancia', value: round2(curProfit), color: '#0284c7' }
        ].map((x) => ({ ...x, pct: ((x.value / totalSum) * 100).toFixed(1) }))
      : [];

    renderCustomLegend('donut-summary-legend', summaryItems);

    donutSummaryChart = new window.Chart(summaryCanvas, {
      type: 'doughnut',
      data: {
        labels: hasData ? summaryItems.map((i) => i.label) : ['Sin datos'],
        datasets: [
          {
            data: hasData ? summaryItems.map((i) => i.value) : [1],
            backgroundColor: hasData
              ? summaryItems.map((i) => i.color)
              : [dark ? '#1e293b' : '#e2e8f0'],
            borderWidth: 0
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '66%',
        plugins: {
          legend: { display: false },
          tooltip: {
            enabled: hasData,
            callbacks: {
              label: (ctx) => {
                const pct = ((ctx.raw / totalSum) * 100).toFixed(1);
                return ` ${ctx.label}: ${formatPEN(ctx.raw)} (${pct}%)`;
              }
            }
          }
        }
      }
    });
  }

  const catCanvas = document.getElementById('donut-categories-canvas');
  const catLabelEl = document.getElementById('donut-cat-label');
  if (catCanvas) {
    if (donutCategoriesChart) donutCategoriesChart.destroy();

    const useSales = catSalesMap.size > 0;
    const chosenMap = useSales ? catSalesMap : catPurchasesMap;
    if (catLabelEl) {
      catLabelEl.textContent = useSales ? 'Ventas por categoría' : 'Compras por categoría';
    }

    const palette = ['#10b981', '#3b82f6', '#8b5cf6', '#f97316', '#ec4899', '#14b8a6', '#eab308'];
    const entries = Array.from(chosenMap.entries()).sort((a, b) => b[1] - a[1]);
    const catTotal = entries.reduce((acc, [, v]) => acc + v, 0);
    const hasCatData = catTotal > 0;

    const catItems = entries.map(([name, val], idx) => ({
      label: name,
      value: round2(val),
      color: palette[idx % palette.length],
      pct: ((val / catTotal) * 100).toFixed(1)
    }));

    renderCustomLegend('donut-categories-legend', hasCatData ? catItems : []);

    donutCategoriesChart = new window.Chart(catCanvas, {
      type: 'doughnut',
      data: {
        labels: hasCatData ? catItems.map((i) => i.label) : ['Sin datos'],
        datasets: [
          {
            data: hasCatData ? catItems.map((i) => i.value) : [1],
            backgroundColor: hasCatData
              ? catItems.map((i) => i.color)
              : [dark ? '#1e293b' : '#e2e8f0'],
            borderWidth: 0
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '66%',
        plugins: {
          legend: { display: false },
          tooltip: {
            enabled: hasCatData,
            callbacks: {
              label: (ctx) => {
                const pct = ((ctx.raw / catTotal) * 100).toFixed(1);
                return ` ${ctx.label}: ${formatPEN(ctx.raw)} (${pct}%)`;
              }
            }
          }
        }
      }
    });
  }

  const barCanvas = document.getElementById('bar-comparison-canvas');
  if (barCanvas) {
    if (barComparisonChart) barComparisonChart.destroy();

    const buckets = getRecentPeriodBuckets(periodMode, 6);
    const bucketMap = new Map(buckets.map((b) => [b.key, b]));

    for (const m of activeMovs) {
      const k = getPeriodKey(m.timestamp || 0, periodMode);
      const b = bucketMap.get(k);
      if (!b) continue;
      if (m.type === 'venta') {
        b.sales += Number(m.totalAmount || 0);
        b.profit += Number(m.profit || 0);
      } else {
        b.purchases += Number(m.totalAmount || 0);
      }
    }

    barComparisonChart = new window.Chart(barCanvas, {
      type: 'bar',
      data: {
        labels: buckets.map((b) => b.label),
        datasets: [
          {
            label: 'Ventas',
            data: buckets.map((b) => round2(b.sales)),
            backgroundColor: COLOR_VENTA,
            borderRadius: 5
          },
          {
            label: 'Compras',
            data: buckets.map((b) => round2(b.purchases)),
            backgroundColor: COLOR_COMPRA,
            borderRadius: 5
          },
          {
            label: 'Ganancia neta',
            data: buckets.map((b) => round2(b.profit)),
            backgroundColor: primary,
            borderRadius: 5
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: {
            ticks: { color: textColor, font: { size: 11 } },
            grid: { display: false }
          },
          y: {
            ticks: {
              color: textColor,
              font: { size: 11 },
              callback: (v) => `S/ ${v}`
            },
            grid: { color: gridColor }
          }
        },
        plugins: {
          legend: {
            position: 'bottom',
            labels: { color: textColor, boxWidth: 12, font: { size: 11 } }
          },
          tooltip: {
            callbacks: {
              label: (ctx) => ` ${ctx.dataset.label}: ${formatPEN(ctx.raw)}`
            }
          }
        }
      }
    });
  }
}

// =========================================================
// 3. ACTUALIZACIÓN DE TEMA EN GRÁFICOS EXISTENTES
// =========================================================
export function refreshChartsTheme(movements = [], rangeDays = '30', periodMode = 'quincenal') {
  if (tvChart) {
    const dark = isDarkMode();
    const textColor = getCssVar('--text-muted', dark ? '#94a3b8' : '#64748b');
    const gridColor = dark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.06)';

    tvChart.applyOptions({
      layout: { textColor },
      grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
      rightPriceScale: { borderColor: gridColor },
      timeScale: { borderColor: gridColor }
    });
  }

  renderTradingViewChart(movements, rangeDays);
  renderAnalyticalCharts(movements, periodMode);
}
