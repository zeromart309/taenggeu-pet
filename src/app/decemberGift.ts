// A unique annual key makes simultaneous webviews compete in one transaction.
// Storage failures only suppress the decoration, never the hatch itself.
export function claimDecemberGift(date = new Date(), active = () => true): Promise<boolean> {
  if (date.getMonth() !== 11) return Promise.resolve(false);
  return new Promise<boolean>(resolve => {
    const request = indexedDB.open('taenggeu.hatch', 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore('gifts');
    request.onerror = () => resolve(false);
    // A blocked open can still succeed later. Never debit a skipped/replaced hatch.
    request.onblocked = () => {
      blocked = true;
      resolve(false);
    };
    request.onsuccess = () => {
      const db = request.result;
      try {
        if (blocked || !active()) return resolve(false);
        const tx = db.transaction('gifts', 'readwrite');
        tx.oncomplete = () => resolve(true);
        tx.onabort = () => resolve(false);
        const add = tx.objectStore('gifts').add(true, date.getFullYear());
        add.onsuccess = () => { if (!active()) tx.abort(); };
        add.onerror = event => event.stopPropagation();
      } catch {
        resolve(false);
      } finally {
        db.close();
      }
    };
  }).catch(() => false);
}
