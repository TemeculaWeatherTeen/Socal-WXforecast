// Publish a complete static-site snapshot to the gh-pages worktree after each completed forecast hour.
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
  log(`hour +${hour}: published website update to gh-pages`);
}
