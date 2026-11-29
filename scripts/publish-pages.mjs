// Save a complete static-site snapshot to the gh-pages branch after each completed forecast hour,
// then (in GitHub Actions) start the workflow named by PAGES_WORKFLOW to deploy it to GitHub Pages.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export async function publishPages(siteDir, publishDir, hour, log = console.log) {
  const src = path.resolve(siteDir), dst = path.resolve(publishDir);
  if (!fs.existsSync(src) || !fs.existsSync(dst)) throw new Error(`publish paths missing: ${src} / ${dst}`);

  // Keep the worktree's .git marker; replace all published website files with the latest snapshot.
  for (const name of fs.readdirSync(dst)) {
    if (name === '.git') continue;
    fs.rmSync(path.join(dst, name), { recursive: true, force: true });
  }
  for (const name of fs.readdirSync(src)) {
    fs.cpSync(path.join(src, name), path.join(dst, name), { recursive: true });
  }

  const git = args => execFileSync('git', ['-C', dst, ...args], { stdio: 'pipe' });
  git(['add', '-A']);
  try {
    git(['diff', '--cached', '--quiet']);
    log(`hour +${hour}: website already matches published files`);
    return;
  } catch {}
  git(['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
       'commit', '-m', `Publish forecast through hour +${hour}`]);
  git(['push', 'origin', 'gh-pages']);
  log(`hour +${hour}: pushed website snapshot to gh-pages`);

  const workflow = process.env.PAGES_WORKFLOW;
  if (!workflow) return;
  try {
    execFileSync('gh', ['workflow', 'run', workflow, '--ref', process.env.GITHUB_REF_NAME || 'main'], { stdio: 'pipe' });
    log(`hour +${hour}: started the GitHub Pages deployment`);
  } catch (e) {
    // a failed dispatch must not kill a long forecast; the next hour deploys the newer snapshot anyway
    log(`::warning::hour +${hour}: could not start ${workflow}: ${String(e.stderr || e.message).trim()}`);
  }
}
