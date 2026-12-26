import { useRef, useState } from "react";
import { Switch } from "@/app/ui-kit/controls";
import { cx } from "@/app/ui-kit/cx";
import {
  IMAGES,
  SERVICES,
  SIZES,
  VERS,
  type Env,
  type ImageId,
  type SizeId,
} from "./environments.data";
import { Cross, Plus } from "./icons";

// The recipe's sections: setup commands and services, the dependency
// cache, and the base image with its machine size.

export const RECIPE_NOTE = "default";
export const UNSAVED =
  "Unsaved changes. Tasks keep using the saved recipe until you save.";

export function Commands({
  name,
  env,
  dirty,
  note,
  bad,
  saving,
  onCmds,
  onServices,
  onDiscard,
  onSave,
  onBadClear,
  inputs,
}: {
  name: string;
  env: Env;
  dirty: boolean;
  /** The foot's text; RECIPE_NOTE for the default line. */
  note: string;
  bad: Set<number>;
  saving: boolean;
  onCmds: (cmds: string[], focus?: number) => void;
  onServices: (s: string[]) => void;
  onDiscard: () => void;
  onSave: () => void;
  onBadClear: (i: number) => void;
  inputs: React.RefObject<(HTMLInputElement | null)[]>;
}) {
  const c = env.cmds;
  const move = (i: number, d: number) => {
    const n = [...c];
    const j = i + d;
    [n[i], n[j]] = [n[j]!, n[i]!];
    onCmds(n, j);
  };
  return (
    <section className="blk" aria-labelledby="h-cmds">
      <h2 id="h-cmds">
        Setup commands<small>Run in order, before any agent starts</small>
      </h2>
      <div className="card">
        <ol className="cmds">
          {c.length ? (
            c.map((cmd, i) => (
              <li className="cmd" key={i}>
                <span className="n">{i + 1}</span>
                <input
                  ref={(el) => void (inputs.current[i] = el)}
                  className={cx("inp", bad.has(i) && "bad")}
                  value={cmd}
                  aria-label={`Command ${i + 1}`}
                  spellCheck={false}
                  onChange={(e) => {
                    onBadClear(i);
                    onCmds(c.map((x, k) => (k === i ? e.target.value : x)));
                  }}
                />
                <span className="tools">
                  <button
                    type="button"
                    className="iconbtn"
                    aria-label="Move up"
                    disabled={!i}
                    style={i ? undefined : { opacity: 0.3 }}
                    onClick={() => move(i, -1)}
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      aria-hidden
                    >
                      <path d="M4 10l4-4 4 4" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="iconbtn"
                    aria-label="Move down"
                    disabled={i === c.length - 1}
                    style={i < c.length - 1 ? undefined : { opacity: 0.3 }}
                    onClick={() => move(i, 1)}
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      aria-hidden
                    >
                      <path d="M4 6l4 4 4-4" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="iconbtn"
                    aria-label="Remove command"
                    onClick={() => onCmds(c.filter((_, k) => k !== i))}
                  >
                    <Cross />
                  </button>
                </span>
                {bad.has(i) && (
                  <span className="err">
                    Type a command, or remove this step.
                  </span>
                )}
              </li>
            ))
          ) : (
            <li className="empty">
              No commands yet. Agents will start straight after the sandbox
              boots.
            </li>
          )}
        </ol>
        <div className="addrow">
          <button
            type="button"
            className="btn sm"
            onClick={() => onCmds([...c, ""], c.length)}
          >
            <Plus />
            Add a command
          </button>
        </div>
        <div className="row">
          <div className="rl">
            <b>Services</b>
            <small>
              Started next to the sandbox, reachable on localhost, and wiped
              with it.
            </small>
          </div>
          <div className="rc">
            <div className="svcs">
              {env.services.map((s, i) => (
                <span className="svc" key={s}>
                  {s}
                  <button
                    type="button"
                    className="iconbtn"
                    aria-label={`Remove ${s}`}
                    onClick={() =>
                      onServices(env.services.filter((_, k) => k !== i))
                    }
                  >
                    <Cross size={11} width={1.8} />
                  </button>
                </span>
              ))}
              <select
                className="sel"
                style={{ width: 150, height: 30, fontSize: 13 }}
                aria-label="Add a service"
                value=""
                onChange={(e) =>
                  e.target.value &&
                  onServices([...env.services, e.target.value])
                }
              >
                <option value="">Add a service</option>
                {SERVICES.filter((s) => !env.services.includes(s)).map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
          </div>
        </div>
        <div className="cfoot">
          <small>
            {note === RECIPE_NOTE ? (
              <>
                Runs as a non-root user in{" "}
                <span className="mono">/workspace/{name}</span>. Each command
                must finish with exit code 0.
              </>
            ) : (
              note
            )}
          </small>
          <button
            type="button"
            className="btn"
            disabled={!dirty || saving}
            onClick={onDiscard}
          >
            Discard
          </button>
          <button
            type="button"
            className="btn pri"
            disabled={!dirty || saving}
            onClick={onSave}
          >
            {saving ? (
              <>
                <span className="spin" />
                Saving
              </>
            ) : (
              "Save recipe"
            )}
          </button>
        </div>
      </div>
    </section>
  );
}

export function Cache({
  env,
  onToggle,
  onClear,
}: {
  env: Env;
  onToggle: (on: boolean) => void;
  onClear: () => void;
}) {
  const on = env.cacheOn !== false;
  const [asking, setAsking] = useState(false);
  const hits = env.misses
    ? [...Array<boolean>(Math.max(0, 40 - env.misses.length)).fill(false), ...env.misses]
    : Array.from(
        { length: 40 },
        (_, i) => [7, 22, 31].includes(i) || (env.hit < 90 && i % 9 === 4),
      );
  return (
    <section className="blk" aria-labelledby="h-cache">
      <h2 id="h-cache">Dependency cache</h2>
      <div className="card">
        <div className="row">
          <div className="rl">
            <b>Keep installed dependencies between tasks</b>
            <small>
              Rebuilt when <span className="mono">{env.lock}</span> changes.
              Never shared with other repositories.
            </small>
          </div>
          <div className="rc">
            <Switch
              checked={on}
              onChange={(v) => (setAsking(false), onToggle(v))}
              label="Cache dependencies"
            />
          </div>
        </div>
        <div className="stats" style={{ opacity: on ? 1 : 0.45 }}>
          <div className="stat">
            <small>Stored</small>
            <b>{env.cleared ? "Empty" : env.size}</b>
            <span>
              {env.cleared
                ? "Rebuilds on the next task"
                : (env.rebuilt ?? "Last rebuilt Dec 21, when the lockfile changed")}
            </span>
          </div>
          <div className="stat">
            <small>Hit rate · last 40 tasks</small>
            <b>{env.cleared ? "—" : env.hit + "%"}</b>
            <div className="hits" aria-hidden>
              {hits.map((m, i) => (
                <i key={i} className={m ? "m" : ""} />
              ))}
            </div>
          </div>
          <div className="stat">
            <small>Saves per task</small>
            <b>{env.saves}</b>
            <span>Time agents don't wait</span>
          </div>
        </div>
        <div className="cfoot">
          {!on ? (
            <small>
              Off. Every task installs dependencies from scratch, which adds a
              couple of minutes.
            </small>
          ) : env.cleared ? (
            <small>Cleared just now.</small>
          ) : asking ? (
            <>
              <small>
                Clear {env.size}? The next task rebuilds it and takes a little
                longer.
              </small>
              <button
                type="button"
                className="btn sm"
                onClick={() => setAsking(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn sm redfill"
                onClick={() => (setAsking(false), onClear())}
              >
                Clear
              </button>
            </>
          ) : (
            <>
              <small>Clear it if a task sees stale packages.</small>
              <button
                type="button"
                className="btn sm"
                onClick={() => setAsking(true)}
              >
                Clear cache
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

const GLYPHS: Record<ImageId, React.ReactNode> = {
  standard: (
    <>
      <path d="M8 1.8l5.5 3v6.4L8 14.2l-5.5-3V4.8z" />
      <path d="M2.5 4.8L8 7.8l5.5-3M8 7.8v6.4" />
    </>
  ),
  slim: <path d="M8 3l5 2.8v4.4L8 13l-5-2.8V5.8z" />,
  docker: (
    <>
      <path d="M3 2.5h6l4 4v7H3z" />
      <path d="M9 2.5v4h4" />
    </>
  ),
};

export function Machine({
  env,
  onImage,
  onSize,
  onVersion,
  onDockerfile,
}: {
  env: Env;
  onImage: (i: ImageId) => void;
  onSize: (s: SizeId) => void;
  onVersion: (tool: string, version: string) => void;
  onDockerfile?: (path: string) => void;
}) {
  const z = SIZES.find((s) => s.id === env.mach)!;
  const docker = env.image === "docker";
  return (
    <section className="blk" aria-labelledby="h-img">
      <h2 id="h-img">Base image and machine</h2>
      <div className="card">
        <div className="imgs" role="radiogroup" aria-label="Base image">
          {IMAGES.map((m) => (
            <label className="img" key={m.id}>
              <input
                type="radio"
                name="img"
                value={m.id}
                checked={m.id === env.image}
                onChange={() => onImage(m.id)}
              />
              <span className="glyph">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  {GLYPHS[m.id]}
                </svg>
              </span>
              <b>
                {m.n}
                {m.rec && <span className="rec">Recommended</span>}
              </b>
              <small>{m.d}</small>
            </label>
          ))}
        </div>
        {/* both rows stay in the card (one hidden) so the borders fall as in the design */}
        <div className={cx("row", !docker && "hidden")}>
          <div className="rl">
            <b>Dockerfile path</b>
            <small>
              Built once, cached, and rebuilt when the file changes.
            </small>
          </div>
          <div className="rc">
            <input
              className="inp mono"
              style={{ width: 260 }}
              defaultValue={env.dockerfile ?? ".lovecode/Dockerfile"}
              aria-label="Dockerfile path"
              onBlur={(e) => onDockerfile?.(e.target.value)}
            />
          </div>
        </div>
        <div className={cx("row", docker && "hidden")}>
          <div className="rl">
            <b>Versions</b>
            <small>Pinned so every task gets the same tools.</small>
          </div>
          <div className="rc">
            {VERS[env.lang].map(([n, o, v]) => (
              <span key={n} style={{ display: "contents" }}>
                <label className="muted" style={{ fontSize: 13 }}>
                  {n}
                </label>
                <select
                  className="sel"
                  style={{ width: 96 }}
                  aria-label={`${n} version`}
                  defaultValue={env.versions?.[n] ?? v}
                  onChange={(e) => onVersion(n, e.target.value)}
                >
                  {o.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </span>
            ))}
          </div>
        </div>
        <div
          className="row"
          style={{ alignItems: "flex-start", flexDirection: "column", gap: 12 }}
        >
          <div className="rl">
            <b>Machine size</b>
            <small>
              A one-hour task on this size uses {z.x === 0.5 ? "half a" : z.x}{" "}
              workspace hour{z.x > 1 ? "s" : ""}. Bigger machines finish builds
              faster, not thinking.
            </small>
          </div>
          <div
            className="sizes"
            role="radiogroup"
            aria-label="Machine size"
            style={{ width: "100%" }}
          >
            {SIZES.map((s) => (
              <label className="size" key={s.id}>
                <input
                  type="radio"
                  name="size"
                  value={s.id}
                  checked={s.id === env.mach}
                  onChange={() => onSize(s.id)}
                />
                <b>{s.n}</b>
                <small>
                  {s.x === 1
                    ? "Counts 1 workspace hour per hour"
                    : `Counts ${s.x}× workspace hours`}
                </small>
                <span className="cpu">
                  {Array.from({ length: s.c }, (_, i) => (
                    <i key={i} />
                  ))}
                </span>
              </label>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
