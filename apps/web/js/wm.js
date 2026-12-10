// Gestionnaire de fenêtres du bureau : ouverture en cascade,
// déplacement, redimensionnement, focus, mini/maxi/fermeture.
// Chaque fenêtre est une instance unique par app.

export class WindowManager {
  constructor(layer, hooks = {}) {
    this.layer = layer;
    this.hooks = hooks;
    this.windows = new Map();
    this.z = 10;
    this.cascade = 0;
  }

  isOpen(appId) {
    return this.windows.has(appId);
  }

  open(appId) {
    const win = this.windows.get(appId);
    if (win) {
      if (win.el.style.display === "none") {
        win.el.style.display = "";
        this.hooks.onChange?.();
      }
      this.focus(appId);
      return win;
    }
    return null;
  }

  create(appId, title, { width = 720, height = 460 } = {}) {
    const el = document.createElement("section");
    el.className = "window";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", title);
    const stage = this.layer.getBoundingClientRect();
    const off = (this.cascade % 8) * 28;
    this.cascade++;
    const w = Math.min(width, stage.width - 40);
    const h = Math.min(height, stage.height - 30);
    const x = Math.max(10, (stage.width - w) / 2 + off - 90);
    const y = Math.max(8, (stage.height - h) / 3 + off - 60);
    el.style.width = w + "px";
    el.style.height = h + "px";
    el.style.left = x + "px";
    el.style.top = y + "px";

    el.innerHTML =
      '<header class="win-bar">' +
      '<span class="win-btns">' +
      '<button type="button" class="wb-close" aria-label="Fermer"></button>' +
      '<button type="button" class="wb-min" aria-label="Réduire"></button>' +
      '<button type="button" class="wb-max" aria-label="Agrandir"></button>' +
      "</span>" +
      '<span class="win-title"></span>' +
      '<span class="win-badge" data-mode="live">live</span>' +
      "</header>" +
      '<div class="win-body"></div>' +
      '<span class="win-resize" aria-hidden="true"></span>';

    const win = {
      id: appId,
      el,
      body: el.querySelector(".win-body"),
      titleEl: el.querySelector(".win-title"),
      badgeEl: el.querySelector(".win-badge"),
      onClose: null,
      maximized: false,
      geom: null,
    };
    win.titleEl.textContent = title;

    el.querySelector(".wb-close").addEventListener("click", (e) => {
      e.stopPropagation();
      this.close(appId);
    });
    el.querySelector(".wb-min").addEventListener("click", (e) => {
      e.stopPropagation();
      el.style.display = "none";
      this.hooks.onChange?.();
    });
    el.querySelector(".wb-max").addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleMax(appId);
    });
    el.addEventListener("pointerdown", () => this.focus(appId), true);
    el.querySelector(".win-bar").addEventListener("dblclick", (e) => {
      if (e.target.closest(".win-btns")) return;
      this.toggleMax(appId);
    });

    this.draggable(win);
    this.resizable(win);
    this.layer.appendChild(el);
    this.windows.set(appId, win);
    this.focus(appId);
    this.hooks.onChange?.();
    return win;
  }

  setBadge(appId, mode, label) {
    const win = this.windows.get(appId);
    if (!win) return;
    win.badgeEl.dataset.mode = mode;
    win.badgeEl.textContent = label;
  }

  focus(appId) {
    const win = this.windows.get(appId);
    if (!win) return;
    this.z++;
    win.el.style.zIndex = this.z;
    this.hooks.onFocus?.(appId);
  }

  toggleMax(appId) {
    const win = this.windows.get(appId);
    if (!win) return;
    const el = win.el;
    if (!win.maximized) {
      win.geom = {
        left: el.style.left,
        top: el.style.top,
        width: el.style.width,
        height: el.style.height,
      };
      el.style.left = "0";
      el.style.top = "0";
      el.style.width = "100%";
      el.style.height = "100%";
      el.classList.add("max");
      win.maximized = true;
    } else {
      Object.assign(el.style, win.geom);
      el.classList.remove("max");
      win.maximized = false;
    }
    this.focus(appId);
  }

  close(appId) {
    const win = this.windows.get(appId);
    if (!win) return;
    try {
      win.onClose?.();
    } finally {
      win.el.remove();
      this.windows.delete(appId);
      this.hooks.onChange?.();
    }
  }

  closeAll() {
    for (const id of [...this.windows.keys()]) this.close(id);
  }

  draggable(win) {
    const bar = win.el.querySelector(".win-bar");
    bar.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".win-btns") || win.maximized) return;
      e.preventDefault();
      const el = win.el;
      const origin = this.layer.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const dx = e.clientX - r.left;
      const dy = e.clientY - r.top;
      bar.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const nx = Math.min(Math.max(ev.clientX - origin.left - dx, -r.width + 120), origin.width - 80);
        const ny = Math.min(Math.max(ev.clientY - origin.top - dy, 0), origin.height - 40);
        el.style.left = nx + "px";
        el.style.top = ny + "px";
      };
      const up = () => {
        bar.removeEventListener("pointermove", move);
        bar.removeEventListener("pointerup", up);
      };
      bar.addEventListener("pointermove", move);
      bar.addEventListener("pointerup", up);
    });
  }

  resizable(win) {
    const grip = win.el.querySelector(".win-resize");
    grip.addEventListener("pointerdown", (e) => {
      if (win.maximized) return;
      e.preventDefault();
      e.stopPropagation();
      const el = win.el;
      const r = el.getBoundingClientRect();
      const w0 = r.width;
      const h0 = r.height;
      const x0 = e.clientX;
      const y0 = e.clientY;
      grip.setPointerCapture(e.pointerId);
      const move = (ev) => {
        el.style.width = Math.max(340, w0 + ev.clientX - x0) + "px";
        el.style.height = Math.max(220, h0 + ev.clientY - y0) + "px";
      };
      const up = () => {
        grip.removeEventListener("pointermove", move);
        grip.removeEventListener("pointerup", up);
      };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", up);
    });
  }
}
