// Sample data for the Environments page: each repository's setup recipe,
// its last setup log, the base images and machine sizes, and the
// workspace's secrets. Nothing here comes from the server yet: when it
// does, these become queries of the same shape.
import { GROUPS, REPOS, type Repo } from "@/app/org/data";

export type EnvStatus = "ok" | "fail" | "none" | "draft";
export type ImageId = "standard" | "slim" | "docker";
export type SizeId = "s" | "m" | "l";
export type Lang = "node" | "go" | "rust" | "python";

export interface Host {
  h: string;
  why: string;
  /** Requests this week; 0 means it was just added. */
  uses: number;
}
export interface Blocked {
  h: string;
  why: string;
  /** Safe to leave blocked (no "Probably needed" tag). */
  keep: boolean;
}

export interface Env {
  status: EnvStatus;
  when?: string;
  for?: string;
  lang: Lang;
  lock: string;
  size: string;
  hit: number;
  saves: string;
  image: ImageId;
  mach: SizeId;
  services: string[];
  cmds: string[];
  hosts: Host[];
  blocked: Blocked[];
  /** Setup fails on its first command while this host isn't allowed. */
  failOn?: string;
  cacheOn?: boolean;
  cleared?: boolean;
  /** The last setup as it really ran (from the server). */
  run?: Step[];
  /** Cache misses in the last 40 tasks, oldest first. */
  misses?: boolean[];
  /** "Last rebuilt <day>, when …" from the server. */
  rebuilt?: string;
  versions?: Record<string, string>;
  dockerfile?: string;
}

/** Colours of the timeline's segments, in order. */
export const COLORS = [
  "#ffb38a",
  "#ff9fc2",
  "#9db4ff",
  "#7ad3c0",
  "#c7a6ff",
  "#ffc37a",
  "#8fd3ff",
];
export const GROUP_NAMES = GROUPS.map((g) => g.n);

export const IMAGES: { id: ImageId; n: string; d: string; rec?: boolean }[] = [
  {
    id: "standard",
    n: "Standard",
    d: "Ubuntu 24.04 with Node, Python, Go, Rust, Java and the usual build tools.",
    rec: true,
  },
  {
    id: "slim",
    n: "Slim",
    d: "Ubuntu 24.04 and nothing else. Starts faster; setup installs what you need.",
  },
  {
    id: "docker",
    n: "Your Dockerfile",
    d: "Built from a Dockerfile in the repository, then cached like any image.",
  },
];

export const SIZES: { id: SizeId; n: string; x: number; c: number }[] = [
  { id: "s", n: "2 CPU · 4 GB", x: 0.5, c: 2 },
  { id: "m", n: "4 CPU · 8 GB", x: 1, c: 4 },
  { id: "l", n: "8 CPU · 16 GB", x: 2, c: 8 },
];

/** Pinned tool versions per language: [name, options, chosen]. */
export const VERS: Record<Lang, [string, string[], string][]> = {
  node: [
    ["Node", ["20", "22", "24"], "22"],
    ["pnpm", ["8", "9", "10"], "9"],
  ],
  go: [["Go", ["1.22", "1.23"], "1.23"]],
  rust: [["Rust", ["1.82", "1.83"], "1.83"]],
  python: [["Python", ["3.11", "3.12", "3.13"], "3.12"]],
};

export const SERVICES = [
  "Postgres 16",
  "MySQL 8",
  "Redis 7",
  "MongoDB 7",
  "Elasticsearch 8",
];

const H = (h: string, why: string, uses: number): Host => ({ h, why, uses });

export const ENVS: Record<Repo, Env> = {
  "kirana-app": {
    status: "ok",
    when: "today 10:42",
    for: "Add UPI payments at checkout",
    lang: "node",
    lock: "pnpm-lock.yaml",
    size: "1.4 GB",
    hit: 96,
    saves: "1m 10s",
    image: "standard",
    mach: "m",
    services: ["Postgres 16", "Redis 7"],
    cmds: [
      "corepack enable",
      "pnpm install --frozen-lockfile",
      "pnpm db:migrate && pnpm db:seed --sample",
      "pnpm build --filter=web",
    ],
    hosts: [
      H("registry.npmjs.org", "npm packages", 412),
      H("codeload.github.com", "Git dependencies in package.json", 38),
      H(
        "objects.githubusercontent.com",
        "Release downloads for native modules",
        41,
      ),
      H("binaries.prisma.sh", "Database client engines", 52),
      H("artifacts.kirana.example", "Your private package registry", 96),
      H("fonts.gstatic.com", "Fonts bundled at build time", 52),
    ],
    blocked: [
      {
        h: "telemetry.nextjs.org",
        why: "Build telemetry. Safe to leave blocked.",
        keep: true,
      },
      {
        h: "cdn.sheetjs.com",
        why: "Requested by pnpm install for one dependency.",
        keep: false,
      },
    ],
  },
  "dukaan-web": {
    status: "ok",
    when: "today 09:15",
    for: "Upgrade to React 19",
    lang: "node",
    lock: "pnpm-lock.yaml",
    size: "860 MB",
    hit: 92,
    saves: "48s",
    image: "standard",
    mach: "m",
    services: [],
    cmds: ["corepack enable", "pnpm install --frozen-lockfile", "pnpm build"],
    hosts: [
      H("registry.npmjs.org", "npm packages", 286),
      H("artifacts.kirana.example", "Your private package registry", 61),
    ],
    blocked: [],
  },
  "billing-api": {
    status: "fail",
    when: "today 08:03",
    for: "Invoice GST rounding",
    lang: "go",
    lock: "go.sum",
    size: "610 MB",
    hit: 88,
    saves: "35s",
    image: "standard",
    mach: "m",
    services: ["Postgres 16"],
    failOn: "proxy.golang.org",
    cmds: ["go mod download", "make migrate-test", "go build ./..."],
    hosts: [
      H("sum.golang.org", "Go checksum database", 74),
      H("artifacts.kirana.example", "Your private package registry", 22),
    ],
    blocked: [
      {
        h: "proxy.golang.org",
        why: "Go module downloads. Setup fails without it.",
        keep: false,
      },
    ],
  },
  "ride-share-server": {
    status: "ok",
    when: "yesterday 18:20",
    for: "Faster nearby-driver query",
    lang: "rust",
    lock: "Cargo.lock",
    size: "2.9 GB",
    hit: 94,
    saves: "3m 05s",
    image: "standard",
    mach: "l",
    services: ["Postgres 16 + PostGIS", "Redis 7"],
    cmds: ["cargo fetch --locked", "sqlx migrate run", "cargo build --tests"],
    hosts: [
      H("index.crates.io", "Rust crates index", 140),
      H("static.crates.io", "Rust crates", 140),
    ],
    blocked: [],
  },
  "design-system": {
    status: "ok",
    when: "Dec 22",
    for: "Token names for dark mode",
    lang: "node",
    lock: "pnpm-lock.yaml",
    size: "420 MB",
    hit: 98,
    saves: "22s",
    image: "slim",
    mach: "s",
    services: [],
    cmds: ["corepack enable", "pnpm install --frozen-lockfile"],
    hosts: [H("registry.npmjs.org", "npm packages", 64)],
    blocked: [],
  },
  "data-pipelines": {
    status: "none",
    lang: "python",
    lock: "requirements-dev.txt",
    size: "—",
    hit: 0,
    saves: "—",
    image: "standard",
    mach: "m",
    services: [],
    cmds: [],
    hosts: [],
    blocked: [],
  },
};
export const ENV_REPOS = REPOS;

/** What "Suggest a recipe" proposes for a repository with no environment. */
export const SUGGESTED: Pick<Env, "cmds" | "services" | "hosts"> = {
  cmds: [
    "pip install -r requirements-dev.txt",
    "docker compose up -d warehouse",
    "python -m pipelines.check",
  ],
  services: ["Postgres 16"],
  hosts: [
    H("pypi.org", "Python package index", 0),
    H("files.pythonhosted.org", "Python package files", 0),
  ],
};
export const DETECT_STEPS = [
  "Reading pyproject.toml",
  "Reading requirements-dev.txt",
  "Reading docker-compose.yml",
  "Working out which hosts pip needs",
];

/** A log line: c command, o output, k ok, w warning, e error. */
export type LineKind = "c" | "o" | "k" | "w" | "e";
export type LogLine = [LineKind, string];

/** Each command's sample output. */
export const OUT: Record<string, LogLine[]> = {
  "corepack enable": [["o", "Enabled pnpm 9.15.0"]],
  "pnpm install --frozen-lockfile": [
    ["o", "Lockfile is up to date, resolution step is skipped"],
    ["o", "Packages: +1,284"],
    [
      "o",
      "Progress: resolved 1284, reused 1281, downloaded 3, added 1284, done",
    ],
    ["w", "Refused telemetry.nextjs.org (not on the allowlist)"],
    ["k", "Done in 17.9s"],
  ],
  "pnpm db:migrate && pnpm db:seed --sample": [
    ["o", "Applying 42 migrations to kirana_test"],
    ["o", "Seeded 120 products, 30 customers, 12 orders"],
    ["k", "Database ready"],
  ],
  "pnpm build --filter=web": [
    ["o", "web: next build"],
    ["o", "web: Compiled successfully in 41.2s"],
    ["o", "web: Collecting page data, 86 routes"],
    ["k", "web: Build finished"],
  ],
  "pnpm build": [
    ["o", "vite v6 building for production…"],
    ["o", "1,902 modules transformed"],
    ["k", "built in 21.4s"],
  ],
  "go mod download": [["o", "go: downloading 61 modules"]],
  "make migrate-test": [
    ["o", "migrate -path db/migrations up"],
    ["k", "31/u applied"],
  ],
  "go build ./...": [["k", "ok  billing-api/... built in 12.8s"]],
  "cargo fetch --locked": [
    ["o", "Updating crates.io index"],
    ["o", "Downloaded 348 crates (61.2 MB)"],
  ],
  "sqlx migrate run": [["k", "Applied 27 migrations"]],
  "cargo build --tests": [
    ["o", "Compiling 412 crates"],
    ["k", "Finished test profile in 1m 31s"],
  ],
  "pip install -r requirements-dev.txt": [
    ["o", "Collecting 86 packages"],
    ["k", "Successfully installed 86 packages"],
  ],
  "docker compose up -d warehouse": [["k", "Container warehouse started"]],
  "python -m pipelines.check": [["k", "All 14 pipelines import cleanly"]],
};
/** Each command's sample duration, in seconds. */
export const DUR: Record<string, number> = {
  "corepack enable": 1.2,
  "pnpm install --frozen-lockfile": 18.2,
  "pnpm db:migrate && pnpm db:seed --sample": 9.3,
  "pnpm build --filter=web": 52.4,
  "pnpm build": 22.6,
  "go mod download": 14.1,
  "make migrate-test": 6.2,
  "go build ./...": 13.4,
  "cargo fetch --locked": 21.9,
  "sqlx migrate run": 4.4,
  "cargo build --tests": 91.7,
};

export type SecretScope = "all" | "repos" | "groups";
export interface Secret {
  n: string;
  /** setup: setup only; agents: setup and agents. */
  x: "setup" | "agents";
  scope: SecretScope;
  list: string[];
  by: string;
  at: string;
  /** When a task last got it. */
  used?: string | null;
  /** How many projects' live sites get it. */
  sites?: number;
}
export const SECRETS: Secret[] = [
  {
    n: "NPM_TOKEN",
    x: "setup",
    scope: "all",
    list: [],
    by: "Meera Iyer",
    at: "Dec 2",
  },
  {
    n: "DATABASE_URL_TEST",
    x: "agents",
    scope: "repos",
    list: ["kirana-app", "billing-api"],
    by: "Rohan Das",
    at: "Nov 28",
  },
  {
    n: "STRIPE_TEST_KEY",
    x: "agents",
    scope: "groups",
    list: ["Payments"],
    by: "Tomás Rivera",
    at: "Nov 20",
  },
  {
    n: "SENTRY_AUTH_TOKEN",
    x: "setup",
    scope: "groups",
    list: ["Platform", "Storefront"],
    by: "Aisha Bello",
    at: "Oct 30",
  },
  {
    n: "MAPS_API_KEY_DEV",
    x: "agents",
    scope: "repos",
    list: ["ride-share-server"],
    by: "Kenji Watanabe",
    at: "Oct 14",
  },
];

// ---------- the setup steps of a recipe ----------

export interface Step {
  n: string;
  /** Duration in seconds. */
  d: number;
  lines: LogLine[];
  cmd?: string;
  fail?: boolean;
  /** The moment the network closes. */
  gate?: boolean;
}

export const fmtDur = (s: number) =>
  s >= 60
    ? `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, "0")}s`
    : `${s.toFixed(1)}s`;
export const stamp = (s: number) =>
  `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(1).padStart(4, "0")}`;
export const plural = (n: number, w: string, ws = w + "es") =>
  `${n} ${n === 1 ? w : ws}`;

/** The steps a setup goes through for this recipe, as the design computes them. */
export function steps(name: string, r: Env): Step[] {
  if (r.run?.length) return r.run;
  const S: Step[] = [];
  const machine = SIZES.find((z) => z.id === r.mach)!;
  S.push({
    n: "Start sandbox",
    d: 2.1,
    lines: [
      [
        "c",
        `Starting ${IMAGES.find((i) => i.id === r.image)!.n.toLowerCase()} image · ${machine.n}`,
      ],
      ["k", `Sandbox ready in /workspace/${name}`],
    ],
  });
  if (r.cacheOn !== false)
    S.push({
      n: "Restore cache",
      d: r.cleared ? 1.1 : 6.4,
      lines: r.cleared
        ? [
            ["c", `Cache key ${r.lock}@9f3c1e2`],
            ["w", "Miss. Cache was cleared, so this run rebuilds it"],
          ]
        : [
            ["c", `Cache key ${r.lock}@9f3c1e2`],
            ["k", `Hit. Restored ${r.size} in 6.1s`],
          ],
    });
  if (r.services.length)
    S.push({
      n: "Services",
      d: 4,
      lines: [
        ...r.services.map((s): LogLine => ["o", `Starting ${s}`]),
        ["k", "Services healthy"],
      ],
    });
  r.cmds.forEach((c) => {
    const failing =
      !!r.failOn && !r.hosts.some((h) => h.h === r.failOn) && c === r.cmds[0];
    S.push({
      n: c.split(" ").slice(0, 2).join(" ").replace("&&", ""),
      d: failing ? 9.8 : DUR[c] || 5,
      cmd: c,
      fail: failing,
      lines: [
        ["c", "$ " + c],
        ...(failing
          ? ([
              ["o", "go: downloading github.com/shopspring/decimal v1.4.0"],
              [
                "e",
                `dial tcp: refused proxy.golang.org:443 (not on the allowlist)`,
              ],
              ["e", "go mod download: exit code 1"],
            ] as LogLine[])
          : OUT[c] || [["k", "Done"] as LogLine]),
      ],
    });
  });
  S.push({
    n: "Network closes",
    gate: true,
    d: 0.4,
    lines: [
      [
        "c",
        `→ Closing the network. ${r.hosts.length} address${r.hosts.length === 1 ? "" : "es"} allowed during setup${r.blocked.length ? `, ${r.blocked.length} refused` : ""}.`,
      ],
      ["k", "Sandbox offline. Starting work"],
    ],
  });
  return S;
}

export const total = (S: Step[]) => S.reduce((a, s) => a + s.d, 0);

export function statusLabel(name: string, r: Env) {
  return r.status === "ok"
    ? `Ready · ${fmtDur(total(steps(name, r)))}`
    : r.status === "fail"
      ? "Last test failed"
      : r.status === "draft"
        ? "Suggested, not saved"
        : "Not set up";
}
