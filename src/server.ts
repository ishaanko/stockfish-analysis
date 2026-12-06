import { Chess } from "chess.js";
import index from "./client/index.html";
import { Engine, type UciScore } from "./engine";
import type { AnalyzeRequest, Eval, GameMove, StreamMsg } from "./protocol";

const PORT = Number(process.env.PORT ?? 3434);
const THREADS = Math.max(1, navigator.hardwareConcurrency - 2);
// Transposition table size. Deep searches (25+) saturate small tables and slow down.
const HASH_MB = Number(process.env.HASH_MB ?? 2048);

/** Accepts a PGN (with or without a [FEN] start) or a bare FEN, which yields a game with no moves. */
function parseGame(input: string) {
  const text = input.trim();
  const chess = new Chess();
  try {
    chess.loadPgn(text);
  } catch {
    try {
      chess.load(text);
    } catch {
      throw new Error("Could not parse input as PGN or FEN");
    }
  }
  const history = chess.history({ verbose: true });
  const moves: GameMove[] = history.map((m) => ({ san: m.san, uci: m.lan, fen: m.after, color: m.color }));
  return { headers: chess.getHeaders(), startFen: history[0]?.before ?? chess.fen(), moves };
}

/** Converts UCI moves to SAN starting from `fen`, stopping at the first illegal one. */
function uciToSan(fen: string, uci: string[]): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const u of uci) {
    try {
      out.push(chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san);
    } catch {
      break;
    }
  }
  return out;
}

function toWhitePov(score: UciScore, sideToMove: "w" | "b"): Eval {
  const s = sideToMove === "w" ? 1 : -1;
  return "cp" in score ? { cp: score.cp * s } : { mate: score.mate * s };
}

async function analyze(req: Request): Promise<Response> {
  const { pgn, depth: rawDepth } = (await req.json()) as AnalyzeRequest;
  const depth = Math.min(30, Math.max(8, Math.round(rawDepth) || 18));
  let game: ReturnType<typeof parseGame>;
  try {
    game = parseGame(pgn);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }

  const engine = await Engine.start({ threads: THREADS, hashMb: HASH_MB });
  req.signal.addEventListener("abort", () => engine.quit());
  const fens = [game.startFen, ...game.moves.map((m) => m.fen)];

  const stream = new ReadableStream<string>({
    async start(ctrl) {
      const emit = (msg: StreamMsg) => ctrl.enqueue(JSON.stringify(msg) + "\n");
      try {
        emit({ type: "game", ...game, depth });
        for (const [ply, fen] of fens.entries()) {
          if (req.signal.aborted) return;
          const pos = new Chess(fen);
          if (pos.isCheckmate() || pos.isStalemate()) {
            const result = pos.isStalemate() ? "1/2-1/2" : pos.turn() === "w" ? "0-1" : "1-0";
            emit({ type: "eval", ply, eval: { result }, best: null, pv: [] });
            continue;
          }
          const r = await engine.search(fen, depth);
          const pv = uciToSan(fen, r.pv.slice(0, 10));
          const best = r.bestmove ? { uci: r.bestmove, san: uciToSan(fen, [r.bestmove])[0] ?? r.bestmove } : null;
          emit({ type: "eval", ply, eval: toWhitePov(r.score, pos.turn()), best, pv });
        }
        emit({ type: "done" });
      } catch (e) {
        if (!req.signal.aborted) emit({ type: "error", message: (e as Error).message });
      } finally {
        engine.quit();
        if (!req.signal.aborted) ctrl.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson" } });
}

const server = Bun.serve({
  port: PORT,
  idleTimeout: 0, // long analyses stream for minutes
  routes: {
    "/": index,
    "/api/analyze": { POST: analyze },
  },
  development: process.env.NODE_ENV !== "production",
});

console.log(`Analysis board on ${server.url}  (engine threads: ${THREADS}, hash: ${HASH_MB}MB)`);
