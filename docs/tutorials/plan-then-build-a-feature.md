# Plan, then build a feature

**You will:** plan a feature read-only, then build it, possibly with helper agents you can watch.

1. Press `shift+tab` until the line under the prompt says **Plan**. The Plan agent reads and plans but does not change files.
2. Ask for a plan:

   ```
   plan CSV export for the reports page: where the code goes, what to test, what could break
   ```

3. Read the plan. Ask follow-ups until it is right (`what about very large reports?`).
4. Press `shift+tab` to go back to **Build**, then:

   ```
   do it
   ```

5. If the work has separate parts, the executive may split it across helpers, each with its own files and skill. Open `/board` to see
   them and their state. `/floor` shows every agent of the chain; `s` on one lets you type to it. `/why` explains how the work was split.
6. When it finishes, the checks run, and for risky work an independent verifier reviews it. `/report` shows the result;
   `/artifacts` lists files it made.

**Control it:** `/exec-mode` forces a mode for the session (for example `direct` for one agent only, or `quality_first` for extra
review). `/stop-all` stops everything. See [orchestration](../harness/orchestration.md).
