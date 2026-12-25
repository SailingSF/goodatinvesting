// 2.5D Isometric Canvas Renderer for MegaWatt Tycoon.
// Supports infinite 2-column campus expansion, unmistakable bay selection & tooltips,
// 2ND LIFE hardware badges, roaming technicians, and smooth hall camera focus.

import { canPlacePod, getHallSlotCoords, getHallUsedMw, getPodSpec } from './sim.js';

const TILE_W = 112;
const TILE_H = 60;

const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');

function hallColor(h) {
  return h.owned ? '#fbbf24' : h.cooling === 'liquid' ? '#38bdf8' : h.cooling === 'miner' ? '#f59e0b' : '#34d399';
}

export class IsoRenderer {
  constructor(canvas, manifest, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.manifest = manifest;
    this.cb = callbacks;
    this.images = {};
    this.loaded = false;

    // Camera pan/zoom & smooth glide target
    this.camX = 0;
    this.camY = 65;
    this.targetCamX = null;
    this.targetCamY = null;
    this.zoom = 1.05;
    this.isDragging = false;
    this.dragMoved = false;
    this.lastMouse = { x: 0, y: 0 };
    this.hoverTile = null;
    this.mouseScreen = { x: 0, y: 0 };

    // Interaction state
    this.state = null;
    this.selectedPodId = null;
    this.selectedEmptyBay = null; // { hallId, col, row }
    this.placementPodType = null;
    this.overlayMode = 'normal';

    // Particles, popups & roaming technicians
    this.particles = [];
    this.popups = [];
    this.techs = [
      { col: 4.0, row: 1.0, targetCol: 4.0, targetRow: 3.0, speed: 0.9, dir: 1 },
      { col: 2.0, row: 3.0, targetCol: 4.0, targetRow: 3.0, speed: 0.75, dir: -1 }
    ];

    this.time = 0;
    this.flow = 0; // power-pulse phase; only advances while the clock runs
    this._bindInput();
  }

  async loadSprites() {
    const entries = Object.keys(this.manifest.sprites);
    await Promise.all(
      entries.map(
        (rel) =>
          new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
              this.images[rel] = img;
              resolve();
            };
            img.onerror = () => resolve();
            img.src = `./assets/${rel}`;
          })
      )
    );
    this.loaded = true;
  }

  setState(state) {
    this.state = state;
    if (state && state.halls.length > 0 && this.time < 0.2) {
      this.focusHall(state.halls[0].id, true);
    }
  }

  focusHall(hallId, instant = false) {
    if (!this.state) return;
    const hall = this.state.halls.find((h) => h.id === hallId);
    if (!hall) return;
    const centerCol = hall.origin_col + (hall.cols - 1) / 2;
    const centerRow = hall.origin_row + (hall.rows - 1) / 2;
    const rawX = (centerCol - centerRow) * (TILE_W / 2);
    const rawY = (centerCol + centerRow) * (TILE_H / 2);
    // Want rawX * zoom + camX + w/2 == w/2  => camX = -rawX * zoom
    const tx = -rawX * this.zoom;
    const ty = -rawY * this.zoom + 30;
    if (instant) {
      this.camX = tx;
      this.camY = ty;
      this.targetCamX = null;
      this.targetCamY = null;
    } else {
      this.targetCamX = tx;
      this.targetCamY = ty;
    }
  }

  focusNextExpansion() {
    if (!this.state) return;
    const coords = getHallSlotCoords(this.state.halls.length);
    const centerCol = coords.origin_col + 1.5;
    const centerRow = coords.origin_row + 1.0;
    const rawX = (centerCol - centerRow) * (TILE_W / 2);
    const rawY = (centerCol + centerRow) * (TILE_H / 2);
    this.targetCamX = -rawX * this.zoom;
    this.targetCamY = -rawY * this.zoom + 30;
  }

  gridToScreen(col, row) {
    const rect = this.canvas.getBoundingClientRect();
    const cx = rect.width / 2 + this.camX;
    const cy = rect.height * 0.44 + this.camY;
    const x = cx + (col - row) * (TILE_W / 2) * this.zoom;
    const y = cy + (col + row) * (TILE_H / 2) * this.zoom;
    return { x, y };
  }

  screenToGrid(sx, sy) {
    const rect = this.canvas.getBoundingClientRect();
    const cx = rect.width / 2 + this.camX;
    const cy = rect.height * 0.44 + this.camY;
    const dx = (sx - cx) / this.zoom;
    const dy = (sy - cy) / this.zoom;
    const col = Math.floor((dx / (TILE_W / 2) + dy / (TILE_H / 2)) / 2 + 0.02);
    const row = Math.floor((dy / (TILE_H / 2) - dx / (TILE_W / 2)) / 2 + 0.02);
    return { col, row };
  }

  // One popup per bay: a higher-priority one (fault, contract end) is never replaced by a cash popup.
  spawnPopup(col, row, text, color = '#34d399', priority = 0) {
    const i = this.popups.findIndex((p) => p.col === col && p.row === row);
    if (i !== -1) {
      if (this.popups[i].priority > priority) return;
      this.popups.splice(i, 1);
    }
    this.popups.push({ col, row, text, color, priority, life: 1.9, maxLife: 1.9 });
  }

  spawnSparks(col, row, color = '#f59e0b', count = 14) {
    for (let i = 0; i < count; i++) {
      this.particles.push({
        col,
        row,
        vx: (Math.random() - 0.5) * 65,
        vy: -30 - Math.random() * 55,
        xOff: (Math.random() - 0.5) * 20,
        yOff: -25 - Math.random() * 20,
        color,
        life: 0.7 + Math.random() * 0.5
      });
    }
  }

  _bindInput() {
    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      this.isDragging = true;
      this.dragMoved = false;
      this.targetCamX = null;
      this.targetCamY = null;
      this.lastMouse = { x: e.clientX, y: e.clientY };
    });

    window.addEventListener('mousemove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseScreen = { x: e.clientX - rect.left, y: e.clientY - rect.top };

      if (this.isDragging) {
        const dx = e.clientX - this.lastMouse.x;
        const dy = e.clientY - this.lastMouse.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) this.dragMoved = true;
        this.camX += dx;
        this.camY += dy;
        this.lastMouse = { x: e.clientX, y: e.clientY };
      }

      if (
        this.mouseScreen.x >= 0 &&
        this.mouseScreen.x <= rect.width &&
        this.mouseScreen.y >= 0 &&
        this.mouseScreen.y <= rect.height
      ) {
        this.hoverTile = this.screenToGrid(this.mouseScreen.x, this.mouseScreen.y);
      } else {
        this.hoverTile = null;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (!this.isDragging) return;
      this.isDragging = false;
      if (!this.dragMoved) {
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        if (sx >= 0 && sx <= rect.width && sy >= 0 && sy <= rect.height) {
          this._handleClick(sx, sy);
        }
      }
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.targetCamX = null;
        this.targetCamY = null;
        const factor = e.deltaY < 0 ? 1.1 : 0.91;
        this.zoom = Math.max(0.5, Math.min(1.65, this.zoom * factor));
      },
      { passive: false }
    );
  }

  _findHallAt(col, row) {
    if (!this.state) return null;
    for (const h of this.state.halls) {
      if (
        col >= h.origin_col &&
        col < h.origin_col + h.cols &&
        row >= h.origin_row &&
        row < h.origin_row + h.rows
      ) {
        return h;
      }
    }
    return null;
  }

  _isInExpansionPad(col, row) {
    if (!this.state) return false;
    const nextCoords = getHallSlotCoords(this.state.halls.length);
    return (
      col >= nextCoords.origin_col &&
      col < nextCoords.origin_col + 4 &&
      row >= nextCoords.origin_row &&
      row < nextCoords.origin_row + 3
    );
  }

  _handleClick(sx, sy) {
    if (!this.state) return;
    const { col, row } = this.screenToGrid(sx, sy);

    // Check expansion blueprint pad first
    if (this._isInExpansionPad(col, row)) {
      this.cb.onClickExpansionPad && this.cb.onClickExpansionPad();
      return;
    }

    const hall = this._findHallAt(col, row);
    if (!hall) {
      this.selectedPodId = null;
      this.selectedEmptyBay = null;
      this.cb.onSelectPod && this.cb.onSelectPod(null);
      return;
    }

    const pod = this.state.pods.find((p) => p.col === col && p.row === row);
    if (pod) {
      this.selectedPodId = pod.id;
      this.selectedEmptyBay = null;
      this.cb.onSelectPod && this.cb.onSelectPod(pod);
      return;
    }

    if (this.placementPodType) {
      this.cb.onPlacePod && this.cb.onPlacePod(hall.id, col, row, this.placementPodType);
    } else {
      // Clicked an empty bay! Remember it so Build tab can deploy right into this exact bay
      this.selectedPodId = null;
      this.selectedEmptyBay = { hallId: hall.id, col, row };
      this.cb.onSelectEmptyBay && this.cb.onSelectEmptyBay(hall, col, row);
    }
  }

  _bayLabel(hall, col, row) {
    const idx = (row - hall.origin_row) * hall.cols + (col - hall.origin_col) + 1;
    return `${hall.code}${idx}`;
  }

  update(dt) {
    this.time += dt;
    if (this.state && !this.state.paused) this.flow = (this.flow + dt * 0.22) % 1;

    // Smooth camera glide when jumping between halls
    if (this.targetCamX !== null && this.targetCamY !== null) {
      const lerp = Math.min(1, dt * 8);
      this.camX += (this.targetCamX - this.camX) * lerp;
      this.camY += (this.targetCamY - this.camY) * lerp;
      if (Math.hypot(this.targetCamX - this.camX, this.targetCamY - this.camY) < 1.5) {
        this.camX = this.targetCamX;
        this.camY = this.targetCamY;
        this.targetCamX = null;
        this.targetCamY = null;
      }
    }

    // Roaming technicians patrol along the central spine across all unlocked halls
    const maxRow = this.state
      ? Math.max(3, Math.ceil(this.state.halls.length / 2) * 4 - 1)
      : 3;

    for (const t of this.techs) {
      const dx = t.targetCol - t.col;
      const dy = t.targetRow - t.row;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.08) {
        if (Math.random() < 0.65) {
          t.targetCol = 4.0;
          t.targetRow = Math.random() * maxRow;
        } else {
          const rowAisle = Math.floor(Math.random() * Math.max(1, Math.ceil(maxRow / 4))) * 4 + 3;
          t.targetCol = 0.5 + Math.random() * 7.5;
          t.targetRow = Math.min(maxRow, rowAisle);
        }
      } else {
        t.col += (dx / dist) * t.speed * dt;
        t.row += (dy / dist) * t.speed * dt;
        t.dir = dx - dy >= 0 ? 1 : -1;
      }
    }

    this.particles = this.particles.filter((p) => {
      p.life -= dt;
      p.xOff += p.vx * dt;
      p.yOff += p.vy * dt;
      p.vy += 120 * dt;
      return p.life > 0;
    });

    this.popups = this.popups.filter((p) => {
      p.life -= dt;
      return p.life > 0;
    });
  }

  _drawDiamond(ctx, x, y, fill, stroke, lineWidth = 1, dash = []) {
    const hw = (TILE_W / 2) * this.zoom;
    const hh = (TILE_H / 2) * this.zoom;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + hw, y + hh);
    ctx.lineTo(x, y + hh * 2);
    ctx.lineTo(x - hw, y + hh);
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      if (dash.length) ctx.setLineDash(dash);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawSprite(ctx, rel, col, row, extraScale = 1.0, flip = false) {
    const img = this.images[rel];
    const meta = this.manifest.sprites[rel];
    if (!img || !meta) return;
    const pos = this.gridToScreen(col, row);
    const scale = (meta.scale || 1) * extraScale * this.zoom * (TILE_W / 128);
    const w = img.width * scale;
    const h = img.height * scale;
    const ax = meta.anchor ? meta.anchor[0] : 0.5;
    const ay = meta.anchor ? meta.anchor[1] : 0.85;
    const baseY = pos.y + (TILE_H / 2) * this.zoom;

    ctx.save();
    if (flip) {
      ctx.translate(pos.x, baseY);
      ctx.scale(-1, 1);
      ctx.drawImage(img, -w * ax, -h * ay, w, h);
    } else {
      ctx.drawImage(img, pos.x - w * ax, baseY - h * ay, w, h);
    }
    ctx.restore();
  }

  _drawTile(ctx, rel, col, row) {
    const img = this.images[rel];
    const pos = this.gridToScreen(col, row);
    const w = TILE_W * this.zoom;
    const h = TILE_H * this.zoom;
    if (img) {
      ctx.drawImage(img, pos.x - w / 2, pos.y, w, h * 1.15);
    } else {
      this._drawDiamond(ctx, pos.x, pos.y, '#1e293b', '#334155', 1);
    }
  }

  // Soft light pooling under a leased hall
  _drawHallGlow(ctx, h, occupied) {
    const pos = this.gridToScreen(h.origin_col + h.cols / 2, h.origin_row + h.rows / 2);
    const radius = ((h.cols + h.rows) / 2) * (TILE_W / 2) * this.zoom * 1.35;
    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.scale(1, TILE_H / TILE_W);
    const g = ctx.createRadialGradient(0, 0, radius * 0.3, 0, 0, radius);
    g.addColorStop(0, hallColor(h));
    g.addColorStop(1, 'transparent');
    ctx.globalAlpha = occupied ? 0.3 : 0.14;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Power feed from the substation/plant around the hall's front edge, with pulses while the clock runs
  _drawPowerFeed(ctx, h) {
    const near = h.side === 'left' ? h.origin_col : h.origin_col + h.cols;
    const far = h.side === 'left' ? h.origin_col + h.cols : h.origin_col;
    const front = h.origin_row + h.rows;
    const path = [[near, h.origin_row + 1.5], [near, front], [far, front]];
    const down = front - path[0][1];
    const total = down + h.cols;
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = hallColor(h);
    ctx.lineWidth = 2 * this.zoom;
    ctx.globalAlpha = 0.4;
    ctx.beginPath();
    path.forEach(([c, r], i) => {
      const p = this.gridToScreen(c, r);
      if (i) ctx.lineTo(p.x, p.y);
      else ctx.moveTo(p.x, p.y);
    });
    ctx.stroke();
    if (!REDUCED_MOTION.matches) {
      for (let i = 0; i < 3; i++) {
        const d = ((this.flow + i / 3) % 1) * total;
        const p = d < down
          ? this.gridToScreen(near, path[0][1] + d)
          : this.gridToScreen(near + Math.sign(far - near) * (d - down), front);
        for (const [r, a] of [[6, 0.25], [2.5, 1]]) {
          ctx.globalAlpha = a;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r * this.zoom, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  render() {
    const ctx = this.ctx;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (this.canvas.width !== Math.round(rect.width * dpr) || this.canvas.height !== Math.round(rect.height * dpr)) {
      this.canvas.width = Math.round(rect.width * dpr);
      this.canvas.height = Math.round(rect.height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Rich dark blueprint backdrop
    const grad = ctx.createRadialGradient(rect.width * 0.5, rect.height * 0.4, 60, rect.width * 0.5, rect.height * 0.5, rect.width * 0.85);
    grad.addColorStop(0, '#0f1c2e');
    grad.addColorStop(1, '#070b14');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, rect.width, rect.height);

    // Subtle iso grid lines
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.045)';
    ctx.lineWidth = 1;
    const maxRowGrid = this.state ? Math.ceil((this.state.halls.length + 2) / 2) * 4 + 2 : 10;
    for (let i = -3; i <= Math.max(12, maxRowGrid); i++) {
      const a = this.gridToScreen(i, -2);
      const b = this.gridToScreen(i, maxRowGrid);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      const c = this.gridToScreen(-3, i);
      const d = this.gridToScreen(12, i);
      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      ctx.lineTo(d.x, d.y);
      ctx.stroke();
    }

    if (!this.state) return;

    // 1. Central technician walkway spine (col = 4) spanning all halls
    const spineRows = Math.ceil((this.state.halls.length + 1) / 2) * 4;
    for (let r = 0; r < spineRows; r++) {
      const pos = this.gridToScreen(4, r);
      this._drawDiamond(ctx, pos.x, pos.y, 'rgba(30, 41, 59, 0.65)', 'rgba(56, 189, 248, 0.14)', 1);
    }

    // 2. Render every leased hall's floor tiles + unmistakable bay frames!
    const pulse = REDUCED_MOTION.matches ? 0.8 : 0.55 + 0.45 * Math.sin(this.time * 6);
    const poweredHalls = new Set(this.state.pods.map((p) => p.hallId));
    for (const h of this.state.halls) this._drawHallGlow(ctx, h, poweredHalls.has(h.id));
    const placingSpec = this.placementPodType ? getPodSpec(this.state.econ, this.placementPodType) : null;

    for (const h of this.state.halls) {
      let tileSprite = 'tiles/floor_air.png';
      if (h.cooling === 'liquid') tileSprite = 'tiles/floor_liquid.png';
      else if (h.cooling === 'miner') tileSprite = 'tiles/floor_miner.png';

      for (let r = h.origin_row; r < h.origin_row + h.rows; r++) {
        for (let c = h.origin_col; c < h.origin_col + h.cols; c++) {
          this._drawTile(ctx, tileSprite, c, r);
          const pos = this.gridToScreen(c, r);
          const podHere = this.state.pods.find((p) => p.col === c && p.row === r);
          const isHovered = this.hoverTile && this.hoverTile.col === c && this.hoverTile.row === r;
          const isPickedBay = this.selectedEmptyBay && this.selectedEmptyBay.col === c && this.selectedEmptyBay.row === r;

          // Owned campus subtle gold sheen
          if (h.owned) {
            this._drawDiamond(ctx, pos.x, pos.y, 'rgba(251, 191, 36, 0.06)', 'rgba(251, 191, 36, 0.22)', 1);
          }

          if (!podHere) {
            const label = this._bayLabel(h, c, r);
            if (this.placementPodType) {
              const check = canPlacePod(this.state, h.id, c, r, this.placementPodType);
              if (check.ok) {
                // UNMISTAKABLE glowing emerald drop-zone!
                const alpha = isHovered ? 0.46 : 0.15 + pulse * 0.16;
                this._drawDiamond(
                  ctx,
                  pos.x,
                  pos.y,
                  `rgba(16, 185, 129, ${alpha})`,
                  isHovered ? '#6ee7b7' : `rgba(52, 211, 153, ${0.55 + pulse * 0.45})`,
                  isHovered ? 2.5 : 1.7
                );
                ctx.fillStyle = isHovered ? '#ffffff' : '#6ee7b7';
                ctx.font = `700 ${Math.max(8, Math.round(10 * this.zoom))}px "Space Grotesk", monospace`;
                ctx.textAlign = 'center';
                ctx.fillText(isHovered ? '+ DEPLOY' : `+ ${label}`, pos.x, pos.y + (TILE_H * 0.55) * this.zoom);
              } else {
                // Invalid slot during placement
                this._drawDiamond(
                  ctx,
                  pos.x,
                  pos.y,
                  isHovered ? 'rgba(239, 68, 68, 0.25)' : 'rgba(15, 23, 42, 0.35)',
                  isHovered ? '#f87171' : 'rgba(239, 68, 68, 0.25)',
                  1
                );
                if (isHovered) {
                  ctx.fillStyle = '#fca5a5';
                  ctx.font = `700 ${Math.max(8, Math.round(9 * this.zoom))}px "Space Grotesk", monospace`;
                  ctx.textAlign = 'center';
                  ctx.fillText('✕', pos.x, pos.y + (TILE_H * 0.56) * this.zoom);
                }
              }
            } else {
              // Idle empty bay — crisp slot frame so players immediately know where pods fit!
              this._drawDiamond(
                ctx,
                pos.x,
                pos.y,
                isPickedBay ? 'rgba(56, 189, 248, 0.26)' : isHovered ? 'rgba(56, 189, 248, 0.18)' : 'rgba(15, 23, 42, 0.14)',
                isPickedBay ? '#38bdf8' : isHovered ? '#7dd3fc' : 'rgba(148, 163, 184, 0.25)',
                isPickedBay ? 2 : 1,
                isPickedBay || isHovered ? [] : [4, 4]
              );
              ctx.fillStyle = isPickedBay ? '#e0f2fe' : isHovered ? '#bae6fd' : 'rgba(148, 163, 184, 0.5)';
              ctx.font = `600 ${Math.max(8, Math.round(9 * this.zoom))}px "Space Grotesk", monospace`;
              ctx.textAlign = 'center';
              ctx.fillText(isHovered ? `+ ${label}` : label, pos.x, pos.y + (TILE_H * 0.55) * this.zoom);
            }
          }
        }
      }
    }

    for (const h of this.state.halls) if (poweredHalls.has(h.id)) this._drawPowerFeed(ctx, h);

    // 3. Draw the "+ LEASE NEXT HALL" blueprint pad at the next infinite campus slot!
    const nextCoords = getHallSlotCoords(this.state.halls.length);
    const padHovered = this.hoverTile && this._isInExpansionPad(this.hoverTile.col, this.hoverTile.row);
    for (let r = nextCoords.origin_row; r < nextCoords.origin_row + 3; r++) {
      for (let c = nextCoords.origin_col; c < nextCoords.origin_col + 4; c++) {
        this._drawTile(ctx, 'tiles/floor_locked.png', c, r);
        const pos = this.gridToScreen(c, r);
        this._drawDiamond(
          ctx,
          pos.x,
          pos.y,
          padHovered ? 'rgba(56, 189, 248, 0.18)' : 'rgba(15, 23, 42, 0.35)',
          padHovered ? '#38bdf8' : 'rgba(100, 116, 139, 0.35)',
          padHovered ? 1.6 : 1,
          [5, 4]
        );
      }
    }
    const padCenter = this.gridToScreen(nextCoords.origin_col + 1.5, nextCoords.origin_row + 1.1);
    ctx.save();
    ctx.fillStyle = padHovered ? 'rgba(14, 165, 233, 0.95)' : 'rgba(15, 23, 42, 0.9)';
    ctx.strokeStyle = padHovered ? '#e0f2fe' : '#38bdf8';
    ctx.lineWidth = 1.5;
    const padSub = 'Air · Liquid DLC · Miner · Owned';
    ctx.font = '600 10px "Space Grotesk", monospace';
    const bw = ctx.measureText(padSub).width + 24;
    const bh = 38;
    ctx.beginPath();
    ctx.roundRect(padCenter.x - bw / 2, padCenter.y - bh / 2, bw, bh, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 11px "Space Grotesk", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`+ LEASE HALL #${this.state.halls.length + 1}`, padCenter.x, padCenter.y - 2);
    ctx.fillStyle = padHovered ? '#e0f2fe' : '#94a3b8';
    ctx.font = '600 10px "Space Grotesk", monospace';
    ctx.fillText(padSub, padCenter.x, padCenter.y + 12);
    ctx.restore();

    // 4. Collect Z-sorted drawables (pods, hall infrastructure, roaming techs)
    const drawables = [];

    for (const h of this.state.halls) {
      const infraCol = h.side === 'left' ? h.origin_col - 1 : h.origin_col + h.cols;
      const infraRow = h.origin_row + 1;
      drawables.push({
        depth: infraCol + infraRow - 0.1,
        draw: () => this._drawSprite(ctx, h.infraSprite, infraCol, infraRow, 1.0)
      });
    }

    for (const t of this.techs) {
      drawables.push({
        depth: t.col + t.row + 0.15,
        draw: () => {
          const bob = REDUCED_MOTION.matches ? 0 : Math.sin(this.time * 10 + t.col) * 2;
          const pos = this.gridToScreen(t.col, t.row);
          ctx.fillStyle = 'rgba(0,0,0,0.35)';
          ctx.beginPath();
          ctx.ellipse(pos.x, pos.y + (TILE_H / 2) * this.zoom, 26 * this.zoom, 11 * this.zoom, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.save();
          ctx.translate(0, bob);
          this._drawSprite(ctx, 'infra/tech.png', t.col, t.row, 0.92, t.dir < 0);
          ctx.restore();
        }
      });
    }

    for (const p of this.state.pods) {
      drawables.push({
        depth: p.col + p.row + 0.3,
        draw: () => this._drawPod(ctx, p)
      });
    }

    drawables.sort((a, b) => a.depth - b.depth);
    for (const d of drawables) d.draw();

    // 5. Hall banner headers above each leased hall
    for (const h of this.state.halls) {
      const used = getHallUsedMw(this.state, h.id);
      const count = this.state.pods.filter((p) => p.hallId === h.id).length;
      const capBays = h.cols * h.rows;
      const anchor = this.gridToScreen(h.origin_col + h.cols / 2 - 0.5, h.origin_row + h.rows + 0.15);
      const tagColor = hallColor(h);
      const text = `${h.code} · ${h.short} · ${count}/${capBays}`;
      ctx.save();
      ctx.font = '700 10.5px "Space Grotesk", monospace';
      const tw = ctx.measureText(text).width + 18;
      ctx.fillStyle = 'rgba(9, 14, 24, 0.88)';
      ctx.strokeStyle = tagColor;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(anchor.x - tw / 2, anchor.y - 11, tw, 20, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.fillText(text, anchor.x, anchor.y + 3);
      ctx.restore();
    }

    // 6. Particles & floating popups
    for (const pt of this.particles) {
      const pos = this.gridToScreen(pt.col, pt.row);
      ctx.fillStyle = pt.color;
      ctx.globalAlpha = Math.max(0, pt.life);
      ctx.fillRect(pos.x + pt.xOff * this.zoom, pos.y + pt.yOff * this.zoom, 4 * this.zoom, 4 * this.zoom);
    }
    ctx.globalAlpha = 1;

    for (const pop of this.popups) {
      const pos = this.gridToScreen(pop.col, pop.row);
      const prog = 1 - pop.life / pop.maxLife;
      ctx.save();
      ctx.globalAlpha = Math.min(1, pop.life * 1.4);
      ctx.font = '700 12px "Space Grotesk", monospace';
      ctx.textAlign = 'center';
      const y = pos.y - 64 * this.zoom - prog * 26;
      const pw = ctx.measureText(pop.text).width + 12;
      ctx.fillStyle = 'rgba(2, 6, 23, 0.88)';
      ctx.beginPath();
      ctx.roundRect(pos.x - pw / 2, y - 13, pw, 18, 5);
      ctx.fill();
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pos.x, y);
      ctx.restore();
    }

    // 7. Crisp Floating Cursor Tooltip when hovering a bay!
    if (this.hoverTile && !this.isDragging) {
      const { col, row } = this.hoverTile;
      const hall = this._findHallAt(col, row);
      if (hall) {
        const pod = this.state.pods.find((p) => p.col === col && p.row === row);
        let tipText = null;
        let tipColor = '#38bdf8';
        if (this.placementPodType && !pod) {
          const check = canPlacePod(this.state, hall.id, col, row, this.placementPodType);
          const bay = this._bayLabel(hall, col, row);
          if (check.ok) {
            tipText = `Click to deploy ${placingSpec.short} in Bay ${bay} ($${(check.cost / 1e6).toFixed(1)}M)`;
            tipColor = '#34d399';
          } else {
            tipText = `Bay ${bay}: ${check.reason}`;
            tipColor = '#f87171';
          }
        } else if (!pod && !this.placementPodType) {
          tipText = `Empty Bay ${this._bayLabel(hall, col, row)} (${hall.cooling.toUpperCase()}) · Click to build here`;
          tipColor = '#7dd3fc';
        }
        if (tipText) {
          this._drawCursorTooltip(ctx, this.mouseScreen.x, this.mouseScreen.y - 26, tipText, tipColor);
        }
      }
    }
  }

  _drawCursorTooltip(ctx, x, y, text, borderColor) {
    ctx.save();
    ctx.font = '700 11px "Space Grotesk", monospace';
    const w = ctx.measureText(text).width + 18;
    const h = 24;
    const rect = this.canvas.getBoundingClientRect();
    const cx = Math.max(w / 2 + 8, Math.min(rect.width - w / 2 - 8, x));
    const cy = Math.max(20, y);
    ctx.fillStyle = 'rgba(2, 6, 23, 0.94)';
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(cx - w / 2, cy - h / 2, w, h, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.fillText(text, cx, cy + 4);
    ctx.restore();
  }

  _drawPod(ctx, pod) {
    const pos = this.gridToScreen(pod.col, pod.row);
    const isSelected = pod.id === this.selectedPodId;

    // Soft contact shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(pos.x + 5 * this.zoom, pos.y + (TILE_H / 2 + 5) * this.zoom, 52 * this.zoom, 27 * this.zoom, 0, 0, Math.PI * 2);
    ctx.fill();

    // Base glow ring: Selected > Paradox > Second Life > Overlay
    if (isSelected) {
      this._drawDiamond(ctx, pos.x, pos.y, 'rgba(56, 189, 248, 0.25)', '#38bdf8', 2.4);
    } else if (pod.paradox) {
      this._drawDiamond(ctx, pos.x, pos.y, 'rgba(239, 68, 68, 0.24)', '#ef4444', 1.8);
    } else if (pod.isSecondLife) {
      this._drawDiamond(ctx, pos.x, pos.y, 'rgba(168, 85, 247, 0.16)', '#c084fc', 1.6);
    } else if (this.overlayMode === 'margin') {
      const ok = pod.lastNetCashMo >= 0;
      this._drawDiamond(ctx, pos.x, pos.y, ok ? 'rgba(16, 185, 129, 0.22)' : 'rgba(239, 68, 68, 0.28)', ok ? '#10b981' : '#ef4444', 1.4);
    }

    const rel = `pods/${pod.typeId}.png`;
    this._drawSprite(ctx, rel, pod.col, pod.row, 1.0);

    // Animated activity LEDs
    const ledColor = pod.faultMonths > 0
      ? '#ef4444'
      : pod.paradox
      ? '#f97316'
      : pod.isSecondLife
      ? '#c084fc'
      : pod.contractId === 'bank_cage'
      ? '#38bdf8'
      : pod.contractId === 'take_or_pay'
      ? '#10b981'
      : '#34d399';
    const blink = REDUCED_MOTION.matches || Math.sin(this.time * 6 + pod.id * 1.9) > -0.2;
    if (blink) {
      ctx.fillStyle = ledColor;
      for (const [r, a] of [[9, 0.18], [5.5, 0.3], [3, 1]]) {
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.arc(pos.x + 12 * this.zoom, pos.y - 26 * this.zoom, r * this.zoom, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // Cobwebs on underwater Free GPU Paradox pods
    if (pod.paradox) {
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.75)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(pos.x - 18 * this.zoom, pos.y - 34 * this.zoom + i * 7 * this.zoom);
        ctx.lineTo(pos.x + 14 * this.zoom, pos.y - 22 * this.zoom + i * 5 * this.zoom);
        ctx.stroke();
      }
    }

    // Crisp status badge showing Contract vs 2ND LIFE vs Fault
    let label = pod.short;
    let badgeBg = 'rgba(15, 23, 42, 0.9)';
    let badgeColor = '#e2e8f0';
    let borderCol = 'rgba(148,163,184,0.35)';

    if (pod.faultMonths > 0) {
      label = `${pod.short} · FAULT`;
      badgeBg = 'rgba(153, 27, 27, 0.94)';
      badgeColor = '#fecaca';
      borderCol = '#f87171';
    } else if (pod.paradox) {
      label = `${pod.short} · EVICT!`;
      badgeBg = 'rgba(124, 45, 18, 0.94)';
      badgeColor = '#fed7aa';
      borderCol = '#fb923c';
    } else if (pod.isSecondLife) {
      label = `${pod.short} · 2ND LIFE $${pod.lastRevHr.toFixed(2)}`;
      badgeBg = 'rgba(59, 7, 100, 0.92)';
      badgeColor = '#e9d5ff';
      borderCol = '#c084fc';
    } else if (pod.contractId !== 'spot') {
      const mLeft = pod.contractMonthsLeft;
      const tag = pod.contractId === 'bank_cage' ? 'CAGE' : pod.contractId === 'bridge' ? 'BRDG' : 'SPV';
      label = `${pod.short} · ${tag} ${mLeft}m`;
      badgeBg = 'rgba(6, 78, 59, 0.9)';
      badgeColor = '#a7f3d0';
      borderCol = '#34d399';
    } else if (this.overlayMode === 'margin') {
      const k = Math.round(pod.lastNetCashMo / 1000);
      label = `${k >= 0 ? '+' : ''}$${k}k/m`;
      badgeColor = k >= 0 ? '#6ee7b7' : '#fca5a5';
    }

    ctx.save();
    ctx.font = `700 ${Math.max(8, Math.round(9.5 * this.zoom))}px "Space Grotesk", monospace`;
    const bw = ctx.measureText(label).width + 10;
    const bh = 15 * Math.max(0.85, this.zoom * 0.9);
    const by = pos.y - 54 * this.zoom;
    ctx.fillStyle = badgeBg;
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(pos.x - bw / 2, by, bw, bh, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = badgeColor;
    ctx.textAlign = 'center';
    ctx.fillText(label, pos.x, by + bh * 0.72);
    ctx.restore();
  }
}
