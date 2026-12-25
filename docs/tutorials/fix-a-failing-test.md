# Fix a failing test

**You will:** ask the agent to fix a failing test, and see the harness refuse to call it done until the test passes in its own run.

1. Open the project: `cd ~/your-project && opencode`.
2. Describe the failure, not the fix:

   ```
   the checkout total test fails since yesterday, find the cause and fix it
   ```

3. Watch the work. The agent runs the test, reads the code and the recent changes, edits, and runs the test again. Each command shows
   as a tool call; in Linux it runs inside the sandbox.
4. When the agent says it is done, the harness runs the project's checks itself. If they fail, the failure is classified (for example
   `test_failed`) and the agent corrects the work against the output and tries again. See [failures and recovery](../harness/failures-and-recovery.md).
5. Type `/report`. It lists the checks that ran and whether they passed. A claim like "all tests pass" with no passing run behind it is
   listed as *Not backed by a run*.

**If it goes wrong:** `/recovery` shows a task that could not be finished, its failure kind and what is being done. `ctrl+x u` undoes
the last message and its file changes.

**Tip:** if the project has no test command the harness can find, say which one to use: `run the tests with npm test -- checkout`.
