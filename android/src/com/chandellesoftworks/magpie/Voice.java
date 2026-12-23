package com.chandellesoftworks.magpie;

import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetFileDescriptor;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.SoundPool;
import android.os.SystemClock;
import android.util.Log;

import java.io.IOException;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Random;
import java.util.Set;

/**
 * Her calls while she sits over other apps, from the recordings in web/sounds.
 * She never takes the sound away from anything: with music or a video playing, on a call, or with the
 * phone on silent, vibrate or do not disturb, she keeps her beak shut.
 */
final class Voice {
    private static final String PREFS = "magpie_sounds";
    /** How long each call lasts in ms, as in web/sounds.js. */
    private static final int[] CALL_MS = {560, 800, 860, 660};

    /** She calls now and then, not with every bubble. As in web/sounds.js. */
    private static final long CALL_REST_MS = 60000;
    private static long calledAt = -CALL_REST_MS;

    private final Context context;
    private final AudioManager audio;
    private final SoundPool pool;
    private final Map<String, Integer> sounds = new HashMap<>();
    private final Set<Integer> loaded = new HashSet<>();
    private final Random random = new Random();
    private int last = -1;

    Voice(Context c) {
        context = c;
        audio = c.getSystemService(AudioManager.class);
        // Counts as the phone's own noises, so it goes by the system volume and never asks for the speaker
        pool = new SoundPool.Builder().setMaxStreams(3).setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()).build();
        pool.setOnLoadCompleteListener((p, id, status) -> { if (status == 0) loaded.add(id); });
        for (int i = 1; i <= CALL_MS.length; i++) load("call-" + i);
    }

    private void load(String name) {
        try (AssetFileDescriptor file = context.getAssets().openFd("www/sounds/" + name + ".wav")) {
            sounds.put(name, pool.load(file, 1));
        } catch (IOException e) {
            Log.w("Magpie", "No sound " + name, e);
        }
    }

    static boolean on(Context c) { return prefs(c).getBoolean("on", true); }

    static void setOn(Context c, boolean on) { prefs(c).edit().putBoolean("on", on).apply(); }

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    /** On silent, on vibrate, or not to be disturbed. */
    static boolean phoneIsQuiet(Context c) {
        if (c.getSystemService(AudioManager.class).getRingerMode() != AudioManager.RINGER_MODE_NORMAL) return true;
        return c.getSystemService(NotificationManager.class).getCurrentInterruptionFilter()
                > NotificationManager.INTERRUPTION_FILTER_ALL;
    }

    private boolean welcome() {
        return on(context) && !phoneIsQuiet(context) && !audio.isMusicActive() && audio.getMode() == AudioManager.MODE_NORMAL;
    }

    /** One of her calls. Returns how long it lasts in ms, for her bill to move to, or 0 if she kept quiet. */
    int call() {
        long now = SystemClock.elapsedRealtime();
        if (now - calledAt < CALL_REST_MS || !welcome()) return 0;
        int i = random.nextInt(CALL_MS.length);
        if (i == last) i = (i + 1) % CALL_MS.length;
        Integer id = sounds.get("call-" + (i + 1));
        if (id == null || !loaded.contains(id) || pool.play(id, 0.6f, 0.6f, 1, 0, 1f) == 0) return 0;
        last = i;
        calledAt = now;
        return CALL_MS[i];
    }

    void release() { pool.release(); }
}
