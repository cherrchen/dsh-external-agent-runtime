// One-off: list uncovered (DA:0) and partially-covered branch lines per file from lcov.info.
import { readFileSync } from 'node:fs'

const lcov = readFileSync(new URL('../coverage/lcov.info', import.meta.url), 'utf8')
const targets = process.argv.slice(2)
let file = ''
const uncovered = new Map()
const branches = new Map()
for (const line of lcov.split('\n')) {
  if (line.startsWith('SF:')) {
    file = line.slice(3)
    if (targets.length > 0 && !targets.some((t) => file.endsWith(t))) file = ''
    continue
  }
  if (file === '') continue
  const da = /^DA:(\d+),0$/.exec(line)
  if (da !== null) {
    const list = uncovered.get(file) ?? []
    list.push(Number(da[1]))
    uncovered.set(file, list)
    continue
  }
  const br = /^BRDA:(\d+),\d+,\d+,(\d+)$/.exec(line)
  if (br !== null && br[2] === '0') {
    const list = branches.get(file) ?? []
    list.push(Number(br[1]))
    branches.set(file, list)
  }
}
const ranges = (lines) => {
  if (lines.length === 0) return '-'
  const sorted = [...new Set(lines)].sort((a, b) => a - b)
  const out = []
  let start = sorted[0]
  let prev = start
  for (const n of sorted.slice(1)) {
    if (n === prev + 1) {
      prev = n
      continue
    }
    out.push(start === prev ? `${start}` : `${start}-${prev}`)
    start = prev = n
  }
  out.push(start === prev ? `${start}` : `${start}-${prev}`)
  return out.join(',')
}
for (const [f, lines] of uncovered) {
  console.log(f)
  console.log('  uncovered lines:', ranges(lines))
  console.log('  uncovered branches:', ranges(branches.get(f) ?? []))
}
