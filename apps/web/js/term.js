// Émulateur de terminal compact (sous-ensemble VT100) : grille,
// couleurs SGR, mouvements curseur, historique. Zéro dépendance :
// il remplace xterm.js et parle au WebSocket /exec du serveur.

const PALETTE = [
  "#1a1d1b", "#e0685c", "#57b883", "#e0b34c",
  "#7fb3d5", "#c792d8", "#6fc3c3", "#e8e4d8",
  "#6f6a5e", "#ef8a7d", "#7fd6a4", "#eec96e",
  "#9cc8e6", "#d8aee6", "#93d4d4", "#f5f1e6",
];

function blankCell() {
  return { ch: " ", fg: 7, bg: 0, bold: false, bright: false };
}

export class Term {
  constructor(cols = 80, rows = 24) {
    this.cols = cols;
    this.rows = rows;
    this.grid = [];
    for (let y = 0; y < rows; y++) this.grid.push(this.newRow());
    this.backlog = [];
    this.x = 0;
    this.y = 0;
    this.fg = 7;
    this.bg = 0;
    this.bold = false;
    this.cursorVisible = true;
    this.escBuf = "";
    this.saved = null;
    this.onBell = null;
    this.dirty = true;
  }

  newRow() {
    const row = [];
    for (let x = 0; x < this.cols; x++) row.push(blankCell());
    return row;
  }

  reset() {
    const { cols, rows } = this;
    this.grid = [];
    for (let y = 0; y < rows; y++) this.grid.push(this.newRow());
    this.x = 0;
    this.y = 0;
    this.fg = 7;
    this.bg = 0;
    this.bold = false;
    this.cursorVisible = true;
    this.dirty = true;
  }

  write(str) {
    for (const ch of str) this.put(ch);
  }

  put(ch) {
    if (this.escBuf !== "") {
      this.escPut(ch);
      return;
    }
    const code = ch.codePointAt(0);
    if (ch === "\x1b") {
      this.escBuf = "\x1b";
      return;
    }
    if (ch === "\x07") {
      if (typeof this.onBell === "function") this.onBell();
      return;
    }
    if (ch === "\b") {
      this.x = Math.max(0, this.x - 1);
      this.dirty = true;
      return;
    }
    if (ch === "\t") {
      this.x = Math.min(this.cols - 1, this.x + (8 - (this.x % 8)));
      this.dirty = true;
      return;
    }
    if (ch === "\r") {
      this.x = 0;
      this.dirty = true;
      return;
    }
    if (ch === "\n") {
      this.lineFeed();
      return;
    }
    if (code < 32 || code === 0x7f) return;
    this.grid[this.y][this.x] = { ch, fg: this.fg, bg: this.bg, bold: this.bold };
    this.dirty = true;
    if (this.x < this.cols - 1) {
      this.x++;
    } else {
      this.x = 0;
      this.lineFeed();
    }
  }

  lineFeed() {
    if (this.y < this.rows - 1) {
      this.y++;
    } else {
      this.backlog.push(this.grid.shift());
      if (this.backlog.length > 200) this.backlog.shift();
      this.grid.push(this.newRow());
    }
    this.dirty = true;
  }

  escPut(ch) {
    this.escBuf += ch;
    // Séquences à un caractère après ESC.
    if (this.escBuf.length === 2 && ch !== "[") {
      const b = this.escBuf;
      this.escBuf = "";
      this.execSingle(b[1]);
      return;
    }
    // Séquence CSI : ESC [ params final.
    if (this.escBuf[1] !== "[") return;
    if (!/[A-Za-z@`~]/.test(ch)) {
      if (this.escBuf.length > 32) this.escBuf = ""; // tronquer, ne jamais bloquer
      return;
    }
    const seq = this.escBuf;
    this.escBuf = "";
    const body = seq.slice(2, -1);
    const fin = seq[seq.length - 1];
    const nums = body.replace(/^[?]/, "").split(";").map((p) => {
      const n = parseInt(p, 10);
      return Number.isNaN(n) ? 0 : n;
    });
    const n = (d) => (nums[0] || 0) || d;
    switch (fin) {
      case "A": this.y = Math.max(0, this.y - n(1)); break;
      case "B": this.y = Math.min(this.rows - 1, this.y + n(1)); break;
      case "C": this.x = Math.min(this.cols - 1, this.x + n(1)); break;
      case "D": this.x = Math.max(0, this.x - n(1)); break;
      case "E": this.y = Math.min(this.rows - 1, this.y + n(1)); this.x = 0; break;
      case "F": this.y = Math.max(0, this.y - n(1)); this.x = 0; break;
      case "G": this.x = Math.min(this.cols - 1, Math.max(0, n(1) - 1)); break;
      case "H":
      case "f": {
        const r = Math.max(1, nums[0] || 1) - 1;
        const c = Math.max(1, nums[1] || 1) - 1;
        this.y = Math.min(this.rows - 1, r);
        this.x = Math.min(this.cols - 1, c);
        break;
      }
      case "J": this.eraseDisplay(nums[0] || 0); break;
      case "K": this.eraseLine(nums[0] || 0); break;
      case "m": this.sgr(nums); break;
      case "s": this.saved = { x: this.x, y: this.y }; break;
      case "u":
        if (this.saved) {
          this.x = this.saved.x;
          this.y = this.saved.y;
        }
        break;
      case "h":
      case "l":
        // dont ?25h/?25l (curseur visible/masqué)
        if (body.includes("25")) this.cursorVisible = fin === "h";
        break;
      default:
        break; // séquence inconnue : ignorée sans casser le flux
    }
    this.dirty = true;
  }

  execSingle(c) {
    switch (c) {
      case "7": this.saved = { x: this.x, y: this.y }; break;
      case "8":
        if (this.saved) {
          this.x = this.saved.x;
          this.y = this.saved.y;
        }
        break;
      case "M": // index inverse
        if (this.y > 0) this.y--;
        else {
          this.grid.pop();
          this.grid.unshift(this.newRow());
        }
        break;
      case "E": this.x = 0; this.lineFeed(); break;
      case "D": this.lineFeed(); break;
      case "c": this.reset(); break;
      default: break; // ( B, ) 0… : jeux de caractères ignorés
    }
    this.dirty = true;
  }

  eraseDisplay(mode) {
    if (mode === 2 || mode === 3) {
      for (let y = 0; y < this.rows; y++) this.grid[y] = this.newRow();
      this.x = 0;
      this.y = 0;
      if (mode === 3) this.backlog = [];
    } else if (mode === 1) {
      for (let y = 0; y < this.y; y++) this.grid[y] = this.newRow();
      for (let x = 0; x <= this.x; x++) this.grid[this.y][x] = blankCell();
    } else {
      for (let x = this.x; x < this.cols; x++) this.grid[this.y][x] = blankCell();
      for (let y = this.y + 1; y < this.rows; y++) this.grid[y] = this.newRow();
    }
  }

  eraseLine(mode) {
    if (mode === 2) {
      this.grid[this.y] = this.newRow();
    } else if (mode === 1) {
      for (let x = 0; x <= this.x; x++) this.grid[this.y][x] = blankCell();
    } else {
      for (let x = this.x; x < this.cols; x++) this.grid[this.y][x] = blankCell();
    }
  }

  sgr(nums) {
    if (nums.length === 0 || (nums.length === 1 && nums[0] === 0)) {
      this.fg = 7;
      this.bg = 0;
      this.bold = false;
      return;
    }
    for (const p of nums) {
      if (p === 0) {
        this.fg = 7;
        this.bg = 0;
        this.bold = false;
      } else if (p === 1) this.bold = true;
      else if (p === 22) this.bold = false;
      else if (p >= 30 && p <= 37) this.fg = p - 30;
      else if (p >= 90 && p <= 97) this.fg = p - 90 + 8;
      else if (p === 39) this.fg = 7;
      else if (p >= 40 && p <= 47) this.bg = p - 40;
      else if (p >= 100 && p <= 107) this.bg = p - 100 + 8;
      else if (p === 49) this.bg = 0;
    }
  }
}

function escHtml(s) {
  return s.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));
}

// TermView relie un Term au DOM : rendu par trames, saisie clavier,
// collage, défilement qui suit la sortie sauf remontée volontaire.
export class TermView {
  constructor(screen, onInput, cols = 80, rows = 24) {
    this.screen = screen;
    this.onInput = onInput;
    this.term = new Term(cols, rows);
    this.decoder = new TextDecoder();
    this.raf = 0;
    this.stick = true;
    screen.tabIndex = 0;
    screen.setAttribute("role", "textbox");
    screen.setAttribute("aria-label", "Terminal distant");
    screen.addEventListener("scroll", () => {
      const gap = screen.scrollHeight - screen.scrollTop - screen.clientHeight;
      this.stick = gap < 40;
    });
    screen.addEventListener("keydown", (e) => this.key(e));
    screen.addEventListener("paste", (e) => {
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData)?.getData("text") || "";
      if (text) this.onInput(text.replace(/\r?\n/g, "\r"));
    });
    screen.addEventListener("pointerdown", () => screen.focus({ preventScroll: true }));
    this.term.onBell = () => {
      screen.animate(
        [{ transform: "translateX(0)" }, { transform: "translateX(2px)" }, { transform: "translateX(0)" }],
        { duration: 90 }
      );
    };
    this.render();
  }

  feed(chunk) {
    const text = typeof chunk === "string" ? chunk : this.decoder.decode(chunk, { stream: true });
    this.term.write(text);
    this.schedule();
  }

  key(e) {
    const k = e.key;
    let seq = null;
    if (e.ctrlKey && !e.metaKey && !e.altKey) {
      const c = k.toLowerCase();
      if (c >= "a" && c <= "z" && c.length === 1) seq = String.fromCharCode(c.charCodeAt(0) - 96);
      else if (k === " ") seq = "\x00";
      else if (k === "[") seq = "\x1b";
    } else if (k === "Enter") seq = "\r";
    else if (k === "Backspace") seq = "\x7f";
    else if (k === "Tab") seq = "\t";
    else if (k === "Escape") seq = "\x1b";
    else if (k === "ArrowUp") seq = "\x1b[A";
    else if (k === "ArrowDown") seq = "\x1b[B";
    else if (k === "ArrowRight") seq = "\x1b[C";
    else if (k === "ArrowLeft") seq = "\x1b[D";
    else if (k === "Home") seq = "\x1b[H";
    else if (k === "End") seq = "\x1b[F";
    else if (k === "Delete") seq = "\x1b[3~";
    else if (k === "PageUp") seq = "\x1b[5~";
    else if (k === "PageDown") seq = "\x1b[6~";
    else if (k.length === 1 && !e.metaKey && !e.altKey) seq = k;
    if (seq !== null) {
      e.preventDefault();
      this.onInput(seq);
    }
  }

  focus() {
    this.screen.focus({ preventScroll: true });
  }

  schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  render() {
    const t = this.term;
    if (!t.dirty && this.rendered) return;
    t.dirty = false;
    this.rendered = true;
    const rows = [...t.backlog, ...t.grid];
    const cursorRow = t.backlog.length + t.y;
    let html = "";
    for (let i = 0; i < rows.length; i++) {
      html += this.renderRow(rows[i], i === cursorRow ? t.x : -1, t.cursorVisible && i === cursorRow);
    }
    this.screen.innerHTML = html;
    if (this.stick) this.screen.scrollTop = this.screen.scrollHeight;
  }

  renderRow(cells, cursorX, showCursor) {
    let html = '<div class="term-row">';
    let run = "";
    let style = "";
    const flush = () => {
      if (!run) return;
      html += style ? `<span style="${style}">${escHtml(run)}</span>` : escHtml(run);
      run = "";
    };
    for (let x = 0; x < cells.length; x++) {
      const c = cells[x];
      if (showCursor && x === cursorX) {
        flush();
        html += `<span class="term-cursor">${escHtml(c.ch)}</span>`;
        style = "";
        continue;
      }
      const fg = PALETTE[c.bold && c.fg < 8 ? c.fg + 8 : c.fg] || "#e8e4d8";
      const st = `color:${fg}` + (c.bg !== 0 ? `;background:${PALETTE[c.bg]}` : "")
        + (c.bold ? ";font-weight:700" : "");
      const plain = st === "color:#e8e4d8";
      if ((plain ? "" : st) !== style) {
        flush();
        style = plain ? "" : st;
      }
      run += c.ch;
    }
    if (showCursor && cursorX >= cells.length) {
      flush();
      html += '<span class="term-cursor"> </span>';
    } else {
      flush();
    }
    return html + "</div>";
  }

  dispose() {
    cancelAnimationFrame(this.raf);
  }
}
