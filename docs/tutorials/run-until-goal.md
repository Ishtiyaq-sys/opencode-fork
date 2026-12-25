# Run until a goal is met

**You will:** give the session a goal and let it keep working until a second agent proves the goal is true.

1. State the goal as something that can be checked:

   ```
   /goal all tests in packages/api pass and the type check is clean
   ```

2. The session works in rounds. After each round a second agent, which did not do the work, looks for the proof itself (it runs the
   tests and the type check). What it finds wrong is repaired and checked again.
3. Control it:

   | Command | Does |
   | --- | --- |
   | `/goal` | Shows the current goal and its state |
   | `/goal pause` | Pauses it; the session stops working on it |
   | `/goal resume` | Goes on |
   | `/goal clear` | Drops the goal |

4. The goal ends only when the proof is found.

**Write good goals:** name what must be true and how to see it ("`npm test` passes", "the page loads without console errors"), not
what to do. A vague goal ("make it better") cannot be proven. If the service restarts, goals left by the old process are paused; resume
them with `/goal resume`.
