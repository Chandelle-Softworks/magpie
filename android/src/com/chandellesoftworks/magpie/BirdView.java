package com.chandellesoftworks.magpie;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.util.Base64;
import android.util.Log;
import android.view.MotionEvent;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.util.Locale;

/**
 * The magpie as seen over other apps: the 3D bird of web/bird, in a see-through page (web/perch-bird.js).
 * She works out her own flights there. Here is a cut-out of the screen that travels with her, no larger
 * than she needs. Everything the page says arrives on the main thread,
 * except moved(), which only leaves a note.
 */
@SuppressLint("ViewConstructor")
final class BirdView extends FrameLayout {
    interface Listener {
        /** The page is loaded, or loaded anew: tell it where she lives. */
        void birdReady();
        /** Her window should be somewhere else, or another size. */
        void birdMoved();
        /** She has it in her bill. */
        void birdGrabbed();
        void birdAte();
        /** An errand is over. ok is false when she had to give up on it. */
        void birdDone(String errand, boolean ok);
        /** She let go of it here: its middle in pixels, its longest side in dp, and how it hung. */
        void birdLetGo(float x, float y, float size, float degrees);
        /** The branch she perches on, growing in from the left: its size, and where on it she stands, in dp. */
        void birdWood(Bitmap picture, float w, float h, float standX, float standY);
        void birdFailed(String why);
    }

    /** The sides of the page in dp, as in web/perch-bird.js. The window shows a part of it. */
    private static final float VIEW = 320;

    private final float dp;
    private final Listener listener;
    private WebView page;
    boolean ready;

    // Where the page looks and how much of it to show, in dp. Android moves a window a moment before it shows
    // what is new in it, so her place in the window hardly ever changes: she would jump.
    private volatile float viewX, viewY;
    private volatile boolean told;
    private float viewW = 1, viewH = 1, spotX, spotY;

    BirdView(Context c, Listener listener) {
        super(c);
        this.listener = listener;
        dp = c.getResources().getDisplayMetrics().density;
        load();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void load() {
        ready = false;
        WebView w = page = new WebView(getContext());
        w.setBackgroundColor(Color.TRANSPARENT);
        w.setVerticalScrollBarEnabled(false);
        w.setHorizontalScrollBarEnabled(false);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setTextZoom(100);
        w.addJavascriptInterface(new Bridge(), "MagpieBirdAndroid");
        w.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.i("Magpie", "bird: " + m.message());
                return true;
            }
        });
        w.setWebViewClient(new WebViewClient() {
            @Override
            public boolean onRenderProcessGone(WebView gone, RenderProcessGoneDetail detail) {
                if (gone == page) {
                    removeView(gone);
                    load();
                }
                gone.destroy();
                return true;
            }
        });
        addView(w, new LayoutParams(Math.round(VIEW * dp), Math.round(VIEW * dp)));
        w.loadUrl("file:///android_asset/www/perch-bird.html");
    }

    /** Touches are for the window's own listener, never for the page. */
    @Override
    public boolean onInterceptTouchEvent(MotionEvent e) { return true; }

    void destroy() {
        WebView w = page;
        page = null;
        removeView(w);
        w.destroy();
    }

    /** Asks the page for something: a call on MagpieOver, with numbers in dp. */
    void ask(String call, Object... args) {
        if (page != null) page.evaluateJavascript("window.MagpieOver && MagpieOver." + String.format(Locale.US, call, args) + ";", null);
    }

    // ---- Her window, in pixels ----

    int left() { return Math.round(viewX * dp); }

    int top() { return Math.round(viewY * dp); }

    int width() { return Math.max(1, Math.round(viewW * dp)); }

    int height() { return Math.max(1, Math.round(viewH * dp)); }

    float middleX() { return left() + spotX * dp; }

    float middleY() { return top() + spotY * dp; }

    private final class Bridge {
        /** The page is there. x and y: where in it her body is. */
        @JavascriptInterface
        public void open(float x, float y) {
            post(() -> {
                spotX = x;
                spotY = y;
                listener.birdReady();
            });
        }

        /** Every frame while she flies. Only the newest counts. */
        @JavascriptInterface
        public void moved(float x, float y) {
            viewX = x;
            viewY = y;
            if (told) return;
            told = true;
            post(() -> {
                told = false;
                listener.birdMoved();
            });
        }

        @JavascriptInterface
        public void size(float w, float h) {
            post(() -> {
                viewW = w;
                viewH = h;
                listener.birdMoved();
            });
        }

        @JavascriptInterface
        public void ready() { post(() -> ready = true); }

        @JavascriptInterface
        public void grabbed() { post(listener::birdGrabbed); }

        @JavascriptInterface
        public void ate() { post(listener::birdAte); }

        @JavascriptInterface
        public void done(String errand, boolean ok) { post(() -> listener.birdDone(errand, ok)); }

        @JavascriptInterface
        public void fell(float x, float y, float size, float degrees) { post(() -> listener.birdLetGo(x * dp, y * dp, size, degrees)); }

        @JavascriptInterface
        public void wood(String url, float w, float h, float standX, float standY) {
            byte[] png = Base64.decode(url.substring(url.indexOf(',') + 1), Base64.DEFAULT);
            Bitmap picture = BitmapFactory.decodeByteArray(png, 0, png.length);
            if (picture != null) post(() -> listener.birdWood(picture, w, h, standX, standY));
        }

        @JavascriptInterface
        public void failed(String why) { post(() -> listener.birdFailed(why)); }
    }
}
