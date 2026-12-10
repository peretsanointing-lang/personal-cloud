// Client du plan de contrôle Personal Cloud.
// Même origine : l'API Go sert aussi ce bureau (GET /).
// Session : login automatique comme appareil "web-desktop", jeton en
// mémoire (+ sessionStorage pour survivre au rechargement d'onglet).
// Les flux navigateur (EventSource, WebSocket) s'authentifient par
// ?token=, les fetch par en-tête Authorization.

const TOKEN_KEY = "pc.token";

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export class CloudApi {
  constructor(device = "web-desktop") {
    this.device = device;
    this.token = null;
    try {
      this.token = sessionStorage.getItem(TOKEN_KEY);
    } catch {
      this.token = null;
    }
    this.listeners = new Map();
    this.eventSource = null;
    this.streamState = "down";
  }

  get authenticated() {
    return !!this.token;
  }

  remember(token) {
    this.token = token;
    try {
      sessionStorage.setItem(TOKEN_KEY, token);
    } catch {
      /* session privée : le jeton vit en mémoire seulement */
    }
  }

  forget() {
    this.token = null;
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      /* rien à nettoyer */
    }
  }

  async health() {
    const res = await fetch("/healthz", { cache: "no-store" });
    if (!res.ok) throw new ApiError(res.status, "healthz " + res.status);
    return res.json();
  }

  async login() {
    const res = await fetch("/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device: this.device }),
    });
    if (!res.ok) throw new ApiError(res.status, "login refusé (" + res.status + ")");
    const body = await res.json();
    this.remember(body.token);
    return body;
  }

  async ensureAuth() {
    if (this.authenticated) return;
    await this.login();
  }

  headers() {
    return { Authorization: "Bearer " + this.token };
  }

  // req envoie une requête authentifiée et rejoue une fois après un
  // 401 (jeton expiré entre deux onglets, par exemple).
  async req(method, path, body, raw = false) {
    await this.ensureAuth();
    const send = async () => {
      const init = { method, headers: { ...this.headers() } };
      if (body !== undefined) {
        if (raw) {
          init.body = body;
          init.headers["Content-Type"] = "application/octet-stream";
        } else {
          init.body = JSON.stringify(body);
          init.headers["Content-Type"] = "application/json";
        }
      }
      return fetch(path, init);
    };
    let res = await send();
    if (res.status === 401) {
      await this.login();
      res = await send();
    }
    if (res.status === 204) return null;
    if (!res.ok) {
      let msg = "requête " + res.status;
      try {
        const err = await res.json();
        if (err && err.error) msg = err.error;
      } catch {
        /* corps non JSON */
      }
      throw new ApiError(res.status, msg);
    }
    return res.json();
  }

  get(path) {
    return this.req("GET", path);
  }
  post(path, body) {
    return this.req("POST", path, body);
  }
  putRaw(path, bytes) {
    return this.req("PUT", path, bytes, true);
  }
  del(path) {
    return this.req("DELETE", path);
  }

  // ----- Espaces -----
  workspaces() {
    return this.get("/v1/workspaces").then((b) => b.workspaces || []);
  }
  createWorkspace(name) {
    return this.post("/v1/workspaces", { user_id: "local-user", name });
  }
  workspaceAction(id, action) {
    return this.post("/v1/workspaces/" + encodeURIComponent(id) + "/" + action, {});
  }
  deleteWorkspace(id) {
    return this.del("/v1/workspaces/" + encodeURIComponent(id));
  }

  // ----- Fichiers -----
  listFiles(ws, path) {
    const q = path ? "?path=" + encodeURIComponent(path) : "";
    return this.get("/v1/workspaces/" + encodeURIComponent(ws) + "/files" + q)
      .then((b) => b.files || []);
  }
  async readFile(ws, path) {
    await this.ensureAuth();
    const url = "/v1/workspaces/" + encodeURIComponent(ws) + "/files/content?path=" + encodeURIComponent(path);
    const res = await fetch(url, { headers: this.headers() });
    if (!res.ok) throw new ApiError(res.status, "lecture impossible (" + res.status + ")");
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  }
  writeFile(ws, path, bytes) {
    const url = "/v1/workspaces/" + encodeURIComponent(ws) + "/files/content?path=" + encodeURIComponent(path);
    return this.putRaw(url, bytes);
  }
  mkdir(ws, path) {
    return this.post("/v1/workspaces/" + encodeURIComponent(ws) + "/files/mkdir", { path });
  }
  deleteFile(ws, path) {
    return this.del("/v1/workspaces/" + encodeURIComponent(ws) + "/files?path=" + encodeURIComponent(path));
  }

  // ----- Processus -----
  processes(ws) {
    return this.get("/v1/workspaces/" + encodeURIComponent(ws) + "/processes")
      .then((b) => b.processes || []);
  }
  async processLogs(ws, pid, follow, onChunk, signal) {
    await this.ensureAuth();
    const url = "/v1/workspaces/" + encodeURIComponent(ws) + "/processes/" + encodeURIComponent(pid)
      + "/logs" + (follow ? "?follow=true" : "");
    const res = await fetch(url, { headers: this.headers(), signal });
    if (!res.ok) throw new ApiError(res.status, "logs indisponibles (" + res.status + ")");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      onChunk(decoder.decode(value, { stream: true }));
    }
    onChunk(decoder.decode());
  }

  // ----- Clichés -----
  snapshots(ws) {
    return this.get("/v1/workspaces/" + encodeURIComponent(ws) + "/snapshots")
      .then((b) => b.snapshots || []);
  }
  createSnapshot(ws, name) {
    return this.post("/v1/workspaces/" + encodeURIComponent(ws) + "/snapshots", { name });
  }
  restoreSnapshot(ws, sid) {
    return this.post("/v1/workspaces/" + encodeURIComponent(ws) + "/snapshots/" + encodeURIComponent(sid) + "/restore", {});
  }
  deleteSnapshot(ws, sid) {
    return this.del("/v1/workspaces/" + encodeURIComponent(ws) + "/snapshots/" + encodeURIComponent(sid));
  }

  // ----- Nœuds -----
  nodes() {
    return this.get("/v1/nodes").then((b) => b.nodes || []);
  }

  // ----- Temps réel -----
  execUrl(ws, argv) {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const q = argv.map((a) => "argv=" + encodeURIComponent(a)).join("&")
      + "&token=" + encodeURIComponent(this.token || "");
    return proto + "//" + location.host + "/v1/workspaces/" + encodeURIComponent(ws) + "/exec?" + q;
  }

  on(pattern, fn) {
    if (!this.listeners.has(pattern)) this.listeners.set(pattern, new Set());
    this.listeners.get(pattern).add(fn);
    return () => this.listeners.get(pattern)?.delete(fn);
  }

  emit(ev) {
    for (const [pattern, fns] of this.listeners) {
      if (pattern === "*" || ev.type === pattern || (pattern.endsWith(".*") && ev.type.startsWith(pattern.slice(0, -1)))) {
        for (const fn of fns) {
          try {
            fn(ev);
          } catch (err) {
            console.error("event listener", err);
          }
        }
      }
    }
  }

  // connectStream ouvre le flux SSE et le maintient : à chaque
  // rupture, reconnexion après 3 s tant que closeStream n'est pas
  // appelé. onState reçoit "open" ou "down".
  async connectStream(onState) {
    await this.ensureAuth();
    this.closeStream();
    const url = "/v1/events?token=" + encodeURIComponent(this.token);
    const src = new EventSource(url);
    this.eventSource = src;
    src.onopen = () => {
      this.streamState = "open";
      onState?.("open");
    };
    src.onerror = () => {
      this.streamState = "down";
      onState?.("down");
      src.close();
      if (this.eventSource !== src) return;
      this.eventSource = null;
      this.retryTimer = setTimeout(() => this.connectStream(onState).catch(() => {}), 3000);
    };
    const types = ["workspace.created", "workspace.started", "workspace.stopped",
      "process.started", "process.stdout", "process.exited", "file.changed",
      "snapshot.created", "node.connected", "node.disconnected"];
    for (const t of types) {
      src.addEventListener(t, (msg) => {
        try {
          this.emit(JSON.parse(msg.data));
        } catch {
          /* trame ignorée */
        }
      });
    }
  }

  closeStream() {
    clearTimeout(this.retryTimer);
    this.eventSource?.close();
    this.eventSource = null;
  }
}

// ----- Formatage -----
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function fmtBytes(n) {
  if (n == null) return "–";
  if (n < 1024) return n + " o";
  const units = ["Ko", "Mo", "Go", "To"];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return (v >= 100 ? Math.round(v) : v.toFixed(1)) + " " + units[u];
}

export function fmtTime(iso) {
  if (!iso) return "–";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "–";
  return d.toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function fmtClock(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
