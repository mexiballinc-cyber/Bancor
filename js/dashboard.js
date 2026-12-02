// js/dashboard.js
import { db } from './firebase-config.js';
import {
  doc, deleteDoc, collection, onSnapshot, query, where,
  orderBy, limit, getDocs, runTransaction, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const uid = sessionStorage.getItem('bancor_uid');
if (!uid) window.location.href = 'index.html';

// --- Tema ---
const themeBtn = document.getElementById('theme-btn');
const savedTheme = localStorage.getItem('bancor_theme') || 'light';
document.documentElement.setAttribute('data-theme', savedTheme);
themeBtn.textContent = savedTheme === 'light' ? '🌙' : '☀️';
themeBtn.addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('bancor_theme', next);
  themeBtn.textContent = next === 'light' ? '🌙' : '☀️';
});

function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.classList.remove('hidden');
  setTimeout(() => toast.classList.add('hidden'), 3400);
}

// --- Navegación ---
document.querySelectorAll('.tab-btn').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((item) => item.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((section) => section.classList.add('hidden'));
    button.classList.add('active');
    document.getElementById(button.dataset.tab).classList.remove('hidden');
  });
});
document.getElementById('btn-logout').addEventListener('click', () => {
  sessionStorage.removeItem('bancor_uid');
  window.location.href = 'index.html';
});

// --- Datos en tiempo real ---
let currentUser = null;
let companiesMap = {};
let selectedCompanyId = null;
let newsUnsubscribe = null;
let projectsUnsubscribe = null;

onSnapshot(collection(db, 'companies'), (snapshot) => {
  companiesMap = {};
  snapshot.forEach((item) => { companiesMap[item.id] = { id: item.id, ...item.data() }; });
  renderMarket();
  renderPortfolio();
  updateCardAppearance();
  renderTreasuryInfo();
  if (selectedCompanyId) renderCompanyDetails(selectedCompanyId);
}, (error) => {
  showToast(`No se pudieron cargar las empresas: ${error.message}`);
});

onSnapshot(doc(db, 'users', uid), (snapshot) => {
  if (!snapshot.exists()) {
    sessionStorage.removeItem('bancor_uid');
    window.location.href = 'index.html';
    return;
  }
  currentUser = snapshot.data();
  document.getElementById('header-username').textContent = `@${currentUser.discordUsername || ''}`;
  document.getElementById('card-number-display').textContent = currentUser.cardNumber || '';
  document.getElementById('card-holder-name').textContent = currentUser.displayName || currentUser.discordUsername || 'USUARIO';
  document.getElementById('account-balance').textContent = `${Number(currentUser.balance || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })} DL`;
  renderPortfolio();
  renderMarket();
  updateCardAppearance();
  checkExecutiveAccess();
}, (error) => {
  showToast(`No se pudo cargar tu cuenta: ${error.message}`);
});

function getHighestImportance() {
  const roles = currentUser?.companyRoles || {};
  return Object.values(roles).reduce((highest, role) => Math.max(highest, Number(role?.importance) || 0), 0);
}

function updateCardAppearance() {
  if (!currentUser) return;
  const card = document.getElementById('user-card');
  const importance = getHighestImportance();
  const executive = importance > 7;
  card.classList.toggle('card-executive', executive);
  card.classList.toggle('card-standard', !executive);
  document.getElementById('card-art').src = executive
    ? 'https://i.imgur.com/1espbzC.png'
    : 'https://i.imgur.com/MWiGemL.png';
  document.getElementById('card-rank-label').textContent = executive ? `RANGO ${importance}` : 'TARJETA';
  document.getElementById('card-number-display').textContent = currentUser.cardNumber || '';
}

document.getElementById('btn-copy-card').addEventListener('click', async () => {
  if (!currentUser?.cardNumber) return;
  try {
    await navigator.clipboard.writeText(currentUser.cardNumber);
    showToast('Número de tarjeta copiado');
  } catch {
    showToast('No se pudo copiar el número de tarjeta');
  }
});
document.getElementById('btn-delete-account').addEventListener('click', async () => {
  if (!confirm('¿Seguro que quieres eliminar tu cuenta y tarjeta de Bancor?')) return;
  await deleteDoc(doc(db, 'users', uid));
  sessionStorage.removeItem('bancor_uid');
  window.location.href = 'index.html';
});

// --- Portafolio y movimientos ---
function renderPortfolio() {
  if (!currentUser) return;
  const listEl = document.getElementById('portfolio-list');
  const entries = Object.entries(currentUser.portfolio || {}).filter(([, quantity]) => Number(quantity) > 0);
  let totalValue = 0;
  if (!entries.length) {
    listEl.innerHTML = '<p class="item-meta">Aún no tienes acciones compradas en bolsa.</p>';
    document.getElementById('portfolio-value').textContent = '0.00 DL';
    return;
  }
  listEl.innerHTML = entries.map(([companyId, quantity]) => {
    const company = companiesMap[companyId];
    if (!company) return '';
    const price = Number(company.stockPrice || 0);
    const value = price * Number(quantity);
    totalValue += value;
    const change = Number(company.lastChangePercent || 0);
    return `<div class="list-item"><div><button class="company-link" onclick="window.showCompanyDetails('${companyId}')">${company.name || 'Empresa'}</button><span class="${change >= 0 ? 'badge-up' : 'badge-down'}">${change >= 0 ? '+' : ''}${change}%</span><div class="item-meta">${quantity} acciones • ${price.toFixed(2)} DL c/u</div></div><div class="portfolio-item-actions"><strong>${value.toFixed(2)} DL</strong><button class="btn btn-ghost" onclick="window.sellStock('${companyId}', 1)">Vender 1</button></div></div>`;
  }).join('');
  document.getElementById('portfolio-value').textContent = `${totalValue.toLocaleString('es-MX', { minimumFractionDigits: 2 })} DL`;
}

const txQuery = query(collection(db, 'transactions'), orderBy('timestamp', 'desc'), limit(100));
onSnapshot(txQuery, (snapshot) => {
  const mine = snapshot.docs.map((item) => item.data()).filter((tx) => tx.fromId === uid || tx.toId === uid).slice(0, 8);
  const list = document.getElementById('recent-tx-list');
  if (!mine.length) {
    list.innerHTML = '<p class="item-meta">Sin movimientos recientes.</p>'; 
    return;
  }
  list.innerHTML = mine.map((tx) => {
    const incoming = tx.toId === uid && tx.fromId !== uid;
    return `<div class="list-item"><div><div class="item-title">${tx.reason || tx.type || 'Movimiento'}</div><div class="item-meta">${String(tx.type || '').toUpperCase()}</div></div><strong style="color:${incoming ? 'var(--success)' : 'var(--text-primary)'}">${incoming ? '+' : '-'}${Number(tx.amount || 0).toFixed(2)} DL</strong></div>`;
  }).join('');
}, (error) => {
  document.getElementById('recent-tx-list').innerHTML = `<p class="item-meta">No se pudieron cargar los movimientos: ${error.message}</p>`;
});

// --- Bolsa: acciones propias actualizadas por el listener de usuarios ---
document.getElementById('market-search').addEventListener('input', renderMarket);
function renderMarket() {
  const marketEl = document.getElementById('market-list');
  if (!marketEl) return;
  const term = (document.getElementById('market-search').value || '').trim().toLowerCase();
  const companies = Object.values(companiesMap).filter((company) => String(company.name || '').toLowerCase().includes(term));
  if (!companies.length) {
    marketEl.innerHTML = '<p class="item-meta">No hay empresas disponibles en bolsa.</p>';
    return;
  }
  marketEl.innerHTML = companies.map((company) => {
    const change = Number(company.lastChangePercent || 0);
    const owned = Number(currentUser?.portfolio?.[company.id] || 0);
    return `<article class="market-company"><div class="market-company-summary"><button class="company-link" onclick="window.showCompanyDetails('${company.id}')">${company.name || 'Empresa'} <span class="item-meta">(${company.rank || 'Empresa'})</span></button><div class="item-meta">Acción: <strong>${Number(company.stockPrice || 0).toFixed(2)} DL</strong> • Valor Empresa: ${Number(company.treasuryBalance || 0).toLocaleString('es-MX')} DL • <strong class="owned-shares">Tienes: ${owned} acc.</strong></div><button class="btn btn-ghost company-history-button" onclick="window.showCompanyDetails('${company.id}')">Ver noticias y proyectos</button></div><div class="market-actions"><span class="${change >= 0 ? 'badge-up' : 'badge-down'}">${change >= 0 ? '▲' : '▼'} ${Math.abs(change)}%</span><input type="number" id="qty-${company.id}" class="qty-input" value="1" min="1" aria-label="Cantidad de acciones"/><button class="btn btn-primary" onclick="window.buyStock('${company.id}')">Comprar</button><button class="btn btn-ghost" onclick="window.sellStock('${company.id}')">Vender</button></div></article>`;
  }).join('');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function stopCompanyHistoryListeners() {
  if (newsUnsubscribe) newsUnsubscribe();
  if (projectsUnsubscribe) projectsUnsubscribe();
  newsUnsubscribe = projectsUnsubscribe = null;
}

function formatHistoryDate(value) {
  if (value?.toDate) {
    return value.toDate().toLocaleDateString('es-MX', { year: 'numeric', month: 'short', day: 'numeric' });
  }
  if (typeof value === 'string') {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleDateString('es-MX', { year: 'numeric', month: 'short', day: 'numeric' });
    }
  }
  return '';
}

function renderHistoryList(elementId, entries, emptyMessage) {
  const element = document.getElementById(elementId);
  if (!element) return;
  if (!entries.length) {
    element.innerHTML = `<p class="item-meta">${escapeHtml(emptyMessage)}</p>`;
    return;
  }
  element.innerHTML = entries.map((entry) => {
    const title = entry.title || entry.name || entry.headline || 'Sin título';
    const body = entry.description || entry.content || entry.summary || '';
    const dateValue = entry.date || entry.timestamp || entry.createdAt;
    const date = formatHistoryDate(dateValue);
    const url = typeof entry.url === 'string' ? entry.url : '';
    return `<article class="history-entry"><h4>${escapeHtml(title)}</h4>${date ? `<time>${escapeHtml(date)}</time>` : ''}${body ? `<p>${escapeHtml(body)}</p>` : ''}${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Ver más</a>` : ''}</article>`;
  }).join('');
}

function mergeHistoryRecords(companyRecords, firestoreRecords) {
  const merged = new Map();
  [...companyRecords, ...firestoreRecords].forEach((record, index) => {
    const key = record.id || record.slug || `${record.title || record.name || 'registro'}-${record.timestamp || record.createdAt || record.date || index}`;
    if (!merged.has(key)) merged.set(key, record);
  });
  return [...merged.values()].sort((a, b) => {
    const timeA = a.timestamp?.toMillis?.() || new Date(a.timestamp || a.createdAt || a.date || 0).getTime() || 0;
    const timeB = b.timestamp?.toMillis?.() || new Date(b.timestamp || b.createdAt || b.date || 0).getTime() || 0;
    return timeB - timeA;
  });
}

function renderCompanyDetails(companyId) {
  const company = companiesMap[companyId];
  if (!company) return;
  selectedCompanyId = companyId;
  const panel = document.getElementById('company-details');
  panel.classList.remove('hidden');
  document.getElementById('company-details-title').textContent = `${company.name || 'Empresa'} · Noticias y proyectos`;

  const companyNews = Array.isArray(company.newsHistory) ? company.newsHistory : (Array.isArray(company.news) ? company.news : []);
  const companyProjects = Array.isArray(company.projectHistory) ? company.projectHistory : (Array.isArray(company.projects) ? company.projects : []);

  stopCompanyHistoryListeners();
  renderHistoryList('company-news-list', companyNews, 'No hay noticias publicadas para esta empresa.');
  renderHistoryList('company-projects-list', companyProjects, 'No hay proyectos publicados para esta empresa.');

  let firestoreNews = [];
  let firestoreProjects = [];

  const newsQuery = query(collection(db, 'company_news'), where('companyId', '==', companyId), orderBy('timestamp', 'desc'));
  const projectsQuery = query(collection(db, 'company_projects'), where('companyId', '==', companyId), orderBy('timestamp', 'desc'));

  newsUnsubscribe = onSnapshot(newsQuery, (snapshot) => {
    firestoreNews = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    const merged = mergeHistoryRecords(companyNews, firestoreNews);
    renderHistoryList('company-news-list', merged, 'No hay noticias publicadas para esta empresa.');
  }, (error) => {
    renderHistoryList('company-news-list', companyNews, `No se pudo cargar el historial de noticias: ${error.message}`);
  });

  projectsUnsubscribe = onSnapshot(projectsQuery, (snapshot) => {
    firestoreProjects = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    const merged = mergeHistoryRecords(companyProjects, firestoreProjects);
    renderHistoryList('company-projects-list', merged, 'No hay proyectos publicados para esta empresa.');
  }, (error) => {
    renderHistoryList('company-projects-list', companyProjects, `No se pudo cargar el historial de proyectos: ${error.message}`);
  });
}

window.showCompanyDetails = renderCompanyDetails;
document.getElementById('close-company-details').addEventListener('click', () => {
  document.getElementById('company-details').classList.add('hidden');
  selectedCompanyId = null;
  stopCompanyHistoryListeners();
});

window.buyStock = async (companyId) => {
  const quantity = parseInt(document.getElementById(`qty-${companyId}`)?.value || '1', 10);
  if (!Number.isInteger(quantity) || quantity <= 0) return showToast('Indica una cantidad válida');
  try {
    await runTransaction(db, async (transaction) => {
      const userRef = doc(db, 'users', uid);
      const companyRef = doc(db, 'companies', companyId);
      const [userSnapshot, companySnapshot] = await Promise.all([transaction.get(userRef), transaction.get(companyRef)]);
      const user = userSnapshot.data();
      const company = companySnapshot.data();
      const total = Number(company.stockPrice || 0) * quantity;
      if (Number(user.balance || 0) < total) throw new Error('Saldo insuficiente en Dialors');
      const shares = Number(user.portfolio?.[companyId] || 0);
      transaction.update(userRef, { balance: Number(user.balance || 0) - total, [`portfolio.${companyId}`]: shares + quantity });
      transaction.set(doc(collection(db, 'transactions')), { fromId: uid, toId: companyId, amount: total, type: 'stock_buy', actorDiscordId: uid, reason: `Compra de ${quantity} acc. en ${company.name}`, timestamp: serverTimestamp() });
    });
    showToast(`Compraste ${quantity} acciones`);
  } catch (error) { showToast(`❌ ${error.message}`); }
};
window.sellStock = async (companyId, fixedQuantity = null) => {
  const quantity = fixedQuantity || parseInt(document.getElementById(`qty-${companyId}`)?.value || '1', 10);
  if (!Number.isInteger(quantity) || quantity <= 0) return showToast('Indica una cantidad válida');
  try {
    await runTransaction(db, async (transaction) => {
      const userRef = doc(db, 'users', uid);
      const companyRef = doc(db, 'companies', companyId);
      const [userSnapshot, companySnapshot] = await Promise.all([transaction.get(userRef), transaction.get(companyRef)]);
      const user = userSnapshot.data();
      const company = companySnapshot.data();
      const shares = Number(user.portfolio?.[companyId] || 0);
      if (shares < quantity) throw new Error('No tienes suficientes acciones');
      const payout = Number(company.stockPrice || 0) * quantity;
      transaction.update(userRef, { balance: Number(user.balance || 0) + payout, [`portfolio.${companyId}`]: shares - quantity });
      transaction.set(doc(collection(db, 'transactions')), { fromId: companyId, toId: uid, amount: payout, type: 'stock_sell', actorDiscordId: uid, reason: `Venta de ${quantity} acc. de ${company.name}`, timestamp: serverTimestamp() });
    });
    showToast(`Vendiste ${quantity} acciones`);
  } catch (error) { showToast(`❌ ${error.message}`); }
};

// --- Tarjetas: formato común y transferencias ---
function cardDigits(value) { return value.replace(/\D/g, '').slice(0, 16); }
function formatCard(value) { return cardDigits(value).replace(/(\d{4})(?=\d)/g, '$1 '); }
['tx-target-card', 'corp-target-card'].forEach((id) => {
  const input = document.getElementById(id);
  input.addEventListener('input', () => { input.value = formatCard(input.value); });
});
async function findUserByCard(inputValue) {
  const digits = cardDigits(inputValue);
  if (digits.length !== 16) throw new Error('Ingresa los 16 dígitos de la tarjeta');
  const formatted = formatCard(digits);
  const snapshot = await getDocs(query(collection(db, 'users'), where('cardNumber', '==', formatted)));
  if (snapshot.empty) throw new Error('Tarjeta destino no encontrada');
  return snapshot.docs[0];
}
document.getElementById('form-transfer').addEventListener('submit', async (event) => {
  event.preventDefault();
  const targetInput = document.getElementById('tx-target-card');
  const amount = Number.parseFloat(document.getElementById('tx-amount').value);
  const reason = document.getElementById('tx-reason').value.trim();
  if (!Number.isFinite(amount) || amount <= 0) return showToast('Ingresa un monto válido');
  try {
    const target = await findUserByCard(targetInput.value);
    if (target.id === uid) throw new Error('No puedes transferirte a ti mismo');
    await runTransaction(db, async (transaction) => {
      const senderRef = doc(db, 'users', uid);
      const receiverRef = doc(db, 'users', target.id);
      const [sender, receiver] = await Promise.all([transaction.get(senderRef), transaction.get(receiverRef)]);
      if (Number(sender.data().balance || 0) < amount) throw new Error('Saldo insuficiente');
      transaction.update(senderRef, { balance: Number(sender.data().balance || 0) - amount });
      transaction.update(receiverRef, { balance: Number(receiver.data().balance || 0) + amount });
      transaction.set(doc(collection(db, 'transactions')), { fromId: uid, toId: target.id, amount, type: 'transfer', actorDiscordId: uid, reason, timestamp: serverTimestamp() });
    });
    event.target.reset();
    showToast(`Transferencia de ${amount} DL enviada`);
  } catch (error) { showToast(`❌ ${error.message}`); }
});

// --- Tienda ---
onSnapshot(collection(db, 'store_items'), (snapshot) => {
  const storeEl = document.getElementById('store-list');
  if (snapshot.empty) {
    storeEl.innerHTML = '<p class="item-meta">No hay productos publicados en la tienda todavía.</p>';
    return;
  }
  storeEl.innerHTML = snapshot.docs.map((itemDoc) => {
    const item = itemDoc.data();
    const safeName = String(item.name || 'Artículo').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    return `<div class="list-item"><div><div class="item-title">${item.name || 'Artículo'}</div><div class="item-meta">${item.description || 'Ítem oficial Dimax'}</div></div><button class="btn btn-primary" onclick="window.buyStoreItem('${itemDoc.id}', '${safeName}', ${Number(item.price || 0)})">${Number(item.price || 0)} DL</button></div>`;
  }).join('');
}, (error) => {
  document.getElementById('store-list').innerHTML = `<p class="item-meta">No se pudo cargar la tienda: ${error.message}</p>`;
});
window.buyStoreItem = async (_itemId, itemName, price) => {
  try {
    await runTransaction(db, async (transaction) => {
      const userRef = doc(db, 'users', uid);
      const userSnapshot = await transaction.get(userRef);
      const user = userSnapshot.data();
      if (Number(user.balance || 0) < price) throw new Error('No te alcanzan los Dialors');
      transaction.update(userRef, { balance: Number(user.balance || 0) - price });
      transaction.set(doc(collection(db, 'transactions')), { fromId: uid, toId: 'DIMAX_STORE', amount: price, type: 'store_purchase', actorDiscordId: uid, reason: `Compra en tienda: ${itemName}`, timestamp: serverTimestamp() });
    });
    showToast(`Compraste: ${itemName}`);
  } catch (error) { showToast(`❌ ${error.message}`); }
};

// --- Tesorería (rango 9 o superior) ---
let executiveCompanies = [];
function checkExecutiveAccess() {
  if (!currentUser) return;
  executiveCompanies = Object.entries(currentUser.companyRoles || {})
    .filter(([, role]) => Number(role?.importance || 0) >= 9)
    .map(([companyId, role]) => ({ companyId, ...role }));
  const navButton = document.getElementById('nav-treasury-btn');
  const select = document.getElementById('treasury-company-select');
  if (!executiveCompanies.length) {
    navButton.classList.add('hidden');
    return;
  }
  navButton.classList.remove('hidden');
  const previous = select.value;
  select.innerHTML = executiveCompanies.map((role) => `<option value="${role.companyId}">${companiesMap[role.companyId]?.name || role.companyId} (${role.roleName || 'Directivo'})</option>`).join('');
  if (executiveCompanies.some((role) => role.companyId === previous)) select.value = previous;
  renderTreasuryInfo();
}
document.getElementById('treasury-company-select').addEventListener('change', renderTreasuryInfo);
function updateCorpTargetVisibility() {
  const isPaying = document.getElementById('corp-action-type').value === 'pay_user';
  const group = document.getElementById('corp-target-group');
  const input = document.getElementById('corp-target-card');
  group.classList.toggle('hidden', !isPaying);
  input.required = isPaying;
  input.disabled = !isPaying;
}
document.getElementById('corp-action-type').addEventListener('change', updateCorpTargetVisibility);
updateCorpTargetVisibility();
function renderTreasuryInfo() {
  const companyId = document.getElementById('treasury-company-select').value;
  const company = companiesMap[companyId];
  if (!company) return;
  const treasury = Number(company.treasuryBalance || 0);
  const loan = Number(company.activeLoan || 0);
  const target = Number(company.initialLoan || loan) * 2;
  document.getElementById('corp-treasury-balance').textContent = `${treasury.toLocaleString('es-MX', { minimumFractionDigits: 2 })} DL`;
  document.getElementById('corp-active-loan').innerHTML = loan > 0
    ? `${loan.toLocaleString('es-MX', { minimumFractionDigits: 2 })} DL <br><span class="loan-goal">(Meta para borrar deuda en bolsa: ${target.toLocaleString('es-MX')} DL)</span>`
    : '<span class="loan-paid">0.00 DL (Préstamo Liquidado ✅)</span>';
}
document.getElementById('form-corp-spend').addEventListener('submit', async (event) => {
  event.preventDefault();
  const companyId = document.getElementById('treasury-company-select').value;
  const action = document.getElementById('corp-action-type').value;
  const amount = Number.parseFloat(document.getElementById('corp-amount').value);
  const reason = document.getElementById('corp-reason').value.trim();
  if (!Number.isFinite(amount) || amount <= 0) return showToast('Ingresa una cantidad válida');
  if (!executiveCompanies.some((company) => company.companyId === companyId)) return showToast('No tienes permiso para esta tesorería');
  try {
    if (action === 'pay_user') {
      const target = await findUserByCard(document.getElementById('corp-target-card').value);
      await runTransaction(db, async (transaction) => {
        const companyRef = doc(db, 'companies', companyId);
        const targetRef = doc(db, 'users', target.id);
        const [companySnapshot, targetSnapshot] = await Promise.all([transaction.get(companyRef), transaction.get(targetRef)]);
        const company = companySnapshot.data();
        if (Number(company.treasuryBalance || 0) < amount) throw new Error('Fondos insuficientes en la empresa');
        const loan = Number(company.activeLoan || 0);
        const updatedLoan = loan > 0 ? loan + amount : 0;
        transaction.update(companyRef, { treasuryBalance: Number(company.treasuryBalance || 0) - amount, activeLoan: updatedLoan });
        transaction.update(targetRef, { balance: Number(targetSnapshot.data().balance || 0) + amount });
        transaction.set(doc(collection(db, 'transactions')), { fromId: companyId, toId: target.id, amount, type: 'company_spend', actorDiscordId: uid, reason: loan > 0 ? `${reason} [Deuda subió a ${updatedLoan} DL]` : reason, timestamp: serverTimestamp() });
      });
    } else {
      await runTransaction(db, async (transaction) => {
        const companyRef = doc(db, 'companies', companyId);
        const snapshot = await transaction.get(companyRef);
        const company = snapshot.data();
        if (Number(company.treasuryBalance || 0) < amount) throw new Error('Fondos insuficientes en tesorería');
        const newLoan = Math.max(0, Number(company.activeLoan || 0) - amount);
        transaction.update(companyRef, { treasuryBalance: Number(company.treasuryBalance || 0) - amount, activeLoan: newLoan, ...(newLoan === 0 ? { initialLoan: 0 } : {}) });
        transaction.set(doc(collection(db, 'transactions')), { fromId: companyId, toId: 'DIMAX_MATRIZ', amount, type: 'loan_repayment', actorDiscordId: uid, reason, timestamp: serverTimestamp() });
      });
    }
    event.target.reset();
    updateCorpTargetVisibility();
    showToast('Operación corporativa registrada');
  } catch (error) { showToast(`❌ ${error.message}`); }
});
