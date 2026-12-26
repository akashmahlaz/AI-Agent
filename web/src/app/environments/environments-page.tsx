import "@/app/ui-kit/kit.css";
import { route } from "@/app/org/routes";
import { Link } from "@tanstack/react-router";
import "./environments.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { WORKSPACE, GROUPS } from "@/app/org/data";
import { useWorkspaces } from "@/app/org/workspace";
import { groupsQuery } from "@/app/org/api";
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
import { envApi, envsQuery, secretsQuery, toEnv, toSecrets } from "./live";

// /environments: each repository's sandbox recipe (setup commands, cache,
// image and machine, the setup allowlist), its last setup replayed, and the
// workspace's write-only secrets. Live from the server (live.ts) once it
// answers; the design's sample repositories show until then.

const wait = (ms: number) =>
  new Promise<void>((r) => setTimeout(r, reducedMotion() ? 0 : ms));
const snap = (r: Env) => JSON.stringify([r.cmds, r.services]);

type Repo = string;

export function EnvironmentsPage() {
  // Outside development nothing starts from the design's sample.
  const [envs, setEnvs] = useState<Record<Repo, Env>>(() =>
    import.meta.env.DEV ? structuredClone(ENVS) : {},
  );
  const [cur, setCur] = useState<Repo>(import.meta.env.DEV ? "kirana-app" : "");
  const env = envs[cur] ?? ENVS["kirana-app"];
  const [saved, setSaved] = useState(() => snap(ENVS["kirana-app"]));
  const [note, setNote] = useState(RECIPE_NOTE);
  const [bad, setBad] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);
  const [speed, setSpeed] = useState(6);
  const [testing, setTesting] = useState(false);
  const [dim, setDim] = useState(false);
  const [secrets, setSecrets] = useState<Secret[]>(import.meta.env.DEV ? SECRETS : []);
  const [flash, setFlash] = useState<string | null>(null);
  const [dlg, setDlg] = useState<{ open: boolean; editing: Secret | null }>({
    open: false,
    editing: null,
  });
  const [toastNode, toast] = useToast();
  const replay = useReplay();
  const replayRef = useRef<HTMLElement>(null);

  // The workspace's real repositories, recipes and secrets.
  const qc = useQueryClient();
  const { current: wsNow } = useWorkspaces();
  const ws = wsNow?.id ?? "";
  const eq = useQuery({ ...envsQuery(ws), enabled: !!ws });
  const sq = useQuery({ ...secretsQuery(ws), enabled: !!ws, retry: false });
  const gq = useQuery({ ...groupsQuery(ws), enabled: !!ws && wsNow?.kind === "team" });
  const live = !!eq.data;
  const full = useMemo(
    () => Object.fromEntries((eq.data?.repos ?? []).map((r) => [r.name, r.repo])) as Record<string, string>,
    [eq.data],
  );
  const repoList: string[] = live ? Object.keys(full) : import.meta.env.DEV ? [...ENV_REPOS] : [];
  const groupNames = live && gq.data ? gq.data.groups.map((g: { name: string }) => g.name) : import.meta.env.DEV ? GROUPS.map((g) => g.n) : [];
  const refetch = useCallback(() => void qc.invalidateQueries({ queryKey: ["environments", ws] }), [qc, ws]);
  /** A server call behind a change already shown; a refusal says why and reloads. */
  const send = useCallback(
    (p: Promise<unknown>, ok?: string) =>
      p.then(
        () => {
          if (ok) toast(ok);
          refetch();
        },
        (e: unknown) => {
          toast(e instanceof Error ? e.message : "Couldn’t save that");
          refetch();
        },
      ),
    [refetch, toast],
  );
  const first = useRef(true);
  useEffect(() => {
    if (!eq.data) return;
    const next = Object.fromEntries(eq.data.repos.map((r) => [r.name, toEnv(r)]));
    setEnvs(next);
    const keep = next[cur] ? cur : (eq.data.repos[0]?.name ?? cur);
    if (first.current && eq.data.repos.length) {
      first.current = false;
      setCur(keep);
      setSaved(snap(next[keep]!));
      void replay.play(keep, next[keep]!, 6);
    }
  }, [eq.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (sq.data) setSecrets(toSecrets(sq.data.secrets));
  }, [sq.data]);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const focusCmd = useRef<number | null>(null);

  const update = useCallback(
    (k: Repo, patch: Partial<Env>) =>
      setEnvs((p) => ({ ...p, [k]: { ...p[k]!, ...patch } })),
    [],
  );

  // The first visit replays the last setup (the sample until the server answers).
  useEffect(() => {
    if (!ws && import.meta.env.DEV) void replay.play("kirana-app", ENVS["kirana-app"], 6);
  }, [replay.play, ws]);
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
    setSaved(snap(envs[k]!));
    setNote(RECIPE_NOTE);
    setBad(new Set());
    void replay.play(k, envs[k]!, speed);
  };

  const test = async (r: Env = env) => {
    if (r.status === "none") return toast("Set up this environment first");
    replayRef.current?.scrollIntoView({
      behavior: reducedMotion() ? "auto" : "smooth",
      block: "start",
    });
    setTesting(true);
    const name = cur;
    let res: { ok: boolean; t?: number; host?: string } | undefined;
    if (live) {
      try {
        const { run_id } = await envApi.test(full[name]!);
        res = await replay.playLive(name, r, run_id);
      } catch (e) {
        setTesting(false);
        return toast(e instanceof Error ? e.message : "Couldn’t start the test");
      }
      refetch();
    } else res = await replay.play(name, r, speed, true);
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
    } else update(name, { status: "fail", failOn: res.host ?? r.failOn });
  };

  const fix = async () => {
    const host = env.failOn ?? "";
    if (live && host) {
      try {
        await envApi.allow(full[cur]!, host);
      } catch (e) {
        return toast(e instanceof Error ? e.message : "Couldn’t allow it");
      }
    }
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
    if (live) {
      try {
        const hosts = env.status === "draft" ? env.hosts.map((h) => [h.h, h.why]) : undefined;
        await envApi.save(full[cur]!, { commands: env.cmds.map((c) => c.trim()), services: env.services, hosts, lang: env.status === "draft" ? env.lang : undefined, lockfile: env.status === "draft" ? env.lock : undefined });
      } catch (e) {
        setSaving(false);
        setNote(e instanceof Error ? e.message : "Couldn’t save the recipe.");
        return;
      }
      refetch();
    } else await wait(700);
    setSaving(false);
    const next: Env = { ...env, cmds: env.cmds.map((c) => c.trim()), run: undefined };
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

  // Outside development: the workspace's own repositories, or a plain
  // loading, error or "nothing yet" page.
  if (!import.meta.env.DEV && (!eq.data || !envs[cur]))
    return (
      <SetupFrame page="environments" top={<SetupTop title="Environments" sub={`${wsNow?.name ?? ""} · Setup`} />}>
        <div className="shead">
          <h1>Environments</h1>
          <p>
            Every task starts in a fresh sandbox built from its repository's
            recipe. Setup may reach the addresses you allow. Then the network
            closes, and the agents work offline.
          </p>
        </div>
        {eq.isError ? (
          <div className="errbox" role="alert">
            <span className="sp">Environments didn{"\u2019"}t load. Nothing has changed; try again in a moment.</span>
            <button type="button" className="btn sm" onClick={() => void eq.refetch()}>
              Try again
            </button>
          </div>
        ) : !eq.data ? (
          <div className="sk" style={{ height: 220, borderRadius: 14 }} aria-label="Loading" />
        ) : (
          <div className="card">
            <div className="emptybox">
              <b>No repositories yet</b>
              <p>Connect a repository and its environment shows up here, ready for a recipe.</p>
              <div className="btns">
                <Link className="btn pri" to={route("/repos")}>
                  Connect a repository
                </Link>
              </div>
            </div>
          </div>
        )}
        {toastNode}
      </SetupFrame>
    );

  return (
    <SetupFrame
      page="environments"
      top={
        <SetupTop
          title="Environments"
          sub={
            <>
              {wsNow?.name ?? (import.meta.env.DEV ? WORKSPACE.name : "")} · Setup ·{" "}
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
        {repoList.map((k) => {
          const r = envs[k];
          if (!r) return null;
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
          suggest={
            live
              ? async () => {
                  const s = await envApi.suggest(full[cur]!);
                  const pm = s.lang === "python" ? "pip" : s.lang === "go" ? "Go" : s.lang === "rust" ? "Cargo" : "npm";
                  return { steps: [...s.read.map((f) => `Reading ${f}`), `Working out which hosts ${pm} needs`], result: s };
                }
              : undefined
          }
          onSuggested={(res) => {
            const s = res as Awaited<ReturnType<typeof envApi.suggest>> | undefined;
            update(cur, s
              ? { status: "draft", cmds: s.cmds.length ? s.cmds : [""], services: s.services, hosts: s.hosts, lang: s.lang ?? env.lang, lock: s.lock ?? env.lock }
              : { status: "draft", ...structuredClone(SUGGESTED) });
            setSaved("[]");
            const read = s ? s.read.filter((f) => !/lock|\.sum$/.test(f)) : ["pyproject.toml", "requirements-dev.txt", "docker-compose.yml"];
            setNote(
              read.length
                ? `Suggested from ${read.length > 1 ? read.slice(0, -1).join(", ") + " and " + read.at(-1) : read[0]}. Check it, then save.`
                : "Nothing to go on in this repository. Add the commands setup needs, then save.",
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
            if (live) void send(envApi.save(full[cur]!, { cache_enabled: on }));
            toast(on ? "Cache on" : "Cache off for " + cur);
          }}
          onClear={() => {
            update(cur, { cleared: true });
            if (live) void send(envApi.clearCache(full[cur]!));
            toast("Cache cleared");
          }}
        />
        <Machine
          key={"m" + cur}
          env={env}
          onImage={(image) => {
            update(cur, { image });
            if (live) void send(envApi.save(full[cur]!, { image }));
            toast("Base image saved · used from the next task");
          }}
          onSize={(mach) => {
            update(cur, { mach });
            if (live) void send(envApi.save(full[cur]!, { machine_size: mach }));
            toast("Machine size saved");
          }}
          onVersion={(tool, v) => {
            const versions = { ...(env.versions ?? {}), [tool]: v };
            update(cur, { versions });
            if (live) void send(envApi.save(full[cur]!, { versions }));
            toast("Version pinned for the next task");
          }}
          onDockerfile={(path) => {
            if (!live || !path.trim() || path === env.dockerfile) return;
            update(cur, { dockerfile: path });
            void send(envApi.save(full[cur]!, { dockerfile_path: path.trim() }), "Dockerfile path saved");
          }}
        />
        <Network
          key={"n" + cur}
          env={env}
          onRemove={(i) => {
            const h = env.hosts[i]!;
            update(cur, { hosts: env.hosts.filter((_, k) => k !== i) });
            if (live) void send(envApi.disallow(full[cur]!, h.h));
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
            if (live) void send(envApi.allow(full[cur]!, b.h, b.why.split(".")[0]!));
            toast(`${b.h} allowed during setup`);
          }}
          onKeepBlocked={(i) => {
            const b = env.blocked[i]!;
            update(cur, { blocked: env.blocked.filter((_, k) => k !== i) });
            if (live) void send(envApi.keepBlocked(full[cur]!, b.h));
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
            if (live) void send(envApi.allow(full[cur]!, v));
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
          if (live) void envApi.deleteSecret(s.n).catch((e: unknown) => toast(e instanceof Error ? e.message : "Couldn’t delete it"));
          toast(`${s.n} deleted`);
        }}
      />
      <SecretDialog
        open={dlg.open}
        editing={dlg.editing}
        existing={secrets}
        repos={repoList}
        groups={groupNames}
        persist={
          live
            ? async (rec, value) => {
                const b = { value, exposure: rec.x, scope: rec.scope, list: rec.list };
                await (dlg.editing ? envApi.replaceSecret(rec.n, b) : envApi.addSecret({ name: rec.n, ...b }));
                void qc.invalidateQueries({ queryKey: ["secrets", ws] });
              }
            : undefined
        }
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
