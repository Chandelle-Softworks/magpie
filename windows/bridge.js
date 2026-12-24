// What the pages find in the Android app, on Windows. Every page gets this before its own scripts run.
// The names are Android's, so the pages need not know which of the two they are in.
(function () {
  'use strict';
  const windows = window.chrome && window.chrome.webview;
  if (!windows || window.top !== window) return;
  const tell = (names) => Object.fromEntries(names.map((name) => [name, (...args) => windows.postMessage([name, ...args])]));
  const page = location.pathname.split('/').pop();

  if (page === 'perch-bird.html') {
    window.MagpieBirdAndroid = tell(['open', 'moved', 'size', 'ready', 'grabbed', 'ate', 'done', 'fell', 'wood', 'failed']);
    // One of her calls, with her bill going along. Between calls the sound is off, so that nothing keeps the speaker awake.
    window.MagpieSpeak = () => {
      const sounds = window.MagpieSounds;
      if (!sounds.callDue()) return;
      sounds.setOn(true);
      setTimeout(() => {
        const { duration } = sounds.pickCall();
        if (sounds.hear('call', { ms: duration })) window.MagpieOver.call(duration);
        setTimeout(() => sounds.setOn(false), duration + 400);
      }, 500);
    };
  } else if (page === 'perch.html') {
    const eyes = windows.hostObjects.sync.eyes;
    window.MagpiePerchAndroid = {
      ...tell(['saw', 'thinking', 'fed', 'stashed', 'scolded', 'mood', 'waking', 'ready', 'failed']),
      screen: () => eyes.Screen(),
      bird: () => eyes.Bird(),
      busy: () => eyes.Busy(),
      pixels: (x, y, w, h, outW, outH) => eyes.Pixels(x, y, w, h, outW, outH)
    };
  } else {
    const nest = windows.hostObjects.sync.nest;
    window.MagpieAndroid = {
      ...tell(['startPerch', 'stopPerch', 'setPerchAuto', 'setSounds', 'shareImage', 'exportNestFile', 'signInToOneDrive',
        'installUpdate', 'pickNewCloudBackupFile', 'linkExistingCloudBackupFile', 'writeCloudBackup', 'readCloudBackup', 'cloudBackupTaken', 'unlinkCloudBackup']),
      perchStatus: () => nest.PerchStatus(),
      getCloudBackupStatus: () => nest.BackupStatus()
    };
  }
})();
