import { useCallback, useEffect, useRef, useState } from "react";
import { reducedMotion } from "@/app/ui-kit/cx";
import { setupStream } from "./live";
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

  /**
   * Follows a real setup run as it happens (a test run): each step lights
   * its segment, each line prints as the sandbox writes it, the network
   * pill locks at the gate. Ends with the run's real steps and times.
   */
  const playLive = useCallback(
    async (name: string, r: Env, runId: string): Promise<{ ok: boolean; t?: number; host?: string } | undefined> => {
      const id = ++run.current;
      const planned = steps(name, { ...r, run: undefined });
      setView({
        title: "Test run",
        sub: "Started by you · just now · nothing reaches the repository",
        steps: planned,
        seg: planned.map(() => ({ pct: 0 })),
        lines: [],
        netOff: false,
        foot: { k: "playing", i: 0, n: planned.length },
      });
      const ctrl = new AbortController();
      const real: Step[] = [];
      let gateStep = false;
      try {
        for await (const ev of setupStream(runId, ctrl.signal)) {
          if (id !== run.current) {
            ctrl.abort();
            return;
          }
          if (ev.t === "step") {
            gateStep = ev.n === "Network closes";
            real[ev.i] = { n: ev.n, d: 0, cmd: ev.cmd ?? undefined, lines: [], gate: gateStep };
            setView((v) => {
              const S = [...v.steps];
              S[ev.i] = { ...(S[ev.i] ?? { d: 1, lines: [] }), n: ev.n, cmd: ev.cmd ?? undefined, gate: gateStep };
              const seg = S.map((_, k) => v.seg[k] ?? { pct: 0 });
              seg[ev.i] = { ...seg[ev.i]!, cur: true, pct: 8 };
              return { ...v, steps: S, seg, foot: { k: "playing", i: ev.i, n: Math.max(S.length, planned.length) } };
            });
          } else if (ev.t === "line") {
            const cur = real[real.length - 1];
            cur?.lines.push([ev.k, ev.x]);
            const first = !!cur?.gate && cur.lines.length === 1;
            setView((v) => ({
              ...v,
              netOff: first ? true : v.netOff,
              seg: v.seg.map((g, k) => (k === real.length - 1 ? { ...g, pct: Math.min(95, g.pct + 6), done: g.done || first } : g)),
              lines: [...v.lines, { id: ++lineId.current, kind: ev.k, text: ev.x, t: ev.at }],
            }));
          } else if (ev.t === "end") {
            if (real[ev.i]) Object.assign(real[ev.i]!, { d: ev.d, fail: ev.fail });
            setView((v) => ({ ...v, seg: v.seg.map((g, k) => (k === ev.i ? { ...g, cur: false, pct: 100, done: !ev.fail, fail: ev.fail } : g)) }));
          } else if (ev.t === "done") {
            const fin = real.filter(Boolean);
            setView((v) => ({
              ...v,
              steps: ev.ok ? fin : [...fin, ...v.steps.slice(fin.length)],
              seg: ev.ok ? fin.map(() => ({ pct: 100, done: true })) : v.seg,
              foot: ev.ok
                ? { k: "done", t: ev.total, cache: ev.cache === "off" ? "no cache" : ev.cache === "hit" ? "cache hit" : "cache rebuilt" }
                : { k: "fail", cmd: ev.step ?? "setup", host: ev.host ?? "" },
            }));
            return { ok: ev.ok, t: ev.total, host: ev.host ?? undefined };
          }
        }
      } catch {
        if (id === run.current) setView((v) => ({ ...v, foot: { k: "fail", cmd: "the sandbox", host: "" } }));
        return { ok: false };
      }
      return undefined;
    },
    [],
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

  return { view, play, playLive, jump, stop, showEmpty, redrawTimeline };
}
