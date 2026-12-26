# Emails (emails.html → /emails)

A mail-client style gallery of the nine emails the product sends (Task: ready for review, a question from an agent; Team: invitation, weekly summary; Billing: 80% budget alert, receipt; Account: verification code, new sign-in, account deleted), each viewable at desktop or phone width, in a light or dark mail client, as HTML or plain text. The special moment is that the emails act like the product: answering the Coder's question from the email ("Sent: “Move to version 16”. The Coder picked it up 2 seconds later and resumed from checkpoint 3"), the budget meter filling to 80% with a dotted projection to 27 December, and the deleted-account countdown ticking. For each email the table also has a "Real send" line: the real event that sends it, who gets it, and what sends it. The server sends no email today; the templates exist as React components in web/src/emails.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| emails-001 | Gallery | Header | Brand link to the app, "Emails · 9", "Open the app" link | real (client only) | design-only page |
| emails-002 | Gallery | Width switch | Desktop / Phone (narrow canvas) | real (client only) | design-only control |
| emails-003 | Gallery | Mail client switch | Light client / Dark client (dark-mode rendering of the email) | real (client only) | emails must keep solid colours for dark clients |
| emails-004 | Gallery | Format switch | HTML / Plain text; switching clears running moments and re-renders | real (client only) | every send must include the plain-text part |
| emails-005 | Gallery | Theme toggle | Page light/dark saved in lc-theme | real (client only) | nothing |
| emails-006 | Gallery | Search emails | Filters by subject, preview text and group; "/" focuses it, Escape blurs; "No emails match “q” · Try a word from a subject, like receipt or review." | real (client only) | nothing |
| emails-007 | Gallery | Grouped list | Tasks, Team, Billing, Account headings with counts; each item: icon, subject, time, preview; unread dot until opened | real (client only) | nothing |
| emails-008 | Gallery | Keyboard | ArrowDown/j and ArrowUp/k move through the list, wrapping | real (client only) | nothing |
| emails-009 | Gallery | Deep link | #invite, #verify, #review (default), #ask, #weekly, #budget, #receipt, #device, #deleted | real (client only) | nothing |
| emails-010 | Gallery | Phone reading view | On narrow screens opening an item shows the reader with an "Emails" back button; a hash opens straight into it | real (client only) | nothing |
| emails-011 | Gallery | List note | "Every email is one column, 600 px wide, with solid colours behind every gradient…" | real | nothing |
| emails-012 | Reader | Header | Subject, sender "lovecode notifications@lovecode.example", "to <name <address>>", time and relative time | real | the From address is EMAIL_FROM on the server (a domain verified in Resend) |
| emails-013 | Reader | Meta line | "Preview text: “…”" and "About N KB of HTML · one column · no images needed" or "Plain-text part, sent with every email" | real (client only) | nothing |
| emails-014 | Reader | Plain-text footer | "Email settings: https://app.<domain>/settings/notifications" | real | `/settings?section=notifications` must exist |
| emails-015 | All emails | Shared footer | Why you got it, Email settings, "Unsubscribe from these", "Sent from a private cloud for your team's code" | real | nothing (every notice links Email settings and a signed per-category unsubscribe; List-Unsubscribe and List-Unsubscribe-Post one-click headers; the link turns that event's email off in Settings) |
| emails-016 | All emails | Logo with workspace tag | lovecode mark, workspace name tag (hidden on account emails) | real | nothing |
| emails-017 | Invite | Subject and preview | "Meera Iyer invited you to Kirana Labs" · "Join the Payments group. 48 people and a team of agents are already working in billing-api and kirana-app." | real | nothing |
| emails-018 | Invite | Body | "INVITATION" hero, avatar stack (+43), role and group, repos, what members can do, safety line | real | nothing |
| emails-019 | Invite | Join Kirana Labs button | → /invite/$token | real | token from invites table (`GET /invites/{token}` for the page, `POST /invites/{token}/accept`) |
| emails-020 | Invite | Expiry and sign-in note | "This invitation is for rohan@kirana.example and expires on 1 January. Kirana Labs signs in with Okta…" | real | the sign-in note for single sign-on workspaces |
| emails-021 | Invite | Not you? Ignore it | Footer link | real | nothing |
| emails-022 | Invite | Real send | When an Owner/Admin invites someone (members page or invite step of onboarding), to the invitee | real | nothing |
| emails-023 | Verify | Subject and preview | "Your code is 482 913" · "Enter it on the sign-up page to verify your email. It works for 10 minutes." | real | nothing |
| emails-024 | Verify | Code boxes | Six digit boxes with aria-label | real | nothing |
| emails-025 | Verify | Copy code | Copies to the clipboard; label "Copied" with check for 1.8s | real (client only) | in real mail a copy button can't run script; keep the code selectable |
| emails-026 | Verify | Verify with one click | Link to /verify | missing | signed one-click link `GET /auth/verify?token=` that marks the email verified |
| emails-027 | Verify | Real send | After POST /auth/signup with email and password (and on "resend code" on /verify), to that address | real | nothing |
| emails-028 | Review | Subject, preview, hero | "Ready for review: Add refund webhooks" · repo and branch kicker | real | nothing (conversation title, repo and work branch) |
| emails-029 | Review | Relay | Planned · Wrote · Tested · Reviewed ✓ with P C T R tags | real | nothing (the agents that took part, from the task's team state) |
| emails-030 | Review | Summary and files | What changed in plain words; 3 files with +/−; "+11 more files +312 −48" | real | nothing (the run's summary; the three biggest files and the rest counted, from the stored diffstat) |
| emails-031 | Review | Tests and reviewer note | "46 tests pass. The Reviewer left one note…" | real | nothing (the last checks' pass count and the Reviewer's first attention note) |
| emails-032 | Review | Buttons | Review the changes (→ /review/$id), Open the task (→ /chat/$id) | real | absolute links with the real ids |
| emails-033 | Review | Real send | When a repository task's run completes with changes and no PR yet ("Ready for review"), to the person who started it, if their notification setting allows | real | nothing (task moves to ready for review → notify_queue → email to the starter, if Settings allows; again only after 10 minutes) |
| emails-034 | Ask | Subject, preview, header | "The Coder has a question about Upgrade to React 19"; "Coder · Upgrade to React 19 · dukaan-web"; "One decision and I can keep going" | real | nothing (the agent's question, its role and the task) |
| emails-035 | Ask | Question block | Quoted question | real | nothing (run_questions) |
| emails-036 | Ask | Answer links (special moment) | 1 Yes, move to version 16 (recommended) · 2 Keep 13 and patch the three tests · 3 Let me look at the task first (→ app); clicking 1 or 2 shows "Sent: “…”. The Coder picked it up 2 seconds later and resumed from checkpoint 3. You'll get one more email when it's ready for review." | real | differs a little: each answer is a signed one-time link that opens a one-tap confirm page (so mail scanners can't answer), then the agent resumes; links last a week |
| emails-037 | Ask | Reply by email | "Or reply to this email in your own words. Your reply goes straight into the task thread…"; plain text: "Answer by replying with a number" | missing | reply by email needs inbound mail (Resend inbound or SES) on a domain with MX records: the user's step; the sent email says to open the task instead |
| emails-038 | Ask | Real send | When an agent pauses with a question and the task's owner isn't watching it, to the task starter | real | nothing (sent two minutes after the question unless it was answered or opened in the inbox) |
| emails-039 | Weekly | Subject, preview, hero | "Kirana Labs this week: 64 pull requests merged" · "WEEK OF 14 DECEMBER · A good week." | real | nothing |
| emails-040 | Weekly | Stats | 64 merged · 38 min median to pull request · 2,310 h of 12,000 used | real | the hour allowance shows once hour budgets exist (w4); until then 'used this month' |
| emails-041 | Weekly | Per-day bars | Mon 11 … Sun 1, with labels | real | nothing (merged per weekday) |
| emails-042 | Weekly | Per-group rows | Payments 21, Storefront 17, Platform 12, Mobile, Data and Security 14 | real | nothing (merged per group, top four) |
| emails-043 | Weekly | Thanks and waiting lines | "Thank you, Meera Iyer. She reviewed 18 pull requests this week…" · "3 tasks are waiting on a reviewer, the oldest for 2 days." | real | nothing (who opened the most pull requests from review; no pronoun is guessed) |
| emails-044 | Weekly | Buttons | See the full week (→ /analytics), Review waiting tasks (→ /inbox) | real | nothing |
| emails-045 | Weekly | Real send | Every Monday 08:00 in the workspace time zone, to Owners (and anyone who opts in) | real | nothing (Monday 08:00 in the creator's time zone, once per week per workspace, to owners and admins and anyone who opted in) |
| emails-046 | Budget | Subject, preview, body | "Payments has used 80% of its December hours" · "2,496 of 3,120 hours… Nothing stops yet" | real | nothing (`notify::budget_alert` with the group's hours and cap) |
| emails-047 | Budget | Meter (special moment) | Fills to 80% after 250ms with "Today · 80%" pin and dotted projection to 100% on 27 Dec | real | nothing (filled meter and the month's pace to 100%) |
| emails-048 | Budget | Detail rows | Top repository billing-api · 1,210 h; Most hours Nightly test runs · 410 h; If it reaches 100% New tasks wait for an admin | real | 'Most hours' by automation needs automation hours metering; top repository is real |
| emails-049 | Budget | Options line and buttons | Raise the share, move hours, or extra hours at $0.25; Adjust the budget / See usage (→ /admin/billing) | differs | extra hours at a price are left out while payments are BLOCKED |
| emails-050 | Budget | Real send | Once at 80% and once at 100% of a group's monthly hours, to Owners | real | nothing on this side: hour metering (w4) calls `notify::budget_alert` after each run; it sends once at 80% and once at 100% a month |
| emails-051 | Receipt | Subject, preview, amount | "Receipt for November · $1,973.00" · Invoice LC-2026-1107 · paid 1 December 2026 | real (client only) | template built on the server (`notices::receipt`, `GET /emails/preview/receipt`); data waits on a payment provider (BLOCKED) |
| emails-052 | Receipt | Line items | Team plan 48 × $40 = $1,920.00; Extra hours 212 × $0.25 = $53.00; Tax $0.00; Total | real (client only) | as emails-051 |
| emails-053 | Receipt | Payment box | Visa ending 4242; billed to Kirana Labs · billing@kirana.example; period 1–30 November 2026 | real (client only) | as emails-051 |
| emails-054 | Receipt | Buttons and yearly note | Download the PDF, All invoices (→ /admin/billing); "Switching to yearly billing would make each seat $32 a month." | sample | invoice PDF (BLOCKED with payments) |
| emails-055 | Receipt | Real send | When a monthly invoice is paid, to the workspace's billing contacts | missing | BLOCKED: needs the payment provider the user hasn't chosen (its invoice.paid webhook and PDF) |
| emails-056 | Device | Subject, preview, body | "New sign-in from Chrome on Windows" · "Near Pune, India, today at 07:58…" | real | nothing |
| emails-057 | Device | Details | Map dot, Device, Where, When, Signed in with "Okta · Kirana Labs"; "The location comes from the network and is approximate." | real | no place lookup: the email shows the network address instead of a city |
| emails-058 | Device | This wasn't me | → settings security | real | nothing (a sealed one-click link, good for a week, asks once and signs that session out) |
| emails-059 | Device | Yes, it was me | Shows "Thanks for checking. Nothing else to do, and we won't ask about this device again." | real | nothing (a sealed link, asked once, marks the device trusted: trusted_devices and auth_sessions.trusted; no more emails for it) |
| emails-060 | Device | Real send | On a sign-in from a device/browser not seen before for that user (cannot be turned off) | real | OAuth callbacks too once they go through the same sign-in path (password and every method that issues a session already does) |
| emails-061 | Deleted | Subject, preview, body | "Your account is deleted" · "Your personal tasks and keys are gone. You can still restore everything until 24 January." | real | nothing (POST /account/delete sends `notices::deleted` with the restore day and link) |
| emails-062 | Deleted | Deleted now / Still yours | Two boxes listing what's gone and what stays | real | must match what deletion really does |
| emails-063 | Deleted | Countdown (special moment) | "29d 07h 20m 00s left to restore" ticking each second in the gallery; a sent email says "30 days" | real | the sent email says 30 days; the gallery's ticking countdown stays a gallery moment |
| emails-064 | Deleted | Restore my account | → /login | differs (opens /account/restore/{token}, a signed link good until the deletion day, which restores the account; the purge job deletes it after) | nothing |
| emails-065 | Deleted | Reply line | "We'd love to know why you left. Just reply. A person reads every answer." | missing | Reply-To a monitored inbox |
| emails-066 | Deleted | Real send | When the user deletes their account in settings; last email to that address | real | nothing (POST /account/delete schedules the deletion in 30 days and sends it; the purge job deletes the account after) |
| emails-067 | Plain text | Each email's text part | Plain-text versions with real https://app.<domain>/… links (invite token, one-click verify, review id, analytics, admin billing invoice, settings security, restore) | real | nothing |
| emails-068 | Sending | Rendering the templates | Templates are React components (web/src/emails) meant for renderToStaticMarkup | real | nothing (ported to server templates in server/src/email/templates.rs) |
| emails-069 | Sending | Delivery service | — | real | a sending domain verified in Resend (SPF, DKIM) and RESEND_API_KEY, EMAIL_FROM, RESEND_WEBHOOK_SECRET on the server |

## Server work this page needs
- Email service: Amazon SES (or another provider) + lettre in the Rust server; verified domain (SPF/DKIM/DMARC); bounces and complaints; email_log; outbound queue/job with retries
- Template pipeline: render web/src/emails components to HTML + plain text with placeholders at build time
- notification_prefs (per category) + signed one-click unsubscribe (List-Unsubscribe headers); `/settings?section=notifications`
- Invites: invites table, `POST /workspaces/{id}/invites`, `GET /invites/{token}`, `POST /invites/{token}/accept`
- Email verification on signup: codes, `POST /auth/verify`, `POST /auth/verify/resend`, one-click `GET /auth/verify?token=`, users.email_verified_at
- Ready-for-review notification from the runner; agent questions by email with signed answer links and inbound reply handling (`POST /webhooks/inbound-email`)
- Weekly summary job (Mondays 08:00 workspace time) from analytics data
- Hours metering with group budgets and 80%/100% alerts
- BLOCKED receipts until a payment provider is chosen
- New-device detection (auth_sessions + user agent + IP geolocation), revoke/trust links
- Account deletion with 30-day restore (`DELETE /me`, `POST /auth/restore`, purge job)

## Counts
real: 47 · real (client only): 15 · sample: 1 · simulated: 0 · missing: 4 · differs: 2 · total: 69
