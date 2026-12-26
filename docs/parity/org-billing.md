# Billing (org-billing.html → /admin/billing)

The company billing page for a Team workspace: the next invoice, seats, the pooled workspace hours (250 per seat) and the plan, then budgets that give each group a slice of the pool with a rule for what happens when it runs out, usage by group/person/repository, the extra-hours cap, payment method, invoices, and billing contacts with tax details. The special moment is "Budgets by group": press play (or drag the "Run to" slider, or pick a pace) and the rest of December runs forward; each group's lane fills, and when one reaches its budget the lane flashes and a story line says what happens to its next task (waits for an admin with an "Approve 300 h" button, pauses, or keeps going on shared hours), while the pool, extra hours and projected invoice update live.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| org-billing-001 | Shell | Workspace switcher button | Shows workspace mark, name "Kirana Labs" and plan "Team"; opens the workspace menu | real | nothing (shared sidebar: GET /workspaces with each one's plan and member count) |
| org-billing-002 | Shell | Workspace menu | Kirana Labs (Team · 48 members, checked) and Personal (Pro · just you); arrow keys move, Esc closes and refocuses the button, outside click closes | real | nothing (shared sidebar: GET /workspaces with each one's plan and member count) |
| org-billing-003 | Shell | Switch to Personal | Ticks Personal, renames the button, toasts "Switching to your personal workspace", opens the app after 0.9 s | real | nothing (shared sidebar: POST /workspaces/{id}/switch, then the page reads the new workspace) |
| org-billing-004 | Shell | Create a workspace / Admin console / Your settings | Menu links to onboarding, the admin overview and settings | real (client only) | nothing |
| org-billing-005 | Shell | New task (⌘K) and Search tasks | Opens a new task; opens the command palette | real (client only) | nothing |
| org-billing-006 | Shell | Team nav | Inbox (badge 3), Board, Automations, Analytics | real | nothing (shared sidebar: unread count from GET /inbox/count, kept current by the live channel) |
| org-billing-007 | Shell | Sidebar task list | Running / Ready for review / Earlier with repo, agents, +/− lines, merged icon, age | real | nothing (uses /agent/conversations and runs) |
| org-billing-008 | Shell | User row | "Akashdeep · Owner · Kirana Labs" | real | nothing (shared sidebar: name from /auth/me; role and workspace from GET /workspaces) |
| org-billing-009 | Shell | Theme switch | Light/dark, remembered in localStorage `lc-theme` | real (client only) | nothing |
| org-billing-010 | Shell | Phone drawer | Menu button opens the sidebar; close button and Esc close it | real (client only) | nothing |
| org-billing-011 | Shell | Top bar title | "Admin console" with shield and breadcrumb "Kirana Labs · Billing" | real | nothing (admin shell: the workspace name from GET /workspaces) |
| org-billing-012 | Shell | Admin tabs | 14 tabs with this one current and Members showing 48; on phones the bar scrolls to the current tab | real | nothing (admin shell: member count from the workspace) |
| org-billing-013 | Shell | Owners and admins only | The console is for owners and admins | real | nothing (the admin shell sends anyone else to /chat; the admin endpoints answer 403) |
| org-billing-014 | Top bar | How pricing works | Button linking to the pricing page | real (client only) | nothing |
| org-billing-015 | Header | Plan line | "Team plan · 48 seats at $40 a member each month · renews January 1. Each seat brings 250 workspace hours…"; new workspace "Team plan · 1 seat at $40 a month…" | real | nothing (seats, price and renewal date from GET /workspaces/{id}/billing) |
| org-billing-016 | Alert | Payment failed | "The Visa ending in 4242 was declined for the December 1 invoice ($1,993). We'll try again on December 27. Tasks keep running until January 3." | simulated | BLOCKED: needs a payment provider account (e.g. Stripe Billing) the user hasn't chosen; then invoice.payment_failed webhook → billing status + grace period |
| org-billing-017 | Alert | Update card | Spinner "Charging", banner goes, invoice shows Paid, toast "Paid $1,993 with the new card. Thanks." | simulated | BLOCKED: payment provider's hosted card form + retry charge |
| org-billing-018 | Tiles | Next invoice | "Next invoice · January 1 · $1,920" with "48 seats × $40 $1,920 · Extra hours so far $0" | real | nothing (upcoming total: seats × price + extra hours so far) |
| org-billing-019 | Tiles | Seats | "48 members" with one dot per seat and 3 hollow dots for invites; "+3 invited · billed only when they join"; links to Members; new workspace "Just you. Invite your team from Members." | real | nothing (active seats and pending invites) |
| org-billing-020 | Tiles | Workspace hours | "8,254 of 12,000" with a meter that grows in, projection segment and "On pace for 10,310 by Dec 31" (", past the pool"); accessible label | real | nothing (run time this month against seats × 250 h; pace from the day of month) |
| org-billing-021 | Tiles | Plan | "Team monthly · $40 a member a month. Switch to yearly and pay $32." | real | nothing for reading the plan; switching interval is BLOCKED with payments |
| org-billing-022 | Yearly | Switch to yearly dialog | "48 seats × $32 × 12 months $18,432", struck "$23,040", "You save $4,608 a year"; "Starts January 1, charged to the Visa ending in 4242…" | sample | BLOCKED: switching to yearly needs payments connected |
| org-billing-023 | Yearly | Switch on January 1 | Plan tile becomes "Team yearly from Jan 1", note "$32 a member a month, billed $18,432 on January 1" with "Keep monthly"; toast "Switching to yearly on January 1. You save $4,608." | simulated | BLOCKED: switching to yearly needs payments connected |
| org-billing-024 | Yearly | Keep monthly | Undoes the pending switch | simulated | BLOCKED: switching to yearly needs payments connected |
| org-billing-025 | Budgets | Lanes | One lane per group with colour dot, name, lead and an Edit link | real | nothing (GET /workspaces/{id}/billing budgets; group_budgets table) |
| org-billing-026 | Budgets | Lane track | Used (solid), still to come at this pace (striped), past the budget (warn stripes), alert marker at the highest alert under 100%, budget marker labelled "2,600 h", stop marker when stopped | real | nothing (track drawn from real used, budget and grants) |
| org-billing-027 | Budgets | Lane numbers | "2,410 h of 2,600 · 93%" | real | nothing |
| org-billing-028 | Budgets | Lane status | "Reaches it Dec 29 · asks an admin", "Stays under · N h spare", "Waiting for an admin" + Approve 300 h, "New tasks paused", "Drawing on the shared hours" | real (client only) | Projection math over real usage |
| org-billing-029 | Budgets | Play / Pause | Runs Dec 25 → 31 in about 5 s; pressing again pauses; at the end pressing restarts from today | real (client only) | nothing |
| org-billing-030 | Budgets | Run to slider | Dec 25–31 in quarter days, output "Dec 27"; dragging stops play | real (client only) | nothing |
| org-billing-031 | Budgets | Pace | Usual pace / Busy week (×1.6) / Launch rush (×2.4); resets approvals and story | real (client only) | nothing |
| org-billing-032 | Budgets | Legend | Used so far, Still to come, Past the budget, Budget | real | nothing |
| org-billing-033 | Budgets | Reaching a budget | Lane flashes; story: "Dec 29: Payments reaches 2,600 hours. Meera's next task waits in the admins' inbox for a yes. Running tasks finish." / pause: "…New tasks pause until January 1, and X gets an email saying why." / keep: "…keeps going on hours other groups haven't used. Nothing extra is billed while the pool lasts." | real (client only) | nothing (the projection); the real behaviour is the next line |
| org-billing-034 | Budgets | Budget rules for real | At the budget: ask an admin (new tasks wait in the inbox), keep going (draw on unused pool), pause new tasks until the 1st, with emails | real | nothing (run start checks the group budget: ask puts the task in the admins' inbox, keep draws on the pool, pause waits until the 1st) |
| org-billing-035 | Budgets | Approve 300 h | Adds 300 hours this month; story "You approved 300 more hours for X this month. Their waiting task starts now." | real | nothing (POST /workspaces/{id}/billing/budgets/{group}/grants when the group is at its budget today; the waiting task starts) |
| org-billing-036 | Budgets | Alerts for real | Alerts at 50/80/100% to the group lead, admins and #eng-budget in Slack | real | Slack alerts not built (email + inbox to the lead and admins at each threshold, once a month) |
| org-billing-037 | Budgets | Story line | Default "It's December 25. Press play…" (pace-aware); end summary "By December 31, X reach their budgets. The invoice grows by $N / stays at $1,920…" or "Every group stays under budget…" | real (client only) | nothing |
| org-billing-038 | Budgets | Workspace pool | "8,254 of 12,000 h · 3,746 hours left to share" / "The pool is used up" | real | nothing |
| org-billing-039 | Budgets | Extra hours | "N h · $N" (highlighted when above 0); "Billed only once the whole pool is used" / "$0.25 an hour past the pool" / "Cap of $500 reached. New tasks wait until Jan 1." | real (client only) | Cap and price from GET /admin/billing |
| org-billing-040 | Budgets | Projected invoice | "$1,920 · 48 seats, no extra hours" or "+ $N in extra hours" | real (client only) | Seats and price from GET /admin/billing |
| org-billing-041 | Budget dialog | Header | "Payments budget"; "Payments has used N hours this month. Meera Iyer leads it." | real | nothing |
| org-billing-042 | Budget dialog | Monthly budget | Hours input with "N% of the pool" and hint: below used "…The rule below applies right away.", over the pool "Budgets now add up to N hours, more than the M pooled. That's allowed. Hours past the pool bill at $0.25.", or "All budgets add up to N of M hours. K stay shared." | real (client only) | nothing |
| org-billing-043 | Budget dialog | Validation | Under 50: "Set at least 50 hours. To stop a group's tasks entirely, use Policies."; over twice the pool: "That's more than twice the whole pool. Use N hours or less." | real (client only) | Same checks server-side |
| org-billing-044 | Budget dialog | Alerts | 50% / 80% / 100% checkboxes; "Alerts go to the group lead, admins and #eng-budget in Slack." | real (client only) | Stored with the budget |
| org-billing-045 | Budget dialog | At the budget | Ask an admin / Keep going / Pause new tasks, each with its explanation | real (client only) | Stored with the budget |
| org-billing-046 | Budget dialog | Save budget | Closes, resets that group's approvals, lane flashes, toast "Payments: 2,600 hours a month, then asks an admin. Logged in the audit log" (link to audit ?type=ws) | real | nothing (PUT /workspaces/{id}/billing/budgets/{group} + audit billing.budget_set) |
| org-billing-047 | Usage | Header | "Hours used in December · 8,254 hours so far · each bar is one day · Dec 26 to 31 at today's pace" | real | nothing (GET /workspaces/{id}/billing/usage/daily) |
| org-billing-048 | Usage | Break down by | Group / Person (top 5 + "Everyone else (43)") / Repository | real | nothing (top six series by group, person or repository from runs) |
| org-billing-049 | Usage | Chart / Table | Segmented switch between views | real (client only) | nothing |
| org-billing-050 | Usage | Legend | Series colours plus "Projected" | real (client only) | nothing |
| org-billing-051 | Usage | Daily stacked bars | 31 bars; Dec 1–25 actual, 26–31 projected and faded; grid with values; "Today" label; today line | real | nothing |
| org-billing-052 | Usage | Hover tooltip | Highlights the day; "December 24 (· projected)" with hours per series and "Hours that day" | real | nothing |
| org-billing-053 | Usage | Table | Name, lead / group / used by, share bar, hours, share %, budget % or tasks | real | nothing (hours, share and task counts from the same endpoint) |
| org-billing-054 | Usage | Empty | "6 hours so far, all yours. Hours show up here day by day…"; switches hidden | real | nothing |
| org-billing-055 | Extra hours | Explanation | Pool then $0.25 an hour up to the monthly cap; past the cap new tasks wait until the 1st | real | Cap enforcement at run start |
| org-billing-056 | Extra hours | Monthly cap | Dollar input (step 50): "Up to 2,000 extra hours. We email owners at 50% and 100%."; 0: "No extra hours. Once the pool is used, new tasks wait until the 1st."; invalid: "Enter a dollar amount, or 0 to never pay for extra hours."; updates the chart and the run-forward | real (client only) | nothing until saved |
| org-billing-057 | Extra hours | Save the cap | On change: toast "Extra hours capped at $500 a month" | real | nothing (PUT /workspaces/{id}/billing/cap + audit; owners emailed at 50% and 100% of the cap) |
| org-billing-058 | Extra hours | Monthly chart | Bars Sep–Dec ($0, $0, $153 "612 extra hours during the Diwali sale", $0 so far) with a dashed "Cap $500" line and value labels; new workspace shows only December | real | nothing (extra hours by month from invoices and this month's run time) |
| org-billing-059 | Payment | Card | "Visa ending in 4242 · Expires 08/2028 · billed to Kirana Labs Private Limited"; failed state "Declined on Dec 1 · insufficient funds" | real | BLOCKED: a card needs payments connected; the live page says no card is on file and nothing is charged |
| org-billing-060 | Payment | Update | Toast "The card form from our payment provider opens here. Card numbers never touch our servers." | simulated | BLOCKED: payment provider's hosted card form |
| org-billing-061 | Payment | Bank transfer | "On a yearly plan we can send an invoice with 30 days to pay." with Talk to us (contact page) | real (client only) | Contact form (contact page's own line) |
| org-billing-062 | Invoices | Upcoming row | "Jan 1, 2027 · December 2026 · upcoming · Draft · 48 seats · extra hours if any · $1,920 · Estimate" | real | nothing |
| org-billing-063 | Invoices | Past rows | Date and period, number (INV-2026-0004…), seats and extra hours, amount, Paid (or "Retrying Dec 27" in the failed state), PDF button | real | nothing (invoices table, written on the 1st; shown as Not charged while payments aren't connected) |
| org-billing-064 | Invoices | PDF | Toast "INV-2026-0004.pdf is downloading" | simulated | PDF invoices not generated yet; the invoice is kept as a record (GET /workspaces/{id}/billing/invoices/{id}) |
| org-billing-065 | Invoices | Open an invoice | Row click or Enter opens the invoice: issued/period/"paid with the Visa ending in 4242", lines for seats × $40 (prorated from a date), extra hours × $0.25, "Integrated GST (reverse charge) $0", total; footer legal name and GSTIN | real | nothing (lines from the invoice record) |
| org-billing-066 | Invoices | Download PDF (dialog) | Toast "<number>.pdf is downloading" | simulated | PDF invoices not generated yet |
| org-billing-067 | Invoices | Empty | "No invoices yet. Your first invoice comes on January 1: $40 for your seat, plus any seats you add before then, prorated." | real | nothing |
| org-billing-068 | Contacts | Contact list | finance@kirana.example, akashdeep@kirana.example (Owner tag); remove buttons (disabled for the last one) | real | nothing (GET /workspaces/{id}/billing/details) |
| org-billing-069 | Contacts | Add a contact | Email + Add (Enter works): "Enter an email address like name@kirana.example.", "Already on the list.", "Up to 6 contacts. Use a shared address like finance@ for more people." | real (client only) | Same checks server-side |
| org-billing-070 | Contacts | They get invoices and alerts | "Invoices, receipts and payment problems go to everyone here. They don't need a seat." | missing | Email sending to billing contacts for invoices, receipts, payment failures and budget alerts |
| org-billing-071 | Tax | Legal name | Required: "Enter the name on your company registration." | real | nothing |
| org-billing-072 | Tax | Country | India / Singapore / Germany / United States / Kenya; changes the tax ID label and hint and clears it | real (client only) | nothing |
| org-billing-073 | Tax | Billing address | Required: "Enter the address that should appear on invoices." | real | nothing |
| org-billing-074 | Tax | Tax ID | GSTIN (15 characters, e.g. 29ABCDE1234F1Z5), Singapore GST number, German VAT ID, US EIN (optional), Kenya KRA PIN; uppercase; per-country format errors | real (client only) | Same validation server-side |
| org-billing-075 | Tax | Purchase order number | Optional; "Printed on invoices from the next one." | real | nothing (stored and copied onto each invoice record) |
| org-billing-076 | Tax | Save / Undo changes | Enabled only with changes ("Unsaved changes."); Undo restores; Save validates (focus first error), spinner "Saving", toast "Billing details saved. They appear on the January 1 invoice." | real | nothing (PUT /workspaces/{id}/billing/details, same per-country checks on the server) |
| org-billing-077 | Data | Sample billing | 48 seats, 8,254 h used, 6 group budgets, 4 invoices, 2 contacts, GSTIN | real | nothing (live state reads the workspace; sample stays for the other preview states) |
| org-billing-078 | States | Filled | Sample data | real | nothing |
| org-billing-079 | States | Loading | Skeleton tiles, lanes, chart and invoices; fills after 1.6 s | real | nothing (driven by the query state) |
| org-billing-080 | States | New workspace | 1 seat, 6 h used, $40 invoice, "No groups to budget yet" with Add groups (Members), usage empty, December only, no invoices | simulated | preview state; a new live workspace shows its own figures in Filled |
| org-billing-081 | States | Payment failed | Alert, declined card text, latest invoice "Retrying Dec 27" | simulated | Driven by the payment provider's status |
| org-billing-082 | Layout | Phones, dark mode, reduced motion | Tiles and columns stack, table columns drop; dark theme; play runs in one step with reduced motion; charts redraw on resize | real (client only) | nothing |

## Server work this page needs
- Payment provider (BLOCKED until the user chooses one, e.g. Stripe Billing): subscription per workspace, seats quantity, monthly/yearly interval with a schedule, hosted card form, invoices and PDFs, payment-failed webhooks and retries, grace period
- GET /admin/billing (plan, seats, price, renewal, cap, pending switch), POST /admin/billing/plan, DELETE /admin/billing/plan/pending
- Usage metering: hours per run from run durations, by user, group and repo; GET /admin/billing/usage and /usage/daily?by=; pool = seats × 250
- `group_budgets` table; GET/PUT /admin/billing/budgets, POST …/{group}/grants; budget check at run start (ask admin → inbox item / keep / pause), monthly reset, alert job (email + Slack)
- Extra hours: cap PUT /admin/billing/cap, $0.25/h billing past the pool, cap enforcement, history GET /admin/billing/extra-history, cap emails at 50%/100%
- Invoices: GET /admin/billing/invoices, /{id}, /{id}.pdf, GET /admin/billing/upcoming
- Billing details: GET/PUT /admin/billing/details (contacts ≤6, legal name, country, address, tax ID per-country validation, PO number); emails to billing contacts
- Audit events for every billing change
- Shared: workspace model, seats and invites count, role guard, groups

## Counts
real: 46 · real (client only): 25 · sample: 1 · simulated: 9 · missing: 1 · differs: 0 · total: 82
