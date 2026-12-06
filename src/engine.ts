import { $, Glob } from "bun";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

const APP = process.env.STOCKFISH_APP ?? "/Applications/Stockfish.app/Contents";
const LOCAL_BIN = new URL("../.engine/stockfish", import.meta.url).pathname;

/**
 * The App Store build of Stockfish.app ships a UCI binary signed with
 * `app-sandbox` + `inherit`, which traps (SIGTRAP) when launched from a
 * non-sandboxed parent. We copy it once and ad-hoc re-sign the copy without
 * entitlements. The app itself is never modified.
 */
async function ensureBinary(): Promise<string> {
  if (await Bun.file(LOCAL_BIN).exists()) return LOCAL_BIN;
  const arch = process.arch === "arm64" ? "stockfish-arm64" : "stockfish-x86-64-bmi2";
  const src = `${APP}/MacOS/${arch}`;
  if (!(await Bun.file(src).exists())) throw new Error(`Stockfish binary not found at ${src}`);
  await mkdir(dirname(LOCAL_BIN), { recursive: true });
  await $`cp ${src} ${LOCAL_BIN} && codesign --remove-signature ${LOCAL_BIN} && codesign -s - ${LOCAL_BIN}`.quiet();
  return LOCAL_BIN;
}

/** The app keeps its NNUE net in Resources rather than embedding it in the binary. */
async function findNet(): Promise<string> {
  for await (const f of new Glob("*.nnue").scan({ cwd: `${APP}/Resources`, absolute: true })) return f;
  throw new Error(`No .nnue network found in ${APP}/Resources`);
}

/** Score from the side to move's point of view, as UCI reports it. */
export type UciScore = { cp: number } | { mate: number };
export type SearchResult = { score: UciScore; pv: string[]; bestmove: string | null };

/** Minimal UCI client: one process, one search at a time. */
export class Engine {
  private lines: AsyncGenerator<string>;

  private constructor(private proc: Bun.Subprocess<"pipe", "pipe", "ignore">) {
    this.lines = readLines(proc.stdout);
  }

  static async start(opts: { threads: number; hashMb: number }): Promise<Engine> {
    const [bin, net] = await Promise.all([ensureBinary(), findNet()]);
    const engine = new Engine(Bun.spawn([bin], { stdin: "pipe", stdout: "pipe", stderr: "ignore" }));
    engine.send("uci");
    await engine.until((l) => l === "uciok");
    engine.send(`setoption name EvalFile value ${net}`);
    engine.send(`setoption name Threads value ${opts.threads}`);
    engine.send(`setoption name Hash value ${opts.hashMb}`);
    engine.send("ucinewgame");
    engine.send("isready");
    await engine.until((l) => l === "readyok");
    return engine;
  }

  private send(cmd: string) {
    this.proc.stdin.write(cmd + "\n");
    this.proc.stdin.flush();
  }

  private async until(match: (line: string) => boolean, onLine?: (line: string) => void) {
    for (;;) {
      const { value, done } = await this.lines.next();
      if (done) throw new Error("Stockfish exited unexpectedly");
      onLine?.(value);
      if (match(value)) return value;
    }
  }

  async search(fen: string, depth: number): Promise<SearchResult> {
    let score: UciScore = { cp: 0 };
    let pv: string[] = [];
    this.send(`position fen ${fen}`);
    this.send(`go depth ${depth}`);
    const last = await this.until(
      (l) => l.startsWith("bestmove"),
      (l) => {
        // Skip bound-only lines; they are not exact scores.
        if (!l.startsWith("info") || !l.includes(" pv ") || /\b(lower|upper)bound\b/.test(l)) return;
        const m = l.match(/ score (cp|mate) (-?\d+)/);
        if (!m) return;
        score = m[1] === "cp" ? { cp: Number(m[2]) } : { mate: Number(m[2]) };
        pv = l.slice(l.indexOf(" pv ") + 4).trim().split(/\s+/);
      },
    );
    const bestmove = last.split(/\s+/)[1];
    return { score, pv, bestmove: bestmove && bestmove !== "(none)" ? bestmove : null };
  }

  quit() {
    try {
      this.send("quit");
    } catch {}
    this.proc.kill();
  }
}

async function* readLines(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of stream) {
    buf += decoder.decode(chunk, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      yield buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
    }
  }
}
