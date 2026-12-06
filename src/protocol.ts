// Shapes shared by the server (which streams them as NDJSON) and the client.

/** Evaluation of a position from White's point of view. `mate` > 0 means White mates. */
export type Eval =
  | { cp: number }
  | { mate: number }
  | { result: "1-0" | "0-1" | "1/2-1/2" };

export type Color = "w" | "b";

export type GameMove = {
  san: string;
  uci: string;
  /** Position after the move. */
  fen: string;
  color: Color;
  /** Mover's remaining clock in seconds, from a PGN `[%clk h:mm:ss]` comment. */
  clock?: number;
};

/** A move in an engine line, with the position it leads to. */
export type LineMove = { san: string; uci: string; fen: string };

export type StreamMsg =
  | { type: "game"; startFen: string; headers: Record<string, string>; moves: GameMove[]; depth: number }
  | {
      type: "eval";
      ply: number;
      eval: Eval;
      depth: number;
      /** Engine's principal variation; pv[0] is its best move. Empty in terminal positions. */
      pv: LineMove[];
    }
  | { type: "done" }
  | { type: "error"; message: string };

export type AnalyzeRequest = { pgn: string; depth: number };
