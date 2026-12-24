// Magpie v0.4 Multi-Cloud Backup (OneDrive, Google Drive)
// Works with zero backend servers:
// - Android APK, OneDrive: signs in to Microsoft in the browser and uses OneDrive's own service (OneDrive.java),
//   because OneDrive doesn't accept new files through Android's picker
// - Android APK, Google Drive and others: uses Android Storage Access Framework (persistable cloud URI)
// - Desktop/Chrome Web: uses File System Access API (persisted handle in IndexedDB to OneDrive / Google Drive folder)
// - iOS/Safari fallback: uses native Share Sheet / Files app (OneDrive, Google Drive)
(function (global) {
  'use strict';

  const DEFAULT_FILENAME = 'magpie-nest-backup.magpie.json';
  const HANDLE_KEY = 'cloudBackupHandle';
  const META_KEY = 'cloudBackupMeta';

  let pendingAndroidResolver = null;
  let autoBackupTimer = null;
  let onStatusChangeCb = null;

  function hasAndroidCloud() {
    return Boolean(window.MagpieAndroid && typeof window.MagpieAndroid.getCloudBackupStatus === 'function');
  }

  function hasFileSystemAccess() {
    return typeof window.showSaveFilePicker === 'function' && typeof window.showOpenFilePicker === 'function';
  }

  // Native Android bridge callback
  window.MagpieCloudCallback = function (jsonStr) {
    let payload = null;
    try { payload = JSON.parse(jsonStr); } catch (_) { payload = { ok: false, error: 'Invalid bridge response.' }; }
    if (pendingAndroidResolver) {
      const resolve = pendingAndroidResolver;
      pendingAndroidResolver = null;
      resolve(payload);
    } else if (payload.signedIn) {
      // Android closed Magpie while the browser was open, so nothing is waiting: finish, then show the result
      mergeThenBackUp().then((res) => { if (res.ok && res.finds) location.reload(); });
    }
    if (onStatusChangeCb) onStatusChangeCb();
  };

  // A OneDrive that already holds a nest (a new phone, a reinstall) is added to this one before it is
  // overwritten. Where both have a find, the later edit wins.
  async function mergeThenBackUp() {
    const cloud = await callAndroidAsync(() => window.MagpieAndroid.readCloudBackup());
    let finds = 0;
    if (!cloud.ok) return cloud;
    if (cloud.content) {
      try {
        const bundle = JSON.parse(cloud.content);
        const mine = new Map((await MagpieStore.getAllFinds()).map((f) => [f.id, f]));
        const nests = new Map((await MagpieStore.getAllNests()).map((n) => [n.id, n]));
        if (Array.isArray(bundle.finds)) {
          bundle.finds = bundle.finds.filter((f) => !mine.has(f.id) || (f.updatedAt || 0) > (mine.get(f.id).updatedAt || 0));
        }
        if (Array.isArray(bundle.nests)) bundle.nests = bundle.nests.map((n) => joined(nests.get(n.id), n));
        finds = (await takeIn(bundle)).finds;
      } catch (err) {
        return { ok: false, error: `Couldn’t read the backup already in OneDrive, so it was left alone. ${err.message || ''}`.trim() };
      }
    }
    const json = JSON.stringify(await MagpieStore.exportAll());
    const saved = await callAndroidAsync(() => window.MagpieAndroid.writeCloudBackup(json));
    return saved.ok ? { ...saved, provider: 'OneDrive', finds } : saved;
  }

  // A nest both have stays as it is here, and gets what was built into it elsewhere
  function joined(here, there) {
    if (!here) return there;
    const mine = here.pieces || [], ids = new Set(mine.map((p) => p.id)), more = (there.pieces || []).filter((p) => !ids.has(p.id));
    return more.length ? { ...here, pieces: [...mine, ...more] } : here;
  }

  // Windows only writes over a backup once it is told that what was in it is safely in the nest
  async function takeIn(bundle) {
    const imported = await MagpieStore.importAll(bundle);
    window.MagpieAndroid.cloudBackupTaken?.();
    return imported;
  }

  function callAndroidAsync(invoker) {
    return new Promise((resolve) => {
      pendingAndroidResolver = resolve;
      try {
        invoker();
      } catch (err) {
        pendingAndroidResolver = null;
        resolve({ ok: false, error: err && err.message ? err.message : 'Cloud action failed.' });
      }
    });
  }

  function detectProviderFromName(nameOrUri, fallbackProvider) {
    const s = String(nameOrUri || '').toLowerCase();
    if (s.includes('onedrive') || s.includes('skydrive') || s.includes('microsoft')) return 'OneDrive';
    if (s.includes('google') || s.includes('docs.storage') || s.includes('gdrive')) return 'Google Drive';
    return fallbackProvider || 'Cloud Drive';
  }

  async function getStatus() {
    const autoEnabled = await MagpieStore.getSetting('cloudAutoBackup', true);
    if (hasAndroidCloud()) {
      try {
        const raw = window.MagpieAndroid.getCloudBackupStatus();
        const st = JSON.parse(raw || '{}');
        return {
          mode: 'android-saf',
          linked: Boolean(st.linked),
          fileName: st.fileName || DEFAULT_FILENAME,
          provider: st.providerLabel || 'Cloud Drive',
          lastSyncedAt: st.lastSyncedAt || 0,
          autoEnabled: Boolean(autoEnabled)
        };
      } catch (_) {}
    }

    const meta = (await MagpieStore.getSetting(META_KEY, null)) || {};
    const handle = hasFileSystemAccess() ? await MagpieStore.getSetting(HANDLE_KEY, null) : null;
    return {
      mode: hasFileSystemAccess() ? 'web-fsa' : 'web-share',
      linked: Boolean(handle),
      fileName: (handle && handle.name) || meta.fileName || DEFAULT_FILENAME,
      provider: meta.provider || 'Cloud Drive',
      lastSyncedAt: meta.lastSyncedAt || 0,
      autoEnabled: Boolean(autoEnabled)
    };
  }

  async function setAutoBackup(enabled) {
    await MagpieStore.setSetting('cloudAutoBackup', Boolean(enabled));
    if (onStatusChangeCb) onStatusChangeCb();
  }

  async function ensureHandlePermission(handle, mode = 'readwrite') {
    if (!handle) return false;
    if (typeof handle.queryPermission === 'function') {
      const q = await handle.queryPermission({ mode });
      if (q === 'granted') return true;
    }
    if (typeof handle.requestPermission === 'function') {
      const r = await handle.requestPermission({ mode });
      return r === 'granted';
    }
    return true;
  }

  // Pick a new cloud backup destination (Google Drive or OneDrive)
  async function connectNew(providerHint = 'Cloud Drive') {
    if (hasAndroidCloud() && providerHint === 'OneDrive') {
      const res = await callAndroidAsync(() => window.MagpieAndroid.signInToOneDrive());
      return res.ok ? mergeThenBackUp() : res;
    }

    const json = JSON.stringify(await MagpieStore.exportAll());

    if (hasAndroidCloud()) {
      const res = await callAndroidAsync(() =>
        window.MagpieAndroid.pickNewCloudBackupFile(DEFAULT_FILENAME, providerHint, json)
      );
      return { ...res, provider: res.providerLabel };
    }

    if (hasFileSystemAccess()) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: DEFAULT_FILENAME,
          types: [{ description: 'Magpie Nest Backup', accept: { 'application/json': ['.json', '.magpie.json'] } }]
        });
        const writable = await handle.createWritable();
        await writable.write(json);
        await writable.close();
        const now = Date.now();
        await MagpieStore.setSetting(HANDLE_KEY, handle);
        await MagpieStore.setSetting(META_KEY, {
          provider: detectProviderFromName(handle.name, providerHint),
          fileName: handle.name || DEFAULT_FILENAME,
          lastSyncedAt: now
        });
        if (onStatusChangeCb) onStatusChangeCb();
        return { ok: true, fileName: handle.name, provider: providerHint, lastSyncedAt: now };
      } catch (err) {
        if (err && err.name === 'AbortError') return { ok: false, cancelled: true };
        return { ok: false, error: err && err.message ? err.message : 'Could not link cloud file.' };
      }
    }

    // iOS / Safari fallback: open native Share Sheet so user can save directly to OneDrive or Google Drive
    try {
      const file = new File([json], DEFAULT_FILENAME, { type: 'application/json' });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `Magpie Nest Backup (${providerHint})` });
      } else {
        const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = DEFAULT_FILENAME;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1200);
      }
      const now = Date.now();
      await MagpieStore.setSetting(META_KEY, { provider: providerHint, fileName: DEFAULT_FILENAME, lastSyncedAt: now });
      if (onStatusChangeCb) onStatusChangeCb();
      return { ok: true, shared: true, provider: providerHint, lastSyncedAt: now };
    } catch (err) {
      if (err && err.name === 'AbortError') return { ok: false, cancelled: true };
      return { ok: false, error: err && err.message ? err.message : 'Backup cancelled.' };
    }
  }

  // Link an existing backup file from Google Drive / OneDrive and restore it
  async function linkAndRestoreExisting(providerHint = 'Cloud Drive') {
    if (hasAndroidCloud()) {
      const res = await callAndroidAsync(() => window.MagpieAndroid.linkExistingCloudBackupFile(providerHint));
      if (!res.ok || !res.content) return res;
      try {
        const imported = await takeIn(JSON.parse(res.content));
        return { ok: true, ...imported, fileName: res.fileName, provider: res.providerLabel || providerHint };
      } catch (err) {
        return { ok: false, error: err.message || 'Not a valid Magpie backup file.' };
      }
    }

    if (hasFileSystemAccess()) {
      try {
        const [handle] = await window.showOpenFilePicker({
          multiple: false,
          types: [{ description: 'Magpie Nest Backup', accept: { 'application/json': ['.json', '.magpie.json'] } }]
        });
        const file = await handle.getFile();
        const text = await file.text();
        const imported = await MagpieStore.importAll(JSON.parse(text));
        const now = Date.now();
        await MagpieStore.setSetting(HANDLE_KEY, handle);
        await MagpieStore.setSetting(META_KEY, {
          provider: detectProviderFromName(handle.name, providerHint),
          fileName: handle.name || DEFAULT_FILENAME,
          lastSyncedAt: now
        });
        if (onStatusChangeCb) onStatusChangeCb();
        return { ok: true, ...imported, fileName: handle.name, provider: providerHint };
      } catch (err) {
        if (err && err.name === 'AbortError') return { ok: false, cancelled: true };
        return { ok: false, error: err && err.message ? err.message : 'Could not open backup file.' };
      }
    }

    return { ok: false, useFileInput: true };
  }

  // Push latest nest snapshot to the linked cloud file
  async function backupNow(silent = false) {
    if (hasAndroidCloud()) {
      // Never synced means the nest already in OneDrive hasn't been read yet, so don't write over it
      const status = await getStatus();
      if (status.linked && status.provider === 'OneDrive' && !status.lastSyncedAt) return mergeThenBackUp();
    }
    const json = JSON.stringify(await MagpieStore.exportAll());

    if (hasAndroidCloud()) {
      const status = await getStatus();
      if (!status.linked) return { ok: false, unlinked: true };
      const saved = await callAndroidAsync(() => window.MagpieAndroid.writeCloudBackup(json));
      // Windows shares the phone's file, and notices when the phone has written to it since
      return saved.stale ? mergeThenBackUp() : saved;
    }

    if (hasFileSystemAccess()) {
      const handle = await MagpieStore.getSetting(HANDLE_KEY, null);
      if (!handle) return { ok: false, unlinked: true };
      const okPerm = silent
        ? (typeof handle.queryPermission === 'function' ? (await handle.queryPermission({ mode: 'readwrite' })) === 'granted' : true)
        : await ensureHandlePermission(handle, 'readwrite');
      if (!okPerm) return { ok: false, needsPermission: true };
      try {
        const writable = await handle.createWritable();
        await writable.write(json);
        await writable.close();
        const now = Date.now();
        const meta = (await MagpieStore.getSetting(META_KEY, null)) || {};
        await MagpieStore.setSetting(META_KEY, { ...meta, fileName: handle.name || DEFAULT_FILENAME, lastSyncedAt: now });
        if (onStatusChangeCb) onStatusChangeCb();
        return { ok: true, lastSyncedAt: now };
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : 'Cloud write failed.' };
      }
    }

    return { ok: false, unlinked: true };
  }

  // Pull & merge from the already-linked cloud file
  async function restoreFromLinked() {
    if (hasAndroidCloud()) {
      const res = await callAndroidAsync(() => window.MagpieAndroid.readCloudBackup());
      if (res.empty) return { ok: false, error: 'The backup is no longer in OneDrive. Tap Back up now to save a new one.' };
      if (!res.ok || !res.content) return res;
      try {
        const imported = await takeIn(JSON.parse(res.content));
        return { ok: true, ...imported };
      } catch (err) {
        return { ok: false, error: err.message || 'Not a valid Magpie backup file.' };
      }
    }

    if (hasFileSystemAccess()) {
      const handle = await MagpieStore.getSetting(HANDLE_KEY, null);
      if (!handle) return { ok: false, unlinked: true };
      const okPerm = await ensureHandlePermission(handle, 'read');
      if (!okPerm) return { ok: false, error: 'Permission denied to read cloud file.' };
      try {
        const file = await handle.getFile();
        const imported = await MagpieStore.importAll(JSON.parse(await file.text()));
        return { ok: true, ...imported };
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : 'Could not restore backup.' };
      }
    }

    return { ok: false, unlinked: true };
  }

  async function unlink() {
    if (hasAndroidCloud()) {
      window.MagpieAndroid.unlinkCloudBackup();
    }
    await MagpieStore.setSetting(HANDLE_KEY, null);
    await MagpieStore.setSetting(META_KEY, null);
    if (onStatusChangeCb) onStatusChangeCb();
  }

  // Debounced silent auto-backup triggered after any nest mutation
  function scheduleAutoBackup() {
    clearTimeout(autoBackupTimer);
    autoBackupTimer = setTimeout(async () => {
      try {
        const st = await getStatus();
        if (st.linked && st.autoEnabled) {
          await backupNow(true);
        }
      } catch (_) {}
    }, 2400);
  }

  function onStatusChange(cb) {
    onStatusChangeCb = cb;
  }

  global.MagpieCloud = {
    getStatus,
    setAutoBackup,
    connectNew,
    linkAndRestoreExisting,
    backupNow,
    restoreFromLinked,
    unlink,
    scheduleAutoBackup,
    onStatusChange
  };
})(window);
