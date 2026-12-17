# gitopolis

Turn any git repo into a city: files are buildings, folders are districts, imports are roads, recent edits glow, and a timeline replays history.

## Analyze a repo

```bash
node analyze.mjs /path/to/repo -o city.json
node analyze.mjs . --frames 200 --max-files 1500
```

Needs Node 18+ and git. No dependencies.

## What it reads

- **History:** `git log --numstat -M` gives per-file line counts over time, including renames and deletions. Commits are bucketed into at most `--frames` timeline steps.
- **HEAD snapshot:** real line counts and a rough complexity score (branch keywords).
- **Imports:** JS/TS (`import`, `require`, dynamic `import()`) and Python (`import`, `from`), resolved to files in the repo.

## city.json

```
meta    { repo, commits, frames, files }
frames  [{ date, msg, hash }]
files   [{ path, dir, cx, loc: [[frame, lines], ...] }]   // lines 0 = demolished; value holds until the next entry
edges   [[fromFileIndex, toFileIndex], ...]
```

## Roadmap

- Viewer loads `city.json` (drag and drop)
- tree-sitter parsers for accurate complexity and more languages
- Road routing that avoids spaghetti
