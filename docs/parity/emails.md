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
| emails-012 | Reader | Header | Subject, sender "lovecode notifications@lovecode.example", "to <name <address>>", time and relative time | sample | real From address on the sending domain |
| emails-013 | Reader | Meta line | "Preview text: “…”" and "About N KB of HTML · one column · no images needed" or "Plain-text part, sent with every email" | real (client only) | nothing |
| emails-014 | Reader | Plain-text footer | "Email settings: https://app.<domain>/settings/notifications" | real | `/settings?section=notifications` must exist |
| emails-015 | All emails | Shared footer | Why you got it, Email settings, "Unsubscribe from these", "Sent from a private cloud for your team's code" | sample | per-category unsubscribe: notification_prefs table, signed one-click unsubscribe link (List-Unsubscribe + List-Unsubscribe-Post headers) |
| emails-016 | All emails | Logo with workspace tag | lovecode mark, workspace name tag (hidden on account emails) | real | nothing |
| emails-017 | Invite | Subject and preview | "Meera Iyer invited you to Kirana Labs" · "Join the Payments group. 48 people and a team of agents are already working in billing-api and kirana-app." | sample | invite data: inviter, workspace, group, member count, group repos |
| emails-018 | Invite | Body | "INVITATION" hero, avatar stack (+43), role and group, repos, what members can do, safety line | sample | same |
| emails-019 | Invite | Join Kirana Labs button | → /invite/$token | real | token from invites table (`GET /invites/{token}` for the page, `POST /invites/{token}/accept`) |
| emails-020 | Invite | Expiry and sign-in note | "This invitation is for rohan@kirana.example and expires on 1 January. Kirana Labs signs in with Okta…" | sample | invites.expires_at; workspace SSO method |
| emails-021 | Invite | Not you? Ignore it | Footer link | real | nothing |
| emails-022 | Invite | Real send | When an Owner/Admin invites someone (members page or invite step of onboarding), to the invitee | missing | `POST /workspaces/{id}/invites` (invites table: email, role, group, token, expires_at, invited_by) → email service |
| emails-023 | Verify | Subject and preview | "Your code is 482 913" · "Enter it on the sign-up page to verify your email. It works for 10 minutes." | sample | generated code |
| emails-024 | Verify | Code boxes | Six digit boxes with aria-label | sample | 6-digit code, hashed in email_verifications (user_id, code_hash, expires_at, attempts) |
| emails-025 | Verify | Copy code | Copies to the clipboard; label "Copied" with check for 1.8s | real (client only) | in real mail a copy button can't run script; keep the code selectable |
| emails-026 | Verify | Verify with one click | Link to /verify | missing | signed one-click link `GET /auth/verify?token=` that marks the email verified |
| emails-027 | Verify | Real send | After POST /auth/signup with email and password (and on "resend code" on /verify), to that address | missing | server signup today creates the user without verifying: add `POST /auth/verify` {code}, `POST /auth/verify/resend` (rate limited), users.email_verified_at → email service |
| emails-028 | Review | Subject, preview, hero | "Ready for review: Add refund webhooks" · repo and branch kicker | sample | conversation title, repo, work_branch (exist) |
| emails-029 | Review | Relay | Planned · Wrote · Tested · Reviewed ✓ with P C T R tags | sample | per-agent steps from a real multi-agent run |
| emails-030 | Review | Summary and files | What changed in plain words; 3 files with +/−; "+11 more files +312 −48" | sample | run summary + `GET /agent/conversations/{id}/changes` (exists) |
| emails-031 | Review | Tests and reviewer note | "46 tests pass. The Reviewer left one note…" | sample | test results and Reviewer notes from the run |
| emails-032 | Review | Buttons | Review the changes (→ /review/$id), Open the task (→ /chat/$id) | real | absolute links with the real ids |
| emails-033 | Review | Real send | When a repository task's run completes with changes and no PR yet ("Ready for review"), to the person who started it, if their notification setting allows | missing | run-completed hook in agent/runner.rs → notification job → email service; notification_prefs |
| emails-034 | Ask | Subject, preview, header | "The Coder has a question about Upgrade to React 19"; "Coder · Upgrade to React 19 · dukaan-web"; "One decision and I can keep going" | sample | agent question event |
| emails-035 | Ask | Question block | Quoted question | sample | question text from the run (pending_confirmations exists for in-app confirmations) |
| emails-036 | Ask | Answer links (special moment) | 1 Yes, move to version 16 (recommended) · 2 Keep 13 and patch the three tests · 3 Let me look at the task first (→ app); clicking 1 or 2 shows "Sent: “…”. The Coder picked it up 2 seconds later and resumed from checkpoint 3. You'll get one more email when it's ready for review." | simulated | signed answer links `GET /answers/{token}?choice=n` that post the answer to the thread and resume the run (POST /agent/conversations/{id}/confirm exists) and show a confirmation page |
| emails-037 | Ask | Reply by email | "Or reply to this email in your own words. Your reply goes straight into the task thread…"; plain text: "Answer by replying with a number" | missing | per-task Reply-To address (reply+<token>@) and inbound mail handling (e.g. SES inbound → `POST /webhooks/inbound-email`) that posts the reply as the user |
| emails-038 | Ask | Real send | When an agent pauses with a question and the task's owner isn't watching it, to the task starter | missing | question/pause event from the runner + "not seen in app for N minutes" check → email service |
| emails-039 | Weekly | Subject, preview, hero | "Kirana Labs this week: 64 pull requests merged" · "WEEK OF 14 DECEMBER · A good week." | sample | weekly aggregates |
| emails-040 | Weekly | Stats | 64 merged · 38 min median to pull request · 2,310 h of 12,000 used | sample | PRs merged (GitHub), task→PR time, workspace hours |
| emails-041 | Weekly | Per-day bars | Mon 11 … Sun 1, with labels | sample | merged per day |
| emails-042 | Weekly | Per-group rows | Payments 21, Storefront 17, Platform 12, Mobile, Data and Security 14 | sample | merged per group |
| emails-043 | Weekly | Thanks and waiting lines | "Thank you, Meera Iyer. She reviewed 18 pull requests this week…" · "3 tasks are waiting on a reviewer, the oldest for 2 days." | sample | top reviewer, waiting reviews (the pronoun must come from the person's profile, not be guessed) |
| emails-044 | Weekly | Buttons | See the full week (→ /analytics), Review waiting tasks (→ /inbox) | real | nothing |
| emails-045 | Weekly | Real send | Every Monday 08:00 in the workspace time zone, to Owners (and anyone who opts in) | missing | scheduled job (jobs table) computing analytics → email service |
| emails-046 | Budget | Subject, preview, body | "Payments has used 80% of its December hours" · "2,496 of 3,120 hours… Nothing stops yet" | sample | group hour budgets + metering |
| emails-047 | Budget | Meter (special moment) | Fills to 80% after 250ms with "Today · 80%" pin and dotted projection to 100% on 27 Dec | simulated | projection from the month's burn rate |
| emails-048 | Budget | Detail rows | Top repository billing-api · 1,210 h; Most hours Nightly test runs · 410 h; If it reaches 100% New tasks wait for an admin | sample | hours by repo and by automation/task |
| emails-049 | Budget | Options line and buttons | Raise the share, move hours, or extra hours at $0.25; Adjust the budget / See usage (→ /admin/billing) | sample | billing settings |
| emails-050 | Budget | Real send | Once at 80% and once at 100% of a group's monthly hours, to Owners | missing | metering threshold check after each run → email service (dedupe per group per month) |
| emails-051 | Receipt | Subject, preview, amount | "Receipt for November · $1,973.00" · Invoice LC-2026-1107 · paid 1 December 2026 | sample | invoice data |
| emails-052 | Receipt | Line items | Team plan 48 × $40 = $1,920.00; Extra hours 212 × $0.25 = $53.00; Tax $0.00; Total | sample | invoice lines |
| emails-053 | Receipt | Payment box | Visa ending 4242; billed to Kirana Labs · billing@kirana.example; period 1–30 November 2026 | sample | payment method, billing contacts |
| emails-054 | Receipt | Buttons and yearly note | Download the PDF, All invoices (→ /admin/billing); "Switching to yearly billing would make each seat $32 a month." | sample | invoice PDF |
| emails-055 | Receipt | Real send | When a monthly invoice is paid, to the workspace's billing contacts | missing | BLOCKED: needs the payment provider the user hasn't chosen (its invoice.paid webhook and PDF) |
| emails-056 | Device | Subject, preview, body | "New sign-in from Chrome on Windows" · "Near Pune, India, today at 07:58…" | sample | device and place of the new session |
| emails-057 | Device | Details | Map dot, Device, Where, When, Signed in with "Okta · Kirana Labs"; "The location comes from the network and is approximate." | sample | auth_sessions + user agent parsing + IP geolocation (e.g. MaxMind GeoLite2) + sign-in method |
| emails-058 | Device | This wasn't me | → settings security | missing | `POST /auth/sessions/{id}/revoke` from a signed link, then settings |
| emails-059 | Device | Yes, it was me | Shows "Thanks for checking. Nothing else to do, and we won't ask about this device again." | simulated | signed link marking the device trusted (auth_sessions.trusted) |
| emails-060 | Device | Real send | On a sign-in from a device/browser not seen before for that user (cannot be turned off) | missing | device fingerprint on `POST /auth/login` and OAuth callbacks → email service |
| emails-061 | Deleted | Subject, preview, body | "Your account is deleted" · "Your personal tasks and keys are gone. You can still restore everything until 24 January." | sample | deletion record |
| emails-062 | Deleted | Deleted now / Still yours | Two boxes listing what's gone and what stays | real | must match what deletion really does |
| emails-063 | Deleted | Countdown (special moment) | "29d 07h 20m 00s left to restore" ticking each second in the gallery; a sent email says "30 days" | simulated | deleted_at + 30 days |
| emails-064 | Deleted | Restore my account | → /login | missing | `POST /auth/restore` within 30 days; purge job after |
| emails-065 | Deleted | Reply line | "We'd love to know why you left. Just reply. A person reads every answer." | missing | Reply-To a monitored inbox |
| emails-066 | Deleted | Real send | When the user deletes their account in settings; last email to that address | missing | `DELETE /me` (soft delete, sealed backup 30 days) → email service; purge job |
| emails-067 | Plain text | Each email's text part | Plain-text versions with real https://app.<domain>/… links (invite token, one-click verify, review id, analytics, admin billing invoice, settings security, restore) | sample | text parts exist (web/src/emails *Text); links must use real tokens and ids |
| emails-068 | Sending | Rendering the templates | Templates are React components (web/src/emails) meant for renderToStaticMarkup | missing | build step that renders each template to HTML + text with placeholders the Rust server fills, or a small render service |
| emails-069 | Sending | Delivery service | — | missing | an email service, e.g. Amazon SES (the user already uses AWS) via SMTP with the lettre crate; verified sending domain (SPF, DKIM, DMARC); bounce/complaint handling; email_log table |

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
real: 8 · real (client only): 12 · sample: 29 · simulated: 4 · missing: 16 · differs: 0 · total: 69
