import { useCallback, useReducer, useRef } from "react";
import type { StreamMsg } from "../protocol";
import type { PositionEval } from "./analysis";

export type Game = Extract<StreamMsg, { type: "game" }>;

export type AnalysisState = {
  game: Game | null;
  evals: (PositionEval | undefined)[];
  status: "idle" | "starting" | "running" | "done" | "stopped" | "error";
  error?: string;
  /** ms timestamp of the first eval, for the ETA. */
  firstEvalAt?: number;
  evaluated: number;
};

type Action = StreamMsg | { type: "start" } | { type: "stop" } | { type: "fail"; message: string };

function reducer(s: AnalysisState, a: Action): AnalysisState {
  switch (a.type) {
    case "start":
      return { ...s, status: "starting", error: undefined };
    case "game":
      return { game: a, evals: [], status: "running", evaluated: 0 };
    case "eval": {
      const evals = s.evals.slice();
      evals[a.ply] = { eval: a.eval, depth: a.depth, pv: a.pv };
      return { ...s, evals, evaluated: s.evaluated + 1, firstEvalAt: s.firstEvalAt ?? Date.now() };
    }
    case "done":
      return { ...s, status: "done" };
    case "stop":
      return { ...s, status: s.status === "done" ? "done" : "stopped" };
    case "error":
    case "fail":
      return { ...s, status: "error", error: a.message };
  }
}

/** Streams an analysis from the server. Starting a new one cancels the previous. */
export function useAnalysis() {
  const [state, dispatch] = useReducer(reducer, { game: null, evals: [], status: "idle", evaluated: 0 });
  const abortRef = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    dispatch({ type: "stop" });
  }, []);

  const start = useCallback(async (pgn: string, depth: number) => {
    abortRef.current?.abort();
    const abort = (abortRef.current = new AbortController());
    dispatch({ type: "start" });
    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pgn, depth }),
        signal: abort.signal,
      });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        return dispatch({ type: "fail", message: body?.error ?? `Request failed (${res.status})` });
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          dispatch(JSON.parse(buf.slice(0, nl)) as StreamMsg);
          buf = buf.slice(nl + 1);
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") dispatch({ type: "fail", message: (e as Error).message });
    }
  }, []);

  return { state, start, stop };
}
