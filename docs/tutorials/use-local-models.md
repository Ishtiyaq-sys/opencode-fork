# Use local models

**You will:** run models on your own computer with Ollama, add other local servers, and choose which model does what.

## Ollama

1. Install [Ollama](https://ollama.com) and pull a model that can call tools, for example `ollama pull qwen3`.
2. Leave Ollama running on its usual address, `http://127.0.0.1:11434`.
3. In OpenCode, open `/models`. Ollama's models appear by themselves. Pick one.

Everything then stays on your machine, except web search if you use it.

## Other local servers

`/add-model` adds a local server, an endpoint or a key: LM Studio, LiteLLM or any OpenAI-compatible server. It shows what it finds
running and offers to use its models.

## A model per kind of work

Local models are often good at small jobs and weaker at planning. `/task-models` lets you mix:

```
/task-models code ollama/qwen3
/task-models plan anthropic/claude-sonnet-5-6
/task-models verify anthropic/claude-sonnet-5-6
```

`/task-models` alone shows every choice on one page. `/task-models <kind> none` clears one, `/task-models reset` clears all. Kinds are
plan, code, debug, test, review, verify, research, write and chat. See [models and routing](../harness/models-and-routing.md).
