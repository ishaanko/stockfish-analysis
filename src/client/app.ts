import { Chessground } from "chessground";
import type { Key } from "chessground/types";
import type { DrawShape } from "chessground/draw";
import type { GameMove, StreamMsg } from "../protocol";
import {
  formatEval,
  GLYPH,
  judgeMoves,
  summarize,
  winPercent,
  type MoveReport,
  type PositionEval,
} from "./analysis";

type Game = Extract<StreamMsg, { type: "game" }>;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const els = {
  form: $<HTMLFormElement>("input"),
  pgn: $<HTMLTextAreaElement>("pgn"),
  depth: $<HTMLInputElement>("depth"),
  status: $("status"),
  bar: $("bar"),
  barFill: $("bar-fill"),
  barLabel: $("bar-label"),
  top: $("players-top"),
  bottom: $("players-bottom"),
  summary: $("summary"),
  info: $("info"),
  moves: $("moves"),
  graph: $("graph"),
};

const state = {
  game: null as Game | null,
  evals: [] as (PositionEval | undefined)[],
  reports: [] as (MoveReport | undefined)[],
  ply: 0,
  orientation: "white" as "white" | "black",
  abort: null as AbortController | null,
};

const cg = Chessground($("board"), {
  viewOnly: true,
  coordinates: true,
  animation: { duration: 120 },
  drawable: { enabled: false, visible: true },
});

const STORAGE_KEY = "analysis:pgn";
try {
  els.pgn.value = localStorage.getItem(STORAGE_KEY) ?? "";
} catch {}

const uciSquares = (uci: string) => [uci.slice(0, 2), uci.slice(2, 4)] as [Key, Key];
const moveNumber = (ply: number, startFen: string) => {
  const [, turn, , , , full] = startFen.split(" ");
  const offset = turn === "b" ? 1 : 0;
  return Math.floor((ply + offset) / 2) + Number(full ?? 1);
};

/** Formats a SAN line with move numbers, starting from `fen`. */
function formatLine(fen: string, sans: string[]): string {
  const [, turn, , , , full] = fen.split(" ");
  let n = Number(full ?? 1);
  let white = turn === "w";
  return sans
    .map((san, i) => {
      const prefix = white ? `${n}. ` : i === 0 ? `${n}... ` : "";
      if (!white) n++;
      white = !white;
      return prefix + san;
    })
    .join(" ");
}

function fenAt(ply: number): string {
  const g = state.game!;
  return ply === 0 ? g.startFen : g.moves[ply - 1]!.fen;
}

// ---- rendering ----

function renderBoard() {
  const g = state.game;
  if (!g) return;
  const fen = fenAt(state.ply);
  const move: GameMove | undefined = g.moves[state.ply - 1];
  const turn = fen.split(" ")[1] === "w" ? "white" : "black";
  const shapes: DrawShape[] = [];
  const best = state.evals[state.ply]?.best;
  if (best) {
    const [orig, dest] = uciSquares(best.uci);
    shapes.push({ orig, dest, brush: "paleBlue" });
  }
  const report = state.reports[state.ply - 1];
  if (report?.best && ["inaccuracy", "mistake", "blunder"].includes(report.judgement)) {
    const [orig, dest] = uciSquares(report.best.uci);
    shapes.push({ orig, dest, brush: "green" });
  }
  cg.set({
    fen,
    orientation: state.orientation,
    turnColor: turn,
    lastMove: move ? uciSquares(move.uci) : undefined,
    check: move && /[+#]$/.test(move.san) ? turn : false,
  });
  cg.setAutoShapes(shapes);
}

function renderBar() {
  const e = state.evals[state.ply]?.eval;
  const win = e ? winPercent(e) : 50;
  els.bar.classList.toggle("flipped", state.orientation === "black");
  els.barFill.style.height = `${win}%`;
  els.barLabel.textContent = e ? formatEval(e).replace(/^\+/, "") : "";
  els.barLabel.classList.toggle("black", win < 50);
}

function renderPlayers() {
  const g = state.game;
  if (!g) return;
  const s = summarize(g.moves, state.evals, state.reports);
  const player = (c: "w" | "b") => {
    const name = g.headers[c === "w" ? "White" : "Black"] ?? (c === "w" ? "White" : "Black");
    const elo = g.headers[c === "w" ? "WhiteElo" : "BlackElo"];
    const acc = s[c].accuracy;
    return `<span>${esc(name)}${elo ? ` <span class="acc">${esc(elo)}</span>` : ""}</span>${
      acc != null ? `<span class="acc">${acc.toFixed(1)}%</span>` : ""
    }`;
  };
  const [top, bottom] = state.orientation === "white" ? (["b", "w"] as const) : (["w", "b"] as const);
  els.top.innerHTML = player(top);
  els.bottom.innerHTML = player(bottom);

  const cell = (v: number | null, f: (n: number) => string) => (v == null ? "" : f(v));
  els.summary.innerHTML = `
    <thead><tr><th></th><th>Accuracy</th><th>ACPL</th><th class="j-best">Best</th><th class="j-inaccuracy">?!</th><th class="j-mistake">?</th><th class="j-blunder">??</th></tr></thead>
    <tbody>${(["w", "b"] as const)
      .map(
        (c) => `<tr><td>${c === "w" ? "White" : "Black"}</td>
        <td class="big">${cell(s[c].accuracy, (n) => n.toFixed(1))}</td>
        <td>${cell(s[c].acpl, String)}</td>
        <td>${s[c].counts.best}</td><td>${s[c].counts.inaccuracy}</td><td>${s[c].counts.mistake}</td><td>${s[c].counts.blunder}</td></tr>`,
      )
      .join("")}</tbody>`;
}

const LABEL = { best: "Best move", good: "", inaccuracy: "Inaccuracy", mistake: "Mistake", blunder: "Blunder" };

function renderInfo() {
  const g = state.game;
  if (!g) return;
  const pe = state.evals[state.ply];
  const move = g.moves[state.ply - 1];
  const report = state.reports[state.ply - 1];
  let html = `<span class="eval">${pe ? formatEval(pe.eval) : "..."}</span><span class="acc">depth ${g.depth}</span>`;
  if (move) {
    const num = moveNumber(state.ply - 1, g.startFen);
    const label = `${num}${move.color === "w" ? "." : "..."} ${move.san}`;
    html += `<div>${esc(label)}`;
    if (report && report.judgement !== "good") {
      const tag = [GLYPH[report.judgement], LABEL[report.judgement]].filter(Boolean).join(" ");
      html += ` <span class="j-${report.judgement}">${tag}</span>`;
      if (report.judgement !== "best" && report.best) html += `. Best was <b>${esc(report.best.san)}</b>`;
    }
    html += `</div>`;
  }
  if (pe?.pv.length) html += `<div class="line">${esc(formatLine(fenAt(state.ply), pe.pv))}</div>`;
  els.info.innerHTML = html;
}

function renderMoves() {
  const g = state.game;
  if (!g) return;
  let html = "";
  g.moves.forEach((m, i) => {
    if (m.color === "w" || i === 0) {
      html += `<span class="num">${moveNumber(i, g.startFen)}.</span>`;
      if (m.color === "b") html += `<span></span>`;
    }
    const r = state.reports[i];
    const e = state.evals[i + 1];
    const j = r && r.judgement !== "good" && r.judgement !== "best" ? r.judgement : null;
    html += `<button data-ply="${i + 1}" class="${state.ply === i + 1 ? "cur" : ""}">
      <span class="${j ? `j-${j}` : ""}">${esc(m.san)}${j ? GLYPH[j] : ""}</span>
      <span class="ev">${e ? formatEval(e.eval) : ""}</span></button>`;
  });
  els.moves.innerHTML = html;
  els.moves.querySelector(".cur")?.scrollIntoView({ block: "nearest" });
}

function renderGraph() {
  const g = state.game;
  const w = els.graph.clientWidth;
  const h = els.graph.clientHeight;
  if (!g || !w) {
    els.graph.innerHTML = "";
    return;
  }
  const n = Math.max(1, g.moves.length);
  const x = (ply: number) => (ply / n) * w;
  const y = (win: number) => h - (win / 100) * h;

  const pts: string[] = [];
  for (let i = 0; i < state.evals.length; i++) {
    const e = state.evals[i];
    if (!e) break;
    pts.push(`${x(i).toFixed(1)},${y(winPercent(e.eval)).toFixed(1)}`);
  }
  const last = pts.length - 1;
  const area = pts.length ? `M0,${h} L${pts.join(" L")} L${x(last).toFixed(1)},${h} Z` : "";

  const dots = state.reports
    .map((r, i) => {
      if (!r || !["inaccuracy", "mistake", "blunder"].includes(r.judgement)) return "";
      const e = state.evals[i + 1]!;
      return `<circle cx="${x(i + 1)}" cy="${y(winPercent(e.eval))}" r="3.5" fill="var(--${r.judgement})" />`;
    })
    .join("");

  els.graph.innerHTML = `<svg width="${w}" height="${h}">
    <rect width="${w}" height="${h}" fill="#262626" />
    <path d="${area}" fill="#e6e6e6" />
    <line x1="0" x2="${w}" y1="${h / 2}" y2="${h / 2}" stroke="#777" stroke-dasharray="2 3" />
    <line x1="${x(state.ply)}" x2="${x(state.ply)}" y1="0" y2="${h}" stroke="var(--accent)" stroke-width="2" />
    ${dots}
  </svg>`;
}

function render() {
  renderBoard();
  renderBar();
  renderPlayers();
  renderInfo();
  renderMoves();
  renderGraph();
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

// ---- navigation ----

function goto(ply: number) {
  const g = state.game;
  if (!g) return;
  const next = Math.max(0, Math.min(g.moves.length, ply));
  if (next === state.ply) return;
  state.ply = next;
  render();
}

els.moves.addEventListener("click", (ev) => {
  const btn = (ev.target as HTMLElement).closest<HTMLElement>("button[data-ply]");
  if (btn) goto(Number(btn.dataset.ply));
});

function seekFromGraph(ev: PointerEvent) {
  const g = state.game;
  if (!g) return;
  const rect = els.graph.getBoundingClientRect();
  goto(Math.round(((ev.clientX - rect.left) / rect.width) * g.moves.length));
}
els.graph.addEventListener("pointerdown", (ev) => {
  els.graph.setPointerCapture(ev.pointerId);
  seekFromGraph(ev);
});
els.graph.addEventListener("pointermove", (ev) => {
  if (els.graph.hasPointerCapture(ev.pointerId)) seekFromGraph(ev);
});

document.addEventListener("keydown", (ev) => {
  if (ev.target instanceof HTMLTextAreaElement || ev.target instanceof HTMLInputElement) return;
  const keys: Record<string, () => void> = {
    ArrowLeft: () => goto(state.ply - 1),
    ArrowRight: () => goto(state.ply + 1),
    ArrowUp: () => goto(0),
    ArrowDown: () => goto(Infinity),
    Home: () => goto(0),
    End: () => goto(Infinity),
    f: () => {
      state.orientation = state.orientation === "white" ? "black" : "white";
      render();
    },
  };
  const fn = keys[ev.key];
  if (fn) {
    ev.preventDefault();
    fn();
  }
});

new ResizeObserver(() => renderGraph()).observe(els.graph);

// ---- analysis stream ----

function setStatus(text: string, error = false) {
  els.status.textContent = text;
  els.status.classList.toggle("error", error);
}

async function analyze() {
  state.abort?.abort();
  const abort = (state.abort = new AbortController());
  const pgn = els.pgn.value;
  try {
    localStorage.setItem(STORAGE_KEY, pgn);
  } catch {}

  setStatus("Starting engine");
  const res = await fetch("/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pgn, depth: Number(els.depth.value) }),
    signal: abort.signal,
  });
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    return setStatus(body?.error ?? `Request failed (${res.status})`, true);
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      handle(JSON.parse(buf.slice(0, nl)) as StreamMsg);
      buf = buf.slice(nl + 1);
    }
  }
}

function handle(msg: StreamMsg) {
  switch (msg.type) {
    case "game":
      state.game = msg;
      state.evals = [];
      state.reports = [];
      state.ply = 0;
      setStatus(`0 / ${msg.moves.length + 1}`);
      break;
    case "eval": {
      const g = state.game!;
      state.evals[msg.ply] = { eval: msg.eval, best: msg.best, pv: msg.pv };
      state.reports = judgeMoves(g.moves, state.evals);
      setStatus(`${msg.ply + 1} / ${g.moves.length + 1}`);
      break;
    }
    case "done":
      setStatus(`Done, depth ${state.game?.depth}`);
      break;
    case "error":
      setStatus(msg.message, true);
      break;
  }
  render();
}

els.form.addEventListener("submit", (ev) => {
  ev.preventDefault();
  analyze().catch((e: Error) => {
    if (e.name !== "AbortError") setStatus(e.message, true);
  });
});
