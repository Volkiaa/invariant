# The enforcement path never calls an LLM
Scope: src/engine/**, src/compilers/**, src/baseline/**, src/schema/**, src/action/**, src/cli/commands/check*, src/mcp/**
No file in scope imports from `src/llm/` or from an LLM SDK (`@anthropic-ai/sdk`, `openai`). Violation: `src/action/run.ts` imports `../llm/provider.js` to explain a violation.
