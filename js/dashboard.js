// js/dashboard.js
import { db } from './firebase-config.js';
import {
  doc, deleteDoc, collection, onSnapshot, query, where,
  orderBy, limit, getDocs, runTransaction, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const uid = sessionStorage.getItem('bancor_uid');
if (!uid) {
  window.location.href = 'index.html';
}

// --- 1. TEMA CLARO / OSCURO ---
const themeBtn = document.getElementById('theme-btn');
const savedTheme = localStorage.getItem('bancor_theme') || 'light';
document.documentElement.setAttribute('data-theme', savedTheme);
themeBtn.textContent = savedTheme === 'light' ? '🌙' : '☀️';

themeBtn.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'light' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('bancor_theme', next);
  themeBtn.textContent = next === 'light' ? '🌙' : '☀️';
});

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), 3400);
}

// --- 2. NAVEGACIÓN DE PESTAÑAS ---
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.add('hidden'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.tab).classList.remove('hidden');
  });
});

document.getElementById('btn-logout').addEventListener('click', () => {
  sessionStorage.removeItem('bancor_uid');
  window.location.href = 'index.html';
});

// --- 3. ESTADO EN TIEMPO REAL ---
let currentUser = null;
let companiesMap = {};

onSnapshot(collection(db, "companies"), (snap) => {
  companiesMap = {};
  snap.forEach(d => {
    companiesMap[d.id] = { id: d.id, ...d.data() };
  });
  renderMarket();
  renderPortfolio();
  updateCardAppearance();
  renderTreasuryInfo();
});

onSnapshot(doc(db, "users", uid), (snap) => {
  if (!snap.exists()) {
    sessionStorage.removeItem('bancor_uid');
    window.location.href = 'index.html';
    return;
  }
  currentUser = snap.data();

  document.getElementById('header-username').textContent = `@${currentUser.discordUsername}`;
  document.getElementById('card-number-display').textContent = currentUser.cardNumber;
  document.getElementById('card-holder-name').textContent = currentUser.displayName;
  document.getElementById('account-balance').textContent = `${Number(currentUser.balance || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })} DL`;

  renderPortfolio();
  updateCardAppearance();
  checkExecutiveAccess();
});

function updateCardAppearance() {
  if (!currentUser) return;
  const cardEl = document.getElementById('user-card');
  const rankBadge = document.getElementById('card-rank-label');
  cardEl.classList.remove('card-standard', 'card-corporate', 'card-matrix');

  let highestRank = 'USUARIO';
  const roles = currentUser.companyRoles || {};

  for (const compId of Object.keys(roles)) {
    const comp = companiesMap[compId];
    if (!comp) continue;
    const r = (comp.rank || '').toLowerCase();
    if (r === 'matriz') highestRank = 'MATRIZ';
    else if ((r === 'empresa' || r === 'corporación') && highestRank !== 'MATRIZ') highestRank = r.toUpperCase();
    else if (r === 'negocio' && highestRank === 'USUARIO') highestRank = 'NEGOCIO';
  }

  if (highestRank === 'MATRIZ') cardEl.classList.add('card-matrix');
  else if (highestRank === 'EMPRESA' || highestRank === 'CORPORACIÓN') cardEl.classList.add('card-corporate');
  else cardEl.classList.add('card-standard');

  rankBadge.textContent = highestRank === 'USUARIO' ? 'TARJETA DIMAX' : `RANGO ${highestRank}`;
}

document.getElementById('btn-copy-card').addEventListener('click', () => {
  if (!currentUser) return;
  navigator.clipboard.writeText(currentUser.cardNumber);
  showToast('Número de tarjeta copiado');
});

document.getElementById('btn-delete-account').addEventListener('click', async () => {
  if (!confirm('¿Seguro que quieres eliminar tu cuenta y tarjeta de Bancor?')) return;
  await deleteDoc(doc(db, "users", uid));
  sessionStorage.removeItem('bancor_uid');
  window.location.href = 'index.html';
});

// --- 4. PORTAFOLIO Y ÚLTIMOS MOVIMIENTOS ---
function renderPortfolio() {
  if (!currentUser) return;
  const listEl = document.getElementById('portfolio-list');
  const portfolio = currentUser.portfolio || {};
  const entries = Object.entries(portfolio).filter(([_, qty]) => qty > 0);

  let totalValue = 0;
  if (entries.length === 0) {
    listEl.innerHTML = `<p class="item-meta">Aún no tienes acciones compradas en bolsa.</p>`;
    document.getElementById('portfolio-value').textContent = '0.00 DL';
    return;
  }

  listEl.innerHTML = entries.map(([compId, qty]) => {
    const comp = companiesMap[compId];
    if (!comp) return '';
    const price = Number(comp.stockPrice || 0);
    const val = price * qty;
    totalValue += val;
    const change = Number(comp.lastChangePercent || 0);
    const badgeClass = change >= 0 ? 'badge-up' : 'badge-down';

    return `
      <div class="list-item">
        <div>
          <div class="item-title">${comp.name} <span class="${badgeClass}">${change >= 0 ? '+' : ''}${change}%</span></div>
          <div class="item-meta">${qty} acciones • ${price.toFixed(2)} DL c/u</div>
        </div>
        <div style="text-align: right;">
          <div class="item-title">${val.toFixed(2)} DL</div>
          <button class="btn btn-ghost" style="padding: 4px 10px; font-size: 0.78rem; margin-top: 4px;" onclick="window.sellStock('${compId}', 1)">Vender 1</button>
        </div>
      </div>
    `;
  }).join('');

  document.getElementById('portfolio-value').textContent = `${totalValue.toLocaleString('es-MX', { minimumFractionDigits: 2 })} DL`;
}

const txQuery = query(collection(db, "transactions"), orderBy("timestamp", "desc"), limit(30));
onSnapshot(txQuery, (snap) => {
  const txList = document.getElementById('recent-tx-list');
  const myTxs = [];
  snap.forEach(d => {
    const t = d.data();
    if (t.fromId === uid || t.toId === uid) myTxs.push(t);
  });

  if (myTxs.length === 0) {
    txList.innerHTML = `<p class="item-meta">Sin movimientos recientes.</p>`;
    return;
  }

  txList.innerHTML = myTxs.slice(0, 8).map(t => {
    const isIncoming = t.toId === uid && t.fromId !== uid;
    const sign = isIncoming ? '+' : '-';
    const color = isIncoming ? 'var(--success)' : 'var(--text-primary)';
    return `
      <div class="list-item">
        <div>
          <div class="item-title">${t.reason || t.type}</div>
          <div class="item-meta">${t.type.toUpperCase()}</div>
        </div>
        <div style="font-weight: 700; color: ${color};">${sign}${Number(t.amount).toFixed(2)} DL</div>
      </div>
    `;
  }).join('');
});

// --- 5. BOLSA DE VALORES ---
document.getElementById('market-search').addEventListener('input', renderMarket);

function renderMarket() {
  const marketEl = document.getElementById('market-list');
  const term = (document.getElementById('market-search').value || '').toLowerCase();
  const list = Object.values(companiesMap).filter(c => c.name.toLowerCase().includes(term));

  if (list.length === 0) {
    marketEl.innerHTML = `<p class="item-meta">No hay empresas disponibles en bolsa.</p>`;
    return;
  }

  marketEl.innerHTML = list.map(c => {
    const change = Number(c.lastChangePercent || 0);
    const badgeClass = change >= 0 ? 'badge-up' : 'badge-down';
    const owned = (currentUser?.portfolio?.[c.id]) || 0;

    return `
      <div class="list-item" style="flex-wrap: wrap;">
        <div>
          <div class="item-title">${c.name} <span class="item-meta">(${c.rank || 'Empresa'})</span></div>
          <div class="item-meta">Acción: <strong>${Number(c.stockPrice).toFixed(2)} DL</strong> • Valor Empresa: ${Number(c.treasuryBalance || 0).toLocaleString()} DL • Tienes: ${owned} acc.</div>
        </div>
        <div class="market-actions">
          <span class="${badgeClass}">${change >= 0 ? '▲' : '▼'} ${Math.abs(change)}%</span>
          <input type="number" id="qty-${c.id}" class="qty-input" value="1" min="1" />
          <button class="btn btn-primary" style="padding: 8px 14px;" onclick="window.buyStock('${c.id}')">Comprar</button>
          <button class="btn btn-ghost" style="padding: 8px 14px;" onclick="window.sellStock('${c.id}')">Vender</button>
        </div>
      </div>
    `;
  }).join('');
}

window.buyStock = async (compId) => {
  const qty = parseInt(document.getElementById(`qty-${compId}`)?.value || 1, 10);
  if (qty <= 0) return;

  try {
    await runTransaction(db, async (tx) => {
      const userRef = doc(db, "users", uid);
      const compRef = doc(db, "companies", compId);
      const [uSnap, cSnap] = await Promise.all([tx.get(userRef), tx.get(compRef)]);

      const user = uSnap.data();
      const comp = cSnap.data();
      const totalCost = Number(comp.stockPrice) * qty;

      if (user.balance < totalCost) throw new Error("Saldo insuficiente en Dialors");

      const currentShares = (user.portfolio && user.portfolio[compId]) || 0;
      tx.update(userRef, {
        balance: user.balance - totalCost,
        [`portfolio.${compId}`]: currentShares + qty
      });

      const txRef = doc(collection(db, "transactions"));
      tx.set(txRef, {
        fromId: uid,
        toId: compId,
        amount: totalCost,
        type: 'stock_buy',
        actorDiscordId: uid,
        reason: `Compra de ${qty} acc. en ${comp.name}`,
        timestamp: serverTimestamp()
      });
    });
    showToast(`Compraste ${qty} acciones`);
  } catch (err) {
    showToast('❌ ' + err.message);
  }
};

window.sellStock = async (compId, fixedQty = null) => {
  const qty = fixedQty || parseInt(document.getElementById(`qty-${compId}`)?.value || 1, 10);
  if (qty <= 0) return;

  try {
    await runTransaction(db, async (tx) => {
      const userRef = doc(db, "users", uid);
      const compRef = doc(db, "companies", compId);
      const [uSnap, cSnap] = await Promise.all([tx.get(userRef), tx.get(compRef)]);

      const user = uSnap.data();
      const comp = cSnap.data();
      const currentShares = (user.portfolio && user.portfolio[compId]) || 0;

      if (currentShares < qty) throw new Error("No tienes suficientes acciones");

      const payout = Number(comp.stockPrice) * qty;
      tx.update(userRef, {
        balance: user.balance + payout,
        [`portfolio.${compId}`]: currentShares - qty
      });

      const txRef = doc(collection(db, "transactions"));
      tx.set(txRef, {
        fromId: compId,
        toId: uid,
        amount: payout,
        type: 'stock_sell',
        actorDiscordId: uid,
        reason: `Venta de ${qty} acc. de ${comp.name}`,
        timestamp: serverTimestamp()
      });
    });
    showToast(`Vendiste ${qty} acciones`);
  } catch (err) {
    showToast('❌ ' + err.message);
  }
};

// --- 6. TRANSFERENCIAS Y TIENDA ---
document.getElementById('form-transfer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const rawCard = document.getElementById('tx-target-card').value.replace(/\s+/g, '');
  const formattedCard = rawCard.replace(/(.{4})/g, '$1 ').trim();
  const amount = parseFloat(document.getElementById('tx-amount').value);
  const reason = document.getElementById('tx-reason').value.trim();

  if (amount <= 0) return;

  try {
    const q = query(collection(db, "users"), where("cardNumber", "==", formattedCard));
    const targetSnap = await getDocs(q);
    if (targetSnap.empty) throw new Error("No existe ninguna tarjeta con ese número");

    const targetDoc = targetSnap.docs[0];
    if (targetDoc.id === uid) throw new Error("No puedes transferirte a ti mismo");

    await runTransaction(db, async (tx) => {
      const senderRef = doc(db, "users", uid);
      const receiverRef = doc(db, "users", targetDoc.id);
      const [sSnap, rSnap] = await Promise.all([tx.get(senderRef), tx.get(receiverRef)]);

      if (sSnap.data().balance < amount) throw new Error("Saldo insuficiente");

      tx.update(senderRef, { balance: sSnap.data().balance - amount });
      tx.update(receiverRef, { balance: (rSnap.data().balance || 0) + amount });

      const logRef = doc(collection(db, "transactions"));
      tx.set(logRef, {
        fromId: uid,
        toId: targetDoc.id,
        amount,
        type: 'transfer',
        actorDiscordId: uid,
        reason,
        timestamp: serverTimestamp()
      });
    });

    e.target.reset();
    showToast(`Transferencia de ${amount} DL enviada`);
  } catch (err) {
    showToast('❌ ' + err.message);
  }
});

onSnapshot(collection(db, "store_items"), (snap) => {
  const storeEl = document.getElementById('store-list');
  if (snap.empty) {
    storeEl.innerHTML = `<p class="item-meta">No hay productos publicados en la tienda todavía.</p>`;
    return;
  }
  storeEl.innerHTML = snap.docs.map(d => {
    const item = d.data();
    return `
      <div class="list-item">
        <div>
          <div class="item-title">${item.name}</div>
          <div class="item-meta">${item.description || 'Ítem oficial Dimax'}</div>
        </div>
        <button class="btn btn-primary" style="padding: 8px 14px;" onclick="window.buyStoreItem('${d.id}', '${item.name}', ${item.price})">
          ${item.price} DL
        </button>
      </div>
    `;
  }).join('');
});

window.buyStoreItem = async (itemId, itemName, price) => {
  try {
    await runTransaction(db, async (tx) => {
      const userRef = doc(db, "users", uid);
      const uSnap = await tx.get(userRef);
      if (uSnap.data().balance < price) throw new Error("No te alcanzan los Dialors");

      tx.update(userRef, { balance: uSnap.data().balance - price });
      const logRef = doc(collection(db, "transactions"));
      tx.set(logRef, {
        fromId: uid,
        toId: 'DIMAX_STORE',
        amount: price,
        type: 'store_purchase',
        actorDiscordId: uid,
        reason: `Compra en tienda: ${itemName}`,
        timestamp: serverTimestamp()
      });
    });
    showToast(`Compraste: ${itemName}`);
  } catch (err) {
    showToast('❌ ' + err.message);
  }
};

// --- 7. PRÉSTAMO Y TESORERÍA (NIVEL >= 9 + REGLA DE PRÉSTAMO) ---
let executiveCompanies = [];

function checkExecutiveAccess() {
  if (!currentUser) return;
  const roles = currentUser.companyRoles || {};
  executiveCompanies = Object.entries(roles)
    .filter(([_, roleObj]) => Number(roleObj.importance || 0) >= 9)
    .map(([compId, roleObj]) => ({ compId, ...roleObj }));

  const navBtn = document.getElementById('nav-treasury-btn');
  if (executiveCompanies.length > 0) {
    navBtn.classList.remove('hidden');
    const select = document.getElementById('treasury-company-select');
    const prevVal = select.value;
    select.innerHTML = executiveCompanies.map(ec => {
      const cName = companiesMap[ec.compId]?.name || ec.compId;
      return `<option value="${ec.compId}">${cName} (${ec.roleName})</option>`;
    }).join('');
    if (prevVal && companiesMap[prevVal]) select.value = prevVal;
    renderTreasuryInfo();
  } else {
    navBtn.classList.add('hidden');
  }
}

document.getElementById('treasury-company-select').addEventListener('change', renderTreasuryInfo);
document.getElementById('corp-action-type').addEventListener('change', (e) => {
  document.getElementById('corp-target-group').classList.toggle('hidden', e.target.value === 'repay_loan');
});

function renderTreasuryInfo() {
  const select = document.getElementById('treasury-company-select');
  if (!select || !select.value) return;
  const comp = companiesMap[select.value];
  if (!comp) return;

  const treasury = Number(comp.treasuryBalance || 0);
  const activeLoan = Number(comp.activeLoan || 0);
  const targetToClear = Number(comp.initialLoan || activeLoan) * 2;

  document.getElementById('corp-treasury-balance').textContent = `${treasury.toLocaleString('es-MX', { minimumFractionDigits: 2 })} DL`;
  document.getElementById('corp-active-loan').innerHTML = activeLoan > 0
    ? `${activeLoan.toLocaleString('es-MX', { minimumFractionDigits: 2 })} DL <br><span style="font-size:0.78rem; color:var(--accent);">(Meta para borrar deuda en bolsa: ${targetToClear.toLocaleString('es-MX')} DL)</span>`
    : `<span style="color:var(--success);">0.00 DL (Préstamo Liquidado ✅)</span>`;
}

document.getElementById('form-corp-spend').addEventListener('submit', async (e) => {
  e.preventDefault();
  const compId = document.getElementById('treasury-company-select').value;
  const actionType = document.getElementById('corp-action-type').value;
  const amount = parseFloat(document.getElementById('corp-amount').value);
  const reason = document.getElementById('corp-reason').value.trim();

  try {
    if (actionType === 'pay_user') {
      const rawCard = document.getElementById('corp-target-card').value.replace(/\s+/g, '');
      const formattedCard = rawCard.replace(/(.{4})/g, '$1 ').trim();
      const q = query(collection(db, "users"), where("cardNumber", "==", formattedCard));
      const targetSnap = await getDocs(q);
      if (targetSnap.empty) throw new Error("Tarjeta destino no encontrada");
      const targetDoc = targetSnap.docs[0];

      await runTransaction(db, async (tx) => {
        const compRef = doc(db, "companies", compId);
        const targetRef = doc(db, "users", targetDoc.id);
        const [cSnap, tSnap] = await Promise.all([tx.get(compRef), tx.get(targetRef)]);
        const comp = cSnap.data();

        if ((comp.treasuryBalance || 0) < amount) throw new Error("Fondos insuficientes en la empresa");

        // REGLA DIMAX: Si todavía debe préstamo activo, cada gasto de caja sube su préstamo pendiente
        const currentLoan = Number(comp.activeLoan || 0);
        const updatedLoan = currentLoan > 0 ? currentLoan + amount : 0;

        tx.update(compRef, {
          treasuryBalance: comp.treasuryBalance - amount,
          activeLoan: updatedLoan
        });
        tx.update(targetRef, { balance: (tSnap.data().balance || 0) + amount });

        const logRef = doc(collection(db, "transactions"));
        tx.set(logRef, {
          fromId: compId,
          toId: targetDoc.id,
          amount,
          type: 'company_spend',
          actorDiscordId: uid,
          reason: currentLoan > 0 ? `${reason} [Deuda subió a ${updatedLoan} DL]` : reason,
          timestamp: serverTimestamp()
        });
      });
    } else {
      // Abonar directo al préstamo activo
      await runTransaction(db, async (tx) => {
        const compRef = doc(db, "companies", compId);
        const cSnap = await tx.get(compRef);
        const comp = cSnap.data();

        if ((comp.treasuryBalance || 0) < amount) throw new Error("Fondos insuficientes en tesorería");
        const newLoan = Math.max(0, (comp.activeLoan || 0) - amount);

        tx.update(compRef, {
          treasuryBalance: comp.treasuryBalance - amount,
          activeLoan: newLoan,
          ...(newLoan === 0 ? { initialLoan: 0 } : {})
        });

        const logRef = doc(collection(db, "transactions"));
        tx.set(logRef, {
          fromId: compId,
          toId: 'DIMAX_MATRIZ',
          amount,
          type: 'loan_repayment',
          actorDiscordId: uid,
          reason,
          timestamp: serverTimestamp()
        });
      });
    }

    e.target.reset();
    showToast('Operación corporativa registrada');
  } catch (err) {
    showToast('❌ ' + err.message);
  }
});
