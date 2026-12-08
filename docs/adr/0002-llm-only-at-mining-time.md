# The LLM runs only at mining time

The LLM only proposes candidates from a deterministic fact index; Opengrep measures each candidate's support and outliers, and enforcement in CI never calls an LLM. A rule that cannot compile to one of the four invariant kinds is dropped, not checked by an LLM. This keeps CI fast, free, reproducible and trusted, at the cost of rules that only an LLM could check.
