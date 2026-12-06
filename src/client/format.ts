import type { GameMove } from "../protocol";

/** Full move number for the move at index `i` of a game starting at `startFen`. */
export function moveNumber(i: number, startFen: string): number {
  const [, turn, , , , full] = startFen.split(" ");
  return Math.floor((i + (turn === "b" ? 1 : 0)) / 2) + Number(full ?? 1);
}

/** "12. Nf3" or "12... Nf6". */
export function moveLabel(i: number, moves: GameMove[], startFen: string): string {
  const m = moves[i]!;
  return `${moveNumber(i, startFen)}${m.color === "w" ? "." : "..."} ${m.san}`;
}

/** Move-number prefix for the k-th move of a line starting at `fen`, or "" mid-line on Black's move. */
export function linePrefix(fen: string, k: number): string {
  const [, turn, , , , full] = fen.split(" ");
  const offset = turn === "b" ? 1 : 0;
  const n = Math.floor((k + offset) / 2) + Number(full ?? 1);
  const white = (k + offset) % 2 === 0;
  return white ? `${n}.` : k === 0 ? `${n}...` : "";
}

export function formatClock(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const ss = sec < 20 ? s.toFixed(1).padStart(4, "0") : String(Math.floor(s)).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export function formatSpent(sec: number): string {
  return sec < 10 ? `${sec.toFixed(1)}s` : sec < 60 ? `${Math.round(sec)}s` : `${Math.floor(sec / 60)}m${String(Math.round(sec % 60)).padStart(2, "0")}`;
}

/** Opening name from lichess's `Opening` header or chess.com's `ECOUrl`. */
export function openingName(h: Record<string, string>): string | undefined {
  if (h.Opening) return h.Opening;
  const slug = h.ECOUrl?.split("/openings/")[1];
  return slug ? decodeURIComponent(slug).replace(/-/g, " ").replace(/\.{3}/g, "...") : undefined;
}
