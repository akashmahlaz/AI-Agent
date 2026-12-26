# Set up your workspace (onboarding.html → /onboarding)

First-run setup in four steps: connect GitHub, pick a repository and branch, choose models and default mode, write the first task. The special moment is the live preview on the right: a miniature of the app that fills in as you go (your GitHub account, your repositories, the composer's repo, branch and mode chips glowing as they change, the Planner "reading" the repository), and on "Start the task" the team wakes up and the Planner starts thinking.

What the server does today for these steps: GitHub is real (GitHub App install via GET /integrations/github/connect, status via GET /integrations/github/status, repositories via GET /integrations/github/repos with name, private, default branch and updated_at, branches via GET /integrations/github/branches). Model keys can be saved with POST /providers (provider, apiKey, baseUrl) but the setup screen never calls it. There is no default-mode setting, no onboarding-done flag, and no repository profile. Starting a run with repo, base branch and work branch is supported by POST /agent/runs, but setup only leaves the text as a chat draft.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| onboarding-001 | Bar | Logo | Logo and name, links home | real | nothing |
| onboarding-002 | Bar | Skip for now | Link to the app | real (goes to /chat) | Remember that setup was skipped (users.onboarded_at or a preference) so new-user routing doesn't send them back |
| onboarding-003 | Steps | Step list | GitHub, Repository, Models, First task; current step "now", finished steps "done", aria-current=step | real (client only) | nothing |
| onboarding-004 | Steps | Jump back | Clicking a finished step goes back to it; later steps can't be clicked | real (client only) | nothing |
| onboarding-005 | Steps | Heading focus and scroll | On every step change the heading takes focus and the page scrolls to top (instant with reduced motion) | real (client only) | nothing |
| onboarding-006 | Steps | Step entrance animation | New step animates in; none with reduced motion | real (client only) | nothing |
| onboarding-007 | Steps | Back buttons | Back on steps 2–4 | real (client only) | nothing |
| onboarding-008 | Steps (phone) | Mini summary chips | ≤980 px the preview is hidden and three chips show repo, branch and "Auto · Included" (dashed when empty) | real (client only) | nothing |
| onboarding-009 | 1 GitHub | Kicker, heading, sub | "STEP 1 OF 4", "Connect GitHub." | real | nothing |
| onboarding-010 | 1 GitHub | Link row | lovecode mark — wire — GitHub mark; wire animates while waiting and shows a tick when connected | real (client only) | nothing |
| onboarding-011 | 1 GitHub | Repository access choice | Radios "Only the ones I pick" (Recommended) / "All repositories" | differs (the choice changes nothing; the real choice is made on GitHub's install page) | Either drop to advisory text, or read the installation's repository_selection (all/selected) from GitHub and show it; store it with the installation |
| onboarding-012 | 1 GitHub | What the app asks for | Contents rw ("only writes to branches it creates"), Pull requests rw ("a pull request opens when you press the button"), Checks and Metadata read, "Never pushes to your default branch, and never sees your secrets" | differs (copy matches the design, but the app also has Issues write, the agent opens the PR itself, and publish_changes can push to any branch including the default one) | GitHub App permission change (security.md security-053); publish_changes refuses default/existing branches; person-triggered PR endpoint |
| onboarding-013 | 1 GitHub | Install the GitHub App | Button → "Waiting for GitHub…", wire animates, wait note shows, then connected | real (opens GitHub in a new tab via GET /integrations/github/connect, then checks GET /integrations/github/status every 3 s and on tab focus) | nothing |
| onboarding-014 | 1 GitHub | Install errors (not in design) | Built shows "The GitHub App isn't set up on this server yet." or the request's error | real | nothing |
| onboarding-015 | 1 GitHub | Wait note | "Finish on GitHub, then come back. This page updates by itself." | real | nothing |
| onboarding-016 | 1 GitHub | Return from GitHub | You finish on GitHub and come back to this page | differs (the GitHub tab ends on /chat?github=connected, a second copy of the app) | Let the link state carry a return target, and land the GitHub tab on a small "Connected, you can close this tab" page |
| onboarding-017 | 1 GitHub | Connected card | "Connected as <login>" with avatar letter and access line | real (login from GitHub status) | Access line follows the access radio, not GitHub: see the access choice line |
| onboarding-018 | 1 GitHub | Install button hides, Continue enables | After connecting the button goes away; Continue enables and takes focus | real (client only) | nothing |
| onboarding-019 | 1 GitHub | Preview reacts | Account card "<login> · GitHub connected" glows; composer chip "Pick a repository"; line "GitHub is connected. Now pick a repository." | real | nothing |
| onboarding-020 | 1 GitHub | Preview repositories | Side list shows 3 repos ("pick") or all 5 ("all") with language-coloured dots, current one highlighted | differs (first 5 real repos with decorative dots, regardless of the access choice) | Language per repo from GET /integrations/github/repos for real dot colours |
| onboarding-021 | 2 Repository | Kicker, heading, sub | "Pick a repository." / "The team reads it first…" | real | nothing |
| onboarding-022 | 2 Repository | Find a repository | Filters the list as you type | real (client only) | nothing |
| onboarding-023 | 2 Repository | Repository list | Radio buttons: name, lock if private, language dot + language + "updated 2 hours ago" | differs (real list from GET /integrations/github/repos, but shows owner and default branch instead of language and last update) | Return language and pushed_at in GET /integrations/github/repos (updated_at is already returned but unused) |
| onboarding-024 | 2 Repository | Arrow keys in list | Up/Down move focus between repositories | real (client only) | nothing |
| onboarding-025 | 2 Repository | Loading and error states (not in design) | "Loading your repositories…" / "Couldn't load your repositories…" / "The app can't see any repositories yet." | real | nothing |
| onboarding-026 | 2 Repository | No match | "No repository called “x”. Manage GitHub access" link to Settings | real (links /settings?section=github) | nothing |
| onboarding-027 | 2 Repository | Pick a repository | Selects it, highlights it in the preview, fills the composer repo chip with a glow | real | nothing |
| onboarding-028 | 2 Repository | Planner reads the repo | Card "Planner is reading <repo>" with spinner; tags appear one by one: stack (e.g. TypeScript, React, pnpm, Vitest), file count, test count, CI | differs (tags are Private/Public, default branch, branch count; the "reading" is a timer) | New GET /integrations/github/repos/{owner}/{repo}/profile: languages, file count (git tree), detected test runner and test count, CI workflows present; or a real short Planner read of the repo |
| onboarding-029 | 2 Repository | Reading done | "Planner read <repo> · 412 files", spinner removed | differs ("· N branches") | Same profile endpoint |
| onboarding-030 | 2 Repository | Preview tool row | "Reading 412 files in <repo>" then "Read 412 files · TypeScript, React" | differs ("Reading branches" / "Read N branches · default main") | Same profile endpoint |
| onboarding-031 | 2 Repository | Preview line | "The Planner is getting to know <repo>." then "Ready when you are." | real (client only) | nothing |
| onboarding-032 | 2 Repository | Branch block unlocks | Disabled until a repository is picked | real (client only) | nothing |
| onboarding-033 | 2 Repository | New / Existing branch switch | Segmented buttons; note changes to "Your default branch stays untouched." or "Agents add commits on top of this branch." | real (client only) | nothing |
| onboarding-034 | 2 Repository | Existing branch rule vs promise | "Agents add commits on top of this branch" while security says the app never pushes to an existing branch | real (copy as designed) | Design conflict to settle: allow pushes to an existing branch the person picks, or drop the option |
| onboarding-035 | 2 Repository | New branch name | Default lc/first-task, mono input | real (client only) | nothing |
| onboarding-036 | 2 Repository | Branch name rules | Empty, spaces, ~ ^ : ? * [ \ .. @{ //, leading/trailing slash or dot, .lock, already exists ("Pick it under Existing branch…") | real (client only; the exists check uses the real branch list) | Same rules on the server when the run starts (POST /agent/runs already checks names; keep them in step) |
| onboarding-037 | 2 Repository | Create from | Base branch select from the repo's branches, default selected | real (GET /integrations/github/branches) | nothing |
| onboarding-038 | 2 Repository | OK line | "Creates lc/first-task from main when the first task starts." | differs (shown, but starting the task doesn't pass the branch on) | See "Start the task" |
| onboarding-039 | 2 Repository | Existing branch list | Radios for each branch, "default" tag on the default | real (GET /integrations/github/branches) | nothing |
| onboarding-040 | 2 Repository | Branch chip in preview | Composer branch chip fills and glows when the branch changes | real (client only) | nothing |
| onboarding-041 | 2 Repository | Continue | Enabled only when a repo is picked, the reading is done and the branch is valid | real (client only) | nothing |
| onboarding-042 | 3 Models | Kicker, heading, sub | "Choose what powers the team." | real | nothing |
| onboarding-043 | 3 Models | Included vs own key | Radios "Use the included models" (Recommended, "Usage counts toward your plan") / "Bring your own key" | differs (no plans or usage metering; the server's own OpenAI key is used only when the person has no OpenAI key) | Included models: platform keys per provider, per-user usage metering (tokens per run), plan quotas (BLOCKED: billing) |
| onboarding-044 | 3 Models | Key box opens | Choosing own key opens the box and focuses Provider | real (client only) | nothing |
| onboarding-045 | 3 Models | Provider select | Hosted model provider / Any compatible API with base URL / Models in your cloud account / Self-hosted endpoint | differs (generic categories; the server stores named providers such as openai) | Provider list whose ids match POST /providers {provider} (e.g. from a GET /providers catalogue); map "cloud" and "self" to real provider types |
| onboarding-046 | 3 Models | Base URL | Shown for compatible and self-hosted; "Add the base URL of the endpoint." / "Use a full https:// address." (localhost allowed) | real (client only) | nothing |
| onboarding-047 | 3 Models | API key | Password field "Paste your key", Show/Hide with aria-pressed | real (client only) | nothing |
| onboarding-048 | 3 Models | Key checks | "Paste your API key.", "That key has a space in it…", "That key looks too short…" (under 20) | real (client only) | nothing |
| onboarding-049 | 3 Models | When errors show | Errors show after leaving a field or pressing Continue, then live | real (client only) | nothing |
| onboarding-050 | 3 Models | Lock note | "Stored encrypted and never shown again. Agents use it only from inside a task's workspace. Remove it any time in Settings." | real (copy as designed; links /settings?section=providers) | Copy conflicts with the security page (keys never enter the workspace): correct the sentence |
| onboarding-051 | 3 Models | Saving the key | Continuing with a key saves it | missing (the key is checked in the page and thrown away) | POST /providers {provider, apiKey, baseUrl} (exists) on Continue, with its error shown |
| onboarding-052 | 3 Models | Mode chip in preview | "Auto · Included" / "Auto · Your key ••abcd" (last four once 20+ chars), glows on change | real (client only) | nothing |
| onboarding-053 | 3 Models | Default mode | Auto / Fast / Deep radios, "Change it per task" | missing (not saved; no default mode on the server) | Save default mode with new PUT /preferences (user_preferences table exists); map mode to reasoning_level on POST /agent/runs |
| onboarding-054 | 3 Models | Continue | With own key: "Choose a provider first." if none, else all errors shown and focus the first bad field | real (client only) | nothing |
| onboarding-055 | 4 First task | Kicker, heading, sub | "Give the team its first task." | real | nothing |
| onboarding-056 | 4 First task | Task box | Textarea with example placeholder; focused on entry | real (client only) | nothing |
| onboarding-057 | 4 First task | Meta chips | Repo, branch (mono), mode (+ "· Your key") | real (client only) | nothing |
| onboarding-058 | 4 First task | Ideas | "Ideas from reading <repo>" with four ideas specific to that repo | differs ("Ideas to start with in <repo>" with four fixed generic ideas) | Ideas from the repo profile (model call over the profile/README), e.g. GET /integrations/github/repos/{owner}/{repo}/ideas |
| onboarding-059 | 4 First task | Pick an idea | Fills the task and focuses the box | real (client only) | nothing |
| onboarding-060 | 4 First task | Too short | Start disabled under 8 characters; pressing it shows "Add a little more detail, even one sentence helps." | real (client only) | nothing |
| onboarding-061 | 4 First task | Keyboard start | ⌘/Ctrl + Enter starts the task | real (client only) | nothing |
| onboarding-062 | 4 First task | What happens next | P plans → C writes → T tests → R reviews → you open the PR | differs (one agent runs; the agent opens the PR) | Real agent roles on the server; person-triggered PR endpoint |
| onboarding-063 | 4 First task | Start the task | Spinner "Starting", Back disabled; task, repo, branch and mode kept (lc-first-task); the app opens with the task running | differs (only the text is kept, as a draft the chat composer prefills; nothing starts, and repo, branch and mode are lost) | Call POST /agent/runs (exists) with prompt, repo, branch = base, work_branch = new branch (or the existing one), reasoning_level from mode; open /chat/<conversation id>; mark onboarding done |
| onboarding-064 | Preview | Heading | "What should the team build today?" → "What should the team build in <repo>?" on step 4 | real (client only) | nothing |
| onboarding-065 | Preview | Composer text and send | Mirrors the task text; send arrow lights at 8+ characters | real (client only) | nothing |
| onboarding-066 | Preview | Run state | On start: title (cut at 46), team avatars appear with the Planner busy, "Running" list gets the task "<repo> · 4 agents", the thread shows your message and "Planner · Thinking… Ns" counting up | real (client only) | "4 agents" needs real agent roles |
| onboarding-067 | Preview | Empty states | "No tasks yet", "Connect GitHub to see them", "Your account · GitHub not connected", "Connect a repository to begin." | real (client only) | nothing |
| onboarding-068 | Preview | Hint | "Nothing reaches your repository until you open the pull request." | differs (the agent opens the PR) | Person-triggered PR endpoint |
| onboarding-069 | Preview | Label | "Your workspace, as you set it up" | real | nothing |
| onboarding-070 | Flow | Who sees setup | New accounts land here after verifying | differs (email sign-up lands here directly; GitHub/Google sign-up lands on /chat) | users.onboarded_at; /auth/callback and sign-up route new users here |
| onboarding-071 | Flow | Signed-in only | (implied) | real (redirects to /login?next= when signed out) | nothing |
| onboarding-072 | Layout | Responsive | ≤1180 px preview sidebar hidden; ≤980 px preview hidden, mini chips shown; ≤520 px tighter | real (client only) | nothing |
| onboarding-073 | Meta | Title | "Set up your workspace · lovecode" | real | nothing |

## Server work this page needs
- POST /agent/runs from "Start the task" with repo, branch, work_branch, reasoning_level (exists); open the new chat
- POST /providers from the Models step (exists)
- PUT /preferences (default mode) on user_preferences; users.onboarded_at + routing of new users (email and OAuth)
- GET /integrations/github/repos: add language and pushed_at
- New repo profile endpoint (languages, file count, tests, CI) and repo-specific ideas
- Installation repository_selection in GitHub status; GitHub tab return page
- GitHub App permission fix; publish_changes branch guard; person-triggered PR
- Included models: platform keys + usage metering + plan quotas (BLOCKED: billing)
- Real separate agent roles

## Counts
real: 22 · real (client only): 33 · sample: 0 · simulated: 0 · missing: 2 · differs: 16 · total: 73
