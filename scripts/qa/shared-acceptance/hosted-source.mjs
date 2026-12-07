import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Blocked, requireThat } from './core.mjs';

// Reuse the guard of the exact application under test. Never add a Preview branch to a
// product allowlist just because the separately maintained test runner needs to test it.
export function verifyPinnedCheckout(checkout, sha) {
  requireThat(typeof checkout === 'string' && /^[a-f0-9]{40}$/.test(sha), 'Pinned app checkout required');
  const cwd = resolve(checkout);
  const git = args => execFileSync('git', ['--no-optional-locks', '-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    requireThat(git(['rev-parse', 'HEAD']) === sha, 'App checkout SHA mismatch');
    requireThat(/^https:\/\/github\.com\/rock7652-beep\/steamfoot-booking(?:\.git)?$/.test(git(['remote', 'get-url', 'origin'])), 'App checkout repository mismatch');
    requireThat(git(['status', '--porcelain', '--untracked-files=all', '--', 'scripts']) === '', 'App guard sources must be clean');
    git(['ls-files', '--error-unmatch', 'scripts/sports-shared-card-preview-scope.mjs']);
    return cwd;
  } catch { throw new Blocked('Verified clean application guard checkout unavailable'); }
}
export async function pinnedPreviewValidator(manifest, env, evidence) {
  requireThat(manifest.target?.profile === 'hosted' && ![env.NODE_ENV, env.VERCEL_ENV, env.ENVIRONMENT].includes('production'), 'Pinned guard is Preview-only');
  const t = manifest.target, d = evidence?.vercel;
  requireThat(evidence?.sha === t.sha && evidence?.deploymentId === t.deploymentId && d?.id === t.deploymentId && d?.target !== 'production' && d?.gitSource?.sha === t.sha && d?.meta?.githubCommitRef === evidence?.branch, 'Verified deployment source required before loading an app guard');
  const cwd = verifyPinnedCheckout(env.QA_APP_SOURCE_CHECKOUT, t.sha);
  const url = pathToFileURL(resolve(cwd, 'scripts/sports-shared-card-preview-scope.mjs'));
  url.searchParams.set('verifiedSha', t.sha);
  const guardModule = await import(url.href);
  requireThat(typeof guardModule.assertSportsSharedCardPreviewEnvironment === 'function', 'Native app Preview validator unavailable');
  return guardModule.assertSportsSharedCardPreviewEnvironment;
}
