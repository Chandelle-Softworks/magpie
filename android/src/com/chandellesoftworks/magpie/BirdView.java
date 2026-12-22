package com.chandellesoftworks.magpie;

import android.content.Context;
import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.util.Base64;
import android.util.Log;
import android.view.View;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/**
 * The magpie as drawn over other apps, with what she is flying home with. The artwork is the nest's
 * own, and faces left. Her middle sits at (originX, originY) in the view.
 */
final class BirdView extends View {
    private static final float PERCHED_WIDTH = 66, SWOOP_WIDTH = 112;
    static final float LOOT = 54;

    private final float dp;
    private final Bitmap perched, swoop;
    private final Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG);
    private final RectF box = new RectF();

    boolean flying;
    boolean facingRight;
    float tilt;
    /** Drawn in her beak while she flies. Perched, it hangs in a window of its own. */
    Bitmap loot;
    /** Longest side of the loot in dp. */
    float lootSize = LOOT;

    BirdView(Context c) {
        super(c);
        dp = c.getResources().getDisplayMetrics().density;
        perched = art(c.getAssets(), "magpie-perched");
        swoop = art(c.getAssets(), "magpie-swoop");
    }

    /** The drawings are one WebP picture wrapped in an SVG, which Android can't draw by itself. */
    private static Bitmap art(AssetManager assets, String name) {
        try (InputStream in = assets.open("www/icons/" + name + ".svg")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[16384];
            for (int n; (n = in.read(buffer)) != -1; ) out.write(buffer, 0, n);
            String svg = out.toString("UTF-8");
            int from = svg.indexOf("base64,") + 7;
            byte[] webp = Base64.decode(svg.substring(from, svg.indexOf('"', from)), Base64.DEFAULT);
            return BitmapFactory.decodeByteArray(webp, 0, webp.length);
        } catch (Exception e) {
            Log.w("Magpie", "No picture of the magpie", e);
            return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
        }
    }

    private float birdWidth() { return (flying ? SWOOP_WIDTH : PERCHED_WIDTH) * dp; }

    private float birdHeight() {
        Bitmap b = flying ? swoop : perched;
        return birdWidth() * b.getHeight() / b.getWidth();
    }

    // Her window is as small as it can be, because touches on it don't reach the app underneath.
    // In flight there is room for a large find.

    int width() { return Math.round(flying ? 250 * dp : birdWidth() + 8 * dp); }

    int height() { return Math.round(flying ? 250 * dp : birdHeight() + 8 * dp); }

    float originX() { return width() / 2f; }

    float originY() { return height() / 2f; }

    /** Where the middle of the loot hangs, from her middle. */
    float lootX() { return (facingRight ? 1 : -1) * ((flying ? 0.43f : 0.40f) * birdWidth() + (flying ? 0 : 16 * dp)); }

    float lootY() { return (flying ? 0.29f : -0.35f) * birdHeight() + (flying ? 10 : 16) * dp; }

    @Override
    protected void onDraw(Canvas canvas) {
        canvas.translate(originX(), originY());
        canvas.rotate(tilt);
        float w = birdWidth() / 2, h = birdHeight() / 2;
        canvas.save();
        if (facingRight) canvas.scale(-1, 1);
        box.set(-w, -h, w, h);
        canvas.drawBitmap(flying ? swoop : perched, null, box, paint);
        canvas.restore();
        if (loot != null) {
            float k = lootSize * dp / Math.max(loot.getWidth(), loot.getHeight()) / 2;
            float lw = loot.getWidth() * k, lh = loot.getHeight() * k;
            box.set(lootX() - lw, lootY() - lh, lootX() + lw, lootY() + lh);
            canvas.drawBitmap(loot, null, box, paint);
        }
    }
}
