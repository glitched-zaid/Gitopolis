#!/usr/bin/env node
// gitopolis analyzer: turns a git repo into city.json (no dependencies, needs git + Node 18+)
//
//   node analyze.mjs [repoPath] [-o city.json] [--frames 150] [--max-files 2000]
//
// Output shape:
//   meta   { repo, commits, frames, generated }
//   frames [{ date, msg, hash }]                 one per timeline step (commits are bucketed)
//   files  [{ path, dir, cx, loc: [[frame, lines], ...] }]   lines == 0 means demolished
//   edges  [[fromFileIndex, toFileIndex], ...]   import graph at HEAD

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, posix, basename } from 'node:path';

// ---------- args ----------
const argv = process.argv.slice(2);
const opt = { out: 'city.json', frames: 150, maxFiles: 2000 };
let repoArg = '.';
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '-o' || a === '--out') opt.out = argv[++i];
  else if (a === '--frames') opt.frames = +argv[++i];
  else if (a === '--max-files') opt.maxFiles = +argv[++i];
  else if (a === '-h' || a === '--help') { console.log('usage: analyze.mjs [repoPath] [-o city.json] [--frames 150] [--max-files 2000]'); process.exit(0); }
  else repoArg = a;
}
const repo = resolve(repoArg);
const git = (...args) => execFileSync('git', ['-c', 'core.quotepath=false', '-C', repo, ...args], { encoding: 'utf8', maxBuffer: 1 << 30 });

try { git('rev-parse', '--git-dir'); } catch { console.error(`not a git repository: ${repo}`); process.exit(1); }

// ---------- what counts as code ----------
const SKIP = /(^|\/)(node_modules|vendor|dist|build|\.git|__pycache__|\.next|coverage)\//;
const SKIP_FILE = /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock|\.min\.(js|css)|\.map|\.(png|jpe?g|gif|svg|ico|webp|pdf|woff2?|ttf|zip|gz|mp4|mp3|snap))$/i;
const keep = (p) => !SKIP.test(p) && !SKIP_FILE.test(p);

// ---------- history ----------
console.error('reading history...');
const raw = git('log', '--reverse', '-M', '--numstat', '--format=@@@%H|%aI|%s');
const commits = [];
let cur = null;
for (const line of raw.split('\n')) {
  if (line.startsWith('@@@')) {
    const [hash, date, ...m] = line.slice(3).split('|');
    cur = { hash, date: date.slice(0, 10), msg: m.join('|'), changes: [] };
    commits.push(cur);
  } else if (line && cur) {
    const [a, d, ...p] = line.split('\t');
    if (a === '-') continue; // binary
    cur.changes.push({ add: +a, del: +d, path: p.join('\t') });
  }
}
const live = commits.filter((c) => c.changes.length);
if (!live.length) { console.error('no file changes found'); process.exit(1); }

const nFrames = Math.min(opt.frames, live.length);
const frameOf = (i) => Math.floor((i * nFrames) / live.length);
const frames = Array.from({ length: nFrames }, () => null);

// "src/{a => b}/x.js" or "old => new"  ->  [oldPath, newPath]
function parseRename(p) {
  if (!p.includes(' => ')) return [p, p];
  const m = p.match(/^(.*)\{(.*) => (.*)\}(.*)$/);
  if (m) {
    const join = (mid) => (m[1] + mid + m[4]).replace(/\/\//g, '/');
    return [join(m[2]), join(m[3])];
  }
  const [o, n] = p.split(' => ');
  return [o, n];
}

const files = new Map(); // path -> { loc, series: Map(frame -> lines) , alive }
live.forEach((c, i) => {
  const f = frameOf(i);
  frames[f] = { date: c.date, msg: c.msg, hash: c.hash.slice(0, 7) };
  for (const ch of c.changes) {
    const [oldP, newP] = parseRename(ch.path);
    let rec = files.get(oldP);
    if (oldP !== newP) {
      if (rec) { files.delete(oldP); files.set(newP, rec); rec.renamed = true; }
      rec = files.get(newP);
    }
    if (!keep(newP)) continue;
    if (!rec) { rec = { loc: 0, series: new Map() }; files.set(newP, rec); }
    rec.loc = Math.max(0, rec.loc + ch.add - ch.del);
    if (ch.add === 0 && rec.loc === 0) rec.series.set(f, 0); // deleted
    else rec.series.set(f, rec.loc);
  }
});
for (let i = 0; i < frames.length; i++) frames[i] ??= frames[i - 1] ?? { date: '', msg: '', hash: '' };

// ---------- HEAD snapshot: reconcile line counts, complexity, imports ----------
const head = new Set(git('ls-files').split('\n').filter(Boolean));
const CX = /\b(if|else if|for|while|case|catch|elif|except)\b|&&|\|\||\?\s|\?\?/g;
const JS = /\.(m?[jt]sx?|cjs)$/, PY = /\.py$/;
const text = new Map();

let list = [];
for (const [path, rec] of files) {
  const alive = head.has(path);
  if (!alive && !rec.series.size) continue;
  const series = [...rec.series.entries()].sort((a, b) => a[0] - b[0]);
  if (alive) {
    let n = rec.loc, cx = 0;
    const abs = resolve(repo, path);
    if (existsSync(abs)) {
      try {
        const t = readFileSync(abs, 'utf8');
        n = t.split('\n').length;
        if (JS.test(path) || PY.test(path)) { text.set(path, t); cx = (t.match(CX) || []).length; }
      } catch {}
    }
    // snap the last point to the real size so the city ends the right height
    if (series.length) series[series.length - 1][1] = n;
    else series.push([0, n]);
  }
  // not in HEAD: the last change was the deletion, so the building is demolished there
  if (!alive && series.length) series[series.length - 1][1] = 0;
  list.push({ path, alive, series, cx: 0, peak: Math.max(...series.map((s) => s[1])) });
  if (alive) list[list.length - 1].cx = (text.has(path) ? (text.get(path).match(CX) || []).length : 0);
}
// huge repos: keep the biggest buildings
if (list.length > opt.maxFiles) {
  list.sort((a, b) => b.peak - a.peak);
  list = list.slice(0, opt.maxFiles);
  console.error(`trimmed to the ${opt.maxFiles} largest files`);
}
list.sort((a, b) => a.path.localeCompare(b.path));
const index = new Map(list.map((f, i) => [f.path, i]));

// ---------- import graph (JS/TS + Python) ----------
const EXT = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js', '/index.mjs'];
const JS_IMP = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\(\s*['"]([^'"]+)['"]\s*\)/g;
const PY_IMP = /^\s*(?:from\s+(\.*[\w.]*)\s+import|import\s+([\w.]+))/gm;
const edgeSet = new Set();
const edges = [];
const link = (a, b) => {
  if (a === b || b === undefined) return;
  const k = a + ',' + b;
  if (!edgeSet.has(k)) { edgeSet.add(k); edges.push([a, b]); }
};
for (const f of list) {
  const t = text.get(f.path);
  if (!t) continue;
  const dir = posix.dirname(f.path);
  const from = index.get(f.path);
  if (JS.test(f.path)) {
    for (const m of t.matchAll(JS_IMP)) {
      const spec = m[1] || m[2] || m[3] || m[4];
      if (!spec || !spec.startsWith('.')) continue;
      const base = posix.normalize(posix.join(dir, spec));
      for (const e of EXT) if (index.has(base + e)) { link(from, index.get(base + e)); break; }
    }
  } else if (PY.test(f.path)) {
    for (const m of t.matchAll(PY_IMP)) {
      const spec = m[1] ?? m[2];
      if (!spec) continue;
      let base;
      if (spec.startsWith('.')) {
        const up = spec.match(/^\.+/)[0].length - 1;
        let d = dir;
        for (let i = 0; i < up; i++) d = posix.dirname(d);
        base = posix.join(d, spec.slice(up + 1).replace(/\./g, '/'));
      } else base = spec.replace(/\./g, '/');
      for (const e of ['.py', '/__init__.py']) if (index.has(base + e)) { link(from, index.get(base + e)); break; }
    }
  }
}

// ---------- write ----------
const out = {
  meta: {
    repo: basename(repo),
    commits: commits.length,
    frames: nFrames,
    files: list.length,
    generated: new Date().toISOString(),
  },
  frames,
  files: list.map((f) => ({
    path: f.path,
    dir: posix.dirname(f.path),
    cx: f.cx,
    loc: f.series,
  })),
  edges,
};
writeFileSync(opt.out, JSON.stringify(out));
console.error(`${out.meta.repo}: ${out.meta.files} files, ${nFrames} frames, ${edges.length} imports -> ${opt.out}`);
