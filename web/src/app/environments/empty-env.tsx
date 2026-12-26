import { useEffect, useRef, useState } from "react";
import { reducedMotion } from "@/app/ui-kit/cx";
import { DETECT_STEPS } from "./environments.data";
import { Check, Cube } from "./icons";

// A repository with no environment yet: suggest a recipe (reading the
// repository's files, one by one) or start from scratch.

const wait = (ms: number) =>
  new Promise<void>((r) => setTimeout(r, reducedMotion() ? 0 : ms));

export function EmptyEnv({
  name,
  onSuggested,
  onScratch,
  suggest,
}: {
  name: string;
  onSuggested: (result?: unknown) => void;
  onScratch: () => void;
  /** Reads the repository on the server; the ticks follow what it read. */
  suggest?: () => Promise<{ steps: string[]; result: unknown }>;
}) {
  const [read, setRead] = useState<{ f: string; done: boolean }[] | null>(null);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  const detect = async () => {
    const out: { f: string; done: boolean }[] = [];
    let list: readonly string[] = DETECT_STEPS;
    let result: unknown;
    if (suggest) {
      setRead([{ f: "Reading the repository", done: false }]);
      try {
        const r = await suggest();
        list = r.steps;
        result = r.result;
      } catch (e) {
        if (alive.current) setRead([{ f: e instanceof Error ? e.message : "Couldn’t read the repository", done: true }]);
        return;
      }
    }
    for (const f of list) {
      out.push({ f, done: false });
      setRead([...out]);
      await wait(520);
      if (!alive.current) return;
      out[out.length - 1] = { f, done: true };
      setRead([...out]);
    }
    await wait(300);
    if (alive.current) onSuggested(result);
  };
  return (
    <div className="card">
      <div className="emptybox">
        <span
          className="img"
          style={{ border: 0, padding: 0, cursor: "default" }}
        >
          <span
            className="glyph"
            style={{ width: 44, height: 44, borderRadius: 14 }}
          >
            <Cube size={20} width={1.4} />
          </span>
        </span>
        <b>No environment for {name} yet</b>
        <p>
          Tasks here start from the standard image and run no setup, so tests
          that need packages will fail. We can read the repository and suggest a
          recipe for you to check.
        </p>
        {!read && (
          <div className="btns">
            <button type="button" className="btn pri" onClick={detect}>
              Suggest a recipe
            </button>
            <button type="button" className="btn" onClick={onScratch}>
              Start from scratch
            </button>
          </div>
        )}
        {read && (
          <div className="detect">
            {read.map((r) => (
              <div key={r.f}>
                {r.done ? (
                  <span style={{ color: "var(--add)" }}>
                    <Check />
                  </span>
                ) : (
                  <span className="spin" />
                )}
                {r.f}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
