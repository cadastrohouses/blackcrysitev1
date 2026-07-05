// ============================================================
// app.js — HOUSE BLACK CRY (v3)
// ============================================================
// Ponto de entrada. Só roda após o DOM estar pronto. Init do
// Firebase com timeout de segurança (ver firebase.js) — nunca
// fica em loading infinito.
//
// Sistema de avatares: NÃO há upload de imagem em nenhum lugar
// do app. O usuário escolhe um avatar de uma lista fixa (ver
// AVATARS abaixo) e apenas o id ("avatar1", "avatar2"...) é
// salvo no Firestore, em users/{uid}.avatar.
//
// Sistema de XP:
//   +5   XP  por mensagem de texto no chat
//   +15  XP  por check-in diário de humor (1x por dia)
// ============================================================

import {
  initFirebase,
  collection,
  doc,
  setDoc,
  updateDoc,
  getDoc,
  addDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  serverTimestamp,
  increment
} from "./firebase.js";

const XP_MESSAGE = 5;
const XP_CHECKIN = 15;

// Limites de XP para cada rank
const RANKS = [
  { rank: "E", min: 0 },
  { rank: "D", min: 50 },
  { rank: "C", min: 150 },
  { rank: "B", min: 300 },
  { rank: "A", min: 500 },
  { rank: "S", min: 800 }
];

// ------------------------------------------------------------
// LISTA DE AVATARES PRONTOS (estilo anime/RPG)
// Nada de upload: são imagens geradas por seed fixo, o usuário
// só escolhe uma entre estas opções. O que é salvo no Firestore
// é sempre o "id" (ex: "avatar1"), nunca uma URL de arquivo do
// usuário.
// ------------------------------------------------------------
const AVATARS = [
  { id: "avatar1", seed: "Aria" },
  { id: "avatar2", seed: "Kaito" },
  { id: "avatar3", seed: "Luna" },
  { id: "avatar4", seed: "Ryo" },
  { id: "avatar5", seed: "Sakura" },
  { id: "avatar6", seed: "Hiro" },
  { id: "avatar7", seed: "Nyx" },
  { id: "avatar8", seed: "Zenith" },
  { id: "avatar9", seed: "Mika" },
  { id: "avatar10", seed: "Kuro" },
  { id: "avatar11", seed: "Yuki" },
  { id: "avatar12", seed: "Raiden" },
  { id: "avatar13", seed: "Suzu" },
  { id: "avatar14", seed: "Akira" },
  { id: "avatar15", seed: "Rin" },
  { id: "avatar16", seed: "Void" }
];
const DEFAULT_AVATAR_ID = AVATARS[0].id;

function avatarUrlFromId(avatarId) {
  const found = AVATARS.find((a) => a.id === avatarId);
  const seed = found ? found.seed : AVATARS[0].seed;
  return `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(seed)}&backgroundType=gradientLinear`;
}

document.addEventListener("DOMContentLoaded", () => {
  main().catch((err) => {
    console.error("Erro fatal não tratado:", err);
    showError("Erro inesperado ao iniciar o app: " + err.message);
  });
});

async function main() {
  const loadingScreen = document.getElementById("loading-screen");
  const errorScreen = document.getElementById("error-screen");
  const nicknameScreen = document.getElementById("nickname-screen");
  const appEl = document.getElementById("app");
  const retryBtn = document.getElementById("retry-btn");
  const nicknameForm = document.getElementById("form-nickname");
  const nicknameFeedback = document.getElementById("nickname-feedback");

  retryBtn.addEventListener("click", () => window.location.reload());

  // Monta o seletor de avatares da tela de criação de personagem
  let selectedNickAvatar = DEFAULT_AVATAR_ID;
  const nickAvatarGrid = document.getElementById("nick-avatar-grid");
  renderAvatarGrid(nickAvatarGrid, selectedNickAvatar, (id) => {
    selectedNickAvatar = id;
  });

  let ctx;
  try {
    ctx = await initFirebase();
  } catch (err) {
    console.error("Falha ao iniciar Firebase:", err);
    loadingScreen.classList.add("hidden");
    showError(err.message || "Não foi possível conectar ao Firebase.");
    return;
  }

  const { db, user } = ctx;
  const uid = user.uid;
  const userRef = doc(db, "users", uid);

  loadingScreen.classList.add("hidden");
  errorScreen.classList.add("hidden");

  // Verifica se já existe apelido salvo (visita anterior neste navegador).
  let existingData = null;
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) existingData = snap.data();
  } catch (err) {
    console.error("Erro ao verificar perfil existente:", err);
    // mesmo se falhar, não trava: segue para a tela de criação de personagem
  }

  if (existingData && existingData.apelido) {
    enterApp();
  } else {
    nicknameScreen.classList.remove("hidden");
  }

  nicknameForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const submitBtn = nicknameForm.querySelector("button[type=submit]");
    const nick = document.getElementById("nick-input").value.trim();
    const bio = document.getElementById("nick-bio").value.trim();
    if (!nick) return;

    setBtnLoading(submitBtn, true);
    nicknameFeedback.textContent = "";
    nicknameFeedback.className = "feedback";

    try {
      await setDoc(userRef, {
        apelido: nick,
        bio: bio || existingData?.bio || "",
        avatar: selectedNickAvatar,
        xp: existingData?.xp || 0,
        rank: existingData?.rank || "E",
        emocional: existingData?.emocional || "calmo",
        lastCheckinDate: existingData?.lastCheckinDate || ""
      }, { merge: true });

      nicknameScreen.classList.add("hidden");
      enterApp();
    } catch (err) {
      console.error("Erro ao entrar na House:", err);
      nicknameFeedback.textContent = "❌ Erro ao salvar: " + err.message;
      nicknameFeedback.classList.add("err");
    } finally {
      setBtnLoading(submitBtn, false);
    }
  });

  function enterApp() {
    appEl.classList.remove("hidden");
    setupTabs();
    setupPerfil(db, uid);
    setupChat(db, uid);
    setupRanking(db);
  }
}

function showError(msg) {
  const errorScreen = document.getElementById("error-screen");
  document.getElementById("error-text").textContent = msg;
  document.getElementById("loading-screen").classList.add("hidden");
  errorScreen.classList.remove("hidden");
}

// ============================================================
// AVATAR GRID (seletor reutilizável, sem nenhum input de arquivo)
// ============================================================
function renderAvatarGrid(container, selectedId, onSelect) {
  container.innerHTML = "";
  AVATARS.forEach((avatar) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "avatar-option" + (avatar.id === selectedId ? " selected" : "");
    btn.dataset.avatarId = avatar.id;
    btn.innerHTML = `<img src="${avatarUrlFromId(avatar.id)}" alt="Avatar ${avatar.id}" />`;
    btn.addEventListener("click", () => {
      container.querySelectorAll(".avatar-option").forEach((b) => b.classList.remove("selected"));
      btn.classList.add("selected");
      onSelect(avatar.id);
    });
    container.appendChild(btn);
  });
}

// ============================================================
// TABS
// ============================================================
function setupTabs() {
  const buttons = document.querySelectorAll(".tab-btn");
  buttons.forEach((btn) => {
    btn.addEventListener("click", () => {
      buttons.forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-content").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
    });
  });
}

// ============================================================
// PERFIL (dados, avatar, XP/rank, check-in diário)
// ============================================================
function setupPerfil(db, uid) {
  const userRef = doc(db, "users", uid);
  const form = document.getElementById("form-perfil");
  const feedback = document.getElementById("perfil-feedback");
  const submitBtn = form.querySelector("button[type=submit]");
  const moodButtons = document.querySelectorAll(".mood-btn");
  const checkinFeedback = document.getElementById("checkin-feedback");
  const editAvatarGrid = document.getElementById("p-edit-avatar-grid");

  let currentData = {};
  let selectedEditAvatar = DEFAULT_AVATAR_ID;
  let avatarGridInitialized = false;

  onSnapshot(userRef, (snap) => {
    if (!snap.exists()) return;
    const d = snap.data();
    currentData = d;

    setText("p-nome", d.apelido || "—");
    setText("p-bio-display", d.bio || "Nenhuma bio ainda.");
    setText("p-xp", d.xp ?? 0);

    const avatarId = d.avatar || DEFAULT_AVATAR_ID;
    document.getElementById("p-avatar").src = avatarUrlFromId(avatarId);

    updateRankUI(d.xp || 0);

    if (document.activeElement.id !== "p-edit-apelido") {
      document.getElementById("p-edit-apelido").value = d.apelido || "";
    }
    if (document.activeElement.id !== "p-edit-bio") {
      document.getElementById("p-edit-bio").value = d.bio || "";
    }

    // Só reconstrói o grid de avatar na primeira carga, pra não
    // atrapalhar o usuário enquanto ele está escolhendo outro.
    if (!avatarGridInitialized) {
      selectedEditAvatar = avatarId;
      renderAvatarGrid(editAvatarGrid, selectedEditAvatar, (id) => {
        selectedEditAvatar = id;
      });
      avatarGridInitialized = true;
    }

    updateMoodUI(d.emocional, d.lastCheckinDate);
  }, (err) => {
    console.error("Erro ao ouvir perfil:", err);
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    setBtnLoading(submitBtn, true);
    feedback.textContent = "";
    feedback.className = "feedback";

    try {
      await updateDoc(userRef, {
        apelido: val("p-edit-apelido"),
        bio: val("p-edit-bio"),
        avatar: selectedEditAvatar
      });
      feedback.textContent = "✅ Perfil atualizado!";
      feedback.classList.add("ok");
    } catch (err) {
      console.error("Erro ao atualizar perfil:", err);
      feedback.textContent = "❌ Erro ao atualizar: " + err.message;
      feedback.classList.add("err");
    } finally {
      setBtnLoading(submitBtn, false);
    }
  });

  // Check-in diário de humor
  moodButtons.forEach((btn) => {
    btn.addEventListener("click", async () => {
      const today = todayString();
      if (currentData.lastCheckinDate === today) return;

      moodButtons.forEach((b) => (b.disabled = true));
      checkinFeedback.textContent = "";
      checkinFeedback.className = "feedback";

      try {
        await updateDoc(userRef, {
          emocional: btn.dataset.mood,
          lastCheckinDate: today,
          xp: increment(XP_CHECKIN)
        });
        checkinFeedback.textContent = `✅ Check-in feito! +${XP_CHECKIN} XP`;
        checkinFeedback.classList.add("ok");
      } catch (err) {
        console.error("Erro no check-in:", err);
        checkinFeedback.textContent = "❌ Erro ao registrar: " + err.message;
        checkinFeedback.classList.add("err");
        moodButtons.forEach((b) => (b.disabled = false));
      }
    });
  });

  function updateMoodUI(currentMood, lastCheckinDate) {
    const today = todayString();
    const alreadyDone = lastCheckinDate === today;

    moodButtons.forEach((b) => {
      b.classList.toggle("selected", b.dataset.mood === currentMood);
      b.disabled = alreadyDone;
    });

    if (alreadyDone) {
      checkinFeedback.textContent = "Você já fez check-in hoje. Volte amanhã!";
      checkinFeedback.className = "feedback info";
    } else if (checkinFeedback.classList.contains("info")) {
      checkinFeedback.textContent = "";
      checkinFeedback.className = "feedback";
    }
  }
}

// ============================================================
// CHAT GLOBAL (somente texto, com XP)
// ============================================================
function setupChat(db, uid) {
  const messagesEl = document.getElementById("chat-messages");
  const form = document.getElementById("form-chat");
  const input = document.getElementById("chat-input");
  const feedback = document.getElementById("chat-feedback");
  const userRef = doc(db, "users", uid);

  const q = query(collection(db, "messages"), orderBy("timestamp", "asc"), limit(150));

  onSnapshot(q, (snap) => {
    messagesEl.innerHTML = "";
    snap.forEach((docSnap) => {
      const m = docSnap.data();
      const item = document.createElement("div");
      item.className = "chat-msg";

      item.innerHTML = `
        <img class="avatar" src="${avatarUrlFromId(m.avatar)}" alt="avatar" />
        <div class="msg-body">
          <span class="msg-name">${escapeHTML(m.nome || "Anônimo")}</span>
          <span class="msg-text">${escapeHTML(m.text || "")}</span>
        </div>
      `;
      messagesEl.appendChild(item);
    });
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }, (err) => {
    console.error("Erro ao ouvir chat:", err);
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;

    const submitBtn = form.querySelector("button[type=submit]");
    input.disabled = true;
    submitBtn.disabled = true;
    feedback.textContent = "Enviando...";
    feedback.className = "feedback info";

    try {
      const userSnap = await getDoc(userRef);
      const userData = userSnap.exists() ? userSnap.data() : {};

      await addDoc(collection(db, "messages"), {
        userId: uid,
        nome: userData.apelido || "Anônimo",
        avatar: userData.avatar || DEFAULT_AVATAR_ID,
        text,
        timestamp: serverTimestamp()
      });

      await updateDoc(userRef, { xp: increment(XP_MESSAGE) });

      input.value = "";
      feedback.textContent = `✅ Enviado! +${XP_MESSAGE} XP`;
      feedback.classList.remove("err");
      feedback.classList.add("ok");
    } catch (err) {
      console.error("Erro ao enviar mensagem:", err);
      feedback.textContent = "❌ Erro ao enviar: " + err.message;
      feedback.classList.remove("ok");
      feedback.classList.add("err");
    } finally {
      input.disabled = false;
      submitBtn.disabled = false;
      input.focus();
    }
  });
}

// ============================================================
// RANKING (leaderboard global por XP)
// ============================================================
function setupRanking(db) {
  const listEl = document.getElementById("ranking-list");
  const feedback = document.getElementById("ranking-feedback");

  const q = query(collection(db, "users"), orderBy("xp", "desc"), limit(50));

  onSnapshot(q, (snap) => {
    listEl.innerHTML = "";

    if (snap.empty) {
      listEl.innerHTML = `<p class="ranking-empty">Ninguém na House ainda. Seja o primeiro a ganhar XP!</p>`;
      return;
    }

    let position = 0;
    snap.forEach((docSnap) => {
      position += 1;
      const d = docSnap.data();
      const row = document.createElement("div");
      row.className = "rank-row" + (position <= 3 ? ` top-${position}` : "");

      const { rank } = getRankInfo(d.xp || 0);

      row.innerHTML = `
        <span class="rank-pos">#${position}</span>
        <img class="avatar" src="${avatarUrlFromId(d.avatar)}" alt="avatar" />
        <div class="rank-info">
          <div class="rank-name">${escapeHTML(d.apelido || "Anônimo")}</div>
          <div class="rank-xp">${d.xp ?? 0} XP</div>
        </div>
        <span class="rank-badge rank-${rank}">${rank}</span>
      `;
      listEl.appendChild(row);
    });
  }, (err) => {
    console.error("Erro ao ouvir ranking:", err);
    feedback.textContent = "❌ Erro ao carregar ranking: " + err.message;
    feedback.classList.add("err");
  });
}

// ============================================================
// RANK / XP HELPERS
// ============================================================
function getRankInfo(xp) {
  let current = RANKS[0];
  let next = RANKS[1] || null;

  for (let i = 0; i < RANKS.length; i++) {
    if (xp >= RANKS[i].min) {
      current = RANKS[i];
      next = RANKS[i + 1] || null;
    }
  }

  return { rank: current.rank, currentMin: current.min, nextMin: next ? next.min : null };
}

function updateRankUI(xp) {
  const { rank, currentMin, nextMin } = getRankInfo(xp);
  const badge = document.getElementById("p-rank-badge");
  badge.textContent = rank;
  badge.className = "rank-badge rank-" + rank;

  const bar = document.getElementById("p-xp-bar");
  const nextLabel = document.getElementById("p-xp-next");

  if (nextMin === null) {
    bar.style.width = "100%";
    nextLabel.textContent = "rank máximo atingido!";
  } else {
    const progress = ((xp - currentMin) / (nextMin - currentMin)) * 100;
    bar.style.width = Math.max(4, Math.min(100, progress)) + "%";
    nextLabel.textContent = `faltam ${nextMin - xp} XP para o próximo rank`;
  }
}

// ============================================================
// HELPERS GERAIS
// ============================================================
function val(id) {
  return document.getElementById(id).value.trim();
}
function setText(id, text) {
  document.getElementById(id).textContent = text;
}
function setBtnLoading(btn, loading) {
  const label = btn.querySelector(".btn-label");
  const spinner = btn.querySelector(".btn-spinner");
  btn.disabled = loading;
  if (spinner) spinner.classList.toggle("hidden", !loading);
  if (label) label.style.opacity = loading ? "0.6" : "1";
}
function escapeHTML(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}
function todayString() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}
