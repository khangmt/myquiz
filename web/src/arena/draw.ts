// Canvas drawing for the arena: an isometric 8x8 board, hero sprite sheets
// (10 frames: 4 idle, 6 attack/cast), skill effect sheets (12 frames) and
// floating numbers. Images are our own art under /arena/.

import { CLASSES, H, MOBS, SKILLS, TICK, W, type ArenaEvent, type ClassId, type El, type Fight, type MobId, type SkillId } from "./engine";
import { EL_COLOR } from "./HeroEditor";

const img = (src: string) => {
  const i = new Image();
  i.src = src;
  return i;
};
let sheets: Record<string, HTMLImageElement> | null = null;
let fxSheets: Record<string, HTMLImageElement> | null = null;
function loadImages() {
  if (sheets && fxSheets) return { sheets, fxSheets };
  sheets = {};
  fxSheets = {};
  for (const c of Object.keys(CLASSES)) for (const t of ["fro", "sak"]) sheets[`${c}-${t}`] = img(`/arena/units/${c}-${t}.png`);
  for (const k of Object.keys(SKILLS)) {
    fxSheets[k] = img(`/arena/fx/${k}.png`);
    fxSheets[`${k}-10`] = img(`/arena/fx/${k}-10.png`);
  }
  return { sheets, fxSheets };
}

export type Geo = { tw: number; th: number; ox: number; oy: number; w: number; h: number };
export function layout(w: number, h: number): Geo {
  const tw = Math.min(w / (W + 1), h / (H * 0.5 + 1.9));
  const used = (H * tw) / 2 + tw * 1.45;
  return { tw, th: tw / 2, ox: w / 2, oy: Math.max(0, (h - used) / 2) + tw * 1.3, w, h };
}
export const toScreen = (g: Geo, c: number, r: number) => ({ x: g.ox + ((c - r) * g.tw) / 2, y: g.oy + ((c + r) * g.th) / 2 + g.th / 2 });
export function cellAt(g: Geo, px: number, py: number) {
  const dx = (px - g.ox) / (g.tw / 2);
  const dy = (py - g.oy - g.th / 2) / (g.th / 2);
  const c = Math.round((dx + dy) / 2);
  const r = Math.round((dy - dx) / 2);
  return c >= 0 && r >= 0 && c < W && r < H ? { c, r } : null;
}

function diamond(ctx: CanvasRenderingContext2D, g: Geo, x: number, y: number) {
  ctx.beginPath();
  ctx.moveTo(x, y - g.th / 2);
  ctx.lineTo(x + g.tw / 2, y);
  ctx.lineTo(x, y + g.th / 2);
  ctx.lineTo(x - g.tw / 2, y);
  ctx.closePath();
}

export function drawBoard(ctx: CanvasRenderingContext2D, g: Geo, zones: boolean, hover: { c: number; r: number } | null) {
  const grad = ctx.createLinearGradient(0, 0, 0, g.h);
  grad.addColorStop(0, "#1d2638");
  grad.addColorStop(1, "#10141e");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, g.w, g.h);
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const p = toScreen(g, c, r);
      const odd = (c + r) % 2 === 1;
      ctx.fillStyle = zones ? (r >= 4 ? (odd ? "#56728c" : "#5f7c96") : odd ? "#8c5a56" : "#96635f") : odd ? "#8d8a80" : "#9a978c";
      diamond(ctx, g, p.x, p.y);
      ctx.fill();
      ctx.strokeStyle = "#0003";
      ctx.stroke();
    }
  if (hover) {
    const p = toScreen(g, hover.c, hover.r);
    ctx.strokeStyle = "#f2c14e";
    ctx.lineWidth = 2;
    diamond(ctx, g, p.x, p.y);
    ctx.stroke();
    ctx.lineWidth = 1;
  }
}

export type DrawUnit = {
  name: string; side: "A" | "B" | "M"; cls?: ClassId; mob?: MobId; x: number; y: number; hp: number; maxHp: number;
  mana: number; shield: number; face: number; alive: boolean; flags: string; frame: number; fade: number; flash: boolean;
};

export function drawUnit(ctx: CanvasRenderingContext2D, g: Geo, u: DrawUnit) {
  const { sheets } = loadImages();
  const p = toScreen(g, u.x, u.y);
  const mob = u.mob ? MOBS[u.mob] : null;
  const k = mob ? mob.scale : 1;
  const size = k * g.tw * 1.5;
  const sheet = sheets[`${mob ? mob.look : u.cls}-${u.side === "A" ? "fro" : "sak"}`];
  ctx.save();
  ctx.globalAlpha = u.alive ? 1 : Math.max(0, u.fade);
  ctx.fillStyle = u.side === "A" ? "#3d8bd955" : u.side === "B" ? "#d9523d55" : "#9b59ff55";
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, g.tw * 0.32 * k, g.th * 0.32 * k, 0, 0, Math.PI * 2);
  ctx.fill();
  let filter = mob ? mob.tint : "";
  if (u.flags.includes("f")) filter += " hue-rotate(180deg) saturate(2) brightness(1.3)";
  if (u.flash) filter += " brightness(1.6)";
  if (filter) ctx.filter = filter;
  ctx.translate(p.x, p.y);
  if (u.face < 0) ctx.scale(-1, 1);
  if (sheet?.complete && sheet.naturalWidth) ctx.drawImage(sheet, u.frame * 320, 0, 320, 320, -size / 2, -size * 0.81, size, size);
  ctx.restore();
  if (!u.alive) return;
  const bw = g.tw * 0.7 * (mob?.boss ? 1.6 : 1);
  const bx = p.x - bw / 2;
  const by = p.y - size * 0.78 - 10;
  ctx.fillStyle = "#000a";
  ctx.fillRect(bx - 1, by - 1, bw + 2, 10);
  ctx.fillStyle = u.side === "A" ? "#4aa3ff" : u.side === "B" ? "#ff5a45" : "#b37dff";
  ctx.fillRect(bx, by, (bw * u.hp) / u.maxHp, 5);
  if (u.shield > 0) {
    ctx.fillStyle = "#fff9";
    ctx.fillRect(bx, by, Math.min(bw, (bw * u.shield) / u.maxHp), 2);
  }
  ctx.fillStyle = "#5ec8ff";
  ctx.fillRect(bx, by + 6, bw * Math.min(1, u.mana / 100), 2);
  ctx.font = "600 11px system-ui";
  ctx.textAlign = "center";
  ctx.fillStyle = "#fff";
  ctx.fillText(u.name, p.x, by - 4);
  const icons = (u.flags.includes("s") ? "★" : "") + (u.flags.includes("p") ? "☠" : "") + (u.flags.includes("b") ? "🔥" : "") + (u.flags.includes("t") ? "❗" : "");
  if (icons) {
    ctx.font = "13px system-ui";
    ctx.fillText(icons, p.x, by - 16);
  }
}

export const idleFrame = (now: number, seed: number) => Math.floor((now / 200 + seed) % 4);

type Fx =
  | { kind: "bolt"; src: string; tgt: string; t0: number; dur: number; el: El }
  | { kind: "slash"; tgt: string; t0: number; dur: number }
  | { kind: "skill"; skill: SkillId; lv: number; at: { c: number; r: number }; t0: number; dur: number; boss?: boolean }
  | { kind: "name"; src: string; text: string; t0: number; dur: number };
type Num = { tgt: string; text: string; col: string; big: boolean; t0: number };

/** Plays one simulated fight back; `elapsed` in ms since it started. */
export class FightPlayer {
  private ei = 0;
  private fx: Fx[] = [];
  private nums: Num[] = [];
  private lastAct: Record<string, number> = {};
  private lastHit: Record<string, number> = {};
  constructor(public fight: Fight) {}
  get duration() {
    return this.fight.frames.length * TICK;
  }

  draw(ctx: CanvasRenderingContext2D, g: Geo, elapsed: number, now: number) {
    const { fxSheets } = loadImages();
    const f = this.fight;
    const el = Math.max(0, Math.min(elapsed, this.duration - 1));
    const fi = Math.min(f.frames.length - 1, Math.floor(el / TICK));
    const fr = f.frames[fi];
    const nx = f.frames[Math.min(f.frames.length - 1, fi + 1)];
    const k = (el % TICK) / TICK;
    while (this.ei < f.events.length && f.events[this.ei].t <= el) this.take(f.events[this.ei++]);
    const pos: Record<string, { x: number; y: number }> = {};
    const list: DrawUnit[] = f.units.map((u, i) => {
      const a = fr[i];
      const b = nx[i];
      const x = a[0] + (b[0] - a[0]) * k;
      const y = a[1] + (b[1] - a[1]) * k;
      pos[u.id] = { x, y };
      const la = this.lastAct[u.id];
      const frame = la !== undefined && el - la < 600 ? 4 + Math.min(5, Math.floor((el - la) / 100)) : idleFrame(now, i * 1.3);
      const ko = a[7] ? undefined : f.events.find((e) => e.type === "ko" && e.tgt === u.id)?.t;
      return {
        name: u.name, side: u.side, cls: u.cls, mob: u.mob, x, y, hp: a[2], maxHp: u.maxHp, mana: a[3], shield: a[4], face: a[6], alive: !!a[7], flags: a[8], frame,
        fade: ko !== undefined ? 1 - (el - ko) / 700 : 0, flash: this.lastHit[u.id] !== undefined && el - this.lastHit[u.id] < 90,
      };
    });
    list.sort((a, b) => a.x + a.y - (b.x + b.y)).forEach((u) => drawUnit(ctx, g, u));
    this.fx = this.fx.filter((x) => el < x.t0 + x.dur + 50);
    for (const x of this.fx) {
      const p = (el - x.t0) / x.dur;
      if (p < 0 || p > 1) continue;
      if (x.kind === "bolt") {
        const s = pos[x.src];
        const t = pos[x.tgt];
        if (!s || !t) continue;
        const A = toScreen(g, s.x, s.y);
        const B = toScreen(g, t.x, t.y);
        const px = A.x + (B.x - A.x) * p;
        const py = A.y - g.tw * 0.55 + (B.y - A.y) * p;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const r = g.tw * 0.16;
        const gr = ctx.createRadialGradient(px, py, 0, px, py, r);
        gr.addColorStop(0, "#fff");
        gr.addColorStop(0.35, EL_COLOR[x.el]);
        gr.addColorStop(1, "#0000");
        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (x.kind === "slash") {
        const t = pos[x.tgt];
        if (!t) continue;
        const P = toScreen(g, t.x, t.y);
        ctx.save();
        ctx.strokeStyle = `rgba(255,255,255,${1 - p})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(P.x, P.y - g.tw * 0.5, g.tw * 0.35, -2.4 + p, -0.6 + p);
        ctx.stroke();
        ctx.restore();
      } else if (x.kind === "skill") {
        const big = x.lv >= 10 || !!x.boss;
        const im = fxSheets[x.skill + (big ? "-10" : "")];
        if (!im?.complete || !im.naturalWidth) continue;
        const P = toScreen(g, x.at.c, x.at.r);
        const sz = g.tw * (big ? 2.6 : 1.6 + x.lv * 0.06) * (x.boss ? 1.5 : 1);
        const n = Math.min(11, Math.floor(p * 12));
        const fw = im.naturalWidth / 12;
        ctx.drawImage(im, n * fw, 0, fw, im.naturalHeight, P.x - sz / 2, P.y - sz * 0.75, sz, (sz * im.naturalHeight) / fw);
      } else {
        const s = pos[x.src];
        if (!s) continue;
        const P = toScreen(g, s.x, s.y);
        ctx.save();
        ctx.globalAlpha = 1 - Math.max(0, p - 0.6) / 0.4;
        ctx.font = "800 14px system-ui";
        ctx.textAlign = "center";
        ctx.lineWidth = 4;
        ctx.strokeStyle = "#000";
        const y = P.y - g.tw * 1.55 - p * 14;
        ctx.strokeText(x.text, P.x, y);
        ctx.fillStyle = "#ffe28a";
        ctx.fillText(x.text, P.x, y);
        ctx.restore();
      }
    }
    this.nums = this.nums.filter((n) => el - n.t0 < 900);
    for (const n of this.nums) {
      const t = pos[n.tgt];
      if (!t) continue;
      const P = toScreen(g, t.x, t.y);
      const p = (el - n.t0) / 900;
      ctx.save();
      ctx.globalAlpha = 1 - p;
      ctx.font = `800 ${n.big ? 17 : 12}px system-ui`;
      ctx.textAlign = "center";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#000";
      const y = P.y - g.tw * 1.1 - p * 30;
      ctx.strokeText(n.text, P.x + 8, y);
      ctx.fillStyle = n.col;
      ctx.fillText(n.text, P.x + 8, y);
      ctx.restore();
    }
    return fi;
  }

  private take(e: ArenaEvent) {
    if (e.type === "atk") {
      this.lastAct[e.src] = e.t;
      this.fx.push(e.ranged ? { kind: "bolt", src: e.src, tgt: e.tgt, t0: e.t, dur: e.fly, el: e.el } : { kind: "slash", tgt: e.tgt, t0: e.t + e.fly - 80, dur: 220 });
    } else if (e.type === "cast") {
      this.lastAct[e.src] = e.t;
      this.fx.push({ kind: "skill", skill: e.skill, lv: e.lv, at: e.at, t0: e.t + 150, dur: 12 * 70, boss: e.boss });
      this.fx.push({ kind: "name", src: e.src, text: e.boss ? "Băng Phong Bạo" : SKILLS[e.skill].name, t0: e.t, dur: 1100 });
    } else if (e.type === "dmg") {
      const dot = e.tag === "poison" || e.tag === "burn";
      this.nums.push({ tgt: e.tgt, text: String(e.v), col: e.tag === "poison" ? "#7ee07e" : e.tag === "burn" ? "#ff9a3c" : e.crit ? "#ffe066" : "#fff", big: e.crit || (!dot && e.tag !== "basic"), t0: e.t });
      this.lastHit[e.tgt] = e.t;
    } else if (e.type === "heal" && e.v > 0) {
      this.nums.push({ tgt: e.tgt, text: `+${e.v}`, col: "#6dff8a", big: false, t0: e.t });
    }
  }
}
