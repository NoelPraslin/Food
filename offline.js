(function () {
  const DB_NAME = 'foodlog-offline-v1';
  const DB_VERSION = 1;
  let dbPromise = null;
  let syncing = false;
  let objectUrls = new Map();

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('Le stockage hors ligne n’est pas disponible dans ce navigateur.'));
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots');
        if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Impossible d’ouvrir le stockage hors ligne.'));
      request.onblocked = () => reject(new Error('Ferme les autres onglets du carnet puis réessaie.'));
    }).catch(error => { dbPromise = null; throw error; });
    return dbPromise;
  }

  function request(storeName, mode, action) {
    return openDb().then(db => new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const req = action(tx.objectStore(storeName));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Erreur de stockage hors ligne.'));
      tx.onabort = () => reject(tx.error || new Error('Écriture hors ligne interrompue.'));
    }));
  }

  function get(store, key) { return request(store, 'readonly', s => s.get(key)); }
  function put(store, key, value) { return request(store, 'readwrite', s => s.put(value, key)); }
  function remove(store, key) { return request(store, 'readwrite', s => s.delete(key)); }
  function all(store) { return request(store, 'readonly', s => s.getAll()); }

  async function snapshot() {
    if (!user?.id) return null;
    return get('snapshots', user.id);
  }

  async function saveSnapshot() {
    if (!user?.id || !journalId) return;
    await put('snapshots', user.id, {
      userId: user.id,
      journalId,
      entries,
      categories,
      restaurants,
      journalSettings,
      savedAt: new Date().toISOString()
    });
  }

  async function pending() {
    return (await all('queue')).sort((a, b) => a.createdAt - b.createdAt);
  }

  async function enqueue(operation) {
    const item = { ...operation, id: crypto.randomUUID(), createdAt: Date.now() };
    await put('queue', item.id, item);
    await renderStatus();
    return item;
  }

  async function pendingCount() {
    try { return (await all('queue')).length; } catch { return 0; }
  }

  async function renderStatus(message) {
    const el = document.getElementById('offline-status');
    if (!el) return;
    let count = 0;
    try { count = (await all('queue')).length; } catch { /* Online use remains available if IndexedDB is blocked. */ }
    if (!navigator.onLine) {
      el.textContent = count
        ? 'Hors connexion · ' + count + ' changement' + (count > 1 ? 's' : '') + ' en attente de synchronisation.'
        : 'Hors connexion · tes changements seront conservés sur cet appareil.';
      el.classList.remove('hidden');
    } else if (syncing) {
      el.textContent = 'Connexion retrouvée · synchronisation en cours…';
      el.classList.remove('hidden');
    } else if (count) {
      el.textContent = 'Connexion instable · ' + count + ' changement' + (count > 1 ? 's' : '') + ' gardé' + (count > 1 ? 's' : '') + ' ici, nouvelle tentative automatique.';
      el.classList.remove('hidden');
    } else if (message) {
      el.textContent = message;
      el.classList.remove('hidden');
      window.setTimeout(() => { if (navigator.onLine && !syncing) el.classList.add('hidden'); }, 4500);
    } else {
      el.classList.add('hidden');
      el.textContent = '';
    }
  }

  function check(result) {
    if (result?.error) throw result.error;
    return result?.data;
  }

  function pendingPhotoMap(jobs) {
    const map = new Map();
    jobs.forEach(job => (job.photos || []).forEach(photo => map.set(photo.path, photo.blob)));
    return map;
  }

  function restorePhoto(photo, blobs) {
    if (!photo?.photo_path || !blobs.has(photo.photo_path)) return photo;
    let url = objectUrls.get(photo.photo_path);
    if (!url) {
      url = URL.createObjectURL(blobs.get(photo.photo_path));
      objectUrls.set(photo.photo_path, url);
    }
    return { ...photo, url, pending: true };
  }

  async function restore(saved) {
    if (!saved || saved.userId !== user?.id || !saved.journalId) return false;
    journalId = saved.journalId;
    categories = saved.categories || [];
    restaurants = saved.restaurants || [];
    journalSettings = saved.journalSettings || { journal_name: 'Carnet gourmand', currency: 'EUR' };
    const blobs = pendingPhotoMap(await pending());
    entries = (saved.entries || []).map(entry => {
      const items = (entry.items || []).map(item => ({ ...item, photos: (item.photos || []).map(p => restorePhoto(p, blobs)) }));
      const photos = (entry.photos || []).map(p => restorePhoto(p, blobs));
      return { ...entry, items, photos, photo: items.flatMap(i => i.photos || [])[0]?.url || photos[0]?.url || entry.photo || '' };
    });
    const name = journalSettings.journal_name || 'Carnet gourmand';
    const input = document.getElementById('journal-name');
    if (input) input.value = name;
    document.title = name + ' — version 1.7.7';
    if (typeof renderCategoryControls === 'function') renderCategoryControls();
    if (typeof renderRestaurants === 'function') renderRestaurants();
    if (typeof renderHome === 'function') renderHome();
    if (typeof renderCollection === 'function') renderCollection();
    if (typeof renderPlaces === 'function') renderPlaces();
    if (typeof renderStats === 'function') renderStats();
    await renderStatus();
    return true;
  }

  function isNetworkError(error) {
    return !navigator.onLine || /failed to fetch|networkerror|network error|load failed|offline|timed? ?out|connection/i.test(error?.message || String(error || ''));
  }

  async function saveTastingLocally(payload, values, old) {
    const id = payload.id;
    const oldItems = old?.items || [];
    const itemRows = [];
    const localItems = [];
    const photos = [];
    const removeItemIds = [];
    const keepIds = [];
    for (let n = 0; n < values.length; n++) {
      const val = values[n], draft = itemsDraft[n] || {}, existing = oldItems.find(x => x.id === draft.id);
      const itemId = existing?.id || draft.id || crypto.randomUUID();
      draft.id = itemId;
      const row = { id: itemId, tasting_id: id, name: val.name, category_id: val.category_id, rating: val.rating, price_eur: val.price_eur, quantity: val.quantity, notes: val.notes, sort_order: n };
      itemRows.push(row);
      keepIds.push(itemId);
      const itemPhotos = (existing?.photos || draft.photos || []).map(p => ({ ...p }));
      for (const file of draft.newFiles || []) {
        const blob = await optimizePhoto(file);
        if (blob.size > 12 * 1024 * 1024) throw new Error('Une photo dépasse 12 Mo. Choisis une image moins lourde.');
        const ext = (blob.type || 'image/jpeg').split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
        const path = journalId + '/' + id + '/' + itemId + '/' + crypto.randomUUID() + '.' + ext;
        const photo = { id: crypto.randomUUID(), path, tasting_id: id, tasting_item_id: itemId, sort_order: n, contentType: blob.type || 'image/jpeg', blob };
        photos.push(photo);
        itemPhotos.push({ id: photo.id, photo_path: path, tasting_id: id, tasting_item_id: itemId, sort_order: n, url: URL.createObjectURL(blob), pending: true });
      }
      localItems.push({ ...row, photos: itemPhotos });
    }
    oldItems.filter(item => !keepIds.includes(item.id)).forEach(item => removeItemIds.push(item.id));
    const generalPhotos = (old?.photos || []).map(p => ({ ...p }));
    for (let n = 0; n < generalFiles.length; n++) {
      const blob = await optimizePhoto(generalFiles[n]);
      if (blob.size > 12 * 1024 * 1024) throw new Error('Une photo dépasse 12 Mo. Choisis une image moins lourde.');
      const ext = (blob.type || 'image/jpeg').split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
      const path = journalId + '/' + id + '/general/' + crypto.randomUUID() + '.' + ext;
      const photo = { id: crypto.randomUUID(), path, tasting_id: id, tasting_item_id: null, sort_order: n, contentType: blob.type || 'image/jpeg', blob };
      photos.push(photo);
      generalPhotos.push({ id: photo.id, photo_path: path, tasting_id: id, tasting_item_id: null, sort_order: n, url: URL.createObjectURL(blob), pending: true });
    }
    await enqueue({ type: 'tasting-save', payload, items: itemRows, removeItemIds, photos });
    const record = { ...payload, items: localItems, photos: generalPhotos, photo: localItems.flatMap(i => i.photos || [])[0]?.url || generalPhotos[0]?.url || old?.photo || '' };
    entries = [record, ...entries.filter(entry => entry.id !== id)];
    await saveSnapshot();
    generalFiles = [];
    itemsDraft = [];
    renderHome();
    renderCollection();
    renderRestaurants();
    await renderStatus();
  }

  async function saveRestaurantLocally(row, isNew, id) {
    const existing = restaurants.find(r => r.id === id);
    const saved = { ...row, id: id || crypto.randomUUID(), created_at: existing?.created_at || new Date().toISOString(), updated_at: new Date().toISOString() };
    await enqueue({ type: 'restaurant-upsert', row: saved });
    restaurants = [saved, ...restaurants.filter(r => r.id !== saved.id)];
    await saveSnapshot();
    renderRestaurants();
    renderHome();
    await renderStatus('Adresse enregistrée sur cet appareil. Elle sera synchronisée à la reconnexion.');
    return saved;
  }

  async function deleteRestaurantLocally(id) {
    await enqueue({ type: 'restaurant-delete', id });
    restaurants = restaurants.filter(r => r.id !== id);
    entries = entries.map(e => e.restaurant_id === id ? { ...e, restaurant_id: null } : e);
    await saveSnapshot();
    renderRestaurants();
    renderHome();
    await renderStatus();
  }

  async function deleteTastingLocally(id) {
    const entry = entries.find(e => e.id === id);
    const paths = [...(entry?.photos || []), ...(entry?.items || []).flatMap(i => i.photos || [])].map(p => p.photo_path).filter(Boolean);
    await enqueue({ type: 'tasting-delete', id, paths });
    entries = entries.filter(e => e.id !== id);
    await saveSnapshot();
    renderHome();
    renderCollection();
    renderRestaurants();
    await renderStatus();
  }

  async function runOperation(job) {
    if (job.type === 'tasting-save') {
      check(await sb.from('tastings').upsert(job.payload));
      if (job.items?.length) check(await sb.from('tasting_items').upsert(job.items, { onConflict: 'id' }));
      if (job.removeItemIds?.length) check(await sb.from('tasting_items').delete().in('id', job.removeItemIds));
      for (const photo of job.photos || []) {
        const uploaded = await sb.storage.from('foodlog-photos').upload(photo.path, photo.blob, { upsert: true, contentType: photo.contentType });
        if (uploaded.error) throw uploaded.error;
        check(await sb.from('tasting_photos').upsert({ id: photo.id, tasting_id: photo.tasting_id, tasting_item_id: photo.tasting_item_id, photo_path: photo.path, sort_order: photo.sort_order }, { onConflict: 'id' }));
      }
      return;
    }
    if (job.type === 'tasting-delete') {
      check(await sb.from('tastings').delete().eq('id', job.id));
      if (job.paths?.length) {
        const removed = await sb.storage.from('foodlog-photos').remove(job.paths);
        if (removed.error) throw removed.error;
      }
      return;
    }
    if (job.type === 'restaurant-upsert') { check(await sb.from('restaurants').upsert(job.row, { onConflict: 'id' })); return; }
    if (job.type === 'restaurant-delete') { check(await sb.from('restaurants').delete().eq('id', job.id)); return; }
    if (job.type === 'settings-save') { check(await sb.from('journal_settings').upsert(job.row)); return; }
    if (job.type === 'category-upsert') { check(await sb.from('categories').upsert(job.row, { onConflict: 'id' })); return; }
    if (job.type === 'category-delete') { check(await sb.from('categories').delete().eq('id', job.id)); return; }
    throw new Error('Type de synchronisation inconnu : ' + job.type);
  }

  async function syncQueue() {
    if (syncing || !navigator.onLine || !sb || !user || !journalId) return;
    syncing = true;
    await renderStatus();
    try {
      const jobs = await pending();
      for (const job of jobs) {
        try {
          await runOperation(job);
          await remove('queue', job.id);
        } catch (error) {
          console.warn('Synchronisation hors ligne en attente', job.type, error);
          break;
        }
      }
    } finally {
      syncing = false;
      await renderStatus();
    }
  }

  async function refreshFromServer() {
    if (!navigator.onLine || !sb || !user || !journalId) return;
    if ((await pendingCount()) > 0) return;
    await Promise.all([loadCategories(), loadSettings(), loadRestaurants()]);
    await loadEntries();
    await saveSnapshot();
  }

  async function handleOnline() {
    if (!navigator.onLine) return;
    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      registration?.update().catch(() => {});
    } catch { /* Service worker updates are optional. */ }
    if (!user || !journalId || !sb) { await renderStatus(); return; }
    await syncQueue();
    if ((await pendingCount()) === 0) {
      try { await refreshFromServer(); } catch (error) { console.warn('Actualisation après reconnexion impossible', error); }
    }
    await renderStatus();
  }

  async function initialize() {
    try {
      await openDb();
      navigator.storage?.persist?.().catch(() => {});
    } catch (error) {
      console.warn('Stockage hors ligne indisponible', error);
    }
    await renderStatus();
  }

  window.foodOffline = {
    initialize,
    snapshot,
    saveSnapshot,
    restore,
    enqueue,
    pending,
    pendingCount,
    isNetworkError,
    saveTastingLocally,
    saveRestaurantLocally,
    deleteRestaurantLocally,
    deleteTastingLocally,
    runOperation,
    syncQueue,
    refreshFromServer,
    handleOnline,
    renderStatus
  };

  window.addEventListener('online', () => { void handleOnline(); });
  window.addEventListener('offline', () => { void renderStatus(); });
  window.addEventListener('pageshow', () => { if (navigator.onLine && user) void handleOnline(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && navigator.onLine && user) void handleOnline(); });
})();
