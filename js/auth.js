// js/auth.js
import { db } from './firebase-config.js';
import { doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const CLIENT_ID = "1577206566220861522";
const REDIRECT_URI = window.location.origin + window.location.pathname;

// --- 1. CONTROL DE TEMA CLARO / OSCURO ---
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

// --- 2. UTILIDADES (Hash de PIN y Generador de Tarjeta 16 dígitos) ---
async function hashPin(pin) {
  const encoder = new TextEncoder();
  const data = encoder.encode(pin + "_DIMAX_SALT");
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function generateCardNumber() {
  // Prefijo 4372 como en tu concepto original de Bancor
  let nums = "4372";
  for (let i = 0; i < 12; i++) {
    nums += Math.floor(Math.random() * 10);
  }
  return nums.replace(/(.{4})/g, '$1 ').trim();
}

// --- 3. FLUJO DE DISCORD OAUTH2 ---
const statusEl = document.getElementById('auth-status');
const stepDiscord = document.getElementById('step-discord');
const stepRegister = document.getElementById('step-register');
const stepPinLogin = document.getElementById('step-pin-login');

let discordProfile = null;
let existingUserDoc = null;

document.getElementById('btn-discord-login').addEventListener('click', () => {
  const authUrl = `https://discord.com/api/oauth2/authorize?client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&response_type=code&scope=identify`;
  window.location.href = authUrl;
});

async function handleDiscordCallback() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  if (!code) return;

  // Limpia la URL para que no quede el ?code= visible
  window.history.replaceState({}, document.title, window.location.pathname);
  statusEl.textContent = "Verificando identidad con Discord...";
  stepDiscord.classList.add('hidden');

  try {
    const res = await fetch('/api/discord-auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, redirectUri: REDIRECT_URI })
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Error al validar Discord");

    discordProfile = data;
    const userRef = doc(db, "users", discordProfile.id);
    const snap = await getDoc(userRef);

    statusEl.textContent = "";
    if (snap.exists()) {
      existingUserDoc = snap.data();
      document.getElementById('returning-user-tag').textContent = `Bienvenido, ${existingUserDoc.displayName}`;
      stepPinLogin.classList.remove('hidden');
    } else {
      document.getElementById('discord-user-tag').textContent = `Discord: @${discordProfile.username}`;
      document.getElementById('reg-name').value = discordProfile.username;
      stepRegister.classList.remove('hidden');
    }
  } catch (err) {
    statusEl.textContent = "❌ " + err.message;
    stepDiscord.classList.remove('hidden');
  }
}

// Registro de Nueva Tarjeta en Firestore
stepRegister.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!discordProfile) return;

  const displayName = document.getElementById('reg-name').value.trim();
  const pin = document.getElementById('reg-pin').value.trim();
  statusEl.textContent = "Generando tu tarjeta en Dimax...";

  try {
    const pinHash = await hashPin(pin);
    const cardNumber = generateCardNumber();

    const newUser = {
      discordId: discordProfile.id,
      discordUsername: discordProfile.username,
      avatar: discordProfile.avatar,
      displayName,
      pinHash,
      cardNumber,
      balance: 0, // Inicia en 0 Dialors hasta recibir depósitos o pagos
      systemRole: "user", // user | mod | owner
      companyRoles: {}, // { companyId: { roleName, importance } }
      portfolio: {}, // { companyId: sharesCount }
      createdAt: serverTimestamp()
    };

    await setDoc(doc(db, "users", discordProfile.id), newUser);
    sessionStorage.setItem('bancor_uid', discordProfile.id);
    window.location.href = 'dashboard.html';
  } catch (err) {
    statusEl.textContent = "❌ Error al crear cuenta: " + err.message;
  }
});

// Login de Usuario Existente con PIN
stepPinLogin.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!discordProfile || !existingUserDoc) return;

  const pin = document.getElementById('login-pin').value.trim();
  const inputHash = await hashPin(pin);

  if (inputHash === existingUserDoc.pinHash) {
    sessionStorage.setItem('bancor_uid', discordProfile.id);
    window.location.href = 'dashboard.html';
  } else {
    statusEl.textContent = "❌ PIN incorrecto. Intenta de nuevo.";
  }
});

handleDiscordCallback();
