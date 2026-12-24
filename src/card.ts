import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts, type SKRSContext2D } from "@napi-rs/canvas";
import type { Danger, Mission } from "./store.ts";

/** Raise this after changing how cards look, so that posts already on Discord get the new look too. */
const STYLE_VERSION = 1;

const WIDTH = 1100;
const MARGIN = 40;
const TOP_FRAME = 84;
const BOTTOM_FRAME = 34;
const ICON = 132;
// Discord shows pictures at most about 550 by 350, so a taller card would shrink and get hard to read.
const MIN_HEIGHT = 400;
const MAX_HEIGHT = 700;
const BODY_SIZES = [32, 30, 28, 26];

const COLORS = { text: "#dcd66a", bright: "#f1eb8c", dim: "#a7a659" };
const DANGER_COLORS: Record<Danger, string> = { Low: "#7fb04f", Medium: "#e0b83c", High: "#e07a34", Extreme: "#d8392f" };

// The font comes split by alphabet, so each part gets its own name and they are used in order.
const SUBSETS = ["latin", "latin-ext", "cyrillic", "cyrillic-ext"];
for (const subset of SUBSETS) {
  for (const weight of [400, 700]) {
    const file = fileURLToPath(import.meta.resolve(`@fontsource/arimo/files/arimo-${subset}-${weight}-normal.woff2`));
    GlobalFonts.registerFromPath(file, `Arimo ${subset} ${weight}`);
  }
}
const font = (size: number, weight: 400 | 700 = 400): string =>
  `${size}px ${SUBSETS.map((subset) => `"Arimo ${subset} ${weight}"`).join(", ")}, sans-serif`;

export interface Card {
  png: Buffer;
  /** False when something didn't fit or can't be drawn, so the text next to the card must repeat it. */
  complete: boolean;
}

/** Changes whenever the picture would, so the bot knows when a post needs a new one. */
export function cardKey(mission: Mission): string {
  const { id, title, description, reward, danger, factions, contact } = mission;
  return JSON.stringify([STYLE_VERSION, id, title, description, reward, danger, factions, contact]);
}

export const BANNER_KEY = `banner-${STYLE_VERSION}`;

function wrap(ctx: SKRSContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (let word of paragraph.split(/\s+/)) {
      const joined = line ? `${line} ${word}` : word;
      if (ctx.measureText(joined).width <= width) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      while (ctx.measureText(word).width > width) {
        const letters = [...word];
        let count = letters.length;
        while (count > 1 && ctx.measureText(letters.slice(0, count).join("")).width > width) count--;
        lines.push(letters.slice(0, count).join(""));
        word = letters.slice(count).join("");
      }
      line = word;
    }
    lines.push(line);
  }
  return lines;
}

function clipLines(ctx: SKRSContext2D, lines: string[], max: number, width: number): string[] {
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  let last = kept[max - 1]!;
  while (last && ctx.measureText(`${last}…`).width > width) last = [...last].slice(0, -1).join("");
  kept[max - 1] = `${last.trimEnd()}…`;
  return kept;
}

const MENTION = /<[@#][!&]?\d+>/g;

/** Pictures can't show Discord formatting, so this leaves only the words. */
function plain(text: string): string {
  return text
    .replace(/<a?:(\w+):\d+>/g, ":$1:")
    .replace(MENTION, "[see below]")
    .replace(/\*\*|__|~~|\|\|/g, "");
}

/** A repeatable stand-in for random, so the same card always has the same scratches. */
function scratchRng(seed: number): () => number {
  let state = seed * 7919 + 17;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

function metal(ctx: SKRSContext2D, y: number, height: number): void {
  const gradient = ctx.createLinearGradient(0, y, 0, y + height);
  gradient.addColorStop(0, "#1b1e1b");
  gradient.addColorStop(0.5, "#4a4f49");
  gradient.addColorStop(1, "#1d201d");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, y, WIDTH, height);
}

/** The worn PDA: a metal frame with a grille on top, around a dark green screen. */
function drawDevice(ctx: SKRSContext2D, height: number, seed: number): void {
  const random = scratchRng(seed);
  const screenBottom = height - BOTTOM_FRAME;

  const screen = ctx.createLinearGradient(0, TOP_FRAME, 0, screenBottom);
  screen.addColorStop(0, "#2b302a");
  screen.addColorStop(0.45, "#1f2420");
  screen.addColorStop(1, "#141814");
  ctx.fillStyle = screen;
  ctx.fillRect(0, 0, WIDTH, height);

  for (let i = 0; i < 9; i++) {
    const x = random() * WIDTH;
    const y = TOP_FRAME + random() * (screenBottom - TOP_FRAME);
    const radius = 120 + random() * 200;
    const smudge = ctx.createRadialGradient(x, y, 0, x, y, radius);
    const shade = random() > 0.5 ? "120, 132, 100" : "0, 0, 0";
    smudge.addColorStop(0, `rgba(${shade}, 0.13)`);
    smudge.addColorStop(1, `rgba(${shade}, 0)`);
    ctx.fillStyle = smudge;
    ctx.fillRect(0, TOP_FRAME, WIDTH, screenBottom - TOP_FRAME);
  }
  ctx.lineWidth = 1;
  for (let i = 0; i < 26; i++) {
    const x = random() * WIDTH;
    const y = TOP_FRAME + random() * (screenBottom - TOP_FRAME);
    ctx.strokeStyle = `rgba(190, 200, 170, ${0.03 + random() * 0.06})`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (random() - 0.5) * 160, y + (random() - 0.5) * 50);
    ctx.stroke();
  }
  ctx.fillStyle = "rgba(0, 0, 0, 0.10)";
  for (let y = TOP_FRAME; y < screenBottom; y += 4) ctx.fillRect(0, y, WIDTH, 1);

  metal(ctx, 0, TOP_FRAME);
  ctx.fillStyle = "#0c0e0c";
  ctx.fillRect(0, 0, WIDTH, 26);
  // Raised grips along the top edge.
  for (let i = 0; i < 6; i++) {
    const x = 170 + i * 128;
    const grip = ctx.createLinearGradient(0, 6, 0, 40);
    grip.addColorStop(0, "#4b504b");
    grip.addColorStop(1, "#0f110f");
    ctx.fillStyle = grip;
    ctx.beginPath();
    ctx.roundRect(x, 6, 116, 34, 12);
    ctx.fill();
  }
  // Woven grille.
  for (let y = 46; y < 74; y += 7) {
    for (let x = (y / 7) % 2 < 1 ? 0 : 6; x < WIDTH; x += 12) {
      ctx.fillStyle = "#0d0f0d";
      ctx.fillRect(x, y, 7, 4);
      ctx.fillStyle = "rgba(200, 205, 195, 0.25)";
      ctx.fillRect(x, y + 4, 7, 1);
    }
  }
  metal(ctx, screenBottom, BOTTOM_FRAME);
  ctx.fillStyle = "#0a0c0a";
  ctx.fillRect(0, TOP_FRAME - 5, WIDTH, 5);
  ctx.fillRect(0, screenBottom, WIDTH, 5);
  const shadow = ctx.createLinearGradient(0, TOP_FRAME, 0, TOP_FRAME + 40);
  shadow.addColorStop(0, "rgba(0, 0, 0, 0.55)");
  shadow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = shadow;
  ctx.fillRect(0, TOP_FRAME, WIDTH, 40);
}

function drawTrefoil(ctx: SKRSContext2D, x: number, y: number, radius: number, color: string): void {
  ctx.fillStyle = color;
  for (let blade = 0; blade < 3; blade++) {
    const middle = -Math.PI / 2 + Math.PI / 3 + (blade * 2 * Math.PI) / 3;
    ctx.beginPath();
    ctx.arc(x, y, radius, middle - Math.PI / 6, middle + Math.PI / 6);
    ctx.arc(x, y, radius * 0.3, middle + Math.PI / 6, middle - Math.PI / 6, true);
    ctx.closePath();
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.19, 0, Math.PI * 2);
  ctx.fill();
}

function drawText(ctx: SKRSContext2D, text: string, x: number, y: number, color: string): void {
  ctx.fillStyle = "rgba(0, 0, 0, 0.8)";
  ctx.fillText(text, x + 2, y + 2);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/** Draws the taskboard picture for a mission. Things that change often, such as slots, stay out of it. */
export function drawCard(mission: Mission): Card {
  const measure = createCanvas(1, 1).getContext("2d");
  const headX = MARGIN + ICON + 26;
  const headWidth = WIDTH - headX - MARGIN;
  const bodyWidth = WIDTH - MARGIN * 2;

  measure.font = font(38, 700);
  const oneLine = (text: string): string => plain(text).replaceAll("\n", " ");
  const title = clipLines(measure, wrap(measure, oneLine(mission.title), headWidth), 2, headWidth);
  measure.font = font(30);
  const facts = [`Reward: ${mission.reward}`, `Factions: ${mission.factions}`];
  if (mission.contact) facts.push(`Contact: ${mission.contact}`);
  const wrappedFacts = facts.map((fact) => wrap(measure, oneLine(fact), headWidth));
  const factLines = wrappedFacts.map((wrapped) => clipLines(measure, wrapped, 1, headWidth)[0]!);

  const headTop = TOP_FRAME + 26;
  const headHeight = Math.max(ICON + 6, 34 + title.length * 44 + factLines.length * 37);
  const labelY = headTop + headHeight + 16;
  const bodyTop = labelY + 44;
  const room = MAX_HEIGHT - BOTTOM_FRAME - 20 - bodyTop;

  let size = BODY_SIZES[0]!;
  let lines: string[] = [];
  for (size of BODY_SIZES) {
    measure.font = font(size);
    lines = wrap(measure, plain(mission.description), bodyWidth);
    if (lines.length * size * 1.25 <= room) break;
  }
  const lineHeight = size * 1.25;
  const maxLines = Math.floor(room / lineHeight);
  const hasMention = [mission.description, ...facts].some((text) => text.search(MENTION) >= 0);
  const complete = !hasMention && lines.length <= maxLines && wrappedFacts.every((wrapped) => wrapped.length === 1);
  const body = clipLines(measure, lines, maxLines, bodyWidth);

  const height = Math.ceil(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, bodyTop + body.length * lineHeight + 24 + BOTTOM_FRAME)));
  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext("2d");
  ctx.textBaseline = "top";
  drawDevice(ctx, height, mission.id);

  const danger = DANGER_COLORS[mission.danger];
  ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
  ctx.fillRect(MARGIN, headTop, ICON, ICON);
  ctx.strokeStyle = COLORS.text;
  ctx.lineWidth = 3;
  ctx.strokeRect(MARGIN, headTop, ICON, ICON);
  drawTrefoil(ctx, MARGIN + ICON / 2, headTop + 52, 42, danger);
  ctx.font = font(25, 700);
  ctx.textAlign = "center";
  drawText(ctx, mission.danger.toUpperCase(), MARGIN + ICON / 2, headTop + 100, danger);
  ctx.textAlign = "left";

  let y = headTop - 4;
  ctx.font = font(26);
  drawText(ctx, `S.T.A.L.K.E.R. TASKBOARD  /  TASK #${mission.id}`, headX, y, COLORS.dim);
  y += 36;
  ctx.font = font(38, 700);
  for (const line of title) {
    drawText(ctx, line, headX, y, COLORS.bright);
    y += 44;
  }
  y += 2;
  ctx.font = font(30);
  for (const line of factLines) {
    drawText(ctx, line, headX, y, COLORS.text);
    y += 37;
  }

  ctx.font = font(28, 700);
  drawText(ctx, "Mission details:", MARGIN, labelY, COLORS.dim);
  ctx.font = font(size);
  body.forEach((line, index) => drawText(ctx, line, MARGIN, bodyTop + index * lineHeight, COLORS.text));
  return { png: canvas.toBuffer("image/png"), complete };
}

/** The strip above the board. The board itself stays as text, so it is quick to read. */
export function drawBanner(): Buffer {
  const height = 210;
  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext("2d");
  drawDevice(ctx, height, 1986);
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  const middle = (TOP_FRAME + height - BOTTOM_FRAME) / 2 + 2;
  ctx.font = font(50, 700);
  const text = "S.T.A.L.K.E.R. TASKBOARD";
  drawText(ctx, text, WIDTH / 2, middle, COLORS.bright);
  const half = ctx.measureText(text).width / 2 + 60;
  drawTrefoil(ctx, WIDTH / 2 - half, middle, 32, COLORS.text);
  drawTrefoil(ctx, WIDTH / 2 + half, middle, 32, COLORS.text);
  return canvas.toBuffer("image/png");
}
