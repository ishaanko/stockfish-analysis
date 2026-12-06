import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FileUp,
  FlipVertical2,
  MoveUpRight,
  SkipBack,
  SkipForward,
  Square,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Color } from "../protocol";
import { isError, judgeMoves, summarize, timeSpent, type Judgement } from "./analysis";
import { Board, EvalBar } from "./Board";
import { Button } from "./components/ui/button";
import { Kbd } from "./components/ui/kbd";
import { Progress } from "./components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./components/ui/select";
import { Textarea } from "./components/ui/textarea";
import { Toggle } from "./components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip";
import { moveLabel, openingName } from "./format";
import { Graph } from "./Graph";
import { EnginePanel, MoveList, PlayerStrip, Summary } from "./panels";
import { useAnalysis } from "./useAnalysis";
import { cn } from "@/lib/utils";

/** Rough per-position cost on an M-series Mac with 8 threads. */
const DEPTHS: [number, string][] = [
  [14, "~0.1s"],
  [16, "~0.3s"],
  [18, "~0.5s"],
  [20, "~1s"],
  [22, "~3s"],
  [24, "~6s"],
  [26, "~15s"],
  [30, "~1m"],
];

const SAMPLE = `[Event "Paris Opera"]
[Date "1858.??.??"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

/** localStorage that never throws (private windows, blocked storage). */
function usePersisted<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }, [key, value]);
  return [value, setValue] as const;
}

function Tip({ label, kbd, children }: { label: string; kbd?: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent className="flex items-center gap-2">
        {label}
        {kbd && <Kbd>{kbd}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

type Preview = { which: "current" | "previous"; idx: number };

export function App() {
  const { state, start, stop } = useAnalysis();
  const [pgn, setPgn] = usePersisted("pgn", "");
  const [depth, setDepth] = usePersisted("depth", 18);
  const [orientation, setOrientation] = usePersisted<"white" | "black">("orientation", "white");
  const [arrows, setArrows] = usePersisted("arrows", true);
  const [inputOpen, setInputOpen] = useState(true);
  const [ply, setPly] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [copied, setCopied] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const game = state.game;
  const moves = game?.moves ?? [];
  const running = state.status === "starting" || state.status === "running";
  const reports = useMemo(() => judgeMoves(moves, state.evals), [moves, state.evals]);
  const summary = useMemo(() => summarize(moves, state.evals, reports), [moves, state.evals, reports]);
  const spent = useMemo(() => (game ? timeSpent(game.moves, game.headers) : []), [game]);

  // New game: reset the view and collapse the input.
  useEffect(() => {
    setPly(0);
    setPreview(null);
    if (game) setInputOpen(false);
  }, [game]);

  const fenAt = (p: number) => (p === 0 ? game!.startFen : moves[p - 1]!.fen);

  // The engine line being previewed, anchored at the current or previous position.
  const previewBase = preview ? (preview.which === "current" ? ply : ply - 1) : null;
  const previewLine = previewBase != null ? (state.evals[previewBase]?.pv ?? []) : [];
  const previewMove = preview ? previewLine[preview.idx] : undefined;

  function goto(p: number) {
    if (!game) return;
    setPreview(null);
    setPly(Math.max(0, Math.min(moves.length, p)));
  }

  function step(d: 1 | -1) {
    if (!preview) return goto(ply + d);
    const idx = preview.idx + d;
    if (idx < 0) setPreview(null);
    else if (idx < previewLine.length) setPreview({ ...preview, idx });
  }

  /** Next (or previous) error by anyone, or the next move of a given judgement by one side. */
  function jump(dir: 1 | -1, filter: (j: Judgement | undefined, c: Color) => boolean) {
    const n = moves.length;
    for (let k = 1; k <= n; k++) {
      const i = (((ply - 1 + dir * k) % n) + n) % n;
      if (filter(reports[i]?.judgement, moves[i]!.color)) return goto(i + 1);
    }
  }

  function analyze() {
    if (pgn.trim()) start(pgn, depth);
  }

  async function loadFile(file: File | undefined) {
    if (file) setPgn(await file.text());
  }

  function copyFen() {
    navigator.clipboard.writeText(shownFen).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  }

  const flip = () => setOrientation((o) => (o === "white" ? "black" : "white"));

  // Keyboard handler reads the latest render's closures through a ref.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
    if (!game || e.metaKey || e.ctrlKey || e.altKey) return;
    const map: Record<string, () => void> = {
      ArrowLeft: () => step(-1),
      ArrowRight: () => step(1),
      ArrowUp: () => goto(0),
      ArrowDown: () => goto(Infinity),
      Home: () => goto(0),
      End: () => goto(Infinity),
      Escape: () => setPreview(null),
      f: flip,
      a: () => setArrows((v) => !v),
      n: () => jump(1, (j) => isError(j)),
      p: () => jump(-1, (j) => isError(j)),
      c: copyFen,
    };
    const fn = map[e.key];
    if (fn) {
      e.preventDefault();
      fn();
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  if (!game) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-3 p-4 pt-[12vh]">
        <InputPanel
          pgn={pgn}
          setPgn={setPgn}
          depth={depth}
          setDepth={setDepth}
          running={running}
          onAnalyze={analyze}
          onStop={stop}
          onFile={loadFile}
          fileRef={fileRef}
          onSample={() => setPgn(SAMPLE)}
          error={state.status === "error" ? state.error : undefined}
          rows={10}
        />
      </div>
    );
  }

  const h = game.headers;
  const names: Record<Color, string> = { w: h.White || "White", b: h.Black || "Black" };
  const move = moves[ply - 1];
  const shownFen = previewMove?.fen ?? fenAt(ply);
  const shownLast = previewMove?.uci ?? move?.uci;
  const shownSan = previewMove?.san ?? move?.san;
  const turn = shownFen.split(" ")[1] as Color;
  const report = reports[ply - 1];
  const here = state.evals[ply];

  const boardArrows: { uci: string; brush: "paleBlue" | "green" }[] = [];
  if (arrows) {
    if (preview) {
      const next = previewLine[preview.idx + 1];
      if (next) boardArrows.push({ uci: next.uci, brush: "paleBlue" });
    } else {
      if (here?.pv[0]) boardArrows.push({ uci: here.pv[0].uci, brush: "paleBlue" });
      if (report?.best && isError(report.judgement)) boardArrows.push({ uci: report.best.uci, brush: "green" });
    }
  }

  // Remaining clock for a side at the current ply: its latest move's clock, else the base time.
  const clockFor = (c: Color) => {
    for (let i = ply - 1; i >= 0; i--) if (moves[i]!.color === c && moves[i]!.clock != null) return moves[i]!.clock;
    const base = Number((h.TimeControl ?? "").split("+")[0]);
    return moves.some((m) => m.clock != null) && base ? base : undefined;
  };
  const strip = (c: Color) => (
    <PlayerStrip
      color={c}
      name={names[c]}
      elo={c === "w" ? h.WhiteElo : h.BlackElo}
      accuracy={summary[c].accuracy}
      clock={clockFor(c)}
      toMove={!preview && turn === c}
    />
  );
  const [topColor, bottomColor]: [Color, Color] = orientation === "white" ? ["b", "w"] : ["w", "b"];

  const total = moves.length + 1;
  const pct = (state.evaluated / total) * 100;
  const eta =
    running && state.firstEvalAt && state.evaluated > 1
      ? ((Date.now() - state.firstEvalAt) / (state.evaluated - 1)) * (total - state.evaluated)
      : null;
  const meta = [h.Result && h.Result !== "*" ? h.Result : null, h.Event && h.Event !== "?" ? h.Event : null, h.Date?.replace(/\.\?\?/g, "").replace(/^\?+$/, "") || null, openingName(h)].filter(Boolean);

  return (
    <div className="flex min-h-svh flex-col gap-2 p-4 [--board:max(280px,min(calc(100svh-196px),calc(100vw-500px)))] max-lg:[--board:calc(100vw-64px)]">
      <header className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="font-semibold">
          {names.w} <span className="font-normal text-muted-foreground">vs</span> {names.b}
        </h1>
        <span className="text-muted-foreground">{meta.join("  ·  ")}</span>
        <div className="ml-auto flex items-center gap-2">
          {running ? (
            <>
              <span className="font-mono text-xs text-muted-foreground">
                {state.evaluated}/{total} · depth {game.depth}
                {eta != null && ` · ${formatEta(eta)} left`}
              </span>
              <Button size="xs" variant="secondary" onClick={stop}>
                <Square className="fill-current" /> Stop
              </Button>
            </>
          ) : (
            <span className="font-mono text-xs text-muted-foreground">
              {state.status === "stopped" ? `stopped at ${state.evaluated}/${total}` : state.status === "error" ? "" : `depth ${game.depth}`}
            </span>
          )}
          {state.status === "error" && <span className="text-xs text-destructive">{state.error}</span>}
          <Button size="xs" variant={inputOpen ? "secondary" : "outline"} onClick={() => setInputOpen((v) => !v)}>
            {inputOpen ? "Hide PGN" : "New game"}
          </Button>
        </div>
      </header>
      {running && <Progress value={pct} className="h-0.5 rounded-none bg-secondary [&>*]:bg-cursor [&>*]:transition-none" />}
      {inputOpen && (
        <InputPanel
          pgn={pgn}
          setPgn={setPgn}
          depth={depth}
          setDepth={setDepth}
          running={running}
          onAnalyze={analyze}
          onStop={stop}
          onFile={loadFile}
          fileRef={fileRef}
          onSample={() => setPgn(SAMPLE)}
          rows={5}
        />
      )}

      <main className="grid gap-5 lg:grid-cols-[auto_minmax(360px,1fr)]">
        <section className="flex w-fit max-w-full min-w-0 flex-col gap-1">
          {strip(topColor)}
          <div className="flex gap-1">
            <EvalBar value={(previewBase != null ? state.evals[previewBase] : here)?.eval} orientation={orientation} />
            <Board fen={shownFen} lastMove={shownLast} check={!!shownSan && /[+#]$/.test(shownSan)} orientation={orientation} arrows={boardArrows} />
          </div>
          {strip(bottomColor)}
          <div className="flex flex-wrap items-center gap-0.5 pl-6">
            <Tip label="Start" kbd="↑">
              <Button size="icon-sm" variant="ghost" onClick={() => goto(0)}>
                <ChevronFirst />
              </Button>
            </Tip>
            <Tip label="Back" kbd="←">
              <Button size="icon-sm" variant="ghost" onClick={() => step(-1)}>
                <ChevronLeft />
              </Button>
            </Tip>
            <Tip label="Forward" kbd="→">
              <Button size="icon-sm" variant="ghost" onClick={() => step(1)}>
                <ChevronRight />
              </Button>
            </Tip>
            <Tip label="End" kbd="↓">
              <Button size="icon-sm" variant="ghost" onClick={() => goto(Infinity)}>
                <ChevronLast />
              </Button>
            </Tip>
            <span className="mx-1 h-4 w-px bg-border" />
            <Tip label="Previous error" kbd="P">
              <Button size="icon-sm" variant="ghost" onClick={() => jump(-1, (j) => isError(j))}>
                <SkipBack />
              </Button>
            </Tip>
            <Tip label="Next error" kbd="N">
              <Button size="icon-sm" variant="ghost" onClick={() => jump(1, (j) => isError(j))}>
                <SkipForward />
              </Button>
            </Tip>
            <span className="mx-1 h-4 w-px bg-border" />
            <Tip label="Flip board" kbd="F">
              <Button size="icon-sm" variant="ghost" onClick={flip}>
                <FlipVertical2 />
              </Button>
            </Tip>
            <Tip label="Engine arrows" kbd="A">
              <Toggle size="sm" pressed={arrows} onPressedChange={setArrows} className="size-8 min-w-0 data-[state=on]:bg-transparent data-[state=on]:text-cursor">
                <MoveUpRight />
              </Toggle>
            </Tip>
            <Tip label={copied ? "Copied" : "Copy FEN"} kbd="C">
              <Button size="icon-sm" variant="ghost" onClick={copyFen}>
                <Copy />
              </Button>
            </Tip>
            <Tip label="Open position on lichess">
              <Button size="icon-sm" variant="ghost" asChild>
                <a href={`https://lichess.org/analysis/${shownFen.replace(/ /g, "_")}`} target="_blank" rel="noreferrer">
                  <ExternalLink />
                </a>
              </Button>
            </Tip>
            {preview && (
              <Button size="xs" variant="secondary" className="ml-auto" onClick={() => setPreview(null)}>
                Back to game <Kbd>Esc</Kbd>
              </Button>
            )}
          </div>
        </section>

        <section className="relative min-w-0 max-lg:min-h-[480px]">
          <div className="absolute inset-0 flex flex-col gap-2 max-lg:static">
            <Graph moves={moves} startFen={game.startFen} evals={state.evals} reports={reports} ply={ply} onSeek={goto} />
            <Summary names={names} summary={summary} onJump={(c, j) => jump(1, (jj, cc) => jj === j && cc === c)} />
            <EnginePanel
              position={here}
              positionFen={fenAt(ply)}
              move={move ? { label: moveLabel(ply - 1, moves, game.startFen), report } : null}
              previous={ply > 0 && state.evals[ply - 1] ? { fen: fenAt(ply - 1), line: state.evals[ply - 1]!.pv } : null}
              preview={preview}
              onPreview={(which, idx) => setPreview({ which, idx })}
            />
            <MoveList moves={moves} startFen={game.startFen} evals={state.evals} reports={reports} spent={spent} ply={ply} onSelect={goto} />
          </div>
        </section>
      </main>
    </div>
  );
}

function formatEta(ms: number) {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

function InputPanel(props: {
  pgn: string;
  setPgn: (v: string) => void;
  depth: number;
  setDepth: (v: number) => void;
  running: boolean;
  onAnalyze: () => void;
  onStop: () => void;
  onFile: (f: File | undefined) => void;
  fileRef: React.RefObject<HTMLInputElement | null>;
  onSample: () => void;
  error?: string;
  rows: number;
}) {
  const [dragging, setDragging] = useState(false);
  return (
    <form
      className="flex gap-2 max-sm:flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        props.onAnalyze();
      }}
    >
      <Textarea
        value={props.pgn}
        onChange={(e) => props.setPgn(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            props.onAnalyze();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          props.onFile(e.dataTransfer.files[0]);
        }}
        rows={props.rows}
        spellCheck={false}
        placeholder="Paste a PGN or FEN, or drop a .pgn file"
        className={cn("min-h-0 flex-1 resize-y bg-card font-mono text-xs md:text-xs", dragging && "border-cursor")}
      />
      <div className="flex w-44 flex-col gap-2 max-sm:w-full">
        <Select value={String(props.depth)} onValueChange={(v) => props.setDepth(Number(v))}>
          <SelectTrigger size="sm" className="w-full">
            <SelectValue>Depth {props.depth}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {DEPTHS.map(([d, cost]) => (
              <SelectItem key={d} value={String(d)}>
                Depth {d}
                <span className="ml-auto pl-3 text-muted-foreground">{cost}/move</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {props.running ? (
          <Button type="button" size="sm" variant="secondary" onClick={props.onStop}>
            <Square className="fill-current" /> Stop
          </Button>
        ) : (
          <Button type="submit" size="sm" disabled={!props.pgn.trim()}>
            Analyze <Kbd className="bg-black/10 text-black/60">⌘↵</Kbd>
          </Button>
        )}
        <div className="flex gap-1">
          <Button type="button" size="xs" variant="ghost" className="flex-1 text-muted-foreground" onClick={() => props.fileRef.current?.click()}>
            <FileUp /> Open
          </Button>
          <Button type="button" size="xs" variant="ghost" className="flex-1 text-muted-foreground" onClick={props.onSample}>
            Sample
          </Button>
        </div>
        <input
          ref={props.fileRef}
          type="file"
          accept=".pgn,.txt,text/plain"
          hidden
          onChange={(e) => props.onFile(e.target.files?.[0])}
        />
        {props.error && <p className="text-xs text-destructive">{props.error}</p>}
      </div>
    </form>
  );
}
