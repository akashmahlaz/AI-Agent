-- Tasks on the default branch under the old name keep their work on the new one.
update conversations
   set work_branch = 'lovecode/' || right(id::text, 8)
 where work_branch = 'operon/' || right(id::text, 8);
