import { useCallback, useEffect, useRef, useState } from "react";
import { reducedMotion } from "@/app/ui-kit/cx";
import {
  fmtDur,
  steps,
  total,
  type Env,
  type LineKind,
  type Step,
} from "./environments.data";

// The setup log replay: plays a recipe's steps line by line on a timeline,
// closes the network at the gate, and ends sealed (or stopped at a failing
// step). Jumping to a step shows everything up to it at once.

export interface LogRow {
  id: number;
  kind: LineKind;
  text: string;
  /** Seconds since the start, or null for no time stamp. */
  t: number | null;
}
export interface SegState {
  pct: number;
  cur?: boolean;
  done?: boolean;
  fail?: boolean;
}
export type Foot =
  | { k: "none" }
  | { k: "playing"; i: number; n: number }
  | { k: "done"; t: number; cache: string }
  | { k: "fail"; cmd: string; host: string }
  | { k: "paused"; name: string }
  | { k: "empty" };

export interface ReplayView {
  title: string;
  sub: string;
  steps: Step[];
  seg: SegState[];
  lines: LogRow[];
  netOff: boolean;
  foot: Foot;
}

const EMPTY: ReplayView = {
  title: "Last setup",
  sub: "",
  steps: [],
  seg: [],
  lines: [],
  netOff: false,
  foot: { k: "none" },
};
const wait = (ms: number) =>
  new Promise<void>((r) => setTimeout(r, reducedMotion() ? 0 : ms));
const cacheLabel = (r: Env) =>
  r.cacheOn === false ? "no cache" : r.cleared ? "cache rebuilt" : "cache hit";

export function useReplay() {
  const [view, setView] = useState<ReplayView>(EMPTY);
  const run = useRef(0);
  const lineId = useRef(0);
  useEffect(() => () => void run.current++, []);

  const stop = useCallback(() => void run.current++, []);

  const showEmpty = useCallback((name: string, r: Env) => {
    const S = steps(name, r);
    setView({
      title: "No setup has run yet",
      sub: "Test the environment to watch it build, step by step.",
      steps: S,
      seg: S.map(() => ({ pct: 0 })),
      lines: [
        {
          id: ++lineId.current,
          kind: "o",
          text: "Waiting for a first run.",
          t: null,
        },
      ],
      netOff: false,
      foot: { k: "empty" },
    });
  }, []);

  /** Plays the recipe from the start. A test run titles itself "Test run". */
  const play = useCallback(
    async (
      name: string,
      r: Env,
      speed: number,
      test = false,
    ): Promise<{ ok: boolean; t?: number } | undefined> => {
      const id = ++run.current;
      const S = steps(name, r);
      if (!test && (r.status === "none" || r.status === "draft"))
        return void showEmpty(name, r);
      setView({
        title: test ? "Test run" : "Last setup",
        sub: test
          ? "Started by you · just now · nothing reaches the repository"
          : `Ran for “${r.for}” · ${r.when} · ${fmtDur(total(S))}`,
        steps: S,
        seg: S.map(() => ({ pct: 0 })),
        lines: [],
        netOff: false,
        foot: { k: "none" },
      });
      const seg = (i: number, s: Partial<SegState>) =>
        setView((v) => ({
          ...v,
          seg: v.seg.map((g, k) => (k === i ? { ...g, ...s } : g)),
        }));
      let t = 0;
      for (let i = 0; i < S.length; i++) {
        const s = S[i]!;
        setView((v) => ({
          ...v,
          seg: v.seg.map((g, k) => (k === i ? { ...g, cur: true } : g)),
          foot: { k: "playing", i, n: S.length },
        }));
        const per = Math.min(
          Math.max((s.d * 1000) / s.lines.length / speed, 90),
          speed > 1 ? 520 : 1400,
        );
        for (let j = 0; j < s.lines.length; j++) {
          if (id !== run.current) return;
          const [kind, text] = s.lines[j]!;
          const at = t + (s.d * j) / s.lines.length;
          setView((v) => ({
            ...v,
            netOff: s.gate && j === 0 ? true : v.netOff,
            seg: v.seg.map((g, k) =>
              k === i
                ? {
                    ...g,
                    pct: ((j + 1) / s.lines.length) * 100,
                    done: g.done || (!!s.gate && j === 0),
                  }
                : g,
            ),
            lines: [
              ...v.lines,
              {
                id: ++lineId.current,
                kind: s.gate && j === 0 ? "c" : kind,
                text,
                t: at,
              },
            ],
          }));
          await wait(per);
        }
        if (id !== run.current) return;
        t += s.d;
        if (s.fail) {
          seg(i, { cur: false, fail: true });
          setView((v) => ({
            ...v,
            foot: { k: "fail", cmd: s.cmd ?? s.n, host: r.failOn ?? "" },
          }));
          return { ok: false };
        }
        seg(i, { cur: false, done: true });
      }
      setView((v) => ({ ...v, foot: { k: "done", t, cache: cacheLabel(r) } }));
      return { ok: true, t };
    },
    [showEmpty],
  );

  /** Shows the log up to step i at once (a click on the timeline). */
  const jump = useCallback((name: string, r: Env, i: number) => {
    run.current++;
    const S = steps(name, r);
    const lines: LogRow[] = [];
    let t = 0;
    let foot: Foot = { k: "paused", name: S[i]!.n };
    let netOff = !!S[i]!.gate;
    for (let k = 0; k <= i; k++) {
      const s = S[k]!;
      s.lines.forEach(([kind, text], j) =>
        lines.push({
          id: ++lineId.current,
          kind,
          text,
          t: t + (s.d * j) / s.lines.length,
        }),
      );
      t += s.d;
      if (s.fail) {
        foot = { k: "fail", cmd: s.cmd ?? s.n, host: r.failOn ?? "" };
        netOff = false;
        break;
      }
    }
    if (foot.k === "paused" && S[i]!.gate)
      foot = { k: "done", t, cache: cacheLabel(r) };
    setView((v) => ({
      ...v,
      steps: S,
      seg: S.map((s, k) => ({
        pct: k <= i ? 100 : 0,
        done: k <= i && !s.fail,
        fail: k <= i && !!s.fail,
      })),
      lines,
      netOff,
      foot,
    }));
  }, []);

  /** Redraws the timeline for a changed recipe, keeping the log. */
  const redrawTimeline = useCallback((name: string, r: Env) => {
    const S = steps(name, r);
    setView((v) => ({ ...v, steps: S, seg: S.map(() => ({ pct: 0 })) }));
  }, []);

  return { view, play, jump, stop, showEmpty, redrawTimeline };
}
