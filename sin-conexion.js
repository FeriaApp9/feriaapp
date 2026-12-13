// A device copy is opt-in and partitioned by the authenticated account.
// The queue and the last confirmed snapshot are committed in the same IDB
// transaction, including when two tabs append a ticket at the same time.
function access(uid, edit, database = "feriaapp-offline") {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("accounts");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction("accounts", edit ? "readwrite" : "readonly");
      const store = transaction.objectStore("accounts");
      const read = store.get(uid);
      let result;
      read.onsuccess = () => {
        result = read.result;
        if (!edit) return;
        try {
          result = edit(result);
          if (result) store.put(result, uid);
          else store.delete(uid);
        } catch (error) {
          reject(error);
          transaction.abort();
        }
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error || Error("device"));
      db.close();
    };
  });
}

export const readDevice = uid => access(uid);

export function saveDevice(uid, snapshot, enable = false) {
  return access(uid, current => {
    if (!current && !enable) return;
    if (current?.revision > snapshot.revision) return current;
    const pending = current?.pending || [];
    const received = new Set(snapshot.state.sales.map(line => line.ticket));
    return {...snapshot, pending: pending.filter(lines => !received.has(lines[0].ticket))};
  });
}

export function queueTicket(uid, lines) {
  return access(uid, current => {
    if (!current) throw Error("device");
    current.pending.push(lines);
    return current;
  });
}

export function removeDevice(uid) {
  return access(uid, current => {
    if (current?.pending.length) throw Error("pending");
    return undefined;
  });
}

export function setDeviceAccess(uid, accessInfo) {
  return access(uid, current => current && {...current, ...accessInfo});
}

// Separate the register from all private business snapshots.
export const staffStorage = (key, edit) => access(key, edit, "feriaapp-puestos");
