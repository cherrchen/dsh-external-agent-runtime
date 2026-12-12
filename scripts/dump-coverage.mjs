// One-off: dump per-file coverage for plugin + adapter-dsh from coverage-summary.json.
import { readFileSync } from 'node:fs'

const summary = JSON.parse(
  readFileSync(new URL('../coverage/coverage-summary.json', import.meta.url), 'utf8'),
)
for (const [key, entry] of Object.entries(summary)) {
  if (key === 'total') continue
  if (!key.includes('packages/plugin') && !key.includes('adapter-dsh')) continue
  const pct = (m) => (m.total === 0 ? 100 : Math.round((m.covered / m.total) * 1000) / 10)
  const rel = key.split('dsh-ear/')[1] ?? key
  console.log(
    rel.padEnd(72),
    'L',
    String(pct(entry.lines)).padStart(6),
    'B',
    String(pct(entry.branches)).padStart(6),
    'F',
    String(pct(entry.functions)).padStart(6),
  )
}
