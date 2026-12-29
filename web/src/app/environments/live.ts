// The Environments page's server data (GET /environments, /secrets) mapped
// into the page's own shapes, the calls behind every change, and a setup
// run's live stream (GET /environments/runs/{id}/sse).
import { API_URL, api, getToken, post } from "@/lib/api";
import {
  fmtDur,
  type Blocked,
  type Env,
  type Host,
  type ImageId,
  type Lang,
  type LineKind,
  type Secret,
  type SizeId,
  type Step,
} from "./environments.data";

interface ApiRun {
  id: string;
  kind: "task" | "test";
  title: string;
  status: "ok" | "fail";
  startedAt: string;
  durationMs: number | null;
  cache: "hit" | "miss" | "off";
  steps: { n: string; d: number; cmd?: string | null; fail?: boolean; gate?: boolean; lines: [LineKind, string, number][] }[];
  failedStep: string | null;
  failedHost: string | null;
}
interface ApiEnv {
  repo: string;
  name: string;
  status: Env["status"];
  cmds?: string[];
  services?: string[];
  cacheOn?: boolean;
  image?: ImageId;
  dockerfile?: string;
  versions?: Record<string, string>;
  mach?: SizeId;
  lang?: Lang | null;
  lock?: string | null;
  sizeBytes?: number | null;
  rebuiltAt?: string | null;
  rebuiltWhy?: string | null;
  cleared?: boolean;
  hit?: number | null;
  misses?: boolean[];
  savesSecs?: number | null;
  hosts?: Host[];
  blocked?: Blocked[];
  last?: ApiRun | null;
}
export interface EnvsResponse {
  repos: ApiEnv[];
  canEdit: boolean;
  canSecrets: boolean;
}

export const envsQuery = (ws: string) => ({
  queryKey: ["environments", ws] as const,
  queryFn: () => api<EnvsResponse>("/environments"),
});
export const secretsQuery = (ws: string) => ({
  queryKey: ["secrets", ws] as const,
  queryFn: () => api<{ secrets: (Omit<Secret, "at"> & { at: string })[]; canEdit: boolean; canLive?: boolean }>("/secrets"),
});

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
function when(iso: string) {
  const d = new Date(iso);
  const t = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  return new Date().toDateString() === d.toDateString() ? `today ${t}` : `${day(iso)} ${t}`;
}
export const fmtBytes = (b: number) =>
  b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(1)} GB` : b >= 2 ** 20 ? `${Math.round(b / 2 ** 20)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`;

export const runSteps = (r: ApiRun): Step[] =>
  r.steps.map((s) => ({
    n: s.n,
    d: s.d,
    cmd: s.cmd ?? undefined,
    fail: !!s.fail,
    gate: !!s.gate,
    lines: s.lines.map(([k, x]) => [k, x]),
  }));

/** One repository, as the page draws it. */
export function toEnv(a: ApiEnv): Env {
  const last = a.last ?? undefined;
  return {
    status: a.status,
    when: last ? when(last.startedAt) : undefined,
    for: last ? (last.kind === "test" ? "a test run" : last.title || "a task") : undefined,
    lang: a.lang ?? "node",
    lock: a.lock ?? "the lockfile",
    size: a.sizeBytes ? fmtBytes(a.sizeBytes) : "—",
    hit: a.hit ?? 0,
    saves: a.savesSecs != null ? fmtDur(a.savesSecs) : "—",
    image: a.image ?? "standard",
    mach: a.mach ?? "m",
    services: a.services ?? [],
    cmds: a.cmds ?? [],
    hosts: a.hosts ?? [],
    blocked: a.blocked ?? [],
    failOn: last?.status === "fail" ? (last.failedHost ?? undefined) : undefined,
    cacheOn: a.cacheOn,
    cleared: a.cleared,
    run: last ? runSteps(last) : undefined,
    misses: a.misses,
    rebuilt: a.rebuiltAt ? `Last rebuilt ${day(a.rebuiltAt)}${a.rebuiltWhy ? `, when ${a.rebuiltWhy === "first run" ? "it was first built" : a.rebuiltWhy}` : ""}` : undefined,
    versions: a.versions,
    dockerfile: a.dockerfile,
  };
}

export const toSecrets = (l: (Omit<Secret, "at"> & { at: string })[]): Secret[] => l.map((s) => ({ ...s, at: day(s.at) }));

const seg = (repo: string) => repo.split("/").map(encodeURIComponent).join("/");
export const envApi = {
  save: (repo: string, body: Record<string, unknown>) => api(`/environments/${seg(repo)}`, { method: "PUT", body: JSON.stringify(body) }),
  test: (repo: string) => post<{ run_id: string }>(`/environments/${seg(repo)}/test`, {}),
  suggest: (repo: string) =>
    post<{ cmds: string[]; services: string[]; hosts: Host[]; read: string[]; lang: Lang | null; lock: string | null }>(`/environments/${seg(repo)}/suggest`, {}),
  clearCache: (repo: string) => api(`/environments/${seg(repo)}/cache`, { method: "DELETE" }),
  allow: (repo: string, host: string, reason?: string) => post<{ host: string; why: string }>(`/environments/${seg(repo)}/hosts`, { host, reason }),
  disallow: (repo: string, host: string) => api(`/environments/${seg(repo)}/hosts/${encodeURIComponent(host)}`, { method: "DELETE" }),
  keepBlocked: (repo: string, host: string) => post(`/environments/${seg(repo)}/blocked/${encodeURIComponent(host)}/dismiss`, {}),
  addSecret: (s: { name: string; value: string; exposure: string; scope: string; list: string[] }) => post("/secrets", s),
  replaceSecret: (name: string, s: { value: string; exposure: string; scope: string; list: string[] }) =>
    api(`/secrets/${encodeURIComponent(name)}`, { method: "PUT", body: JSON.stringify(s) }),
  deleteSecret: (name: string) => api(`/secrets/${encodeURIComponent(name)}`, { method: "DELETE" }),
};

export type SetupEvent =
  | { t: "step"; i: number; n: string; cmd?: string | null }
  | { t: "line"; k: LineKind; x: string; at: number }
  | { t: "end"; i: number; d: number; fail: boolean }
  | { t: "done"; ok: boolean; total: number; cache: "hit" | "miss" | "off"; step: string | null; host: string | null };

/** Reads a setup run's events as they happen, until it's done. */
export async function* setupStream(id: string, signal: AbortSignal): AsyncGenerator<SetupEvent> {
  const res = await fetch(`${API_URL}/environments/runs/${id}/sse`, {
    headers: { Authorization: `Bearer ${getToken() ?? ""}`, Accept: "text/event-stream" },
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`setup stream ${res.status}`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += value;
    const frames = buf.split("\n\n");
    buf = frames.pop() ?? "";
    for (const f of frames) {
      let data = "";
      for (const line of f.split("\n")) if (line.startsWith("data:")) data += line.slice(5).trimStart();
      if (!data || data === "ping") continue;
      const ev = JSON.parse(data) as SetupEvent;
      yield ev;
      if (ev.t === "done") return;
    }
  }
}
