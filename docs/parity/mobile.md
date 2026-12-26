# Phone app storyboard (mobile.html → /mobile)

A storyboard of seven working phone screens, "One morning, from the train": a decision arrives on the lock screen, home shows what needs you first, the live thread streams the team's steps, you answer the Coder in a bottom sheet, read the diff and slide to open the pull request, clear the inbox, and choose what may reach your lock screen. The special moment is "Play the story": the page walks through all seven phones by itself, showing a tap ring on each control as it is pressed (long-press the notification, answer, slide the knob, approve each inbox card), so the whole morning plays out in about 30 seconds. Every phone also works by hand.

What each screen is, for real: 01 is a **push notification** with action buttons (needs a native app: APNs on iPhone, FCM on Android; web push can't show answer buttons on iPhone). 02–07 are **native app** screens (iOS and Android). The same screens can also be served as a **mobile web view** of the web app at phone width, but lock-screen answers, Face ID before opening a pull request and quiet hours need the native app. There is no phone app for this product yet (the repo's Android/ folder is the separate AgenticOS project).

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| mobile-001 | Page | Theme toggle | Light/dark for the page and every phone, saved in lc-theme; synced with screen 7's Appearance switch | real (client only) | nothing |
| mobile-002 | Page | Open the desktop app | Link to the main window | real | nothing |
| mobile-003 | Page | Intro | "Phone app · storyboard", "One morning, from the train." and lead | real | nothing |
| mobile-004 | Page | Screen steps 01–07 | Jump to a phone (horizontal strip; vertical scroll on narrow screens); current one lit; updates while scrolling | real (client only) | design-only control |
| mobile-005 | Page | Arrow keys | ArrowLeft/ArrowRight move between screens (not while typing or on the slider) | real (client only) | design-only control |
| mobile-006 | Page | Play the story (special moment) | Resets everything, then for each screen: scrolls to it, shows tap rings and presses for you (open notification → Open the task; tap UPI row; two thread steps; pick answer + Send; auto-slide; approve each inbox card; turn on "A task finishes or merges"); button becomes Stop | real (client only) | design-only demo |
| mobile-007 | Page | Reset | Stops play, resets every screen, back to 01 | real (client only) | design-only control |
| mobile-008 | Page | Legend | "← → move between screens", "Everything in the phones works", links to main window, review, inbox | real | nothing |
| mobile-009 | Page | Phone links inert | Links inside the phones don't navigate | real (client only) | nothing |
| mobile-010 | Page | Reduced motion | Waits capped at 120ms, no smooth scroll | real (client only) | nothing |
| mobile-011 | 01 Lock | Kind | Lock screen with notifications | differs | web push shows these on Android, desktop and an iPhone with the web app on its Home Screen (iOS 16.4+); a native app (APNs/FCM) is out of scope |
| mobile-012 | 01 Lock | Status bar, date and time | 8:41, Friday, 25 December | sample | device |
| mobile-013 | 01 Lock | Question notification | "lovecode · Kirana Labs · now", "The Coder needs you · Upgrade to React 19", "Test library 13 doesn't work with React 19. Move dukaan-web to version 16?" | real | nothing (web push when an agent asks and nobody has opened it in two minutes; title 'The Coder needs you · <task>', the question as the body) |
| mobile-014 | 01 Lock | Expand by tap or long press | Tap toggles; holding 450ms opens the actions | real (client only) | native expanded notification |
| mobile-015 | 01 Lock | Action buttons | Move to version 16 (recommended) / Keep 13 and patch the tests / Open the task | real | Android and desktop show the agent's first two suggested answers as buttons; iPhone web push shows no buttons (native-only) |
| mobile-016 | 01 Lock | Answer from the lock screen | Notification becomes "Sent: Move to version 16 · The Coder resumed from checkpoint 3. We'll tell you when it's ready for review." | real | nothing where buttons show: the button posts the signed answer link and the notification becomes 'Sent: …'; the agent resumes |
| mobile-017 | 01 Lock | Open the task | Goes to screen 4 | real | nothing (a tap opens or focuses the task, /chat/$id) |
| mobile-018 | 01 Lock | Ready for review notification | "Ready for review · Add refund webhooks · billing-api · +312 −48 · 46 tests pass · 12m ago" | real | nothing (web push when a task becomes ready for review) |
| mobile-019 | 02 Home | Kind | Home screen | missing | native app screen (or mobile web view of /chat) |
| mobile-020 | 02 Home | Header | Workspace "Kirana Labs · Team", avatar | sample | `GET /auth/me` + `GET /workspaces` |
| mobile-021 | 02 Home | Headline | "2 things need you. 6 are moving on their own." | sample | counts of tasks needing the user and running tasks |
| mobile-022 | 02 Home | Hours line | "Kirana Labs · 9,410 workspace hours left in December" | sample | workspace-hours metering |
| mobile-023 | 02 Home | Needs you cards | React 19 "The Coder asked a question · 1m" → Answer (screen 4); refund webhooks "+312 −48 · ready for review" → Review (screen 5) | sample | `GET /inbox?needs_me=1` (questions, ready-for-review) |
| mobile-024 | 02 Home | Running list | 5 rows with spinner, title, repo, person, agent dots (which agents work now), "run 31 of 50", "scheduled", minutes ticking every second; UPI row → screen 3 | sample | `/agent/conversations` + runs (exist) + per-agent activity + automation source |
| mobile-025 | 02 Home | Start a task composer | "Start a task in kirana-app" input and send | sample | `POST /agent/conversations` + `POST /agent/runs` (exist) |
| mobile-026 | 02 Home | Tab bar | Tasks, Inbox (badge 3), Board, Settings | sample | native tab bar; badge from `GET /inbox/count` |
| mobile-027 | 03 Thread | Kind | Live task thread | missing | native app screen (or mobile web view of /chat/$id) |
| mobile-028 | 03 Thread | Top bar | Back, title, repo, "Working 14m", P C T R with busy states | sample | conversation + run + per-agent state |
| mobile-029 | 03 Thread | Thread | User message, Planner note and plan, Coder "Edited 6 files +214 −31 · 3m", Tester "Ran pnpm test checkout · 212 passed" | sample | `GET /agent/conversations/{id}` (exists) |
| mobile-030 | 03 Thread | Live steps (special moment) | Every 3.2s a new turn rises in (Reviewer note on VPA spaces, Coder edit, Tester 214 passed, Reviewer "Ready for review +217 −32"); shimmer line says what's happening next; status turns "Ready for review"; loops after 6s | simulated | run SSE stream `GET /agent/runs/{id}/sse` (exists) with multi-agent events |
| mobile-031 | 03 Thread | Composer | "Ask for a change, or @mention an agent" + send | sample | `POST /agent/conversations/{id}/messages` (exists) |
| mobile-032 | 04 Answer | Kind | Task with an answer bottom sheet | missing | native app screen opened from the notification deep link |
| mobile-033 | 04 Answer | Thread behind | Coder "Upgraded 31 files +640 −512 · 18m", Tester "3 failed", Coder "I stopped instead of guessing." | sample | conversation |
| mobile-034 | 04 Answer | Sheet | "The Coder is waiting on you", "Move dukaan-web to test library 16?", explanation | sample | pending question from the run |
| mobile-035 | 04 Answer | Options | Radio: Yes, move to version 16 (recommended, "One package change. I'll rerun all 421 tests.") / Keep 13 and patch the tests ("Faster today, but it breaks again on the next upgrade.") | sample | answer options in the question event |
| mobile-036 | 04 Answer | Own words | Typing clears the radio; Send enables with either | real (client only) | nothing |
| mobile-037 | 04 Answer | Send answer | Sheet slides away; your answer appears; Coder "Got it. Resuming from checkpoint 3…" + "Installing @testing-library/react@16"; status "working again"; Coder busy | simulated | answer endpoint + resume from checkpoint |
| mobile-038 | 04 Answer | Saved note | "Paused and saved at checkpoint 3 of 4" | simulated | run checkpoints |
| mobile-039 | 05 Review | Kind | Review screen with slide to open | missing | native app screen (mobile web view possible) |
| mobile-040 | 05 Review | Header and chips | Title, repo · lc/refund-webhooks; +312 −48 · 14 files · 46 tests | sample | `GET /agent/conversations/{id}/changes` (exists) + test results |
| mobile-041 | 05 Review | File tabs | refunds.ts, status.ts, refunds.test.ts, +11 more; each shows its diff | sample | changes diff per file |
| mobile-042 | 05 Review | Diff with Reviewer notes | Line numbers, added/removed lines, Reviewer note under the file ("This retries 3 times…", "Returning early makes repeated webhooks safe. Good.") | sample | Reviewer notes attached to files/lines |
| mobile-043 | 05 Review | Checks line | "Reviewed · tests pass · nothing on GitHub yet" | sample | run status |
| mobile-044 | 05 Review | Slide to open pull request | Drag the knob; past 86% it snaps to the end, else back; keyboard: ArrowRight +25%, Enter to end, ArrowLeft −25%; aria slider | real (client only) | nothing |
| mobile-045 | 05 Review | Pull request opened | "Pull request #482 is open · billing-api · CI is running · Meera was asked to review" | simulated | open PR via agent/github.rs create_pull_request (the web review page's Open PR) + request reviewer |
| mobile-046 | 05 Review | Face ID before opening (from settings) | Setting promises Face ID to open pull requests | missing | LocalAuthentication / BiometricPrompt in the native app before the call |
| mobile-047 | 06 Inbox | Kind | Inbox | missing | native app screen (or mobile web view of /inbox) |
| mobile-048 | 06 Inbox | Segments | Needs you · N / Everything (toggle only) | sample | `GET /inbox?filter=` |
| mobile-049 | 06 Inbox | Policy approval card | "Nikhil Rao wants to change deploy files · ride-share-server · The Deploy policy asks an Owner to approve…" · Approve / Decline | sample | approvals inbox item |
| mobile-050 | 06 Inbox | Approve / Decline | Card leaves; toast "Approved. Nikhil's task is starting." / "Declined. Nikhil will see why." | simulated | `POST /approvals/{id}/approve` / `decline` |
| mobile-051 | 06 Inbox | Review request card | "Daniel Okafor asked for your review · Hindi language menu · +186 −12" · Review later / Pass to Meera | sample | review request inbox item |
| mobile-052 | 06 Inbox | Review later / Pass to Meera | Toasts "Added to your review queue for the office." / "Asked Meera to review instead." | simulated | `POST /inbox/{id}/snooze`, `POST /reviews/{id}/reassign` |
| mobile-053 | 06 Inbox | Budget card | "Payments is at 80% of December hours · runs out around 27 December" · Add 300 hours / Dismiss | sample | budget alert inbox item |
| mobile-054 | 06 Inbox | Add 300 hours / Dismiss | Toasts "Payments can use 300 more hours this month." / "Alert dismissed. You'll hear again at 100%." | simulated | `PUT /billing/groups/{id}/hours` (BLOCKED if it adds paid overage before a payment provider is chosen); dismiss inbox item |
| mobile-055 | 06 Inbox | Count and badges | Needs you count and every tab badge go down; badge hides at 0 | real (client only) | real counts from the inbox |
| mobile-056 | 06 Inbox | All clear | "Nothing needs you. Six tasks are still running. We'll only tap you on the shoulder if one of them gets stuck." | real (client only) | nothing |
| mobile-057 | 07 Settings | Kind | Settings | missing | native app screen (notification and device settings) |
| mobile-058 | 07 Settings | Profile | Avatar, "Akashdeep · Owner · Kirana Labs" | sample | `GET /auth/me` + role |
| mobile-059 | 07 Settings | Lock screen preview | "What reaches your lock screen · N kinds" with the notification it would show; switching one on previews that kind; all off → "Silent · Everything waits in the inbox. Blocked agents will wait for you too." | real (client only) | nothing |
| mobile-060 | 07 Settings | Notify when switches | An agent needs me (always, even in quiet hours), A task is ready for review, Someone asks for approval (on), A task finishes or merges (off, "Usually best left in the inbox") | simulated | notification_prefs per user and channel (push), `PUT /me/notifications` |
| mobile-061 | 07 Settings | Answer from the lock screen | Switch (on) | simulated | device setting: include/omit notification actions |
| mobile-062 | 07 Settings | Face ID to open pull requests | Switch (on) | simulated | stored on the device |
| mobile-063 | 07 Settings | Quiet hours | "22:00 to 07:00" | sample | the push job holds notifications in Settings' quiet hours (questions still come when 'urgent' is on); this phone mockup's line is sample |
| mobile-064 | 07 Settings | Appearance | Light / Dark, synced with the page theme | real (client only) | native theme setting |
| mobile-065 | 07 Settings | Sign out of this phone | Button | sample | `POST /push/unsubscribe` and `DELETE /push/subscriptions/{id}` stop push for a browser; the mockup's button isn't wired |
| mobile-066 | Platform | The phone app itself | — | missing | web push is real (`/push/*`, /sw.js); native iOS and Android apps are out of scope (lock-screen answers on iPhone and Face ID need them) |

## Server work this page needs
- Push: device_tokens table, `POST /devices`, `DELETE /devices/{id}`, APNs (token-based .p8 key) and FCM HTTP v1 sender, notification job with categories/actions and deep links
- notification_prefs (kinds, quiet hours, time zone), `PUT /me/notifications`
- Agent questions with options, answer endpoint usable from a notification action, resume from checkpoint
- Inbox items (questions, ready for review, approvals, review requests, budget alerts) with counts; `POST /approvals/{id}/approve|decline`, snooze, review reassign
- Multi-agent run events (per-agent status and dots) on the run SSE
- Workspace-hours metering and group budgets (adding hours BLOCKED on a payment provider if it means paid overage)
- Open PR + request reviewer from the phone (existing GitHub App PR creation)
- The native apps themselves (or a PWA)

## Counts
real: 8 · real (client only): 14 · sample: 25 · simulated: 10 · missing: 8 · differs: 1 · total: 66
