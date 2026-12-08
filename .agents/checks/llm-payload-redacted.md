# Every LLM payload is redacted and contains no whole files
Scope: src/llm/**, src/miner/**
Each request to a provider goes through the redaction function before it is sent, and the payload holds fact-index entries and short snippets only, never a whole file's content. Violation: the miner calls `provider.complete()` with `readFileSync(path)` as the prompt.
