# Engineering rules

- The Go backend (`backend/`) owns discovery, read-only parsing/indexing, daemon IPC, and Syncthing orchestration. The TypeScript UI is in `frontend/`; the Rust/Tauri host is in `src-tauri/`.
- Respect task ownership boundaries. Coordinate changes to shared IPC/JSON contracts; keep new fields backward compatible.
- Agent source directories are read-only. Never create missing source roots, follow source symlinks, stage transcript copies for synchronization, or write locks/configuration into agent data. Store derived indexes in the private `.sync/` state directory.
- Keep status/list/preview requests responsive while background work runs. Status polling must use cached counts rather than recursively walking sources. Skip unchanged files by canonical path, agent, size, mtime, and parser/schema version; preserve incremental additions, changes, and deletions.
- Reuse parsing results and collect timestamps during parsing. Bound retained transcript memory and background read throughput. Perform SQLite/FTS changes in transactions, parse outside write transactions, and use indexed row IDs for FTS deletion. Read endpoints must open SQLite read-only. Do not rebuild or checkpoint the index as a side effect of a query.
- Treat indexing failures and concurrently changing source files as retryable; do not persist failed parses as successfully indexed content. Keep atomic cache replacement and schema migrations crash safe.
- Keep Syncthing file watching enabled with a periodic recovery scan. Reconciliation must avoid writing unchanged configuration. Never delete received archives when removing configuration or peers.
- Run `go test ./...` from `backend/` for backend changes. Add regression tests for substantive performance/accuracy fixes, including warm startup, changes/deletions, cancellation, and upgrades. Format changed Go files with `gofmt`.

## Versions and packaging

**Future packaging/builds MUST include the version number in the release package/artifact filenames.** Include it in ZIPs, setup EXEs, DMGs, DEBs, AppImages, tarballs, platform SHA-256 manifests, combined checksum manifests, and uploaded CI artifact names. Use `SessionAtlas-v<version>-<platform>-<arch>-<kind>.<extension>` (omit kind where unnecessary). Runtime executable/sidecar names may remain stable.

Keep the application version synchronized across all of:

- `frontend/src/version.ts`
- `frontend/package.json`
- `frontend/package-lock.json` (top level and root package)
- `src-tauri/Cargo.toml`
- `src-tauri/Cargo.lock` (the `session-atlas` package)
- `src-tauri/tauri.conf.json`
- `backend/internal/protocol/protocol.go` (`AppVersion`)

Do not bump versions without an explicit release/version task. Use `scripts/build-windows.ps1`, `scripts/build-macos.sh`, or `scripts/build-linux.sh` for native builds. On Windows, `-PackageOnly` validates existing packages and regenerates their SHA-256 manifest. CI must apply the versioned packaging step on every platform, regenerate checksums after renaming, and reject mismatched release tags. Platform scripts must emit versioned names directly. Packages must contain only application binaries, documentation, and licenses, never personal sessions, runtime configuration, archives, credentials, or `.sync/` state.
