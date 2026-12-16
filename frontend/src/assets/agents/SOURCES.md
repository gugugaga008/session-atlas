# Agent brand SVG sources

All files in this directory are vendored offline copies of the official
product marks. They are compiled into the frontend bundle by Vite (`?raw`);
the app never requests these assets from a CDN at runtime.

| File | Agent | Source | Upstream license |
| --- | --- | --- | --- |
| `claude-color.svg` | Claude Code | [`@lobehub/icons-static-svg`](https://www.npmjs.com/package/@lobehub/icons-static-svg) 1.107.0 → `icons/claude-color.svg` | MIT |
| `openai.svg` | Codex (OpenAI) | `@lobehub/icons-static-svg` 1.107.0 → `icons/openai.svg` | MIT |
| `deepseek-color.svg` | DSH (DeepSeek Harness) | `@lobehub/icons-static-svg` 1.107.0 → `icons/deepseek-color.svg` | MIT |
| `gemini-color.svg`, `ollama.svg` | Google Gemini, Ollama | `@lobehub/icons-static-svg` 1.107.0 → `icons/` (same filenames) | MIT |
| `qwen-color.svg`, `kimi-color.svg`, `azure-color.svg`, `openrouter.svg` | Qwen, Kimi, Microsoft Azure, OpenRouter | `@lobehub/icons-static-svg` 1.107.0 → `icons/` (same filenames) | MIT |
| `antigravity-color.svg`, `antigravity.svg` | Antigravity | `@lobehub/icons-static-svg` 1.107.0 → `icons/antigravity-color.svg`, `icons/antigravity.svg` | MIT |
| `pi.svg` | Pi | <https://pi.dev/logo.svg> (`mariozechner/pi-mono`) | Official product mark, fetched once and committed here |

`openai.svg` and `antigravity.svg` use `currentColor`; the `.agent-icon-chip`
container supplies a high-contrast foreground per theme. `antigravity-color.svg`
defines `<mask>`/`<filter>` ids, so `src/agents.ts` renames every id and
`url(#...)` reference per rendered instance.
