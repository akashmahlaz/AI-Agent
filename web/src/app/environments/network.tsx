import { useState, type FormEvent } from "react";
import { cx } from "@/app/ui-kit/cx";
import { plural, type Env } from "./environments.data";
import { Lock } from "./icons";

// Network during setup: the two lanes (setup reaches only what you allow,
// agents reach the public internet), what the last setup was refused, and the
// allowlist with its add form.

/** Checks a host typed into the allowlist; returns the error, or '' when it's fine. */
export function hostError(v: string, env: Env) {
  if (!v) return "Type a host name, like registry.npmjs.org.";
  if (v === "*" || v === "*.*")
    return "Allowing every address isn't possible. Name the hosts setup needs.";
  if (/^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|localhost)/.test(v))
    return "Private addresses can't be reached from the sandbox. Use a public host, or ask an admin about a private link.";
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v))
    return "Use a host name rather than an IP address, so certificates can be checked.";
  if (!/^(\*\.)?([a-z0-9-]+\.)+[a-z]{2,}$/.test(v))
    return "That doesn't look like a host name. Try something like pypi.org or *.example.com.";
  if (env.hosts.some((h) => h.h === v)) return `${v} is already allowed.`;
  return "";
}

export function Network({
  env,
  onRemove,
  onAllowBlocked,
  onKeepBlocked,
  onAdd,
}: {
  env: Env;
  onRemove: (i: number) => void;
  onAllowBlocked: (i: number) => void;
  onKeepBlocked: (i: number) => void;
  onAdd: (host: string) => void;
}) {
  const [value, setValue] = useState("");
  const [err, setErr] = useState("");
  const n = env.hosts.length;
  const b = env.blocked.length;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = value
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "");
    const er = hostError(v, env);
    setErr(er);
    if (er) return;
    setValue("");
    onAdd(v);
  };
  return (
    <section className="blk" aria-labelledby="h-net">
      <h2 id="h-net">Network during setup</h2>
      <div className="lanes">
        <div className="lane">
          <span className="li o">
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden
            >
              <circle cx="8" cy="8" r="6" />
              <path d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12" />
            </svg>
          </span>
          <div>
            <b>Setup can reach {plural(n, "address")}</b>
            <small>
              Only these hosts, only over HTTPS, only while setup runs.
              Everything else is refused and logged.
            </small>
          </div>
        </div>
        <div className="lane">
          <span className="li x">
            <Lock size={16} width={1.7} />
          </span>
          <div>
            <b>Agents reach the public internet</b>
            <small>
              They can install packages and read docs while they work. Our servers, private addresses and other tasks stay closed. A team that takes the usual registries off its network rule limits agents to the hosts left on it.
            </small>
          </div>
        </div>
      </div>
      {b > 0 && (
        <div className="card">
          <div className="row">
            <div className="rl">
              <b>
                Last setup asked for {plural(b, "address")} that{" "}
                {b === 1 ? "isn't" : "aren't"} allowed
              </b>
              <small>
                They were refused. Allow one only if setup needs it.
              </small>
            </div>
          </div>
          <div className="blocked">
            {env.blocked.map((x, i) => (
              <div className="host" key={x.h}>
                <span className="hn">
                  {x.h}
                  <small>{x.why}</small>
                </span>
                <span className="use">
                  {!x.keep && <span className="tag warn">Probably needed</span>}
                </span>
                <span style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => onKeepBlocked(i)}
                  >
                    Keep blocked
                  </button>
                  <button
                    type="button"
                    className={cx("btn sm", !x.keep && "pri")}
                    onClick={() => onAllowBlocked(i)}
                  >
                    Allow
                  </button>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="card">
        <div>
          {n ? (
            env.hosts.map((h, i) => (
              <div className="host" key={h.h}>
                <span className="hn">
                  {h.h}
                  <small>{h.why}</small>
                </span>
                <span className="use">
                  {h.uses ? h.uses + " requests this week" : "Added just now"}
                </span>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => onRemove(i)}
                >
                  Remove
                </button>
              </div>
            ))
          ) : (
            <div className="empty">
              Nothing allowed yet. Setup runs without the internet, which is fine if
              everything comes from the cache or the image.
            </div>
          )}
        </div>
        <form className="hostadd" noValidate onSubmit={submit}>
          <input
            className={cx("inp mono", err && "bad")}
            placeholder="registry.example.com or *.example.com"
            aria-label="Address to allow"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setErr("");
            }}
          />
          <button className="btn pri" type="submit" style={{ height: 38 }}>
            Allow
          </button>
          {err && <span className="err">{err}</span>}
        </form>
      </div>
    </section>
  );
}
