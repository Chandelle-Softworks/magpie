package com.chandellesoftworks.magpie;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.graphics.drawable.GradientDrawable;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Base64;
import android.util.Log;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.view.animation.AccelerateInterpolator;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.ByteBuffer;
import java.util.Locale;

/**
 * The magpie perched over other apps. Tap her, then tap what you want, or wait and she grabs the
 * shiniest thing on the screen; tap her while she is carrying something to keep, drop, swap or edit it. Left alone she watches what scrolls by and swoops
 * when she sees something she wants.
 *
 * This class has her window, her errands and the picture of the screen. What to take is decided in
 * web/perch.js, which runs in a page nobody sees. How she flies there is up to the 3D bird (BirdView,
 * web/perch-bird.js). The screen stays in this phone's memory.
 */
public class PerchService extends Service implements BirdView.Listener {
    static final String EXTRA_RESULT = "result";
    static final String EXTRA_DATA = "data";
    private static final String ACTION_HOME = "home";
    private static final String PREFS = "perch";
    private static final String CHANNEL = "perch";
    private static final int NOTE = 7;

    /** How long she shows you what she has before it goes in the nest. */
    private static final long SHOW_OFF_MS = 3500;
    private static final long GLANCE_MS = 250;
    private static final long MOVING_LOOK_MS = 900;
    /** Long enough for a frame without her in it. */
    private static final long BLINK_MS = 180;
    /** Without a thought for this long, she is not coming back from a look or from waking up. */
    private static final long LOST_MS = 25000;
    /** After a tap on her, how long you have to point at what you want before she chooses. */
    private static final long AIM_MS = 4000;
    /** How long she waits to hear what to do with the thing in her beak. Then she keeps it. */
    private static final long CHOICE_MS = 8000;
    /** No picture of the screen after this long, and she tries another way of looking. */
    private static final long DARK_MS = 1200;
    private static final long BUBBLE_MS = 5000;
    /** No errand takes this long. If one does, the page she lives in has stopped. */
    private static final long ASTRAY_MS = 12000, ANOTHER_DIVE_MS = 4000;
    /** Longest side of what she carries home, in dp, as in web/perch-bird.js. */
    private static final float LOOT = 54;
    private static final int CAPTURE_SHORT_SIDE = 1080;
    private static final int THUMB_W = 24, THUMB_H = 48;
    /** Average change in brightness (0 to 255) of the small picture that counts as something new. */
    private static final float CHANGED = 5f;
    private static final float MOVING = 1.5f;

    private static volatile PerchService live;

    private final Handler main = new Handler(Looper.getMainLooper());
    private HandlerThread captureThread;
    private Handler capture;
    private WindowManager windows;
    private float dp;

    private WebView mind;
    private BirdView bird;
    private WindowManager.LayoutParams birdAt;
    private Bitmap loot;                  // what is in her bill
    private TextView homeSpot;
    private ImageView wood;               // the branch under her feet; it stays when she flies off
    private WindowManager.LayoutParams woodAt;
    private float woodX, woodY;           // where on it she stands

    private MediaProjection projection;
    private VirtualDisplay display;
    private volatile Eyes eyes;
    private int resizes, pauses;          // for her excuse when there is nothing to see
    private volatile int screenW, screenH;

    // Her middle, in screen pixels
    private volatile float x, y;

    private volatile boolean ready;       // the page is loaded and her eyes are open
    private volatile boolean seeing;      // Android lets us see the screen
    private volatile boolean looking;     // the page is thinking
    private volatile boolean flying;
    private volatile boolean carrying;
    private volatile boolean dragging;
    private volatile boolean nestOpen;
    private volatile boolean auto;
    private volatile boolean hungry;
    private volatile String waking = "opening"; // how far the page has got
    private boolean sharedInView = true;  // false when only one app is shared and another is open
    private int retries;
    private volatile TextView bubble;
    private Voice voice;
    private int turn;                     // which look this is; answers to an older one are ignored
    private View aiming;                  // over the whole screen while you may point at something
    private boolean pointed;              // you pointed at something
    private boolean swapping;             // only what you point at will do
    private JSONObject ownPick;           // what she would take herself, while you may still point
    private View choices;                 // keep, drop, swap or edit
    private boolean askAtHome;            // tapped on her way home: ask when she gets there
    private boolean editing;              // it goes in the nest, and then on to the table
    private int wakeUps;                  // how often she had to start over
    private boolean leaving;
    private boolean outOfSight, stashed;  // going home: she has left the screen, and her find is saved
    private float fingerX, fingerY;

    // The capture thread's own
    private float[] lastThumb, lookedThumb;
    private boolean glanceQueued;

    private volatile long lookBegan, lookEnded, lookTook;
    private volatile boolean lookedAsked;

    // The screen she is looking at right now, as RGBA bytes
    private volatile byte[] frame;
    private volatile int frameW, frameH;
    private volatile String birdBox = "null";

    // ---- For the rest of the app ----

    static boolean out() { return live != null; }

    /** Out and about: an update would snatch her off the screen. */
    static boolean awake() {
        PerchService s = live;
        return s != null && s.seeing;
    }

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, MODE_PRIVATE); }

    static boolean auto(Context c) { return prefs(c).getBoolean("auto", true); }

    static void setAuto(Context c, boolean on) {
        prefs(c).edit().putBoolean("auto", on).apply();
        PerchService s = live;
        if (s != null) s.auto = on;
    }

    /** With the nest open she is in it, not on top of it. */
    static void nestOpened(boolean open) {
        PerchService s = live;
        if (s == null) return;
        s.main.post(() -> {
            s.nestOpen = open;
            if (open) s.stopAiming();
            if (open && s.carrying) s.keep();
            s.show();
        });
    }

    static void callHome() {
        PerchService s = live;
        if (s != null) s.main.post(s::goHome);
    }

    // ---- Coming and going ----

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        live = this;
        auto = auto(this);
        nestOpen = MainActivity.front != null;
        windows = getSystemService(WindowManager.class);
        dp = getResources().getDisplayMetrics().density;
        voice = new Voice(this);
        captureThread = new HandlerThread("magpie-eyes");
        captureThread.start();
        capture = new Handler(captureThread.getLooper());
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Magpie out and about", NotificationManager.IMPORTANCE_LOW);
        channel.setShowBadge(false);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
        IntentFilter back = new IntentFilter(Intent.ACTION_SCREEN_ON);
        back.addAction(Intent.ACTION_USER_PRESENT);
        registerReceiver(screenBack, back);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_HOME.equals(action)) {
            goHome();
            return START_NOT_STICKY;
        }
        Intent data = intent == null ? null : intent.getParcelableExtra(EXTRA_DATA);
        if (data == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTE, note(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
            } else {
                startForeground(NOTE, note());
            }
            if (bird == null) perch();
            openEyes(getSystemService(MediaProjectionManager.class)
                    .getMediaProjection(intent.getIntExtra(EXTRA_RESULT, 0), data));
        } catch (RuntimeException e) {
            Log.w("Magpie", "She could not go out", e);
            say("She couldn’t go out. Try again.");
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        live = null;
        unregisterReceiver(screenBack);
        main.removeCallbacksAndMessages(null);
        closeEyes();
        if (projection != null) {
            MediaProjection p = projection;
            projection = null;
            p.stop();
        }
        captureThread.quitSafely();
        voice.release();
        if (bubble != null) windows.removeView(bubble);
        if (aiming != null) windows.removeView(aiming);
        if (choices != null) windows.removeView(choices);
        if (homeSpot != null) windows.removeView(homeSpot);
        if (wood != null) windows.removeView(wood);
        if (bird != null) {
            windows.removeView(bird);
            bird.destroy();
        }
        if (mind != null) mind.destroy();
        tellNest(null);
        super.onDestroy();
    }

    private static void tellNest(String note) {
        MainActivity nest = MainActivity.current;
        if (nest != null) nest.perchChanged(note);
    }

    /** Whatever she has in her beak goes in the nest first; nobody told her to drop it. */
    private void goHome() {
        if (leaving) return;
        stopAiming();
        leaving = true;
        hush.run();
        if (nestOpen || !bird.ready) outOfSight = true;
        if (screenAway()) { // nobody to see her fly, and an animation may not even run
            outOfSight = true;
            bird.setVisibility(View.GONE);
            wood.setVisibility(View.GONE);
        }
        stashed = !carrying;
        if (carrying) think("kept()");
        carrying = false;
        main.removeCallbacks(keepIt);
        closeChoices();
        flying = true;
        if (!outOfSight) bird.ask("leave()");
        gone();
        main.postDelayed(this::stopSelf, 4000);
    }

    private void gone() { if (leaving && outOfSight && stashed) stopSelf(); }

    private Notification note() {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_perch)
                .setColor(0xFFF4C430)
                .setContentTitle(hungry ? "Your magpie is hungry" : "Your magpie is out")
                .setContentText(hungry ? "Find some food on the screen and tap her. She won’t learn until she eats."
                        : "Tap her, then tap what you want. Or let her pick.")
                .setContentIntent(open)
                .setOngoing(true)
                .setShowWhen(false)
                .addAction(new Notification.Action.Builder(null, "Call her home", command(ACTION_HOME, 2)).build())
                .build();
    }

    private PendingIntent command(String action, int id) {
        return PendingIntent.getService(this, id, new Intent(this, PerchService.class).setAction(action),
                PendingIntent.FLAG_IMMUTABLE);
    }

    private void refreshNote() {
        if (live == this && bird != null) getSystemService(NotificationManager.class).notify(NOTE, note());
    }

    /** Android hides toasts from an app whose notifications are off, so while she is out she speaks for herself. */
    private void say(String text) {
        if (bird == null || nestOpen || leaving) {
            Toast.makeText(this, text, Toast.LENGTH_LONG).show();
            return;
        }
        hush.run();
        main.removeCallbacks(hush);
        bubble = new TextView(this);
        bubble.setText(text);
        bubble.setTextSize(14);
        bubble.setTextColor(0xFF0D1526);
        int pad = Math.round(12 * dp);
        bubble.setPadding(pad, pad * 3 / 4, pad, pad * 3 / 4);
        GradientDrawable paper = new GradientDrawable();
        paper.setColor(0xFFF8F1E0);
        paper.setCornerRadius(14 * dp);
        bubble.setBackground(paper);
        bubble.setMaxWidth(Math.round(Math.min(260 * dp, screenW - 100 * dp)));
        bubble.setOnClickListener(v -> hush.run());
        bubble.measure(View.MeasureSpec.UNSPECIFIED, View.MeasureSpec.UNSPECIFIED);
        int w = bubble.getMeasuredWidth(), h = bubble.getMeasuredHeight();
        WindowManager.LayoutParams p = overlay(w, h);
        p.x = Math.round(homeLeft() ? homeX() + 46 * dp : homeX() - 46 * dp - w);
        p.y = Math.round(homeY() - 30 * dp - h / 2f);
        windows.addView(bubble, p);
        int ms = voice.call();
        if (ms > 0) bird.ask("call(%d)", ms); // her bill goes with it
        main.postDelayed(hush, BUBBLE_MS + 40L * text.length());
    }

    private final Runnable hush = () -> {
        if (bubble != null) windows.removeView(bubble);
        bubble = null;
    };

    // ---- Her window ----

    private static WindowManager.LayoutParams overlay(int w, int h) {
        WindowManager.LayoutParams p = new WindowManager.LayoutParams(w, h,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                        | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT);
        p.gravity = Gravity.TOP | Gravity.LEFT;
        if (Build.VERSION.SDK_INT >= 28) {
            p.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
        if (Build.VERSION.SDK_INT >= 30) p.setFitInsetsTypes(0); // count from the corner of the glass
        return p;
    }

    /**
     * Android makes a window that lets touches through see-through as well, and a ghost of a magpie is no
     * magpie. So hers takes touches, also in flight, and is kept as small as she is.
     */
    private void perch() {
        measureScreen();
        bird = new BirdView(this, this);
        bird.setContentDescription("Magpie");
        bird.setOnTouchListener(new Handling());
        birdAt = overlay(bird.width(), bird.height());
        birdAt.setTitle("Magpie");
        flying = true; // until she has landed
        wood = new ImageView(this); // before her, so that it is behind her
        woodAt = overlay(1, 1);
        windows.addView(wood, woodAt);
        windows.addView(bird, birdAt);
        show();
        tellNest("She’s out. Open another app and there she is.");
    }

    /** Opens the page she thinks in. Not before she has landed, or her first flight would stutter. */
    private void wake() {
        if (mind != null) return;
        ready = false;
        waking = "opening";
        main.removeCallbacks(lost);
        main.postDelayed(lost, LOST_MS);
        mind = new WebView(this);
        WebSettings s = mind.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        // Out of sight, but not something Android may put to sleep
        mind.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        mind.addJavascriptInterface(new Bridge(), "MagpiePerchAndroid");
        mind.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.i("Magpie", "perch: " + m.message());
                return true;
            }
        });
        mind.setWebViewClient(new WebViewClient() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                Log.w("Magpie", "Her page is gone");
                if (view == mind) startOver();
                return true;
            }
        });
        mind.loadUrl("file:///android_asset/www/perch.html");
    }

    /** A new page in place of one that has died or stopped answering. */
    private void startOver() {
        if (leaving || live != this) return;
        stopAiming();
        turn++;
        looking = false;
        ponder(false);
        if (carrying) { // the page had it, and the page is gone
            carrying = false;
            main.removeCallbacks(keepIt);
            closeChoices();
            bird.ask("letGo()");
        }
        WebView old = mind;
        mind = null;
        old.destroy();
        if (++wakeUps > 3) {
            say("She keeps nodding off (" + waking + "). Call her home and send her out again.");
            stopSelf();
            return;
        }
        wake();
    }

    private void think(String call) { if (mind != null) mind.evaluateJavascript("window.MagpiePerch && MagpiePerch." + call + ";", null); }

    private void measureScreen() {
        Point p = new Point();
        windows.getDefaultDisplay().getRealSize(p);
        screenW = p.x;
        screenH = p.y;
    }

    private boolean homeLeft() { return prefs(this).getBoolean("left", false); }

    /** Her spot, under her feet: near the edge she was last put at, facing in. */
    private float homeX() { return homeLeft() ? 52 * dp : screenW - 52 * dp; }

    private float homeY() {
        return Math.max(90 * dp, Math.min(screenH - 60 * dp, prefs(this).getFloat("height", 0.3f) * screenH + 30 * dp));
    }

    /** Tells her how big the screen is and where on it she lives. */
    private void room() {
        bird.ask("room(%.1f,%.1f,%.1f,%.1f,'%s')", screenW / dp, screenH / dp, homeX() / dp, homeY() / dp, homeLeft() ? "right" : "left");
        growWood();
    }

    private void growWood() {
        wood.setScaleX(homeLeft() ? 1 : -1);
        woodAt.x = homeLeft() ? Math.round(homeX() - woodX) : Math.round(homeX() + woodX) - woodAt.width;
        woodAt.y = Math.round(homeY() - woodY);
        windows.updateViewLayout(wood, woodAt);
    }

    @Override
    public void birdWood(Bitmap picture, float w, float h, float standX, float standY) {
        wood.setImageBitmap(picture);
        woodAt.width = Math.round(w * dp);
        woodAt.height = Math.round(h * dp);
        woodX = standX * dp;
        woodY = standY * dp;
        growWood();
    }

    // ---- What she reports (BirdView.Listener) ----

    @Override
    public void birdReady() {
        // The page is new, so whatever she was doing is over
        room();
        fly("home()");
        if (nestOpen) wake();
    }

    @Override
    public void birdMoved() {
        x = bird.middleX();
        y = bird.middleY();
        birdAt.width = bird.width();
        birdAt.height = bird.height();
        birdAt.x = bird.left();
        birdAt.y = bird.top();
        if (bird.isAttachedToWindow()) windows.updateViewLayout(bird, birdAt);
    }

    @Override
    public void birdGrabbed() {
        if (!flying || loot == null || leaving) return;
        carrying = true;
        buzz();
        birdMoved();
    }

    @Override
    public void birdAte() { buzz(); }

    @Override
    public void birdDone(String errand, boolean ok) {
        main.removeCallbacks(astray);
        if (errand.equals("leave")) {
            outOfSight = true;
            gone();
            return;
        }
        if (dragging || leaving) return;
        if (!ok) { // the way was cut off
            fly("home()");
            return;
        }
        flying = false;
        birdMoved();
        wake();
        if (errand.equals("eat")) think("ate()");
        if (carrying) showOff();
        else capture.post(this::queueGlance);
    }

    @Override
    public void birdLetGo(float atX, float atY, float size, float degrees) {
        if (size > 0) letFall(atX, atY, size, degrees);
        else letFall(x, y, LOOT, 0); // her page is new and knows nothing about it
    }

    @Override
    public void birdFailed(String why) {
        Log.w("Magpie", "No bird to show: " + why);
        Toast.makeText(this, "This phone can’t draw her (" + why + ").", Toast.LENGTH_LONG).show();
        stopSelf();
    }

    /** Sends her off. Until birdDone a tap on her only counts when she is carrying something. */
    private void fly(String errand, Object... args) {
        flying = true;
        main.removeCallbacks(astray);
        main.postDelayed(astray, ASTRAY_MS);
        bird.ask(errand, args);
    }

    private final Runnable astray = () -> {
        if (nestOpen) return; // she flies on when it closes
        Log.w("Magpie", "She did not come back");
        flying = false;
        wake();
        birdMoved();
        if (carrying) keep();
    };

    private void show() {
        if (bird == null) return;
        bird.setVisibility(nestOpen ? View.GONE : View.VISIBLE);
        wood.setVisibility(nestOpen ? View.GONE : View.VISIBLE);
        if (nestOpen) hush.run();
        bird.ask("show(%b)", !nestOpen);
        if (flying && !nestOpen) {
            main.removeCallbacks(astray);
            main.postDelayed(astray, ASTRAY_MS);
        }
        fade(1);
    }

    private void fade(float alpha) {
        birdAt.alpha = woodAt.alpha = alpha;
        windows.updateViewLayout(bird, birdAt);
        windows.updateViewLayout(wood, woodAt);
    }

    /** Taps and drags. Dragged to the foot of the screen she goes home. */
    private final class Handling implements View.OnTouchListener {
        private final int slop = ViewConfiguration.get(PerchService.this).getScaledTouchSlop();
        private float downX, downY;
        private boolean strayed;

        @Override
        public boolean onTouch(View v, MotionEvent e) {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX = e.getRawX();
                    downY = e.getRawY();
                    strayed = false;
                    break;
                case MotionEvent.ACTION_MOVE:
                    if (!dragging) {
                        if (flying || Math.hypot(e.getRawX() - downX, e.getRawY() - downY) < slop) break;
                        dragging = true;
                        showHomeSpot(true);
                    }
                    fingerX = e.getRawX();
                    fingerY = e.getRawY();
                    strayed |= Math.hypot(fingerX - downX, fingerY - downY) > 24 * dp || e.getEventTime() - e.getDownTime() > 350;
                    if (strayed) bird.ask("follow(%.1f,%.1f)", fingerX / dp, fingerY / dp); // she comes along, flying
                    boolean over = overHomeSpot();
                    homeSpot.setAlpha(over ? 1f : 0.7f);
                    homeSpot.setTextSize(over ? 19 : 15);
                    break;
                case MotionEvent.ACTION_UP:
                    if (!dragging) {
                        tapped();
                    } else if (!strayed) {
                        dragging = false; // a quick tap with a thumb slides a little
                        showHomeSpot(false);
                        tapped();
                    } else if (overHomeSpot()) {
                        endDrag();
                        goHome();
                    } else {
                        prefs(PerchService.this).edit()
                                .putBoolean("left", fingerX < screenW / 2f).putFloat("height", fingerY / screenH).apply();
                        endDrag();
                    }
                    break;
                case MotionEvent.ACTION_CANCEL:
                    if (dragging) endDrag();
                    break;
                default:
            }
            return true;
        }

        private void endDrag() {
            dragging = false;
            showHomeSpot(false);
            room();
            fly("home()");
        }
    }

    private boolean overHomeSpot() {
        return Math.hypot(fingerX - screenW / 2f, fingerY - (screenH - 110 * dp)) < 80 * dp;
    }

    private void showHomeSpot(boolean on) {
        if (homeSpot == null) {
            homeSpot = new TextView(this);
            homeSpot.setText("Home");
            homeSpot.setTextColor(0xFF0D1526);
            homeSpot.setGravity(Gravity.CENTER);
            GradientDrawable round = new GradientDrawable();
            round.setShape(GradientDrawable.OVAL);
            round.setColor(0xFFF4C430);
            homeSpot.setBackground(round);
            int size = Math.round(84 * dp);
            WindowManager.LayoutParams p = overlay(size, size);
            p.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
            windows.addView(homeSpot, p);
        }
        WindowManager.LayoutParams p = (WindowManager.LayoutParams) homeSpot.getLayoutParams();
        p.x = (screenW - p.width) / 2;
        p.y = Math.round(screenH - 110 * dp - p.height / 2f);
        windows.updateViewLayout(homeSpot, p);
        homeSpot.setVisibility(on ? View.VISIBLE : View.GONE);
    }

    private void tapped() {
        checkSharing();
        if (leaving) return;
        if (carrying) {
            if (choices != null) drop(); // tapped twice: she drops it, whatever else was on offer
            else if (flying) askAtHome = true;
            else offerChoices();
        } else if (!ready) {
            say("She’s still waking up (" + waking + "). Give her a moment.");
        } else if (!sharedInView) {
            say("She can only see the app you shared with her. Pick the entire screen to take her everywhere.");
            askToSee();
        } else if (!flying && !(looking && lookedAsked)) {
            retries = 0;
            looking = false; // whatever she was looking at for herself can wait
            swapping = false;
            look(true);
        }
    }

    /** Android's question, from the start: one you walked away from earlier would only close itself. */
    private void askToSee() {
        startActivity(new Intent(this, PerchActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
    }

    /** Her eyes go from one spot on the screen to the next for as long as she is thinking about what you asked. */
    private void ponder(boolean on) { bird.ask("search(%b)", on); }

    // ---- Looking ----

    private final Runnable lost = () -> {
        if (ready && !looking) return;
        Log.w("Magpie", "She stopped answering, " + (ready ? "looking" : waking));
        if (ready && lookedAsked) say("She lost her train of thought. Give her a moment, then tap again.");
        // A page that hangs takes the process it runs in along. The nest runs in it too, and starts over like she does.
        if (Build.VERSION.SDK_INT >= 29 && mind.getWebViewRenderProcess() != null && mind.getWebViewRenderProcess().terminate()) return;
        startOver();
    };

    private void look(boolean asked) {
        if (looking || !ready || !seeing) return;
        looking = true;
        turn++;
        pointed = false;
        lookedAsked = asked;
        if (!asked) {
            birdBox = String.format(Locale.US, "{\"x\":%.4f,\"y\":%.4f,\"w\":%.4f,\"h\":%.4f}",
                    birdAt.x / (float) screenW, birdAt.y / (float) screenH,
                    birdAt.width / (float) screenW, birdAt.height / (float) screenH);
            capture.post(this::takeFrame);
            return;
        }
        // The thing you mean may be right behind her, so she ducks out of the picture
        birdBox = "null";
        hush.run();
        fade(0);
        capture.postDelayed(() -> {
            takeFrame();
            main.post(() -> {
                fade(1);
                if (looking) startAiming();
            });
        }, BLINK_MS);
    }

    /** On the capture thread: keeps a copy of the screen as it is now, and sets her thinking about it. */
    private void takeFrame() {
        lookBegan = SystemClock.uptimeMillis();
        Eyes e = eyes;
        ByteBuffer from = e == null ? null : e.pixels();
        if (from == null) {
            main.post(this::nothingToSee);
            return;
        }
        lookedThumb = thumb(e, from);
        int w = e.w, h = e.h, stride = e.stride();
        byte[] copy = frame != null && frame.length == w * h * 4 ? frame : new byte[w * h * 4];
        for (int row = 0; row < h; row++) {
            from.position(row * stride);
            from.get(copy, row * w * 4, w * 4);
        }
        frame = copy;
        frameW = w;
        frameH = h;
        main.post(() -> {
            if (!looking || lookedAsked && swapping) return;
            main.removeCallbacks(lost);
            main.postDelayed(lost, LOST_MS);
            think("look(" + lookedAsked + "," + turn + ")");
        });
    }

    // ---- Pointing ----

    /**
     * She has seen the screen and is thinking about it. Meanwhile you may point at what you want. Tap her
     * again, swipe or wait, and she takes her own pick.
     */
    private void startAiming() {
        ownPick = null;
        aiming = new View(this);
        aiming.setBackgroundColor(0x38000000);
        aiming.setContentDescription("Tap what you want");
        aiming.setOnTouchListener(new View.OnTouchListener() {
            private final int slop = ViewConfiguration.get(PerchService.this).getScaledTouchSlop();
            private float downX, downY;

            @Override
            public boolean onTouch(View v, MotionEvent e) {
                if (e.getActionMasked() == MotionEvent.ACTION_DOWN) {
                    downX = e.getRawX();
                    downY = e.getRawY();
                } else if (e.getActionMasked() == MotionEvent.ACTION_UP) {
                    boolean slid = Math.hypot(e.getRawX() - downX, e.getRawY() - downY) > 2 * slop;
                    if (slid || Math.hypot(downX - x, downY - y) < 40 * dp) herOwnPick.run();
                    else pointedAt(downX, downY);
                }
                return true;
            }
        });
        windows.addView(aiming, overlay(screenW, screenH));
        say(swapping ? "Tap what you want instead." : "Tap what you want, or let her pick.");
        main.removeCallbacks(hush);
        main.postDelayed(herOwnPick, swapping ? CHOICE_MS : AIM_MS);
        if (!swapping) ponder(true);
    }

    private void pointedAt(float atX, float atY) {
        closeAiming();
        buzz();
        turn++;
        pointed = true;
        bird.ask("lookAt(%.1f,%.1f)", atX / dp, atY / dp);
        main.removeCallbacks(lost);
        main.postDelayed(lost, LOST_MS);
        think(String.format(Locale.US, "look(true,%d,{x:%.4f,y:%.4f})", turn, atX / screenW, atY / screenH));
    }

    private final Runnable herOwnPick = () -> {
        closeAiming();
        if (swapping) {
            looking = false;
            capture.post(this::queueGlance);
        } else if (ownPick != null) {
            saw(ownPick);
        }
    };

    private void closeAiming() {
        main.removeCallbacks(herOwnPick);
        if (aiming == null) return;
        windows.removeView(aiming);
        aiming = null;
        hush.run();
    }

    /** Something else came up: forget about this look. */
    private void stopAiming() {
        if (aiming == null) return;
        closeAiming();
        turn++;
        looking = false;
        ponder(false);
    }

    /** Android has not handed over any picture of the screen. Try the other ways of looking, then say so. */
    private void nothingToSee() {
        looking = false;
        if (!seeing || display == null) return;
        Log.w("Magpie", "No picture of the screen, try " + retries);
        if (!lookedAsked) return;
        if (retries++ < Eyes.KINDS) {
            main.removeCallbacks(dark);
            lookAnotherWay();
            main.postDelayed(() -> look(true), 600);
            return;
        }
        ponder(false);
        say("Android isn’t showing her the screen. (Android " + Build.VERSION.SDK_INT + ", " + screenW + "×" + screenH
                + ", resized " + resizes + ", paused " + pauses + ")");
    }

    private String excuse(JSONObject found, boolean pointed) {
        switch (found.optString("nothing")) {
            case "blank": return "All she can see is a blank screen. Some apps hide themselves from her.";
            case "muddled": return "She got muddled: " + found.optString("why");
            default: return pointed ? "She can’t get hold of that." : "She can’t find anything here to carry off.";
        }
    }

    /** What she made of it: { thing: box, sticker: data URL, calm }, { eat: box, calm }, { dive: points, fury }, null, or { nothing: why } if you asked. */
    private void saw(JSONObject found) {
        if (!looking) return; // she had been given up on
        main.removeCallbacks(lost);
        wakeUps = 0;
        if (aiming != null) { // you may still point at something else
            ownPick = found;
            ponder(false);
            return;
        }
        looking = false;
        ponder(false);
        lookEnded = SystemClock.uptimeMillis();
        lookTook = lookEnded - lookBegan;
        Log.i("Magpie", "Looked for " + lookTook + " ms" + (found == null ? "" : found.has("nothing") ? ", nothing: " + found.optString("nothing") : found.has("dive") ? ", diving at a child" : ", took something"));
        if (nestOpen || dragging || leaving || !seeing) return;
        if (found == null) return;
        if (found.has("nothing")) {
            say(excuse(found, pointed));
            return;
        }
        try {
            if (found.has("dive")) {
                JSONArray children = found.getJSONArray("dive");
                StringBuilder spots = new StringBuilder();
                for (int i = 0; i < children.length(); i++) {
                    JSONObject child = children.getJSONObject(i);
                    spots.append(String.format(Locale.US, "{x:%.1f,y:%.1f},", child.getDouble("x") * screenW / dp, child.getDouble("y") * screenH / dp));
                }
                Log.i("Magpie", "Dives: " + children.length() + ", fury " + found.optDouble("fury"));
                fly("dive([%s],%.2f)", spots, found.optDouble("fury", 0));
                main.removeCallbacks(astray);
                main.postDelayed(astray, ASTRAY_MS + ANOTHER_DIVE_MS * (children.length() - 1));
                return;
            }
            if (found.has("eat")) {
                JSONObject food = found.getJSONObject("eat");
                fly("eat(%.1f,%.1f,%b)", (food.getDouble("x") + food.getDouble("w") / 2) * screenW / dp,
                        (food.getDouble("y") + food.getDouble("h") / 2) * screenH / dp, found.optBoolean("calm"));
                return;
            }
            String url = found.getString("sticker");
            byte[] png = Base64.decode(url.substring(url.indexOf(',') + 1), Base64.DEFAULT);
            Bitmap picture = BitmapFactory.decodeByteArray(png, 0, png.length);
            if (picture == null) return;
            loot = picture;
            JSONObject thing = found.getJSONObject("thing");
            fly("fetch('%s',%.1f,%.1f,%.1f,%.1f,%b)", url, thing.getDouble("x") * screenW / dp, thing.getDouble("y") * screenH / dp,
                    thing.getDouble("w") * screenW / dp, thing.getDouble("h") * screenH / dp, found.optBoolean("calm"));
        } catch (Exception e) {
            Log.w("Magpie", "She dropped it on the way", e);
        }
    }

    /** What the page may ask for. Called on a WebView thread. */
    private final class Bridge {
        @JavascriptInterface
        public String screen() { return "{\"width\":" + frameW + ",\"height\":" + frameH + "}"; }

        @JavascriptInterface
        public String bird() { return birdBox; }

        /** A piece of the screen (as shares of it), shrunk or stretched to outW by outH, as base64 RGBA. */
        @JavascriptInterface
        public String pixels(double bx, double by, double bw, double bh, int outW, int outH) {
            return Base64.encodeToString(Pixels.piece(frame, frameW, frameH,
                    bx * frameW, by * frameH, bw * frameW, bh * frameH, outW, outH), Base64.NO_WRAP);
        }

        @JavascriptInterface
        public void saw(String json, int about) {
            JSONObject found = null;
            try {
                if (!"null".equals(json)) found = new JSONObject(json);
            } catch (Exception ignored) {}
            JSONObject result = found;
            main.post(() -> { if (about == turn) PerchService.this.saw(result); });
        }

        /** She is still at it. Slow is not lost. */
        @JavascriptInterface
        public void thinking() {
            main.post(() -> {
                if (ready && !looking) return;
                main.removeCallbacks(lost);
                main.postDelayed(lost, LOST_MS);
            });
        }

        @JavascriptInterface
        public void fed(int learned) {
            main.post(() -> {
                say(learned > 0 ? "Yum. She thought over " + learned + (learned == 1 ? " thing" : " things") + " you told her."
                        : "Yum. She’s listening.");
                tellNest(null);
            });
        }

        @JavascriptInterface
        public void stashed(String id) {
            main.post(() -> {
                if (editing) {
                    editing = false;
                    startActivity(new Intent(PerchService.this, MainActivity.class).putExtra(MainActivity.EXTRA_EDIT, id)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
                }
                if (nestOpen) tellNest(null);
                stashed = true;
                gone();
            });
        }

        @JavascriptInterface
        public void scolded(boolean heard) {
            main.post(() -> {
                if (heard) {
                    bird.ask("rouse()"); // shakes out her feathers, and on with it
                } else {
                    say("She dropped it, but she’s too hungry to learn from it.");
                }
            });
        }

        @JavascriptInterface
        public void mood(boolean isHungry) {
            if (hungry == isHungry) return;
            hungry = isHungry;
            main.post(PerchService.this::refreshNote);
        }

        @JavascriptInterface
        public void waking(String stage) {
            waking = stage;
            thinking();
        }

        @JavascriptInterface
        public void ready() {
            main.post(() -> {
                ready = true;
                main.removeCallbacks(lost);
                capture.post(PerchService.this::queueGlance);
            });
        }

        @JavascriptInterface
        public void failed(String why) {
            main.post(() -> {
                say("She couldn’t wake up: " + why);
                stopSelf();
            });
        }

        /** True while her head is needed for something else than catching up on old finds. */
        @JavascriptInterface
        public boolean busy() { return looking || flying || carrying || nestOpen; }
    }

    // ---- Seeing the screen ----

    private void openEyes(MediaProjection granted) {
        closeEyes();
        projection = granted;
        projection.registerCallback(new MediaProjection.Callback() {
            @Override
            public void onStop() { blinded(granted); }

            @Override
            public void onCapturedContentResize(int w, int h) { resizeEyes(w, h); }

            @Override
            public void onCapturedContentVisibilityChanged(boolean visible) { sharedInView = visible; }
        }, main);
        measureScreen();
        resizes = pauses = 0;
        eyes = openEyes(prefs(this).getInt("eyes", 0), screenW, screenH);
        display = projection.createVirtualDisplay("Magpie", eyes.surfaceW, eyes.surfaceH,
                getResources().getDisplayMetrics().densityDpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                eyes.surface(), new VirtualDisplay.Callback() {
                    @Override
                    public void onPaused() { pauses++; }

                    @Override
                    public void onStopped() { blinded(granted); } // in case a phone only says it here
                }, main);
        darkTries = 0;
        main.removeCallbacks(dark);
        main.postDelayed(dark, DARK_MS);
        seeing = true;
        sharedInView = true;
        lookEnded = 0;
        show();
        refreshNote();
        tellNest(null);
    }

    private Eyes openEyes(int kind, int w, int h) {
        Eyes[] made = new Eyes[1];
        made[0] = Eyes.open(kind, w, h, CAPTURE_SHORT_SIDE, capture, () -> { if (made[0] == eyes) queueGlance(); });
        return made[0];
    }

    private void resizeEyes(int w, int h) {
        if (display == null || w <= 0 || h <= 0) return;
        resizes++;
        Eyes now = openEyes(eyes.kind, w, h);
        // Android also says so when nothing has changed, and a new surface only costs her the picture she has
        if (now.surfaceW == eyes.surfaceW && now.surfaceH == eyes.surfaceH) capture.post(now::close);
        else lookThrough(now);
    }

    private void lookThrough(Eyes now) {
        Eyes old = eyes;
        eyes = now;
        if (now.surfaceW != old.surfaceW || now.surfaceH != old.surfaceH) {
            display.resize(now.surfaceW, now.surfaceH, getResources().getDisplayMetrics().densityDpi);
        }
        display.setSurface(now.surface());
        retire(old);
    }

    private int darkTries;

    /** Some phones never paint on one kind of surface. The kind that worked is the one she starts with next time. */
    private final Runnable dark = this::checkEyes;

    private void checkEyes() {
        if (display == null || eyes == null) return;
        if (eyes.frames > 0) {
            prefs(this).edit().putInt("eyes", eyes.kind).apply();
            return;
        }
        if (++darkTries >= Eyes.KINDS) return; // a tap goes round them again
        lookAnotherWay();
        main.postDelayed(dark, DARK_MS);
    }

    private void lookAnotherWay() {
        int kind = (eyes.kind + 1) % Eyes.KINDS;
        Log.w("Magpie", "No picture of the screen with eyes " + eyes.kind + ", trying " + kind);
        lookThrough(openEyes(kind, screenW, screenH));
    }

    private void closeEyes() {
        seeing = false;
        if (display != null) display.release();
        display = null;
        if (eyes != null) retire(eyes);
        eyes = null;
    }

    private void retire(Eyes old) {
        capture.post(() -> {
            lastThumb = lookedThumb = null;
            old.close();
        });
    }

    /** Android has stopped showing us the screen (the phone was locked, say). She waits to be woken. */
    /** She no longer gets to see the screen: you stopped sharing it, or the phone was locked. Either way she goes. */
    private void blinded(MediaProjection was) {
        if (projection != was) return; // already replaced by a newer one
        projection = null;
        closeEyes();
        goHome();
    }

    /** In case a phone ended the sharing without a word. */
    private void checkSharing() {
        if (display != null && !display.getDisplay().isValid()) blinded(projection);
    }

    private final BroadcastReceiver screenBack = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) { checkSharing(); }
    };

    private boolean screenAway() {
        return getSystemService(KeyguardManager.class).isKeyguardLocked()
                || !getSystemService(PowerManager.class).isInteractive();
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        if (bird == null) return;
        int w = screenW, h = screenH;
        measureScreen();
        if (w == screenW && h == screenH) return;
        stopAiming();
        if (choices != null) keep();
        if (Build.VERSION.SDK_INT < 34) resizeEyes(screenW, screenH); // later ones say so themselves
        room();
    }

    private void queueGlance() {
        if (glanceQueued) return;
        glanceQueued = true;
        capture.postDelayed(() -> {
            glanceQueued = false;
            glance();
        }, GLANCE_MS);
    }

    /**
     * A cheap look at a tiny copy of the screen: has something new come up? If so, and it is holding
     * still or a moment has passed, she takes a proper look. A still screen costs nothing at all.
     */
    private void glance() {
        Eyes e = eyes;
        if (!auto || !ready || !seeing || nestOpen || e == null) return;
        ByteBuffer px = e.pixels();
        if (px == null) return;
        float[] now = thumb(e, px);
        boolean moving = Pixels.difference(now, lastThumb) > MOVING;
        lastThumb = now;
        if (Pixels.difference(now, lookedThumb) < CHANGED) return;
        long since = SystemClock.uptimeMillis() - lookEnded;
        // A slow phone gets longer rests, so the app you are using stays smooth
        boolean rested = since > Math.max(moving ? MOVING_LOOK_MS : 0, 2 * lookTook);
        if (looking || flying || carrying || dragging || !rested || !sharedInView || bubble != null) {
            queueGlance();
            return;
        }
        main.post(() -> { if (!flying && !carrying && !dragging && !leaving) look(false); });
    }

    /** Brightness in a coarse grid, leaving out the part of the screen she is on. */
    private float[] thumb(Eyes e, ByteBuffer px) {
        int w = e.w, h = e.h, stride = e.stride();
        float[] out = new float[THUMB_W * THUMB_H];
        float birdX = x / screenW * THUMB_W, birdY = y / screenH * THUMB_H;
        for (int j = 0, o = 0; j < THUMB_H; j++) {
            for (int i = 0; i < THUMB_W; i++, o++) {
                if (Math.abs(i + 0.5f - birdX) < 4 && Math.abs(j + 0.5f - birdY) < 4) {
                    out[o] = -1;
                    continue;
                }
                int sum = 0;
                for (int k = 0; k < 9; k++) {
                    int row = (int) ((j + (k / 3 + 0.5f) / 3) / THUMB_H * h);
                    int column = (int) ((i + (k % 3 + 0.5f) / 3) / THUMB_W * w);
                    int at = row * stride + column * 4;
                    sum += (px.get(at) & 255) + 2 * (px.get(at + 1) & 255) + (px.get(at + 2) & 255);
                }
                out[o] = sum / 36f;
            }
        }
        return out;
    }

    // ---- What she carries ----

    /** Home, with the thing in her bill: the moment to tell her to drop it. */
    private void showOff() {
        if (askAtHome) offerChoices();
        else main.postDelayed(keepIt, SHOW_OFF_MS);
    }

    /** Keep it, drop it, swap it for something else, or edit how it was cut out. */
    private void offerChoices() {
        askAtHome = false;
        hush.run();
        main.removeCallbacks(keepIt);
        main.postDelayed(keepIt, CHOICE_MS);
        LinearLayout row = new LinearLayout(this);
        GradientDrawable paper = new GradientDrawable();
        paper.setColor(0xFFF8F1E0);
        paper.setCornerRadius(22 * dp);
        row.setBackground(paper);
        int pad = Math.round(6 * dp);
        row.setPadding(pad, 0, pad, 0);
        choice(row, "Keep", this::keep);
        choice(row, "Drop", this::drop);
        choice(row, "Swap", this::swap);
        choice(row, "Edit", () -> {
            editing = true;
            keep();
        });
        row.measure(View.MeasureSpec.UNSPECIFIED, View.MeasureSpec.UNSPECIFIED);
        int w = row.getMeasuredWidth(), h = row.getMeasuredHeight();
        WindowManager.LayoutParams p = overlay(w, h);
        // Under her, clear of the thing hanging from her beak
        p.x = Math.round(Math.max(8 * dp, Math.min(screenW - w - 8 * dp, x - w / 2f)));
        p.y = Math.round(y + 66 * dp + h > screenH ? y - 45 * dp - h : y + 66 * dp);
        choices = row;
        windows.addView(row, p);
    }

    private void choice(LinearLayout row, String name, Runnable then) {
        TextView t = new TextView(this);
        t.setText(name);
        t.setTextSize(15);
        t.setTextColor(0xFF0D1526);
        t.setGravity(Gravity.CENTER);
        t.setMinHeight(Math.round(48 * dp));
        t.setPadding(Math.round(13 * dp), 0, Math.round(13 * dp), 0);
        t.setOnClickListener(v -> then.run());
        row.addView(t);
    }

    private void closeChoices() {
        askAtHome = false;
        if (choices != null) windows.removeView(choices);
        choices = null;
    }

    /** She lets go of this one and waits for you to point at another. */
    private void swap() {
        letGo("swapped()");
        swapping = true;
        retries = 0;
        look(true);
    }

    private final Runnable keepIt = this::keep;

    private void keep() {
        if (!carrying) return;
        main.removeCallbacks(keepIt);
        closeChoices();
        carrying = false;
        think("kept()");
        capture.post(this::queueGlance);
        loot = null;
        if (!nestOpen) fly("stash()"); // off to the nest with it, and back
        else bird.ask("forget()");
    }

    /** Told to drop it. She always does. */
    private void drop() { letGo("dropped()"); }

    private void letGo(String how) {
        main.removeCallbacks(keepIt);
        closeChoices();
        carrying = false;
        buzz();
        bird.ask("letGo()"); // and birdLetGo() lets it fall from there
        think(how);
        capture.post(this::queueGlance);
    }

    /** Down it goes, size dp across, from where its middle is now. */
    private void letFall(float atX, float atY, float size, float degrees) {
        if (loot == null) return;
        ImageView falling = new ImageView(this);
        falling.setImageBitmap(loot);
        falling.setRotation(degrees);
        loot = null;
        int side = Math.round(size * dp);
        WindowManager.LayoutParams p = overlay(side, side);
        p.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
        p.x = Math.round(atX - side / 2f);
        p.y = Math.round(atY - side / 2f);
        windows.addView(falling, p);
        int top = p.y;
        ValueAnimator a = ValueAnimator.ofFloat(0, 1);
        a.setDuration(700);
        a.setInterpolator(new AccelerateInterpolator(1.6f));
        a.addUpdateListener((v) -> {
            float k = (float) v.getAnimatedValue();
            p.y = Math.round(top + k * (screenH - top));
            falling.setAlpha(1 - 0.6f * k);
            windows.updateViewLayout(falling, p);
        });
        a.addListener(new AnimatorListenerAdapter() {
            @Override
            public void onAnimationEnd(Animator v) { windows.removeView(falling); }
        });
        a.start();
    }

    private void buzz() {
        Vibrator v = getSystemService(Vibrator.class);
        if (v != null && v.hasVibrator()) v.vibrate(VibrationEffect.createOneShot(16, VibrationEffect.DEFAULT_AMPLITUDE));
    }
}
