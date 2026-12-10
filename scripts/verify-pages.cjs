const { createHash } = require('node:crypto');
const { readFile, readdir } = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

const [root, url, commit] = process.argv.slice(2);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function verify() {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = entries.filter(entry => entry.isFile() && entry.name !== '.nojekyll');
  const expected = await Promise.all(files.map(async entry => {
    const file = path.join(entry.parentPath, entry.name);
    const relative = path.relative(root, file).split(path.sep).map(encodeURIComponent).join('/');
    return [relative, digest(await readFile(file))];
  }));
  let pending = expected;
  for (let attempt = 0; attempt < 6 && pending.length; attempt++) {
    const checks = await Promise.all(pending.map(async ([file, hash]) => {
      try {
        const target = new URL(file, url);
        target.searchParams.set('release', commit);
        target.searchParams.set('check', String(attempt));
        const response = await fetch(target, { signal: AbortSignal.timeout(45000) });
        return response.ok && digest(Buffer.from(await response.arrayBuffer())) === hash;
      } catch {
        return false;
      }
    }));
    pending = pending.filter((_, index) => !checks[index]);
    if (pending.length && attempt < 5) await wait(8000);
  }
  if (pending.length) throw Error('Published files do not match the release: ' + pending.map(([file]) => file).join(', '));
  console.log('GitHub Pages: all ' + expected.length + ' deployable files match commit ' + commit + '.');
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
