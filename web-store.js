(() => {
  if (window.recordingStore) return;
  document.documentElement.classList.add('browser-app');
  const fullscreen = document.getElementById('fullscreen');
  if (document.fullscreenEnabled) {
    fullscreen.hidden = false;
    fullscreen.onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch {
        document.getElementById('status').textContent = '浏览器未能进入全屏。桌面浏览器可用 F11 全屏。';
      }
    };
    document.addEventListener('fullscreenchange', () => {
      fullscreen.textContent = document.fullscreenElement ? '退出全屏' : '全屏';
      fullscreen.title = document.fullscreenElement ? '按 Esc 退出全屏' : '';
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && document.fullscreenElement && !document.querySelector('dialog[open]')) {
        document.exitFullscreen().catch(() => {});
      }
    });
  }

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
    rename(id, name) {
      return transact(['recordings'], 'readwrite', transaction => {
        const store = transaction.objectStore('recordings');
        const request = store.get(id);
        request.onsuccess = () => {
          if (!request.result) return transaction.abort();
          store.put({ ...request.result, name });
        };
      });
    },
    remove(id) {
      return transact(['recordings', 'media'], 'readwrite', transaction => {
        transaction.objectStore('recordings').delete(id);
        transaction.objectStore('media').delete(id);
      });
    }
  };
})();
