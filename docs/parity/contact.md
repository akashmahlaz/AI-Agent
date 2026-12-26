# Contact (contact.html → /contact)

One form with three paths (Sales, Support, Press) that routes a message to the right people. The special moment is the live routing slip: as you type, your name and email fill the "from" end, the chosen team fills the "to" end, a four-part meter shows how ready the message is, and on send the slip turns into a delivered receipt with a reference number and a reply timeline.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| contact-001 | Header | Site header | Logo, menu, Log in, Start building | real | nothing |
| contact-002 | Header (phone) | Burger menu | Mobile drawer toggle | real (client only) | nothing |
| contact-003 | Hero | Pill, headline, lead | "Talk to a person." | real | nothing |
| contact-004 | Paths | Three path cards | Sales, Support, Press as a radiogroup; each with icon, description, first-reply time | real (client only) | nothing |
| contact-005 | Paths | Pick a path | Click sets aria-checked, roving tabindex, shows that path's fields | real (client only) | nothing |
| contact-006 | Paths | Arrow keys | Up/Left and Down/Right cycle paths and move focus | real (client only) | nothing |
| contact-007 | Paths | URL hash | Picking a path writes #sales / #support / #press with replaceState; opening /contact#support starts on Support | real (client only) | nothing |
| contact-008 | Paths | Switching after sending | Picking a path while the receipt shows starts a fresh message | real (client only) | nothing |
| contact-009 | Paths | Switching clears errors | Errors and aria-invalid are cleared on path change | real (client only) | nothing |
| contact-010 | Aside | Path advice | Text under the paths changes per path; Sales links pricing, Support links status and warns never to paste keys | real (client only) | nothing |
| contact-011 | Slip | From end | Avatar initial and name from the name field ("?" / "You" when empty), email or "your email" | real (client only) | nothing |
| contact-012 | Slip | To end | Team name, "Replies in N", coloured avatar letter per path | real (client only) | nothing |
| contact-013 | Slip | Readiness meter | Four segments; counts required fields that are ready (email valid, message ≥20) | real (client only) | nothing |
| contact-014 | Slip | Meter label | "N of 4 ready" / "Ready to send"; "Read by a person, not a bot" | real (client only) | nothing |
| contact-015 | Slip | Delivered state | Slip label becomes "Delivered" after send | simulated (nothing is delivered) | contact-033 |
| contact-016 | Form | Name | Required, ≥2 characters | real (client only) | nothing |
| contact-017 | Form | Email label per path | "Work email" / "Email on your account" / "Email" | real (client only) | nothing |
| contact-018 | Form | Email check | Must look like name@example.com | real (client only) | nothing |
| contact-019 | Form | Personal email soft warning (Sales) | gmail/yahoo/outlook/hotmail/icloud/proton gets "A work email helps us find your team…"; a second send lets it through | real (client only) | nothing |
| contact-020 | Form (Sales) | Company | Required for Sales | real (client only) | nothing |
| contact-021 | Form (Sales) | Engineering team size | Select: 1–10, 11–50, 51–200, 201–1,000, more than 1,000 | real (client only) | nothing |
| contact-022 | Form (Support) | Topic | Required: task or agent, GitHub, model keys, billing, account and sign-in, security report | real (client only) | nothing |
| contact-023 | Form (Support) | Task link or ID | Optional; must be "T-48213" style or an http link | differs (real task ids are chat UUIDs at /chat/<uuid>; "T-" ids don't exist) | Either short task ids (new column conversations.short_id + lookup) or accept /chat/<uuid> links in the check |
| contact-024 | Form (Support) | Urgency | Blocking / Slowing me (default) / Question segmented radios | real (client only) | Stored with the message (contact-033) |
| contact-025 | Form (Support) | Security note | Shown only when topic is "Security report": disclosure policy link (/security#disclosure), leave out customer data | real (client only) | nothing |
| contact-026 | Form (Press) | Publication | Required for Press | real (client only) | nothing |
| contact-027 | Form (Press) | Deadline | Optional date; past dates rejected "That date has passed…" | real (client only) | nothing |
| contact-028 | Form | Message label per path | Changes with path | real (client only) | nothing |
| contact-029 | Form | Message | ≥20 characters with "(N more characters)"; max 2000; counter "0 / 2000" | real (client only) | nothing |
| contact-030 | Form | Secret guard | Text containing sk-, ghp_, github_pat_ or -----BEGIN is refused: "This looks like it contains a key or token…" | real (client only) | Same check on the server in contact-033 (client checks can be skipped) |
| contact-031 | Form | Focus first error | First invalid field focused; aria-invalid/aria-describedby set; errors clear while typing | real (client only) | nothing |
| contact-032 | Form | Send button label | "Send to sales" / "Send to support" / "Send to press" | real (client only) | nothing |
| contact-033 | Form | Send | Sends the message to the chosen team | simulated (no request; nothing stored or emailed) | New POST /contact/messages (path, name, email, company, size, topic, task, urgency, publication, deadline, message) into contact_messages; route by path (security topic → security inbox); email provider; rate limit + bot check |
| contact-034 | Receipt | Reference number | "S-48213"-style: prefix per path + random 5 digits | simulated (random in the browser, means nothing) | Reference issued and stored by contact-033 |
| contact-035 | Receipt | Title | "Thanks, <first name>. It's with the sales team." | real (client only) | nothing |
| contact-036 | Receipt | Timeline step 1 | "Received" with the time it was sent | simulated | Time from the server's created_at |
| contact-037 | Receipt | Timeline step 2 | "Read by a person" with the reply window per path | simulated | Staffed inbox; optional status tracking on contact_messages |
| contact-038 | Receipt | Timeline step 3 | "Reply to <email> by email" | simulated (no email will come) | Auto-acknowledgement email to the sender with the reference, plus a human reply from the inbox |
| contact-039 | Receipt | Copy of message | Shows the message as sent | real (client only) | nothing |
| contact-040 | Receipt | Focus | Receipt gets focus, role=status | real (client only) | nothing |
| contact-041 | Receipt | Write another message | Resets form, warning flag, counter, slip label; focuses name | real (client only) | nothing |
| contact-042 | Form | Privacy line | "We'll use your details only to answer this message" + privacy link | real | nothing |
| contact-043 | Before you write | Status card | "All systems working" live chip + link to status | sample (always "working") | GET /status |
| contact-044 | Before you write | Docs, Trust center, Careers cards | Links with one-line descriptions | real | nothing |
| contact-045 | Hours | Reply-time table | Sales, Support (Free/Pro), Support (Enterprise blocking, 1 h, all day), Security, Press | sample (no staffed support or on-call exists) | BLOCKED: staffing and an on-call rota are business decisions; plan tier lookup if Enterprise routing should be automatic |
| contact-046 | Footer | Link columns | Four columns incl. "Screen map" | differs (no "Screen map" link) | Add /screens link or drop |
| contact-047 | Footer | Status pill | "All systems working" | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |
| contact-048 | Layout | Responsive | ≤980 px layout and hours stack, cards 2×2; ≤680 px single column | real (client only) | nothing |
| contact-049 | Meta | Title | "Contact · lovecode" | real | nothing |

## Server work this page needs
- POST /contact/messages + contact_messages table (server-side validation incl. secret guard), reference numbers, routing per path/topic
- Email provider: team inbox delivery + acknowledgement to the sender
- Rate limiting / bot check on public forms
- Task short ids or accept chat links
- GET /status
- Business: staffed support hours and on-call, as the hours table promises

## Counts
real: 6 · real (client only): 33 · sample: 2 · simulated: 6 · missing: 0 · differs: 2 · total: 49
