# Careers (careers.html → /careers)

Recruiting page: how the team works, benefits, open roles and the application form. The special moment is "A typical week, in your own time zone": a live week calendar with a "now" line at the visitor's current local time, showing that agent tasks run overnight while people rest.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| careers-001 | Header | Site header | Logo, six-link menu with current page, Log in, Start building | real | nothing |
| careers-002 | Header (phone) | Burger menu | Toggles the mobile drawer, aria-expanded | real (client only) | nothing |
| careers-003 | Hero | Open roles count pill | "Careers · 6 open roles", count from the roles list | real (client only) | Counts whatever careers-030 returns |
| careers-004 | Hero | Headline and lead | "Do the work only people can do." and lead paragraph | real | nothing |
| careers-005 | Hero | "See open roles" button | Jumps to #roles | real (client only) | nothing |
| careers-006 | Hero | "How hiring works" button | Jumps to #apply | real (client only) | nothing |
| careers-007 | Hero | At a glance aside | Remote, 4 steps, Paid work samples | real | nothing |
| careers-008 | Week | Week calendar grid | Seven rows Mon–Sun, each with people blocks (focus, together, off) and agent task bars, night shading, 00–24 axis | real (client only) | nothing (illustrative schedule) |
| careers-009 | Week | Block labels | Label shown only on blocks ≥1.6 h or "off" blocks | real (client only) | nothing |
| careers-010 | Week | Block hover tooltip | title "Focus, 10:00–12:30" on each block | real (client only) | nothing |
| careers-011 | Week | Today's row | Today's day label highlighted, from the visitor's clock | real (client only) | nothing |
| careers-012 | Week | Now line | Vertical line at the visitor's local time on today's row; re-placed on resize | real (client only) | nothing |
| careers-013 | Week | Now pill text | "Thu 14:20 · people at work · 2 tasks running" worked out from the schedule and the current hour | real (client only) | nothing |
| careers-014 | Week | Legend | Focus, Together, Agent tasks, Night swatches | real | nothing |
| careers-015 | Week | Three captions | Overnight tasks, no-meeting Wednesdays, weekends off | real | nothing |
| careers-016 | Week | Accessible description | role=img with a sentence describing the week | real | nothing |
| careers-017 | How we work | Four habit cards | Write it down, ship small, everyone works with agents, own it end to end; fade in on scroll | real (client only) | nothing |
| careers-018 | How we work | Card art | Mini proposal doc, three mini PRs with +/− counts, crew row, "Shipped to everyone" pager | real (client only) | nothing (illustration) |
| careers-019 | Benefits | Sticky intro | "Looked after, wherever you live" stays in view while groups scroll (desktop) | real (client only) | nothing |
| careers-020 | Benefits | Four benefit groups | Health and rest, Pay, Growth, Together, 16 items, each fades in | sample (benefits are not company policy yet) | BLOCKED: needs the user's real benefits package before launch |
| careers-021 | Roles | Team filter chips | All, Engineering, Design, Security, Go-to-market with counts; aria-pressed | real (client only) | nothing |
| careers-022 | Roles | Filtering | Hides roles not on the chosen team | real (client only) | nothing |
| careers-023 | Roles | Empty filter state | "No open roles on this team right now." when a filter matches nothing | real (client only) | nothing |
| careers-024 | Roles | Role rows | Expandable details: title, team · type, team tag, location/time-zone window, plus icon | sample (six invented roles) | careers-030 |
| careers-025 | Roles | Role body | About the role, What you'll do, What you'll bring, Nice to have | sample | careers-030 |
| careers-026 | Roles | Role side facts | Team, Location, Type, Salary ("band shared before first interview"), Process | sample | careers-030 |
| careers-027 | Roles | "Apply for this role" | Picks the role in the form, scrolls to the form (smooth unless reduced motion), focuses name after 0.5 s | real (client only) | nothing |
| careers-028 | Roles | Deep link | Opening /careers#role-<id> opens that role | real (client only) | nothing |
| careers-029 | Roles | General application note | "Don't see your role? Send a general application below." | real | nothing |
| careers-030 | Roles | Source of roles | Roles list rendered from data | sample (hard-coded in careers.data.ts) | BLOCKED: the user's real openings. Then either a static roles file edited by the team, or new GET /careers/roles from a roles table (id, title, team, location, type, about, do[], bring[], nice[], open) |
| careers-031 | Apply | Four hiring steps | Numbered steps: note, intro call, paid work sample, meet the team | real | nothing |
| careers-032 | Apply | Name field | Required; error "Please tell us your name." under 2 characters | real (client only) | nothing |
| careers-033 | Apply | Email field | Error "Enter an email address like name@example.com." | real (client only) | nothing |
| careers-034 | Apply | Role select | Every role plus "General application"; error "Choose a role, or a general application." | real (client only) | nothing |
| careers-035 | Apply | Link to your work | Optional; must start with http(s) and point to a page | real (client only) | nothing |
| careers-036 | Apply | Note textarea | Max 1200; at least 40 characters with "(N more characters)" | real (client only) | nothing |
| careers-037 | Apply | Character counter | "0 / 1200" updates live | real (client only) | nothing |
| careers-038 | Apply | Errors clear on input | Each field's error clears as you type in it | real (client only) | nothing |
| careers-039 | Apply | Focus first error | On submit, the first field with an error gets focus; aria-invalid and aria-describedby set | real (client only) | nothing |
| careers-040 | Apply | Privacy fine print | Data used only to consider you, deleted after 12 months; link to privacy | real | nothing |
| careers-041 | Apply | Send application | Submits the application | simulated (validates and shows success; nothing is sent or stored) | New POST /careers/applications (name, email, role, link, note) into a job_applications table, email to the hiring inbox (email provider), rate limit + spam check |
| careers-042 | Apply | Success card | "Thanks, <first name>. It's with us." with the chosen role; "a person will reply within five working days"; focus moves to it | simulated (shown without anything sent) | careers-041; reply promise needs someone reading the hiring inbox |
| careers-043 | Apply | Send another | Resets the form and counter, focuses name | real (client only) | nothing |
| careers-044 | Apply | 12-month deletion promise | "delete it after 12 months unless you ask us to keep it" | missing | Daily job deleting job_applications older than 12 months unless flagged keep |
| careers-045 | Footer | Link columns | Four columns incl. "Screen map" | differs (no "Screen map" link) | Add /screens link or drop from design |
| careers-046 | Footer | Status pill | "All systems working" | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |
| careers-047 | Layout | Responsive | ≤900 px hero, perks, apply and role body stack; aside becomes a row; captions stack | real (client only) | nothing |
| careers-048 | Layout | Reduced motion | No animations; scroll jump is instant | real (client only) | nothing |
| careers-049 | Meta | Title and description | "Careers · lovecode" | real | nothing |

## Server work this page needs
- POST /careers/applications + job_applications table + email to hiring inbox + 12-month deletion job
- Real roles (static file or GET /careers/roles + roles table) once the user has real openings
- Real benefits copy (business input)
- GET /status for the footer pill
- An email delivery provider (shared with contact, security, forgot, verify)

## Counts
real: 11 · real (client only): 29 · sample: 5 · simulated: 2 · missing: 1 · differs: 1 · total: 49
