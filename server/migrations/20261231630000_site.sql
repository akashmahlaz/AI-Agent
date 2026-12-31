-- What the public site publishes from the Console: the blog's posts and the
-- open jobs, and what became of each application.

create table site_posts (
  id uuid primary key,
  slug text not null unique,
  title text not null,
  topic text not null check (topic in ('engineering', 'product', 'field', 'company')),
  -- For the list and for search engines.
  summary text not null default '',
  -- The longer line under the title; empty: the summary.
  dek text not null default '',
  cover text not null default 'review',
  -- The few words drawn on the cover.
  motif jsonb,
  -- Markdown. Empty for a post whose article is part of the site's code.
  body text not null default '',
  in_code boolean not null default false,
  minutes int not null default 1,
  -- draft: only in the Console. soon: listed as being written. live: out,
  -- from publish_at on.
  state text not null default 'draft' check (state in ('draft', 'soon', 'live')),
  publish_at timestamptz,
  -- Tell the blog's subscribers once it is out.
  mail boolean not null default false,
  mailed_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (state <> 'live' or publish_at is not null)
);
create index site_posts_list_idx on site_posts(state, publish_at desc);

create table site_jobs (
  id text primary key,
  title text not null,
  team text not null,
  place text not null,
  kind text not null,
  about text not null,
  duties text[] not null default '{}',
  bring text[] not null default '{}',
  nice text[] not null default '{}',
  open boolean not null default false,
  sort int not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table job_applications
  add column status text not null default 'new' check (status in ('new', 'talking', 'answered', 'closed')),
  add column answer text,
  add column answered_at timestamptz,
  add column answered_by uuid references users(id) on delete set null;
create index job_applications_status_idx on job_applications(status, created_at desc);

-- What the site showed so far. The posts nobody has written yet stay
-- announced, and can be written or taken away in the Console.
insert into site_posts (id, slug, title, topic, summary, dek, cover, motif, in_code, minutes, state, publish_at, created_at) values
  (gen_random_uuid(), 'why-we-gave-our-agents-a-reviewer', 'What a second reader catches', 'engineering', 'A single agent checking its own work kept approving its own mistakes. Here is what changed when an agent with fresh eyes read every line.', 'A single agent checking its own work kept approving its own mistakes. For the code you care most about, a second reader with fresh eyes is worth a few extra minutes.', 'review', '[[{"text":"+ round once","tone":"a"}],[{"text":"- round each line","tone":"d"}]]'::jsonb, true, 11, 'live', '2026-12-19T09:00:00Z', '2026-12-19T09:00:00Z'),
  (gen_random_uuid(), 'writing-tasks-your-agents-can-actually-finish', 'Writing tasks your agents can actually finish', 'field', 'The problem, the finish line and the edges. Three things that turn a vague request into a pull request you can merge.', '', 'task', '[["“Fix it properly,"],["and prove it.”"]]'::jsonb, false, 7, 'soon', null, '2026-12-10T09:00:00Z'),
  (gen_random_uuid(), 'steering-from-your-phone', 'Steering from your phone without breaking your flow', 'product', 'Why a reply from the lock screen beats an app you have to open, and the three decisions agents should never make without you.', '', 'phone', '[["9:41 · One question for you"],["↳ Yes, keep cards first"]]'::jsonb, false, 6, 'soon', null, '2026-12-05T09:00:00Z'),
  (gen_random_uuid(), 'a-workspace-with-no-network', 'A workspace with no network, and why we kept it that way', 'engineering', 'Every few weeks someone asks us to open the network “just for package installs.” This is the longer answer to why we keep saying no.', '', 'net', '[["network: none"],["reach: this repo only"]]'::jsonb, false, 9, 'soon', null, '2026-11-25T09:00:00Z'),
  (gen_random_uuid(), 'how-a-workspace-comes-back-in-nine-seconds', 'How a workspace comes back in nine seconds', 'engineering', 'Continuous snapshots, cached dependency layers, and the small trick that lets an agent finish the sentence it was writing.', '', 'restore', '[["11:34 host restart"],["restored in 9 s ✓"]]'::jsonb, false, 10, 'soon', null, '2026-11-21T09:00:00Z'),
  (gen_random_uuid(), 'auto-fast-deep', 'Auto, Fast, Deep: naming how work should feel', 'product', 'Model names change every few months. What you want from a task does not. Why our picker asks the second question instead of the first.', '', 'choice', '[["[ Auto ]  Fast   Deep"]]'::jsonb, false, 5, 'soon', null, '2026-11-07T09:00:00Z'),
  (gen_random_uuid(), 'a-team-not-a-bot', 'A team, not a bot', 'product', 'The reasoning behind 2.0: four roles, one workspace, and a thread where you can watch them disagree before they agree.', '', 'team', '"agents"'::jsonb, false, 8, 'soon', null, '2026-10-28T09:00:00Z'),
  (gen_random_uuid(), 'an-example-teams-first-week', 'An example team''s first week, from backlog to merged work', 'field', 'A composite of what we see when a small product team starts: which tasks they hand over first, which they take back, and what they change by Friday.', '', 'week', '[["week 1 · 6 PRs merged"],["2 sent back, 1 closed"]]'::jsonb, false, 8, 'soon', null, '2026-10-16T09:00:00Z'),
  (gen_random_uuid(), 'three-weeks-of-the-tasks-api-preview', 'What three weeks of the Tasks API preview taught us', 'engineering', 'The calls people made that we expected, the ones we didn''t, and why the events stream is now the most important endpoint.', '', 'api', '[["POST /v1/tasks"],["→ 201 task_8f2k1q"]]'::jsonb, false, 7, 'soon', null, '2026-09-30T09:00:00Z'),
  (gen_random_uuid(), 'nothing-ships-until-you-press-the-button', 'Nothing ships until you press the button', 'company', 'The one rule we will not bend: agents prepare the work, a person decides whether it reaches the repository. Why, and what it costs us.', '', 'button', '[["[ Open pull request ]"]]'::jsonb, false, 4, 'soon', null, '2026-09-15T09:00:00Z'),
  (gen_random_uuid(), 'hunting-flaky-tests-on-purpose', 'One failure in fifty: hunting flaky tests on purpose', 'engineering', 'How we decide how many times to run a test, and why “it passed” is the least interesting thing a test can tell you.', '', 'flaky', '[["× 200 runs"],[{"text":"3 failed","tone":"d"}," → ",{"text":"0 failed","tone":"a"}]]'::jsonb, false, 9, 'soon', null, '2026-08-24T09:00:00Z');

insert into site_jobs (id, title, team, place, kind, about, duties, bring, nice, open, sort) values
  ('runtime', 'Senior Software Engineer, Sandbox Runtime', 'Engineering', 'Remote · UTC−3 to UTC+5:30', 'Full time', 'Every task runs in its own sealed workspace. You will make those workspaces start faster, survive restarts and stay locked down, at the scale of thousands of tasks at once.', array['Own the lifecycle of workspaces: create, snapshot, resume, destroy', 'Tighten isolation: filesystem, process and network boundaries', 'Cut cold-start time and make long tasks cheaper to run', 'Write the runbooks and be part of the on-call rotation']::text[], array['Years of systems programming, ideally in Rust or Go', 'Hands-on experience with Linux isolation: namespaces, cgroups, seccomp or micro-VMs', 'Care for observability and failure modes', 'Clear writing about hard trade-offs']::text[], array['You have run a multi-tenant compute platform in production']::text[], true, 10),
  ('web', 'Product Engineer, Web App', 'Engineering', 'Remote · UTC to UTC+10', 'Full time', 'The app is where people steer agents, review changes and open pull requests. You will build the parts they touch every day, on desktop and phone.', array['Build features end to end, from idea to production', 'Make live task threads fast, even with thousands of events', 'Shape the review experience with design', 'Keep the app accessible and keyboard friendly']::text[], array['Deep experience with TypeScript and a modern UI framework', 'Comfort with real-time data: WebSockets, streaming, optimistic updates', 'An eye for detail and motion', 'A habit of shipping small and often']::text[], array['You have built developer tools or code review interfaces']::text[], true, 20),
  ('design', 'Senior Product Designer', 'Design', 'Remote · UTC−5 to UTC+5:30', 'Full time', 'Working with agents is new. You will decide what it should feel like: how people brief a team, follow its work, and trust what comes back.', array['Design core flows across web and mobile', 'Prototype in code or high-fidelity tools, and test with developers', 'Grow our design system with engineering', 'Write down the principles behind your decisions']::text[], array['A portfolio of shipped product work for technical users', 'Strong interaction and visual craft', 'Comfort reading code and a diff', 'Calm, clear critique']::text[], array['Experience designing for real-time or collaborative software']::text[], true, 30),
  ('security', 'Security Engineer', 'Security', 'Remote · 4 hours overlap with UTC', 'Full time', 'Customers trust us with their code. You will make sure that trust is earned in the design, not just in the policy documents.', array['Threat-model new features with the teams building them', 'Run our responsible disclosure program and triage reports', 'Harden the GitHub App, token handling and key storage', 'Lead incident response drills']::text[], array['Experience securing cloud infrastructure and web applications', 'Working knowledge of sandboxing and secrets management', 'The judgement to tell real risk from noise', 'The ability to explain risk in plain words']::text[], array['You have taken a company through an independent security audit']::text[], true, 40),
  ('advocate', 'Developer Advocate', 'Go-to-market', 'Remote · any time zone', 'Full time', 'Developers learn from people they trust. You will show how real teams work with agents, honestly, including where it falls short.', array['Write guides, examples and talks grounded in real work', 'Bring what you hear from developers back to the product team', 'Improve the docs and getting-started experience', 'Host workshops with engineering teams']::text[], array['A background as a working software engineer', 'A track record of writing or teaching that developers value', 'Comfort on camera and on stage', 'Honesty over hype']::text[], array['You maintain or contribute to open source projects']::text[], true, 50),
  ('solutions', 'Solutions Engineer, Enterprise', 'Go-to-market', 'Remote · UTC−8 to UTC−3', 'Full time', 'Larger teams bring security reviews, single sign-on and custom setups. You will help them get from first call to their first merged pull request.', array['Run technical evaluations with engineering leaders', 'Answer security questionnaires with the security team', 'Help customers set up SSO, repository access and model keys', 'Turn repeated questions into better docs and features']::text[], array['Experience in a customer-facing technical role', 'Hands-on knowledge of Git workflows and CI', 'Patience and structure in complex conversations', 'Willingness to travel a few times a year']::text[], array['You have worked as a software engineer before']::text[], true, 60);
