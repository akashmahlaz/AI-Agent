# Changelog (changelog.html → /changelog)

Every release in the order it shipped, each with what changed, why, and a small picture of it. The special moment is the year "river" at the top: one coloured drop per release placed on the day of the year (bigger for a major release), that lights up as you scroll down the timeline, while a rail fills beside the entries and each entry's dot lights as you pass it; plus the v1.7 picture where 200 test squares with 3 red failures heal to green when you press "Apply the fix" (and do so on their own when scrolled into view). Area filters hide entries and fade their drops. A subscribe form closes the page. The release entries themselves are written as if v1.7–v2.4 shipped; most of those features are not built, so the content is sample until the product catches up.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| changelog-001 | Header | Shared site header | Logo, menu, Log in, Start building | real | nothing |
| changelog-002 | Header | Phone burger menu | Drop-down menu | real (client only) | nothing |
| changelog-003 | Page head | Pill "Latest: 2.4, 18 December 2026" | Newest release version and date | sample | Should come from the newest entry of the releases content (one source), not typed separately |
| changelog-004 | Page head | Headline and lead | "Every release, in the order we shipped it" | real | nothing |
| changelog-005 | River | Year header | "2026 · 8 releases" | sample | Count should be computed from the releases content |
| changelog-006 | River | Month ruler | Jan … Dec | real (client only) | nothing |
| changelog-007 | River | One drop per release | Placed by day of year, coloured by area, version label, larger for "Major"; each is a link to its entry with an aria-label "v2.4, 18 Dec 2026: title" | real (client only) | nothing |
| changelog-008 | River | Current drop + "Reading v2.4 · 18 Dec 2026" | The drop of the entry last passed is "on"; text otherwise "Jump to a release" | real (client only) | nothing |
| changelog-009 | Filters | Area buttons | All areas / Agents / Review / Workspaces / Mobile / API and GitHub, coloured dots, aria-pressed | real (client only) | nothing |
| changelog-010 | Filters | Filtering | Hides entries of other areas, fades their drops to 25%, rail recalculates | real (client only) | nothing |
| changelog-011 | Filters | Empty state | "No releases in this area yet. Show all areas" (button resets the filter) | real (client only) | nothing |
| changelog-012 | Timeline | Rail fill | Fills to 45% of the screen height as you scroll; recalculated on resize | real (client only) | nothing |
| changelog-013 | Timeline | Lit entries | Entries above the line get "lit" | real (client only) | nothing |
| changelog-014 | Timeline | Entry anchors | Each entry has an id (#v2-4 … #v1-7) for links | real (client only) | nothing |
| changelog-015 | v2.4 | Entry: Reviewer reads every line and can say no | Date, version, tags Review + Agents, headline, body | sample | Release not shipped: blocking line-level reviews don't exist. Needs reviewer agent with line comments and a blocking state |
| changelog-016 | v2.4 | Picture: blocked diff | billing/rounding.ts, "Blocked · 1 comment", diff lines, Reviewer comment | real | nothing (illustration) |
| changelog-017 | v2.4 | New / Better / Fixed list | Blocking reviews; comments carried into the GitHub PR; long diffs keep expanded files | sample | Not built: needs review comments posted to the GitHub PR (pulls review comments API) |
| changelog-018 | v2.3 | Entry: Steer from your phone from the notification | Tag Mobile | sample | Release not shipped: no phone app or actionable notifications |
| changelog-019 | v2.3 | Picture: lock screen with a reply field | | real | nothing (illustration) |
| changelog-020 | v2.3 | New / Better / Fixed list | Reply/approve/pause from lock screen; grouped notifications; small-screen diff wrap | sample | Needs phone apps, push, pause, notification grouping |
| changelog-021 | v2.2 | Entry: Workspaces that shrug off a restart | Tag Workspaces | sample | Not true today: restart marks runs failed. Needs resume + snapshots |
| changelog-022 | v2.2 | Picture: 6-hour bar with a restart blip | "11:34 host restart · restored in 9 s" | real | nothing (illustration) |
| changelog-023 | v2.2 | New / Better / Fixed list | Snapshots kept 14 days; 40% faster start with cached layers; fix links to the "14 Nov incident" on /status | sample | Needs snapshots, cached dependency layers; the incident link points at sample status data |
| changelog-024 | v2.1 | Entry: Bring your own keys, then Auto / Fast / Deep | Tags Agents + Providers | sample | Own keys and self-hosted endpoint are real (/providers with base_url); Auto/Fast/Deep routing per task and per role is not |
| changelog-025 | v2.1 | Picture: "Reviewer runs on Auto/Fast/Deep" + providers | | real | nothing (illustration) |
| changelog-026 | v2.1 | New / Better list | Per-task spend caps that pause and ask; keys encrypted at rest | sample | Not built / not true: needs spend caps; keys are stored unencrypted in api_key_ciphertext |
| changelog-027 | v2.0 | Entry: Agents now work as a team (Major) | Bigger drop on the river | sample | Not true yet: one agent per run, team is labels. Needs role agents |
| changelog-028 | v2.0 | Picture: 4 agents with done / spinners / queued | | real | nothing (illustration) |
| changelog-029 | v2.0 | New / Better list | @mention any agent; edit the Planner's plan; parallel Coders | sample | Needs mention routing, plan edit, parallel coders |
| changelog-030 | v1.9 | Entry: Create a new branch from the composer | Tag GitHub | differs | Partly real: a new work branch from a base exists; "lives only inside the workspace until you open the PR" isn't, because the agent pushes |
| changelog-031 | v1.9 | Picture: branch picker with Create branch | | real | nothing (illustration) |
| changelog-032 | v1.9 | New / Fixed list | Branches from composer and API; 1,000+ branches load instantly | differs | Composer branch picker real (/integrations/github/branches); API part needs the /v1 API; 1,000+ branches needs paging in github_branches |
| changelog-033 | v1.8 | Entry: Tasks API (Preview), link to docs #api | | sample | Not built: needs /v1 API |
| changelog-034 | v1.8 | Picture: curl example | | real | nothing (illustration) |
| changelog-035 | v1.8 | New list | SSE events for messages/tests/status; personal and team API tokens | differs | SSE exists for runs (GET /agent/runs/{id}/sse); API tokens don't. Needs api_tokens + /v1 events |
| changelog-036 | v1.7 | Entry: The Tester tries to break things on purpose | Tags Agents + Testing | sample | Not built: needs tester role with repeated runs and flaky detection |
| changelog-037 | v1.7 | Picture: 200 run squares, 3 failures | "tests/login.test.ts × 200", "197 passed · 3 failed" | real (client only) | nothing |
| changelog-038 | v1.7 | Apply the fix / Show before | Toggles the squares green and the text to "200 passed · 0 failed"; button text swaps | real (client only) | nothing |
| changelog-039 | v1.7 | Auto-heal on view | 1.4s after 60% of the squares are visible, applies the fix once (not with reduced motion) | real (client only) | nothing |
| changelog-040 | v1.7 | New / Better list | Repeated runs, flaky detection; test output summarised in plain words in every review | sample | Not built |
| changelog-041 | Older | "Before August 2026" box with Open the docs link | Mentions a "docs archive" | differs | No docs archive exists; link goes to /docs. Needs either an archive section or different copy |
| changelog-042 | Subscribe | Copy | "Release notes, once a fortnight" | real | nothing |
| changelog-043 | Subscribe | Email field + validation | "Please enter a valid email address." and focus | real (client only) | nothing |
| changelog-044 | Subscribe | Subscribe submit | Shows "✓ You're on the list. The next notes arrive with 2.5." Nothing is sent | simulated | New POST /subscriptions/release-notes {email} (public, double opt-in) + table; release email job; one-click unsubscribe GET /unsubscribe/{token} |
| changelog-045 | Subscribe | "Next notes arrive with 2.5" | Fixed next version | sample | Should be computed (latest version + 1) or worded without a version |
| changelog-046 | Data | Releases content | 8 entries with id, version, date, area, tags, title, body, picture, New/Better/Fixed | sample | Releases should be one content file written when real releases ship (and later an RSS feed); today's entries describe features that don't exist |
| changelog-047 | Page | Fade-in, reduced motion | | real (client only) | nothing |
| changelog-048 | Page | Responsive | Timeline goes single column; river stays scrollable | real (client only) | nothing |
| changelog-049 | Footer | Shared footer | Columns and copyright | real | nothing |
| changelog-050 | Footer | "Screen map" link | screens.html | missing | Design index only; decide whether it ships |
| changelog-051 | Footer | "All systems working" | Fixed text | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |

## Server work this page needs
- Release-notes subscription: POST /subscriptions/release-notes (double opt-in), unsubscribe link, email service, a send job when a release is published.
- Real release content kept in one file (version, date, area, notes), with the pill, counts and "next" computed from it.
- The features the entries announce: reviewer line comments + blocking + comments on the GitHub PR; phone app with actionable push; run resume and snapshots; Auto/Fast/Deep routing per role; spend caps; keys encrypted on write; role agents, @mentions, plan edit, parallel coders; /v1 API + API tokens; tester repeated runs; branch list paging.
- GET /status/summary for the footer.

## Counts
real: 12 · real (client only): 16 · sample: 17 · simulated: 1 · missing: 1 · differs: 4 · total: 51
