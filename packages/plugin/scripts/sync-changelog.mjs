// Keep one source for both languages. The roadmap is outside the npm package.
import { readFileSync, writeFileSync } from 'node:fs'

for (const name of ['CHANGELOG.md', 'CHANGELOG.en.md']) {
  const source = readFileSync(new URL('../../../' + name, import.meta.url), 'utf8')
  writeFileSync(
    new URL('../' + name, import.meta.url),
    source.replaceAll('](./docs/', '](https://github.com/cherrchen/dsh-ear/blob/main/docs/'),
  )
}
