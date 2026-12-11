const { mkdir, open, readFile, readdir, rename, unlink, writeFile } = require('node:fs/promises');
const path = require('node:path');

function takeStore(directory) {
  function filename(id) {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw Error('Invalid recording ID');
    return path.join(directory, id + '.take');
  }

  async function metadata(file) {
    const handle = await open(file);
    try {
      const header = Buffer.alloc(4);
      if ((await handle.read(header, 0, 4, 0)).bytesRead !== 4) throw Error('Invalid recording');
      const size = header.readUInt32LE();
      if (!size || size > 64 * 1024 * 1024) throw Error('Invalid recording metadata');
      const data = Buffer.alloc(size);
      if ((await handle.read(data, 0, size, 4)).bytesRead !== size) throw Error('Incomplete recording');
      return JSON.parse(data);
    } finally {
      await handle.close();
    }
  }

  return {
    async list() {
      await mkdir(directory, { recursive: true });
      const entries = (await readdir(directory)).filter(name => /^[0-9a-f-]{36}\.take$/.test(name));
      const recordings = await Promise.all(entries.map(name => metadata(path.join(directory, name))));
      for (const item of recordings) {
        try { item.name = await readFile(filename(item.id) + '.name', 'utf8'); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      return recordings.sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
    },
    async save(recording, bytes) {
      const destination = filename(recording.id);
      const data = Buffer.from(JSON.stringify(recording));
      const header = Buffer.alloc(4);
      header.writeUInt32LE(data.length);
      await mkdir(directory, { recursive: true });
      const temporary = destination + '.tmp';
      try {
        await writeFile(temporary, Buffer.concat([header, data, Buffer.from(bytes)]));
        await rename(temporary, destination);
      } catch (error) {
        await unlink(temporary).catch(() => {});
        throw error;
      }
    },
    async audio(id) {
      const data = await readFile(filename(id));
      return data.subarray(4 + data.readUInt32LE());
    },
    async rename(id, name) {
      if (typeof name !== 'string' || !name.trim() || name.length > 80) throw Error('Invalid name');
      const sidecar = filename(id) + '.name';
      await writeFile(sidecar + '.tmp', name);
      await rename(sidecar + '.tmp', sidecar);
    },
    async remove(id) {
      await unlink(filename(id));
      await unlink(filename(id) + '.name').catch(() => {});
    }
  };
}

module.exports = takeStore;
