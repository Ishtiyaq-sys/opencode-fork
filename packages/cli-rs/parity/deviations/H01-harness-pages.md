# H01: the harness commands are menus and pages, not screens of their own

TypeScript: `opencode` has a screen of its own for each harness command (`/board`, `/doctor`, `/evolve`, `/center` and so
on), with live updates, tabs and keys for each action.

Rust: `opencode-native` has the same commands, built from three parts.

- A command that shows something opens one shared page. It reads the server route once when it opens and shows the reply as
  indented text; the page says that it is read only.
- A command that acts opens a menu of its actions, over the same server routes. What cannot be taken back asks for the same
  typed words as the terminal app, or for a confirmation whose first button is Cancel.
- `/harness` lists them all.

Smaller differences:

- `/config-raw` is another name of `/settings`, which keeps its id `opencode.settings`. `/web` stays an alias of `/pair`.
- `/search` searches the registries outside a session, without the web search. Inside a session it is another name of
  `/find`, "Find in session", as an experiment. The registry search has no `/find` here.
- `/view` switches animations in place of the linear view. `/perf` measures the screen loop, CPU and memory only.
- `/ultimate` has no control panel, and `/replay` lists a run's agents with their times instead of playing it.
- `/evolve` launches a candidate in a terminal of the session but does not bring that terminal to the front.
- `/project-plugins` approves for the server. This client loads no TypeScript plugins itself.
- `/recipe save` refuses a name that is taken, where the terminal app writes over it.

Not there: `/bot`, `/companion`, `/ethereal`, `/evolution` and `/lab`. They show and set up the animated companion, whose
drawing engine is JavaScript (`vendor/companion`) and has no Rust version.
