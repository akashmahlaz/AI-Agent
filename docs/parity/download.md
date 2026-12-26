# Download (download.html → /download)

Tells people the Mac and phone apps are coming, without inventing a date, and collects a waitlist. The special moment is the desk scene: press "Close the laptop", the lid folds shut with "Laptop asleep · the team is still working", and on the phone beside it both tasks keep moving step by step for "14 minutes" until the first is ready and a notification drops in; press "Open the laptop" and it greets you with "Welcome back, 1 task is ready". Then the menu-bar Mac app, a lock-screen with a question you can answer, "available today in the browser", the waitlist form with validation and a success card, planned requirements and FAQ. Today the waitlist sends nothing.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| download-001 | Header | Shared site header with current-page mark | Logo, menu, Log in, Start building | real | nothing |
| download-002 | Header | Phone burger menu | Drop-down menu | real (client only) | nothing |
| download-003 | Page head | Pill "Mac and phone apps · coming soon", headline, lead | "Start at your desk. Finish from anywhere." | real | nothing |
| download-004 | Page head | Join the waitlist button | Jumps to #waitlist | real (client only) | nothing |
| download-005 | Page head | Open in the browser button | To the app (built: /chat) | real | nothing |
| download-006 | Desk scene | Laptop with mini app | Sidebar (New task, 2 spinning, 2 done), message, Planner / Coders / Tester lines, "Edited 9 files +412 −88", input placeholder | real | nothing (illustration) |
| download-007 | Desk scene | Phone task list | Status bar 9:41, "Tasks · 2 running", 2 tasks with step text and progress bars (62%, 34%), 1 ready | real | nothing (illustration) |
| download-008 | Desk scene | "At your desk" label | Under the phone list | real (client only) | nothing |
| download-009 | Desk scene | Close the laptop button | Lid closes (3D fold), LED, "Laptop asleep · the team is still working"; button becomes "Open the laptop", aria-pressed true | real (client only) | nothing |
| download-010 | Desk scene | Progress while closed | 5 steps 1.3s apart (instant with reduced motion): both progress bars and step texts advance; label "Laptop closed · 3 / 6 / 10 / 14 min" | real (client only) | nothing |
| download-011 | Desk scene | Ready moment | On the last step task 1 turns to a dot, phone header "1 running · 1 ready", the notification "Add UPI payments · Ready for your review" drops in, status says "Fourteen minutes later…" | real (client only) | nothing |
| download-012 | Desk scene | Open the laptop | Lid opens, jumps to the final step, "At your desk", the "Welcome back · 1 task is ready for your review" card fades in after 0.9s, the notification leaves after 2.5s | real (client only) | nothing |
| download-013 | Desk scene | Close again | Resets the phone to the start before closing, timers cleared | real (client only) | nothing |
| download-014 | Desk scene | Status line | aria-live sentence: "Two tasks are running. Go on, close it." and the closed / later / welcome-back texts | real (client only) | nothing |
| download-015 | Desk scene | The promise itself | Tasks keep running when the laptop is closed | real | nothing (runs are server-side; restarts still fail runs, see product checklist) |
| download-016 | Mac | Menu bar picture | Menu bar "2 running · Tue 10:42", drop-down with Running (2, agent + minutes), Ready for review, "＋ New task from anywhere ⌥ Space" | real | nothing (illustration) |
| download-017 | Mac | Copy and 4 bullets | ⌥ Space hand-off, drop screenshot/log, quiet notifications, review and open PR without a tab | missing | The Mac app doesn't exist. Needs the native Mac app (menu bar, global shortcut, notifications) on the existing API; quiet notifications need a "task ready / has a question" event feed (new GET /events/stream or push) |
| download-018 | Phone | Lock screen picture | 7:58 "Wednesday, on the train", notification "Tester has a question" with Show it last / Hide it actions, second notification "Upgrade to React 19 is ready" | real | nothing (illustration) |
| download-019 | Phone | Copy and 4 bullets | Follow live, reply with a tap or a sentence, read summaries/tests/diffs, start a task by voice | missing | Phone apps don't exist. Needs iOS and Android apps, push notifications (APNs/FCM, new device_tokens table + POST /devices), actionable answers (agent questions with choices, see product checklist), voice input |
| download-020 | Today | "No app needed" band | Copy says the browser app does everything incl. open PRs; "Add it to your home screen" | differs | Opening a PR is done by the agent, not a button (see product checklist). "Add to home screen" has no web app manifest or icons in web/public. Needs manifest.webmanifest + apple-touch-icon |
| download-021 | Today | Open in the browser, Create an account | To /chat and /signup | real | nothing |
| download-022 | Waitlist | Copy and 3 facts | One email at launch, no date made up, apps included with Pro / Team / Enterprise | real | nothing (content); "one email at launch" needs the launch email (download-033) |
| download-023 | Waitlist | Email field | Label, placeholder you@example.com, autocomplete email | real (client only) | nothing |
| download-024 | Waitlist | Email validation: empty | "Enter your email so we can tell you when the apps are ready." aria-invalid, focus moves to the field | real (client only) | nothing |
| download-025 | Waitlist | Email validation: bad format | "That email doesn't look right. Check for a typo." | real (client only) | nothing |
| download-026 | Waitlist | Error clears while typing | When the email becomes valid the error goes away | real (client only) | nothing |
| download-027 | Waitlist | Which apps checkboxes | Mac (checked by default), iPhone, Android as icon tiles | real (client only) | nothing |
| download-028 | Waitlist | Apps validation | "Choose at least one app." and focus on the first checkbox | real (client only) | nothing |
| download-029 | Waitlist | How do you work? select | Optional: On my own / In a small team / In a larger engineering organization | real (client only) | nothing (sent with the form once download-031 exists) |
| download-030 | Waitlist | Early versions checkbox | "I'd like to try early versions and share feedback." | real (client only) | nothing (sent with the form once download-031 exists) |
| download-031 | Waitlist | Join the waitlist submit | On success hides the form and shows the done card; nothing is sent | simulated | New POST /waitlist {email, platforms[], how, early} (public, rate-limited, dedupe by email) into a new waitlist table |
| download-032 | Waitlist | Privacy line | Link to /privacy | real | nothing |
| download-033 | Waitlist | Done card | Tick, "You're on the list", "We'll email you@… the day these apps are / this app is ready", chips for each app + "Early versions"; card takes focus | real (client only) | nothing; the launch email itself needs an email service and a one-off send job from the waitlist table |
| download-034 | Waitlist | Done: Open in the browser | To /chat | real | nothing |
| download-035 | Waitlist | Done: Change my answers | Shows the form again with the answers kept, focus on email | real (client only) | nothing; resubmit should upsert by email in POST /waitlist |
| download-036 | Requirements | Heading and note "may change before launch" | | real | nothing |
| download-037 | Requirements | Mac / iPhone / Android columns | macOS 14+, Apple silicon or Intel, ~60 MB; iOS 17+, iPad; Android 10+, tablets | real | nothing (content) |
| download-038 | FAQ | 4 answers | When ready; do I need an app (link to browser app); code stored on devices (no; "nothing reaches your repository until you open the pull request"); cost (included; link to pricing) | differs | "Until you open the pull request" is not true today, see product checklist (agent opens it) |
| download-039 | Close | Headline, lead, Start building, Join the waitlist | To /signup and #waitlist | real | nothing |
| download-040 | Page | Fade-in on scroll, reduced motion | | real (client only) | nothing |
| download-041 | Page | Responsive | Desk scene scales; menu bar hides Finder/File/Edit and clock on phones | real (client only) | nothing |
| download-042 | Footer | Shared footer | Columns and copyright | real | nothing |
| download-043 | Footer | "Screen map" link | screens.html | missing | Design index only; decide whether it ships |
| download-044 | Footer | "All systems working" | Fixed text | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |

## Server work this page needs
- POST /waitlist (public, rate-limited, upsert by email) + waitlist table (email, platforms, how, early, created_at).
- Launch email: email service + a one-off send job over the waitlist.
- Web app manifest and icons for "add to home screen".
- For the apps themselves: native Mac app, iOS and Android apps, push (APNs/FCM) with a device_tokens table and POST /devices, an event feed for "ready / has a question", actionable answers to agent questions.
- GET /status/summary for the footer.

## Counts
real: 17 · real (client only): 21 · sample: 0 · simulated: 1 · missing: 3 · differs: 2 · total: 44
