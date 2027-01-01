-- A task works on the branch the person picked. The branch name every task
-- was given at its start goes where it was never used: not on GitHub, and
-- made from the task's id rather than typed by a person. A pull request
-- still gets a branch of its own, when it is opened.
update conversations
   set work_branch = null
 where work_branch_pushed_at is null
   and pr_number is null
   and right(work_branch, 8) = right(id::text, 8);
