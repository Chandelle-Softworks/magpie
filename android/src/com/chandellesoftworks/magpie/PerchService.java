package com.chandellesoftworks.magpie;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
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
import android.view.animation.AccelerateDecelerateInterpolator;
import android.view.animation.AccelerateInterpolator;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ImageView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.nio.ByteBuffer;
import java.util.Locale;

/**
 * The magpie perched over other apps. Tap her and she grabs the shiniest thing on the screen; tap her
 * while she is carrying something and she drops it. Left alone she watches what scrolls by and swoops
 * when she sees something she wants.
 *
 * This class has the wings: her window, her flights, and the picture of the screen. What to take is
 * decided in web/perch.js, which runs in a page nobody sees. The screen stays in this phone's memory.
 */
public class PerchService extends Service {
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
    /** A look that takes longer than this is not coming back. */
    private static final long LOST_MS = 45000;
    /** No picture of the screen after this long, and she tries another way of looking. */
    private static final long DARK_MS = 1200;
    private static final long BUBBLE_MS = 5000;
    private static final int CAPTURE_SHORT_SIDE = 720;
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
    private ImageView hanging;            // what is in her beak while she perches
    private TextView homeSpot;

    private MediaProjection projection;
    private VirtualDisplay display;
    private volatile Eyes eyes;
    private int resizes, pauses;          // for her excuse when there is nothing to see
    private volatile int screenW, screenH;

    // Her middle, in screen pixels
    private volatile float x, y;
    private Animator flight;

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
    private ValueAnimator pondering;
    private boolean askNext;              // tapped while she was looking around for herself
    private boolean leaving;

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

    /** Out, and not dozing: an update would snatch her off the screen. */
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
        captureThread = new HandlerThread("magpie-eyes");
        captureThread.start();
        capture = new Handler(captureThread.getLooper());
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Magpie out and about", NotificationManager.IMPORTANCE_LOW);
        channel.setShowBadge(false);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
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
        main.removeCallbacksAndMessages(null);
        if (flight != null) flight.cancel();
        closeEyes();
        if (projection != null) {
            MediaProjection p = projection;
            projection = null;
            p.stop();
        }
        captureThread.quitSafely();
        if (pondering != null) pondering.cancel();
        if (bubble != null) windows.removeView(bubble);
        if (homeSpot != null) windows.removeView(homeSpot);
        if (bird != null) windows.removeView(bird);
        if (hanging != null) windows.removeView(hanging);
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
        leaving = true;
        if (!carrying) {
            stopSelf();
            return;
        }
        keep();
        main.postDelayed(this::stopSelf, 2500);
    }

    private Notification note() {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_perch)
                .setColor(0xFFF4C430)
                .setContentTitle(!seeing ? "Your magpie is dozing" : hungry ? "Your magpie is hungry" : "Your magpie is out")
                .setContentText(!seeing ? "Tap her to wake her up."
                        : hungry ? "Find some food on the screen and tap her. She won’t learn until she eats."
                        : "Tap her to grab something shiny. Tap again to make her drop it.")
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
        p.x = Math.round(x < screenW / 2f ? homeX() + 40 * dp : homeX() - 40 * dp - w);
        p.y = Math.round(homeY() - h / 2f);
        windows.addView(bubble, p);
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

    private void perch() {
        measureScreen();
        bird = new BirdView(this);
        bird.setContentDescription("Magpie");
        bird.setOnTouchListener(new Handling());
        birdAt = overlay(bird.width(), bird.height());
        birdAt.setTitle("Magpie");
        settle();
        place();
        windows.addView(bird, birdAt);
        show();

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
                stopSelf();
                return true;
            }
        });
        mind.loadUrl("file:///android_asset/www/perch.html");
        tellNest("She’s out. Open another app and there she is.");
    }

    private void think(String call) { mind.evaluateJavascript("window.MagpiePerch && MagpiePerch." + call + ";", null); }

    private void measureScreen() {
        Point p = new Point();
        windows.getDefaultDisplay().getRealSize(p);
        screenW = p.x;
        screenH = p.y;
    }

    /** Her spot: against the edge she was last put at, facing in. */
    private float homeX() { return prefs(this).getBoolean("left", false) ? 37 * dp : screenW - 37 * dp; }

    private float homeY() {
        return Math.max(60 * dp, Math.min(screenH - 60 * dp, prefs(this).getFloat("height", 0.3f) * screenH));
    }

    private void settle() {
        x = homeX();
        y = homeY();
        bird.flying = false;
        bird.facingRight = prefs(this).getBoolean("left", false);
        bird.tilt = 0;
        touchable(true);
    }

    private void place() {
        birdAt.width = bird.width();
        birdAt.height = bird.height();
        birdAt.x = Math.round(x - bird.originX());
        birdAt.y = Math.round(y - bird.originY());
        if (bird.isAttachedToWindow()) windows.updateViewLayout(bird, birdAt);
        bird.invalidate();
        if (hanging != null) {
            WindowManager.LayoutParams p = (WindowManager.LayoutParams) hanging.getLayoutParams();
            p.x = Math.round(x + bird.lootX() - p.width / 2f);
            p.y = Math.round(y + bird.lootY() - p.height / 2f);
            windows.updateViewLayout(hanging, p);
        }
    }

    /** Takes the thing out of her drawing and hangs it from her beak, size dp across. Tapping it is tapping her. */
    private void hang(Bitmap loot, float size) {
        hanging = new ImageView(this);
        hanging.setImageBitmap(loot);
        hanging.setOnTouchListener(new Handling());
        int side = Math.round(size * dp);
        WindowManager.LayoutParams p = overlay(side, side);
        p.x = Math.round(x + bird.lootX() - side / 2f);
        p.y = Math.round(y + bird.lootY() - side / 2f);
        windows.addView(hanging, p);
        bird.loot = null;
        bird.invalidate();
    }

    private void touchable(boolean on) {
        if (on) birdAt.flags &= ~WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
        else birdAt.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
    }

    private void show() {
        if (bird == null) return;
        bird.setVisibility(nestOpen ? View.GONE : View.VISIBLE);
        if (nestOpen) hush.run();
        bird.setAlpha(seeing ? 1f : 0.45f);
    }

    /** Taps and drags. Dragged to the foot of the screen she goes home. */
    private final class Handling implements View.OnTouchListener {
        private final int slop = ViewConfiguration.get(PerchService.this).getScaledTouchSlop();
        private float downX, downY, fromX, fromY;
        private boolean strayed;

        @Override
        public boolean onTouch(View v, MotionEvent e) {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX = e.getRawX();
                    downY = e.getRawY();
                    fromX = x;
                    fromY = y;
                    strayed = false;
                    break;
                case MotionEvent.ACTION_MOVE:
                    if (!dragging) {
                        if (flying || Math.hypot(e.getRawX() - downX, e.getRawY() - downY) < slop) break;
                        dragging = true;
                        showHomeSpot(true);
                    }
                    x = fromX + e.getRawX() - downX;
                    y = fromY + e.getRawY() - downY;
                    strayed |= Math.hypot(x - fromX, y - fromY) > 24 * dp || e.getEventTime() - e.getDownTime() > 350;
                    place();
                    boolean over = overHomeSpot();
                    homeSpot.setAlpha(over ? 1f : 0.7f);
                    homeSpot.setTextSize(over ? 19 : 15);
                    break;
                case MotionEvent.ACTION_UP:
                    if (!dragging) {
                        tapped();
                    } else if (!strayed) {
                        endDrag(); // a quick tap with a thumb slides a little
                        tapped();
                    } else if (overHomeSpot()) {
                        endDrag();
                        goHome();
                    } else {
                        prefs(PerchService.this).edit()
                                .putBoolean("left", x < screenW / 2f).putFloat("height", y / screenH).apply();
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
            settle();
            place();
        }
    }

    private boolean overHomeSpot() {
        return Math.hypot(x - screenW / 2f, y - (screenH - 110 * dp)) < 80 * dp;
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
        if (carrying) {
            drop();
        } else if (!seeing) {
            startActivity(new Intent(this, PerchActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } else if (!ready) {
            shake();
            say("She’s still waking up (" + waking + "). Give her a moment.");
        } else if (!sharedInView) {
            say("She can only see the app you shared with her. Pick the entire screen to take her everywhere.");
            startActivity(new Intent(this, PerchActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } else if (looking) {
            askNext = !lookedAsked;
            ponder(true);
        } else if (!flying) {
            retries = 0;
            look(true);
        }
    }

    /** Head to one side, then the other, for as long as she is thinking about what you asked. */
    private void ponder(boolean on) {
        if (!on) {
            if (pondering == null) return;
            pondering.cancel();
            pondering = null;
            bird.tilt = 0;
            bird.invalidate();
            return;
        }
        if (pondering != null) return;
        pondering = ValueAnimator.ofFloat(0, 1);
        pondering.setDuration(1100);
        pondering.setRepeatCount(ValueAnimator.INFINITE);
        pondering.addUpdateListener(v -> {
            if (flight != null || flying) return;
            bird.tilt = 7 * (float) Math.sin(2 * Math.PI * (float) v.getAnimatedValue());
            bird.invalidate();
        });
        pondering.start();
    }

    // ---- Looking ----

    private final Runnable lost = () -> {
        if (!looking) return;
        Log.w("Magpie", "She never came back from looking");
        looking = false;
        ready = false;
        waking = "again";
        ponder(false);
        shake();
        if (lookedAsked) say("She lost her train of thought. Give her a moment, then tap again.");
        mind.reload();
    };

    private void look(boolean asked) {
        if (looking || !ready || !seeing) return;
        looking = true;
        main.removeCallbacks(lost);
        main.postDelayed(lost, LOST_MS);
        lookedAsked = asked;
        askNext = false;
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
        bird.setVisibility(View.INVISIBLE);
        capture.postDelayed(() -> {
            takeFrame();
            main.post(() -> {
                show();
                if (looking) ponder(true);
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
        main.post(() -> think("look(" + lookedAsked + ")"));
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
        shake();
        say("Android isn’t showing her the screen. (Android " + Build.VERSION.SDK_INT + ", " + screenW + "×" + screenH
                + ", resized " + resizes + ", paused " + pauses + ")");
    }

    private String excuse(JSONObject found) {
        switch (found.optString("nothing")) {
            case "blank": return "All she can see is a blank screen. Some apps hide themselves from her.";
            case "muddled": return "She got muddled: " + found.optString("why");
            default: return "She can’t find anything here to carry off.";
        }
    }

    /** What she made of it: { thing: box, sticker: data URL, calm }, { eat: box, learned, calm }, null, or { nothing: why } if you asked. */
    private void saw(JSONObject found) {
        if (!looking) return; // she had been given up on
        looking = false;
        main.removeCallbacks(lost);
        ponder(false);
        lookEnded = SystemClock.uptimeMillis();
        lookTook = lookEnded - lookBegan;
        Log.i("Magpie", "Looked for " + lookTook + " ms" + (found == null ? "" : found.has("nothing") ? ", nothing: " + found.optString("nothing") : ", took something"));
        if (nestOpen || dragging || leaving || !seeing) return;
        if (found == null) {
            if (askNext) look(true);
            return;
        }
        if (found.has("nothing")) {
            shake();
            say(excuse(found));
            return;
        }
        try {
            if (found.has("eat")) {
                eat(found.getJSONObject("eat"), found.optInt("learned"), found.optBoolean("calm"));
                return;
            }
            String url = found.getString("sticker");
            byte[] png = Base64.decode(url.substring(url.indexOf(',') + 1), Base64.DEFAULT);
            Bitmap loot = BitmapFactory.decodeByteArray(png, 0, png.length);
            if (loot != null) fetch(found.getJSONObject("thing"), loot, found.optBoolean("calm"));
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
        public void saw(String json) {
            JSONObject found = null;
            try {
                if (!"null".equals(json)) found = new JSONObject(json);
            } catch (Exception ignored) {}
            JSONObject result = found;
            main.post(() -> PerchService.this.saw(result));
        }

        @JavascriptInterface
        public void stashed() {
            main.post(() -> {
                if (nestOpen) tellNest(null);
                if (leaving) stopSelf();
            });
        }

        @JavascriptInterface
        public void scolded(boolean heard) {
            main.post(() -> {
                if (heard) {
                    nod();
                } else {
                    shake();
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
        public void waking(String stage) { waking = stage; }

        @JavascriptInterface
        public void ready() {
            main.post(() -> {
                ready = true;
                nod();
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
            public void onStop() {
                if (projection != granted) return; // already replaced by a newer one
                projection = null;
                doze();
            }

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
    private void doze() {
        if (carrying) keep();
        closeEyes();
        show();
        refreshNote();
        tellNest(null);
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        if (bird == null) return;
        int w = screenW, h = screenH;
        measureScreen();
        if (w == screenW && h == screenH) return;
        if (Build.VERSION.SDK_INT < 34) resizeEyes(screenW, screenH); // later ones say so themselves
        if (flight != null) flight.end();
        settle();
        place();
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

    // ---- Flying ----

    private interface Step { void at(float k); }

    private void animate(long ms, Step step, Runnable done) {
        ValueAnimator a = ValueAnimator.ofFloat(0, 1);
        a.setDuration(ms);
        a.setInterpolator(new AccelerateDecelerateInterpolator());
        a.addUpdateListener(v -> step.at((float) v.getAnimatedValue()));
        a.addListener(new AnimatorListenerAdapter() {
            private boolean cancelled;

            @Override
            public void onAnimationCancel(Animator v) { cancelled = true; }

            @Override
            public void onAnimationEnd(Animator v) {
                if (flight == v) flight = null;
                if (!cancelled && done != null) done.run();
            }
        });
        flight = a;
        a.start();
    }

    /** From here to there along a bow, up or down by lift. */
    private void arc(float fromX, float fromY, float toX, float toY, float lift, float k) {
        float midX = (fromX + toX) / 2, midY = (fromY + toY) / 2 + lift, r = 1 - k;
        x = r * r * fromX + 2 * r * k * midX + k * k * toX;
        y = r * r * fromY + 2 * r * k * midY + k * k * toY;
    }

    private void fetch(JSONObject thing, Bitmap loot, boolean calm) throws Exception {
        float w = (float) thing.getDouble("w") * screenW, h = (float) thing.getDouble("h") * screenH;
        float thingX = (float) thing.getDouble("x") * screenW + w / 2, thingY = (float) thing.getDouble("y") * screenH + h / 2;
        if (flight != null) flight.end();
        if (calm) {
            grab(loot, BirdView.LOOT);
            showOff();
            place();
            return;
        }
        float startX = x, startY = y;
        flying = true;
        touchable(false);
        bird.flying = true;
        bird.facingRight = thingX > startX;
        float overX = thingX - bird.lootX(), overY = thingY - bird.lootY();
        animate(460, (k) -> {
            arc(startX, startY, overX, overY, -40 * dp, k);
            bird.tilt = (bird.facingRight ? 1 : -1) * -10 * (1 - k);
            place();
        }, () -> {
            // As big as it is on the screen, as far as her window has room for it
            float size = Math.max(BirdView.LOOT, Math.min(130, Math.max(w, h) / dp));
            grab(loot, size);
            touchable(true);
            bird.facingRight = homeX() > overX;
            // Turning round swings the loot to her other side; keep it where it was
            float backX = thingX - bird.lootX(), backY = thingY - bird.lootY();
            animate(620, (k) -> {
                arc(backX, backY, homeX(), homeY(), 46 * dp, k);
                bird.lootSize = size + (BirdView.LOOT - size) * Math.min(1, k * 1.6f);
                bird.tilt = (bird.facingRight ? 1 : -1) * -8 * (float) Math.sin(Math.PI * k);
                place();
            }, () -> {
                flying = false;
                settle();
                place();
                if (carrying) showOff();
            });
        });
    }

    /** Down to the food, a few good pecks, and back to her perch. */
    private void eat(JSONObject food, int learned, boolean calm) throws Exception {
        float foodX = (float) (food.getDouble("x") + food.getDouble("w") / 2) * screenW;
        float foodY = (float) (food.getDouble("y") + food.getDouble("h") / 2) * screenH;
        String thanks = learned > 0 ? "Yum. She thought over " + learned + (learned == 1 ? " thing" : " things") + " you told her."
                : "Yum. She’s listening.";
        if (flight != null) flight.end();
        if (calm) {
            buzz();
            say(thanks);
            tellNest(null);
            return;
        }
        float startX = x, startY = y;
        flying = true;
        touchable(false);
        bird.flying = true;
        bird.facingRight = foodX > startX;
        float overX = foodX - bird.lootX(), overY = foodY - bird.lootY();
        animate(460, (k) -> {
            arc(startX, startY, overX, overY, -40 * dp, k);
            place();
        }, () -> animate(1100, (k) -> {
            float peck = (float) Math.abs(Math.sin(4 * Math.PI * k));
            y = overY - 16 * dp * (1 - peck);
            bird.tilt = (bird.facingRight ? 1 : -1) * 16 * peck;
            place();
        }, () -> {
            buzz();
            bird.tilt = 0;
            bird.facingRight = homeX() > overX;
            animate(560, (k) -> {
                arc(overX, overY, homeX(), homeY(), 46 * dp, k);
                place();
            }, () -> {
                flying = false;
                settle();
                place();
                say(thanks);
                tellNest(null);
                capture.post(this::queueGlance);
            });
        }));
    }

    private void grab(Bitmap loot, float size) {
        carrying = true;
        bird.loot = loot;
        bird.lootSize = size;
        buzz();
    }

    /** Home, with the thing in her beak: the moment to tell her to drop it. */
    private void showOff() {
        hang(bird.loot, BirdView.LOOT);
        main.postDelayed(keepIt, SHOW_OFF_MS);
    }

    private final Runnable keepIt = this::keep;

    private void keep() {
        if (!carrying) return;
        main.removeCallbacks(keepIt);
        carrying = false;
        think("kept()");
        capture.post(this::queueGlance);
        if (flying) {
            bird.loot = null;
            return;
        }
        ImageView tucked = hanging;
        hanging = null;
        animate(260, (k) -> {
            tucked.setScaleX(1 - k);
            tucked.setScaleY(1 - k);
        }, this::nod);
        tucked.postDelayed(() -> windows.removeView(tucked), 300);
    }

    /** Told to drop it. She always does. */
    private void drop() {
        main.removeCallbacks(keepIt);
        carrying = false;
        buzz();
        if (hanging == null) hang(bird.loot, bird.lootSize); // still on her way home
        letFall(hanging);
        hanging = null;
        think("dropped()");
        capture.post(this::queueGlance);
    }

    private void letFall(ImageView falling) {
        falling.setOnTouchListener(null);
        WindowManager.LayoutParams p = (WindowManager.LayoutParams) falling.getLayoutParams();
        p.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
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

    private void nod() { wiggle(-12, 0.5f); }

    private void shake() { wiggle(9, 2); }

    private void wiggle(float degrees, float turns) {
        if (bird == null || flight != null || flying || dragging) return;
        animate(turns < 1 ? 260 : 520, (k) -> {
            bird.tilt = degrees * (float) Math.sin(2 * Math.PI * turns * k);
            bird.invalidate();
        }, () -> {
            bird.tilt = 0;
            bird.invalidate();
        });
    }

    private void buzz() {
        Vibrator v = getSystemService(Vibrator.class);
        if (v != null && v.hasVibrator()) v.vibrate(VibrationEffect.createOneShot(16, VibrationEffect.DEFAULT_AMPLITUDE));
    }
}
