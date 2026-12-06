// Move judgements and accuracy, following lichess's published formulas
// (lila: WinPercent, AccuracyPercent, Advice).
import type { Color, Eval, GameMove, LineMove } from "../protocol";

export type Judgement = "best" | "good" | "inaccuracy" | "mistake" | "blunder";

export type PositionEval = { eval: Eval; depth: number; pv: LineMove[] };

export type MoveReport = {
  judgement: Judgement;
  /** Drop in the mover's win%, 0..100. */
  winLoss: number;
  /** Centipawn loss for the mover, capped at 1000. */
  cpLoss: number;
  /** Engine's preferred move in the position before this move. */
  best: LineMove | null;
};

export type PlayerSummary = {
  accuracy: number | null;
  acpl: number | null;
  counts: Record<Judgement, number>;
};

/** Centipawn equivalent from White's view. Mates map to 1100..2000 like lichess. */
export function evalToCp(e: Eval): number {
  if ("cp" in e) return e.cp;
  if ("mate" in e) return Math.sign(e.mate) * (21 - Math.min(10, Math.abs(e.mate))) * 100;
  return e.result === "1-0" ? 10_000 : e.result === "0-1" ? -10_000 : 0;
}

/** White's winning chance, 0..100. */
export function winPercent(e: Eval): number {
  const cp = Math.max(-1000, Math.min(1000, evalToCp(e)));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function formatEval(e: Eval): string {
  if ("result" in e) return e.result;
  if ("mate" in e) return e.mate > 0 ? `#${e.mate}` : `#-${-e.mate}`;
  const p = e.cp / 100;
  return (p > 0 ? "+" : "") + p.toFixed(Math.abs(p) >= 10 ? 0 : 1);
}

/** Standard annotation glyphs. Best moves get none: "!" means a strong non-obvious move. */
export const GLYPH: Record<Judgement, string> = {
  best: "",
  good: "",
  inaccuracy: "?!",
  mistake: "?",
  blunder: "??",
};

const pov = (win: number, color: Color) => (color === "w" ? win : 100 - win);

/** Per-move accuracy from the mover's win% before and after (lichess AccuracyPercent). */
function moveAccuracy(before: number, after: number): number {
  if (after >= before) return 100;
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * (before - after)) - 3.166924740191411;
  return Math.max(0, Math.min(100, raw + 1));
}

/** Judges every move whose before/after positions are both evaluated. */
export function judgeMoves(moves: GameMove[], evals: (PositionEval | undefined)[]): (MoveReport | undefined)[] {
  return moves.map((m, i) => {
    const before = evals[i];
    const after = evals[i + 1];
    if (!before || !after) return undefined;
    const winLoss = Math.max(0, pov(winPercent(before.eval), m.color) - pov(winPercent(after.eval), m.color));
    const sign = m.color === "w" ? 1 : -1;
    const clampCp = (e: Eval) => Math.max(-1000, Math.min(1000, evalToCp(e))) * sign;
    const cpLoss = Math.max(0, clampCp(before.eval) - clampCp(after.eval));
    const best = before.pv[0] ?? null;
    const judgement: Judgement =
      best?.uci === m.uci
        ? "best"
        : winLoss >= 15
          ? "blunder"
          : winLoss >= 10
            ? "mistake"
            : winLoss >= 5
              ? "inaccuracy"
              : "good";
    return { judgement, winLoss, cpLoss, best };
  });
}

const stdDev = (xs: number[]) => {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / xs.length);
};

/**
 * Lichess game accuracy: per-move accuracies averaged two ways (weighted by
 * local eval volatility, and harmonic), then the two averaged. `wins` has one
 * entry per position, so moves.length + 1.
 */
function gameAccuracy(wins: number[], moves: GameMove[]): Record<Color, number | null> {
  const size = Math.max(2, Math.min(8, Math.floor(moves.length / 10)));
  const head = wins.slice(0, size);
  const windows: number[][] = Array.from({ length: Math.max(0, Math.min(size, wins.length) - 2) }, () => head);
  for (let i = 0; i + size <= wins.length; i++) windows.push(wins.slice(i, i + size));
  const weights = windows.map((w) => Math.max(0.5, Math.min(12, stdDev(w))));

  const per: Record<Color, { acc: number; w: number }[]> = { w: [], b: [] };
  moves.forEach((m, i) => {
    const acc = moveAccuracy(pov(wins[i]!, m.color), pov(wins[i + 1]!, m.color));
    per[m.color].push({ acc, w: weights[i] ?? 1 });
  });
  const combine = (xs: { acc: number; w: number }[]) => {
    if (!xs.length) return null;
    const weighted = xs.reduce((a, x) => a + x.acc * x.w, 0) / xs.reduce((a, x) => a + x.w, 0);
    const harmonic = xs.length / xs.reduce((a, x) => a + 1 / Math.max(1, x.acc), 0);
    return (weighted + harmonic) / 2;
  };
  return { w: combine(per.w), b: combine(per.b) };
}

export function summarize(
  moves: GameMove[],
  evals: (PositionEval | undefined)[],
  reports: (MoveReport | undefined)[],
): Record<Color, PlayerSummary> {
  // Evals stream in order, so accuracy is computed live over the evaluated prefix.
  const wins: number[] = [];
  for (const e of evals) {
    if (!e) break;
    wins.push(winPercent(e.eval));
  }
  const acc = wins.length >= 2 ? gameAccuracy(wins, moves.slice(0, wins.length - 1)) : { w: null, b: null };
  const make = (color: Color): PlayerSummary => {
    const mine = reports.filter((r, i): r is MoveReport => !!r && moves[i]!.color === color);
    const counts: Record<Judgement, number> = { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 };
    for (const r of mine) counts[r.judgement]++;
    const acpl = mine.length ? Math.round(mine.reduce((a, r) => a + r.cpLoss, 0) / mine.length) : null;
    return { accuracy: acc[color], acpl, counts };
  };
  return { w: make("w"), b: make("b") };
}

export const isError = (j: Judgement | undefined) => j === "inaccuracy" || j === "mistake" || j === "blunder";

/** Seconds spent on each move, from PGN clocks and TimeControl increment; undefined without clocks. */
export function timeSpent(moves: GameMove[], headers: Record<string, string>): (number | undefined)[] {
  const [base, inc] = (headers.TimeControl ?? "").split("+").map(Number);
  return moves.map((m, i) => {
    const prev = i >= 2 ? moves[i - 2]!.clock : base;
    if (m.clock == null || prev == null || Number.isNaN(prev)) return undefined;
    return Math.max(0, prev - m.clock + (inc || 0));
  });
}
