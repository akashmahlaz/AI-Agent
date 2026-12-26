import { forwardRef, useEffect, useRef, type CSSProperties } from "react";
import { Seg } from "@/app/ui-kit/controls";
import { cx } from "@/app/ui-kit/cx";
import { COLORS, fmtDur, plural, stamp } from "./environments.data";
import type { ReplayView } from "./use-replay";
import { Lock } from "./icons";

// The special moment: the last setup replayed on a timeline, with the
// network pill that closes (and locks) before the agents start.

const AGENTS = [
  ["P", "Planner", "p1"],
  ["C", "Coder", "p2"],
  ["T", "Tester", "p3"],
  ["R", "Reviewer", "p4"],
] as const;

export const Replay = forwardRef<
  HTMLElement,
  {
    view: ReplayView;
    hosts: number;
    speed: number;
    onSpeed: (s: number) => void;
    onReplay: () => void;
    onJump: (i: number) => void;
    onFix: () => void;
  }
>(function Replay(
  { view, hosts, speed, onSpeed, onReplay, onJump, onFix },
  ref,
) {
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const l = log.current;
    if (l) l.scrollTop = l.scrollHeight;
  }, [view.lines]);
  const { foot } = view;
  return (
    <section className="card replay" aria-label="Setup log" ref={ref}>
      <div className="rh">
        <div className="rl">
          <b>{view.title}</b>
          <small>{view.sub}</small>
        </div>
        <span className={cx("net", view.netOff && "off")}>
          <i />
          <Lock className="lock" size={12} width={1.8} />
          <span>
            {view.netOff
              ? "Offline · agents working"
              : `Network open · ${plural(hosts, "address")}`}
          </span>
        </span>
        <Seg
          label="Replay speed"
          options={[
            ["1", "1×"],
            ["6", "6×"],
          ]}
          value={String(speed) as "1" | "6"}
          onChange={(v) => onSpeed(+v)}
        />
        <button type="button" className="btn sm" onClick={onReplay}>
          <svg
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            aria-hidden
          >
            <path d="M2.8 8a5.2 5.2 0 109-3.6M12 1.8v3h-3" />
          </svg>
          Replay
        </button>
      </div>
      <div className="tl" aria-label="Setup steps, click one to jump">
        {view.steps.map((s, i) => {
          const g = view.seg[i] ?? { pct: 0 };
          return (
            <button
              key={i}
              type="button"
              className={cx(
                "seg2",
                s.gate && "gate",
                g.cur && "cur",
                g.done && "done",
                g.fail && "fail",
              )}
              style={
                {
                  "--w": Math.max(s.d, 3),
                  "--c": COLORS[i % COLORS.length],
                } as CSSProperties
              }
              title={`${s.n} · ${fmtDur(s.d)}`}
              onClick={() => onJump(i)}
            >
              <span className="bar">
                <i style={{ width: g.pct + "%" }} />
              </span>
              <small>
                <b>{s.n}</b>
                {fmtDur(s.d)}
              </small>
            </button>
          );
        })}
      </div>
      <div className="log" role="log" aria-live="off" ref={log}>
        {view.lines.map((l) => (
          <div key={l.id}>
            <span className="ts">{l.t == null ? "" : stamp(l.t)}</span>
            <span className={l.kind}>{l.text}</span>
          </div>
        ))}
      </div>
      <div className="rf">
        {foot.k === "playing" && (
          <span className="msg">
            <span className="spin" />
            Setting up · step {foot.i + 1} of {foot.n}
          </span>
        )}
        {foot.k === "done" && (
          <>
            <span className="msg">
              <span className="sealedmsg">
                <Lock size={14} width={1.7} />
                Sandbox sealed.
              </span>{" "}
              Agents started with no network.
              <span className="ags">
                {AGENTS.map(([k, n, c]) => (
                  <span key={k} className={"ag " + c} title={n}>
                    {k}
                  </span>
                ))}
              </span>
            </span>
            <small className="muted">
              {fmtDur(foot.t)} · {foot.cache}
            </small>
          </>
        )}
        {foot.k === "fail" && (
          <div className="callout red" style={{ flex: 1 }}>
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              style={{ marginTop: 2 }}
              aria-hidden
            >
              <circle cx="8" cy="8" r="6" />
              <path d="M8 4.8v3.6M8 10.8v.1" />
            </svg>
            <span>
              <b>Setup stopped at “{foot.cmd}”.</b>{" "}
              {foot.host ? (
                <>
                  It couldn't reach <span className="mono">{foot.host}</span>,
                  which isn't on the allowlist.{" "}
                </>
              ) : null}
              No agent started, and no hours were used.
            </span>
            {foot.host && (
              <button type="button" className="btn sm" onClick={onFix}>
                Allow {foot.host} and test again
              </button>
            )}
          </div>
        )}
        {foot.k === "paused" && (
          <span className="msg muted">
            Paused at “{foot.name}”. Press Replay to watch it from the start.
          </span>
        )}
        {foot.k === "empty" && (
          <span className="msg muted">
            Nothing is saved until you choose Save recipe.
          </span>
        )}
      </div>
    </section>
  );
});
