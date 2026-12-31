// =========================================================
// CAPA DE BASE DE DATOS FIRESTORE (CRUD + RECÁLCULO AUTOMÁTICO)
// =========================================================
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  writeBatch
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { db } from './firebase-config.js';
import { getCurrentUserMeta } from './auth.js';

// Utilidades de redondeo y fecha local (Perú UTC-5)
export function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

export function round4(num) {
  return Math.round((Number(num) + Number.EPSILON) * 10000) / 10000;
}

export function toLocalDateKey(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getActorInfo() {
  const user = getCurrentUserMeta();
  return {
    email: user?.email || 'sistema',
    name: user?.name || user?.email || 'Sistema'
  };
}

// =========================================================
// INICIALIZACIÓN DE AJUSTES Y CATEGORÍAS POR DEFECTO
// =========================================================
export async function ensureInitialSetup() {
  const settingsRef = doc(db, 'settings', 'app_config');
  const settingsSnap = await getDoc(settingsRef);
  const actor = getActorInfo();

  if (!settingsSnap.exists()) {
    await setDoc(settingsRef, {
      lowRotationDays: 15,
      theme: 'light',
      palette: 'emerald',
      density: 'comfortable',
      defaultsSeeded: true,
      updatedAt: Date.now(),
      updatedBy: actor.email,
      updatedByName: actor.name
    });

    const catSnap = await getDocs(collection(db, 'categories'));
    if (catSnap.empty) {
      const defaults = [
        { name: 'General', prefix: 'GEN' },
        { name: 'Bebidas', prefix: 'BEB' },
        { name: 'Abarrotes', prefix: 'ABA' },
        { name: 'Snacks', prefix: 'SNK' }
      ];
      const batch = writeBatch(db);
      defaults.forEach((cat) => {
        const ref = doc(collection(db, 'categories'));
        batch.set(ref, {
          name: cat.name,
          prefix: cat.prefix,
          createdAt: Date.now(),
          createdBy: actor.email
        });
      });
      await batch.commit();
    }
  }
}

// =========================================================
// SUSCRIPCIONES EN TIEMPO REAL
// =========================================================
export function subscribeToStoreData({
  onProducts,
  onMovements,
  onCategories,
  onSettings,
  onAuthorizedUsers,
  onError
}) {
  const unsubs = [];

  const qProducts = query(collection(db, 'products'), orderBy('name', 'asc'));
  unsubs.push(
    onSnapshot(
      qProducts,
      (snap) => {
        const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        onProducts?.(items);
      },
      (err) => onError?.(err)
    )
  );

  const qMovements = query(collection(db, 'movements'), orderBy('timestamp', 'desc'));
  unsubs.push(
    onSnapshot(
      qMovements,
      (snap) => {
        const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        onMovements?.(items);
      },
      (err) => onError?.(err)
    )
  );

  const qCategories = query(collection(db, 'categories'), orderBy('name', 'asc'));
  unsubs.push(
    onSnapshot(
      qCategories,
      (snap) => {
        const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        onCategories?.(items);
      },
      (err) => onError?.(err)
    )
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'settings', 'app_config'),
      (snap) => {
        if (snap.exists()) {
          onSettings?.(snap.data());
        }
      },
      (err) => onError?.(err)
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'authorized_users'),
      (snap) => {
        const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        onAuthorizedUsers?.(items);
      },
      (err) => onError?.(err)
    )
  );

  return () => {
    unsubs.forEach((u) => {
      try {
        u();
      } catch (_) {}
    });
  };
}

// =========================================================
// AJUSTES, CATEGORÍAS Y USUARIOS AUTORIZADOS
// =========================================================
export async function saveSettings(partialSettings) {
  const actor = getActorInfo();
  const ref = doc(db, 'settings', 'app_config');
  await setDoc(
    ref,
    {
      ...partialSettings,
      updatedAt: Date.now(),
      updatedBy: actor.email,
      updatedByName: actor.name
    },
    { merge: true }
  );
}

export async function createCategory(name, prefix) {
  const cleanName = name.trim();
  if (!cleanName) throw new Error('Ingresa un nombre para la categoría.');

  const cleanPrefix = (prefix || cleanName.slice(0, 3))
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '') || 'CAT';

  const actor = getActorInfo();
  const docRef = await addDoc(collection(db, 'categories'), {
    name: cleanName,
    prefix: cleanPrefix,
    createdAt: Date.now(),
    createdBy: actor.email
  });

  return { id: docRef.id, name: cleanName, prefix: cleanPrefix };
}

export async function renameCategory(categoryId, newName) {
  const cleanName = newName.trim();
  if (!cleanName) throw new Error('El nombre de la categoría no puede estar vacío.');

  const actor = getActorInfo();
  const batch = writeBatch(db);
  batch.update(doc(db, 'categories', categoryId), {
    name: cleanName,
    updatedAt: Date.now(),
    updatedBy: actor.email
  });

  // Actualiza categoryName en los productos asociados
  const prodSnap = await getDocs(
    query(collection(db, 'products'), where('categoryId', '==', categoryId))
  );
  prodSnap.forEach((pDoc) => {
    batch.update(pDoc.ref, { categoryName: cleanName });
  });

  await batch.commit();
}

export async function deleteCategory(categoryId) {
  await deleteDoc(doc(db, 'categories', categoryId));
}

export async function addAuthorizedUser(email, name, role = 'usuario') {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = name.trim() || cleanEmail.split('@')[0];
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Ingresa un correo electrónico válido.');
  }

  const actor = getActorInfo();
  await setDoc(doc(db, 'authorized_users', cleanEmail), {
    email: cleanEmail,
    name: cleanName,
    role,
    createdAt: Date.now(),
    createdBy: actor.email
  });
}

export async function removeAuthorizedUser(email) {
  const cleanEmail = email.trim().toLowerCase();
  const actor = getActorInfo();
  if (cleanEmail === actor.email.toLowerCase()) {
    throw new Error('No puedes eliminar tu propio correo mientras tienes sesión activa.');
  }
  await deleteDoc(doc(db, 'authorized_users', cleanEmail));
}

// =========================================================
// GENERACIÓN Y VALIDACIÓN DE CÓDIGO / SKU ÚNICO
// =========================================================
export function suggestNextSku(categoryId, products = [], categories = []) {
  const cat = categories.find((c) => c.id === categoryId);
  const prefix = (cat?.prefix || cat?.name?.slice(0, 3) || 'PRD')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '') || 'PRD';

  const existingSet = new Set(
    products.map((p) => String(p.sku || '').trim().toUpperCase())
  );

  let counter = 1;
  while (counter < 9999) {
    const code = `${prefix}-${String(counter).padStart(2, '0')}`;
    if (!existingSet.has(code)) return code;
    counter += 1;
  }
  return `${prefix}-${Date.now().toString().slice(-4)}`;
}

async function assertUniqueSku(sku, excludeProductId = null) {
  const normalized = String(sku || '').trim().toUpperCase();
  if (!normalized) {
    throw new Error('El código / SKU es obligatorio.');
  }

  const snap = await getDocs(
    query(collection(db, 'products'), where('skuNormalized', '==', normalized))
  );
  const conflict = snap.docs.find((d) => d.id !== excludeProductId);
  if (conflict) {
    throw new Error(`El código SKU "${normalized}" ya está asignado a "${conflict.data().name}".`);
  }
  return normalized;
}

// =========================================================
// MOTOR DE RECÁLCULO AUTOMÁTICO DE PRODUCTO Y MOVIMIENTOS
// =========================================================
export async function recalculateProductById(productId) {
  if (!productId) return;
  const prodRef = doc(db, 'products', productId);
  const prodSnap = await getDoc(prodRef);
  if (!prodSnap.exists()) return;

  const product = prodSnap.data();
  const movSnap = await getDocs(
    query(collection(db, 'movements'), where('productId', '==', productId))
  );

  // Orden cronológico ascendente para calcular costo promedio real y stock paso a paso
  const activeMovs = movSnap.docs
    .map((d) => ({ id: d.id, ref: d.ref, ...d.data() }))
    .filter((m) => m.status !== 'anulado')
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

  let runningStock = Number(product.stockOffset || 0);
  let unitCost = Number(product.baseUnitCost || 0);
  let runningValue = runningStock > 0 ? runningStock * unitCost : 0;
  let lastSaleAt = null;

  const batch = writeBatch(db);
  let batchHasUpdates = false;

  for (const m of activeMovs) {
    const qty = Number(m.quantity || 0);
    if (m.type === 'compra') {
      const purchaseTotal = Number(m.totalCost ?? m.totalAmount ?? 0);
      const purchaseUnitCost = qty > 0 ? purchaseTotal / qty : 0;

      if (runningStock > 0) {
        runningValue += purchaseTotal;
        runningStock += qty;
        unitCost = runningStock > 0 ? runningValue / runningStock : purchaseUnitCost;
      } else {
        runningStock += qty;
        unitCost = purchaseUnitCost;
        runningValue = runningStock > 0 ? runningStock * unitCost : 0;
      }
    } else if (m.type === 'venta') {
      const effectiveUnitCost =
        product.unitCostOverride != null && activeMovs.every((x) => x.type !== 'compra')
          ? Number(product.unitCostOverride)
          : unitCost;

      const updatedCost = round2(effectiveUnitCost * qty);
      const updatedProfit = round2(Number(m.totalAmount || 0) - updatedCost);

      // Si cambió el costo real (por edición/anulación de una compra previa), actualiza el movimiento de venta
      if (
        round4(m.unitCost || 0) !== round4(effectiveUnitCost) ||
        round2(m.totalCost || 0) !== updatedCost ||
        round2(m.profit || 0) !== updatedProfit
      ) {
        batch.update(m.ref, {
          unitCost: round4(effectiveUnitCost),
          totalCost: updatedCost,
          profit: updatedProfit
        });
        batchHasUpdates = true;
      }

      runningStock -= qty;
      runningValue = runningStock > 0 ? runningStock * unitCost : 0;

      if (!lastSaleAt || (m.timestamp || 0) > lastSaleAt) {
        lastSaleAt = m.timestamp || null;
      }
    }
  }

  const finalUnitCost =
    product.unitCostOverride != null
      ? Number(product.unitCostOverride)
      : round4(unitCost);

  const marginPct = Number(product.profitMarginPct ?? 30);
  const suggestedPrice = round2(finalUnitCost * (1 + marginPct / 100));
  const actor = getActorInfo();

  batch.update(prodRef, {
    stock: runningStock,
    avgUnitCost: finalUnitCost,
    suggestedPrice,
    lastSaleAt: lastSaleAt || null,
    updatedAt: Date.now(),
    updatedBy: actor.email,
    updatedByName: actor.name
  });
  batchHasUpdates = true;

  if (batchHasUpdates) {
    await batch.commit();
  }
}

// =========================================================
// CRUD DE COMPRAS
// =========================================================
export async function registerPurchase({
  mode, // 'existing' | 'new'
  productId,
  newProduct, // { name, sku, categoryId, categoryName }
  quantity,
  totalCost,
  minStock,
  profitMarginPct,
  timestamp,
  notes
}) {
  const actor = getActorInfo();
  const qty = Number(quantity);
  const cost = round2(totalCost);
  if (qty <= 0) throw new Error('La cantidad comprada debe ser mayor a 0.');
  if (cost < 0) throw new Error('El costo de compra no puede ser negativo.');

  const unitCost = round4(cost / qty);
  let targetProductId = productId;
  let productMeta = null;

  if (mode === 'new') {
    const skuNorm = await assertUniqueSku(newProduct.sku);
    const cleanName = String(newProduct.name || '').trim();
    if (!cleanName) throw new Error('Ingresa el nombre del nuevo producto.');

    const suggestedPrice = round2(unitCost * (1 + Number(profitMarginPct) / 100));
    const prodRef = await addDoc(collection(db, 'products'), {
      sku: skuNorm,
      skuNormalized: skuNorm,
      name: cleanName,
      categoryId: newProduct.categoryId || '',
      categoryName: newProduct.categoryName || 'General',
      stock: 0,
      stockOffset: 0,
      baseUnitCost: 0,
      unitCostOverride: null,
      avgUnitCost: unitCost,
      minStock: Number(minStock || 0),
      profitMarginPct: Number(profitMarginPct || 0),
      suggestedPrice,
      lastSaleAt: null,
      createdAt: Date.now(),
      createdBy: actor.email,
      createdByName: actor.name,
      updatedAt: Date.now(),
      updatedBy: actor.email,
      updatedByName: actor.name
    });
    targetProductId = prodRef.id;
    productMeta = {
      sku: skuNorm,
      name: cleanName,
      categoryId: newProduct.categoryId || '',
      categoryName: newProduct.categoryName || 'General'
    };
  } else {
    if (!targetProductId) throw new Error('Selecciona un producto existente.');
    const prodRef = doc(db, 'products', targetProductId);
    const snap = await getDoc(prodRef);
    if (!snap.exists()) throw new Error('El producto seleccionado ya no existe.');
    const data = snap.data();
    productMeta = {
      sku: data.sku,
      name: data.name,
      categoryId: data.categoryId || '',
      categoryName: data.categoryName || 'General'
    };

    // Actualiza parámetros de alerta/margen y limpia override manual tras nueva compra real
    await updateDoc(prodRef, {
      minStock: Number(minStock ?? data.minStock ?? 0),
      profitMarginPct: Number(profitMarginPct ?? data.profitMarginPct ?? 30),
      unitCostOverride: null
    });
  }

  const ts = Number(timestamp) || Date.now();
  await addDoc(collection(db, 'movements'), {
    type: 'compra',
    status: 'activo',
    productId: targetProductId,
    productSku: productMeta.sku,
    productName: productMeta.name,
    categoryId: productMeta.categoryId,
    categoryName: productMeta.categoryName,
    quantity: qty,
    unitCost,
    totalCost: cost,
    unitPrice: unitCost,
    totalAmount: cost,
    profit: 0,
    notes: String(notes || '').trim(),
    timestamp: ts,
    dateKey: toLocalDateKey(ts),
    createdAt: Date.now(),
    createdBy: actor.email,
    createdByName: actor.name,
    updatedAt: Date.now(),
    updatedBy: actor.email,
    updatedByName: actor.name
  });

  await recalculateProductById(targetProductId);
  return targetProductId;
}

export async function updatePurchaseMovement(
  movementId,
  { productId, quantity, totalCost, minStock, profitMarginPct, timestamp, notes }
) {
  const movRef = doc(db, 'movements', movementId);
  const movSnap = await getDoc(movRef);
  if (!movSnap.exists()) throw new Error('El movimiento ya no existe.');
  const oldMov = movSnap.data();

  const qty = Number(quantity);
  const cost = round2(totalCost);
  if (qty <= 0) throw new Error('La cantidad debe ser mayor a 0.');
  if (cost < 0) throw new Error('El costo no puede ser negativo.');

  const targetProductId = productId || oldMov.productId;
  const prodRef = doc(db, 'products', targetProductId);
  const prodSnap = await getDoc(prodRef);
  if (!prodSnap.exists()) throw new Error('El producto asociado ya no existe.');
  const prodData = prodSnap.data();

  await updateDoc(prodRef, {
    minStock: Number(minStock ?? prodData.minStock ?? 0),
    profitMarginPct: Number(profitMarginPct ?? prodData.profitMarginPct ?? 30),
    unitCostOverride: null
  });

  const actor = getActorInfo();
  const unitCost = round4(cost / qty);
  const ts = Number(timestamp) || oldMov.timestamp;

  await updateDoc(movRef, {
    productId: targetProductId,
    productSku: prodData.sku,
    productName: prodData.name,
    categoryId: prodData.categoryId || '',
    categoryName: prodData.categoryName || 'General',
    quantity: qty,
    unitCost,
    totalCost: cost,
    unitPrice: unitCost,
    totalAmount: cost,
    notes: String(notes || '').trim(),
    timestamp: ts,
    dateKey: toLocalDateKey(ts),
    updatedAt: Date.now(),
    updatedBy: actor.email,
    updatedByName: actor.name
  });

  await recalculateProductById(targetProductId);
  if (oldMov.productId && oldMov.productId !== targetProductId) {
    await recalculateProductById(oldMov.productId);
  }
}

// =========================================================
// CRUD DE VENTAS
// =========================================================
export async function registerSale({ productId, quantity, unitPrice, totalAmount, timestamp, notes }) {
  if (!productId) throw new Error('Selecciona un producto para vender.');
  const qty = Number(quantity);
  const finalTotal = round2(totalAmount);
  const finalUnitPrice = round2(unitPrice);
  if (qty <= 0) throw new Error('La cantidad vendida debe ser mayor a 0.');
  if (finalTotal < 0 || finalUnitPrice < 0) {
    throw new Error('El precio de venta no puede ser negativo.');
  }

  const prodSnap = await getDoc(doc(db, 'products', productId));
  if (!prodSnap.exists()) throw new Error('El producto seleccionado no existe.');
  const prod = prodSnap.data();

  if (Number(prod.stock || 0) < qty) {
    throw new Error(
      `Stock insuficiente para "${prod.name}". Disponible: ${prod.stock} u., solicitado: ${qty} u.`
    );
  }

  const unitCost = Number(prod.avgUnitCost || 0);
  const totalCost = round2(unitCost * qty);
  const profit = round2(finalTotal - totalCost);
  const actor = getActorInfo();
  const ts = Number(timestamp) || Date.now();

  await addDoc(collection(db, 'movements'), {
    type: 'venta',
    status: 'activo',
    productId,
    productSku: prod.sku,
    productName: prod.name,
    categoryId: prod.categoryId || '',
    categoryName: prod.categoryName || 'General',
    quantity: qty,
    unitCost,
    totalCost,
    unitPrice: finalUnitPrice,
    totalAmount: finalTotal,
    profit,
    notes: String(notes || '').trim(),
    timestamp: ts,
    dateKey: toLocalDateKey(ts),
    createdAt: Date.now(),
    createdBy: actor.email,
    createdByName: actor.name,
    updatedAt: Date.now(),
    updatedBy: actor.email,
    updatedByName: actor.name
  });

  await recalculateProductById(productId);
}

export async function updateSaleMovement(
  movementId,
  { productId, quantity, unitPrice, totalAmount, timestamp, notes }
) {
  const movRef = doc(db, 'movements', movementId);
  const movSnap = await getDoc(movRef);
  if (!movSnap.exists()) throw new Error('El registro de venta ya no existe.');
  const oldMov = movSnap.data();

  const qty = Number(quantity);
  const finalTotal = round2(totalAmount);
  const finalUnitPrice = round2(unitPrice);
  if (qty <= 0) throw new Error('La cantidad vendida debe ser mayor a 0.');
  if (finalTotal < 0 || finalUnitPrice < 0) {
    throw new Error('El precio de venta no puede ser negativo.');
  }

  const targetProductId = productId || oldMov.productId;
  const prodSnap = await getDoc(doc(db, 'products', targetProductId));
  if (!prodSnap.exists()) throw new Error('El producto asociado no existe.');
  const prod = prodSnap.data();

  // Verifica stock disponible considerando la cantidad previa si es el mismo producto y estaba activo
  const prevQtySameProduct =
    oldMov.status !== 'anulado' && oldMov.productId === targetProductId
      ? Number(oldMov.quantity || 0)
      : 0;
  const availableWithRollback = Number(prod.stock || 0) + prevQtySameProduct;
  if (availableWithRollback < qty) {
    throw new Error(
      `Stock insuficiente para "${prod.name}". Disponible máximo: ${availableWithRollback} u.`
    );
  }

  const unitCost = Number(prod.avgUnitCost || 0);
  const totalCost = round2(unitCost * qty);
  const profit = round2(finalTotal - totalCost);
  const actor = getActorInfo();
  const ts = Number(timestamp) || oldMov.timestamp;

  await updateDoc(movRef, {
    productId: targetProductId,
    productSku: prod.sku,
    productName: prod.name,
    categoryId: prod.categoryId || '',
    categoryName: prod.categoryName || 'General',
    quantity: qty,
    unitCost,
    totalCost,
    unitPrice: finalUnitPrice,
    totalAmount: finalTotal,
    profit,
    notes: String(notes || '').trim(),
    timestamp: ts,
    dateKey: toLocalDateKey(ts),
    updatedAt: Date.now(),
    updatedBy: actor.email,
    updatedByName: actor.name
  });

  await recalculateProductById(targetProductId);
  if (oldMov.productId && oldMov.productId !== targetProductId) {
    await recalculateProductById(oldMov.productId);
  }
}

// =========================================================
// ANULACIÓN Y ELIMINACIÓN DE MOVIMIENTOS
// =========================================================
export async function voidMovement(movementId) {
  const movRef = doc(db, 'movements', movementId);
  const snap = await getDoc(movRef);
  if (!snap.exists()) throw new Error('El movimiento no existe.');
  const data = snap.data();
  if (data.status === 'anulado') return;

  const actor = getActorInfo();
  await updateDoc(movRef, {
    status: 'anulado',
    voidedAt: Date.now(),
    voidedBy: actor.email,
    voidedByName: actor.name,
    updatedAt: Date.now(),
    updatedBy: actor.email,
    updatedByName: actor.name
  });

  if (data.productId) {
    await recalculateProductById(data.productId);
  }
}

export async function deleteMovement(movementId) {
  const movRef = doc(db, 'movements', movementId);
  const snap = await getDoc(movRef);
  if (!snap.exists()) return;
  const data = snap.data();

  await deleteDoc(movRef);

  if (data.productId) {
    await recalculateProductById(data.productId);
  }
}

// =========================================================
// CRUD DIRECTO DE PRODUCTOS EN INVENTARIO
// =========================================================
export async function createProductManual({
  sku,
  name,
  categoryId,
  categoryName,
  stock,
  minStock,
  unitCost,
  profitMarginPct
}) {
  const skuNorm = await assertUniqueSku(sku);
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('El nombre del producto es obligatorio.');

  const qty = Number(stock || 0);
  const cost = round4(unitCost || 0);
  const margin = Number(profitMarginPct || 0);
  const suggestedPrice = round2(cost * (1 + margin / 100));
  const actor = getActorInfo();

  const ref = await addDoc(collection(db, 'products'), {
    sku: skuNorm,
    skuNormalized: skuNorm,
    name: cleanName,
    categoryId: categoryId || '',
    categoryName: categoryName || 'General',
    stock: qty,
    stockOffset: qty,
    baseUnitCost: cost,
    unitCostOverride: cost,
    avgUnitCost: cost,
    minStock: Number(minStock || 0),
    profitMarginPct: margin,
    suggestedPrice,
    lastSaleAt: null,
    createdAt: Date.now(),
    createdBy: actor.email,
    createdByName: actor.name,
    updatedAt: Date.now(),
    updatedBy: actor.email,
    updatedByName: actor.name
  });

  return ref.id;
}

export async function updateProductManual(
  productId,
  { sku, name, categoryId, categoryName, stock, minStock, unitCost, profitMarginPct }
) {
  const skuNorm = await assertUniqueSku(sku, productId);
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('El nombre del producto es obligatorio.');

  const prodRef = doc(db, 'products', productId);
  const prodSnap = await getDoc(prodRef);
  if (!prodSnap.exists()) throw new Error('El producto ya no existe.');
  const current = prodSnap.data();

  // Calcula stock neto proveniente de movimientos activos para ajustar stockOffset con exactitud
  const movSnap = await getDocs(
    query(collection(db, 'movements'), where('productId', '==', productId))
  );
  let movementsNet = 0;
  movSnap.forEach((d) => {
    const m = d.data();
    if (m.status === 'anulado') return;
    movementsNet += m.type === 'compra' ? Number(m.quantity || 0) : -Number(m.quantity || 0);
  });

  const desiredStock = Number(stock || 0);
  const newStockOffset = desiredStock - movementsNet;
  const newCost = round4(unitCost || 0);
  const margin = Number(profitMarginPct || 0);
  const actor = getActorInfo();

  const batch = writeBatch(db);
  batch.update(prodRef, {
    sku: skuNorm,
    skuNormalized: skuNorm,
    name: cleanName,
    categoryId: categoryId || '',
    categoryName: categoryName || 'General',
    stock: desiredStock,
    stockOffset: newStockOffset,
    baseUnitCost: newCost,
    unitCostOverride: round4(current.avgUnitCost || 0) !== newCost ? newCost : current.unitCostOverride ?? null,
    avgUnitCost: newCost,
    minStock: Number(minStock || 0),
    profitMarginPct: margin,
    suggestedPrice: round2(newCost * (1 + margin / 100)),
    updatedAt: Date.now(),
    updatedBy: actor.email,
    updatedByName: actor.name
  });

  // Sincroniza nombre/SKU/categoría en movimientos existentes del producto
  movSnap.forEach((mDoc) => {
    batch.update(mDoc.ref, {
      productSku: skuNorm,
      productName: cleanName,
      categoryId: categoryId || '',
      categoryName: categoryName || 'General'
    });
  });

  await batch.commit();
}

export async function deleteProduct(productId) {
  await deleteDoc(doc(db, 'products', productId));
}
