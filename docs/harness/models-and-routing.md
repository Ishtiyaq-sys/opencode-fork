# Models and routing

## Where models come from

| Source | How |
| --- | --- |
| Free OpenCode models | Built in. The default until you pick a model, so it works before you connect anything |
| OpenCode Go and paid OpenCode models | `/connect`, or `OPENCODE_API_KEY` |
| Other providers | `/connect` or `/setup`, or their key variables (see [environment variables](../reference/environment-variables.md)) |
| Ollama | Found by itself at `http://127.0.0.1:11434` |
| Other local or OpenAI-compatible servers | `/add-model` |
| Subscriptions and free accounts | `/omniroute`, through the local [OmniRoute](../omniroute.md) gateway |

> [!CAUTION]
> Routing a paid subscription (Claude, ChatGPT, Gemini, Copilot, Cursor and others) through OmniRoute can break that provider's
> terms, and providers have suspended accounts for it. Do not connect an account you cannot afford to lose.

Models of an OmniRoute account you removed or disconnected leave the list, even if your settings name them.

## Choosing models

- `/models` (or `ctrl+x m`) picks the model for this chat. A model picked here is kept for the chat, whatever the rules say.
- `/default-model` sets the model for everything without a rule.
- `/task-models` sets a model per kind of work: plan, code, debug, test, review, verify, research, write, chat.
  `/task-models debug haiku` sets one, `/task-models debug none` clears it, `/task-models reset` clears all.
- `ctrl+t` cycles a model's variants, such as reasoning effort.

The choices are saved in `experimental.task_models` and `model`.

## Switching by itself

**Off by default.** Nothing moves your work to another model unless you allow it.

- `/auto-model on` lets the harness move to another model, a stronger tier or a higher effort after a failure.
- `experimental.fallback_model` names the first stand-in; with `/auto-model` on, a step switches to it from its third attempt when the
  first two failed on the model.
- When a quota is used up and `/auto-model` is off, the chat stops and says so; pick another model with `/models`. With it on, the
  harness goes on with the first other model in your settings that uses another account, and says so.

OmniRoute's own fallback on used-up quotas and failed calls is **Experimental**. How the harness reacts to each failure is in
[failures and recovery](failures-and-recovery.md).
