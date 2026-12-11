#!/usr/bin/env node
/**
 * sync-upstream-deplao.js
 *
 * Safely synchronizes the latest upstream commits from https://github.com/babyvibe/deplao-builder.git
 * into Zago Care WITHOUT losing Go Media Vietnam branding, Lark support webhook, realtime dual-repo
 * updater (GoTekIT/zago-care + gomediait/zago-full-app), 3-platform builds (Windows / macOS Intel /
 * macOS Apple Silicon), or landing page.
 *
 * Usage:
 *   node scripts/sync-upstream-deplao.js [--check-only] [--rebrand-only]
 */

'use strict';

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const UPSTREAM_URL = 'https://github.com/babyvibe/deplao-builder.git';

// Files owned exclusively by Zago Care (never overwritten by upstream)
const PROTECTED_PATHS = [
  'resources/icons',
  'landing',
  '.github/workflows',
  'scripts/merge-latest-mac-yml.js',
  'scripts/sync-upstream-deplao.js',
  'scripts/after-pack.js',
  'scripts/patch-electron-icon.js',
  'electron/ipc/support/supportIpc.ts',
  'electron/app/realtimeUpdater.ts',
  'src/ui/components/common/support/SupportReportForm.tsx',
  'src/ui/components/settings/introduction/DonateCoffeePanel.tsx',
  'README.md',
  '.gitignore',
];

const SKIP_REBRAND_PREFIXES = [
  'src/bridge-e2ee/',
  'src/build/',
  'packages/',
  'landing/',
  'node_modules/',
  '.git/',
  'docs/',
];

const RE_STANDALONE_DEPLAO = /(?<![A-Za-z0-9_./-])Dep[Ll]ao(?![A-Za-z0-9_./-])/g;
const RE_TEAM = /Dep[Ll]ao\s+Team/g;

function sh(cmd, opts = {}) {
  return execSync(cmd, { cwd: ROOT, encoding: 'utf8', stdio: opts.capture ? 'pipe' : 'inherit', ...opts });
}

function applyRebrandText(rel, text) {
  let out = text;
  out = out.replace(/deplao-tool\.db/g, 'Zago Care-tool.db');
  out = out.replace(/deplao-config\.json/g, 'Zago Care-config.json');
  out = out.replace(/com\.Deplao\.dev\./g, 'com.zagocare.dev.');
  out = out.replace(/com\.Deplao\.app/g, 'com.zagocare.app');
  out = out.replace(/deplao-clipboard/g, 'zagocare-clipboard');
  out = out.replace(/deplao-videometa/g, 'zagocare-videometa');

  if (rel === 'electron/main.ts') {
    out = out.replace(/deplao:\/\//g, 'zagocare://');
    out = out.replace(/scheme:\s*'deplao'/g, "scheme: 'zagocare'");
    out = out.replace(/isDefaultProtocolClient\('deplao'\)/g, "isDefaultProtocolClient('zagocare')");
    out = out.replace(/setAsDefaultProtocolClient\('deplao'/g, "setAsDefaultProtocolClient('zagocare'");
  }

  out = out.replace(RE_TEAM, 'Go Media Vietnam');
  out = out.replace(RE_STANDALONE_DEPLAO, 'Zago Care');
  return out;
}

function walkAndRebrand() {
  let count = 0;
  for (const top of ['electron', 'src']) {
    const startDir = path.join(ROOT, top);
    if (!fs.existsSync(startDir)) continue;
    const stack = [startDir];
    while (stack.length) {
      const dir = stack.pop();
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        const rel = path.relative(ROOT, full).split(path.sep).join('/');
        if (SKIP_REBRAND_PREFIXES.some((p) => rel.startsWith(p))) continue;
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (/\.(ts|tsx|js|jsx|css|html)$/.test(entry.name)) {
          const orig = fs.readFileSync(full, 'utf8');
          const next = applyRebrandText(rel, orig);
          if (next !== orig) {
            fs.writeFileSync(full, next, 'utf8');
            count++;
          }
        }
      }
    }
  }

  // Rebrand index.html
  const idxHtml = path.join(ROOT, 'index.html');
  if (fs.existsSync(idxHtml)) {
    const orig = fs.readFileSync(idxHtml, 'utf8');
    let next = orig
      .replace(/<title>Deplao<\/title>/g, '<title>Zago Care</title>')
      .replace(/<div class="boot-name">Deplao<\/div>/g, '<div class="boot-name">Zago Care</div>')
      .replace(/background:\s*#2f7bff;/g, 'background: #6025e1;')
      .replace(/background:\s*#1f6bf2;/g, 'background: #6025e1;');
    if (next !== orig) {
      fs.writeFileSync(idxHtml, next, 'utf8');
      count++;
    }
  }

  // Rebrand locale JSONs (keys + values)
  const localesDir = path.join(ROOT, 'resources', 'locales');
  if (fs.existsSync(localesDir)) {
    for (const fn of fs.readdirSync(localesDir)) {
      if (!fn.endsWith('.json')) continue;
      const full = path.join(localesDir, fn);
      const data = JSON.parse(fs.readFileSync(full, 'utf8'));
      const next = {};
      for (const [k, v] of Object.entries(data)) {
        const nk = applyRebrandText(fn, k);
        const nv = typeof v === 'string' ? applyRebrandText(fn, v) : v;
        next[nk] = nv;
      }
      fs.writeFileSync(full, JSON.stringify(next, null, 2) + '\n', 'utf8');
      count++;
    }
  }
  console.log(`✅ Rebrand pass updated ${count} files`);
}

function ensureZagoPackageMetadata(prevVersion) {
  const pkgPath = path.join(ROOT, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  pkg.name = 'ZagoCare';
  pkg.version = prevVersion;
  pkg.author = 'Go Media Vietnam <info@gonetwork.vn>';
  pkg.homepage = 'https://zagocare.gonetwork.vn';
  pkg.scripts = pkg.scripts || {};
  pkg.scripts['sync:upstream'] = 'node scripts/sync-upstream-deplao.js';
  pkg.build = pkg.build || {};
  pkg.build.appId = 'com.zagocare.app';
  pkg.build.productName = 'Zago Care';
  pkg.build.publish = [{ provider: 'github', owner: 'GoTekIT', repo: 'zago-care' }];
  pkg.build.protocols = { name: 'Zago Care Deep Link', schemes: ['zagocare'] };
  pkg.build.nsis = Object.assign({}, pkg.build.nsis, { artifactName: 'Zago-Care-Setup-${version}.${ext}' });
  pkg.build.mac = Object.assign({}, pkg.build.mac, {
    artifactName: 'Zago-Care-${version}-${arch}.${ext}',
    target: [
      { target: 'dmg', arch: ['x64', 'arm64'] },
      { target: 'zip', arch: ['x64', 'arm64'] },
    ],
  });
  pkg.build.dmg = Object.assign({}, pkg.build.dmg, {
    title: 'Zago Care',
    artifactName: 'Zago-Care-${version}-${arch}.${ext}',
  });
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  console.log(`✅ Preserved Zago Care package.json metadata (v${prevVersion})`);
}

function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check-only');
  const rebrandOnly = args.includes('--rebrand-only');

  const currentPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  if (rebrandOnly) {
    walkAndRebrand();
    ensureZagoPackageMetadata(currentPkg.version);
    return;
  }

  // Ensure upstream remote exists
  try {
    sh('git remote get-url upstream', { capture: true });
  } catch {
    sh(`git remote add upstream ${UPSTREAM_URL}`);
  }

  console.log('🔄 Fetching latest upstream babyvibe/deplao-builder...');
  sh('git fetch upstream main --no-tags');

  const behindCount = Number(sh('git rev-list --count HEAD..upstream/main', { capture: true }).trim());
  const upstreamSha = sh('git rev-parse --short upstream/main', { capture: true }).trim();
  const upstreamPkg = JSON.parse(sh('git show upstream/main:package.json', { capture: true }));
  console.log(`ℹ️ Upstream babyvibe/deplao-builder: v${upstreamPkg.version} (${upstreamSha}) — ${behindCount} new commits`);

  if (behindCount === 0) {
    console.log('✅ Already up to date with upstream babyvibe/deplao-builder.');
    return;
  }
  if (checkOnly) {
    console.log('ℹ️ Run without --check-only to merge & rebrand automatically.');
    process.exit(2);
  }

  // Merge preferring current Zago Care hunks on conflicts, then restore protected paths & rebrand
  console.log('🔀 Merging upstream/main (preserving Zago Care branding & features on conflicts)...');
  try {
    sh('git merge --no-commit --no-ff -X ours upstream/main');
  } catch {
    console.warn('⚠️ Merge reported conflict — resolving automatically while preserving Zago Care files...');
  }

  // Restore all Zago-exclusive files from HEAD
  for (const p of PROTECTED_PATHS) {
    try {
      sh(`git checkout HEAD -- "${p}"`, { capture: true });
    } catch {}
  }

  // Clean unwanted upstream files
  for (const junk of ['grep.exe.stackdump', 'README.vi.md', 'assets/deplao-overview-map.svg']) {
    const full = path.join(ROOT, junk);
    if (fs.existsSync(full)) fs.rmSync(full, { force: true });
  }

  walkAndRebrand();
  ensureZagoPackageMetadata(currentPkg.version);

  console.log(`✅ Upstream v${upstreamPkg.version} synced safely with Zago Care branding preserved!`);
  console.log('👉 Next steps: inspect `git status`, bump version in package.json if releasing, test build, and commit.');
}

main();
