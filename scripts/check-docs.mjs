#!/usr/bin/env node
// Documentation checker: verifies structural invariants of the repository's
// documentation system. Rules themselves live in
// .agent/skills/documentation/SKILL.md — this script only enforces the ones
// that can be judged mechanically.
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const IGNORED_DIRECTORIES = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  'out',
  // Smoke fixtures (kept only when DSH_SMOKE_KEEP=1) are scratch trees: they
  // contain seeded repositories whose README files are not project documents.
  '.dsh-smoke',
])

// Directories managed by the bilingual and structural documentation rules.
const DOCS_DIR = path.join(REPO_ROOT, 'docs')
const ROADMAP_DIR = path.join(DOCS_DIR, 'roadmap')
const PLANS_DIR = path.join(DOCS_DIR, 'plans')
const AGENT_NOTE_DIR = path.join(REPO_ROOT, '.agent', 'note')
const PLANS_ACTIVE_DIR = path.join(PLANS_DIR, 'active')
const PLANS_COMPLETED_DIR = path.join(PLANS_DIR, 'completed')
const DECISIONS_DIR = path.join(DOCS_DIR, 'decisions')

const ALLOWED_DOCS_DIRS = new Set([
  'roadmap',
  'requirements',
  'architecture',
  'decisions',
  'plans',
  'development',
  'guide',
  'reference',
  'troubleshooting',
])

// CHECK 6: documentation that intentionally discusses path formats (e.g. the
// Documentation Skill showing what NOT to write) can be exempted here instead
// of scattering special cases through the checks. Entries are matched as
// substrings against the full relative file path.
const ABSOLUTE_PATH_ALLOWLIST = []

const ADR_NAME_PATTERN = /^ADR-\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/
const SCRATCHPAD_NOTE_NAME = /^(temp|tmp|draft\d*|test\d*|new|final\d*|notes\d+|scratch|scratchpad)\.md$/i
const WRONG_ENGLISH_SUFFIX = /(_en|\.eng|\.english|-en)\.md$/i

function findMarkdownFiles(dir = REPO_ROOT, result = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRECTORIES.has(entry.name)) continue
      findMarkdownFiles(path.join(dir, entry.name), result)
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      result.push(path.join(dir, entry.name))
    }
  }
  return result
}

const ALL_MARKDOWN_FILES = findMarkdownFiles()
const RELATIVE_MARKDOWN_FILES = ALL_MARKDOWN_FILES.map((p) => path.relative(REPO_ROOT, p))

function stripCodeFences(text) {
  return text.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, '')
}

function newResult(name) {
  return { name, issues: [] }
}

function issue(level, check, message, file, line) {
  return { level, check, message, file, line }
}

// CHECK 1
function checkReadmePairs() {
  const result = newResult('README bilingual pairs')
  for (const rel of RELATIVE_MARKDOWN_FILES) {
    const base = path.basename(rel)
    const dir = path.dirname(path.join(REPO_ROOT, rel))
    if (base === 'README.md' && !existsSync(path.join(dir, 'README.en.md'))) {
      result.issues.push(issue('error', result.name, 'Missing counterpart: README.en.md', rel))
    }
    if (base === 'README.en.md' && !existsSync(path.join(dir, 'README.md'))) {
      result.issues.push(issue('error', result.name, 'Missing counterpart: README.md', rel))
    }
  }
  return result
}

// CHECK 2
function checkAgentNotePairs() {
  const result = newResult('Agent note bilingual pairs')
  const noteFiles = RELATIVE_MARKDOWN_FILES.filter(
    (rel) => path.resolve(REPO_ROOT, path.dirname(rel)) === AGENT_NOTE_DIR,
  )
  const present = new Set(noteFiles.map((rel) => path.basename(rel)))
  for (const rel of noteFiles) {
    const base = path.basename(rel)
    const counterpart = base.endsWith('.en.md') ? base.slice(0, -6) + '.md' : base.slice(0, -3) + '.en.md'
    if (!present.has(counterpart)) {
      result.issues.push(issue('error', result.name, `Missing counterpart: ${counterpart}`, rel))
    }
  }
  return result
}

// CHECK 3
function checkWrongEnglishSuffixes() {
  const result = newResult('English document suffixes')
  for (const rel of RELATIVE_MARKDOWN_FILES) {
    const base = path.basename(rel)
    if (WRONG_ENGLISH_SUFFIX.test(base)) {
      result.issues.push(issue('error', result.name, `Wrong English-suffix form, use ".en.md": ${base}`, rel))
    }
  }
  return result
}

// CHECK 4
function checkBilingualPairsAndHeaders() {
  const result = newResult('Bilingual pairs and headers')
  const relSet = new Set(RELATIVE_MARKDOWN_FILES)

  // CHANGELOG.md / CHANGELOG.en.md must exist as a pair.
  if (relSet.has('CHANGELOG.md') && !relSet.has('CHANGELOG.en.md')) {
    result.issues.push(issue('error', result.name, 'Missing counterpart: CHANGELOG.en.md', 'CHANGELOG.md'))
  }
  if (relSet.has('CHANGELOG.en.md') && !relSet.has('CHANGELOG.md')) {
    result.issues.push(issue('error', result.name, 'Missing counterpart: CHANGELOG.md', 'CHANGELOG.en.md'))
  }

  // Collect every bilingual pair in the repository (any *.en.md and its <name>.md counterpart).
  const checked = new Set()
  for (const rel of RELATIVE_MARKDOWN_FILES) {
    if (!rel.endsWith('.en.md')) continue
    const zhRel = rel.slice(0, -6) + '.md'
    if (!relSet.has(zhRel)) {
      result.issues.push(
        issue('error', result.name, `Missing Chinese counterpart: ${path.basename(zhRel)}`, rel),
      )
      continue
    }

    if (!checked.has(zhRel)) {
      checked.add(zhRel)
      const enBase = path.basename(rel)
      const zhText = readFileSync(path.join(REPO_ROOT, zhRel), 'utf8')
        .replace(/^\uFEFF/, '')
        .trimStart()
      const zhHeaderPattern =
        /^<div align="center">\r?\n\r?\n# [^\r\n]+\r?\n\r?\n中文 \| \[English\]\(\.\/([^)\s]+)\)\r?\n\r?\n<\/div>(?:\r?\n|$)/
      const zhMatch = zhText.match(zhHeaderPattern)
      if (!zhMatch) {
        result.issues.push(
          issue(
            'error',
            result.name,
            `Expected centered bilingual header with "中文 | [English](./${enBase})" at top of file`,
            zhRel,
          ),
        )
      } else if (zhMatch[1] !== enBase) {
        result.issues.push(
          issue(
            'error',
            result.name,
            `Header language link points to "./${zhMatch[1]}", expected "./${enBase}"`,
            zhRel,
          ),
        )
      }
    }

    if (!checked.has(rel)) {
      checked.add(rel)
      const zhBase = path.basename(zhRel)
      const enText = readFileSync(path.join(REPO_ROOT, rel), 'utf8')
        .replace(/^\uFEFF/, '')
        .trimStart()
      const enHeaderPattern =
        /^<div align="center">\r?\n\r?\n# [^\r\n]+\r?\n\r?\n\[中文\]\(\.\/([^)\s]+)\) \| English\r?\n\r?\n<\/div>(?:\r?\n|$)/
      const enMatch = enText.match(enHeaderPattern)
      if (!enMatch) {
        result.issues.push(
          issue(
            'error',
            result.name,
            `Expected centered bilingual header with "[中文](./${zhBase}) | English" at top of file`,
            rel,
          ),
        )
      } else if (enMatch[1] !== zhBase) {
        result.issues.push(
          issue(
            'error',
            result.name,
            `Header language link points to "./${enMatch[1]}", expected "./${zhBase}"`,
            rel,
          ),
        )
      }
    }
  }
  return result
}

// CHECK 5
function checkMarkdownLinks() {
  const result = newResult('Markdown local links')
  const linkPattern = /\[[^\]]*\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g
  for (const rel of RELATIVE_MARKDOWN_FILES) {
    const abs = path.join(REPO_ROOT, rel)
    const text = stripCodeFences(readFileSync(abs, 'utf8'))
    const lines = text.split('\n')
    for (const [index, line] of lines.entries()) {
      for (const match of line.matchAll(linkPattern)) {
        let target = match[1]
        if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1)
        if (target.startsWith('#')) continue
        if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue // http:, https:, mailto:, ...
        let pathname = target.split('#')[0]
        try {
          pathname = decodeURIComponent(pathname)
        } catch {
          // keep raw target when percent-decoding fails
        }
        if (pathname === '') continue
        const resolved = path.resolve(path.dirname(abs), pathname)
        if (!existsSync(resolved)) {
          result.issues.push(issue('error', result.name, `Broken link: ${target}`, rel, index + 1))
        }
      }
    }
  }
  return result
}

// CHECK 6
function checkAbsolutePaths() {
  const result = newResult('Absolute paths')
  /** @type {Array<[RegExp, string]>} */
  const patterns = [
    [/\/(Users|home)\//, 'Unix home absolute path'],
    [/[A-Za-z]:\\Users\\/i, 'Windows user absolute path'],
    [/file:\/\//i, 'file:// URL'],
  ]
  for (const rel of RELATIVE_MARKDOWN_FILES) {
    if (ABSOLUTE_PATH_ALLOWLIST.some((allowed) => rel.includes(allowed))) continue
    const text = stripCodeFences(readFileSync(path.join(REPO_ROOT, rel), 'utf8'))
    const lines = text.split('\n')
    for (const [index, line] of lines.entries()) {
      for (const [pattern, label] of patterns) {
        if (pattern.test(line)) {
          result.issues.push(
            issue('error', result.name, `Accidental ${label}: ${line.trim().slice(0, 80)}`, rel, index + 1),
          )
        }
      }
    }
  }
  return result
}

// CHECK 7
function checkAgentNoteFilenames() {
  const result = newResult('Agent note filenames')
  const noteFiles = RELATIVE_MARKDOWN_FILES.filter(
    (rel) => path.resolve(REPO_ROOT, path.dirname(rel)) === AGENT_NOTE_DIR,
  )
  for (const rel of noteFiles) {
    if (SCRATCHPAD_NOTE_NAME.test(path.basename(rel))) {
      result.issues.push(issue('error', result.name, 'Scratchpad-style filename in .agent/note/', rel))
    }
  }
  return result
}

// CHECK 8
function checkPlanConflicts() {
  const result = newResult('Plan lifecycle')
  const listFiles = (dir) => {
    if (!existsSync(dir)) return []
    return RELATIVE_MARKDOWN_FILES.filter((rel) => path.resolve(REPO_ROOT, path.dirname(rel)) === dir).map(
      (rel) => path.basename(rel),
    )
  }
  const active = new Set(listFiles(PLANS_ACTIVE_DIR))
  for (const name of listFiles(PLANS_COMPLETED_DIR)) {
    if (active.has(name)) {
      result.issues.push(
        issue('error', result.name, `Same plan exists in both active/ and completed/: ${name}`),
      )
    }
  }
  return result
}

// CHECK 9
function checkAdrNames() {
  const result = newResult('ADR naming')
  const seenNumbers = new Map()
  const adrFiles = RELATIVE_MARKDOWN_FILES.filter((rel) => {
    if (path.resolve(REPO_ROOT, path.dirname(rel)) !== DECISIONS_DIR) return false
    const base = path.basename(rel)
    return base !== 'README.md' && base !== 'README.en.md'
  })
  for (const rel of adrFiles) {
    const base = path.basename(rel)
    if (!ADR_NAME_PATTERN.test(base)) {
      result.issues.push(
        issue('error', result.name, `Invalid ADR filename, expected "ADR-NNNN-short-title.md": ${base}`, rel),
      )
      continue
    }
    const number = base.slice(4, 8)
    if (seenNumbers.has(number)) {
      result.issues.push(
        issue(
          'error',
          result.name,
          `Duplicate ADR number ${number}: ${base} and ${seenNumbers.get(number)}`,
          rel,
        ),
      )
    } else {
      seenNumbers.set(number, base)
    }
  }
  return result
}

// CHECK 10
function checkEmptyDocuments() {
  const result = newResult('Empty documents')
  for (const rel of RELATIVE_MARKDOWN_FILES) {
    const text = readFileSync(path.join(REPO_ROOT, rel), 'utf8')
    if (text.trim() === '') {
      result.issues.push(issue('error', result.name, 'Empty markdown document', rel))
    }
  }
  return result
}

// CHECK 11
function checkDocsDirectories() {
  const result = newResult('docs/ directory structure')
  if (!existsSync(DOCS_DIR)) {
    result.issues.push(issue('error', result.name, 'Missing docs/ directory'))
    return result
  }
  const actual = new Set()
  for (const entry of readdirSync(DOCS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    actual.add(entry.name)
    if (!ALLOWED_DOCS_DIRS.has(entry.name)) {
      result.issues.push(
        issue('error', result.name, `Unexpected docs/ subdirectory: ${entry.name}`, `docs/${entry.name}`),
      )
    }
  }
  for (const expected of ALLOWED_DOCS_DIRS) {
    if (!actual.has(expected)) {
      result.issues.push(
        issue('error', result.name, `Missing expected docs/ subdirectory: ${expected}`, `docs/${expected}`),
      )
    }
  }
  return result
}

// CHECK 12
function checkRoadmapAndPlanBoundaries() {
  const result = newResult('Roadmap and Plan boundaries')
  const roadmapZh = path.join(ROADMAP_DIR, 'README.md')
  const roadmapEn = path.join(ROADMAP_DIR, 'README.en.md')

  if (!existsSync(roadmapZh)) {
    result.issues.push(
      issue('error', result.name, 'Missing docs/roadmap/README.md', 'docs/roadmap/README.md'),
    )
  } else {
    const text = stripCodeFences(readFileSync(roadmapZh, 'utf8'))
    if (!/^##\s+进度总账(?:\s|$)/m.test(text)) {
      result.issues.push(
        issue(
          'error',
          result.name,
          'docs/roadmap/README.md must contain a "## 进度总账" section',
          'docs/roadmap/README.md',
        ),
      )
    }
  }

  if (!existsSync(roadmapEn)) {
    result.issues.push(
      issue('error', result.name, 'Missing docs/roadmap/README.en.md', 'docs/roadmap/README.en.md'),
    )
  } else {
    const text = stripCodeFences(readFileSync(roadmapEn, 'utf8'))
    if (!/^##\s+Progress Ledger(?:\s|$)/m.test(text)) {
      result.issues.push(
        issue(
          'error',
          result.name,
          'docs/roadmap/README.en.md must contain a "## Progress Ledger" section',
          'docs/roadmap/README.en.md',
        ),
      )
    }
  }

  const planFiles = RELATIVE_MARKDOWN_FILES.filter((rel) => {
    const abs = path.join(REPO_ROOT, rel)
    return abs === PLANS_DIR || abs.startsWith(PLANS_DIR + path.sep)
  })
  const forbiddenHeading = /^#{1,6}\s+.*(?:进度总账|Progress Ledger)/i
  for (const rel of planFiles) {
    const text = stripCodeFences(readFileSync(path.join(REPO_ROOT, rel), 'utf8'))
    const lines = text.split('\n')
    for (const [index, line] of lines.entries()) {
      if (forbiddenHeading.test(line)) {
        result.issues.push(
          issue(
            'error',
            result.name,
            `docs/plans/ must not contain a progress ledger heading (${line.trim()}); move it to docs/roadmap/README.md`,
            rel,
            index + 1,
          ),
        )
      }
    }
  }
  return result
}

const CHECKS = [
  checkReadmePairs,
  checkAgentNotePairs,
  checkWrongEnglishSuffixes,
  checkBilingualPairsAndHeaders,
  checkMarkdownLinks,
  checkAbsolutePaths,
  checkAgentNoteFilenames,
  checkPlanConflicts,
  checkAdrNames,
  checkEmptyDocuments,
  checkDocsDirectories,
  checkRoadmapAndPlanBoundaries,
]

function main() {
  const results = CHECKS.map((check) => check())
  let errors = 0
  let warnings = 0

  console.log('Documentation checks\n')
  for (const result of results) {
    const resultErrors = result.issues.filter((i) => i.level === 'error')
    const resultWarnings = result.issues.filter((i) => i.level === 'warning')
    errors += resultErrors.length
    warnings += resultWarnings.length
    if (result.issues.length === 0) {
      console.log(`[PASS] ${result.name}`)
      continue
    }
    console.log(`[FAIL] ${result.name}`)
    for (const item of result.issues) {
      const location = [item.file, item.line].filter(Boolean).join(':')
      console.log(`       ${location ? location : '(repository)'}`)
      console.log(`       ${item.level.toUpperCase()}: ${item.message}`)
    }
  }
  console.log(
    `\n${errors} ${errors === 1 ? 'error' : 'errors'}, ${warnings} ${warnings === 1 ? 'warning' : 'warnings'}.`,
  )
  if (errors > 0) {
    console.log('\nDocumentation checks failed.')
    process.exitCode = 1
  } else {
    console.log('\nDocumentation checks passed.')
  }
}

main()
