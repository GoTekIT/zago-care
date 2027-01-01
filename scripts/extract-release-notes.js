#!/usr/bin/env node
/**
 * Zero-dependency extractor that pulls Vietnamese release notes for a given version
 * directly from `src/ui/components/settings/changelog/ChangelogSettings.tsx`.
 *
 * Uses only Node.js built-ins (`fs`, `path`, `vm`) so it runs in CI `publish-release`
 * without `npm ci`.
 *
 * Usage:
 *   node scripts/extract-release-notes.js [version-or-tag] [output-file]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const CATEGORY_TITLES = {
  new: 'Tính năng mới',
  improved: 'Cải thiện',
  fixed: 'Sửa lỗi',
  security: 'Bảo mật',
  removed: 'Đã gỡ bỏ',
};

function stripLeadingV(ver) {
  return String(ver || '').trim().replace(/^v/i, '');
}

function readPackageVersion(repoRoot) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    return stripLeadingV(pkg.version);
  } catch {
    return '';
  }
}

/**
 * Extract the bracket-balanced array literal following `export const CHANGELOG... = [`.
 * Properly skips brackets inside string literals, template literals, and JS comments.
 */
function extractArrayLiteral(source) {
  const marker = /export\s+const\s+CHANGELOG\b[^=]*=\s*/m.exec(source);
  if (!marker) {
    throw new Error('Could not find `export const CHANGELOG = [...]` in ChangelogSettings.tsx');
  }
  const startIdx = source.indexOf('[', marker.index + marker[0].length);
  if (startIdx < 0) {
    throw new Error('Could not find opening `[` for CHANGELOG array');
  }

  let depth = 0;
  let i = startIdx;
  const len = source.length;
  let inLineComment = false;
  let inBlockComment = false;
  let quote = null; // "'", '"', or '`'

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      i++;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      i++;
      continue;
    }
    if (ch === '[') {
      depth++;
    } else if (ch === ']') {
      depth--;
      if (depth === 0) {
        return source.slice(startIdx, i + 1);
      }
    }
    i++;
  }

  throw new Error('Unbalanced brackets while parsing CHANGELOG array');
}

function loadChangelogEntries(repoRoot) {
  const filePath = path.join(repoRoot, 'src/ui/components/settings/changelog/ChangelogSettings.tsx');
  const source = fs.readFileSync(filePath, 'utf8');
  const arrayCode = extractArrayLiteral(source);
  const sandbox = {
    tr: (s, vars) => {
      let text = String(s ?? '');
      if (vars && typeof vars === 'object') {
        for (const [k, v] of Object.entries(vars)) {
          text = text.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(v));
        }
      }
      return text;
    },
  };
  const entries = vm.runInNewContext(`(${arrayCode})`, sandbox, { timeout: 3000 });
  if (!Array.isArray(entries)) {
    throw new Error('Parsed CHANGELOG is not an array');
  }
  return entries;
}

function formatEntryMarkdown(entry, requestedVersion) {
  const version = stripLeadingV(entry.version || requestedVersion);
  const lines = [];

  if (entry.date) {
    lines.push(`*Phát hành: ${entry.date}*`);
    lines.push('');
  }

  if (Array.isArray(entry.highlights) && entry.highlights.length > 0) {
    lines.push('### Điểm nổi bật');
    for (const h of entry.highlights) {
      const clean = String(h || '').trim();
      if (clean) lines.push(`- ${clean}`);
    }
    lines.push('');
  }

  if (Array.isArray(entry.changes)) {
    for (const group of entry.changes) {
      if (!group || !Array.isArray(group.items) || group.items.length === 0) continue;
      const title = CATEGORY_TITLES[group.category] || 'Thay đổi khác';
      lines.push(`### ${title}`);
      for (const item of group.items) {
        const clean = String(item || '').trim();
        if (clean) lines.push(`- ${clean}`);
      }
      lines.push('');
    }
  }

  if (lines.length === 0) {
    return `### Điểm nổi bật\n- Cập nhật Zago Care v${version} với các cải tiến hiệu năng và độ ổn định.\n`;
  }

  return lines.join('\n').trim() + '\n';
}

function main() {
  const repoRoot = path.resolve(__dirname, '..');
  const rawArg = process.argv[2] || '';
  const outputFile = process.argv[3] || '';
  const targetVersion = stripLeadingV(rawArg) || readPackageVersion(repoRoot);

  let markdown = '';
  try {
    const entries = loadChangelogEntries(repoRoot);
    const matched =
      entries.find((e) => stripLeadingV(e && e.version) === targetVersion) ||
      entries[0];
    if (matched) {
      if (stripLeadingV(matched.version) !== targetVersion) {
        console.error(`[extract-release-notes] Version ${targetVersion} not found; using fallback summary.`);
        markdown = `### Điểm nổi bật\n- Cập nhật Zago Care v${targetVersion} với các cải tiến hiệu năng và độ ổn định.\n`;
      } else {
        markdown = formatEntryMarkdown(matched, targetVersion);
      }
    } else {
      markdown = `### Điểm nổi bật\n- Cập nhật Zago Care v${targetVersion} với các cải tiến hiệu năng và độ ổn định.\n`;
    }
  } catch (err) {
    console.error(`[extract-release-notes] Warning: ${err.message}`);
    markdown = `### Điểm nổi bật\n- Cập nhật Zago Care v${targetVersion || 'mới'} với các cải tiến hiệu năng và độ ổn định.\n`;
  }

  if (outputFile) {
    fs.mkdirSync(path.dirname(path.resolve(outputFile)), { recursive: true });
    fs.writeFileSync(outputFile, markdown, 'utf8');
  } else {
    process.stdout.write(markdown);
  }
}

main();
