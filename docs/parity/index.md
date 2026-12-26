# Home (index.html → /)

The front door of lovecode. It has to sell the idea "your engineering team, in the cloud" in one look. The special moment is the hero: a large dark app window over a painted sunrise, where four agents (planner, coder, tester, reviewer) talk to each other live in a team feed while a progress line fills and the running task's clock ticks. Below it come the stack row, four feature rows with product mock-ups, and a closing band.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| index-001 | Header | Logo | Gradient mark and the product name (from one NAME constant), links to / | real | nothing |
| index-002 | Header | Main menu links | Product, Enterprise, Pricing, Customers, Docs, Blog | real | nothing |
| index-003 | Header | Current page mark | The link for the page you are on gets aria-current | real (client only) | nothing |
| index-004 | Header | Log in | Ghost pill button to the log-in page | real | nothing (uses POST /auth/login on that page) |
| index-005 | Header | Start building | Dark pill button to sign-up | real | nothing (uses POST /auth/signup on that page) |
| index-006 | Header | Transparent header over the hero | Header sits absolutely on top of the painted hero, ghost button is glassy | real (client only) | nothing |
| index-007 | Header | Narrow screens | Below 900px the menu hides; below 680px Log in hides too. The home design has no burger | differs | Built header adds a burger and a drop-down menu on every page (the other designs have it, the home design does not). Decide which; no server work |
| index-008 | Routing | Signed-in visitor | Design always shows the home page | differs | Built route redirects anyone with a token to /chat. Keep or drop by decision; no server work |
| index-009 | Hero | Announcement pill | "Agents now work as a team on one task", blue dot, arrow; jumps to #features | real (client only) | nothing |
| index-010 | Hero | Headline and sub copy | "Your engineering team, in the cloud" + sub line | real | nothing |
| index-011 | Hero | Start building button | Goes to sign-up | real | nothing |
| index-012 | Hero | See it work link | Scrolls to #features, arrow slides on hover | real (client only) | nothing |
| index-013 | Hero | Painted sunrise and grain | Layered radial gradients, dot grain masked out, white fade at the bottom | real (client only) | nothing |
| index-014 | Hero window | Rise-in animation | Window rises and scales in on load | real (client only) | nothing |
| index-015 | Hero window | Title bar | Traffic dots, crumb "kirana-app / Add UPI payments at checkout", branch chip "⑂ main" | real | nothing (illustration content) |
| index-016 | Hero window | "4 agents working" live chip | Green pulsing dot | real (client only) | nothing (illustration) |
| index-017 | Hero window | Progress line | Gradient line under the bar fills one step per team message, empties when the script restarts | real (client only) | nothing |
| index-018 | Hero window | Sidebar: New task | "＋ New task" row | real | nothing (illustration) |
| index-019 | Hero window | Sidebar: Running group | 3 running tasks with coloured spinners and times | real | nothing (illustration data in home.data.ts) |
| index-020 | Hero window | Running task clock | The selected task's minutes start at 12 and go up by one every 9 seconds | real (client only) | nothing |
| index-021 | Hero window | Sidebar: Ready for review group | 3 finished tasks with green ticks | real | nothing (illustration) |
| index-022 | Hero window | Your message bubble | The UPI request on the right | real | nothing (illustration) |
| index-023 | Hero window | Plan list | 2 done steps and 1 spinning step ("Running the full test suite") | real | nothing (illustration) |
| index-024 | Hero window | "Worked for 12m 40s ›" | Collapsed work line | real | nothing (illustration) |
| index-025 | Hero window | Agent answer with inline code | Reply text with `UPI` code span | real | nothing (illustration) |
| index-026 | Hero window | Diff card | "Edited 9 files +412 −88", Review button, 2 file rows, "+7 more" | real | nothing (illustration) |
| index-027 | Hero window | Composer | Placeholder "Ask for a change, @mention an agent…", chips repo / branch / "Team · 4 agents", send | real | nothing (illustration, not a real input) |
| index-028 | Hero window | Team feed: script | 9 scripted messages from @planner, @coder, @tester, @reviewer with avatar colours | real (client only) | nothing |
| index-029 | Hero window | Team feed: typing dots | 700ms after a message, the next agent shows three bouncing dots, replaced by its message at 2.1s | real (client only) | nothing |
| index-030 | Hero window | Team feed: timestamps | Each post shows the visitor's current time HH:MM | real (client only) | nothing |
| index-031 | Hero window | Team feed: 7-post cap | Oldest posts drop off beyond 7 | real (client only) | nothing |
| index-032 | Hero window | Team feed: loop | After the last line, 3.2s pause, feed and progress clear, script starts again | real (client only) | nothing |
| index-033 | Hero window | Team feed "Live" chip | Pulsing dot in the Team panel header | real (client only) | nothing |
| index-034 | Hero window | Reduced motion | With reduced motion, the first 6 posts show at once and nothing animates | real (client only) | nothing |
| index-035 | Hero window | Responsive | Under 1060px the team panel hides; under 680px the sidebar and crumb hide, window 560px tall | real (client only) | nothing |
| index-036 | Hero window | Screen reader label | role=img with a sentence describing the window | real | nothing |
| index-037 | Stack row | "Works with the stack you already ship" | 8 language names | real | nothing |
| index-038 | Features | Section heading | "The best way to build with agents" (#features anchor) | real | nothing |
| index-039 | Features | Row 1 copy | "Built for real engineering work" | real | nothing |
| index-040 | Features | Row 1 mock | Flaky login task card: request, "Worked for 8m", answer, floating diff card (4 files, +96 −31, Review) | real | nothing (illustration) |
| index-041 | Features | Row 2 copy | "A team of agents, not a single bot" | differs | Copy promises separate planner / coder / tester / reviewer agents; today the team is labels on one agent run. Needs real role agents in the runner (child runs per role, parent_run_id already exists in runs) |
| index-042 | Features | Row 2 mock | 4 agent cards with done / working (pulsing amber) / queued states | real | nothing (illustration) |
| index-043 | Features | Row 3 copy | "Keeps going when you close the laptop": each task in its own cloud workspace | differs | Runs do continue server-side, but a server restart marks running runs failed (recovery.rs) instead of resuming. Needs run resume from run_events after restart |
| index-044 | Features | Row 3 phone mock | Phone with a notification that drops in and out every 4s, task list with spinners and ticks | real (client only) | nothing (illustration). The promise of phone notifications needs push (see mobile pages) |
| index-045 | Features | Row 4 copy | "Review with confidence": summary, test results, reviewer comments | differs | Reviewer comments and test results are not produced as data today. Needs run output: summary, checks, review notes stored per run |
| index-046 | Features | Row 4 code mock | PaymentMethods.tsx diff lines with added/removed colours and a reviewer comment between lines | real | nothing (illustration) |
| index-047 | Features | Responsive | Under 900px rows stack, flipped rows put copy first, paint padding shrinks; phone scales to .9 under 680px | real (client only) | nothing |
| index-048 | Close band | Headline with product name | "Start building with lovecode" | real | nothing |
| index-049 | Close band | Start building button | Design href is "#"; built goes to /signup | real | nothing |
| index-050 | Footer | Logo and tag line | "Your engineering team, in the cloud." | real | nothing |
| index-051 | Footer | Product column | Overview, Pricing, Enterprise, Changelog, Download | real | nothing |
| index-052 | Footer | Resources column | Docs, Blog, Customers, Status (other designs' shared footer also has "Screen map") | differs | Built footer has no "Screen map" (screens.html, the design index). Decide whether it ships; no server work |
| index-053 | Footer | Company column | About, Careers, Contact, Security | real | nothing |
| index-054 | Footer | Legal column | Terms, Privacy, Cookies, Data processing, Acceptable use | real | nothing |
| index-055 | Footer | Copyright | "© 2026 lovecode" | real | nothing |
| index-056 | Footer | "All systems working" status link | Green dot and fixed text, links to /status | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |
| index-057 | Footer | Responsive | Footer columns become 2 under 900px | real (client only) | nothing |
| index-058 | Page | Name in one place | NAME constant drives every name on the page | real | nothing |
| index-059 | Page | Focus ring | Blue focus-visible outline on links and buttons | real (client only) | nothing |
| index-060 | Page | Reduced motion | All animations and transitions off | real (client only) | nothing |
| index-061 | Page | Title and description | "lovecode: your engineering team in the cloud" | real | nothing |

## Server work this page needs
- Public status summary: new GET /status/summary (no auth) from /readyz and component checks, for the footer dot.
- Real role agents (planner, coders, tester, reviewer) as separate child runs, so the "team" copy is true (runs.parent_run_id exists).
- Resume runs after a server restart instead of marking them failed (agent/recovery.rs).
- Per-run review output: plain summary, check results and reviewer notes stored with the run.

## Counts
real: 33 · real (client only): 22 · sample: 0 · simulated: 0 · missing: 0 · differs: 6 · total: 61
