# API tokens (tokens.html → /admin/tokens)

"Keys that aren't people": service accounts that let CI, scripts and bots hand work to the agents without borrowing anyone's login, each with an owning group, a role, a short list of repositories, scopes and an end date; plus every person's personal API tokens, which admins can see and revoke. A strip counts accounts, live tokens, tokens ending soon and quiet keys; a banner calls out a key unused for 41 days. Each account has a detail panel with a 14-day call heartbeat, where it is used, its tokens (with a fading bar for an old token in its rotation overlap) and what it did recently. The special moment is "shown once, then sealed": a new token appears character by character with a 60-second clock; on Done (or when the clock runs out, or the dialog closes) its middle characters turn to dots one by one, the box locks, and only a SHA-256 fingerprint remains. Rotation shows what would notice the change for each overlap choice on a timeline. The shared sidebar and admin shell are listed in org.md.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| tokens-001 | Top bar | Breadcrumb "Kirana Labs · API tokens" | Workspace and tab | real | nothing |
| tokens-002 | Top bar | "New service account" (primary) | Opens the new-account dialog; label shortens to "New" on phones; hidden in the No-accounts state | real (client only) | nothing |
| tokens-003 | Header | Title and explainer | "Keys that aren't people · Service accounts let CI, scripts and bots hand work to the agents without borrowing anyone's login… every call it makes lands in the audit log." (link) | real (content) | nothing; reads are counted per day rather than written one by one, actions and refusals are written as the account |
| tokens-004 | Strip | Service accounts | Count and "owned by N groups" | real | nothing |
| tokens-005 | Strip | Live tokens | Count and "N in a rotation overlap" | real | nothing |
| tokens-006 | Strip | Ending in 14 days | Count (orange when any) and "storybook-sync on Jan 3" / "Nothing ends soon" | real | nothing |
| tokens-007 | Strip | Quiet for 30+ days | "1 + 3 personal" (orange when any), "Worth a look" / "All in use" | real | nothing |
| tokens-008 | Stale banner | Unused key | "deploy-preview hasn't been used in 41 days · A key nobody uses is a key nobody would notice leaking. It can still start tasks in dukaan-web." with "Look at it" (selects it and scrolls to the detail) and "Revoke" (opens revoke); banner hides once it's revoked | real | nothing |
| tokens-009 | Rules | Three promises | "Shown once, then sealed · We keep a fingerprint, never the token…"; "A person still opens the pull request · A service account can start and follow tasks. It can never open a pull request or push."; "Every key ends · Your policy caps tokens at one year. We remind the owner 14 days before." (policy link) | real (content) | nothing |
| tokens-010 | Accounts | Heading count | "5 accounts · 7 tokens" | real | nothing |
| tokens-011 | Accounts · list | Account row | Two-letter badge (coloured by state: normal, warn, idle, off), name, "Group · used 6 min ago" or "quiet for 41 days", a 14-day mini spark, "ends in 9d" tag when ≤14 days | real | nothing |
| tokens-012 | Accounts · list | Select an account | Click selects (aria-selected) and shows its detail; on narrow screens scrolls to the detail; ArrowUp/ArrowDown move through the list (wrapping) and focus follows | real (client only) | nothing |
| tokens-013 | Detail · head | Name and state tag | Large badge, name, "Active" / "Ends in 9 days" / "Quiet 41 days"; "Nightly fixes and failed-CI retries · owned by Payments · made by Meera Iyer on Sep 12" | real | nothing |
| tokens-014 | Detail · head | Rotate / Revoke | Open the rotate and revoke dialogs | real | nothing |
| tokens-015 | Detail · facts | Role | Role name linking to Roles | real | nothing |
| tokens-016 | Detail · facts | Repositories | Repo chips | real | nothing |
| tokens-017 | Detail · facts | Ends | "Mar 12, 2027 · 77 days" and a life bar (orange near the end) | real | nothing |
| tokens-018 | Detail · facts | Last heard from | "6 min ago" and "GitHub Actions runner · 203.0.113.20" | real | nothing |
| tokens-019 | Detail · heartbeat | Calls in the last 14 days | Bar per day (today marked), each with "N calls" tooltip, total "214 calls", last call and source; silent accounts "Silent since Nov 14 · Last from …"; date labels Dec 12 / Dec 19 / Today | real | nothing |
| tokens-020 | Detail | It may | Ticked scopes (Start tasks, Read tasks and transcripts, Comment on tasks, Read pull request status, Read usage, Read the audit log) and a locked "Open pull requests · always a person" | real | nothing |
| tokens-021 | Detail | Where it's used | Seen in the last 7 days: GitHub Actions (workflow path, 41 runs), Automation ("Failed CI on main → start a fix task", 6 runs), Release script, Schedule, Airflow; none: "Nothing this week · The last call came from a laptop, not a pipeline." | real | sources come from the caller's lovecode-source header or its user agent; automations and next-run times once automations run as accounts |
| tokens-022 | Detail | Tokens | Each token masked "lcsa_••••a91f", "main · made Dec 18 · used 6 min ago", "Live" tag; old token in overlap shows a fading bar and "Stops in 18h" | real | nothing |
| tokens-023 | Detail | What it did recently | Time, action ("started "Retry the failed GST migration" in billing-api", "was refused: tried to start a task in kirana-app, which it can't open"), IP; "Open in audit log →" | real | nothing |
| tokens-024 | Personal tokens | Explainer | "Tokens people made for their own scripts. They act as that person and stop when the person is suspended or removed." | real (content) | nothing |
| tokens-025 | Personal tokens | Search | "Search people or token names" | real | nothing |
| tokens-026 | Personal tokens | Filters | All (9) / Unused 30+ days (3) / Can start tasks (5), counts update | real | nothing |
| tokens-027 | Personal tokens | Row | Person avatar, name and email; token name and masked "lcp_••••7a1c"; scopes as tags; last used (orange when unused 30+ days, grey "Stopped · suspended"); ends; Revoke or "Already stopped" | real | nothing; people make tokens with POST /me/tokens (no Settings screen in the designs yet) |
| tokens-028 | Personal tokens | Revoke one | Row fades; toast "Revoked Tomás's "old laptop" token. Their scripts get a 401 from now on." with Undo | real | nothing (the revoke is sent when the Undo window closes) |
| tokens-029 | Personal tokens | "Revoke unused" | Revokes every token unused 30+ days; toast "Revoked 3 tokens nobody used in 30 days. Owners get an email." with Undo; disabled when none | real | nothing (sent when the Undo window closes) |
| tokens-030 | Personal tokens | Footer | "Admins can see and revoke every token. Nobody can read one back." | real (content) | nothing |
| tokens-031 | Personal tokens | Empty search | "No personal tokens match." | real (client only) | nothing |
| tokens-032 | Rotate dialog | Title and intro | "Rotate the token for ci-bot · You get a new token now. The old one keeps working for the overlap you pick…" | real (client only) | nothing |
| tokens-033 | Rotate dialog | Who used it this week | One line per use (GitHub Actions · 41 runs, …) with "Swap within 24 hours" (green tick) or, for Stop now, "!" and the next run time ("Next run in 3h 12m"); none: "Nothing used it this week · Rotating now breaks nothing we can see." | real | next run time once automations run as accounts (shows the last call instead) |
| tokens-034 | Rotate dialog | Overlap choice | Stop now (breaks the next run) / 1 hour / 24 hours (default, "Most teams pick this") / 7 days ("The longest allowed") | real | nothing |
| tokens-035 | Rotate dialog | Timeline | New token bar from Now; old token bar shrinks to the overlap; label "Old token stops · Dec 26, 10:40" or "now" | real (client only) | nothing |
| tokens-036 | Rotate dialog | "Make the new token" | Spinner "Making it" 0.8 s, then the shown-once box; footer "Old token works until Dec 26, 10:40" / "Old token has stopped"; button becomes "Done, seal it"; Cancel hidden | real | nothing |
| tokens-037 | Rotate dialog | After sealing | Old token becomes "previous" in overlap (or gone), new "main" token "Just now · not yet"; a quiet account turns active; toast "Rotated ci-bot. The old token works for 24 more hours." / "…has stopped." | real | nothing |
| tokens-038 | Shown once | Token box | "New token for ci-bot. This is the only time anyone will see it."; token shown letter by letter; "Paste it into your CI secrets now, as LOVECODE_TOKEN." | real | nothing |
| tokens-039 | Shown once | Copy | Copies; button "Copied"; toast "Copied. It seals when you press Done." | real (client only) | nothing |
| tokens-040 | Shown once | 60-second clock | Ring and "Seals in 60s" counting down; seals at zero | real | nothing |
| tokens-041 | Shown once | Seal | On Done, timeout or closing: middle characters turn to dots one by one (first 5 and last 4 stay), box locks, "Sealed. Not even an admin can read it back.", "If it gets lost, rotate it. Nothing else needs to change.", Copy becomes locked "Sealed"; then the dialog closes after 1.1 s | real (client only) | nothing |
| tokens-042 | Shown once | Fingerprint | "Sealed · we kept only its fingerprint: SHA-256 3a:9f:…" | real | nothing |
| tokens-043 | Revoke dialog | Title and text | "Revoke ci-bot? · Its token stops / All 2 of its tokens stop working straight away. This can't be undone; you'd make a new account instead." | real (client only) | nothing |
| tokens-044 | Revoke dialog | What fails on its next run | Each use with "!" and when it next runs; none: "Nothing we can see · No pipeline, automation or schedule used it in 41 days. Safe to revoke." | real | next run time once automations run as accounts |
| tokens-045 | Revoke dialog | Type the name to confirm | Revoke stays disabled until the exact name is typed; field focused on open | real | nothing |
| tokens-046 | Revoke dialog | Revoke | Spinner "Revoking" 0.7 s; account removed, next one selected (stale banner hides for deploy-preview); toast "Revoked ci-bot. Its next call gets a 401, and the audit log has the record."; revoking the last account shows the No-accounts state; footer "Running tasks finish; new ones are refused" | real | nothing |
| tokens-047 | New account dialog | Title and intro | "New service account · For something that isn't a person: a CI job, a script, a bot. Give it only what that one job needs." | real (content) | nothing |
| tokens-048 | New account dialog | Name | Monospace field; must be 3–31 lowercase letters, numbers or dashes, starting with a letter or number ("Use 3 to 31…" / "Give it a name, like nightly-tests."); unique ("There's already a service account called x."); hint "It shows in the audit log next to everything it does." | real | nothing |
| tokens-049 | New account dialog | Owned by | Group select (default Payments); "The group lead gets expiry reminders."; changing it redraws repositories | real | nothing |
| tokens-050 | New account dialog | Role | Member / Viewer / Release manager / Contractor; "Compare roles" link | real | nothing |
| tokens-051 | New account dialog | Repositories | All workspace repos; those outside the group are disabled with "Not in Payments's repositories"; first group repo ticked; "Pick at least one repository." | real | nothing |
| tokens-052 | New account dialog | It may | Scope checkboxes (Start tasks and Read ticked by default) and a disabled locked "Open pull requests" | real (client only) | nothing |
| tokens-053 | New account dialog | Ends after | 30 / 90 (default) / 180 days / 1 year; "Never" disabled with "Your policy caps tokens at one year"; hint "Ends March 25, 2027. Never isn't allowed by your policy." | real | nothing |
| tokens-054 | New account dialog | "Create and show the token" | Validates; spinner "Creating" 0.8 s; shows the shown-once box; footer "Created · logged in the audit log"; button "Done, seal it" | real | nothing |
| tokens-055 | New account dialog | After sealing | New account joins the top of the list (idle, "not yet", log "was created by Akashdeep"), selected; toast "nightly-tests is ready. Its token is sealed."; from No accounts it switches to the filled view | real | nothing |
| tokens-056 | New account dialog | Cancel | Closes without creating; footer "Nothing is created until you press Create" | real (client only) | nothing |
| tokens-057 | Auth | Tokens actually work | Implied: CI calls the API with LOVECODE_TOKEN | real | nothing |
| tokens-058 | Auth | Expiry reminders | "We remind the owner 14 days before." | real | nothing (sent through the email module) |
| tokens-059 | States · no accounts | Empty | "No keys that aren't people, yet · Right now every task in Kirana Labs is started by a person…"; "Create the first service account" and "How CI starts a task" (docs); personal tokens empty "Nobody has made a personal token. People can make one in their settings, and it shows here." | real | docs page "How CI starts a task" (content) |
| tokens-060 | States · error | Couldn't load | "We couldn't load your service accounts. Every token keeps working as before; only this page is out of date." with "Try again" (spinner "Loading"); dimmed last-known list and "Details show once we reconnect." | real | nothing |
| tokens-061 | States · loading | Skeleton | Four strip blocks, four list rows, a detail block; first Filled open shows it 0.6 s | real | nothing |
| tokens-062 | States | Preview bar | Filled / Loading / No accounts / Error in ?state= | real (client only) | remove once data is real |
| tokens-063 | Tabs | Active tab centred | API tokens tab scrolls into the middle of the tab bar on open | real (client only) | nothing |
| tokens-064 | Access | Who can manage tokens | "Manage service accounts and tokens" permission | real | nothing |
| tokens-065 | Toast | Toast with Undo | 5 s with Undo, 2.6 s without | real (client only) | nothing |
| tokens-066 | Motion | Reduced motion | Sealing and closing are instant | real (client only) | nothing |
| tokens-067 | Responsive | Narrow layouts | ≤1080 px: list above the detail; personal table hides Can, Last used and Ends columns on phones | real (client only) | nothing |
| tokens-068 | Theme | Dark mode | All colours have dark variants | real (client only) | nothing |

## Server work this page needs
- `service_accounts` (name unique, description, group, role, repos, scopes, expires_at, created_by) and `service_account_tokens` (name, hash, last4, fingerprint, status live/grace/revoked, grace_until, created_at, last_used_at, last_ip, user_agent)
- `personal_tokens` (user, name, hash, last4, scopes, expires_at, last_used_at, status) created from Settings; stop automatically when the person is suspended/removed
- Endpoints: GET/POST /workspaces/{id}/service-accounts, POST …/{sid}/rotate {overlap_hours}, DELETE …/{sid}; GET …/personal-tokens, DELETE …/personal-tokens/{tid}, POST …/personal-tokens/revoke-unused
- Server-side token generation, shown once, only hashes stored; SHA-256 fingerprint returned
- Bearer-token API auth with scope, repo and role checks, expiry and rotation grace; refused on PR open / push; 401 on revoked
- API request log / daily counters per token (14-day heartbeat, last used, source detection from CI headers or user-agent)
- Jobs: grace expiry, expiry reminders 14 days before to the group lead / person (email service), stale-key detection
- Max token lifetime and max overlap from policy
- Audit rows for create, rotate, revoke and every call (including refusals); permission check "Manage service accounts and tokens"

## Counts
real: 52 · real (client only): 16 · sample: 0 · simulated: 0 · missing: 0 · differs: 0 · total: 68
