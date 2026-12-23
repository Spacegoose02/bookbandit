# AI assistant connection changes

- 2026-12-23: Grown-ups can connect AI assistants such as Claude over MCP, read-only: library search, book details, reading progress, highlights and shelves. OAuth sign-in with a consent page (`/connect`), Settings → AI assistants to disconnect, Admin → Connections → AI assistants to turn it on (off by default). Each connection acts as one person and goes through the content lock. New tables in migration `0022_assistants`. How it works: [apps/server/src/assistants/README.md](../../apps/server/src/assistants/README.md). (this PR)
