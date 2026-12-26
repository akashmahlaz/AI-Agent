-- When a task first pushed its own branch. A branch that is already on
-- GitHub is only pushed to by the task that created it.
alter table conversations add column if not exists work_branch_pushed_at timestamptz;

-- Every task on a repo has its own branch: the one the person named, or
-- operon/<last 8 characters of the task id>, which is what the agent used
-- when none was named.
update conversations
   set work_branch = 'operon/' || right(id::text, 8)
 where repo is not null and repo <> '' and (work_branch is null or work_branch = '');

-- Tasks that already pushed that branch keep pushing it.
update conversations c
   set work_branch_pushed_at = coalesce(
         (select min(m.created_at) from messages m
           where m.conversation_id = c.id
             and jsonb_path_exists(
                   m.parts,
                   '$[*] ? (@.type == "tool-call-output-available" && @.toolName == "publish_changes" && @.result.pushed == true && @.result.branch == $b)',
                   jsonb_build_object('b', c.work_branch))),
         c.work_branch_pushed_at)
 where c.repo is not null and c.work_branch_pushed_at is null;
