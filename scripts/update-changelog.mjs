#!/usr/bin/env node
/**
 * Rebuild docs/changelog.html from commit history across the five GallaOS repos.
 * Only the marked generated region is replaced. Commit links always point to
 * the repository that supplied the commit; identical SHAs are de-duplicated.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TARGET = path.join(ROOT, "docs", "changelog.html");
const TZ = process.env.TZ_NAME || "UTC";
const SKIP_MERGES = (process.env.SKIP_MERGES || "true") !== "false";
const SINCE = process.env.SINCE || "";
const MAX_PAGES = Number(process.env.MAX_PAGES || 20);
const START = "<!-- COMMITS:START -->";
const END = "<!-- COMMITS:END -->";
const REPOS = [
  { name: "GallaOS", slug: "GallaOS/GallaOS" },
  { name: "Gallium", slug: "GallaOS/GallaOS-Gallium" },
  { name: "Radon", slug: "GallaOS/GallaOS-Radon" },
  { name: "Argon", slug: "GallaOS/GallaOS-Argon" },
  { name: "Xenon", slug: "GallaOS/GallaOS-Xenon" },
];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

async function fetchRepo(repo) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "gallaos-website-changelog",
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const qs = new URLSearchParams({ per_page: "100", page: String(page) });
    if (SINCE) qs.set("since", SINCE);
    const response = await fetch(`https://api.github.com/repos/${repo.slug}/commits?${qs}`, { headers });
    if (!response.ok) {
      throw new Error(`${repo.slug}: GitHub API ${response.status} ${response.statusText}: ${await response.text()}`);
    }
    const batch = await response.json();
    all.push(...batch.map((c) => ({ ...c, repo })));
    if (batch.length < 100) break;
  }
  return all;
}

const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const dayLabel = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "long", day: "numeric" });
const timeLabel = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });

function render(raw) {
  const seen = new Set();
  const commits = raw.map((c) => ({
    sha: c.sha,
    repo: c.repo,
    title: (c.commit.message || "").split("\n")[0].trim(),
    date: new Date(c.commit.author?.date || c.commit.committer.date),
    author: c.commit.author?.name || c.author?.login || "",
    parents: (c.parents || []).length,
  })).filter((c) => {
    if (!c.title || Number.isNaN(c.date.getTime()) || (SKIP_MERGES && c.parents > 1) || seen.has(c.sha)) return false;
    seen.add(c.sha);
    return true;
  }).sort((a, b) => b.date - a.date);

  if (!commits.length) throw new Error("No commits returned; refusing to blank the changelog.");
  const days = new Map();
  for (const commit of commits) {
    const key = dayKey.format(commit.date);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(commit);
  }

  let body = "";
  for (const [key, list] of days) {
    body += `\n            <section class="commit-day" data-date="${key}">\n`;
    body += `              <h3 class="commit-date"><time datetime="${key}">${dayLabel.format(list[0].date)}</time><span class="commit-count">${list.length} ${list.length === 1 ? "commit" : "commits"}</span></h3>\n`;
    body += "              <ul class=\"commits\">\n";
    for (const c of list) {
      const short = c.sha.slice(0, 7);
      const tip = `${c.author ? c.author + " · " : ""}${timeLabel.format(c.date)} ${TZ} · ${c.repo.name}`;
      const title = esc(c.title).replace(/\(#(\d+)\)/g, (_, n) => `(<a href="https://github.com/${c.repo.slug}/pull/${n}">#${n}</a>)`);
      body += `                <li title="${esc(tip)}"><span class="msg">${title}</span><span class="repo-tag">${esc(c.repo.name)}</span><a class="sha" href="https://github.com/${c.repo.slug}/commit/${c.sha}">${short}</a></li>\n`;
    }
    body += "              </ul>\n            </section>\n";
  }

  const repos = REPOS.map((r) => `<a href="https://github.com/${r.slug}/commits">${r.name}</a>`).join(", ");
  const summary = `<p class="commit-summary"><b>${commits.length}</b> ${commits.length === 1 ? "commit" : "commits"} across <b>${days.size}</b> ${days.size === 1 ? "day" : "days"}. Latest: <time datetime="${commits[0].date.toISOString()}">${dayLabel.format(commits[0].date)}</time>. Generated automatically from ${repos}.</p>`;
  return { body, summary };
}

const html = fs.readFileSync(TARGET, "utf8");
const start = html.indexOf(START);
const end = html.indexOf(END);
if (start < 0 || end < 0 || end < start) throw new Error(`Markers ${START} / ${END} not found in ${TARGET}`);
const raw = (await Promise.all(REPOS.map(fetchRepo))).flat();
const { body, summary } = render(raw);
const next = html.slice(0, start + START.length) + `\n            ${summary}\n` + body + "            " + html.slice(end);
if (next === html) console.log("Changelog already up to date.");
else { fs.writeFileSync(TARGET, next); console.log(`Changelog updated with ${raw.length} fetched commits across ${REPOS.length} repositories.`); }
