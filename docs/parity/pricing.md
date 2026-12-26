# Pricing (pricing.html → /pricing)

Shows the four plans and makes the price feel fair: "pay for the team, not the tokens", because model usage runs on the customer's own keys. The special moment is the estimator: drag people, tasks per week and task length, and a week of coloured squares (one per task, Monday to Friday) fills or empties while the suggested plan, its monthly cost and an hours meter update, with a plain sentence explaining why. A monthly/yearly switch with a sliding knob counts every price up or down. Below: the full comparison table (one plan at a time on phones) and FAQ. Prices are page content; none of the plan limits are enforced and there is no billing on the server today.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| pricing-001 | Header | Shared site header with current-page mark | Logo, menu, Log in, Start building | real | nothing |
| pricing-002 | Header | Phone burger menu | Drop-down menu | real (client only) | nothing |
| pricing-003 | Page head | Pill, headline, lead | "Pay for the team, not the tokens" | real | nothing |
| pricing-004 | Billing switch | Monthly / Yearly buttons | Yearly is on by default; "Save up to 20%" tag on Yearly | real (client only) | nothing |
| pricing-005 | Billing switch | Sliding knob | Knob slides to the pressed button and resizes to its width; re-placed on window resize and after web fonts load | real (client only) | nothing |
| pricing-006 | Billing switch | Price count animation | Pro and Team amounts count from the old to the new number in 450ms with ease-out; instant with reduced motion | real (client only) | nothing |
| pricing-007 | Billing switch | Billed lines follow | "Billed monthly" ↔ "$240 billed yearly" / "$384 per member, billed yearly"; comparison table headers and estimator follow too | real (client only) | nothing |
| pricing-008 | Plans | Free card | $0 forever, no card, Start for free, team row P C (T R greyed), 5 limits | real | nothing (content) |
| pricing-009 | Plans | Free: Start for free | To sign-up | real | nothing |
| pricing-010 | Plans | Pro card | "Most popular" tag, $24 monthly / $20 yearly, Start with Pro, full team row, 5 limits | real | nothing (content) |
| pricing-011 | Plans | Pro: Start with Pro | To sign-up | differs | Goes to plain sign-up; nothing records that Pro was chosen and there is no checkout. Needs /signup?plan=pro carried into a checkout after sign-up (see pricing-052) |
| pricing-012 | Plans | Team card | $40 monthly / $32 yearly per member, Start a 14-day trial, 5 limits | real | nothing (content) |
| pricing-013 | Plans | Team: Start a 14-day trial | To sign-up | real | nothing (to /workspace/new?plan=trial, which picks the trial: plan 'trial', trial_ends_at 14 days out, no card; sign-in first when signed out) |
| pricing-014 | Plans | Enterprise card | Custom, annual agreement, Talk to sales, 5 extras | real | nothing (content) |
| pricing-015 | Plans | Enterprise: Talk to sales | To /contact | real | nothing (contact form is its own checklist) |
| pricing-016 | Plans | Team rows of agent letters | Shows which agents each plan includes | real | nothing (plans.rs: Free's team is the Planner and Coder, and the Coder runs the checks and pushes; Pro and up get the Tester and Reviewer) |
| pricing-017 | Plans | Plan limits (parallel tasks 1/3/6, workspace hours 20/150/250 pooled, history 7/30/90 days, phone and Mac apps) | Listed per plan | differs | Enforced when a task starts (plans.rs, GET /plans): tasks at once 1 / 3 / 6 per member (more wait in line), Free's 20 hours then new tasks wait for the 1st, Team's pooled 250 per member, a trial's 10 members; an ended trial counts as Free. Left: history isn't deleted after 7/30/90 days (a retention job would delete every Free workspace's older tasks while no one can move to Pro, since payments are BLOCKED); phone and Mac apps don't exist |
| pricing-018 | Plans | Responsive | 4 columns → 2 under 1100px → 1 under 680px | real (client only) | nothing |
| pricing-019 | Plans | Own keys note | "Every plan runs on your own model keys … no markup" | real | nothing (true: /providers stores the user's keys) |
| pricing-020 | Estimator | Heading and lead | "Picture a week of your team" | real | nothing |
| pricing-021 | Estimator | People slider | 1–60, default 6, live number | real (client only) | nothing |
| pricing-022 | Estimator | Tasks per person slider | 1–30, default 10 | real (client only) | nothing |
| pricing-023 | Estimator | Task length slider | 5–60 min in steps of 5, default 15, shows "15 min" | real (client only) | nothing |
| pricing-024 | Estimator | Model usage note | "Model usage isn't included here" | real | nothing |
| pricing-025 | Estimator | Week of squares | Mon–Fri columns, one coloured square per task (4 colours), added/removed one by one; above 30 per day (24 on phones) each square stands for several tasks | real (client only) | nothing |
| pricing-026 | Estimator | Week caption | "N tasks a week · each square is K tasks" | real (client only) | nothing |
| pricing-027 | Estimator | Hours formula | hours = people × tasks × 4.33 × minutes / 60, rounded | real (client only) | nothing |
| pricing-028 | Estimator | Suggested plan rule: Enterprise | 50+ people → Enterprise, cost "Custom", label "annual agreement", sentence about SSO, audit, region | real (client only) | nothing |
| pricing-029 | Estimator | Suggested plan rule: Free | 1 person, ≤20 hours, ≤3 tasks → Free, $0, 20 h included | real (client only) | nothing |
| pricing-030 | Estimator | Suggested plan rule: Pro | 1 person otherwise → Pro, price + extra hours × $0.30, sentence names the extra hours or "room to grow" | real (client only) | nothing |
| pricing-031 | Estimator | Suggested plan rule: Team | 2–49 people → Team, price × people + extra × $0.25, pooled hours sentence | real (client only) | nothing |
| pricing-032 | Estimator | Cost and label | "$1,234" in en-US; "per month, billed yearly" when yearly and cost > 0, else "per month" | real (client only) | nothing |
| pricing-033 | Estimator | Hours meter | Bar width = used / included (min 2%), turns "over" colour above the included hours; Enterprise fixed 60% with "sized to your agreement"; "N h used / N h included" | real (client only) | nothing |
| pricing-034 | Estimator | Live region | Result panel is aria-live | real (client only) | nothing |
| pricing-035 | Compare | Plan tabs (phones) | Free / Pro (default) / Team / Enterprise; under 900px only the chosen plan's column shows | real (client only) | nothing |
| pricing-036 | Compare | Header prices follow billing | "$24 a month" ↔ "$20 a month, yearly"; "$40 per member" ↔ "$32 per member, yearly" | real (client only) | nothing |
| pricing-037 | Compare | Agents and tasks group | Agents per task, parallel tasks, Auto/Fast/Deep modes, phone steering | differs | Content is fine; Auto/Fast/Deep naming and phone app don't exist yet (reasoning_effort exists). Needs the modes in the composer and the phone app |
| pricing-038 | Compare | Workspaces group | Hours, extra-hour prices, keeps running, history kept | differs | See pricing-017, pricing-060 |
| pricing-039 | Compare | GitHub group | GitHub App with selected repos, new branch per task, shared repos and instructions, group access | differs | App and branch per task are real; shared repos/instructions and group access need organizations (see enterprise checklist) |
| pricing-040 | Compare | Models group | Own keys, own compatible endpoint (Pro+), approved providers only (Team+) | differs | Own keys and base_url endpoint are real for everyone (no plan gate); approved-only needs org policy |
| pricing-041 | Compare | Admin and security group | Roles, policies, SSO/SCIM, audit 30 days in app vs streaming, data residency | missing | Needs organizations, roles, SSO, SCIM, audit, regions (see enterprise checklist) |
| pricing-042 | Compare | Support group | Help channel per plan, uptime terms, urgent response | real | nothing to build; BLOCKED: uptime and 1-hour response are contract/support-rota terms |
| pricing-043 | Compare | Included / not included marks | Green tick with label "Included", dash with "Not included" | real | nothing |
| pricing-044 | FAQ | "Ask us" link | To /contact | real | nothing |
| pricing-045 | FAQ | Expand / collapse questions | 8 details elements, first open, + icon rotates | real (client only) | nothing |
| pricing-046 | FAQ | Workspace hour answer | Counted by the minute, once per task, idle time while waiting for you not counted | missing | Needs workspace-hour metering that pauses while a run waits for the user (pricing-060) |
| pricing-047 | FAQ | Running out of hours answer | Extra hours $0.30 / $0.25, monthly cap in Settings, emails at 80% and 100%, Free waits for next month | missing | Needs overage billing, a spend cap setting, usage emails (email service), Free-plan queue |
| pricing-048 | FAQ | Change plans or cancel answer | Any time from Settings, prorated upgrades, keep plan to end of period then Free | missing | Needs billing provider subscriptions with proration and cancel-at-period-end |
| pricing-049 | FAQ | Team trial answer | 14 days, up to 10 members, no card, then choose or move to Free | real | nothing (14-day trial_ends_at, no card, invites past 10 members refused, an ended trial runs on Free's limits) |
| pricing-050 | FAQ | Do you train on our code answer | Links to privacy and security | real | nothing (content; true: no training pipeline) |
| pricing-051 | FAQ | Discounts answer | Open source, students, nonprofits apply via contact | real | nothing beyond the contact form; manual approval |
| pricing-052 | FAQ | How can we pay answer | Cards on every plan, invoice for yearly Team and Enterprise, USD, tax at checkout | missing | BLOCKED: needs a payment company the user hasn't chosen (Stripe or similar) for cards, invoices and tax |
| pricing-053 | Close | Headline, lead, Start building, Enterprise | To /signup and /enterprise | real | nothing |
| pricing-054 | Page | Fade-in on scroll | .reveal | real (client only) | nothing |
| pricing-055 | Page | Responsive | Estimator and FAQ stack under 900px | real (client only) | nothing |
| pricing-056 | Footer | Shared footer | Columns, copyright | real | nothing |
| pricing-057 | Footer | "Screen map" link | screens.html | missing | Design index only; decide whether it ships |
| pricing-058 | Footer | "All systems working" | Fixed text | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |
| pricing-059 | Data | Prices themselves | $0 / $24 or $20 / $40 or $32 per member / Custom; extra $0.30 and $0.25 | sample | Sample prices (memory: Pro $24, Team $40/member). When billing exists, read from GET /billing/plans so the page and checkout never disagree |
| pricing-060 | Data | Workspace hours used | Implied by every plan limit and the estimator | real | nothing (workspace hours are the runs' time, counted by GET /me/usage and GET /workspaces/{id}/billing) |

## Server work this page needs
- Plans and limits: plans table (price monthly/yearly, parallel, hours, history days, agents), GET /billing/plans.
- Plan enforcement in POST /agent/runs (parallel tasks, agents included), retention job per plan's history days.
- Workspace-hour metering: usage_meter written by the runner, paused while waiting for the user; GET /billing/usage; cap setting; 80%/100% usage emails.
- Subscriptions with trials (Team 14 days, 10 members, no card), proration, cancel at period end, overage hours.
- BLOCKED: payment company for cards, invoices and tax (not chosen yet).
- Sign-up carrying the chosen plan into checkout.
- Organizations / roles / SSO / SCIM / audit / regions for the Team and Enterprise rows (shared with enterprise).
- GET /status/summary for the footer.

## Counts
real: 23 · real (client only): 24 · sample: 1 · simulated: 0 · missing: 6 · differs: 6 · total: 60
