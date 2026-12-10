// Applications du bureau. Chaque app parle au vrai plan de
// contrôle ; quand le serveur est injoignable, elle bascule sur un
// jeu de démonstration clairement étiqueté "démo".

import { esc, fmtBytes, fmtTime, fmtClock } from "./api.js";
import { TermView } from "./term.js";

const svg = (inner) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

export const ICONS = {
  files: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  file: svg('<path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M14 2v6h6"/>'),
  terminal: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M12 15h5"/>'),
  workspaces: svg('<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="10" width="8" height="11" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/>'),
  processes: svg('<path d="M4 17V7M10 17V4M16 17v-8M22 17V9"/>'),
  monitor: svg('<path d="M3 12h4l2-6 4 12 2-6h6"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 2h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 22h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z"/>'),
  about: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.1"/>'),
  snap: svg('<path d="M6 3h9l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M9 13a3 3 0 1 0 6 0 3 3 0 0 0-6 0z"/>'),
};

// Jeu de démonstration hors-ligne : mêmes formes que l'API, valeurs
// fictives, toujours étiqueté comme tel dans l'interface.
export const DEMO = {
  workspaces: [
    { id: "ws-demo-1", name: "Atelier", status: "RUNNING", node_id: "node-demo", resources: {}, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
    { id: "ws-demo-2", name: "Archives", status: "STOPPED", node_id: "", resources: {}, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
  ],
  files: {
    "": [
      { path: "documents", name: "documents", is_dir: true, size: 0, mod_time: new Date().toISOString() },
      { path: "projets", name: "projets", is_dir: true, size: 0, mod_time: new Date().toISOString() },
      { path: "lisez-moi.txt", name: "lisez-moi.txt", is_dir: false, size: 214, mod_time: new Date().toISOString() },
    ],
    documents: [
      { path: "documents/notes.txt", name: "notes.txt", is_dir: false, size: 96, mod_time: new Date().toISOString() },
    ],
    projets: [
      { path: "projets/demo", name: "demo", is_dir: true, size: 0, mod_time: new Date().toISOString() },
    ],
  },
  fileText: "Ceci est un aperçu de démonstration.\nConnectez le serveur pour lire vos vrais fichiers.\n",
  processes: [
    { id: "exec-demo-1", workspace_id: "ws-demo-1", command: "serveur-web", state: "RUNNING", pid: 412, started_at: new Date().toISOString() },
    { id: "exec-demo-2", workspace_id: "ws-demo-1", command: "sauvegarde", state: "EXITED", pid: 388, exit_code: 0, started_at: new Date().toISOString() },
  ],
  snapshots: [
    { id: "snap-demo-1", workspace_id: "ws-demo-1", volume_id: "vol-demo", name: "avant-migration", size_bytes: 2147483648, created_at: new Date().toISOString() },
  ],
  nodes: [
    { id: "node-demo", name: "maison-01", status: "ONLINE", cpu: 8, memory_mb: 32768, disk_gb: 512, gpus: 1, allocated: {}, last_heartbeat: new Date().toISOString(), created_at: new Date().toISOString() },
  ],
};

function isNetErr(err) {
  return err instanceof TypeError;
}

function errBox(err) {
  return `<div class="error-box">Opération impossible : ${esc(err.message || err)}</div>`;
}

function statusPill(s) {
  return `<span class="status ${esc(s)}">${esc(s)}</span>`;
}

function wsOptions(list, current) {
  return list.map((w) =>
    `<option value="${esc(w.id)}"${w.id === current ? " selected" : ""}>${esc(w.name)} — ${esc(w.status)}</option>`
  ).join("");
}

// ---------- Fichiers : navigation, lecture, édition, CRUD réel ----------
async function renderFiles(body, ctx) {
  const state = { ws: "", path: "", list: [], demo: false, editing: null };

  async function loadWorkspaces() {
    if (!ctx.online()) {
      state.demo = true;
      return DEMO.workspaces;
    }
    try {
      state.demo = false;
      return await ctx.api.workspaces();
    } catch (err) {
      if (!isNetErr(err)) throw err;
      state.demo = true;
      return DEMO.workspaces;
    }
  }

  async function loadFiles() {
    if (state.demo || !ctx.online()) {
      state.demo = true;
      return DEMO.files[state.path] || [];
    }
    try {
      return await ctx.api.listFiles(state.ws, state.path);
    } catch (err) {
      if (!isNetErr(err)) throw err;
      state.demo = true;
      return DEMO.files[state.path] || [];
    }
  }

  function badge() {
    ctx.setBadge(state.demo ? "demo" : "live", state.demo ? "démo" : "live");
  }

  async function paint() {
    badge();
    if (state.editing) return paintEditor();
    let files = [];
    let error = "";
    try {
      files = await loadFiles();
    } catch (err) {
      error = errBox(err);
    }
    const crumbs = state.path ? state.path.split("/") : [];
    body.innerHTML =
      `<div class="app"><div class="toolbar">` +
      `<select class="input" data-r="ws" aria-label="Espace de travail">${wsOptions(state.workspaces, state.ws)}</select>` +
      `<button class="btn sm" data-r="up" ${state.path ? "" : "disabled"}>↑</button>` +
      `<button class="btn sm" data-r="refresh">Actualiser</button>` +
      `<span class="spacer"></span>` +
      `<button class="btn sm" data-r="mkdir" ${state.demo ? "disabled title='Reconnectez le serveur'" : ""}>+ Dossier</button>` +
      `<button class="btn sm" data-r="newfile" ${state.demo ? "disabled title='Reconnectez le serveur'" : ""}>+ Fichier</button>` +
      `</div><div class="toolbar"><nav class="crumbs" aria-label="Chemin">` +
      `<button type="button" data-crumb="">racine</button>` +
      crumbs.map((c, i) => {
        const p = crumbs.slice(0, i + 1).join("/");
        const last = i === crumbs.length - 1;
        return `<span>/</span><button type="button" data-crumb="${esc(p)}"${last ? ' class="cur"' : ""}>${esc(c)}</button>`;
      }).join("") +
      `</nav></div>${error}<div class="grid">` +
      files.map((f) =>
        `<button type="button" class="cell" data-path="${esc(f.path)}" data-dir="${f.is_dir ? 1 : ""}">` +
        `${f.is_dir ? ICONS.folder : ICONS.file}<span>${esc(f.name)}</span>` +
        `<small>${f.is_dir ? "dossier" : fmtBytes(f.size)}</small></button>`
      ).join("") +
      (files.length ? "" : `<p class="empty">Dossier vide.</p>`) +
      `</div></div>`;

    body.querySelector('[data-r="ws"]').addEventListener("change", (e) => {
      state.ws = e.target.value;
      state.path = "";
      paint();
    });
    body.querySelector('[data-r="up"]').addEventListener("click", () => {
      const parts = state.path.split("/");
      parts.pop();
      state.path = parts.join("/");
      paint();
    });
    body.querySelector('[data-r="refresh"]').addEventListener("click", paint);
    body.querySelectorAll("[data-crumb]").forEach((b) =>
      b.addEventListener("click", () => {
        state.path = b.dataset.crumb;
        paint();
      }));
    body.querySelectorAll(".cell").forEach((c) =>
      c.addEventListener("dblclick", () => {
        if (c.dataset.dir) {
          state.path = c.dataset.path;
          paint();
        } else openEditor(c.dataset.path);
      }));
    body.querySelectorAll(".cell").forEach((c) =>
      c.addEventListener("click", () => {
        if (!c.dataset.dir) openEditor(c.dataset.path);
      }));
    const mkdirBtn = body.querySelector('[data-r="mkdir"]');
    mkdirBtn.addEventListener("click", async () => {
      const name = prompt("Nom du dossier :");
      if (!name) return;
      const target = (state.path ? state.path + "/" : "") + name;
      try {
        await ctx.api.mkdir(state.ws, target);
        ctx.toast("ok", "Dossier créé", target);
        paint();
      } catch (err) {
        ctx.toast("err", "Création impossible", err.message);
      }
    });
    body.querySelector('[data-r="newfile"]').addEventListener("click", () => {
      const name = prompt("Nom du fichier :");
      if (name) openEditor((state.path ? state.path + "/" : "") + name, "");
    });
  }

  async function openEditor(path, preset) {
    state.editing = { path, preset, text: null, binary: false };
    await paintEditor();
  }

  async function paintEditor() {
    badge();
    const ed = state.editing;
    if (ed.preset !== undefined && ed.text === null) {
      ed.text = ed.preset;
    }
    if (ed.text === null && !ed.binary) {
      try {
        const bytes = state.demo || !ctx.online()
          ? new TextEncoder().encode(DEMO.fileText)
          : await ctx.api.readFile(state.ws, ed.path);
        try {
          ed.text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          ed.binary = true;
          ed.size = bytes.length;
        }
      } catch (err) {
        body.innerHTML = `<div class="app">${errBox(err)}<button class="btn" data-r="back">← Retour</button></div>`;
        body.querySelector('[data-r="back"]').addEventListener("click", () => {
          state.editing = null;
          paint();
        });
        return;
      }
    }
    body.innerHTML =
      `<div class="app editor"><div class="toolbar">` +
      `<button class="btn sm" data-r="back">← Retour</button>` +
      `<span class="mono">${esc(ed.path)}</span><span class="spacer"></span>` +
      (ed.binary ? "" : `<button class="btn sm primary" data-r="save" ${state.demo ? "disabled title='Reconnectez le serveur'" : ""}>Enregistrer</button>`) +
      `<button class="btn sm danger" data-r="del" ${state.demo ? "disabled title='Reconnectez le serveur'" : ""}>Supprimer</button>` +
      `</div>` +
      (ed.binary
        ? `<p class="empty">Fichier binaire (${fmtBytes(ed.size)}) — prévisualisation impossible.</p>`
        : `<textarea class="input" data-r="text" spellcheck="false">${esc(ed.text)}</textarea>`) +
      `</div>`;
    body.querySelector('[data-r="back"]').addEventListener("click", () => {
      state.editing = null;
      paint();
    });
    if (!ed.binary) {
      body.querySelector('[data-r="save"]').addEventListener("click", async () => {
        const text = body.querySelector('[data-r="text"]').value;
        try {
          await ctx.api.writeFile(state.ws, ed.path, new TextEncoder().encode(text));
          ctx.toast("ok", "Fichier enregistré", ed.path);
          state.editing = null;
          paint();
        } catch (err) {
          ctx.toast("err", "Enregistrement impossible", err.message);
        }
      });
    }
    body.querySelector('[data-r="del"]').addEventListener("click", async () => {
      if (!confirm("Supprimer « " + ed.path + " » ?")) return;
      try {
        await ctx.api.deleteFile(state.ws, ed.path);
        ctx.toast("ok", "Fichier supprimé", ed.path);
        state.editing = null;
        paint();
      } catch (err) {
        ctx.toast("err", "Suppression impossible", err.message);
      }
    });
  }

  try {
    state.workspaces = await loadWorkspaces();
  } catch (err) {
    body.innerHTML = `<div class="app">${errBox(err)}</div>`;
    return;
  }
  if (!state.workspaces.length) {
    body.innerHTML = `<div class="app"><p class="empty">Aucun espace. Créez-en un depuis l'app Espaces.</p></div>`;
    ctx.setBadge("live", "live");
    return;
  }
  state.ws = state.workspaces[0].id;
  const off = ctx.api.on("file.changed", (ev) => {
    if (ev.workspace_id === state.ws && !state.editing) paint();
  });
  ctx.onClose(off);
  await paint();
}

// ---------- Terminal : vrai shell distant via WebSocket /exec ----------
async function renderTerminal(body, ctx) {
  if (!ctx.online()) {
    ctx.setBadge("demo", "démo");
    body.innerHTML = `<div class="app"><p class="empty">Serveur injoignable — le terminal distant est indisponible.<br>Reconnectez-vous pour ouvrir un vrai shell dans vos espaces.</p></div>`;
    return;
  }
  let list = [];
  try {
    list = await ctx.api.workspaces();
  } catch (err) {
    body.innerHTML = `<div class="app">${errBox(err)}</div>`;
    return;
  }
  const running = list.filter((w) => w.status === "RUNNING");
  body.innerHTML =
    `<div class="term-wrap"><div class="term-pick">` +
    `<select class="input" data-r="ws" aria-label="Espace">${wsOptions(list, running[0]?.id || list[0]?.id)}</select>` +
    `<select class="input" data-r="shell" aria-label="Shell">` +
    `<option value="/bin/sh">sh</option><option value="/bin/bash">bash</option>` +
    `</select>` +
    `<button class="btn sm primary" data-r="go">Connecter</button>` +
    `<button class="btn sm" data-r="stop">Interrompre</button>` +
    `</div><div class="term-screen" data-r="screen"></div>` +
    `<div class="term-status" data-r="status" data-state="">choisissez un espace RUNNING puis Connecter</div></div>`;

  const screen = body.querySelector('[data-r="screen"]');
  const statusEl = body.querySelector('[data-r="status"]');
  const wsSel = body.querySelector('[data-r="ws"]');
  const shellSel = body.querySelector('[data-r="shell"]');
  let sock = null;
  let view = null;

  function status(text, state) {
    statusEl.textContent = text;
    statusEl.dataset.state = state || "";
  }

  function disconnect() {
    if (sock) {
      try {
        sock.close();
      } catch {
        /* déjà fermé */
      }
      sock = null;
    }
  }
  ctx.onClose(() => {
    disconnect();
    view?.dispose();
  });

  body.querySelector('[data-r="stop"]').addEventListener("click", () => {
    disconnect();
    status("session interrompue", "");
  });

  body.querySelector('[data-r="go"]').addEventListener("click", () => {
    disconnect();
    const id = wsSel.value;
    const ws = list.find((w) => w.id === id);
    if (!ws) return;
    if (ws.status !== "RUNNING") {
      status(`« ${ws.name} » est ${ws.status} : démarrez-le depuis Espaces`, "err");
      return;
    }
    view?.dispose();
    screen.innerHTML = "";
    view = new TermView(screen, (data) => {
      if (sock && sock.readyState === WebSocket.OPEN) sock.send(data);
    });
    status(`connexion à « ${ws.name} »…`, "");
    ctx.setBadge("live", "live");
    try {
      sock = new WebSocket(ctx.api.execUrl(id, [shellSel.value]));
    } catch (err) {
      status("WebSocket impossible : " + err.message, "err");
      return;
    }
    sock.binaryType = "arraybuffer";
    sock.onopen = () => {
      status(`● ${shellSel.value} — ${ws.name} (flux distant temps réel)`, "open");
      view.focus();
    };
    sock.onmessage = (ev) => {
      if (typeof ev.data === "string") view.feed(ev.data);
      else view.feed(new Uint8Array(ev.data));
    };
    sock.onclose = (ev) => {
      const why = ev.code === 1000 || ev.code === 1005 ? "le shell distant s'est terminé" : `liaison coupée (${ev.code})`;
      status(why + " — Connecter pour rouvrir", ev.code === 1000 || ev.code === 1005 ? "" : "err");
      view.feed("\r\n[" + why + "]\r\n");
    };
    sock.onerror = () => status("erreur de liaison (espace arrêté ? jeton expiré ?)", "err");
  });
  ctx.setBadge("live", "live");
}

// ---------- Espaces : cycle de vie, clichés, nœuds ----------
async function renderWorkspaces(body, ctx) {
  const state = { tab: "ws", list: [], demo: false, snapWs: "", snaps: [] };

  async function refresh() {
    if (!ctx.online()) {
      state.demo = true;
      state.list = DEMO.workspaces;
      return;
    }
    try {
      state.list = await ctx.api.workspaces();
      state.demo = false;
    } catch (err) {
      if (!isNetErr(err)) throw err;
      state.demo = true;
      state.list = DEMO.workspaces;
    }
  }

  function badge() {
    ctx.setBadge(state.demo ? "demo" : "live", state.demo ? "démo" : "live");
  }

  async function act(id, action, label) {
    try {
      await ctx.api.workspaceAction(id, action);
      ctx.toast("ok", label, "");
      await refresh();
      paint();
    } catch (err) {
      ctx.toast("err", label + " impossible", err.message);
    }
  }

  async function paintSnaps() {
    const box = body.querySelector('[data-r="snaps"]');
    if (!box) return;
    if (state.demo || !ctx.online()) {
      state.snaps = DEMO.snapshots.filter((s) => s.workspace_id === state.snapWs);
    } else {
      try {
        state.snaps = await ctx.api.snapshots(state.snapWs);
      } catch (err) {
        box.innerHTML = errBox(err);
        return;
      }
    }
    box.innerHTML = state.snaps.length
      ? `<table class="rows"><thead><tr><th>Nom</th><th>Taille</th><th>Créé</th><th></th></tr></thead><tbody>` +
        state.snaps.map((s) =>
          `<tr><td>${esc(s.name || s.id)}</td><td>${fmtBytes(s.size_bytes)}</td>` +
          `<td>${fmtTime(s.created_at)}</td><td>` +
          (state.demo ? "" : `<button class="btn sm" data-snap="restore" data-id="${esc(s.id)}">Restaurer</button> ` +
            `<button class="btn sm danger" data-snap="del" data-id="${esc(s.id)}">Supprimer</button>`) +
          `</td></tr>`
        ).join("") + `</tbody></table>`
      : `<p class="empty">Aucun cliché pour cet espace.</p>`;
    box.querySelectorAll("[data-snap]").forEach((b) =>
      b.addEventListener("click", async () => {
        const sid = b.dataset.id;
        try {
          if (b.dataset.snap === "restore") {
            if (!confirm("Restaurer ce cliché ? L'état courant sera remplacé.")) return;
            await ctx.api.restoreSnapshot(state.snapWs, sid);
            ctx.toast("ok", "Cliché restauré", "");
          } else {
            if (!confirm("Supprimer ce cliché ?")) return;
            await ctx.api.deleteSnapshot(state.snapWs, sid);
            ctx.toast("ok", "Cliché supprimé", "");
          }
          paintSnaps();
        } catch (err) {
          ctx.toast("err", "Opération impossible", err.message);
        }
      }));
  }

  async function paint() {
    badge();
    const tabs =
      `<div class="tabs" role="tablist">` +
      `<button type="button" data-tab="ws"${state.tab === "ws" ? ' class="sel"' : ""}>Espaces</button>` +
      `<button type="button" data-tab="snaps"${state.tab === "snaps" ? ' class="sel"' : ""}>Clichés</button>` +
      `<button type="button" data-tab="nodes"${state.tab === "nodes" ? ' class="sel"' : ""}>Nœuds</button></div>`;
    if (state.tab === "ws") {
      body.innerHTML =
        `<div class="app">${tabs}<div class="toolbar">` +
        `<input class="input" data-r="name" placeholder="Nom du nouvel espace" aria-label="Nom du nouvel espace">` +
        `<button class="btn sm primary" data-r="create" ${state.demo ? "disabled title='Reconnectez le serveur'" : ""}>Créer</button>` +
        `<span class="spacer"></span><button class="btn sm" data-r="refresh">Actualiser</button></div>` +
        `<div class="cards">` +
        state.list.map((w) =>
          `<article class="wscard"><h3>${esc(w.name)}</h3>` +
          `<p class="meta mono">${esc(w.id)}${w.node_id ? " · " + esc(w.node_id) : ""}</p>` +
          `<div class="row">${statusPill(w.status)}<span class="meta">màj ${fmtTime(w.updated_at)}</span></div>` +
          `<div class="actions">` +
          (state.demo ? `<span class="meta">Lecture seule en démo.</span>` :
            `<button class="btn sm" data-act="start" data-id="${esc(w.id)}">Démarrer</button>` +
            `<button class="btn sm" data-act="sleep" data-id="${esc(w.id)}">Veille</button>` +
            `<button class="btn sm" data-act="wakeup" data-id="${esc(w.id)}">Réveil</button>` +
            `<button class="btn sm" data-act="stop" data-id="${esc(w.id)}">Arrêter</button>` +
            `<button class="btn sm danger" data-act="del" data-id="${esc(w.id)}">Supprimer</button>`) +
          `</div></article>`
        ).join("") +
        (state.list.length ? "" : `<p class="empty">Aucun espace pour l'instant.</p>`) +
        `</div></div>`;
      body.querySelectorAll("[data-tab]").forEach((b) =>
        b.addEventListener("click", () => {
          state.tab = b.dataset.tab;
          paint();
        }));
      body.querySelector('[data-r="refresh"]').addEventListener("click", async () => {
        await refresh();
        paint();
      });
      body.querySelector('[data-r="create"]').addEventListener("click", async () => {
        const name = body.querySelector('[data-r="name"]').value.trim();
        if (!name) return;
        try {
          await ctx.api.createWorkspace(name);
          ctx.toast("ok", "Espace créé", name);
          await refresh();
          paint();
        } catch (err) {
          ctx.toast("err", "Création impossible", err.message);
        }
      });
      body.querySelectorAll("[data-act]").forEach((b) =>
        b.addEventListener("click", () => {
          const id = b.dataset.id;
          const a = b.dataset.act;
          if (a === "del") {
            if (!confirm("Supprimer cet espace ?")) return;
            ctx.api.deleteWorkspace(id).then(() => {
              ctx.toast("ok", "Espace supprimé", "");
              refresh().then(paint);
            }).catch((err) => ctx.toast("err", "Suppression impossible", err.message));
            return;
          }
          act(id, a, { start: "Espace démarré", sleep: "Espace en veille", wakeup: "Espace réveillé", stop: "Espace arrêté" }[a] || a);
        }));
    } else if (state.tab === "snaps") {
      if (!state.snapWs && state.list.length) state.snapWs = state.list[0].id;
      body.innerHTML =
        `<div class="app">${tabs}<div class="toolbar">` +
        `<select class="input" data-r="ws">${wsOptions(state.list, state.snapWs)}</select>` +
        `<input class="input" data-r="name" placeholder="Nom du cliché" aria-label="Nom du cliché">` +
        `<button class="btn sm primary" data-r="create" ${state.demo ? "disabled title='Reconnectez le serveur'" : ""}>Clicher</button>` +
        `</div><div data-r="snaps"></div></div>`;
      body.querySelectorAll("[data-tab]").forEach((b) =>
        b.addEventListener("click", () => {
          state.tab = b.dataset.tab;
          paint();
        }));
      body.querySelector('[data-r="ws"]').addEventListener("change", (e) => {
        state.snapWs = e.target.value;
        paintSnaps();
      });
      body.querySelector('[data-r="create"]').addEventListener("click", async () => {
        const name = body.querySelector('[data-r="name"]').value.trim();
        try {
          await ctx.api.createSnapshot(state.snapWs, name || undefined);
          ctx.toast("ok", "Cliché créé", name);
          paintSnaps();
        } catch (err) {
          ctx.toast("err", "Cliché impossible", err.message);
        }
      });
      await paintSnaps();
    } else {
      let nodes = [];
      let error = "";
      if (!ctx.online()) {
        nodes = DEMO.nodes;
        state.demo = true;
      } else {
        try {
          nodes = await ctx.api.nodes();
        } catch (err) {
          if (isNetErr(err)) {
            nodes = DEMO.nodes;
            state.demo = true;
          } else error = errBox(err);
        }
      }
      badge();
      body.innerHTML =
        `<div class="app">${tabs}${error}` +
        (nodes.length
          ? `<table class="rows"><thead><tr><th>Nœud</th><th>État</th><th>CPU</th><th>RAM</th><th>GPU</th><th>Dernier battement</th></tr></thead><tbody>` +
            nodes.map((n) =>
              `<tr><td><b>${esc(n.name)}</b><br><span class="meta mono">${esc(n.id)}</span></td>` +
              `<td>${statusPill(n.status)}</td><td>${esc(n.cpu)}</td>` +
              `<td>${fmtBytes((n.memory_mb || 0) * 1024 * 1024)}</td><td>${esc(n.gpus ?? 0)}</td>` +
              `<td>${fmtTime(n.last_heartbeat)}</td></tr>`
            ).join("") + `</tbody></table>`
          : `<p class="empty">Aucun nœud enregistré.</p>`) +
        `</div>`;
      body.querySelectorAll("[data-tab]").forEach((b) =>
        b.addEventListener("click", () => {
          state.tab = b.dataset.tab;
          paint();
        }));
    }
  }

  try {
    await refresh();
  } catch (err) {
    body.innerHTML = `<div class="app">${errBox(err)}</div>`;
    return;
  }
  const offs = [
    ctx.api.on("workspace.*", async () => {
      await refresh();
      if (state.tab === "ws") paint();
    }),
    ctx.api.on("snapshot.created", () => {
      if (state.tab === "snaps") paintSnaps();
    }),
    ctx.api.on("node.*", () => {
      if (state.tab === "nodes") paint();
    }),
  ];
  ctx.onClose(() => offs.forEach((off) => off()));
  await paint();
}

// ---------- Processus : liste réelle + logs suivis ----------
async function renderProcesses(body, ctx) {
  const state = { ws: "", list: [], demo: false, timer: 0, logsFor: null, abort: null };

  async function refresh() {
    if (!ctx.online()) {
      state.demo = true;
      state.list = DEMO.processes;
      return;
    }
    try {
      state.list = await ctx.api.processes(state.ws);
      state.demo = false;
    } catch (err) {
      if (!isNetErr(err)) throw err;
      state.demo = true;
      state.list = DEMO.processes;
    }
  }

  function stopLogs() {
    state.abort?.abort();
    state.abort = null;
    state.logsFor = null;
  }

  async function paint() {
    ctx.setBadge(state.demo ? "demo" : "live", state.demo ? "démo" : "live");
    body.innerHTML =
      `<div class="app"><div class="toolbar">` +
      `<select class="input" data-r="ws">${wsOptions(state.workspaces, state.ws)}</select>` +
      `<button class="btn sm" data-r="refresh">Actualiser</button>` +
      `<label class="mono" style="color:var(--faint);font-size:12px"><input type="checkbox" data-r="auto" checked> auto 5 s</label>` +
      `</div><div data-r="table"></div><div data-r="logs"></div></div>`;
    const table = body.querySelector('[data-r="table"]');
    table.innerHTML = state.list.length
      ? `<table class="rows"><thead><tr><th>PID</th><th>Commande</th><th>État</th><th>Démarré</th></tr></thead><tbody>` +
        state.list.map((p) =>
          `<tr class="clickable" data-pid="${esc(p.id)}"><td class="mono">${esc(p.pid ?? "–")}</td>` +
          `<td class="mono">${esc(p.command)}${(p.args || []).length ? " " + esc(p.args.join(" ")) : ""}</td>` +
          `<td>${statusPill(p.state)}${p.exit_code != null ? ` <span class="mono">(${esc(p.exit_code)})</span>` : ""}</td>` +
          `<td>${fmtTime(p.started_at)}</td></tr>`
        ).join("") + `</tbody></table>`
      : `<p class="empty">Aucun processus dans cet espace.</p>`;
    table.querySelectorAll("tr.clickable").forEach((tr) =>
      tr.addEventListener("click", () => showLogs(tr.dataset.pid)));

    body.querySelector('[data-r="ws"]').addEventListener("change", async (e) => {
      state.ws = e.target.value;
      stopLogs();
      await refresh();
      paint();
    });
    body.querySelector('[data-r="refresh"]').addEventListener("click", async () => {
      await refresh();
      paint();
    });
    const auto = body.querySelector('[data-r="auto"]');
    clearInterval(state.timer);
    const arm = () => {
      clearInterval(state.timer);
      if (auto.checked) {
        state.timer = setInterval(async () => {
          try {
            await refresh();
            if (!state.logsFor) paint();
          } catch {
            /* prochaine fois */
          }
        }, 5000);
      }
    };
    auto.addEventListener("change", arm);
    arm();
    if (state.logsFor) showLogs(state.logsFor, true);
  }

  async function showLogs(pid, keep) {
    const box = body.querySelector('[data-r="logs"]');
    if (!box) return;
    stopLogs();
    state.logsFor = pid;
    const p = state.list.find((x) => x.id === pid);
    box.innerHTML =
      `<div class="toolbar" style="margin-top:12px"><b>Logs — <span class="mono">${esc(p?.command || pid)}</span></b>` +
      `<span class="spacer"></span>` +
      (state.demo ? "" : `<label class="mono" style="color:var(--faint);font-size:12px"><input type="checkbox" data-r="follow"> suivre</label>`) +
      `<button class="btn sm" data-r="close">Fermer</button></div>` +
      `<pre class="logview" data-r="out">chargement…</pre>`;
    box.querySelector('[data-r="close"]').addEventListener("click", () => {
      stopLogs();
      box.innerHTML = "";
    });
    const out = box.querySelector('[data-r="out"]');
    if (state.demo) {
      out.textContent = "[démo] les logs suivront le vrai serveur une fois reconnecté.\n$ " + (p?.command || "") + "\n… en cours d'exécution …\n";
      return;
    }
    const followBox = box.querySelector('[data-r="follow"]');
    const run = async (follow) => {
      state.abort?.abort();
      state.abort = new AbortController();
      out.textContent = "";
      try {
        await ctx.api.processLogs(state.ws, pid, follow, (chunk) => {
          out.textContent += chunk;
          out.scrollTop = out.scrollHeight;
        }, state.abort.signal);
        if (!out.textContent) out.textContent = "(aucune sortie)";
      } catch (err) {
        if (err.name !== "AbortError") out.textContent = "Logs indisponibles : " + err.message;
      }
    };
    followBox?.addEventListener("change", () => run(followBox.checked));
    await run(false);
    if (!keep) out.scrollIntoView({ block: "nearest" });
  }

  try {
    state.workspaces = ctx.online() ? await ctx.api.workspaces() : DEMO.workspaces;
    if (!ctx.online()) state.demo = true;
  } catch (err) {
    if (isNetErr(err)) {
      state.workspaces = DEMO.workspaces;
      state.demo = true;
    } else {
      body.innerHTML = `<div class="app">${errBox(err)}</div>`;
      return;
    }
  }
  if (!state.workspaces.length) {
    body.innerHTML = `<div class="app"><p class="empty">Aucun espace.</p></div>`;
    return;
  }
  state.ws = state.workspaces[0].id;
  try {
    await refresh();
  } catch (err) {
    body.innerHTML = `<div class="app">${errBox(err)}</div>`;
    return;
  }
  const off = ctx.api.on("process.*", async () => {
    try {
      await refresh();
      if (!state.logsFor) paint();
    } catch {
      /* ignore */
    }
  });
  ctx.onClose(() => {
    off();
    clearInterval(state.timer);
    stopLogs();
  });
  await paint();
}

// ---------- Moniteur : capacités réelles + journal live des événements ----------
async function renderMonitor(body, ctx) {
  const feed = [];
  function push(ev) {
    feed.unshift(ev);
    if (feed.length > 40) feed.pop();
    paintFeed();
  }

  let nodes = [];
  let demo = false;
  if (!ctx.online()) {
    nodes = DEMO.nodes;
    demo = true;
  } else {
    try {
      nodes = await ctx.api.nodes();
    } catch (err) {
      if (!isNetErr(err)) {
        body.innerHTML = `<div class="app">${errBox(err)}</div>`;
        return;
      }
      nodes = DEMO.nodes;
      demo = true;
    }
  }

  const cpu = nodes.reduce((a, n) => a + (n.cpu || 0), 0);
  const mem = nodes.reduce((a, n) => a + (n.memory_mb || 0), 0);
  const gpu = nodes.reduce((a, n) => a + (n.gpus || 0), 0);
  const onlineCount = nodes.filter((n) => n.status === "ONLINE").length;

  body.innerHTML =
    `<div class="app"><div class="gauges">` +
    `<div class="gauge"><h4>Nœuds en ligne</h4><p class="big">${onlineCount}<span style="font-size:15px;color:var(--faint)">/${nodes.length}</span></p><p class="sub">registre de compute</p></div>` +
    `<div class="gauge"><h4>CPU cumulés</h4><p class="big">${cpu}</p><p class="sub">cœurs déclarés</p></div>` +
    `<div class="gauge"><h4>Mémoire cumulée</h4><p class="big">${fmtBytes(mem * 1024 * 1024)}</p><p class="sub">tous nœuds</p></div>` +
    `<div class="gauge"><h4>GPU</h4><p class="big">${gpu}</p><p class="sub">accélérateurs déclarés</p></div>` +
    `</div><h3 style="margin:0 0 6px;font-size:14px">Journal live du plan de contrôle</h3>` +
    `<ul class="feed" data-r="feed"><li><span>En attente d'événements… chaque action (espace, fichier, processus, cliché) apparaît ici en direct.</span></li></ul></div>`;

  function paintFeed() {
    const ul = body.querySelector('[data-r="feed"]');
    if (!ul || !feed.length) return;
    ul.innerHTML = feed.map((ev) =>
      `<li><time>${fmtClock(ev.timestamp)}</time><code>${esc(ev.type)}</code>` +
      `<span>${esc(describe(ev))}</span></li>`
    ).join("");
  }

  function describe(ev) {
    const ws = ev.workspace_id ? ev.workspace_id + " · " : "";
    try {
      const p = ev.payload ? (typeof ev.payload === "string" ? JSON.parse(ev.payload) : ev.payload) : null;
      if (!p) return ws || "—";
      if (p.command) return ws + [].concat(p.command).join(" ");
      if (p.path) return ws + p.path + (p.op ? " (" + p.op + ")" : "");
      if (p.name) return ws + p.name;
      if (p.status) return ws + p.status;
      if (p.exit_code != null) return ws + "exit " + p.exit_code;
      if (p.process_id) return ws + p.process_id;
      return ws + JSON.stringify(p).slice(0, 80);
    } catch {
      return ws || "—";
    }
  }

  const off = ctx.api.on("*", push);
  ctx.onClose(off);
  ctx.setBadge(demo ? "demo" : "live", demo ? "démo" : "live");
  if (demo) {
    push({ type: "demo.note", timestamp: new Date().toISOString(), workspace_id: "", payload: null });
  }
}

// ---------- Réglages : fond, thème, session ----------
function renderSettings(body, ctx) {
  const prefs = ctx.prefs();
  body.innerHTML =
    `<div class="app"><div class="set-row"><div class="lab"><b>Fond d'écran</b>` +
    `<span>Ambiance du bureau, mémorisée localement.</span></div>` +
    `<div class="swatches" role="group" aria-label="Fond d'écran">` +
    [["nuit", "Nuit calme"], ["aurore", "Aurore"], ["sable", "Sable"]].map(([w, label]) =>
      `<button type="button" class="swatch${prefs.wall === w ? " sel" : ""}" data-wall="${w}" aria-label="${label}" title="${label}"></button>`
    ).join("") + `</div></div>` +
    `<div class="set-row"><div class="lab"><b>Thème</b><span>Encre ou papier.</span></div>` +
    `<div class="seg" role="group" aria-label="Thème">` +
    `<button type="button" data-theme="dark"${prefs.theme === "dark" ? ' class="sel"' : ""}>Sombre</button>` +
    `<button type="button" data-theme="light"${prefs.theme === "light" ? ' class="sel"' : ""}>Clair</button>` +
    `</div></div>` +
    `<div class="set-row"><div class="lab"><b>Session</b>` +
    `<span class="mono">appareil ${esc(ctx.api.device)} · flux ${esc(ctx.streamState())} · ${ctx.online() ? "serveur joint" : "serveur injoignable"}</span></div>` +
    `<button class="btn sm" data-r="reconnect">Reconnecter</button></div>` +
    `<div class="set-row"><div class="lab"><b>Déconnexion</b>` +
    `<span>Oublie le jeton de cet onglet. Les espaces continuent de vivre sur le serveur.</span></div>` +
    `<button class="btn sm danger" data-r="logout">Se déconnecter</button></div></div>`;

  body.querySelectorAll(".swatch").forEach((b) =>
    b.addEventListener("click", () => {
      ctx.setPrefs({ wall: b.dataset.wall });
      body.querySelectorAll(".swatch").forEach((x) => x.classList.toggle("sel", x === b));
    }));
  body.querySelectorAll("[data-theme]").forEach((b) =>
    b.addEventListener("click", () => {
      ctx.setPrefs({ theme: b.dataset.theme });
      body.querySelectorAll("[data-theme]").forEach((x) => x.classList.toggle("sel", x === b));
    }));
  body.querySelector('[data-r="reconnect"]').addEventListener("click", () => ctx.reconnect());
  body.querySelector('[data-r="logout"]').addEventListener("click", () => {
    ctx.api.forget();
    ctx.api.closeStream();
    ctx.toast("warn", "Session oubliée", "Reconnectez-vous pour continuer.");
    ctx.lock();
  });
  ctx.setBadge("live", "local");
}

// ---------- À propos ----------
function renderAbout(body, ctx) {
  body.innerHTML =
    `<div class="app about"><h2>Personal Cloud</h2>` +
    `<p><b>Votre ordinateur est un environnement, pas un appareil.</b> Ce bureau est une fenêtre vers ` +
    `votre cloud personnel : vos espaces, fichiers, processus et clichés vivent sur le serveur et ` +
    `survivent à tous vos écrans.</p>` +
    `<ul><li>Un seul binaire Go sert l'API et ce bureau (<code>GET /</code>).</li>` +
    `<li>Session authentifiée par appareil ; le flux <code>/v1/events</code> pousse chaque changement en direct.</li>` +
    `<li>Le terminal ouvre un vrai shell distant (<code>/exec</code> en WebSocket).</li>` +
    `<li>Ouvrez cette même adresse depuis un autre appareil : vous retrouvez tout.</li></ul>` +
    `<p>La voix et le copilote IA arrivent en phase 5 — l'ordinateur programmable est déjà là.</p></div>`;
  ctx.setBadge("live", "local");
}

export const APPS = [
  { id: "files", title: "Fichiers", icon: ICONS.files, size: { width: 780, height: 480 }, render: renderFiles },
  { id: "terminal", title: "Terminal", icon: ICONS.terminal, size: { width: 760, height: 470 }, render: renderTerminal },
  { id: "workspaces", title: "Espaces", icon: ICONS.workspaces, size: { width: 800, height: 500 }, render: renderWorkspaces },
  { id: "processes", title: "Processus", icon: ICONS.processes, size: { width: 760, height: 470 }, render: renderProcesses },
  { id: "monitor", title: "Moniteur", icon: ICONS.monitor, size: { width: 720, height: 480 }, render: renderMonitor },
  { id: "settings", title: "Réglages", icon: ICONS.settings, size: { width: 620, height: 420 }, render: renderSettings },
  { id: "about", title: "À propos", icon: ICONS.about, size: { width: 560, height: 420 }, render: renderAbout },
];

export function getApp(id) {
  return APPS.find((a) => a.id === id);
}
