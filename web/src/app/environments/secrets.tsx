import { getUser } from "@/lib/api";
import { ago } from "@/lib/time";
import { said } from "@/app/projects/data";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { Seg } from "@/app/ui-kit/controls";
import { cx, reducedMotion } from "@/app/ui-kit/cx";
import {
  ENV_REPOS,
  GROUP_NAMES,
  type Secret,
  type SecretScope,
} from "./environments.data";
import { Lock, Plus } from "./icons";

// Secrets: the write-only vault. The list (replace or delete, never read)
// and the add/replace dialog, which seals the value as you save it.

const wait = (ms: number) =>
  new Promise<void>((r) => setTimeout(r, reducedMotion() ? 0 : ms));

const GroupIcon = () => (
  <svg
    width="11"
    height="11"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    aria-hidden
  >
    <circle cx="5.5" cy="6" r="2.2" />
    <circle cx="11" cy="6.5" r="1.8" />
    <path d="M1.8 13c.5-2.2 2-3.2 3.7-3.2S8.7 10.8 9.2 13" />
  </svg>
);

function ScopeChips({ s }: { s: Secret }) {
  if (s.scope === "all") return <span className="tag">All repositories</span>;
  return (
    <>
      {s.list.map((x) => (
        <span
          key={x}
          className={cx("tag", s.scope === "repos" && "mono")}
          style={s.scope === "repos" ? { fontSize: 11.5 } : undefined}
        >
          {s.scope === "groups" && <GroupIcon />}
          {x}
        </span>
      ))}
    </>
  );
}

export function Secrets({
  secrets,
  flash,
  canEdit,
  canLive,
  onUses,
  onAdd,
  onReplace,
  onDelete,
}: {
  secrets: Secret[];
  flash: string | null;
  canEdit: boolean;
  /** May change a secret that live sites get. */
  canLive: boolean;
  onUses: (name: string) => void;
  onAdd: () => void;
  onReplace: (s: Secret) => void;
  onDelete: (s: Secret) => void;
}) {
  const [asking, setAsking] = useState<string | null>(null);
  return (
    <section className="blk" aria-labelledby="h-sec">
      <h2 id="h-sec">
        Secrets
        <small>Shared by the whole workspace, scoped where you choose</small>
        <span className="sp" />
        {canEdit && (
          <button type="button" className="btn sm" onClick={onAdd}>
            <Plus />
            Add a secret
          </button>
        )}
      </h2>
      <div className="callout info">
        <Lock style={{ marginTop: 2 }} />
        <span>
          Values are write-only. Once saved, nobody can read them again, Owners
          included. Setup can use any secret in scope; agents only see the ones
          marked <b>Setup and agents</b>.
        </span>
      </div>
      <div className="card">
        <table className="tbl sectbl">
          <thead>
            <tr>
              <th>Name</th>
              <th>Available to</th>
              <th>Scope</th>
              <th className="hide-s">Last changed</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {secrets.length ? (
              secrets.map((s) => (
                <tr
                  key={s.n + s.at}
                  className={flash === s.n ? "flash" : undefined}
                >
                  <td>
                    <div className="sname">{s.n}</div>
                    <div className="sval">
                      <span className="dots">••••••••</span>write-only
                    </div>
                    {s.used && (
                      <button
                        type="button"
                        className="used"
                        onClick={() => onUses(s.n)}
                      >
                        Used {said(ago(s.used))}
                      </button>
                    )}
                  </td>
                  <td>
                    {s.x === "agents" ? (
                      <span className="tag warn">Setup and agents</span>
                    ) : (
                      <span className="tag">Setup only</span>
                    )}
                  </td>
                  <td>
                    <div className="chips">
                      <ScopeChips s={s} />
                      {!!s.sites && (
                        <span className="tag ok">
                          {s.sites === 1 ? "1 live site" : `${s.sites} live sites`}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="hide-s">
                    <span style={{ fontSize: 13 }}>{s.by}</span>
                    <br />
                    <small className="muted">{s.at}</small>
                  </td>
                  <td>
                    <div className="rowacts" hidden={!canEdit || (!!s.sites && !canLive)}>
                      {asking === s.n ? (
                        <>
                          <span className="muted" style={{ fontSize: 12.5 }}>
                            {s.sites ? `Delete? ${s.sites === 1 ? "A live site" : `${s.sites} live sites`} will miss it.` : "Delete? Setups that use it will fail."}
                          </span>
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => setAsking(null)}
                          >
                            Keep
                          </button>
                          <button
                            type="button"
                            className="btn sm redfill"
                            onClick={() => (setAsking(null), onDelete(s))}
                          >
                            Delete
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => onReplace(s)}
                          >
                            Replace
                          </button>
                          <button
                            type="button"
                            className="btn sm red"
                            onClick={() => setAsking(s.n)}
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={5} className="empty">
                  No secrets yet. Add one when setup needs a private registry
                  token or a test key.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type Phase = "form" | "sealing" | "sealed";

/** Add a secret, or replace one's value. Saving seals it: the value turns to dots and the lock closes. */
export function SecretDialog({
  open,
  editing,
  existing,
  onClose,
  onSave,
  persist,
  repos = ENV_REPOS,
  groups = GROUP_NAMES,
}: {
  open: boolean;
  editing: Secret | null;
  existing: Secret[];
  onClose: () => void;
  onSave: (s: Secret) => void;
  /** Stores it on the server before it seals; a refusal says why. */
  persist?: (s: Secret, value: string) => Promise<void>;
  repos?: readonly string[];
  groups?: readonly string[];
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const valRef = useRef<HTMLTextAreaElement>(null);
  const [name, setName] = useState("");
  const [val, setVal] = useState("");
  const [x, setX] = useState<Secret["x"]>("setup");
  const [scope, setScope] = useState<SecretScope>("all");
  const [list, setList] = useState<Record<"repos" | "groups", string[]>>({
    repos: [],
    groups: [],
  });
  const [errs, setErrs] = useState<{
    name?: string;
    val?: boolean;
    scope?: boolean;
  }>({});
  const [phase, setPhase] = useState<Phase>("form");
  const [chars, setChars] = useState("");
  const [closed, setClosed] = useState(false);
  const [sealed, setSealed] = useState<{ t: string; p: string }>({
    t: "Sealing",
    p: "",
  });
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      const s = editing;
      setName(s ? s.n : "");
      setVal("");
      setX(s ? s.x : "setup");
      setScope(s ? s.scope : "all");
      setList({
        repos: s?.scope === "repos" ? s.list : [],
        groups: s?.scope === "groups" ? s.list : [],
      });
      setErrs({});
      setPhase("form");
      setClosed(false);
      d.showModal();
      const t = setTimeout(
        () => (s ? valRef.current : nameRef.current)?.focus(),
        30,
      );
      return () => clearTimeout(t);
    }
    if (!open && d.open) d.close();
  }, [open, editing]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (phase === "sealed") return onClose();
    if (phase !== "form") return;
    const n = name.trim();
    const chosen = scope === "all" ? [] : list[scope];
    const ne = !n
      ? "Give it a name."
      : !/^[A-Z][A-Z0-9_]*$/.test(n)
        ? "Start with a letter, then use capital letters, numbers and underscores."
        : !editing && existing.some((s) => s.n === n)
          ? `${n} already exists. Replace it from the list instead.`
          : "";
    const next = {
      name: ne || undefined,
      val: !val.trim(),
      scope: scope !== "all" && !chosen.length,
    };
    setErrs(next);
    if (next.name || next.val || next.scope) return;
    // seal it
    setPhase("sealing");
    const stored = persist?.({ n, x, scope, list: chosen, by: "", at: "" }, val);
    const shown = val.trim().slice(0, 18);
    let s = shown;
    setChars(s);
    setSealed({ t: "Sealing", p: "" });
    for (let i = s.length - 1; i >= 0; i--) {
      s = s.slice(0, i) + "•".repeat(shown.length - i);
      setChars(s);
      await wait(28);
      if (!alive.current) return;
    }
    try {
      await stored;
    } catch (err) {
      if (!alive.current) return;
      setPhase("form");
      setErrs({ name: err instanceof Error ? err.message : "Couldn’t store it" });
      return;
    }
    setClosed(true);
    await wait(380);
    if (!alive.current) return;
    const where = scope === "all" ? "every repository" : chosen.join(", ");
    setSealed({
      t: `${n} is sealed`,
      p: `${x === "agents" ? "Setup and agents" : "Setup"} can use it in ${where}. From here on it can be replaced or deleted, but nobody can read it.`,
    });
    setVal("");
    setPhase("sealed");
    const me = getUser();
    onSave({ n, x, scope, list: chosen, by: me?.display_name || me?.name || "You", at: "Just now" });
  };

  const toggle = (k: "repos" | "groups", v: string, on: boolean) => {
    setList((l) => ({
      ...l,
      [k]: on ? [...l[k], v] : l[k].filter((y) => y !== v),
    }));
  };

  return (
    <dialog
      ref={ref}
      className="setup-dlg"
      aria-labelledby="secDlgT"
      onClose={onClose}
    >
      <form method="dialog" noValidate onSubmit={submit}>
        <div className="dh">
          <h3 id="secDlgT">
            {editing ? `Replace ${editing.n}` : "Add a secret"}
          </h3>
          <p>
            {editing
              ? "The old value is destroyed when you save. Running tasks keep the old one until they finish."
              : "It is encrypted the moment you save. You can replace or delete it later, never read it."}
          </p>
        </div>
        {phase === "form" ? (
          <div className="db">
            <div className="fld">
              <label htmlFor="sName">Name</label>
              <input
                ref={nameRef}
                className={cx("inp mono", errs.name && "bad")}
                id="sName"
                placeholder="NPM_TOKEN"
                autoComplete="off"
                spellCheck={false}
                value={name}
                disabled={!!editing}
                onChange={(e) => {
                  setName(e.target.value.toUpperCase().replace(/[\s-]/g, "_"));
                  setErrs((r) => ({ ...r, name: undefined }));
                }}
              />
              <span className="hint">
                Capital letters, numbers and underscores. Read as an environment
                variable.
              </span>
              {errs.name && <span className="err">{errs.name}</span>}
            </div>
            <div className="fld">
              <label htmlFor="sVal">Value</label>
              <textarea
                ref={valRef}
                className={cx("inp mono", errs.val && "bad")}
                id="sVal"
                rows={3}
                autoComplete="off"
                spellCheck={false}
                placeholder="Paste the value"
                style={{ WebkitTextSecurity: "disc" } as CSSProperties}
                value={val}
                onChange={(e) => {
                  setVal(e.target.value);
                  setErrs((r) => ({ ...r, val: false }));
                }}
              />
              {errs.val && <span className="err">Paste a value to store.</span>}
            </div>
            <div className="fld">
              <label>Available to</label>
              <div className="radios">
                <label className="radio">
                  <input
                    type="radio"
                    name="sExp"
                    value="setup"
                    checked={x === "setup"}
                    onChange={() => setX("setup")}
                  />
                  <span>
                    <b>Setup only</b>
                    <small>
                      Used to install and build. Gone before any agent starts.
                    </small>
                  </span>
                </label>
                <label className="radio">
                  <input
                    type="radio"
                    name="sExp"
                    value="agents"
                    checked={x === "agents"}
                    onChange={() => setX("agents")}
                  />
                  <span>
                    <b>Setup and agents</b>
                    <small>
                      Agents can read it while they work, for example to run
                      tests against a test account.
                    </small>
                  </span>
                </label>
              </div>
              {x === "agents" && (
                <div className="callout warn">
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
                    <path d="M8 2l6.5 11.5h-13z" />
                    <path d="M8 6.5v3M8 11.6v.1" />
                  </svg>
                  <span>
                    Use test or read-only keys here. Agents can't send it
                    anywhere, since they have no network, but it can appear in
                    logs they write.
                  </span>
                </div>
              )}
            </div>
            <div className="fld">
              <label>Scope</label>
              <Seg
                label="Scope"
                options={[
                  ["all", "All repositories"],
                  ["repos", "Repositories"],
                  ["groups", "Groups"],
                ]}
                value={scope}
                onChange={(s) => {
                  setScope(s);
                  setErrs((r) => ({ ...r, scope: false }));
                }}
              />
              {scope === "repos" && (
                <div className="checks mono">
                  {repos.map((r) => (
                    <label key={r}>
                      <input
                        type="checkbox"
                        checked={list.repos.includes(r)}
                        onChange={(e) => toggle("repos", r, e.target.checked)}
                      />
                      {r}
                    </label>
                  ))}
                </div>
              )}
              {scope === "groups" && (
                <div className="checks">
                  {groups.map((g) => (
                    <label key={g}>
                      <input
                        type="checkbox"
                        checked={list.groups.includes(g)}
                        onChange={(e) => toggle("groups", g, e.target.checked)}
                      />
                      {g}
                      <small className="muted" style={{ marginLeft: "auto" }}>
                        group
                      </small>
                    </label>
                  ))}
                </div>
              )}
              {errs.scope && <span className="err">Choose at least one.</span>}
            </div>
          </div>
        ) : (
          <div className={cx("seal", closed && "closed")}>
            <div className="vault">
              <svg
                width="30"
                height="30"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden
              >
                <rect x="3" y="7" width="10" height="7" rx="1.6" />
                <path className="shackle" d="M5.5 7V5a2.5 2.5 0 015 0v2" />
              </svg>
            </div>
            <div className="chars">{chars}</div>
            <b style={{ fontWeight: 500 }}>{sealed.t}</b>
            <p>{sealed.p}</p>
          </div>
        )}
        <div className="df">
          {phase === "form" && (
            <>
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn pri">
                {editing ? "Replace value" : "Save secret"}
              </button>
            </>
          )}
          {phase === "sealing" && (
            <span
              className="muted"
              style={{ fontSize: 12.5, marginRight: "auto" }}
            >
              <span
                className="spin"
                style={{ verticalAlign: -2, marginRight: 6 }}
              />
              Encrypting
            </span>
          )}
          {phase === "sealed" && (
            <button type="submit" className="btn pri">
              Done
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
