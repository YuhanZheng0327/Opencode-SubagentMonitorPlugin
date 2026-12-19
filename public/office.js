import { drawPixelText, measurePixelText } from "./pixel-font.js";

export const SCENE_WIDTH = 560;
const BASE_HEIGHT = 372;
const WALL_H = 46;
const CELL_H = 104;

// Same system palette as the page UI (blue, green, orange, purple, pink, teal).
export const TEAM_COLORS = [
  { main: "#0071e3", light: "#5aa9ff", dark: "#004a99" },
  { main: "#34c759", light: "#7be495", dark: "#1e8a3c" },
  { main: "#ff9500", light: "#ffc266", dark: "#a85f00" },
  { main: "#6e5ae6", light: "#a79bf5", dark: "#4a3cb0" },
  { main: "#ff375f", light: "#ff8aa3", dark: "#b31f3f" },
  { main: "#30b0c7", light: "#7fd8e8", dark: "#1c7a8c" },
];

const HAIR = ["#2b211c", "#443027", "#61412f", "#1d1d1f", "#7a5338", "#a06a45", "#c79a6c", "#3a3350"];
const SKIN = ["#f4c9a3", "#e2aa7e", "#c88d63", "#f7d7bb", "#9c6b49"];
const MUGS = ["#ff375f", "#0071e3", "#ff9500", "#34c759", "#8e8e93", "#6e5ae6", "#30b0c7"];

const ACTIVE_ACTIVITIES = new Set([
  "thinking",
  "typing",
  "reading",
  "searching",
  "editing",
  "shell",
  "web",
  "delegating",
  "skill",
  "question",
  "planning",
  "browsing",
  "executing",
  "working",
  "drawing",
  "retry",
  "waiting_permission",
  "error",
]);

function hashString(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

function rgba(hex, alpha) {
  const value = hex.replace("#", "");
  const full = value.length === 3 ? value.split("").map((c) => c + c).join("") : value;
  const n = parseInt(full, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function rr(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function fillRR(ctx, color, x, y, w, h, r) {
  ctx.fillStyle = color;
  rr(ctx, Math.round(x), Math.round(y), Math.round(w), Math.round(h), r);
  ctx.fill();
}

function strokeRR(ctx, color, x, y, w, h, r, lineWidth = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  rr(ctx, Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w) - 1, Math.round(h) - 1, r);
  ctx.stroke();
}

export function computeLayout(count) {
  const n = Math.max(0, count);
  let cols = 4;
  if (n <= 1) cols = 1;
  else if (n <= 4) cols = 2;
  else if (n <= 6) cols = 3;
  else cols = 4;

  const rows = Math.max(1, Math.ceil(n / cols));
  const height = rows <= 1 ? 292 : rows === 2 ? 336 : rows === 3 ? BASE_HEIGHT : WALL_H + rows * CELL_H + 8;
  const cellW = (SCENE_WIDTH - 24) / cols;
  const top = WALL_H + (height - WALL_H - rows * CELL_H) / 2;
  const slots = [];
  for (let i = 0; i < n; i += 1) {
    const row = Math.floor(i / cols);
    const col = i % cols;
    const inRow = Math.min(cols, n - row * cols);
    const rowStart = (SCENE_WIDTH - inRow * cellW) / 2;
    slots.push({
      x: Math.round(rowStart + cellW * (col + 0.5)),
      y: Math.round(top + row * CELL_H + CELL_H / 2),
      row,
      col,
    });
  }
  return { cols, rows, height, slots };
}

export class OfficeScene {
  constructor(canvas, handlers = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.onSelect = handlers.onSelect || (() => {});
    this.onHover = handlers.onHover || (() => {});
    this.width = SCENE_WIDTH;
    this.height = BASE_HEIGHT;
    canvas.width = this.width;
    canvas.height = this.height;
    this.entities = new Map();
    this.rootColors = new Map();
    this.snapshot = { agents: [], stats: {} };
    this.selectedId = null;
    this.hoverId = null;
    this.running = false;
    this.lastFrame = 0;
    this.raf = 0;
    this.specks = this.makeSpecks();
    this.books = this.makeBooks();
    this._bind();
  }

  makeSpecks() {
    const list = [];
    let seed = 20261219;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 100; i += 1) {
      list.push({
        x: Math.floor(rand() * SCENE_WIDTH),
        y: Math.floor(rand() * 600),
        len: 2 + Math.floor(rand() * 4),
        dark: rand() > 0.5,
      });
    }
    return list;
  }

  makeBooks() {
    const colors = ["#0071e3", "#34c759", "#ff9500", "#6e5ae6", "#ff375f", "#30b0c7", "#5aa9ff", "#ffc266", "#8e8e93", "#d2d2d7"];
    const list = [];
    let seed = 77;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) >>> 0;
      return seed / 4294967296;
    };
    for (let shelf = 0; shelf < 2; shelf += 1) {
      let x = 18;
      while (x < 78) {
        const w = 3 + Math.floor(rand() * 3);
        const h = 9 + Math.floor(rand() * 5);
        if (x + w > 84) break;
        list.push({ x, y: 12 + shelf * 13 + (12 - h), w, h, color: colors[Math.floor(rand() * colors.length)], band: rand() > 0.6 });
        x += w + 1;
      }
    }
    return list;
  }

  _bind() {
    this._onMove = (event) => {
      const point = this.toLogical(event);
      if (!point) return;
      const id = this.hitTest(point.x, point.y);
      this.canvas.style.cursor = id ? "pointer" : "default";
      if (id !== this.hoverId) {
        this.hoverId = id;
        this.onHover(id ? { id, clientX: event.clientX, clientY: event.clientY } : null);
      } else if (id) {
        this.onHover({ id, clientX: event.clientX, clientY: event.clientY });
      }
    };
    this._onLeave = () => {
      if (this.hoverId) {
        this.hoverId = null;
        this.onHover(null);
      }
      this.canvas.style.cursor = "default";
    };
    this._onClick = (event) => {
      const point = this.toLogical(event);
      if (!point) return;
      const id = this.hitTest(point.x, point.y);
      this.onSelect(id || null);
    };
    this.canvas.addEventListener("mousemove", this._onMove);
    this.canvas.addEventListener("mouseleave", this._onLeave);
    this.canvas.addEventListener("click", this._onClick);
  }

  destroy() {
    this.stop();
    this.canvas.removeEventListener("mousemove", this._onMove);
    this.canvas.removeEventListener("mouseleave", this._onLeave);
    this.canvas.removeEventListener("click", this._onClick);
  }

  toLogical(event) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: ((event.clientX - rect.left) / rect.width) * this.width,
      y: ((event.clientY - rect.top) / rect.height) * this.height,
    };
  }

  hitTest(x, y) {
    let best = null;
    let bestDistance = Infinity;
    for (const entity of this.entities.values()) {
      if (entity.leavingAt) continue;
      const dx = x - entity.x;
      const dy = y - (entity.y + 2);
      if (Math.abs(dx) <= 42 && dy >= -48 && dy <= 46) {
        const distance = dx * dx + dy * dy;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = entity.id;
        }
      }
    }
    return best;
  }

  setState(snapshot) {
    this.snapshot = snapshot || { agents: [], stats: {} };
    const agents = [...(this.snapshot.agents || [])].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    const now = performance.now();

    const roots = agents.filter((agent) => agent.isRoot);
    this.rootColors = new Map();
    roots.forEach((root, index) => this.rootColors.set(root.id, TEAM_COLORS[index % TEAM_COLORS.length]));
    const missingRootIndex = new Map();
    for (const agent of agents) {
      const rootID = agent.rootID || agent.id;
      if (!this.rootColors.has(rootID)) {
        if (!missingRootIndex.has(rootID)) missingRootIndex.set(rootID, missingRootIndex.size);
        this.rootColors.set(rootID, TEAM_COLORS[(roots.length + missingRootIndex.get(rootID)) % TEAM_COLORS.length]);
      }
    }

    const layout = computeLayout(agents.length);
    if (layout.height !== this.height) {
      this.height = layout.height;
      this.canvas.height = layout.height;
    }

    const live = new Set();
    agents.forEach((agent, index) => {
      live.add(agent.id);
      const slot = layout.slots[index] || { x: this.width / 2, y: this.height / 2 };
      let entity = this.entities.get(agent.id);
      if (!entity) {
        const seed = hashString(agent.id);
        entity = {
          id: agent.id,
          x: slot.x + (seed % 2 ? 1 : -1) * 14,
          y: slot.y + 18,
          tx: slot.x,
          ty: slot.y,
          alpha: 0,
          leavingAt: 0,
          enteredAt: now,
          seed,
          agent,
          color: this.rootColors.get(agent.rootID || agent.id) || TEAM_COLORS[0],
          slotIndex: index,
        };
        this.entities.set(agent.id, entity);
      }
      entity.agent = agent;
      entity.tx = slot.x;
      entity.ty = slot.y;
      entity.slotIndex = index;
      entity.color = this.rootColors.get(agent.rootID || agent.id) || TEAM_COLORS[0];
      entity.leavingAt = 0;
    });

    for (const entity of this.entities.values()) {
      if (!live.has(entity.id) && !entity.leavingAt) entity.leavingAt = now;
    }
    if (this.selectedId && !live.has(this.selectedId)) this.selectedId = null;
  }

  setSelected(id) {
    this.selectedId = id || null;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastFrame = performance.now();
    const tick = (now) => {
      if (!this.running) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrame) / 1000));
      this.lastFrame = now;
      this.update(dt, now);
      this.render(now);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  update(dt) {
    for (const entity of [...this.entities.values()]) {
      entity.x += (entity.tx - entity.x) * Math.min(1, dt * 9);
      entity.y += (entity.ty - entity.y) * Math.min(1, dt * 9);
      if (Math.abs(entity.x - entity.tx) < 0.05) entity.x = entity.tx;
      if (Math.abs(entity.y - entity.ty) < 0.05) entity.y = entity.ty;
      if (entity.leavingAt) {
        entity.alpha -= dt * 2.6;
        if (entity.alpha <= 0) this.entities.delete(entity.id);
      } else {
        entity.alpha = Math.min(1, (entity.alpha ?? 0) + dt * 3.8);
      }
    }
  }

  render(now) {
    const ctx = this.ctx;
    const t = now / 1000;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, this.width, this.height);

    this.drawFloor(ctx, t);
    this.drawWall(ctx, t, Date.now());

    const live = [...this.entities.values()];
    for (const entity of live) this.drawRug(ctx, entity, t);
    this.drawLinks(ctx, t, now);

    const sorted = live.sort((a, b) => a.y - b.y || a.x - b.x);
    for (const entity of sorted) {
      const selected = entity.id === this.selectedId;
      const hovered = entity.id === this.hoverId;
      if (selected || hovered) this.drawSelection(ctx, entity, t, selected);
      this.drawEntity(ctx, entity, t);
      if (selected) this.drawSelectionCorners(ctx, entity, t);
    }

    for (const entity of sorted) {
      if (entity.leavingAt) continue;
      this.drawEffects(ctx, entity, t);
    }
  }

  // ---------------------------------------------------------------- background

  drawFloor(ctx, t) {
    const H = this.height;
    ctx.fillStyle = "#d7d0c4";
    ctx.fillRect(0, WALL_H, this.width, H - WALL_H);
    const plankH = 14;
    let row = 0;
    for (let y = WALL_H; y < H; y += plankH, row += 1) {
      const offset = (row % 2) * 28;
      for (let x = -offset - 28; x < this.width; x += 56) {
        const shade = (row * 3 + Math.round((x + 200) / 56)) % 4;
        ctx.fillStyle = shade === 0 ? "#dcd5ca" : shade === 1 ? "#d5cec2" : shade === 2 ? "#cfc7ba" : "#d9d2c6";
        ctx.fillRect(x, y, 56, plankH);
        ctx.fillStyle = "rgba(92, 78, 62, 0.28)";
        ctx.fillRect(x, y + plankH - 1, 56, 1);
        ctx.fillRect(x + 55, y, 1, plankH);
        ctx.fillStyle = "rgba(255, 255, 255, 0.32)";
        ctx.fillRect(x + 1, y + 1, 53, 1);
      }
    }
    for (const speck of this.specks) {
      const y = WALL_H + (speck.y % (H - WALL_H));
      ctx.fillStyle = speck.dark ? "rgba(92, 78, 62, 0.16)" : "rgba(255, 255, 255, 0.35)";
      ctx.fillRect(speck.x, y, speck.len, 1);
    }
    // soft shadow cast by the wall
    ctx.fillStyle = "rgba(20, 30, 50, 0.12)";
    ctx.fillRect(0, WALL_H, this.width, 3);
    ctx.fillStyle = "rgba(20, 30, 50, 0.05)";
    ctx.fillRect(0, WALL_H + 3, this.width, 3);
  }

  drawWall(ctx, t, now) {
    const W = this.width;
    ctx.fillStyle = "#dfe3ea";
    ctx.fillRect(0, 0, W, WALL_H);
    ctx.fillStyle = "#eef1f5";
    ctx.fillRect(0, 0, W, 3);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 3, W, 1);
    for (let x = 0; x < W; x += 40) {
      ctx.fillStyle = "rgba(30, 40, 60, 0.04)";
      ctx.fillRect(x, 4, 1, WALL_H - 8);
    }
    ctx.fillStyle = "#b8bfca";
    ctx.fillRect(0, WALL_H - 4, W, 1);
    ctx.fillStyle = "#c9ced7";
    ctx.fillRect(0, WALL_H - 3, W, 3);

    this.drawWindow(ctx, 102, 7, 94, 29, t, 1);
    this.drawWindow(ctx, 350, 7, 94, 29, t, 2);
    this.drawShelf(ctx, 14, 7, 78, 30, t);
    this.drawWhiteboard(ctx, 208, 6, 128, 32, t);
    this.drawClock(ctx, 500, 21, now);
    this.drawWallPlant(ctx, 466, 8);
  }

  drawWindow(ctx, x, y, w, h, t, variant) {
    ctx.fillStyle = "#aab2bf";
    ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    // daylight sky
    ctx.fillStyle = "#9fd0ff";
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = "#b9dfff";
    ctx.fillRect(x, y + 9, w, h - 9);
    ctx.fillStyle = "#d8efff";
    ctx.fillRect(x, y + 20, w, h - 20);
    // sun
    const sx = x + (variant === 1 ? w - 20 : 15);
    ctx.fillStyle = "#ffcc00";
    ctx.fillRect(sx, y + 5, 5, 5);
    ctx.fillRect(sx + 1, y + 4, 3, 1);
    ctx.fillRect(sx + 1, y + 10, 3, 1);
    ctx.fillStyle = "#ffe680";
    ctx.fillRect(sx + 1, y + 5, 2, 2);
    // drifting clouds
    const drift = (t * 1.6 + variant * 17) % (w + 20);
    const cloud = (cx, cy, scale) => {
      ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
      ctx.fillRect(cx, cy, 12 * scale, 3);
      ctx.fillRect(cx + 3, cy - 2, 7 * scale, 2);
      ctx.fillRect(cx - 2, cy + 1, 4, 2);
    };
    cloud(x + Math.round(drift) - 16, y + 7, 1);
    cloud(x + ((Math.round(drift) + 46 + variant * 9) % (w + 20)) - 12, y + 15, 0.8);
    // distant skyline
    const buildings = variant === 1 ? [6, 10, 7, 11, 8, 9, 6, 10, 8, 11, 7, 9, 8, 10, 7, 9] : [8, 11, 6, 9, 10, 7, 11, 8, 9, 6, 10, 8, 11, 7, 9, 10];
    let bx = x;
    let i = 0;
    while (bx < x + w) {
      const bw = 6 + ((i * 5 + variant * 3) % 5);
      const bh = 4 + buildings[i % buildings.length];
      const top = y + h - bh;
      ctx.fillStyle = i % 2 === 0 ? "#8fb1d6" : "#a1bedf";
      ctx.fillRect(bx, top, Math.min(bw, x + w - bx), bh);
      ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
      for (let wy = top + 2; wy < y + h - 1; wy += 3) {
        for (let wx = bx + 1; wx < bx + bw - 1; wx += 2) {
          if ((wx * 7 + wy * 3 + variant + i) % 5 === 0) ctx.fillRect(wx, wy, 1, 1);
        }
      }
      bx += bw;
      i += 1;
    }
    // mullions
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x + Math.floor(w / 2) - 1, y, 3, h);
    ctx.fillRect(x, y + Math.floor(h / 2) - 1, w, 3);
    // sill
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x - 3, y + h + 2, w + 6, 2);
    ctx.fillStyle = "#d2d2d7";
    ctx.fillRect(x - 3, y + h + 4, w + 6, 1);
  }

  drawShelf(ctx, x, y, w, h, t) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = "#b8bfca";
    ctx.fillRect(x, y, w, 1);
    ctx.fillRect(x, y + 14, w, 1);
    ctx.fillRect(x, y + h - 1, w, 1);
    ctx.fillRect(x, y + 1, 1, h - 2);
    ctx.fillRect(x + w - 1, y + 1, 1, h - 2);
    ctx.fillStyle = "#f2f2f7";
    ctx.fillRect(x + 1, y + 1, w - 2, 1);
    for (const book of this.books) {
      ctx.fillStyle = book.color;
      ctx.fillRect(x + book.x, y + book.y + 1, book.w, book.h);
      if (book.band) {
        ctx.fillStyle = "rgba(255,255,255,0.65)";
        ctx.fillRect(x + book.x, y + book.y + 3, book.w, 1);
      }
      ctx.fillStyle = "rgba(0,0,0,0.12)";
      ctx.fillRect(x + book.x + book.w - 1, y + book.y + 1, 1, book.h);
    }
    // compact network device with status LEDs
    ctx.fillStyle = "#e5e5ea";
    ctx.fillRect(x + 52, y + 20, 20, 8);
    ctx.fillStyle = "#c7c7cc";
    ctx.fillRect(x + 52, y + 20, 20, 1);
    ctx.fillRect(x + 52, y + 27, 20, 1);
    const leds = ["#34c759", "#ff9500", "#0071e3", "#ff3b30"];
    for (let i = 0; i < 4; i += 1) {
      const on = Math.sin(t * (2.2 + i * 0.9) + i * 1.3) > -0.1;
      ctx.fillStyle = on ? leds[i] : "#d2d2d7";
      ctx.fillRect(x + 55 + i * 4, y + 23, 2, 2);
    }
    ctx.fillStyle = "#8e8e93";
    ctx.fillRect(x + 53, y + 16, 1, 4);
    ctx.fillRect(x + 69, y + 16, 1, 4);
    // small potted plant
    ctx.fillStyle = "#e5e5ea";
    ctx.fillRect(x + 2, y + 19, 7, 5);
    ctx.fillStyle = "#c7c7cc";
    ctx.fillRect(x + 2, y + 19, 7, 1);
    ctx.fillStyle = "#2f9e58";
    ctx.fillRect(x + 3, y + 16, 2, 4);
    ctx.fillRect(x + 5, y + 15, 2, 5);
    ctx.fillStyle = "#5ecb82";
    ctx.fillRect(x + 4, y + 14, 2, 2);
  }

  drawWhiteboard(ctx, x, y, w, h) {
    ctx.fillStyle = "#aab2bf";
    ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = "#fbfbfd";
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = "#e5e5ea";
    ctx.fillRect(x, y + h - 1, w, 1);
    // header lines
    ctx.fillStyle = "#1d1d1f";
    ctx.fillRect(x + 6, y + 4, 26, 2);
    ctx.fillStyle = "#8e8e93";
    ctx.fillRect(x + 6, y + 8, 16, 1);
    // flow diagram
    ctx.fillStyle = "#bfdcff";
    ctx.fillRect(x + 40, y + 5, 12, 7);
    ctx.fillStyle = "#c9f2d5";
    ctx.fillRect(x + 62, y + 5, 12, 7);
    ctx.fillStyle = "#ffd9a8";
    ctx.fillRect(x + 82, y + 5, 14, 7);
    ctx.fillStyle = "#8e8e93";
    ctx.fillRect(x + 52, y + 8, 10, 1);
    ctx.fillRect(x + 74, y + 8, 8, 1);
    ctx.fillStyle = "#e5e5ea";
    ctx.fillRect(x + 6, y + 19, 22, 6);
    ctx.fillStyle = "#d7f5e0";
    ctx.fillRect(x + 36, y + 19, 26, 6);
    ctx.fillStyle = "#c7c7cc";
    ctx.fillRect(x + 17, y + 15, 1, 4);
    ctx.fillRect(x + 49, y + 12, 1, 7);
    // sticky notes
    const notes = [
      [x + 74, y + 18, "#ffe28a"],
      [x + 88, y + 20, "#ffc7d4"],
      [x + 102, y + 16, "#bdeccd"],
      [x + 114, y + 21, "#bfdcff"],
    ];
    for (const [nx, ny, color] of notes) {
      ctx.fillStyle = color;
      ctx.fillRect(nx, ny, 8, 8);
      ctx.fillStyle = "rgba(60,60,67,0.35)";
      ctx.fillRect(nx + 1, ny + 2, 5, 1);
      ctx.fillRect(nx + 1, ny + 4, 4, 1);
    }
    // tray with markers
    ctx.fillStyle = "#d2d2d7";
    ctx.fillRect(x + 6, y + h, w - 12, 2);
    ctx.fillStyle = "#ff3b30";
    ctx.fillRect(x + 14, y + h - 1, 8, 1);
    ctx.fillStyle = "#0071e3";
    ctx.fillRect(x + 26, y + h - 1, 8, 1);
  }

  drawWallPlant(ctx, x, y) {
    ctx.fillStyle = "#e5e5ea";
    ctx.fillRect(x + 2, y + 18, 12, 9);
    ctx.fillStyle = "#d2d2d7";
    ctx.fillRect(x + 2, y + 18, 12, 2);
    ctx.fillStyle = "#2f9e58";
    ctx.fillRect(x + 4, y + 9, 3, 9);
    ctx.fillRect(x + 8, y + 6, 3, 12);
    ctx.fillRect(x + 11, y + 11, 3, 7);
    ctx.fillStyle = "#5ecb82";
    ctx.fillRect(x + 6, y + 4, 3, 5);
    ctx.fillRect(x + 10, y + 8, 2, 3);
  }

  drawClock(ctx, cx, cy, now) {
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(cx, cy, 11.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#c9ced8";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 11, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#c7c7cc";
    for (let i = 0; i < 12; i += 1) {
      const angle = (i / 12) * Math.PI * 2;
      ctx.fillRect(Math.round(cx + Math.sin(angle) * 8 - 0.5), Math.round(cy - Math.cos(angle) * 8 - 0.5), 1, 1);
    }
    const date = new Date(now);
    const hours = (date.getHours() % 12) + date.getMinutes() / 60;
    const minutes = date.getMinutes();
    const hourAngle = (hours / 12) * Math.PI * 2;
    const minuteAngle = (minutes / 60) * Math.PI * 2;
    ctx.strokeStyle = "#1d1d1f";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.sin(hourAngle) * 4.5, cy - Math.cos(hourAngle) * 4.5);
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.sin(minuteAngle) * 7, cy - Math.cos(minuteAngle) * 7);
    ctx.stroke();
    ctx.fillStyle = "#ff3b30";
    ctx.fillRect(cx - 1, cy - 1, 2, 2);
  }

  // ---------------------------------------------------------------- agents

  isActive(agent) {
    return ACTIVE_ACTIVITIES.has(agent.activity) || agent.status === "busy" || agent.status === "retry";
  }

  drawRug(ctx, entity) {
    const { x, y, agent, color } = entity;
    const active = this.isActive(agent);
    const lead = agent.isRoot;
    const w = lead ? 104 : 90;
    const h = lead ? 88 : 82;
    const rx = x - w / 2;
    const ry = y - 42;
    fillRR(ctx, rgba(color.main, lead ? 0.17 : 0.09), rx, ry, w, h, 14);
    strokeRR(ctx, rgba(color.main, active ? 0.62 : 0.3), rx + 0.5, ry + 0.5, w - 1, h - 1, 14, 1);
    if (lead) {
      strokeRR(ctx, rgba(color.main, active ? 0.32 : 0.16), rx + 5.5, ry + 5.5, w - 11, h - 11, 10, 1);
    }
    ctx.fillStyle = rgba(color.main, lead ? 0.14 : 0.08);
    if (lead) {
      ctx.fillRect(rx + 14, ry + 8, w - 28, 1);
      ctx.fillRect(rx + 14, ry + h - 9, w - 28, 1);
    }
  }

  drawLinks(ctx, t, now) {
    const nowMs = Date.now();
    for (const child of this.entities.values()) {
      if (child.leavingAt) continue;
      const { agent } = child;
      if (!agent.parentID) continue;
      const parent = this.entities.get(agent.parentID);
      if (!parent || parent.leavingAt) continue;
      const parentDelegating = parent.agent.activity === "delegating";
      const childBusy = this.isActive(agent);
      const justSpawned = nowMs - (agent.createdAt || 0) < 1800;
      if (!parentDelegating && !childBusy && !justSpawned) continue;

      const color = parent.color;
      const x0 = parent.x + 28;
      const y0 = parent.y - 8;
      const x1 = child.x;
      const y1 = child.y - 36;
      const midX = (x0 + x1) / 2;
      const midY = (y0 + y1) / 2 - 22;

      ctx.save();
      ctx.strokeStyle = rgba(color.main, parentDelegating ? 0.6 : 0.28);
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.lineDashOffset = -t * 14;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(midX, midY, x1, y1);
      ctx.stroke();
      ctx.restore();

      if (parentDelegating && agent.status !== "idle") {
        const u = (t * 0.55 + (child.seed % 10) / 10) % 1;
        const inv = 1 - u;
        const px = inv * inv * x0 + 2 * inv * u * midX + u * u * x1;
        const py = inv * inv * y0 + 2 * inv * u * midY + u * u * y1;
        this.drawFolder(ctx, Math.round(px) - 5, Math.round(py) - 4, color.main);
      }
    }
  }

  drawFolder(ctx, x, y, accent = "#6e5ae6") {
    fillRR(ctx, "rgba(30, 40, 60, 0.12)", x + 0.5, y + 1.5, 11, 8, 2);
    fillRR(ctx, "#ffffff", x, y, 11, 8, 2);
    ctx.fillStyle = accent;
    ctx.fillRect(x + 2, y + 1, 5, 2);
    ctx.fillStyle = rgba(accent, 0.25);
    ctx.fillRect(x + 2, y + 4, 7, 1);
    ctx.fillRect(x + 2, y + 6, 5, 1);
  }

  drawSelection(ctx, entity, t, selected) {
    if (!selected) return;
    const pulse = 0.45 + 0.3 * Math.sin(t * 3.2);
    strokeRR(ctx, rgba("#0071e3", pulse), entity.x - 46, entity.y - 43, 92, 88, 15, 1.5);
  }

  drawSelectionCorners(ctx, entity, t) {
    const x = Math.round(entity.x);
    const y = Math.round(entity.y);
    const color = "#0071e3";
    const cx0 = x - 45;
    const cx1 = x + 45;
    const cy0 = y - 44;
    const cy1 = y + 46;
    ctx.fillStyle = color;
    const L = 7;
    ctx.fillRect(cx0, cy0, L, 2);
    ctx.fillRect(cx0, cy0, 2, L);
    ctx.fillRect(cx1 - L + 1, cy0, L, 2);
    ctx.fillRect(cx1 - 1, cy0, 2, L);
    ctx.fillRect(cx0, cy1 - 1, L, 2);
    ctx.fillRect(cx0, cy1 - L + 1, 2, L);
    ctx.fillRect(cx1 - L + 1, cy1 - 1, L, 2);
    ctx.fillRect(cx1 - 1, cy1 - L + 1, 2, L);
    if (Math.sin(t * 5) > -0.5) {
      const py = cy0 - 8 + Math.round(Math.sin(t * 6) * 1.5);
      ctx.fillRect(x - 3, py, 6, 2);
      ctx.fillRect(x - 2, py + 2, 4, 2);
      ctx.fillRect(x - 1, py + 4, 2, 1);
    }
  }

  drawEntity(ctx, entity, t) {
    const a = entity.agent;
    const color = entity.color;
    const x = Math.round(entity.x);
    const y = Math.round(entity.y);
    const seed = entity.seed;
    const phase = (seed % 100) * 0.0628;
    const active = this.isActive(a);
    const waiting = a.activity === "waiting_permission";
    const error = a.activity === "error" || a.status === "error" || a.activity === "retry";
    const idle = !active && !waiting && !error;
    const activity = waiting ? "waiting_permission" : a.activity;
    const bob = active && Math.sin(t * 3.6 + phase) > 0.35 ? -1 : 0;
    const typing = activity === "typing";
    const hair = HAIR[seed % HAIR.length];
    const skin = SKIN[(seed >> 3) % SKIN.length];
    const mug = MUGS[(seed >> 5) % MUGS.length];

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, entity.alpha ?? 1));

    // soft shadows
    ctx.fillStyle = "rgba(30, 40, 60, 0.16)";
    ctx.fillRect(x - 33, y - 22, 66, 30);
    fillRR(ctx, "rgba(30, 40, 60, 0.12)", x - 14, y + 4, 28, 27, 7);

    // ---- desk (white, hairline edge) ----
    fillRR(ctx, "#9fa4ad", x - 34, y - 31, 68, 33, 4);
    fillRR(ctx, "#ffffff", x - 33, y - 30, 66, 30, 3);
    ctx.fillStyle = "#f5f5f7";
    ctx.fillRect(x - 31, y - 29, 62, 1);
    ctx.fillStyle = "#e5e5ea";
    ctx.fillRect(x - 32, y - 2, 64, 1);
    ctx.fillStyle = "#aeb3bd";
    ctx.fillRect(x - 33, y - 1, 66, 1);

    // paper stack
    const completed = a.recentSteps.filter((step) => step.status === "success").length + (a.isRoot ? 1 : 0);
    const sheets = Math.min(5, completed);
    for (let i = 0; i < sheets; i += 1) {
      ctx.fillStyle = i % 2 === 0 ? "#ffffff" : "#f2f2f7";
      ctx.fillRect(x - 29 + (i % 2), y - 26 - i * 1, 11, 2);
      ctx.fillStyle = "#d2d2d7";
      ctx.fillRect(x - 29 + (i % 2), y - 25 - i * 1, 11, 1);
    }
    if (sheets > 0) {
      ctx.fillStyle = "#8e8e93";
      ctx.fillRect(x - 27, y - 25, 6, 1);
    }

    // mug + steam
    const mx = x - 27;
    const my = y - 14;
    ctx.fillStyle = mug;
    ctx.fillRect(mx + 5, my + 1, 2, 3);
    ctx.fillStyle = "#f2f2f7";
    ctx.fillRect(mx, my, 5, 5);
    ctx.fillStyle = mug;
    ctx.fillRect(mx, my, 5, 2);
    ctx.fillRect(mx, my + 4, 5, 1);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(mx + 1, my, 3, 1);
    if (idle) this.drawSteam(ctx, mx + 2, my - 3, t, phase);

    // sticky notes
    ctx.fillStyle = "#ffe28a";
    ctx.fillRect(x - 29, y - 18, 4, 4);
    ctx.fillStyle = "rgba(120, 90, 20, 0.35)";
    ctx.fillRect(x - 28, y - 17, 2, 1);

    // small desk plant
    const sway = Math.round(Math.sin(t * 1.8 + phase) * 0.6);
    ctx.fillStyle = "#e5e5ea";
    ctx.fillRect(x + 22, y - 20, 6, 5);
    ctx.fillStyle = "#d2d2d7";
    ctx.fillRect(x + 22, y - 20, 6, 1);
    ctx.fillStyle = "#2f9e58";
    ctx.fillRect(x + 23, y - 24, 2, 5);
    ctx.fillRect(x + 25 + sway, y - 25, 2, 6);
    ctx.fillStyle = "#5ecb82";
    ctx.fillRect(x + 24 + sway, y - 27, 2, 3);

    // keyboard + mouse (silver / white, matching the page surfaces)
    fillRR(ctx, "#e5e5ea", x - 13, y - 10, 26, 7, 1.5);
    ctx.fillStyle = "#ffffff";
    for (let ky = 0; ky < 2; ky += 1) {
      for (let kx = 0; kx < 9; kx += 1) {
        if ((kx + ky * 2 + seed) % 7 === 0) continue;
        ctx.fillRect(x - 11 + kx * 2, y - 8 + ky * 2, 1, 1);
      }
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x - 5, y - 6, 10, 1);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x + 17, y - 8, 3, 4);
    ctx.fillStyle = "#c7c7cc";
    ctx.fillRect(x + 17, y - 8, 3, 1);

    // ---- monitor (dark, Apple-like) ----
    const screenColor = this.screenColor(activity);
    const glow = 0.12 + 0.06 * Math.sin(t * 4 + phase);
    ctx.fillStyle = rgba(screenColor, active ? glow : 0.04);
    ctx.fillRect(x - 19, y - 43, 38, 21);
    fillRR(ctx, "#1d1d1f", x - 15, y - 39, 30, 12, 2.5);
    ctx.fillStyle = "#3a3a3c";
    ctx.fillRect(x - 15, y - 39, 30, 1);
    ctx.fillStyle = "#000000";
    ctx.fillRect(x - 2, y - 28, 4, 1);
    this.drawScreen(ctx, x - 13, y - 37, 26, 8, activity, t, phase, a, screenColor);
    ctx.fillStyle = active ? "#34c759" : "#636366";
    ctx.fillRect(x + 12, y - 29, 1, 1);

    // ---- chair (light gray) ----
    fillRR(ctx, "#aeb3bd", x - 12, y + 2, 24, 28, 6);
    fillRR(ctx, "#eceef2", x - 9, y + 5, 18, 19, 5);
    ctx.fillStyle = "#c7c7cc";
    ctx.fillRect(x - 6, y + 26, 12, 2);

    // ---- character ----
    const cy = y + bob;
    fillRR(ctx, color.main, x - 9, cy + 7, 18, 14, 5);
    ctx.fillStyle = color.light;
    ctx.fillRect(x - 6, cy + 8, 12, 1);
    ctx.fillStyle = color.dark;
    ctx.fillRect(x - 9, cy + 17, 18, 3);

    const leftHand = typing ? Math.round(Math.sin(t * 18 + phase) * 1.2) : 0;
    const rightHand = typing ? Math.round(Math.sin(t * 18 + phase + Math.PI) * 1.2) : 0;
    const leftHandY = y - 3 + leftHand;
    const rightHandY = y - 3 + rightHand;
    ctx.fillStyle = color.dark;
    ctx.fillRect(x - 9, cy + 6, 3, 7);
    ctx.fillRect(x - 8, cy + 1, 3, 6);
    ctx.fillRect(x + 6, cy + 6, 3, 7);
    ctx.fillRect(x + 5, cy + 1, 3, 6);
    ctx.fillStyle = skin;
    if (waiting) {
      ctx.fillStyle = color.dark;
      ctx.fillRect(x + 8, cy - 2, 3, 9);
      ctx.fillStyle = skin;
      ctx.fillRect(x + 8, cy - 6 + Math.round(Math.sin(t * 9) > 0 ? -1 : 0), 4, 5);
      ctx.fillRect(x - 7, y - 2, 4, 3);
    } else {
      ctx.fillRect(x - 8, leftHandY, 4, 4);
      ctx.fillRect(x + 4, rightHandY, 4, 4);
      ctx.fillStyle = "rgba(0,0,0,0.12)";
      ctx.fillRect(x - 7, leftHandY + 3, 3, 1);
      ctx.fillRect(x + 4, rightHandY + 3, 3, 1);
    }

    // head, top-down
    const hy = cy + 17;
    ctx.fillStyle = "rgba(30, 40, 60, 0.1)";
    ctx.beginPath();
    ctx.arc(x, hy + 2, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.arc(x, hy, 6.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(x - 7, hy - 1, 2, 3);
    ctx.fillRect(x + 5, hy - 1, 2, 3);
    ctx.fillStyle = hair;
    ctx.beginPath();
    ctx.arc(x, hy - 0.5, 5.9, Math.PI * 0.95, Math.PI * 2.05);
    ctx.lineTo(x + 5, hy + 3);
    ctx.quadraticCurveTo(x + 2, hy + 1, x, hy + 1);
    ctx.quadraticCurveTo(x - 2, hy + 1, x - 5, hy + 3);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = skin;
    ctx.fillRect(x - 2, hy - 6, 4, 2);
    ctx.fillStyle = "rgba(0,0,0,0.12)";
    ctx.fillRect(x - 1, hy - 7, 2, 1);
    ctx.fillStyle = "rgba(255,255,255,0.28)";
    ctx.fillRect(x - 3, hy - 4, 2, 1);
    if (active && !error) {
      ctx.fillStyle = "#1d1d1f";
      ctx.fillRect(x - 7, hy - 1, 2, 4);
      ctx.fillRect(x + 5, hy - 1, 2, 4);
      ctx.fillStyle = color.light;
      ctx.fillRect(x - 8, hy, 1, 2);
      ctx.fillRect(x + 7, hy, 1, 2);
      if (typing || activity === "editing" || activity === "shell") {
        ctx.fillRect(x - 6, hy - 3, 12, 1);
      }
    }
    if (seed % 5 === 0) {
      ctx.fillStyle = hair;
      ctx.beginPath();
      ctx.arc(x + 3, hy - 5, 2.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (seed % 7 === 0 && active) {
      ctx.fillStyle = color.dark;
      ctx.fillRect(x - 5, hy - 5, 10, 2);
      ctx.fillRect(x - 3, hy - 6, 6, 1);
    }

    // ---- nameplate (white pill with team color) ----
    const label = this.agentLabel(a);
    const plateW = measurePixelText(label) + 16;
    const plateX = x - Math.floor(plateW / 2);
    const plateY = y + 34;
    fillRR(ctx, "rgba(30, 40, 60, 0.16)", plateX + 0.5, plateY + 1.5, plateW, 11, 4);
    fillRR(ctx, "#ffffff", plateX, plateY, plateW, 11, 4);
    strokeRR(ctx, active ? color.main : "rgba(60, 60, 67, 0.28)", plateX, plateY, plateW, 11, 4, 1);
    ctx.fillStyle = color.main;
    if (a.isRoot) {
      ctx.fillRect(plateX + 4, plateY + 4, 4, 4);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(plateX + 5, plateY + 5, 2, 2);
    } else {
      ctx.fillRect(plateX + 5, plateY + 4, 3, 3);
    }
    drawPixelText(ctx, label, plateX + 10, plateY + 2, active ? "#1d1d1f" : "#48484a");

    // ---- activity bubble ----
    const bubble = this.effectiveBubble(a);
    if (bubble) this.drawBubble(ctx, x, y, bubble, t, phase, waiting);
    if (activity === "retry") {
      ctx.strokeStyle = "#ff9500";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x + 20, y - 20, 5, t * 4, t * 2.6 + Math.PI * 1.4);
      ctx.stroke();
    }
    if (idle) this.drawIdleIcon(ctx, x, y, t, phase, a);

    ctx.restore();
  }

  effectiveBubble(agent) {
    if (agent.activity === "waiting_permission") return "waiting_permission";
    if (agent.activity === "error" || agent.status === "error") return "error";
    if (agent.status === "retry") return "retry";
    if (agent.activity === "idle") {
      const outcome = agent.lastOutcome;
      const wallNow = Date.now();
      if (outcome && outcome.status === "success" && wallNow - outcome.at < 4200 && wallNow >= outcome.at - 1000) {
        return "success";
      }
      return null;
    }
    return agent.activity;
  }

  agentLabel(agent) {
    const raw = String(agent.agent || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const base = raw || (agent.isRoot ? "LEAD" : "SUB");
    return base.length > 9 ? base.slice(0, 9) : base;
  }

  screenColor(activity) {
    switch (activity) {
      case "typing":
      case "thinking":
        return "#64d2ff";
      case "editing":
      case "retry":
        return "#ff9500";
      case "shell":
        return "#34c759";
      case "reading":
      case "searching":
      case "web":
      case "browsing":
        return "#5aa9ff";
      case "delegating":
        return "#a79bf5";
      case "error":
      case "waiting_permission":
        return "#ff453a";
      default:
        return "#8e8e93";
    }
  }

  drawScreen(ctx, x, y, w, h, activity, t, phase, agent, color) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = "#1c1c1e";
    ctx.fillRect(x, y, w, h);

    if (activity === "idle") {
      const outcome = agent.lastOutcome;
      const freshSuccess = outcome && outcome.status === "success" && Date.now() - outcome.at < 4200;
      if (freshSuccess) {
        ctx.fillStyle = "#34c759";
        ctx.fillRect(x + 2, y + 5, 2, 2);
        ctx.fillRect(x + 4, y + 7, 2, 2);
        ctx.fillRect(x + 6, y + 5, 2, 2);
        ctx.fillRect(x + 8, y + 3, 2, 2);
        ctx.fillRect(x + 10, y + 1, 2, 2);
      } else {
        ctx.fillStyle = "#3a3a3c";
        ctx.fillRect(x + ((Math.floor(t * 3 + phase) * 5) % w), y + 3, 2, 2);
        ctx.fillStyle = "#48484a";
        ctx.fillRect(x + w - 5, y + 2, 1, 1);
        ctx.fillStyle = "#30b0c7";
        ctx.fillRect(x + 2, y + 6, 2, 1);
      }
      ctx.restore();
      return;
    }

    if (activity === "thinking") {
      for (let i = 0; i < 3; i += 1) {
        const on = Math.sin(t * 5 + phase + i * 1.1) > 0.1;
        ctx.fillStyle = on ? "#64d2ff" : "#1e3a5f";
        ctx.fillRect(x + 4 + i * 5, y + 3, 3, 2);
      }
      ctx.fillStyle = "#1e3a5f";
      ctx.fillRect(x + 2, y + 6, 14, 1);
      ctx.restore();
      return;
    }

    if (activity === "typing") {
      const lines = [
        [2, "#64d2ff", 10],
        [4, "#a79bf5", 14],
        [6, "#ff9f0a", 8],
      ];
      for (let i = 0; i < lines.length; i += 1) {
        const [ly, lc, maxLen] = lines[i];
        ctx.fillStyle = lc;
        const len = 2 + ((Math.floor(t * 5 + phase + i * 2) + i * 3) % (maxLen - 2));
        ctx.fillRect(x + 2, y + ly, len, 1);
        if (i === 2) {
          ctx.fillStyle = Math.sin(t * 9) > 0 ? "#ffffff" : "#636366";
          ctx.fillRect(x + 3 + len, y + ly, 2, 2);
        }
      }
      ctx.restore();
      return;
    }

    if (activity === "editing") {
      const progress = 0.35 + 0.4 * (0.5 + 0.5 * Math.sin(t * 3 + phase));
      ctx.fillStyle = "#ff9500";
      ctx.fillRect(x + 2, y + 2, Math.round((w - 4) * progress), 2);
      ctx.fillStyle = "#5c3b00";
      ctx.fillRect(x + 2, y + 5, w - 4, 2);
      ctx.fillStyle = "#ffd60a";
      ctx.fillRect(x + 2, y + 5, Math.round((w - 4) * progress), 1);
      ctx.restore();
      return;
    }

    if (activity === "shell") {
      drawPixelText(ctx, ">", x + 3, y + 1, "#34c759");
      if (Math.sin(t * 10 + phase) > -0.2) {
        ctx.fillStyle = "#34c759";
        ctx.fillRect(x + 10, y + 6, 4, 2);
      }
      ctx.fillStyle = "#1e8a3c";
      ctx.fillRect(x + 16, y + 2, 2 + Math.floor(3 * (0.5 + 0.5 * Math.sin(t * 4 + phase))), 1);
      ctx.fillRect(x + 16, y + 4, 6, 1);
      ctx.restore();
      return;
    }

    if (activity === "delegating") {
      ctx.fillStyle = "#a79bf5";
      ctx.fillRect(x + 8, y + 3, 9, 5);
      ctx.fillRect(x + 8, y + 2, 4, 2);
      ctx.fillStyle = "#6e5ae6";
      ctx.fillRect(x + 10, y + 5, 5, 1);
      ctx.restore();
      return;
    }

    if (activity === "error" || activity === "waiting_permission" || activity === "retry") {
      const flash = activity === "retry" ? 1 : Math.sin(t * 9) > 0 ? 1 : 0.55;
      ctx.fillStyle = activity === "retry" ? "#5c3b00" : `rgba(255, 69, 58, ${flash})`;
      ctx.fillRect(x, y, w, h);
      if (activity === "retry") drawPixelText(ctx, "R", x + 11, y + 1, "#ffd60a");
      else if (activity === "waiting_permission") drawPixelText(ctx, "!", x + 11, y + 1, "#ffffff");
      else drawPixelText(ctx, "X", x + 11, y + 1, "#ffffff");
      ctx.restore();
      return;
    }

    if (activity === "reading" || activity === "searching" || activity === "web" || activity === "browsing") {
      const scroll = Math.floor(t * 3 + phase) % 6;
      for (let i = 0; i < 3; i += 1) {
        ctx.fillStyle = i === scroll % 3 ? "#bfdcff" : "#3f8cff";
        ctx.fillRect(x + 2, y + 1 + i * 2, w - 4 - ((i + scroll) % 3) * 3, 1);
      }
      ctx.fillStyle = "#5aa9ff";
      ctx.fillRect(x + 2, y + 7, Math.max(4, (w - 4) * 0.45), 1);
      ctx.restore();
      return;
    }

    if (activity === "skill" || activity === "planning" || activity === "question") {
      ctx.fillStyle = "#a79bf5";
      ctx.fillRect(x + 2, y + 2, 5, 1);
      ctx.fillRect(x + 2, y + 4, 9, 1);
      ctx.fillRect(x + 2, y + 6, 6, 1);
      ctx.fillStyle = "#ff9f0a";
      ctx.fillRect(x + 17, y + 2, 4, 4);
      ctx.restore();
      return;
    }

    for (let i = 0; i < 3; i += 1) {
      ctx.fillStyle = i === 0 ? "#64d2ff" : i === 1 ? "#5aa9ff" : "#0071e3";
      const len = 6 + ((Math.floor(t * 4 + phase + i * 3) + i * 5) % (w - 10));
      ctx.fillRect(x + 2, y + 1 + i * 2, Math.min(len, w - 4), 1);
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x + 2, y + 7, 3, 1);
    ctx.restore();
  }

  drawBubble(ctx, x, y, activity, t, phase, waiting) {
    const bx = x + 11;
    const by = y - 49;
    const w = 17;
    const h = 14;
    let bg = "#ffffff";
    let border = "rgba(60, 60, 67, 0.34)";
    let fg = "#1d1d1f";
    if (activity === "waiting_permission" || activity === "error") {
      bg = "#ff3b30";
      border = "#c4271d";
      fg = "#ffffff";
    } else if (activity === "success") {
      bg = "#34c759";
      border = "#1e8a3c";
      fg = "#ffffff";
    } else if (activity === "delegating") {
      bg = "#f1eeff";
      border = "#6e5ae6";
    } else if (activity === "shell") {
      bg = "#eaf9ee";
      border = "#1e8a3c";
    } else if (activity === "searching" || activity === "web" || activity === "browsing") {
      bg = "#eaf4ff";
      border = "#0071e3";
    } else if (activity === "editing") {
      bg = "#fff4e5";
      border = "#b26500";
    } else if (activity === "thinking") {
      bg = "#eef7ff";
      border = "#0071e3";
    } else if (activity === "retry") {
      bg = "#fff4e5";
      border = "#b26500";
    }
    const pulse = waiting && Math.sin(t * 8) > 0 ? 1 : 0;
    fillRR(ctx, bg, bx - pulse, by - pulse, w + pulse * 2, h + pulse * 2, 4.5);
    strokeRR(ctx, border, bx - pulse, by - pulse, w + pulse * 2, h + pulse * 2, 4.5, 1);
    ctx.fillStyle = bg;
    ctx.fillRect(bx + 3, by + h - 1, 2, 1);
    ctx.fillRect(bx + 2, by + h, 1, 1);
    ctx.fillRect(bx + 3, by + h - 3, 1, 2);
    ctx.fillStyle = border;
    ctx.fillRect(bx + 5, by + h - 1, 1, 1);
    ctx.fillRect(bx + 4, by + h, 1, 1);

    const ix = bx + 4;
    const iy = by + 3;
    switch (activity) {
      case "thinking": {
        for (let i = 0; i < 3; i += 1) {
          const on = Math.sin(t * 5 + phase + i * 1.2) > 0.1;
          ctx.fillStyle = on ? "#0071e3" : "#b3d7ff";
          const size = i === 1 && on ? 3 : 2;
          ctx.fillRect(ix + i * 3 + (i === 1 && on ? -0.5 : 0), iy + (size === 3 ? 2 : 3), size, size);
        }
        break;
      }
      case "typing": {
        drawPixelText(ctx, "A", ix + 1, iy, "#1d1d1f");
        ctx.fillStyle = Math.sin(t * 10) > 0 ? "#0071e3" : "#eef7ff";
        ctx.fillRect(ix + 8, iy, 1, 7);
        break;
      }
      case "reading": {
        ctx.fillStyle = "#8e8e93";
        ctx.fillRect(ix, iy + 1, 9, 7);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(ix + 1, iy + 1, 3, 5);
        ctx.fillRect(ix + 5, iy + 1, 3, 5);
        ctx.fillStyle = "#c7c7cc";
        ctx.fillRect(ix + 1, iy + 3, 3, 1);
        ctx.fillRect(ix + 5, iy + 3, 3, 1);
        break;
      }
      case "searching": {
        ctx.fillStyle = "#0071e3";
        ctx.fillRect(ix + 1, iy, 3, 1);
        ctx.fillRect(ix + 1, iy + 4, 3, 1);
        ctx.fillRect(ix, iy + 1, 1, 3);
        ctx.fillRect(ix + 4, iy + 1, 1, 3);
        ctx.fillRect(ix + 5, iy + 5, 2, 2);
        ctx.fillRect(ix + 7, iy + 7, 1, 1);
        break;
      }
      case "editing": {
        ctx.fillStyle = "#8e8e93";
        ctx.fillRect(ix + 3, iy, 6, 3);
        ctx.fillStyle = "#c7c7cc";
        ctx.fillRect(ix + 3, iy, 6, 1);
        ctx.fillStyle = "#b26500";
        ctx.fillRect(ix + 4, iy + 3, 2, 2);
        ctx.fillRect(ix + 3, iy + 5, 2, 2);
        ctx.fillRect(ix + 2, iy + 7, 2, 1);
        if (Math.sin(t * 8 + phase) > 0.4) {
          ctx.fillStyle = "#ff9500";
          ctx.fillRect(ix + 9, iy + 2, 1, 1);
          ctx.fillRect(ix + 8, iy + 1, 1, 1);
        }
        break;
      }
      case "shell": {
        drawPixelText(ctx, ">", ix, iy, "#1e8a3c");
        ctx.fillStyle = Math.sin(t * 10 + phase) > 0 ? "#1e8a3c" : "#b7ecc5";
        ctx.fillRect(ix + 6, iy + 5, 3, 2);
        break;
      }
      case "web":
      case "browsing": {
        ctx.strokeStyle = "#0071e3";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(ix + 4.5, iy + 3.5, 3.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(ix + 4.5, iy);
        ctx.lineTo(ix + 4.5, iy + 7);
        ctx.moveTo(ix + 1, iy + 3.5);
        ctx.lineTo(ix + 8, iy + 3.5);
        ctx.stroke();
        break;
      }
      case "delegating": {
        ctx.fillStyle = "#6e5ae6";
        ctx.fillRect(ix, iy + 2, 8, 5);
        ctx.fillRect(ix, iy + 1, 4, 2);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(ix + 2, iy + 4, 4, 1);
        break;
      }
      case "skill": {
        ctx.fillStyle = "#ff9500";
        ctx.fillRect(ix + 4, iy, 1, 7);
        ctx.fillRect(ix + 1, iy + 3, 7, 1);
        ctx.fillStyle = "#ffd60a";
        ctx.fillRect(ix + 2, iy + 1, 5, 5);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(ix + 4, iy + 3, 1, 1);
        break;
      }
      case "planning": {
        for (let i = 0; i < 3; i += 1) {
          ctx.fillStyle = "#8e8e93";
          ctx.fillRect(ix, iy + i * 3, 2, 2);
          ctx.fillStyle = i === 1 ? "#0071e3" : "#c7c7cc";
          ctx.fillRect(ix + 3, iy + 1 + i * 3, 6, 1);
        }
        break;
      }
      case "question": {
        drawPixelText(ctx, "?", ix + 2, iy, "#b26500");
        break;
      }
      case "executing":
      case "working":
      case "drawing": {
        ctx.fillStyle = "#636366";
        ctx.fillRect(ix + 2, iy + 1, 5, 5);
        ctx.fillRect(ix + 1, iy + 2, 7, 3);
        ctx.fillRect(ix + 4, iy, 1, 7);
        ctx.fillStyle = bg;
        ctx.fillRect(ix + 3, iy + 3, 3, 2);
        break;
      }
      case "retry": {
        ctx.fillStyle = "#b26500";
        ctx.fillRect(ix + 2, iy, 4, 1);
        ctx.fillRect(ix + 1, iy + 1, 2, 2);
        ctx.fillRect(ix + 6, iy + 2, 1, 3);
        ctx.fillRect(ix + 2, iy + 6, 4, 1);
        ctx.fillRect(ix + 1, iy + 4, 1, 2);
        break;
      }
      case "waiting_permission":
      case "error": {
        drawPixelText(ctx, "!", ix + 2, iy, "#ffffff");
        break;
      }
      case "success": {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(ix + 1, iy + 3, 2, 2);
        ctx.fillRect(ix + 3, iy + 5, 2, 2);
        ctx.fillRect(ix + 5, iy + 3, 2, 2);
        ctx.fillRect(ix + 7, iy + 1, 2, 2);
        break;
      }
      default: {
        ctx.fillStyle = fg;
        ctx.fillRect(ix + 1, iy + 2, 6, 2);
        ctx.fillRect(ix + 1, iy + 5, 4, 1);
      }
    }
  }

  drawSteam(ctx, x, y, t, phase) {
    for (let i = 0; i < 3; i += 1) {
      const u = (t * 0.45 + i / 3 + phase) % 1;
      const alpha = (1 - u) * 0.55;
      ctx.fillStyle = `rgba(142, 142, 147, ${alpha.toFixed(2)})`;
      const sx = Math.round(x + Math.sin(u * 5 + i) * 1.6);
      const sy = Math.round(y - u * 10);
      ctx.fillRect(sx, sy, 1, 1);
    }
  }

  drawIdleIcon(ctx, x, y, t, phase, agent) {
    const idleSince = Math.min(Date.now() - (agent.lastActiveAt || Date.now()), 600000);
    if (idleSince < 3500) return;
    for (let i = 0; i < 3; i += 1) {
      const u = ((t * 0.35 + i / 3 + phase * 0.1) % 1 + 1) % 1;
      const alpha = Math.sin(u * Math.PI) * 0.85;
      const zx = x + 11 + Math.round(u * 9) + (i % 2) * 2;
      const zy = y - 3 - Math.round(u * 16) - i * 2;
      const color = `rgba(60, 60, 67, ${alpha.toFixed(2)})`;
      if (u < 0.4) drawPixelText(ctx, "Z", zx - 4, zy + 4, color, { scale: 1 });
      else {
        ctx.fillStyle = color;
        ctx.fillRect(zx, zy, 3, 1);
        ctx.fillRect(zx + 1, zy + 1, 1, 1);
        ctx.fillRect(zx, zy + 2, 3, 1);
      }
    }
  }

  drawEffects(ctx, entity, t) {
    const a = entity.agent;
    const x = Math.round(entity.x);
    const y = Math.round(entity.y);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, entity.alpha ?? 1));

    if (a.activity === "error" || a.status === "error") {
      for (let i = 0; i < 4; i += 1) {
        const u = ((t * 0.55 + i * 0.25 + (entity.seed % 7) * 0.07) % 1 + 1) % 1;
        const alpha = (1 - u) * 0.4;
        const sx = x + 16 + Math.round(Math.sin(u * 6 + i * 1.7) * 5);
        const sy = y - 30 - Math.round(u * 22);
        ctx.fillStyle = `rgba(142, 142, 147, ${alpha.toFixed(2)})`;
        const size = u > 0.5 ? 3 : 2;
        ctx.fillRect(sx, sy, size, size);
        if (u > 0.3) {
          ctx.fillStyle = `rgba(174, 174, 178, ${(alpha * 0.7).toFixed(2)})`;
          ctx.fillRect(sx + 2, sy - 1, 2, 2);
        }
      }
    }

    if (a.activity === "waiting_permission") {
      const pulse = (t * 2.4) % 1;
      ctx.strokeStyle = `rgba(255, 59, 48, ${(1 - pulse) * 0.5})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x + 19, y - 42, 8 + pulse * 8, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (a.activity === "typing") {
      const u = (t * 1.6 + (entity.seed % 5) * 0.2) % 1;
      const alpha = Math.sin(u * Math.PI) * 0.6;
      ctx.fillStyle = `rgba(0, 113, 227, ${alpha.toFixed(2)})`;
      ctx.fillRect(x - 28 - Math.round(u * 6), y - 32 - Math.round(u * 8), 2, 2);
    }

    if (a.lastOutcome && a.lastOutcome.status === "success") {
      const elapsed = Date.now() - (a.lastOutcome.at || 0);
      if (elapsed >= 0 && elapsed < 3800) {
        const progress = elapsed / 3800;
        const count = a.parentID ? 5 : 8;
        for (let i = 0; i < count; i += 1) {
          const angle = -Math.PI / 2 + (i - (count - 1) / 2) * 0.36;
          const distance = 10 + progress * (a.isRoot ? 34 : 24);
          const cx = x + Math.cos(angle) * distance;
          const cy = y - 22 + Math.sin(angle) * distance + progress * progress * 26;
          const alpha = Math.max(0, 1 - progress);
          ctx.fillStyle = ["#0071e3", "#34c759", "#ff9500", "#6e5ae6", "#ff375f"][i % 5];
          ctx.globalAlpha = alpha * Math.max(0, Math.min(1, entity.alpha ?? 1));
          ctx.fillRect(Math.round(cx), Math.round(cy), 2, 2);
        }
      }
    }

    ctx.restore();
  }
}

export default OfficeScene;
