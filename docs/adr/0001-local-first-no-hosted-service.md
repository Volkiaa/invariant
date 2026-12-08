# Local-first, no hosted service

Invariant ships as a CLI, a GitHub Action and an MCP server built from one package, and it has no hosted service. A hosted service would store customer source code and need accounts, auth and multi-tenancy, which doubles the attack surface of a security tool. Solo developers and teams both work from the files in their own repository.
