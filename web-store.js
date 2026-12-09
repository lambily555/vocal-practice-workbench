(() => {
  if (window.recordingStore) return;

  let database;
  function openDatabase() {
    if (database) return database;
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open('vocal-practice-workbench', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('recordings', { keyPath: 'id' });
        request.result.createObjectStore('media');
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          database = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        database = null;
        reject(request.error);
      };
    });
    return database;
  }

  async function transact(stores, mode, execute) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(stores, mode);
      const result = execute(transaction);
      transaction.oncomplete = () => resolve(result?.result);
      transaction.onabort = () => reject(transaction.error ?? new Error('Recording transaction was cancelled'));
      transaction.onerror = () => reject(transaction.error);
    });
  }

  window.recordingStore = {
    async list() {
      const recordings = await transact(['recordings'], 'readonly', transaction =>
        transaction.objectStore('recordings').getAll());
      return recordings.sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
    },
    save(recording, bytes) {
      return transact(['recordings', 'media'], 'readwrite', transaction => {
        transaction.objectStore('recordings').put(recording);
        transaction.objectStore('media').put(bytes, recording.id);
      });
    },
    async audio(id) {
      const bytes = await transact(['media'], 'readonly', transaction =>
        transaction.objectStore('media').get(id));
      if (!bytes) throw new Error('Recording media is missing');
      return bytes;
    },
    remove(id) {
      return transact(['recordings', 'media'], 'readwrite', transaction => {
        transaction.objectStore('recordings').delete(id);
        transaction.objectStore('media').delete(id);
      });
    }
  };
})();
