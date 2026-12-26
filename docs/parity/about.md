# About (about.html → /about)

Why the company exists and what it believes about people and agents building software together. The special moment is "Who holds the pen": an interactive relay where a baton moves between the "You" lane and "The team" lane across seven steps of one task, showing that the work always comes back to the person before anything reaches the repository.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| about-001 | Header | Logo | Logo mark + product name, links to home | real | nothing |
| about-002 | Header | Main menu | Product, Enterprise, Pricing, Customers, Docs, Blog; current page marked with aria-current | real | nothing |
| about-003 | Header | Log in / Start building | Ghost "Log in" to login, solid "Start building" to signup | real | nothing |
| about-004 | Header (phone) | Burger menu | Burger toggles a drawer with the six links plus Log in; aria-expanded follows it | real (client only) | nothing |
| about-005 | Hero | Pill, headline, lead | "About lovecode" pill, headline with gradient words "The team just got bigger.", lead paragraph | real | nothing |
| about-006 | Hero | Three meta facts | Remote first; Built with our own product; One rule: "Nothing reaches your repository until you say so" | differs (third fact reads "Nothing merges until you say so") | Restore design wording once the product decision in about-008 is made |
| about-007 | Story | "Why we exist" copy | Opening line, two columns of story text, pull quote "The pull request is the handshake…" | real | nothing |
| about-008 | Story | Hand-back sentence | "a clear summary, passing tests, and a pull request you choose to open" | differs (built: "the tests it ran, and a pull request for you to review", because the server opens the PR itself today) | Product rule from the design: agents stop at a branch + diff; the person presses "Open pull request". Needs new POST /agent/conversations/{id}/pull-request (human-triggered), and the agent's publish_changes tool limited to pushing the task branch without opening a PR |
| about-009 | Relay | Section heading and intro | "Who holds the pen" eyebrow, heading, explanation | real | nothing |
| about-010 | Relay | Two lanes | Dashed "You" lane on top, "The team" lane below with four-colour dot | real (client only) | nothing |
| about-011 | Relay | Seven step nodes | Buttons placed on the path (You on top, agents below), role=tab, aria-selected, roving tabindex, caption under each | real (client only) | nothing |
| about-012 | Relay | Click a node | Stops autoplay and jumps to that step | real (client only) | nothing |
| about-013 | Relay | Baton | Glowing ring slides to the current node with an eased transition | real (client only) | nothing |
| about-014 | Relay | Lit path | Gradient path segments light up for every step before the current one | real (client only) | nothing |
| about-015 | Relay | Detail panel | "Step N of 7 · Who", title, body, "why" line; aria-live polite | real (client only) | nothing |
| about-016 | Relay | Task thread peek | Card with "Task thread" header and step label, message rows with You/P/C/T/R avatars and inline code, footer pair (e.g. "kirana-app · ⑂ lc/react-19") | real (client only) | nothing (illustrative sample thread) |
| about-017 | Relay | Steps 1–5 wording | Ask, Plan, Write, Break, Review; step 3 says "sealed workspace", footer "workspace · no network" | differs (built says "sandbox" and footer "sandbox · no network") | Wording follows the security model chosen in security-031 |
| about-018 | Relay | Step 6 "Open PR" | Label "Open PR", "You open the pull request", peek: you say "Opening the pull request", then "Pull request #418 opened by you" | differs (built: "Review PR", "You review the pull request", "Our server pushes the branch and opens the pull request") | Same as about-008: human-triggered PR endpoint, then restore design copy |
| about-019 | Relay | Step 7 "Merge" | "Your team merges, as always" with CI-green peek | real | nothing |
| about-020 | Relay | Back button | Goes to previous step, wraps from 1 to 7, stops autoplay | real (client only) | nothing |
| about-021 | Relay | Next step button | Goes to next step, wraps from 7 to 1, stops autoplay | real (client only) | nothing |
| about-022 | Relay | Play / Pause | Toggles autoplay every 4.2 s; label and aria-pressed switch | real (client only) | nothing |
| about-023 | Relay | Autoplay on view | Starts playing once the relay scrolls into view, only once | real (client only) | nothing |
| about-024 | Relay | Reduced motion | With reduced motion the relay never autoplays | real (client only) | nothing |
| about-025 | Relay | Arrow keys | Left/Right on the steps moves and focuses the step and stops autoplay | real (client only) | nothing |
| about-026 | Relay | Keyboard tip | "Tip: use the arrow keys on the steps"; hidden on phones | real (client only) | nothing |
| about-027 | Relay (phone) | Compact relay | ≤680 px: lane labels and captions hidden, smaller nodes and baton | real (client only) | nothing |
| about-028 | Beliefs | Six numbered beliefs | Numbered list 01–06, each fades in on scroll; number turns pink on hover | real (client only) | nothing |
| about-029 | Beliefs | Belief 01 second line | "That is why the pull request is never opened for you, and nothing merges by itself." | differs (built: "every pull request waits for your review") | Same as about-008 |
| about-030 | Beliefs | Belief 03 | "sealed workspace with no network and no tokens inside", link to security page | differs (built: "sandbox … no keys inside"); link real | Follows security-031 |
| about-031 | Beliefs | Belief 04 retention claim | "we don't keep your workspace once the task is closed" | differs (built: "you can delete any task whenever you like") | Job that deletes a task's workspace folder when the task closes or is deleted (today the folder stays on the server) |
| about-032 | Beliefs | "Export everything, delete everything" | Promise in belief 04 | missing (no export, no account deletion) | New GET /account/export (zip of chats, messages, files) and DELETE /account (cascade + 30-day purge job) |
| about-033 | Won't list | Six lines we won't cross | Cards with no-entry icon: push without you, train on code, hide what an agent did, call it done before tests run, sell data, lock to one model | differs (item 1 built "Merge into your branch without you"; item 4 built "your tests ran in the sandbox, or the agent tells you plainly why they couldn't") | Item 1: about-008. Item 4: dependencies available offline in the sandbox so the project's own test suite can run (see security-036) |
| about-034 | How we work | Copy and links | Two paragraphs; "See open roles" → careers, "Read the changelog" → changelog | real | nothing |
| about-035 | How we work | Team facts | Five rows: where, how we decide, how we ship, who reviews, contact link | real | nothing |
| about-036 | Letter | "To the people who will use this" | Lined note card, signed by "The lovecode team" | real | nothing |
| about-037 | Close | Final call to action | "Give the team its first task": Start building → signup, Talk to us → contact | real | nothing |
| about-038 | Footer | Link columns | Product, Resources, Company, Legal columns; Resources includes "Screen map" | differs (built footer has no "Screen map" link) | Add the /screens route link, or drop it from the design deliberately |
| about-039 | Footer | Status pill | "All systems working" with green dot, links to status | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |
| about-040 | Layout | Responsive | ≤900 px story, relay detail and work section stack; beliefs single column | real (client only) | nothing |
| about-041 | Layout | Reduced motion | All animation and transitions off, reveals shown | real (client only) | nothing |
| about-042 | Meta | Title and description | "About · lovecode", description meta | real | nothing |

## Server work this page needs
- POST /agent/conversations/{id}/pull-request: person-triggered PR; restrict publish_changes to pushing the task branch only
- Workspace folder cleanup job on task close/delete
- GET /account/export and DELETE /account (with purge job)
- Offline dependency availability inside the sandbox so real test suites run
- GET /status (shared with status page and every footer)

## Counts
real: 13 · real (client only): 19 · sample: 0 · simulated: 0 · missing: 1 · differs: 9 · total: 42
