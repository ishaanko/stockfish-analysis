// Shapes shared by the server (which streams them as NDJSON) and the client.

/** Evaluation of a position from White's point of view. `mate` > 0 means White mates. */
export type Eval =
  | { cp: number }
  | { mate: number }
  | { result: "1-0" | "0-1" | "1/2-1/2" };

export type Color = "w" | "b";

export type GameMove = { san: string; uci: string; fen: string; color: Color };

export type StreamMsg =
  | { type: "game"; startFen: string; headers: Record<string, string>; moves: GameMove[]; depth: number }
  | {
      type: "eval";
      ply: number;
      eval: Eval;
      best: { uci: string; san: string } | null;
      pv: string[];
    }
  | { type: "done" }
  | { type: "error"; message: string };

export type AnalyzeRequest = { pgn: string; depth: number };
