// =========================================================
// LÓGICA PRINCIPAL DE NEGOCIO, UI, ALERTAS Y EVENTOS
// =========================================================
import {
  initAuthObserver,
  loginWithEmail,
  loginWithGoogle,
  logoutUser
} from './auth.js';
import {
  ensureInitialSetup,
  subscribeToStoreData,
  saveSettings,
  createCategory,
  renameCategory,
  deleteCategory,
  addAuthorizedUser,
  removeAuthorizedUser,
  suggestNextSku,
  registerPurchase,
  updatePurchaseMovement,
  registerSale,
  updateSaleMovement,
  voidMovement,
  deleteMovement,
  createProductManual,
  updateProductManual,
  deleteProduct,
  round2
} from './db.js';
import {
  renderTradingViewChart,
  setTvRange,
  renderAnalyticalCharts,
  refreshChartsTheme
} from './charts.js';

// =========================================================
// ESTADO GLOBAL EN MEMORIA (SINCRONIZADO CON FIRESTORE)
// =========================================================
const state = {
  user: null,
  products: [],
  movements: [],
  categories: [],
  authorizedUsers: [],
  settings: {
    lowRotationDays: 15,
    theme: localStorage.getItem('app_theme') || 'light',
    palette: localStorage.getItem('app_palette') || 'emerald',
    density: localStorage.getItem('app_density') || 'comfortable'
  },
  activeView: 'dashboard',
  tvRange: '30',
  analyticsPeriod: 'quincenal',
  invTab: 'all',
  compraMode: 'existing',
  compraCostMode: 'total',
  unsubscribeData: null,
  alertsToastShown: false
};

// =========================================================
// UTILIDADES DE FORMATO Y DOM
// =========================================================
const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatPEN(val) {
  const num = Number(val || 0);
  const sign = num < 0 ? '-' : '';
  return `${sign}S/ ${Math.abs(num).toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

function toDatetimeLocalValue(ms = Date.now()) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function parseDatetimeLocal(val) {
  if (!val) return Date.now();
  const parsed = new Date(val).getTime();
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

function formatTimeHHMM(ms) {
  return new Date(ms).toLocaleTimeString('es-PE', {
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatFullDatePE(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('es-PE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
}

function daysSince(ms) {
  if (!ms) return 0;
  const diff = Date.now() - Number(ms);
  return Math.max(0, Math.floor(diff / 86400000));
}

function showToast(message, type = 'info') {
  const container = $('toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 4000);
}

// =========================================================
// DIÁLOGO DE CONFIRMACIÓN / ENTRADA REUTILIZABLE
// =========================================================
let confirmResolver = null;

function showConfirmDialog({
  title = 'Confirmar acción',
  message = '',
  okText = 'Confirmar',
  okClass = 'btn-danger',
  withInput = false,
  inputLabel = '',
  inputValue = ''
}) {
  return new Promise((resolve) => {
    confirmResolver = resolve;
    $('confirm-title').textContent = title;
    $('confirm-message').textContent = message;

    const okBtn = $('confirm-ok-btn');
    okBtn.textContent = okText;
    okBtn.className = `btn ${okClass}`;

    const inputWrap = $('confirm-input-wrapper');
    const inputEl = $('confirm-input');
    if (withInput) {
      inputWrap.classList.remove('hidden');
      $('confirm-input-label').textContent = inputLabel;
      inputEl.value = inputValue;
    } else {
      inputWrap.classList.add('hidden');
    }

    openModal('modal-confirm');
    if (withInput) {
      setTimeout(() => inputEl.focus(), 50);
    }
  });
}

function closeConfirmDialog(confirmed) {
  closeModal('modal-confirm');
  if (!confirmResolver) return;
  const res = confirmResolver;
  confirmResolver = null;
  if (!confirmed) {
    res({ confirmed: false, value: '' });
  } else {
    res({ confirmed: true, value: $('confirm-input').value.trim() });
  }
}

// =========================================================
// CONTROL DE MODALES Y MENÚ FLOTANTE (+)
// =========================================================
function openModal(id) {
  $(id)?.classList.remove('hidden');
}

function closeModal(id) {
  $(id)?.classList.add('hidden');
}

function toggleFabMenu(forceState) {
  const menu = $('fab-menu');
  const btn = $('fab-main-btn');
  const willOpen = forceState !== undefined ? forceState : menu.classList.contains('hidden');
  menu.classList.toggle('hidden', !willOpen);
  btn.classList.toggle('open', willOpen);
  btn.setAttribute('aria-expanded', String(willOpen));
}

// =========================================================
// TEMA, PALETA Y DENSIDAD
// =========================================================
function applyAppearance(settings) {
  const theme = settings.theme || 'light';
  const palette = settings.palette || 'emerald';
  const density = settings.density || 'comfortable';

  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.setAttribute('data-palette', palette);
  document.documentElement.setAttribute('data-density', density);

  localStorage.setItem('app_theme', theme);
  localStorage.setItem('app_palette', palette);
  localStorage.setItem('app_density', density);

  document.querySelectorAll('[data-theme-btn]').forEach((b) => {
    b.classList.toggle('active', b.dataset.themeBtn === theme);
  });
  document.querySelectorAll('[data-palette-btn]').forEach((b) => {
    b.classList.toggle('active', b.dataset.paletteBtn === palette);
  });
  document.querySelectorAll('[data-density-btn]').forEach((b) => {
    b.classList.toggle('active', b.dataset.densityBtn === density);
  });
}

// =========================================================
// ALERTAS DE STOCK MÍNIMO Y BAJA ROTACIÓN
// =========================================================
function computeAlerts() {
  const threshold = Number(state.settings.lowRotationDays || 15);
  const lowStock = [];
  const slowMoving = [];

  for (const p of state.products) {
    const stock = Number(p.stock || 0);
    const minStock = Number(p.minStock || 0);
    if (stock <= minStock) {
      lowStock.push(p);
    }
    const refDate = p.lastSaleAt || p.createdAt;
    const idleDays = daysSince(refDate);
    if (stock > 0 && idleDays >= threshold) {
      slowMoving.push({ ...p, idleDays });
    }
  }

  lowStock.sort((a, b) => Number(a.stock) - Number(b.stock));
  slowMoving.sort((a, b) => b.idleDays - a.idleDays);

  return { lowStock, slowMoving, threshold };
}

function renderAlertsIndicators() {
  const { lowStock, slowMoving, threshold } = computeAlerts();
  const totalAlerts = lowStock.length + slowMoving.length;

  const badge = $('alerts-badge');
  if (totalAlerts > 0) {
    badge.textContent = String(totalAlerts);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  // Tira rápida en Dashboard
  const strip = $('dashboard-alerts-strip');
  if (strip) {
    if (totalAlerts === 0) {
      strip.classList.add('hidden');
      strip.innerHTML = '';
    } else {
      strip.classList.remove('hidden');
      const chips = [];
      if (lowStock.length > 0) {
        chips.push(
          `<button type="button" class="alert-chip alert-chip-warn" data-open-alert="low-stock">⚠️ ${lowStock.length} prod. por reponer</button>`
        );
      }
      if (slowMoving.length > 0) {
        chips.push(
          `<button type="button" class="alert-chip alert-chip-danger" data-open-alert="slow-moving">⏳ ${slowMoving.length} sin vender (+${threshold}d)</button>`
        );
      }
      strip.innerHTML = chips.join('');
    }
  }

  // Badges de pestañas de Inventario
  $('inv-all-count').textContent = String(state.products.length);
  $('inv-low-stock-count').textContent = String(lowStock.length);
  $('inv-slow-count').textContent = String(slowMoving.length);

  // Toast inicial único al entrar si hay alertas
  if (!state.alertsToastShown && state.products.length > 0 && totalAlerts > 0) {
    state.alertsToastShown = true;
    showToast(
      `Tienes ${lowStock.length} productos en stock mínimo y ${slowMoving.length} con baja rotación.`,
      'warn'
    );
  }
}

function openAlertsModal() {
  const { lowStock, slowMoving, threshold } = computeAlerts();
  const body = $('alerts-modal-content');

  if (lowStock.length === 0 && slowMoving.length === 0) {
    body.innerHTML =
      '<div class="empty-state">Todo en orden: ningún producto en stock mínimo ni con baja rotación.</div>';
    openModal('modal-alerts');
    return;
  }

  let html = '';

  if (lowStock.length > 0) {
    html += `
      <div>
        <h4 class="text-warning" style="margin-bottom:0.5rem;">⚠️ Stock mínimo / Por reponer (${lowStock.length})</h4>
        <ul class="settings-list">
          ${lowStock
            .map(
              (p) => `
            <li class="settings-list-item">
              <div>
                <strong>${escapeHtml(p.name)}</strong> <span class="inv-sku">${escapeHtml(p.sku)}</span>
                <div class="text-muted" style="font-size:0.77rem;">Stock actual: <b>${p.stock} u.</b> (Mínimo: ${p.minStock} u.)</div>
              </div>
              <button type="button" class="btn btn-outline btn-xs" data-alert-restock="${p.id}">Reponer</button>
            </li>`
            )
            .join('')}
        </ul>
      </div>`;
  }

  if (slowMoving.length > 0) {
    html += `
      <div class="mt-1">
        <h4 class="text-danger" style="margin-bottom:0.5rem;">⏳ Productos con baja rotación (+${threshold} días sin venta)</h4>
        <ul class="settings-list">
          ${slowMoving
            .map(
              (p) => `
            <li class="settings-list-item">
              <div>
                <strong>${escapeHtml(p.name)}</strong> <span class="inv-sku">${escapeHtml(p.sku)}</span>
                <div class="text-muted" style="font-size:0.77rem;">
                  <b>${p.idleDays} días</b> sin venderse · Stock: ${p.stock} u. · Precio sug.: ${formatPEN(p.suggestedPrice)}
                </div>
              </div>
              <button type="button" class="btn btn-outline btn-xs" data-alert-sell="${p.id}">Vender</button>
            </li>`
            )
            .join('')}
        </ul>
      </div>`;
  }

  body.innerHTML = html;
  openModal('modal-alerts');
}

// =========================================================
// CÁLCULOS DEL DASHBOARD (KPIS + GRÁFICOS)
// =========================================================
function computeCapitalAtCutoff(activeMovs, cutoffMs) {
  let cash = 0;
  for (const m of activeMovs) {
    if ((m.timestamp || 0) > cutoffMs) continue;
    const amt = Number(m.totalAmount || 0);
    cash += m.type === 'venta' ? amt : -amt;
  }

  // Valor de inventario al corte reconstruyendo stock y costo promedio por producto
  let inventoryValue = 0;
  const movsByProduct = new Map();
  for (const m of activeMovs) {
    if ((m.timestamp || 0) > cutoffMs || !m.productId) continue;
    if (!movsByProduct.has(m.productId)) movsByProduct.set(m.productId, []);
    movsByProduct.get(m.productId).push(m);
  }

  for (const p of state.products) {
    let stock = Number(p.stockOffset || 0);
    let unitCost = Number(p.baseUnitCost || 0);
    let val = stock > 0 ? stock * unitCost : 0;

    const pMovs = (movsByProduct.get(p.id) || []).sort(
      (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
    );
    for (const m of pMovs) {
      const qty = Number(m.quantity || 0);
      if (m.type === 'compra') {
        const total = Number(m.totalCost ?? m.totalAmount ?? 0);
        if (stock > 0) {
          val += total;
          stock += qty;
          unitCost = stock > 0 ? val / stock : total / Math.max(1, qty);
        } else {
          stock += qty;
          unitCost = qty > 0 ? total / qty : 0;
          val = stock > 0 ? stock * unitCost : 0;
        }
      } else {
        stock -= qty;
        val = stock > 0 ? stock * unitCost : 0;
      }
    }
    if (stock > 0) {
      inventoryValue += stock * (p.unitCostOverride != null ? Number(p.unitCostOverride) : unitCost);
    }
  }

  return round2(cash + inventoryValue);
}

function renderDashboard() {
  const activeMovs = state.movements.filter((m) => m.status !== 'anulado');

  // 1. Saldo actual de caja (S/) y valor actual de inventario
  let totalSales = 0;
  let totalPurchases = 0;

  const now = new Date();
  const monthStartMs = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const prevMonthEndMs = monthStartMs - 1;

  let monthSales = 0;
  let monthPurchases = 0;
  let monthProfit = 0;
  let monthMovCount = 0;

  for (const m of activeMovs) {
    const amt = Number(m.totalAmount || 0);
    if (m.type === 'venta') {
      totalSales += amt;
    } else {
      totalPurchases += amt;
    }

    if ((m.timestamp || 0) >= monthStartMs) {
      monthMovCount += 1;
      if (m.type === 'venta') {
        monthSales += amt;
        monthProfit += Number(m.profit || 0);
      } else {
        monthPurchases += amt;
      }
    }
  }

  const cashBalance = round2(totalSales - totalPurchases);
  const currentInvValue = round2(
    state.products.reduce(
      (acc, p) => acc + Math.max(0, Number(p.stock || 0)) * Number(p.avgUnitCost || 0),
      0
    )
  );

  const cashEl = $('kpi-cash-balance');
  cashEl.textContent = formatPEN(cashBalance);
  cashEl.className = `kpi-value ${cashBalance >= 0 ? '' : 'text-danger'}`;
  $('kpi-cash-subtitle').textContent = `Valor inventario: ${formatPEN(currentInvValue)}`;

  // 2. Estado del capital vs mes anterior
  const currentCapital = round2(cashBalance + currentInvValue);
  const prevCapital = computeCapitalAtCutoff(activeMovs, prevMonthEndMs);
  const capitalDiff = round2(currentCapital - prevCapital);

  let capitalPctText = '0.0%';
  let badgeClass = 'neutral';
  if (prevCapital !== 0) {
    const pct = (capitalDiff / Math.abs(prevCapital)) * 100;
    capitalPctText = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
    badgeClass = capitalDiff > 0 ? 'positive' : capitalDiff < 0 ? 'negative' : 'neutral';
  } else if (capitalDiff > 0) {
    capitalPctText = '+100%';
    badgeClass = 'positive';
  } else if (capitalDiff < 0) {
    capitalPctText = '-100%';
    badgeClass = 'negative';
  }

  const diffEl = $('kpi-capital-diff-amount');
  diffEl.textContent = `${capitalDiff > 0 ? '+' : ''}${formatPEN(capitalDiff)}`;
  diffEl.className = `kpi-value ${
    capitalDiff > 0 ? 'text-success' : capitalDiff < 0 ? 'text-danger' : ''
  }`;
  const pctBadge = $('kpi-capital-diff-pct');
  pctBadge.textContent = capitalPctText;
  pctBadge.className = `trend-badge ${badgeClass}`;
  $('kpi-capital-prev').textContent = `Mes ant.: ${formatPEN(prevCapital)}`;

  // 3. Balance neto del mes (Ventas - Compras)
  const monthNet = round2(monthSales - monthPurchases);
  const netEl = $('kpi-month-balance');
  netEl.textContent = `${monthNet > 0 ? '+' : ''}${formatPEN(monthNet)}`;
  netEl.className = `kpi-value ${
    monthNet > 0 ? 'text-success' : monthNet < 0 ? 'text-danger' : ''
  }`;
  $('kpi-month-sales').textContent = formatPEN(monthSales);
  $('kpi-month-purchases').textContent = formatPEN(monthPurchases);

  // 4. Flujo del período mensual (Ganancia neta en ventas y actividad)
  const profitEl = $('kpi-month-profit');
  profitEl.textContent = formatPEN(monthProfit);
  profitEl.className = `kpi-value ${monthProfit >= 0 ? 'text-success' : 'text-danger'}`;
  $('kpi-month-flow-meta').textContent = `Ganancia en ventas · ${monthMovCount} movs. este mes`;

  // Gráficos
  if (state.activeView === 'dashboard') {
    renderTradingViewChart(state.movements, state.tvRange);
    renderAnalyticalCharts(state.movements, state.analyticsPeriod);
  }
}

// =========================================================
// SELECTORES DE CATEGORÍA EN TODA LA APP
// =========================================================
function populateCategorySelects() {
  const cats = state.categories;
  const filterIds = ['history-category-filter', 'inventory-category-filter', 'venta-category-filter'];

  filterIds.forEach((id) => {
    const sel = $(id);
    if (!sel) return;
    const prev = sel.value || 'all';
    sel.innerHTML =
      '<option value="all">Todas las categorías</option>' +
      cats.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
    sel.value = cats.some((c) => c.id === prev) ? prev : 'all';
  });

  const formIds = ['compra-new-category', 'product-category'];
  formIds.forEach((id) => {
    const sel = $(id);
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = cats
      .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
      .join('');
    if (prev && cats.some((c) => c.id === prev)) {
      sel.value = prev;
    } else if (cats.length > 0) {
      sel.value = cats[0].id;
    }
  });
}

// =========================================================
// VISTA 2: HISTORIAL DE MOVIMIENTOS POR DÍA
// =========================================================
function renderHistoryView() {
  const search = ($('history-search').value || '').trim().toLowerCase();
  const typeFilter = $('history-type-filter').value;
  const catFilter = $('history-category-filter').value;
  const dateFrom = $('history-date-from').value;
  const dateTo = $('history-date-to').value;
  const showVoided = $('history-show-voided').checked;

  const filtered = state.movements.filter((m) => {
    if (!showVoided && m.status === 'anulado') return false;
    if (typeFilter !== 'all' && m.type !== typeFilter) return false;
    if (catFilter !== 'all' && m.categoryId !== catFilter) return false;
    if (dateFrom && (m.dateKey || '') < dateFrom) return false;
    if (dateTo && (m.dateKey || '') > dateTo) return false;

    if (search) {
      const hay = `${m.productName || ''} ${m.productSku || ''} ${m.notes || ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  // Resumen del filtro
  let sumVentas = 0;
  let sumCompras = 0;
  let sumProfit = 0;
  let activeCount = 0;
  for (const m of filtered) {
    if (m.status === 'anulado') continue;
    activeCount += 1;
    if (m.type === 'venta') {
      sumVentas += Number(m.totalAmount || 0);
      sumProfit += Number(m.profit || 0);
    } else {
      sumCompras += Number(m.totalAmount || 0);
    }
  }

  $('history-filter-summary').innerHTML = `
    <span>Mostrando: <b>${filtered.length}</b> registros (${activeCount} activos)</span>
    <span class="text-success">Ventas: <b>${formatPEN(sumVentas)}</b></span>
    <span class="text-danger">Compras: <b>${formatPEN(sumCompras)}</b></span>
    <span>Ganancia ventas: <b class="text-primary">${formatPEN(sumProfit)}</b></span>
  `;

  const container = $('history-days-list');
  if (filtered.length === 0) {
    container.innerHTML =
      '<div class="empty-state">No hay movimientos que coincidan con los filtros seleccionados.</div>';
    return;
  }

  // Agrupación por dateKey (ya vienen ordenados descendentemente por timestamp)
  const dayGroups = new Map();
  for (const m of filtered) {
    const dk = m.dateKey || 'Sin fecha';
    if (!dayGroups.has(dk)) dayGroups.set(dk, []);
    dayGroups.get(dk).push(m);
  }

  const sortedDays = Array.from(dayGroups.keys()).sort((a, b) => (a < b ? 1 : -1));

  container.innerHTML = sortedDays
    .map((dateKey, idx) => {
      const movs = dayGroups.get(dateKey);
      let daySales = 0;
      let dayPurchases = 0;

      for (const m of movs) {
        if (m.status === 'anulado') continue;
        if (m.type === 'venta') daySales += Number(m.totalAmount || 0);
        else dayPurchases += Number(m.totalAmount || 0);
      }

      const dayNet = round2(daySales - dayPurchases);
      const tintClass = `day-tint-${idx % 5}`;

      const rowsHtml = movs
        .map((m) => {
          const isSale = m.type === 'venta';
          const isVoided = m.status === 'anulado';
          const badgeClass = isVoided
            ? 'badge-voided'
            : isSale
            ? 'badge-venta'
            : 'badge-compra';
          const badgeText = isVoided ? 'ANULADO' : isSale ? 'VENTA' : 'COMPRA';
          const unitLabel = isSale
            ? `P.U.: ${formatPEN(m.unitPrice)}`
            : `C.U.: ${formatPEN(m.unitCost)}`;

          const auditParts = [
            `Reg.: ${escapeHtml(m.createdByName || m.createdBy)}`
          ];
          if (m.updatedBy && m.updatedAt && m.updatedAt !== m.createdAt) {
            auditParts.push(`Edit.: ${escapeHtml(m.updatedByName || m.updatedBy)}`);
          }
          if (isVoided) {
            auditParts.push(
              `Anulado por ${escapeHtml(m.voidedByName || m.voidedBy)} (${formatTimeHHMM(
                m.voidedAt || m.updatedAt
              )})`
            );
          }

          return `
            <div class="movement-row ${isVoided ? 'movement-voided' : ''}">
              <div class="movement-main">
                <span class="movement-badge ${badgeClass}">${badgeText}</span>
                <div class="movement-info">
                  <div class="movement-product-name">
                    ${escapeHtml(m.productName)}
                    <span class="inv-sku">${escapeHtml(m.productSku)}</span>
                  </div>
                  <div class="movement-meta">
                    <span>🕒 ${formatTimeHHMM(m.timestamp)}</span>
                    <span>📁 ${escapeHtml(m.categoryName || 'General')}</span>
                    <span>📦 ${m.quantity} u. (${unitLabel})</span>
                    ${m.notes ? `<span>📝 ${escapeHtml(m.notes)}</span>` : ''}
                  </div>
                  <div class="movement-meta">
                    <span>👤 ${auditParts.join(' · ')}</span>
                  </div>
                </div>
              </div>

              <div class="movement-right">
                <div class="movement-numbers">
                  <span class="movement-amount ${
                    isVoided ? 'text-muted' : isSale ? 'text-success' : 'text-danger'
                  }">
                    ${isSale ? '+' : '-'}${formatPEN(m.totalAmount)}
                  </span>
                  ${
                    isSale && !isVoided
                      ? `<span class="movement-profit ${
                          Number(m.profit) >= 0 ? 'text-success' : 'text-danger'
                        }">Gan.: ${formatPEN(m.profit)}</span>`
                      : ''
                  }
                </div>

                <div class="movement-actions">
                  ${
                    !isVoided
                      ? `<button type="button" class="btn btn-outline btn-xs" data-edit-mov="${m.id}">Editar</button>
                         <button type="button" class="btn btn-outline btn-xs text-warning" data-void-mov="${m.id}">Anular</button>`
                      : ''
                  }
                  <button type="button" class="btn btn-outline btn-xs text-danger" data-delete-mov="${m.id}">Eliminar</button>
                </div>
              </div>
            </div>`;
        })
        .join('');

      return `
        <section class="day-group ${tintClass}">
          <header class="day-group-header">
            <span class="day-group-title">${escapeHtml(formatFullDatePE(dateKey))}</span>
            <div class="day-group-totals">
              <span class="text-success">Ventas: ${formatPEN(daySales)}</span>
              <span class="text-danger">Compras: ${formatPEN(dayPurchases)}</span>
              <span class="${dayNet >= 0 ? 'text-primary' : 'text-danger'}">Neto: ${formatPEN(dayNet)}</span>
            </div>
          </header>
          <div class="day-movements-list">${rowsHtml}</div>
        </section>`;
    })
    .join('');
}

// =========================================================
// VISTA 3: INVENTARIO Y STOCK MÍNIMO
// =========================================================
function renderInventoryView() {
  const search = ($('inventory-search').value || '').trim().toLowerCase();
  const catFilter = $('inventory-category-filter').value;
  const sortMode = $('inventory-sort').value;
  const threshold = Number(state.settings.lowRotationDays || 15);

  let list = state.products.map((p) => {
    const idleDays = daysSince(p.lastSaleAt || p.createdAt);
    const isLowStock = Number(p.stock || 0) <= Number(p.minStock || 0);
    const isSlow = Number(p.stock || 0) > 0 && idleDays >= threshold;
    return { ...p, idleDays, isLowStock, isSlow };
  });

  if (state.invTab === 'low-stock') {
    list = list.filter((p) => p.isLowStock);
  } else if (state.invTab === 'slow-moving') {
    list = list.filter((p) => p.isSlow);
  }

  if (catFilter !== 'all') {
    list = list.filter((p) => p.categoryId === catFilter);
  }

  if (search) {
    list = list.filter((p) =>
      `${p.name || ''} ${p.sku || ''} ${p.categoryName || ''}`.toLowerCase().includes(search)
    );
  }

  list.sort((a, b) => {
    switch (sortMode) {
      case 'stock_asc':
        return Number(a.stock || 0) - Number(b.stock || 0);
      case 'stock_desc':
        return Number(b.stock || 0) - Number(a.stock || 0);
      case 'rotation_desc':
        return b.idleDays - a.idleDays;
      case 'name_asc':
        return String(a.name || '').localeCompare(String(b.name || ''), 'es');
      default:
        return 0;
    }
  });

  const container = $('inventory-list');
  if (list.length === 0) {
    container.innerHTML =
      '<div class="empty-state" style="grid-column:1/-1;">No se encontraron productos en esta vista.</div>';
    return;
  }

  container.innerHTML = list
    .map((p) => {
      const rotationText = p.lastSaleAt
        ? `Última venta hace ${p.idleDays} d.`
        : `Sin ventas aún (${p.idleDays} d.)`;

      return `
        <article class="inv-card ${p.isLowStock ? 'low-stock' : ''}">
          <div class="inv-card-top">
            <div>
              <span class="inv-sku">${escapeHtml(p.sku)}</span>
              <span class="pill-tag">${escapeHtml(p.categoryName || 'General')}</span>
              <h4 class="inv-name">${escapeHtml(p.name)}</h4>
            </div>
            <strong class="${p.isLowStock ? 'text-warning' : 'text-primary'}" style="font-size:1.15rem;">
              ${p.stock} u.
            </strong>
          </div>

          <div class="inv-metrics">
            <div class="inv-metric">
              <small>Costo unit. real</small>
              <strong>${formatPEN(p.avgUnitCost)}</strong>
            </div>
            <div class="inv-metric">
              <small>Precio sugerido (${p.profitMarginPct}%)</small>
              <strong class="text-success">${formatPEN(p.suggestedPrice)}</strong>
            </div>
            <div class="inv-metric">
              <small>Stock mínimo alerta</small>
              <strong>${p.minStock} u.</strong>
            </div>
            <div class="inv-metric">
              <small>Rotación</small>
              <strong class="${p.isSlow ? 'text-danger' : ''}">${p.idleDays} días</strong>
            </div>
          </div>

          <div class="inv-badges">
            ${
              p.isLowStock
                ? '<span class="pill-tag alert-chip-warn">⚠️ Por reponer</span>'
                : ''
            }
            ${
              p.isSlow
                ? '<span class="pill-tag alert-chip-danger">⏳ Baja rotación</span>'
                : `<span class="pill-tag">${rotationText}</span>`
            }
          </div>

          <div class="inv-card-footer">
            <button type="button" class="btn btn-outline btn-xs" data-inv-buy="${p.id}">+ Compra</button>
            <div style="display:flex;gap:0.35rem;">
              <button type="button" class="btn btn-outline btn-xs" data-inv-edit="${p.id}">Editar</button>
              <button type="button" class="btn btn-outline btn-xs text-danger" data-inv-delete="${p.id}">Eliminar</button>
            </div>
          </div>
        </article>`;
    })
    .join('');
}

// =========================================================
// VISTA 4: AJUSTES (CATEGORÍAS, ROTACIÓN Y USUARIOS)
// =========================================================
function renderSettingsView() {
  $('setting-low-rotation-days').value = Number(state.settings.lowRotationDays || 15);
  applyAppearance(state.settings);

  const catList = $('categories-list');
  catList.innerHTML =
    state.categories.length === 0
      ? '<li class="settings-list-item text-muted">Sin categorías registradas.</li>'
      : state.categories
          .map(
            (c) => `
          <li class="settings-list-item">
            <div>
              <strong>${escapeHtml(c.name)}</strong>
              <span class="inv-sku">${escapeHtml(c.prefix || 'CAT')}</span>
            </div>
            <div style="display:flex;gap:0.35rem;">
              <button type="button" class="btn btn-outline btn-xs" data-cat-rename="${c.id}">Renombrar</button>
              <button type="button" class="btn btn-outline btn-xs text-danger" data-cat-delete="${c.id}">Eliminar</button>
            </div>
          </li>`
          )
          .join('');

  const usersList = $('authorized-users-list');
  usersList.innerHTML = state.authorizedUsers
    .map((u) => {
      const isSelf = state.user && u.email === state.user.email;
      return `
        <li class="settings-list-item">
          <div>
            <strong>${escapeHtml(u.name || u.email)}</strong>
            <div class="text-muted" style="font-size:0.76rem;">${escapeHtml(u.email)}</div>
          </div>
          ${
            isSelf
              ? '<span class="pill-tag">Tú (activo)</span>'
              : `<button type="button" class="btn btn-outline btn-xs text-danger" data-user-remove="${escapeHtml(u.email)}">Quitar</button>`
          }
        </li>`;
    })
    .join('');
}

// =========================================================
// MODAL DE COMPRA (AUTOCOMPLETADO, SKU Y CÁLCULOS EN VIVO)
// =========================================================
function setCompraMode(mode) {
  state.compraMode = mode;
  $('compra-mode-existing').classList.toggle('active', mode === 'existing');
  $('compra-mode-new').classList.toggle('active', mode === 'new');
  $('compra-existing-block').classList.toggle('hidden', mode !== 'existing');
  $('compra-new-block').classList.toggle('hidden', mode !== 'new');

  if (mode === 'new') {
    const catId = $('compra-new-category').value;
    if (!$('compra-new-sku').value.trim()) {
      $('compra-new-sku').value = suggestNextSku(catId, state.products, state.categories);
    }
    validateCompraSkuLive();
  }
  updateCompraPreview();
}

function validateCompraSkuLive() {
  const sku = ($('compra-new-sku').value || '').trim().toUpperCase();
  const feedback = $('compra-sku-feedback');
  if (!sku) {
    feedback.textContent = '';
    feedback.className = 'field-hint';
    return false;
  }
  const dup = state.products.find(
    (p) => String(p.sku || '').trim().toUpperCase() === sku
  );
  if (dup) {
    feedback.textContent = `✗ Código ya existe (${dup.name})`;
    feedback.className = 'field-hint text-danger';
    return false;
  }
  feedback.textContent = '✓ Código disponible';
  feedback.className = 'field-hint text-success';
  return true;
}

function setCompraCostMode(mode) {
  state.compraCostMode = mode;
  $('compra-total-cost-group').classList.toggle('hidden', mode !== 'total');
  $('compra-unit-cost-group').classList.toggle('hidden', mode !== 'unit');
  $('compra-total-cost').required = mode === 'total';
  $('compra-unit-cost').required = mode === 'unit';
  updateCompraPreview();
}

function selectCompraExistingProduct(product) {
  $('compra-selected-product-id').value = product.id;
  $('compra-product-search').value = `${product.name} (${product.sku})`;
  $('compra-product-results').classList.add('hidden');

  const chip = $('compra-selected-badge');
  chip.classList.remove('hidden');
  chip.innerHTML = `
    <span><b>${escapeHtml(product.name)}</b> (${escapeHtml(product.sku)}) · Stock actual: <b>${product.stock} u.</b></span>
    <span class="pill-tag">${escapeHtml(product.categoryName || 'General')}</span>
  `;

  $('compra-min-stock').value = Number(product.minStock ?? 5);
  $('compra-margin-pct').value = Number(product.profitMarginPct ?? 30);
  updateCompraPreview();
}

function renderCompraAutocomplete(queryText) {
  const box = $('compra-product-results');
  const q = (queryText || '').trim().toLowerCase();
  const matches = state.products
    .filter(
      (p) =>
        !q ||
        (p.name || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q)
    )
    .slice(0, 12);

  if (matches.length === 0) {
    box.innerHTML = '<div class="autocomplete-item text-muted">No hay coincidencias. Cambia a "+ Crear producto nuevo".</div>';
  } else {
    box.innerHTML = matches
      .map(
        (p) => `
        <button type="button" class="autocomplete-item" data-pick-compra="${p.id}">
          <span><strong>${escapeHtml(p.name)}</strong> <small class="inv-sku">${escapeHtml(p.sku)}</small></span>
          <small>Stock: ${p.stock} u.</small>
        </button>`
      )
      .join('');
  }
  box.classList.remove('hidden');
}

function updateCompraPreview() {
  const qty = Math.max(0, Number($('compra-qty').value || 0));
  let totalCost = 0;

  if (state.compraCostMode === 'total') {
    totalCost = Math.max(0, Number($('compra-total-cost').value || 0));
    $('compra-unit-cost').value = qty > 0 ? round2(totalCost / qty).toFixed(2) : '0.00';
  } else {
    const unit = Math.max(0, Number($('compra-unit-cost').value || 0));
    totalCost = round2(unit * qty);
    $('compra-total-cost').value = totalCost.toFixed(2);
  }

  const realUnitCost = qty > 0 ? totalCost / qty : 0;
  const marginPct = Math.max(0, Number($('compra-margin-pct').value || 0));
  const suggested = round2(realUnitCost * (1 + marginPct / 100));

  let baseStock = 0;
  if (state.compraMode === 'existing') {
    const pid = $('compra-selected-product-id').value;
    const prod = state.products.find((p) => p.id === pid);
    if (prod) {
      baseStock = Number(prod.stock || 0);
      // Si estamos editando una compra activa existente, descontamos la cantidad original para mostrar el stock resultante real
      const editId = $('compra-movement-id').value;
      if (editId) {
        const oldMov = state.movements.find((m) => m.id === editId);
        if (oldMov && oldMov.status !== 'anulado' && oldMov.productId === pid) {
          baseStock -= Number(oldMov.quantity || 0);
        }
      }
    }
  }

  $('compra-real-unit-preview').textContent = formatPEN(realUnitCost);
  $('compra-resulting-stock').textContent = `${baseStock + qty} u.`;
  $('compra-suggested-preview').textContent = formatPEN(suggested);
}

function openCompraModal(preselectedProduct = null, editMovement = null) {
  $('form-compra').reset();
  $('compra-movement-id').value = editMovement ? editMovement.id : '';
  $('compra-selected-product-id').value = '';
  $('compra-selected-badge').classList.add('hidden');
  $('compra-product-results').classList.add('hidden');
  $('compra-inline-cat-box').classList.add('hidden');
  $('compra-sku-feedback').textContent = '';

  $('modal-compra-title').textContent = editMovement ? 'Editar Compra' : 'Registrar Compra';
  $('compra-submit-btn').textContent = editMovement ? 'Actualizar Compra' : 'Guardar Compra';

  $('compra-mode-switch').classList.toggle('hidden', Boolean(editMovement));
  $('compra-cost-mode').value = 'total';
  setCompraCostMode('total');

  if (editMovement) {
    setCompraMode('existing');
    const prod = state.products.find((p) => p.id === editMovement.productId);
    if (prod) selectCompraExistingProduct(prod);
    $('compra-datetime').value = toDatetimeLocalValue(editMovement.timestamp);
    $('compra-qty').value = editMovement.quantity;
    $('compra-total-cost').value = Number(editMovement.totalCost ?? editMovement.totalAmount ?? 0);
    $('compra-notes').value = editMovement.notes || '';
  } else {
    $('compra-datetime').value = toDatetimeLocalValue(Date.now());
    $('compra-qty').value = 1;
    $('compra-min-stock').value = 5;
    $('compra-margin-pct').value = 30;
    if (preselectedProduct) {
      setCompraMode('existing');
      selectCompraExistingProduct(preselectedProduct);
    } else {
      setCompraMode(state.products.length === 0 ? 'new' : 'existing');
    }
  }

  updateCompraPreview();
  openModal('modal-compra');
}

// =========================================================
// MODAL DE VENTA (FILTRO, AUTOCOMPLETADO Y PRECIO SUGERIDO)
// =========================================================
function renderVentaAutocomplete(queryText) {
  const box = $('venta-product-results');
  const catFilter = $('venta-category-filter').value;
  const q = (queryText || '').trim().toLowerCase();

  const matches = state.products
    .filter((p) => {
      if (catFilter !== 'all' && p.categoryId !== catFilter) return false;
      if (!q) return true;
      return (
        (p.name || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q)
      );
    })
    .slice(0, 14);

  if (matches.length === 0) {
    box.innerHTML = '<div class="autocomplete-item text-muted">No se encontraron productos.</div>';
  } else {
    box.innerHTML = matches
      .map(
        (p) => `
        <button type="button" class="autocomplete-item" data-pick-venta="${p.id}">
          <span>
            <strong>${escapeHtml(p.name)}</strong>
            <small class="inv-sku">${escapeHtml(p.sku)}</small>
          </span>
          <span>
            <b class="text-success">${formatPEN(p.suggestedPrice)}</b>
            <small class="${Number(p.stock) <= 0 ? 'text-danger' : 'text-muted'}">(${p.stock} u.)</small>
          </span>
        </button>`
      )
      .join('');
  }
  box.classList.remove('hidden');
}

function selectVentaProduct(product, preservePrices = false) {
  $('venta-product-id').value = product.id;
  $('venta-product-search').value = `${product.name} (${product.sku})`;
  $('venta-product-results').classList.add('hidden');

  const unitCost = Number(product.avgUnitCost || 0);
  const marginPct = Number(product.profitMarginPct || 0);
  const suggested = round2(unitCost * (1 + marginPct / 100));
  const expectedUnitProfit = round2(suggested - unitCost);

  $('venta-product-summary').classList.remove('hidden');
  $('venta-summary-name').textContent = `${product.name} (${product.sku})`;
  $('venta-summary-stock').textContent = `Stock: ${product.stock} u.`;
  $('venta-summary-cost').textContent = formatPEN(unitCost);
  $('venta-summary-margin').textContent = `${marginPct}%`;
  $('venta-suggested-price').textContent = formatPEN(suggested);
  $('venta-expected-unit-profit').textContent = formatPEN(expectedUnitProfit);

  if (!preservePrices) {
    const qty = Math.max(1, Number($('venta-qty').value || 1));
    $('venta-unit-price').value = suggested.toFixed(2);
    $('venta-total-amount').value = round2(suggested * qty).toFixed(2);
  }
  updateVentaProfitPreview('unit');
}

function updateVentaProfitPreview(changedField = 'unit') {
  const pid = $('venta-product-id').value;
  const prod = state.products.find((p) => p.id === pid);
  const qty = Math.max(0, Number($('venta-qty').value || 0));

  if (changedField === 'total') {
    const total = Math.max(0, Number($('venta-total-amount').value || 0));
    if (qty > 0) {
      $('venta-unit-price').value = round2(total / qty).toFixed(2);
    }
  } else {
    const unitPrice = Math.max(0, Number($('venta-unit-price').value || 0));
    $('venta-total-amount').value = round2(unitPrice * qty).toFixed(2);
  }

  const totalAmount = Math.max(0, Number($('venta-total-amount').value || 0));
  const unitCost = prod ? Number(prod.avgUnitCost || 0) : 0;
  const totalCost = round2(unitCost * qty);
  const realProfit = round2(totalAmount - totalCost);

  $('venta-total-cost-preview').textContent = formatPEN(totalCost);
  const profitEl = $('venta-real-profit');
  profitEl.textContent = formatPEN(realProfit);
  profitEl.className = realProfit >= 0 ? 'text-success' : 'text-danger';

  const warnEl = $('venta-stock-warning');
  if (prod) {
    let available = Number(prod.stock || 0);
    const editId = $('venta-movement-id').value;
    if (editId) {
      const oldMov = state.movements.find((m) => m.id === editId);
      if (oldMov && oldMov.status !== 'anulado' && oldMov.productId === pid) {
        available += Number(oldMov.quantity || 0);
      }
    }
    if (qty > available) {
      warnEl.textContent = `Stock insuficiente (disponible: ${available} u.)`;
      warnEl.classList.remove('hidden');
    } else {
      warnEl.classList.add('hidden');
    }
  } else {
    warnEl.classList.add('hidden');
  }
}

function openVentaModal(preselectedProduct = null, editMovement = null) {
  $('form-venta').reset();
  $('venta-movement-id').value = editMovement ? editMovement.id : '';
  $('venta-product-id').value = '';
  $('venta-category-filter').value = 'all';
  $('venta-product-summary').classList.add('hidden');
  $('venta-product-results').classList.add('hidden');
  $('venta-stock-warning').classList.add('hidden');

  $('modal-venta-title').textContent = editMovement ? 'Editar Venta' : 'Registrar Venta';
  $('venta-submit-btn').textContent = editMovement ? 'Actualizar Venta' : 'Guardar Venta';

  if (editMovement) {
    $('venta-datetime').value = toDatetimeLocalValue(editMovement.timestamp);
    $('venta-qty').value = editMovement.quantity;
    $('venta-unit-price').value = Number(editMovement.unitPrice || 0).toFixed(2);
    $('venta-total-amount').value = Number(editMovement.totalAmount || 0).toFixed(2);
    $('venta-notes').value = editMovement.notes || '';
    const prod = state.products.find((p) => p.id === editMovement.productId);
    if (prod) selectVentaProduct(prod, true);
  } else {
    $('venta-datetime').value = toDatetimeLocalValue(Date.now());
    $('venta-qty').value = 1;
    if (preselectedProduct) {
      selectVentaProduct(preselectedProduct, false);
    }
  }

  openModal('modal-venta');
  if (!preselectedProduct && !editMovement) {
    setTimeout(() => $('venta-product-search').focus(), 60);
  }
}

// =========================================================
// MODAL DE PRODUCTO (INVENTARIO DIRECTO)
// =========================================================
function updateProductModalPreview() {
  const cost = Math.max(0, Number($('product-unit-cost').value || 0));
  const margin = Math.max(0, Number($('product-margin-pct').value || 0));
  $('product-suggested-preview').textContent = formatPEN(round2(cost * (1 + margin / 100)));
}

function openProductModal(product = null) {
  $('form-product').reset();
  if (product) {
    $('modal-product-title').textContent = 'Editar Producto';
    $('product-edit-id').value = product.id;
    $('product-category').value = product.categoryId || state.categories[0]?.id || '';
    $('product-sku').value = product.sku || '';
    $('product-name').value = product.name || '';
    $('product-stock').value = Number(product.stock || 0);
    $('product-min-stock').value = Number(product.minStock || 0);
    $('product-unit-cost').value = Number(product.avgUnitCost || 0).toFixed(2);
    $('product-margin-pct').value = Number(product.profitMarginPct ?? 30);
  } else {
    $('modal-product-title').textContent = 'Nuevo Producto';
    $('product-edit-id').value = '';
    const firstCat = state.categories[0]?.id || '';
    $('product-category').value = firstCat;
    $('product-sku').value = suggestNextSku(firstCat, state.products, state.categories);
    $('product-stock').value = 0;
    $('product-min-stock').value = 5;
    $('product-unit-cost').value = '0.00';
    $('product-margin-pct').value = 30;
  }
  updateProductModalPreview();
  openModal('modal-product');
}

// =========================================================
// NAVEGACIÓN Y RENDER GENERAL
// =========================================================
function switchView(viewName) {
  state.activeView = viewName;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.view').forEach((sec) => {
    const isTarget = sec.id === `view-${viewName}`;
    sec.classList.toggle('hidden', !isTarget);
    sec.classList.toggle('active', isTarget);
  });

  if (viewName === 'dashboard') {
    renderDashboard();
  } else if (viewName === 'history') {
    renderHistoryView();
  } else if (viewName === 'inventory') {
    renderInventoryView();
  } else if (viewName === 'settings') {
    renderSettingsView();
  }
}

function renderAllViews() {
  populateCategorySelects();
  renderAlertsIndicators();
  renderDashboard();
  renderHistoryView();
  renderInventoryView();
  renderSettingsView();
}

// =========================================================
// INICIALIZACIÓN Y EVENTOS
// =========================================================
function bindEvents() {
  // Login Email/Password
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('auth-error');
    const btn = $('login-submit-btn');
    errEl.classList.add('hidden');
    btn.disabled = true;
    btn.textContent = 'Ingresando...';
    try {
      await loginWithEmail($('login-email').value, $('login-password').value);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Ingresar al sistema';
    }
  });

  // Login Google
  $('google-login-btn').addEventListener('click', async () => {
    const errEl = $('auth-error');
    errEl.classList.add('hidden');
    try {
      await loginWithGoogle();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  // Logout
  $('logout-btn').addEventListener('click', async () => {
    await logoutUser();
  });

  // Navegación
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  // FAB (+)
  $('fab-main-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleFabMenu();
  });
  $('fab-btn-compra').addEventListener('click', () => {
    toggleFabMenu(false);
    openCompraModal();
  });
  $('fab-btn-venta').addEventListener('click', () => {
    toggleFabMenu(false);
    openVentaModal();
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#fab-wrapper')) {
      toggleFabMenu(false);
    }
    if (!e.target.closest('#compra-existing-block')) {
      $('compra-product-results').classList.add('hidden');
    }
    if (!e.target.closest('#modal-venta .autocomplete-box')) {
      $('venta-product-results').classList.add('hidden');
    }
  });

  // Cierre de modales
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.closeModal;
      if (id === 'modal-confirm') closeConfirmDialog(false);
      else closeModal(id);
    });
  });

  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        if (backdrop.id === 'modal-confirm') closeConfirmDialog(false);
        else closeModal(backdrop.id);
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      toggleFabMenu(false);
      if (!$('modal-confirm').classList.contains('hidden')) closeConfirmDialog(false);
      else {
        document
          .querySelectorAll('.modal-backdrop:not(.hidden)')
          .forEach((m) => closeModal(m.id));
      }
    }
  });

  $('confirm-ok-btn').addEventListener('click', () => closeConfirmDialog(true));

  // Alertas
  $('alerts-btn').addEventListener('click', openAlertsModal);
  $('dashboard-alerts-strip').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-open-alert]');
    if (!chip) return;
    state.invTab = chip.dataset.openAlert;
    document.querySelectorAll('.inv-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.invTab === state.invTab);
    });
    switchView('inventory');
  });

  $('alerts-modal-content').addEventListener('click', (e) => {
    const restockBtn = e.target.closest('[data-alert-restock]');
    if (restockBtn) {
      const prod = state.products.find((p) => p.id === restockBtn.dataset.alertRestock);
      closeModal('modal-alerts');
      if (prod) openCompraModal(prod);
      return;
    }
    const sellBtn = e.target.closest('[data-alert-sell]');
    if (sellBtn) {
      const prod = state.products.find((p) => p.id === sellBtn.dataset.alertSell);
      closeModal('modal-alerts');
      if (prod) openVentaModal(prod);
    }
  });

  // Controles TradingView & Analíticos
  $('tv-range-controls').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-range]');
    if (!btn) return;
    state.tvRange = btn.dataset.range;
    $('tv-range-controls')
      .querySelectorAll('.seg-btn')
      .forEach((b) => b.classList.toggle('active', b === btn));
    setTvRange(state.tvRange);
  });

  $('tv-reset-zoom').addEventListener('click', () => setTvRange('all'));

  $('analytics-period-toggle').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-period]');
    if (!btn) return;
    state.analyticsPeriod = btn.dataset.period;
    $('analytics-period-toggle')
      .querySelectorAll('.seg-btn')
      .forEach((b) => b.classList.toggle('active', b === btn));
    renderAnalyticalCharts(state.movements, state.analyticsPeriod);
  });

  // ---- EVENTOS DE MODAL COMPRA ----
  $('compra-mode-existing').addEventListener('click', () => setCompraMode('existing'));
  $('compra-mode-new').addEventListener('click', () => setCompraMode('new'));

  $('compra-product-search').addEventListener('focus', () =>
    renderCompraAutocomplete($('compra-product-search').value)
  );
  $('compra-product-search').addEventListener('input', (e) =>
    renderCompraAutocomplete(e.target.value)
  );
  $('compra-product-results').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-compra]');
    if (!btn) return;
    const prod = state.products.find((p) => p.id === btn.dataset.pickCompra);
    if (prod) selectCompraExistingProduct(prod);
  });

  $('compra-new-category').addEventListener('change', (e) => {
    $('compra-new-sku').value = suggestNextSku(
      e.target.value,
      state.products,
      state.categories
    );
    validateCompraSkuLive();
  });

  $('compra-suggest-sku-btn').addEventListener('click', () => {
    $('compra-new-sku').value = suggestNextSku(
      $('compra-new-category').value,
      state.products,
      state.categories
    );
    validateCompraSkuLive();
  });

  $('compra-new-sku').addEventListener('input', validateCompraSkuLive);

  $('compra-inline-add-cat-btn').addEventListener('click', () => {
    $('compra-inline-cat-box').classList.toggle('hidden');
  });

  $('compra-inline-cat-save').addEventListener('click', async () => {
    try {
      const created = await createCategory(
        $('compra-inline-cat-name').value,
        $('compra-inline-cat-prefix').value
      );
      $('compra-inline-cat-name').value = '';
      $('compra-inline-cat-prefix').value = '';
      $('compra-inline-cat-box').classList.add('hidden');
      setTimeout(() => {
        $('compra-new-category').value = created.id;
        $('compra-new-sku').value = suggestNextSku(
          created.id,
          state.products,
          state.categories
        );
        validateCompraSkuLive();
      }, 150);
      showToast(`Categoría "${created.name}" creada.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('compra-cost-mode').addEventListener('change', (e) => setCompraCostMode(e.target.value));
  ['compra-qty', 'compra-total-cost', 'compra-unit-cost', 'compra-margin-pct'].forEach((id) => {
    $(id).addEventListener('input', updateCompraPreview);
  });

  $('form-compra').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('compra-submit-btn');
    btn.disabled = true;

    try {
      const editId = $('compra-movement-id').value;
      const qty = Number($('compra-qty').value);
      const totalCost =
        state.compraCostMode === 'total'
          ? Number($('compra-total-cost').value)
          : round2(Number($('compra-unit-cost').value) * qty);
      const minStock = Number($('compra-min-stock').value);
      const profitMarginPct = Number($('compra-margin-pct').value);
      const timestamp = parseDatetimeLocal($('compra-datetime').value);
      const notes = $('compra-notes').value;

      if (editId) {
        await updatePurchaseMovement(editId, {
          productId: $('compra-selected-product-id').value,
          quantity: qty,
          totalCost,
          minStock,
          profitMarginPct,
          timestamp,
          notes
        });
        showToast('Compra actualizada y stock recalculado.', 'success');
      } else {
        const catId = $('compra-new-category').value;
        const catObj = state.categories.find((c) => c.id === catId);
        await registerPurchase({
          mode: state.compraMode,
          productId: $('compra-selected-product-id').value,
          newProduct: {
            name: $('compra-new-name').value,
            sku: $('compra-new-sku').value,
            categoryId: catId,
            categoryName: catObj?.name || 'General'
          },
          quantity: qty,
          totalCost,
          minStock,
          profitMarginPct,
          timestamp,
          notes
        });
        showToast('Compra registrada correctamente.', 'success');
      }
      closeModal('modal-compra');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // ---- EVENTOS DE MODAL VENTA ----
  $('venta-category-filter').addEventListener('change', () =>
    renderVentaAutocomplete($('venta-product-search').value)
  );
  $('venta-product-search').addEventListener('focus', () =>
    renderVentaAutocomplete($('venta-product-search').value)
  );
  $('venta-product-search').addEventListener('input', (e) =>
    renderVentaAutocomplete(e.target.value)
  );
  $('venta-product-results').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-venta]');
    if (!btn) return;
    const prod = state.products.find((p) => p.id === btn.dataset.pickVenta);
    if (prod) selectVentaProduct(prod, false);
  });

  $('venta-qty').addEventListener('input', () => updateVentaProfitPreview('unit'));
  $('venta-unit-price').addEventListener('input', () => updateVentaProfitPreview('unit'));
  $('venta-total-amount').addEventListener('input', () => updateVentaProfitPreview('total'));

  $('form-venta').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('venta-submit-btn');
    btn.disabled = true;

    try {
      const editId = $('venta-movement-id').value;
      const payload = {
        productId: $('venta-product-id').value,
        quantity: Number($('venta-qty').value),
        unitPrice: Number($('venta-unit-price').value),
        totalAmount: Number($('venta-total-amount').value),
        timestamp: parseDatetimeLocal($('venta-datetime').value),
        notes: $('venta-notes').value
      };

      if (editId) {
        await updateSaleMovement(editId, payload);
        showToast('Venta actualizada y totales recalculados.', 'success');
      } else {
        await registerSale(payload);
        showToast('Venta registrada correctamente.', 'success');
      }
      closeModal('modal-venta');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // ---- HISTORIAL: FILTROS Y ACCIONES ----
  [
    'history-search',
    'history-type-filter',
    'history-category-filter',
    'history-date-from',
    'history-date-to',
    'history-show-voided'
  ].forEach((id) => {
    $(id).addEventListener('input', renderHistoryView);
    $(id).addEventListener('change', renderHistoryView);
  });

  $('history-clear-filters').addEventListener('click', () => {
    $('history-search').value = '';
    $('history-type-filter').value = 'all';
    $('history-category-filter').value = 'all';
    $('history-date-from').value = '';
    $('history-date-to').value = '';
    $('history-show-voided').checked = true;
    renderHistoryView();
  });

  $('history-days-list').addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-mov]');
    if (editBtn) {
      const mov = state.movements.find((m) => m.id === editBtn.dataset.editMov);
      if (!mov) return;
      if (mov.type === 'compra') openCompraModal(null, mov);
      else openVentaModal(null, mov);
      return;
    }

    const voidBtn = e.target.closest('[data-void-mov]');
    if (voidBtn) {
      const mov = state.movements.find((m) => m.id === voidBtn.dataset.voidMov);
      if (!mov) return;
      const res = await showConfirmDialog({
        title: 'Anular movimiento',
        message: `¿Deseas anular esta ${mov.type} de "${mov.productName}" por ${formatPEN(
          mov.totalAmount
        )}? Seguirá visible como ANULADO pero se revertirá su efecto en stock y saldo.`,
        okText: 'Sí, anular',
        okClass: 'btn-danger'
      });
      if (res.confirmed) {
        try {
          await voidMovement(mov.id);
          showToast('Movimiento anulado y stock revertido.', 'warn');
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
      return;
    }

    const delBtn = e.target.closest('[data-delete-mov]');
    if (delBtn) {
      const mov = state.movements.find((m) => m.id === delBtn.dataset.deleteMov);
      if (!mov) return;
      const res = await showConfirmDialog({
        title: 'Eliminar definitivamente',
        message: `Esta acción borrará para siempre el registro de "${mov.productName}" (${formatPEN(
          mov.totalAmount
        )}) y revertirá su impacto en stock y totales.`,
        okText: 'Eliminar definitivamente',
        okClass: 'btn-danger'
      });
      if (res.confirmed) {
        try {
          await deleteMovement(mov.id);
          showToast('Registro eliminado permanentemente.', 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    }
  });

  // ---- INVENTARIO: PESTAÑAS, FILTROS Y CRUD PRODUCTOS ----
  document.querySelectorAll('.inv-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.invTab = tab.dataset.invTab;
      document
        .querySelectorAll('.inv-tab')
        .forEach((t) => t.classList.toggle('active', t === tab));
      renderInventoryView();
    });
  });

  ['inventory-search', 'inventory-category-filter', 'inventory-sort'].forEach((id) => {
    $(id).addEventListener('input', renderInventoryView);
    $(id).addEventListener('change', renderInventoryView);
  });

  $('btn-new-product-direct').addEventListener('click', () => openProductModal(null));

  $('product-suggest-sku-btn').addEventListener('click', () => {
    $('product-sku').value = suggestNextSku(
      $('product-category').value,
      state.products,
      state.categories
    );
  });
  $('product-unit-cost').addEventListener('input', updateProductModalPreview);
  $('product-margin-pct').addEventListener('input', updateProductModalPreview);

  $('form-product').addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = $('product-edit-id').value;
    const catId = $('product-category').value;
    const catObj = state.categories.find((c) => c.id === catId);
    const payload = {
      sku: $('product-sku').value,
      name: $('product-name').value,
      categoryId: catId,
      categoryName: catObj?.name || 'General',
      stock: Number($('product-stock').value),
      minStock: Number($('product-min-stock').value),
      unitCost: Number($('product-unit-cost').value),
      profitMarginPct: Number($('product-margin-pct').value)
    };

    try {
      if (editId) {
        await updateProductManual(editId, payload);
        showToast('Producto actualizado.', 'success');
      } else {
        await createProductManual(payload);
        showToast('Producto agregado al inventario.', 'success');
      }
      closeModal('modal-product');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('inventory-list').addEventListener('click', async (e) => {
    const buyBtn = e.target.closest('[data-inv-buy]');
    if (buyBtn) {
      const prod = state.products.find((p) => p.id === buyBtn.dataset.invBuy);
      if (prod) openCompraModal(prod);
      return;
    }

    const editBtn = e.target.closest('[data-inv-edit]');
    if (editBtn) {
      const prod = state.products.find((p) => p.id === editBtn.dataset.invEdit);
      if (prod) openProductModal(prod);
      return;
    }

    const delBtn = e.target.closest('[data-inv-delete]');
    if (delBtn) {
      const prod = state.products.find((p) => p.id === delBtn.dataset.invDelete);
      if (!prod) return;
      const res = await showConfirmDialog({
        title: 'Eliminar producto',
        message: `¿Eliminar "${prod.name}" (${prod.sku}) del inventario? Los movimientos históricos ya guardados conservarán su registro.`,
        okText: 'Eliminar producto',
        okClass: 'btn-danger'
      });
      if (res.confirmed) {
        try {
          await deleteProduct(prod.id);
          showToast('Producto eliminado del inventario.', 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    }
  });

  // ---- AJUSTES Y PERSONALIZACIÓN ----
  document.querySelectorAll('[data-theme-btn]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const theme = btn.dataset.themeBtn;
      state.settings.theme = theme;
      applyAppearance(state.settings);
      refreshChartsTheme(state.movements, state.tvRange, state.analyticsPeriod);
      try {
        await saveSettings({ theme });
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  document.querySelectorAll('[data-palette-btn]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const palette = btn.dataset.paletteBtn;
      state.settings.palette = palette;
      applyAppearance(state.settings);
      refreshChartsTheme(state.movements, state.tvRange, state.analyticsPeriod);
      try {
        await saveSettings({ palette });
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  document.querySelectorAll('[data-density-btn]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const density = btn.dataset.densityBtn;
      state.settings.density = density;
      applyAppearance(state.settings);
      try {
        await saveSettings({ density });
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  $('rotation-settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const days = Math.max(1, Number($('setting-low-rotation-days').value || 15));
    try {
      await saveSettings({ lowRotationDays: days });
      showToast(`Umbral de baja rotación guardado (${days} días).`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('category-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await createCategory($('cat-name-input').value, $('cat-prefix-input').value);
      $('cat-name-input').value = '';
      $('cat-prefix-input').value = '';
      showToast('Categoría agregada.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('categories-list').addEventListener('click', async (e) => {
    const renBtn = e.target.closest('[data-cat-rename]');
    if (renBtn) {
      const cat = state.categories.find((c) => c.id === renBtn.dataset.catRename);
      if (!cat) return;
      const res = await showConfirmDialog({
        title: 'Renombrar categoría',
        message: `Ingresa el nuevo nombre para "${cat.name}":`,
        okText: 'Guardar',
        okClass: 'btn-primary',
        withInput: true,
        inputLabel: 'Nombre de categoría',
        inputValue: cat.name
      });
      if (res.confirmed && res.value) {
        try {
          await renameCategory(cat.id, res.value);
          showToast('Categoría renombrada.', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
      return;
    }

    const delBtn = e.target.closest('[data-cat-delete]');
    if (delBtn) {
      const cat = state.categories.find((c) => c.id === delBtn.dataset.catDelete);
      if (!cat) return;
      const res = await showConfirmDialog({
        title: 'Eliminar categoría',
        message: `¿Seguro que deseas eliminar la categoría "${cat.name}"?`,
        okText: 'Eliminar',
        okClass: 'btn-danger'
      });
      if (res.confirmed) {
        try {
          await deleteCategory(cat.id);
          showToast('Categoría eliminada.', 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    }
  });

  $('authorized-user-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await addAuthorizedUser(
        $('auth-user-email-input').value,
        $('auth-user-name-input').value
      );
      $('auth-user-email-input').value = '';
      $('auth-user-name-input').value = '';
      showToast(
        'Correo autorizado. Recuerda que esa persona debe iniciar sesión con Google o tener usuario creado en Firebase Auth.',
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('authorized-users-list').addEventListener('click', async (e) => {
    const remBtn = e.target.closest('[data-user-remove]');
    if (!remBtn) return;
    const email = remBtn.dataset.userRemove;
    const res = await showConfirmDialog({
      title: 'Revocar acceso',
      message: `¿Quitar autorización a "${email}"? Ya no podrá ingresar al sistema.`,
      okText: 'Quitar acceso',
      okClass: 'btn-danger'
    });
    if (res.confirmed) {
      try {
        await removeAuthorizedUser(email);
        showToast('Acceso revocado.', 'info');
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });
}

// =========================================================
// ARRANQUE DE LA APLICACIÓN
// =========================================================
function bootstrap() {
  applyAppearance(state.settings);
  bindEvents();

  initAuthObserver({
    onConfigMissing: () => {
      $('app-loading').classList.add('hidden');
      $('app-shell').classList.add('hidden');
      $('auth-screen').classList.remove('hidden');
      const errEl = $('auth-error');
      errEl.textContent =
        'Falta pegar tus credenciales reales en firebase-config.js antes de iniciar sesión.';
      errEl.classList.remove('hidden');
    },

    onUnauthorized: (message) => {
      if (state.unsubscribeData) {
        state.unsubscribeData();
        state.unsubscribeData = null;
      }
      state.user = null;
      state.alertsToastShown = false;
      $('app-loading').classList.add('hidden');
      $('app-shell').classList.add('hidden');
      $('auth-screen').classList.remove('hidden');

      const errEl = $('auth-error');
      if (message) {
        errEl.textContent = message;
        errEl.classList.remove('hidden');
      } else {
        errEl.classList.add('hidden');
      }
    },

    onAuthorized: async (userProfile) => {
      state.user = userProfile;
      $('current-user-name').textContent = userProfile.name;
      $('current-user-email').textContent = userProfile.email;
      $('current-user-avatar').textContent = (userProfile.name || 'U')
        .charAt(0)
        .toUpperCase();

      $('auth-screen').classList.add('hidden');
      $('app-loading').classList.add('hidden');
      $('app-shell').classList.remove('hidden');

      try {
        await ensureInitialSetup();
      } catch (err) {
        console.error('Error en setup inicial:', err);
      }

      if (state.unsubscribeData) state.unsubscribeData();
      state.unsubscribeData = subscribeToStoreData({
        onProducts: (items) => {
          state.products = items;
          renderAllViews();
        },
        onMovements: (items) => {
          state.movements = items;
          renderAllViews();
        },
        onCategories: (items) => {
          state.categories = items;
          populateCategorySelects();
          renderSettingsView();
        },
        onSettings: (cfg) => {
          state.settings = { ...state.settings, ...cfg };
          applyAppearance(state.settings);
          renderInventoryView();
          renderAlertsIndicators();
          renderSettingsView();
          refreshChartsTheme(state.movements, state.tvRange, state.analyticsPeriod);
        },
        onAuthorizedUsers: (items) => {
          state.authorizedUsers = items;
          renderSettingsView();
        },
        onError: (err) => {
          console.error('Error de sincronización Firestore:', err);
          $('sync-status').textContent = 'Sin conexión';
          showToast('Error al sincronizar con la nube.', 'error');
        }
      });

      switchView(state.activeView || 'dashboard');
    }
  });
}

document.addEventListener('DOMContentLoaded', bootstrap);
