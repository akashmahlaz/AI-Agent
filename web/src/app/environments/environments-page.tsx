import "@/app/ui-kit/kit.css";
import "./environments.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { WORKSPACE, type Repo } from "@/app/org/data";
import { SetupFrame, SetupTop } from "@/app/setup-nav/setup-nav";
import { useToast } from "@/app/ui-kit/toast";
import { reducedMotion } from "@/app/ui-kit/cx";
import {
  ENVS,
  ENV_REPOS,
  SECRETS,
  SUGGESTED,
  fmtDur,
  statusLabel,
  type Env,
  type Secret,
} from "./environments.data";
import { useReplay } from "./use-replay";
import { Replay } from "./replay";
import { Cache, Commands, Machine, RECIPE_NOTE, UNSAVED } from "./recipe";
import { Network } from "./network";
import { EmptyEnv } from "./empty-env";
import { SecretDialog, Secrets } from "./secrets";

// /environments: each repository's sandbox recipe (setup commands, cache,
// image and machine, the setup allowlist), its last setup replayed, and the
// workspace's write-only secrets. Sample data; nothing is sent anywhere.

const wait = (ms: number) =>
  new Promise<void>((r) => setTimeout(r, reducedMotion() ? 0 : ms));
const snap = (r: Env) => JSON.stringify([r.cmds, r.services]);

export function EnvironmentsPage() {
  const [envs, setEnvs] = useState<Record<Repo, Env>>(() =>
    structuredClone(ENVS),
  );
  const [cur, setCur] = useState<Repo>("kirana-app");
  const env = envs[cur];
  const [saved, setSaved] = useState(() => snap(ENVS["kirana-app"]));
  const [note, setNote] = useState(RECIPE_NOTE);
  const [bad, setBad] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);
  const [speed, setSpeed] = useState(6);
  const [testing, setTesting] = useState(false);
  const [dim, setDim] = useState(false);
  const [secrets, setSecrets] = useState<Secret[]>(SECRETS);
  const [flash, setFlash] = useState<string | null>(null);
  const [dlg, setDlg] = useState<{ open: boolean; editing: Secret | null }>({
    open: false,
    editing: null,
  });
  const [toastNode, toast] = useToast();
  const replay = useReplay();
  const replayRef = useRef<HTMLElement>(null);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const focusCmd = useRef<number | null>(null);

  const update = useCallback(
    (k: Repo, patch: Partial<Env>) =>
      setEnvs((p) => ({ ...p, [k]: { ...p[k], ...patch } })),
    [],
  );

  // The first visit replays the last setup.
  useEffect(() => {
    void replay.play("kirana-app", ENVS["kirana-app"], 6);
  }, [replay.play]);
  useEffect(() => {
    if (focusCmd.current == null) return;
    inputs.current[focusCmd.current]?.focus();
    focusCmd.current = null;
  });

  const select = async (k: Repo) => {
    if (k === cur) return;
    replay.stop();
    setCur(k);
    setDim(true);
    await wait(260);
    setDim(false);
    setSaved(snap(envs[k]));
    setNote(RECIPE_NOTE);
    setBad(new Set());
    void replay.play(k, envs[k], speed);
  };

  const test = async (r: Env = env) => {
    if (r.status === "none") return toast("Set up this environment first");
    replayRef.current?.scrollIntoView({
      behavior: reducedMotion() ? "auto" : "smooth",
      block: "start",
    });
    setTesting(true);
    const name = cur;
    const res = await replay.play(name, r, speed, true);
    setTesting(false);
    if (!res) return;
    if (res.ok) {
      update(name, {
        status: "ok",
        when: "just now",
        for: "a test run",
        cleared: false,
      });
      toast(`${name} is ready · built in ${fmtDur(res.t!)}`);
    } else update(name, { status: "fail" });
  };

  const fix = () => {
    const host = env.failOn!;
    const next = {
      ...env,
      hosts: [...env.hosts, { h: host, why: "Go module downloads", uses: 0 }],
      blocked: env.blocked.filter((b) => b.h !== host),
    };
    update(cur, next);
    void test(next);
  };

  // ---------- recipe ----------
  const changeRecipe = (patch: Partial<Env>, focus?: number) => {
    const next = { ...env, ...patch };
    update(cur, patch);
    setBad(new Set());
    if (focus != null) focusCmd.current = focus;
    if (snap(next) !== saved) setNote(UNSAVED);
  };
  const discard = () => {
    const [cmds, services] = JSON.parse(saved) as [string[], string[]];
    update(cur, { cmds, services });
    setBad(new Set());
    setNote(RECIPE_NOTE);
  };
  const save = async () => {
    const empty = new Set(
      env.cmds.map((c, i) => (c.trim() ? -1 : i)).filter((i) => i >= 0),
    );
    if (empty.size) {
      setBad(empty);
      setNote("One step is empty.");
      return;
    }
    setSaving(true);
    await wait(700);
    setSaving(false);
    const next: Env = { ...env, cmds: env.cmds.map((c) => c.trim()) };
    if (next.status === "draft")
      Object.assign(next, {
        status: "ok",
        when: "just now",
        for: "a test run",
      });
    update(cur, next);
    setSaved(snap(next));
    setNote("Saved just now. The next task builds with this recipe.");
    toast(`Recipe saved for ${cur}`);
    if (next.status !== "none") replay.redrawTimeline(cur, next);
  };

  const none = env.status === "none";
  const dirty = snap(env) !== saved;

  return (
    <SetupFrame
      page="environments"
      top={
        <SetupTop
          title="Environments"
          sub={
            <>
              {WORKSPACE.name} · Setup ·{" "}
              <span className="mono" style={{ fontSize: 11.5 }}>
                {cur}
              </span>
            </>
          }
        >
          <button
            type="button"
            className="btn pri"
            disabled={testing}
            onClick={() => void test()}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="currentColor"
              aria-hidden
            >
              <path d="M4.5 2.8v10.4L13 8z" />
            </svg>
            <span className="lbl">Test this environment</span>
          </button>
        </SetupTop>
      }
    >
      <div className="shead">
        <h1>Environments</h1>
        <p>
          Every task starts in a fresh sandbox built from its repository's
          recipe. Setup may reach the addresses you allow. Then the network
          closes, and the agents work offline.
        </p>
      </div>

      <div className="repos" role="group" aria-label="Repository">
        {ENV_REPOS.map((k) => {
          const r = envs[k];
          return (
            <button
              key={k}
              type="button"
              className="rp"
              aria-pressed={k === cur}
              onClick={() => void select(k)}
            >
              <b>{k}</b>
              <small>
                <i
                  className={
                    r.status === "fail"
                      ? "bad"
                      : r.status === "ok"
                        ? ""
                        : "none"
                  }
                />
                {statusLabel(k, r)}
              </small>
            </button>
          );
        })}
      </div>

      {none && (
        <EmptyEnv
          key={cur}
          name={cur}
          onSuggested={() => {
            update(cur, { status: "draft", ...structuredClone(SUGGESTED) });
            setSaved("[]");
            setNote(
              "Suggested from pyproject.toml, requirements-dev.txt and docker-compose.yml. Check it, then save.",
            );
          }}
          onScratch={() => {
            update(cur, { status: "draft", cmds: [""] });
            setSaved("[]");
            setNote(RECIPE_NOTE);
            focusCmd.current = 0;
          }}
        />
      )}

      <div
        className="content"
        hidden={none}
        style={{ opacity: dim ? 0.4 : undefined, transition: "opacity .2s" }}
      >
        <Replay
          ref={replayRef}
          view={replay.view}
          hosts={env.hosts.length}
          speed={speed}
          onSpeed={setSpeed}
          onReplay={() => void replay.play(cur, env, speed)}
          onJump={(i) => replay.jump(cur, env, i)}
          onFix={fix}
        />
        <Commands
          name={cur}
          env={env}
          dirty={dirty}
          note={note}
          bad={bad}
          saving={saving}
          inputs={inputs}
          onCmds={(cmds, focus) => changeRecipe({ cmds }, focus)}
          onServices={(services) => changeRecipe({ services })}
          onDiscard={discard}
          onSave={() => void save()}
          onBadClear={(i) =>
            setBad((b) =>
              b.has(i) ? new Set([...b].filter((x) => x !== i)) : b,
            )
          }
        />
        <Cache
          key={"c" + cur}
          env={env}
          onToggle={(on) => {
            update(cur, { cacheOn: on });
            toast(on ? "Cache on" : "Cache off for " + cur);
          }}
          onClear={() => {
            update(cur, { cleared: true });
            toast("Cache cleared");
          }}
        />
        <Machine
          key={"m" + cur}
          env={env}
          onImage={(image) => {
            update(cur, { image });
            toast("Base image saved · used from the next task");
          }}
          onSize={(mach) => {
            update(cur, { mach });
            toast("Machine size saved");
          }}
          onVersion={() => toast("Version pinned for the next task")}
        />
        <Network
          key={"n" + cur}
          env={env}
          onRemove={(i) => {
            const h = env.hosts[i]!;
            update(cur, { hosts: env.hosts.filter((_, k) => k !== i) });
            toast(`Setup can no longer reach ${h.h}`);
          }}
          onAllowBlocked={(i) => {
            const b = env.blocked[i]!;
            update(cur, {
              blocked: env.blocked.filter((_, k) => k !== i),
              hosts: [
                ...env.hosts,
                { h: b.h, why: b.why.split(".")[0]!, uses: 0 },
              ],
            });
            toast(`${b.h} allowed during setup`);
          }}
          onKeepBlocked={(i) => {
            const b = env.blocked[i]!;
            update(cur, { blocked: env.blocked.filter((_, k) => k !== i) });
            toast(`${b.h} stays blocked`);
          }}
          onAdd={(v) => {
            update(cur, {
              hosts: [
                ...env.hosts,
                {
                  h: v,
                  why: v.startsWith("*.")
                    ? "Every host under " + v.slice(2)
                    : "Added by you",
                  uses: 0,
                },
              ],
              blocked: env.blocked.filter((b) => b.h !== v),
            });
            toast(`${v} allowed during setup`);
          }}
        />
      </div>

      <Secrets
        secrets={secrets}
        flash={flash}
        onAdd={() => setDlg({ open: true, editing: null })}
        onReplace={(s) => setDlg({ open: true, editing: s })}
        onDelete={(s) => {
          setSecrets((l) => l.filter((x) => x !== s));
          toast(`${s.n} deleted`);
        }}
      />
      <SecretDialog
        open={dlg.open}
        editing={dlg.editing}
        existing={secrets}
        onClose={() => setDlg((d) => ({ ...d, open: false }))}
        onSave={(rec) => {
          setSecrets((l) =>
            dlg.editing
              ? l.map((x) => (x === dlg.editing ? rec : x))
              : [rec, ...l],
          );
          setFlash(null);
          requestAnimationFrame(() => setFlash(rec.n));
        }}
      />
      {toastNode}
    </SetupFrame>
  );
}
