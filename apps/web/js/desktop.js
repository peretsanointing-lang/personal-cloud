// Bureau Personal Cloud : démarrage, session, dock, spotlight,
// liaison live (santé + flux SSE) et notifications.

import { CloudApi, esc } from "./api.js";
import { loadPrefs, savePrefs } from "./store.mjs";
import { WindowManager } from "./wm.js";
import { APPS, getApp } from "./apps.js";

const api = new CloudApi();
const net = { online: false, stream: "down" };
let prefs = loadPrefs(localStorage);
let booted = false;

const $ = (sel) => document.querySelector(sel);
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

function applyPrefs() {
  document.body.dataset.wall = prefs.wall;
  document.body.dataset.theme = prefs.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", prefs.theme === "dark" ? "#0a1128" : "#e9e2d2");
}

function setPrefs(patch) {
  prefs = { ...prefs, ...patch };
  applyPrefs();
  savePrefs(localStorage, prefs, () => {
    toast("warn", "Préférences non sauvegardées", "Le stockage local refuse l'écriture : le choix ne survivra pas au rechargement.");
  });
}

// ---------- Notifications ----------
function toast(kind, title, detail) {
  const box = $("#toasts");
  if (!box) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.dataset.kind = kind;
  el.innerHTML = `<b>${esc(title)}</b>` + (detail ? `<span>${esc(detail)}</span>` : "");
  box.appendChild(el);
  while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => el.remove(), kind === "err" ? 8000 : 4500);
}

// ---------- Horloges ----------
function tickClocks() {
  const now = new Date();
  const hhmm = now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const clock = $("#menu-clock");
  if (clock) {
    clock.textContent = hhmm;
    clock.title = now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  }
  const lockTime = $("#lock-time");
  if (lockTime) lockTime.textContent = hhmm;
  const lockDate = $("#lock-date");
  if (lockDate) {
    lockDate.textContent = now.toLocaleDateString("fr-FR", {
      weekday: "long", day: "numeric", month: "long", year: "numeric",
    });
  }
}

// ---------- Liaison serveur ----------
function paintNet() {
  const pill = $("#net-pill");
  const label = $("#net-label");
  const note = $("#session-note");
  const stream = $("#stat-stream");
  if (!pill) return;
  if (net.online && net.stream === "open") {
    pill.dataset.state = "live";
    label.textContent = "En direct";
    if (note) note.textContent = "Connecté au plan de contrôle. Chaque action est réelle et persistée.";
    if (stream) stream.textContent = "live";
  } else if (net.online) {
    pill.dataset.state = "demo";
    label.textContent = "Sans flux";
    if (note) note.textContent = "Serveur joint, flux temps réel en cours de reconnexion…";
    if (stream) stream.textContent = "…";
  } else {
    pill.dataset.state = "down";
    label.textContent = "Hors ligne";
    if (note) note.textContent = "Serveur injoignable : les apps affichent une démo étiquetée en attendant.";
    if (stream) stream.textContent = "coupé";
  }
}

async function refreshStats() {
  try {
    const [ws, nodes] = await Promise.all([api.workspaces(), api.nodes()]);
    const wEl = $("#stat-ws");
    const nEl = $("#stat-nodes");
    if (wEl) wEl.textContent = ws.length;
    if (nEl) nEl.textContent = nodes.filter((n) => n.status === "ONLINE").length + "/" + nodes.length;
  } catch {
    /* la pastille porte déjà l'état */
  }
}

async function connect(options = {}) {
  const was = net.online;
  try {
    await api.health();
    await api.ensureAuth();
    await api.connectStream((state) => {
      net.stream = state;
      paintNet();
    });
    net.online = true;
  } catch {
    net.online = false;
    net.stream = "down";
    api.closeStream();
  }
  paintNet();
  if (net.online) refreshStats();
  if (!options.silent && net.online !== was) {
    if (net.online) toast("ok", "Serveur rejoint", "Données réelles, flux temps réel actif.");
    else toast("err", "Serveur injoignable", "Mode démo étiqueté en attendant.");
  }
  return net.online;
}

// Événements majeurs → notifications discrètes.
api.on("workspace.started", (ev) => toast("ok", "Espace démarré", ev.workspace_id));
api.on("workspace.stopped", (ev) => toast("warn", "Espace arrêté", ev.workspace_id));
api.on("workspace.created", () => refreshStats());
api.on("snapshot.created", (ev) => toast("ok", "Cliché créé", ev.workspace_id));
api.on("node.connected", () => {
  toast("ok", "Nœud connecté", "");
  refreshStats();
});
api.on("node.disconnected", () => toast("warn", "Nœud déconnecté", ""));
api.on("process.exited", (ev) => {
  try {
    const p = ev.payload ? JSON.parse(ev.payload) : null;
    if (p && p.exit_code !== 0 && p.exit_code != null) {
      toast("err", "Processus en échec", (p.process_id || "") + " exit " + p.exit_code);
    }
  } catch {
    /* charge ignorée */
  }
});

// ---------- Fenêtres et contexte d'apps ----------
const wm = new WindowManager($("#windows"), {
  onFocus: (appId) => {
    const app = getApp(appId);
    $("#menu-app").textContent = app ? app.title : "Bureau";
  },
  onChange: paintDock,
});

function makeCtx(appId, w) {
  const closers = [];
  w.onClose = () => {
    for (const fn of closers) {
      try {
        fn();
      } catch {
        /* fermeture */
      }
    }
  };
  return {
    api,
    toast,
    online: () => net.online,
    streamState: () => net.stream,
    prefs: () => ({ ...prefs }),
    setPrefs,
    reconnect: () => connect(),
    lock,
    setBadge: (mode, label) => wm.setBadge(appId, mode, label),
    onClose: (fn) => closers.push(fn),
    close: () => wm.close(appId),
  };
}

function openApp(appId) {
  const app = getApp(appId);
  if (!app) return;
  if (wm.isOpen(appId)) {
    wm.open(appId);
    return;
  }
  const w = wm.create(appId, app.title, app.size);
  w.body.innerHTML = `<div class="app"><p class="empty">Chargement…</p></div>`;
  Promise.resolve()
    .then(() => app.render(w.body, makeCtx(appId, w)))
    .catch((err) => {
      console.error(appId, err);
      w.body.innerHTML = `<div class="app"><div class="error-box">Ouverture impossible : ${esc(err.message || err)}</div></div>`;
    });
}

// ---------- Dock et icônes ----------
const DOCK_APPS = ["files", "terminal", "workspaces", "processes", "monitor", "settings"];

function paintDock() {
  const dock = $("#dock");
  dock.innerHTML = "";
  for (const id of DOCK_APPS) {
    const app = getApp(id);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "dock-btn" + (wm.isOpen(id) ? " open" : "");
    b.title = app.title;
    b.setAttribute("aria-label", "Ouvrir " + app.title);
    b.innerHTML = app.icon + `<span class="dlab">${esc(app.title)}</span><span class="pip" aria-hidden="true"></span>`;
    b.addEventListener("click", () => openApp(id));
    dock.appendChild(b);
  }
}

function paintIcons() {
  const box = $("#icons");
  box.innerHTML = "";
  for (const app of APPS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "dicon";
    b.addEventListener("dblclick", () => openApp(app.id));
    b.addEventListener("click", () => openApp(app.id));
    b.innerHTML = app.icon + `<span>${esc(app.title)}</span>`;
    box.appendChild(b);
  }
}

// ---------- Spotlight ----------
const ACTIONS = [
  { label: "Nouvel espace de travail", hint: "action", run: () => openApp("workspaces") },
  { label: "Ouvrir un terminal distant", hint: "action", run: () => openApp("terminal") },
  { label: "Voir le journal live", hint: "action", run: () => openApp("monitor") },
  { label: "Basculer le thème", hint: "action", run: () => setPrefs({ theme: prefs.theme === "dark" ? "light" : "dark" }) },
  { label: "Reconnecter le serveur", hint: "action", run: () => connect() },
  { label: "Verrouiller la session", hint: "action", run: () => lock() },
];

let spotSel = 0;

function spotEntries(q) {
  const query = q.trim().toLowerCase();
  const apps = APPS.map((a) => ({ label: a.title, hint: "application", run: () => openApp(a.id) }));
  const all = [...apps, ...ACTIONS];
  if (!query) return all;
  return all.filter((e) => e.label.toLowerCase().includes(query));
}

function openSpotlight() {
  $("#spotlight").hidden = false;
  const input = $("#spot-input");
  input.value = "";
  paintSpot("");
  setTimeout(() => input.focus(), 0);
}

function closeSpotlight() {
  $("#spotlight").hidden = true;
}

function paintSpot(q) {
  const entries = spotEntries(q);
  spotSel = Math.min(spotSel, Math.max(0, entries.length - 1));
  const list = $("#spot-list");
  list.innerHTML = entries.length
    ? entries.map((e, i) =>
      `<li data-i="${i}" class="${i === spotSel ? "sel" : ""}" role="option">${esc(e.label)}<small>${esc(e.hint)}</small></li>`
    ).join("")
    : `<li><small>Aucun résultat.</small></li>`;
  list.querySelectorAll("li[data-i]").forEach((li) =>
    li.addEventListener("click", () => {
      closeSpotlight();
      entries[Number(li.dataset.i)].run();
    }));
  return entries;
}

// ---------- Verrouillage ----------
function lock() {
  $("#lock").hidden = false;
  $("#lock-hint").textContent = net.online
    ? "Vos espaces continuent de tourner sur le serveur pendant votre absence."
    : "Hors ligne : vos espaces vous attendent sur le serveur.";
  $("#lock-enter").focus();
}

function unlock() {
  $("#lock").hidden = true;
  if (!booted) {
    booted = true;
    openApp("workspaces");
    toast("ok", "Bienvenue sur votre cloud", net.online
      ? "État réel du serveur, flux live actif."
      : "Serveur injoignable : exploration en démo étiquetée.");
  }
}

// ---------- Démarrage ----------
function bootStep(pct, label) {
  $("#boot-fill").style.width = pct + "%";
  $("#boot-status").textContent = label;
}

async function boot() {
  applyPrefs();
  tickClocks();
  setInterval(tickClocks, 1000);
  paintNet();
  paintDock();
  paintIcons();

  const wait = reducedMotion ? 0 : 350;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  bootStep(25, "Connexion au plan de contrôle…");
  await sleep(wait);
  const online = await connect({ silent: true });
  bootStep(65, online ? "Session web-desktop authentifiée…" : "Serveur injoignable — préparation du mode démo…");
  await sleep(wait);
  bootStep(100, online ? "Flux temps réel actif." : "Bureau prêt en mode démo.");
  await sleep(reducedMotion ? 0 : 250);

  $("#boot").remove();
  $("#desktop").hidden = false;
  lock();
  paintNet();
  setInterval(() => connect({ silent: true }), 15000);

  // Câblage global.
  $("#lock-enter").addEventListener("click", unlock);
  $("#lock").addEventListener("keydown", (e) => {
    if (e.key === "Enter") unlock();
  });
  $("#menu-lock").addEventListener("click", lock);
  $("#menu-search").addEventListener("click", openSpotlight);
  $("#net-pill").addEventListener("click", () => connect());
  const logoMenu = $("#logo-menu");
  $("#menu-logo").addEventListener("click", (e) => {
    e.stopPropagation();
    logoMenu.hidden = !logoMenu.hidden;
  });
  document.addEventListener("click", () => {
    logoMenu.hidden = true;
  });
  logoMenu.querySelectorAll("button").forEach((b) =>
    b.addEventListener("click", () => {
      const act = b.dataset.act;
      if (act === "about") openApp("about");
      else if (act === "settings") openApp("settings");
      else if (act === "lock") lock();
    }));
  $("#spot-input").addEventListener("input", (e) => {
    spotSel = 0;
    paintSpot(e.target.value);
  });
  $("#spot-input").addEventListener("keydown", (e) => {
    const entries = spotEntries(e.target.value);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      spotSel = Math.min(entries.length - 1, spotSel + 1);
      paintSpot(e.target.value);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      spotSel = Math.max(0, spotSel - 1);
      paintSpot(e.target.value);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = entries[spotSel];
      closeSpotlight();
      pick?.run();
    }
  });
  $("#spotlight").addEventListener("click", (e) => {
    if (e.target.id === "spotlight") closeSpotlight();
  });
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if ($("#lock").hidden) {
        if ($("#spotlight").hidden) openSpotlight();
        else closeSpotlight();
      }
    } else if (e.key === "Escape" && !$("#spotlight").hidden) {
      closeSpotlight();
    }
  });
}

boot().catch((err) => {
  console.error(err);
  const status = $("#boot-status");
  if (status) status.textContent = "Échec du démarrage : " + (err.message || err);
});

