import { Link } from '@tanstack/react-router'
import type { Ref } from 'react'
import { ArticleCode } from './code-block'
import { CaughtChart, LoopFigure, ReaderSwitch } from './figures'
import { CONTENTS, AGENT_SETUP, ROUNDING_TS } from './second-reader.data'

const h = (i: number) => CONTENTS[i]!

/** The full article "What a second reader catches". */
export function SecondReader({ ref }: { ref?: Ref<HTMLElement> }) {
  return (
    <article ref={ref}>
      <p id="s1-lead">
        The bug was one cent. A task asked an agent to fix rounding on invoices, and it did: every line item was rounded to two decimals, the new tests passed, the old tests passed, and the summary said the work was done. It was also wrong. Invoices total their lines first and round once, so a long order could drift by a cent from what the customer was quoted. Nobody would have noticed for weeks.
      </p>

      <h2 id={h(0).id}>{h(0).label}</h2>
      <p>
        What bothered us was not the bug. People write that bug too. What bothered us was <em>how confidently</em> it got through. The agent had read the invoice code, written the change, written tests for the change, and run them. Every signal we had said green.
      </p>
      <p>
        When we looked closer, the tests were not checking the invoice total at all. They checked that <code>lineTotal</code> returned two decimals, which is exactly what the agent had decided the job was. The tests and the code agreed with each other because they came from the same understanding of the problem. If that understanding was wrong, both were wrong in the same direction.
      </p>
      <ArticleCode name="billing/rounding.ts" code={ROUNDING_TS} label="The original change" />

      <h2 id={h(1).id}>{h(1).label}</h2>
      <p>
        There is a well-worn reason teams do code review, and it is not that the author is careless. It is that the author knows what they <em>meant</em>, and reads the code through that intent. A reviewer only has what is on the page. That gap is where most real bugs live.
      </p>
      <p>
        A single agent doing everything has the same problem, only stronger. By the time it checks its work, its whole context is full of its own reasoning: the plan it made, the files it chose to read, the edge cases it decided did not matter. Asking it to review its own diff is asking it to reread its own notes.
      </p>
      <p className="pull">The tests and the code agreed with each other because they came from the same understanding. If that understanding was wrong, both were wrong together.</p>
      <p>
        We tried the obvious fixes first. We asked the agent to “double-check carefully”. We added a checklist. We ran the same agent a second time with the instruction to be critical. Each helped a little, and none of them changed the basic shape: one point of view, looked at twice.
      </p>

      <h2 id={h(2).id}>{h(2).label}</h2>
      <p>
        For most tasks, running the tests and reading the diff once more is enough, and one agent does both without losing the thread of the work. For code where a mistake costs money or trust, we add a <b>second reader</b>: an agent of our own whose only job is to read the change.
      </p>
      <LoopFigure />
      <p>
        Testing and reading sound alike but look for different things. Testing asks <em>does it work?</em> and answers by running code: repeated runs, odd inputs, the cases nobody wrote down. Reading asks <em>is it right?</em>: does the change do what the task asked, does it fit the code around it, would a careful colleague be comfortable merging it.
      </p>
      <p>
        In the rounding story more test runs would not have helped much; the tests were passing. The second reader read the task, read the diff, opened <code>invoiceTotal</code>, and asked the question the author never had: where does rounding happen for the number the customer actually pays?
      </p>

      <h2 id={h(3).id}>{h(3).label}</h2>
      <p>
        What makes it useful is what it does <em>not</em> carry. It works in a run of its own, with a short brief, the diff, and read access to the whole repository. It cannot edit files, so it has nothing to defend.
      </p>
      <p>
        That sounds like we are throwing information away, and we are. Every bit of the author's reasoning we hand over is a bit of the author's point of view the reader inherits. The value of a second reader comes from not sharing the first one's assumptions.
      </p>
      <ArticleCode name="Agents → New agent" code={AGENT_SETUP} />
      <p>
        Give it a path, and it joins when a change touches those files. Leave the path out, and it joins when someone writes its <code>@name</code> or the main agent asks for it.
      </p>

      <h2 id={h(4).id}>{h(4).label}</h2>
      <p>
        A summary at the end is polite and mostly ignored. So a review here is a verdict, approve or ask for changes, with notes on exact lines. The notes stay on the diff, where you see them when you review.
      </p>
      <p>Try it below. Switch the second reader off and see what would have shipped.</p>
      <ReaderSwitch />
      <p>
        A useful note points at a line and says what will go wrong. Style preferences, naming and “I would have done it differently” can stay out. And you always have the last word: nothing reaches GitHub until you open the pull request.
      </p>

      <h2 id={h(5).id}>{h(5).label}</h2>
      <p>
        A second reader is not free. It adds time and model usage to every task it joins, more on large diffs where it reads surrounding files. That is why it is something you add where it pays, not something every task carries.
      </p>
      <p>Where it pays, the reason is where problems get caught. The chart below uses sample numbers to show the shape.</p>
      <CaughtChart />
      <p>
        The bar that matters most is the last one. Every problem caught earlier is one you do not have to find while reviewing, which means your review can be about judgment, not hunting. That is the promise of handing work over: what arrives in front of you is ready for a decision.
      </p>

      <h2 id={h(6).id}>{h(6).label}</h2>
      <p>If you build with agents, ours or anyone else's, these are the lessons we would pass on:</p>
      <ol className="takeaways">
        <li>
          <span>
            <b>Separate the writer from the reader.</b> Same model, different context. What the reader does not know is what makes it useful.
          </span>
        </li>
        <li>
          <span>
            <b>Ask for a verdict, not a summary.</b> Notes need a line and a reason, and a person who can overrule them.
          </span>
        </li>
        <li>
          <span>
            <b>Tell it where you hate surprises.</b> A short list of areas like money, auth and migrations does more than a long style guide.
          </span>
        </li>
        <li>
          <span>
            <b>Keep the human at the end.</b> Nothing reaches the repository until a person opens the pull request. An agent's job is to make that decision easy, not to make it.
          </span>
        </li>
      </ol>
      <p>
        To add a second reader to your own workspace, start with{' '}
        <Link to="/docs" hash="own-agents">
          the docs on agents of your own
        </Link>
        .
      </p>
      <p className="endnote">Figures 2 and 3 use example and sample data to illustrate the approach; they are not a benchmark.</p>
    </article>
  )
}
