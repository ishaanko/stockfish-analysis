import { useLayoutEffect, useRef, useState } from "react";
import type { GameMove } from "../protocol";
import { formatEval, GLYPH, isError, winPercent, type MoveReport, type PositionEval } from "./analysis";
import { moveLabel } from "./format";
import { judgementText } from "./panels";

type GraphProps = {
  moves: GameMove[];
  startFen: string;
  evals: (PositionEval | undefined)[];
  reports: (MoveReport | undefined)[];
  ply: number;
  onSeek: (ply: number) => void;
};

const H = 170;
const PAD = { left: 26, right: 8, top: 6, bottom: 18 };
const Y_TICKS = [5, 2, 0, -2, -5];

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    // Defer to the next frame so our re-render can't re-trigger the observer in the same pass.
    let frame = 0;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e!.contentRect.width);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setWidth(w));
    });
    ro.observe(ref.current!);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  return [ref, width] as const;
}

/** Picks a move-number step that yields roughly `target` x-axis labels. */
function niceStep(totalMoves: number, target: number) {
  return [1, 2, 5, 10, 20, 25, 50, 100].find((s) => totalMoves / s <= target) ?? 200;
}

/**
 * Eval graph on a win% scale (like lichess), so a +1 swing in a level game
 * reads larger than the same swing at +8. Click or drag to seek.
 */
export function Graph({ moves, startFen, evals, reports, ply, onSeek }: GraphProps) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const n = Math.max(1, moves.length);
  const plotW = Math.max(1, width - PAD.left - PAD.right);
  const plotH = H - PAD.top - PAD.bottom;
  const x = (p: number) => PAD.left + (p / n) * plotW;
  const y = (win: number) => PAD.top + plotH - (win / 100) * plotH;
  const plyAt = (clientX: number) => {
    const rect = ref.current!.getBoundingClientRect();
    return Math.max(0, Math.min(n, Math.round(((clientX - rect.left - PAD.left) / plotW) * n)));
  };

  const pts: [number, number][] = [];
  for (let i = 0; i < evals.length; i++) {
    const e = evals[i];
    if (!e) break;
    pts.push([x(i), y(winPercent(e.eval))]);
  }
  const line = pts.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(" L");
  const lastX = pts.at(-1)?.[0] ?? PAD.left;
  const bottom = PAD.top + plotH;

  const firstMoveNo = Number(startFen.split(" ")[5] ?? 1);
  const totalMoves = Math.ceil(n / 2);
  const step = niceStep(totalMoves, Math.max(3, Math.floor(plotW / 48)));
  const xTicks: number[] = [];
  for (let m = Math.ceil(firstMoveNo / step) * step; m <= firstMoveNo + totalMoves; m += step) xTicks.push(m);
  const whiteToStart = startFen.split(" ")[1] === "w";
  const plyOfMove = (m: number) => (m - firstMoveNo) * 2 + (whiteToStart ? 0 : -1);

  const hoverInfo = hover != null && hover > 0 ? hoverText(hover) : null;
  function hoverText(p: number) {
    const m = moves[p - 1];
    const e = evals[p];
    if (!m) return null;
    const r = reports[p - 1];
    return {
      label: moveLabel(p - 1, moves, startFen),
      glyph: r ? GLYPH[r.judgement] : "",
      j: r?.judgement,
      ev: e ? formatEval(e.eval) : "",
    };
  }
  const tipLeft = hover != null ? Math.min(Math.max(x(hover), 60), width - 60) : 0;

  return (
    <div
      ref={ref}
      className="relative h-[170px] cursor-crosshair touch-none select-none"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        onSeek(plyAt(e.clientX));
      }}
      onPointerMove={(e) => {
        const p = plyAt(e.clientX);
        setHover(p);
        if (e.currentTarget.hasPointerCapture(e.pointerId)) onSeek(p);
      }}
      onPointerLeave={() => setHover(null)}
    >
      {width > 0 && (
        <svg width={width} height={H}>
          <rect x={PAD.left} y={PAD.top} width={plotW} height={plotH} fill="#1e1e1e" />
          {pts.length > 0 && <path d={`M${PAD.left},${bottom} L${line} L${lastX},${bottom} Z`} fill="#dcdcdc" />}
          {pts.length > 0 && <path d={`M${line}`} fill="none" stroke="#fff" strokeWidth={1} />}
          {Y_TICKS.map((t) => {
            const ty = y(winPercent({ cp: t * 100 }));
            return (
              <g key={t}>
                <line x1={PAD.left} x2={PAD.left + plotW} y1={ty} y2={ty} stroke={t === 0 ? "#777" : "#555"} strokeOpacity={t === 0 ? 1 : 0.5} strokeDasharray={t === 0 ? undefined : "2 3"} />
                <text x={PAD.left - 4} y={ty} className="fill-muted-foreground font-mono text-[10px]" textAnchor="end" dominantBaseline="middle">
                  {t > 0 ? `+${t}` : t}
                </text>
              </g>
            );
          })}
          {xTicks.map((m) => {
            const p = plyOfMove(m);
            if (p < 0 || p > n) return null;
            return (
              <text key={m} x={x(p)} y={H - 4} className="fill-muted-foreground font-mono text-[10px]" textAnchor="middle">
                {m}
              </text>
            );
          })}
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={bottom} stroke="#aaa" strokeOpacity={0.6} />}
          <line x1={x(ply)} x2={x(ply)} y1={PAD.top} y2={bottom} stroke="var(--cursor)" strokeWidth={2} />
          {reports.map((r, i) => {
            const e = evals[i + 1];
            if (!r || !e || !isError(r.judgement)) return null;
            return <circle key={i} cx={x(i + 1)} cy={y(winPercent(e.eval))} r={3.5} fill={`var(--${r.judgement})`} stroke="#000" strokeWidth={1} />;
          })}
        </svg>
      )}
      {hoverInfo && (
        <div
          className="pointer-events-none absolute top-1 flex -translate-x-1/2 gap-2 rounded-sm border bg-popover px-1.5 py-0.5 font-mono text-[11px] whitespace-nowrap"
          style={{ left: tipLeft }}
        >
          <span className={judgementText(hoverInfo.j)}>
            {hoverInfo.label}
            {hoverInfo.glyph}
          </span>
          <b>{hoverInfo.ev}</b>
        </div>
      )}
    </div>
  );
}
