import { Link } from '@tanstack/react-router'
import type { Ref } from 'react'
import { ArticleCode } from './code-block'
import { CaughtChart, LoopFigure, ReviewerSwitch } from './figures'
import { CONTENTS, REVIEW_YML, ROUNDING_TS } from './reviewer.data'

const h = (i: number) => CONTENTS[i]!

/** The full article "Why we gave our agents a reviewer". */
export function ReviewerArticle({ ref }: { ref?: Ref<HTMLElement> }) {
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
        So we split the job. Since version 2.0 every task has four roles that share one workspace: a <b>Planner</b> that splits the work, <b>Coders</b> that write it, a <b>Tester</b> that tries to break it, and a <b>Reviewer</b> that reads every changed line before anything reaches you.
      </p>
      <LoopFigure />
      <p>
        The Tester and the Reviewer sound alike but look for different things. The Tester asks <em>does it work?</em> and answers by running code: repeated runs, odd inputs, the cases nobody wrote down. The Reviewer asks <em>is it right?</em> and answers by reading: does the change do what the task asked, does it fit the code around it, would a careful colleague be comfortable merging it.
      </p>
      <p>
        In the rounding story, the Tester would not have helped much; the tests it was given were passing. The Reviewer read the task, read the diff, opened <code>invoiceTotal</code>, and asked the question the Coder never had: where does rounding happen for the number the customer actually pays?
      </p>

      <h2 id={h(3).id}>{h(3).label}</h2>
      <p>
        The most important design decision was what the Reviewer is <em>not</em> allowed to see. It does not get the Coder's reasoning, its scratch notes, or the conversation that led to the change. It gets the original task, the Planner's plan, the diff, the test output, and read access to the whole repository.
      </p>
      <p>
        That sounds like we are throwing information away, and we are. Every bit of the Coder's reasoning we hand over is a bit of the Coder's point of view the Reviewer inherits. The value of a second reader comes from not sharing the first reader's assumptions, so we protect that on purpose.
      </p>
      <ArticleCode name=".agents/review.yml" code={REVIEW_YML} />
      <p>
        Teams use <code>block_on</code> to tell the Reviewer where they are least willing to be surprised. Outside those areas it still comments; inside them, it can stop the task. More on that next.
      </p>

      <h2 id={h(4).id}>{h(4).label}</h2>
      <p>
        Our first Reviewer only wrote a summary at the end. It was polite and mostly ignored, by the agents and by us. Comments that cannot change anything are decoration. Since{' '}
        <Link to="/changelog" hash="v2-4">
          version 2.4
        </Link>{' '}
        the Reviewer comments on exact lines and can <b>block</b> a task: the work goes back to the Coder with the comment attached, and it cannot reach your review until the comment is answered or you overrule it.
      </p>
      <p>Try it below. Switch the Reviewer off and see what would have shipped.</p>
      <ReviewerSwitch />
      <p>
        Blocking is powerful, so we were careful about when it happens. The Reviewer blocks only when it can point at a line and say what will go wrong. Style preferences, naming and “I would have done it differently” become ordinary comments that travel with the pull request to GitHub. And you can always overrule it: the reason is written in plain words, and one click sends the task to review anyway.
      </p>
      <div className="aside">
        <b>A note on disagreement.</b> Sometimes the Coder pushes back, and sometimes it is right. The Reviewer is told that being argued out of a comment is a good outcome, not a loss. The thread shows the whole exchange, so you can see why a comment was dropped.
      </div>

      <h2 id={h(5).id}>{h(5).label}</h2>
      <p>
        A second reader is not free. On a typical task the Reviewer adds two to four minutes and a modest share of the model usage, more on large diffs where it reads surrounding files. When a review sends work back, the task takes longer again.
      </p>
      <p>We think the trade is clearly worth it, and the reason is where problems get caught. Here is how it looked across a sample of tasks we ran internally while building 2.4.</p>
      <CaughtChart />
      <p>
        The bar that matters most is the last one. Every problem the agents catch is one you do not have to find while reviewing, which means your review can be about judgment, not hunting. That is the whole promise of handing work to agents, and it only holds if what arrives in front of you has already been read by someone other than its author.
      </p>

      <h2 id={h(6).id}>{h(6).label}</h2>
      <p>If you build with agents, ours or anyone else's, these are the lessons we would pass on:</p>
      <ol className="takeaways">
        <li>
          <span>
            <b>Separate the writer from the reader.</b> Same model, different context. What the reviewer does not know is what makes it useful.
          </span>
        </li>
        <li>
          <span>
            <b>Give review teeth, then limits.</b> Comments that can block get read. Blocks need a line, a reason, and a person who can overrule them.
          </span>
        </li>
        <li>
          <span>
            <b>Tell it where you hate surprises.</b> A short list of areas like money, auth and migrations does more than a long style guide.
          </span>
        </li>
        <li>
          <span>
            <b>Keep the human at the end.</b> Nothing reaches the repository until a person opens the pull request. The agents' job is to make that decision easy, not to make it.
          </span>
        </li>
      </ol>
      <p>
        The one-cent bug is a test case now. It runs on every change to the Reviewer, and it has not slipped through since. To set up review rules for your own repository, start with{' '}
        <Link to="/docs" hash="agents">
          the agents section of the docs
        </Link>
        .
      </p>
      <p className="endnote">Figures 2 and 3 use example and sample data to illustrate the approach; they are not a benchmark. Thanks to everyone who sent us the tasks that broke earlier versions of the Reviewer.</p>
    </article>
  )
}
