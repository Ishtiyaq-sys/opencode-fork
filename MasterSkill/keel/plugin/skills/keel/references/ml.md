# AI & machine learning (`ml`)

Static snapshot. Live provider status: `keel playbook ml` or `keel capabilities --domain ml`.

## Procedure
1. Hold out evaluation data before touching the model; report leakage checks.
2. Local GPU is 4 GB: small models only.

## Providers
- `skill/fine-tuning-with-trl`: SFT/DPO
- `skill/evaluating-llms-harness`: LLM evals
- `skill/llama-cpp`: local inference
- `skill/faiss`: vector search
- `fastembed (Keel tools venv)`: local embeddings

## Verify with
`keel check data`

## Needs the user's go-ahead
downloading large models, paid APIs
