# Accept an invite (invite.html → /invite/$token)

The page someone lands on from an invite email to a team workspace. On the left: who invited you (Meera Iyer, Admin), to which group (Payments), the invite's details and the sign-in buttons the workspace allows (Okta, and GitHub until a cut-off date). On the right, an access map of exactly what your agents will be able to reach: every repository in the workspace, the two Payments can use ticked, the rest locked, and for each one what agents can and can't do. The special moment is joining: the caption changes to "Adding you to Payments", the four agents light up one by one in their colours, and the page becomes "You're in, Neha." with a five-second countdown into the workspace. It also covers a failed company sign-in, an expired invite and being signed in with the wrong account.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| invite-001 | Access | No sign-in needed to see it | The page opens from the email link without signing in | real (route is public) | nothing |
| invite-002 | Access | Invite token | The token in the address picks the invite | real | nothing |
| invite-003 | Top bar | Logo | Mark and product name, links home | real | nothing |
| invite-004 | Top bar | Address pill | "Invite for neha.k@kirana.example"; after joining "Signed in as neha.k@kirana.example"; on the wrong account "Signed in as neha.kapoor@mail.example"; ellipsised on small phones | real | nothing |
| invite-005 | Invite | "Meera Iyer invited you" | Initials avatar, "Admin at Kirana Labs · 2 days ago" | real | nothing |
| invite-006 | Invite | Headline and lead | "Join Kirana Labs." / "Meera added you to Payments. Your agents will work on billing-api and kirana-app, in private sandboxes, and you decide what ships." | real | nothing |
| invite-007 | Invite | Details table | Email (mono), Role "Member", Group "Payments · led by Meera Iyer" with a colour dot, Expires "December 30" | real | nothing |
| invite-008 | Join | "Continue with Okta" | Primary sign-in for a workspace with company sign-in; disables both buttons, shows a spinner and "Opening Okta…", then the joining animation and the joined page | real | nothing (shown when the workspace has company sign-in on, named after its provider; GET /sso/{slug}/oidc/start?invite= carries the invite through the provider, and the callback sends the person back signed in to /invite/{token}?sso=ok, where joining finishes by itself) |
| invite-009 | Join | "Continue with GitHub" | Second option; "Opening GitHub…" then the same join | real | GitHub sign-in goes through /login and comes back (no invite carried through OAuth state) |
| invite-010 | Join | GitHub cut-off note | "Kirana Labs signs in through Okta. GitHub works until January 6, then Okta is required." | real | nothing (from the workspace's SSO enforcement date; no note without company sign-in) |
| invite-011 | Join | Email must match | Joining checks the signed-in account is the invited address (else the wrong-account page) | real | nothing (case-insensitive match on the account’s email) |
| invite-012 | Join | Accepting | Adds you to the workspace in the invited role and group, sets up your seat | real | seat billing (BLOCKED: payment provider) and an inbox note for the inviter (inbox.md) |
| invite-013 | Join | Terms line | "By joining you agree to the Terms and the Privacy Policy. Admins at Kirana Labs can see the tasks you run in their workspace." | real (links to /terms and /privacy) | nothing |
| invite-014 | Access map | Caption | "What your agents will be able to reach"; while joining a spinner and "Adding you to Payments"; joined a green tick and "You're in" | real (client only) | nothing |
| invite-015 | Access map | Workspace window | Mark, "Kirana Labs", tag "Team · 48 members" | real | nothing |
| invite-016 | Access map | Agent crew | P C T R badges in grey with "Your four agents, once you join"; while joining each one lights up in its colour 260 ms apart; joined "Your four agents are ready" | real (client only) | nothing |
| invite-017 | Access map | Repository list | Header "Repositories in Kirana Labs · 2 of 6 through Payments"; six rows, the group's two with a tick and description, the rest with a lock and "only Storefront" etc.; descriptions hidden on small phones | real | nothing |
| invite-018 | Access map | Pick a repository | Click, hover or arrow keys (Up/Down wrap; Enter/Space) select a row (listbox with aria-selected); the first is selected on load | real (client only) | nothing |
| invite-019 | Access map | Detail for a usable repository | "On billing-api, agents can" (read the code and history; run tests and the app in a sealed sandbox; write a change and draft a PR; ask you when the plan is unclear) and "They can't" (push to any branch, ever; reach the internet; see secrets you didn't add; open repositories outside Payments), items fading in one after another; note about the Payments pool of hours and who opens the PR | sample (fixed lists) | the workspace's agent policies for that group/repo (policies: push rules, network, secrets) so the lists say what is actually enforced |
| invite-020 | Access map | Detail for a locked repository | "dukaan-web belongs to Storefront" / "Your agents can't open it, read it or mention it. Ask an admin to add you to Storefront if you need it." / "You can still read tasks and reviews that teammates share with you." | real | nothing |
| invite-021 | Access map | Promises | "Every task runs in its own private sandbox with no network.", "Nothing reaches a repository until you open the pull request.", "Admins can change your groups; you'll see it here first." | real (content) | nothing |
| invite-022 | Joined | "You're in, Neha." | Lead "Welcome to Kirana Labs. Payments has 4 tasks running right now; Meera's note is waiting in your inbox."; green alert "Joined Payments · your seat is set up and your agents can open billing-api and kirana-app." | sample | live: name, group and repositories are real; the group’s running task count and the inviter’s note need live runs and the inbox |
| invite-023 | Joined | "Open Kirana Labs" | Primary, takes focus; opens the workspace | real | nothing (accepting switches the current workspace) |
| invite-024 | Joined | "See the Payments board" | Opens the board | real (link to /board) | board filtered by group (?group=) |
| invite-025 | Joined | Countdown | "Taking you to the workspace in 5 seconds." counting down each second, then opens the workspace; "Stay here" stops it ("Stay as long as you like."); from the preview the line just says "Your agents are ready when you are." | real (client only) | nothing |
| invite-026 | Sign-in failed | "Okta didn't let you in." | Lead "Your invite is fine. Okta says your account isn't assigned to lovecode yet, so it stopped the sign-in before it reached us."; red alert "User is not assigned to this application. Your IT team can fix this in Okta in a minute. We let Meera know too." | real | nothing (the callback sends a failed sign-in back to the invite with the reason; the lead and alert name the provider and the reason) |
| invite-027 | Sign-in failed | "Try Okta again" | Retries the Okta sign-in (fails again in the preview) | real | nothing (starts company sign-in again) |
| invite-028 | Sign-in failed | "Email IT for access" | Turns into "Draft opened in your email" and disables | real | nothing (opens a mail draft with the invite, the reason and the reference; the workspace keeps no IT contact, so the person picks the address) |
| invite-029 | Sign-in failed | "Use GitHub for now" | GitHub sign-in, then the join | real | nothing (GitHub sign-in, then the join; hidden once company sign-in is required) |
| invite-030 | Sign-in failed | Error reference | "Error reference sso-403-7f2a · Dec 25, 10:42" | real | nothing (reference and time made by the callback and written to the audit log with the reason) |
| invite-031 | Expired | Who and headline | "Akashdeep invited you · Owner of Kirana Labs · Dec 12" / "This invite has expired." / "Invites last seven days, so nobody can use an old link from a forwarded email. This one ended on December 19."; address pill shows lena.h@ | real | nothing |
| invite-032 | Expired | "Ask Akashdeep for a new invite" | Spinner "Sending", then a green alert "Request sent. Akashdeep gets an email with a one-click button. Your new invite will come to lena.h@kirana.example." and the button goes | real | inbox item for the inviter (inbox.md) |
| invite-033 | Expired | "Sign in with Okta instead" | Company sign-in | differs (shown in the preview only; hidden on live invites) | SSO just-in-time membership: join a workspace from a verified domain without an invite (a policy setting in Admin → SSO) |
| invite-034 | Expired | Verified domain note | "kirana.example is a verified domain, so signing in with Okta takes you straight to Kirana Labs if your IT team has given you access." | differs (shown in the preview only; hidden on live invites) | as invite-033 |
| invite-035 | Expired | "Create your own workspace" | "Not from Kirana Labs?" link | real (link to /signup) | nothing |
| invite-036 | Expired | Hourglass art | Ring "7 of 7 days used" and "Expired links can't be reopened. A fresh invite takes the owner one click, and it reaches only your address." | real | nothing |
| invite-037 | Wrong account | Headline and lead | "This invite is for another account." / "You're signed in as neha.kapoor@mail.example, but Meera invited neha.k@kirana.example. Work stays separate, so join with the address that was invited." | real | nothing |
| invite-038 | Wrong account | "Sign out and continue as neha.k@" | Spinner "Signing out", then back to the invite | real | nothing |
| invite-039 | Wrong account | "Keep using my personal account" | Opens the app | real (link to /chat) | nothing |
| invite-040 | Wrong account | Both accounts art | "Personal · neha.kapoor@mail.example · Signed in now", "invite is for", "Kirana Labs · Payments · neha.k@kirana.example · Invited"; promises that nothing moves between them; tags hidden on small phones | real | nothing |
| invite-041 | Wrong account | Note | "Need both? You can be in Kirana Labs and your personal workspace at once, and switch from the sidebar." | real (content) | nothing |
| invite-042 | Preview tool | State switcher | Bottom-right "Preview: Invite, Joined, Sign-in failed, Expired, Wrong account"; writes ?state= to the address; reads it on load | real (client only) | nothing (design-review tool) |
| invite-043 | Layout | Narrow screens | Below 980 px the art drops under the form; below 520 px the address pill ellipsises, the switcher spans the width | real (client only) | nothing |
| invite-044 | Motion | Reduced motion | Animations off; waits shortened to 50 ms | real (client only) | nothing |
| invite-045 | Email | The invite email | The page is reached from an email with the link | real | nothing (email goes through the log-only backend until a provider is chosen) |

## Server work this page needs
- `invites` table (token hash, workspace, email, role, group, invited_by, created_at, expires_at 7 days, accepted_at, revoked_at)
- GET /invites/{token} (details, or 404 / 410 expired), GET /invites/{token}/access (repos and what the group can use), POST /invites/{token}/accept (email must match), POST /invites/{token}/request-new
- Workspace SSO (OIDC/SAML, e.g. Okta) start + callback that can carry an invite; IdP error mapping; sign-in policy with an SSO-enforced-after date
- GitHub sign-in (exists) carrying the invite token through OAuth state
- On accept: workspace_members + group_members rows, billing seat +1, audit_logs, inbox note for the inviter, switch current workspace
- Verified email domains (DNS check) and domain-based join
- Email sending for invites and re-invite requests
- Agent policy lists per group/repo so "can / can't" reflects what is enforced
- Done Dec 26: GET /invites/{token} (404 / 410 with sender), POST /invites/{token}/accept (email must match, else 409 wrong_account), POST /invites/{token}/request-new, invite emails through the email module (log-only backend). Left: SSO sign-in and its error page, verified domains, inbox note, seat billing (BLOCKED).

## Counts
real: 34 · real (client only): 7 · sample: 2 · simulated: 0 · missing: 0 · differs: 2 · total: 45
