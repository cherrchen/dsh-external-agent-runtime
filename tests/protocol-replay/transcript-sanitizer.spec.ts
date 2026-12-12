/**
 * Transcript sanitizer audit (gate G6.4) — scans EVERY committed file under
 * tests/protocol-replay/fixtures/ (raw `.jsonl` wire transcripts AND the
 * derived `.events.json` projection snapshots) for material that must never
 * be committed:
 *
 *  - credential shapes: OpenAI/Anthropic-style keys, GitHub/Slack/AWS/Google
 *    tokens, JWTs, `Bearer …` literals, PEM private-key blocks;
 *  - sensitive JSON member names surviving redaction (the capture script
 *    drops keys matching token|secret|passw|api-key|authoriz|credential|
 *    session-key|cookie — any such key still present means redaction was
 *    bypassed);
 *  - real home-directory paths with usernames (`/Users/<name>/`,
 *    `/home/<name>/`, `C:\Users\<name>\`) — transcripts must carry the
 *    `<HOME>`/`<CWD>`/`<TMP>` placeholders instead;
 *  - email addresses.
 *
 * `artifacts/` is gitignored and therefore out of scope: this audit covers
 * exactly what can be committed. Match reports name the pattern and location
 * only — never the matched secret itself.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const FIXTURES = fileURLToPath(new URL('./fixtures', import.meta.url))

interface SecretPattern {
  readonly name: string
  readonly regex: RegExp
}

const PATTERNS: readonly SecretPattern[] = [
  { name: 'openai/anthropic-style api key', regex: /sk-[A-Za-z0-9_-]{8,}/ },
  { name: 'github token', regex: /(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}/ },
  { name: 'slack token', regex: /xox[baprs]-[A-Za-z0-9-]{8,}/ },
  { name: 'aws access key id', regex: /AKIA[0-9A-Z]{16}/ },
  { name: 'google api key', regex: /AIza[0-9A-Za-z_-]{20,}/ },
  { name: 'jwt', regex: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/ },
  { name: 'bearer token literal', regex: /Bearer\s+[A-Za-z0-9._-]{8,}/ },
  { name: 'pem private key block', regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  // Mirrors capture-acp-transcript.mjs SENSITIVE_KEY, applied to quoted JSON
  // member names: any survivor means the redaction pass was bypassed.
  {
    name: 'sensitive json member name',
    regex: /"[^"]*(?:token|secret|passw|api[-_]?key|authoriz|credential|session[-_]?key|cookie)[^"]*"\s*:/i,
  },
  { name: 'unix home path with username', regex: /\/Users\/[A-Za-z0-9._-]{2,}\// },
  { name: 'linux home path with username', regex: /\/home\/[A-Za-z0-9._-]{2,}\// },
  { name: 'windows home path with username', regex: /[A-Za-z]:\\Users\\[^\\/\s]+/ },
  { name: 'email address', regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
]

function* fixtureFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) yield* fixtureFiles(path)
    else yield path
  }
}

interface Violation {
  readonly file: string
  readonly line: number
  readonly pattern: string
}

function scanFile(path: string, rel: string): Violation[] {
  const violations: Violation[] = []
  const lines = readFileSync(path, 'utf8').split('\n')
  lines.forEach((line, index) => {
    for (const { name, regex } of PATTERNS) {
      regex.lastIndex = 0
      if (regex.test(line)) {
        violations.push({ file: rel, line: index + 1, pattern: name })
      }
    }
  })
  return violations
}

describe('transcript sanitizer', () => {
  const files = [...fixtureFiles(FIXTURES)].sort()

  it('fixture directory is non-empty', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  it('no committed transcript or snapshot contains secrets or real user paths', () => {
    const violations = files.flatMap((path) => scanFile(path, path.slice(FIXTURES.length + 1)))
    if (violations.length > 0) {
      const report = violations.map((v) => `  ${v.file}:${v.line} — ${v.pattern}`).join('\n')
      expect.unreachable(`sanitizer violations found:\n${report}`)
    }
    expect(violations).toEqual([])
  })

  it('sanitizer detects planted secrets (self-test)', () => {
    // Prove the audit is not vacuous: a synthetic line per pattern family
    // must be caught. Kept inline so the patterns cannot rot silently.
    const planted = [
      'sk-abcdefghijklmnopqrstuvwxyz123456',
      'ghp_abcdefghijklmnop1234',
      'github_pat_11ABCDEFG0abcdefghijklmnop',
      'xoxb-1234567890-abcdefghijkl',
      'AKIAIOSFODNN7EXAMPLE',
      'AIzaSyD4iE2xVSpkLLOXoyq2uexn85rDg2K5y',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
      'Authorization: Bearer abcdef1234567890',
      '-----BEGIN RSA PRIVATE KEY-----',
      '{"apiKey":"abcdef123456"}',
      '{"sessionToken":"abcdef123456"}',
      'cwd=/Users/someone/project',
      'path=/home/someone/project',
      'dir=C:\\Users\\someone\\project',
      'contact me at user@example.com',
    ]
    const missed = planted.filter(
      (line) =>
        !PATTERNS.some(({ regex }) => {
          regex.lastIndex = 0
          return regex.test(line)
        }),
    )
    expect(missed).toEqual([])
  })
})
