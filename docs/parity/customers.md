# Customers (customers.html → /customers)

Shows what different kinds of teams hand to the agents and what they get back, honestly labelled as illustrative examples (no fake testimonials). The special moment is "One Tuesday": pick a team and a two-lane timeline plays its day from 09:00 to 18:00 — a playhead sweeps across while people's meetings and focus blocks sit in the top lane and coloured task bars (plan / code / test / review segments) appear in the agent lane; the strip scrolls sideways to follow the playhead on small screens, and selecting any task bar shows its timings and outcome. Then four written stories, patterns, and a "tell us your story" band. Everything is page content and client-side animation; nothing needs the server except the shared footer status.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| customers-001 | Header | Shared site header with current-page mark | Logo, menu (Customers marked), Log in, Start building | real | nothing |
| customers-002 | Header | Phone burger menu | Drop-down menu | real (client only) | nothing |
| customers-003 | Page head | Pill "Example stories", headline, lead | "What teams hand off, and what they get back" | real | nothing |
| customers-004 | Page head | Honesty note | Info icon + "These are illustrative examples, not customer testimonials…" | real | nothing |
| customers-005 | Tuesday | Section heading and lead | "A day, seen from two lanes" | real | nothing |
| customers-006 | Tuesday | Team tabs | Product team / Platform team / Freelancer / Open source; click redraws the day | real (client only) | nothing |
| customers-007 | Tuesday | Arrow-key tabs | Left/right arrows move focus and selection, wrapping; roving tabindex | real (client only) | nothing |
| customers-008 | Tuesday | Timeline header | Team title ("Example product team · 6 people") and repositories line | real | nothing (illustrative content) |
| customers-009 | Tuesday | Hour ruler | 09:00 to 18:00 | real (client only) | nothing |
| customers-010 | Tuesday | People lane | Blocks for stand-up, meetings, focus time (dashed), reviews; positioned by time; staggered 60ms entrance; title tooltip with the block name | real (client only) | nothing |
| customers-011 | Tuesday | Agents lane | One task bar per row (28px apart), width = total minutes, split into plan/code/test/review coloured segments; staggered 90ms entrance; lane height grows with the number of tasks | real (client only) | nothing |
| customers-012 | Tuesday | Late tasks | Tasks starting after ~62% of the day anchor from the right so the label stays inside | real (client only) | nothing |
| customers-013 | Tuesday | Task bar label and screen-reader name | "Title, at HH:MM" | real (client only) | nothing |
| customers-014 | Tuesday | Select a task | Click a bar: it gets "on", the detail line shows start time, title, "Plan Xm · Code Xm · Test Xm · Review Xm · N min in all" and the outcome with a tick; the first task is selected on draw | real (client only) | nothing |
| customers-015 | Tuesday | Playhead | Sweeps 09:00 → 17:45 over 6s with a time label; at reduced motion it sits at 17:30 | real (client only) | nothing |
| customers-016 | Tuesday | Follow scroll | When the timeline is wider than the screen, the strip scrolls to keep the playhead centred; "Swipe to look around" hint | real (client only) | nothing |
| customers-017 | Tuesday | Replay on view | Plays once more when 40% of the timeline first scrolls into view | real (client only) | nothing |
| customers-018 | Tuesday | Redraw on resize | 200ms after resizing, the current team is redrawn to fit | real (client only) | nothing |
| customers-019 | Tuesday | Legend | Plan, Code, Test, Review, Meetings, Focus time | real | nothing |
| customers-020 | Tuesday | Day summary | 3 figures per team (e.g. 6 tasks handed off, 5 PRs by 17:00, ~1 h of review) | real | nothing (illustrative content) |
| customers-021 | Tuesday | Example data for 4 teams | People blocks, tasks with minutes per stage, titles, outcomes | real | nothing (illustrative content, labelled "Example figures for an illustrative team") |
| customers-022 | Stories | Section heading | "How each team set it up" | real | nothing |
| customers-023 | Stories | Product team story (#product-team) | Label, headline, kicker, Before, How they work now (3 bullets), What changed (~4, 16 min, 0) | real | nothing (illustrative content) |
| customers-024 | Stories | Product team side panel | Plan, repositories, typical tasks, mode "Auto for most tasks, Deep for payments" | real | nothing (content; "Auto/Deep" mode names need the composer modes, see product checklist) |
| customers-025 | Stories | Product team mini task list | 1 spinning, 3 done with +/− | real | nothing (illustration) |
| customers-026 | Stories | Platform team story (#platform-team) | Flipped layout; 1 day, 40, 2 | real | nothing (illustrative content) |
| customers-027 | Stories | Platform team side panel and mini list | Enterprise + SSO, 40 services, second-approval policy; 2 passed + 2 running | real | nothing (illustration) |
| customers-028 | Stories | Freelancer story (#freelancer) | Morning, 3, Free | real | nothing (illustrative content) |
| customers-029 | Stories | Freelancer side panel and mini list | Pro yearly, one repo per client; 2 ready + "Tester is asking a question · needs you" | real | nothing (illustration) |
| customers-030 | Stories | Open source story (#open-source) | Flipped; ~60%, Weeks → days, Free | real | nothing (illustrative content) |
| customers-031 | Stories | Open source side panel and mini list | Pro via open source programme, instruction "Always write the failing test first"; reproduced / fixed / can't reproduce (grey dot) | real | nothing (illustration) |
| customers-032 | Stories | Anchors | Each story has an id (#product-team, #platform-team, #freelancer, #open-source) for deep links | real (client only) | nothing |
| customers-033 | Patterns | 4 numbered patterns | Small tasks first, instructions once, review like a colleague, run in parallel | real | nothing |
| customers-034 | Your story | "Using it on your team?" band | Copy + Tell us your story button to /contact | real | nothing (contact form is its own checklist) |
| customers-035 | Close | Headline, lead, Start building, See how it works | To /signup and /product | real | nothing |
| customers-036 | Page | Fade-in on scroll | .reveal | real (client only) | nothing |
| customers-037 | Page | Reduced motion | No entrance delays, playhead parked, no scroll follow | real (client only) | nothing |
| customers-038 | Page | Responsive | Stories stack, side panel under copy, timeline scrolls sideways | real (client only) | nothing |
| customers-039 | Footer | Shared footer | Columns and copyright | real | nothing |
| customers-040 | Footer | "Screen map" link | screens.html | missing | Design index only; decide whether it ships |
| customers-041 | Footer | "All systems working" | Fixed text | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |
| customers-042 | Data | Real stories later | Page promises real stories only with written permission | real | nothing now; when real stories exist they become content files like the blog posts |

## Server work this page needs
- GET /status/summary for the footer dot (shared with every public page).
- Nothing else: the page is content and client-side animation by design.

## Counts
real: 24 · real (client only): 17 · sample: 0 · simulated: 0 · missing: 1 · differs: 0 · total: 42
