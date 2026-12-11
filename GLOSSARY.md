# Invariant

Invariant mines the security rules that a repository already follows, lets a human confirm them, and enforces them deterministically on every change.

## Language

**Candidate**:
A rule that the miner proposes and that no human has confirmed yet.
_Avoid_: suggestion, proposal, finding

**Invariant**:
A confirmed security rule of one repository, stored in the repository and reviewed like code.
_Avoid_: rule, policy, check

**Invariant kind**:
One of the four fixed shapes an invariant can take: Guard, Flow, Order, Forbidden.
_Avoid_: type, category

**Guard**:
An invariant kind: every handler in a scope calls a given guard.

**Guard method**:
An optional HTTP method list on a guard that limits its targets to handlers of those methods.
_Avoid_: filter, verb

**Flow**:
An invariant kind: data from a given source never reaches a given sink.

**Order**:
An invariant kind: a given call happens before another given call.

**Forbidden**:
An invariant kind: a given call never appears in a scope.

**Compiled rule**:
The Opengrep rule generated from one invariant.
_Avoid_: semgrep rule, query

**Violation**:
A place in the code where an invariant does not hold.
_Avoid_: finding, issue, alert

**Outlier**:
A violation that the miner finds in existing code while it mines.

**Fact index**:
The deterministic list of facts that the extractors take from the code (routes, handlers, the calls inside each handler, log calls, request sources). The miner gives it to the LLM.
_Avoid_: AST dump, code map

**Support**:
The number of targets in an invariant's scope where the invariant holds, out of all its targets ("47 of 48 handlers"). Opengrep measures it, never the LLM.
_Avoid_: confidence, score

**Baseline**:
The list of outliers that existed when an invariant was confirmed. CI does not fail on them, and they stay visible until someone fixes them.
_Avoid_: allowlist, suppressions

**Stale invariant**:
An invariant whose scope matches zero targets, so it protects nothing. CI fails on it.
_Avoid_: dead rule, orphan
