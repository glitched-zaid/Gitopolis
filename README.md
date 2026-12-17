# gitopolis

Turn any git repo into a 3D city you can fly around and replay through time.

- **Buildings** are files. Height is lines of code.
- **Districts** are folders, laid out as a treemap.
- **Roads** are imports between files.
- **Glow** is recent activity: files edited in the last few steps heat up from slate to amber to red.
- **Timeline** replays the repo's history. Buildings rise, grow, and get demolished as you scrub.

**Live demo:** https://YOUR-USERNAME.github.io/gitopolis/viewer/ (the Express repo's history, 2009 to now)

<!-- Put a GIF of the city growing here. It is the most important line in this README. -->

## Try it on your own repo

```bash
git clone https://github.com/YOUR-USERNAME/gitopolis && cd gitopolis
node analyze.mjs /path/to/your/repo -o city.json
npx serve .            # then open http://localhost:3000/viewer/
```

In the viewer, click **Open city.json** or drag the file onto the page. You can also link to a file with `viewer/?city=https://example.com/city.json`.

Needs Node 18+ and git. The analyzer has no dependencies.

## Analyzer options

```bash
node analyze.mjs [repoPath] [-o city.json] [--frames 150] [--max-files 2000]
```

- `--frames` caps the number of timeline steps. Commits are grouped to fit.
- `--max-files` keeps only the largest files in very big repos.

## How it works

- **History:** `git log --numstat -M` gives per-file line counts over time, including renames and deletions.
- **HEAD snapshot:** real line counts and a rough complexity score from branch keywords.
- **Imports:** JS/TS (`import`, `require`, dynamic `import()`) and Python (`import`, `from`), resolved to files inside the repo.
- **Layout:** computed once from each file's peak size, so buildings never jump around while you scrub history.

## city.json

```
meta    { repo, commits, frames, files }
frames  [{ date, msg, hash }]
files   [{ path, dir, cx, loc: [[frame, lines], ...] }]   // lines 0 = demolished; value holds until the next entry
edges   [[fromFileIndex, toFileIndex], ...]
```

## Roadmap

- tree-sitter parsers for accurate complexity and more languages
- Road routing that avoids spaghetti
- GitHub Action that publishes a city for your repo on every push
- Camera fly-to on click, and a search box

## License

MIT
