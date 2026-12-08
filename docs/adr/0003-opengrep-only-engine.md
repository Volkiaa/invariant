# Opengrep is the only engine

Opengrep (the LGPL fork of Semgrep CE) is the only parser and checker: it runs the compiled rules and also the extractors that build the fact index. It is the only open option with taint analysis, which the Flow kind needs; ast-grep has no data flow, CodeQL's license excludes private repos without GitHub Advanced Security, and our own engine would mean maintaining a static analyzer. Every Opengrep call goes through the `engine` module, which pins the version, so a change of engine touches one module.
