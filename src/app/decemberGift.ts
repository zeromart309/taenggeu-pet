// A unique annual key makes simultaneous webviews compete in one transaction.
// Storage failures only suppress the decoration, never the hatch itself.
export function claimDecemberGift(date = new Date()): Promise<boolean> {
  if (date.getMonth() !== 11) return Promise.resolve(false);
  return new Promise<boolean>(resolve => {
    const request = indexedDB.open('taenggeu.hatch', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('gifts');
    request.onerror = request.onblocked = () => resolve(false);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('gifts', 'readwrite');
      tx.oncomplete = () => resolve(true);
      tx.onabort = () => resolve(false);
      const add = tx.objectStore('gifts').add(true, date.getFullYear());
      add.onerror = event => event.stopPropagation();
      db.close();
    };
  }).catch(() => false);
}
