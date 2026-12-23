package com.chandellesoftworks.magpie;

import android.graphics.PixelFormat;
import android.graphics.SurfaceTexture;
import android.media.Image;
import android.media.ImageReader;
import android.opengl.EGL14;
import android.opengl.EGLConfig;
import android.opengl.EGLContext;
import android.opengl.EGLDisplay;
import android.opengl.EGLSurface;
import android.opengl.GLES11Ext;
import android.opengl.GLES20;
import android.os.Handler;
import android.util.Log;
import android.view.Surface;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;

/**
 * Where Android paints the screen for her, and the newest picture on it. Not every phone will paint on
 * every kind of surface, so there are a few kinds to try. Made on the main thread; everything
 * else happens on the capture thread.
 */
abstract class Eyes {
    static final int KINDS = 3;

    final int kind;
    final int surfaceW, surfaceH;   // what Android paints
    final int w, h;                 // what she gets to see
    volatile int frames;
    protected boolean closed;

    private Eyes(int kind, int surfaceW, int surfaceH, int w, int h) {
        this.kind = kind;
        this.surfaceW = surfaceW;
        this.surfaceH = surfaceH;
        this.w = w;
        this.h = h;
    }

    /** onFrame runs on the capture thread for each new picture. */
    static Eyes open(int kind, int screenW, int screenH, int shortSide, Handler capture, Runnable onFrame) {
        float k = Math.min(1f, shortSide / (float) Math.min(screenW, screenH));
        int w = Math.round(screenW * k), h = Math.round(screenH * k);
        switch (kind) {
            case 1: return new Drawn(kind, w, h, w, h, capture, onFrame);
            case 2: return new Drawn(kind, screenW, screenH, w, h, capture, onFrame);
            default: return new Read(kind, w, h, capture, onFrame);
        }
    }

    abstract Surface surface();

    /** The newest picture as RGBA bytes, or null if there has not been one. Good until the next frame. */
    abstract ByteBuffer pixels();

    /** Bytes from one row to the next. */
    abstract int stride();

    abstract void close();

    /** The plain way: Android hands over the bytes. */
    private static final class Read extends Eyes {
        private final ImageReader reader;
        private Image held;

        Read(int kind, int w, int h, Handler capture, Runnable onFrame) {
            super(kind, w, h, w, h);
            reader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 3);
            reader.setOnImageAvailableListener((r) -> {
                if (closed) return;
                Image img = r.acquireLatestImage();
                if (img == null) return;
                if (held != null) held.close();
                held = img;
                frames++;
                onFrame.run();
            }, capture);
        }

        @Override
        Surface surface() { return reader.getSurface(); }

        @Override
        ByteBuffer pixels() { return held == null ? null : held.getPlanes()[0].getBuffer(); }

        @Override
        int stride() { return held.getPlanes()[0].getRowStride(); }

        @Override
        void close() {
            closed = true;
            if (held != null) held.close();
            held = null;
            reader.close();
        }
    }

    /** By way of the graphics chip, which takes any picture the phone can put on its own screen. */
    private static final class Drawn extends Eyes {
        private static final String VERTEX = "attribute vec2 at; uniform mat4 turn; varying vec2 from;"
                // Rows are read from the bottom up, so the picture is drawn on its head
                + "void main() { gl_Position = vec4(at, 0.0, 1.0); from = (turn * vec4(at.x * 0.5 + 0.5, 0.5 - at.y * 0.5, 0.0, 1.0)).xy; }";
        private static final String FRAGMENT = "#extension GL_OES_EGL_image_external : require\n"
                + "precision mediump float; uniform samplerExternalOES screen; varying vec2 from;"
                + "void main() { gl_FragColor = vec4(texture2D(screen, from).rgb, 1.0); }";

        private final SurfaceTexture texture = new SurfaceTexture(false);
        private final Surface surface;
        private final ByteBuffer bytes;
        private EGLDisplay egl;
        private EGLContext context;
        private EGLSurface sheet;
        private int program;
        private int readAt;

        Drawn(int kind, int surfaceW, int surfaceH, int w, int h, Handler capture, Runnable onFrame) {
            super(kind, surfaceW, surfaceH, w, h);
            texture.setDefaultBufferSize(surfaceW, surfaceH);
            surface = new Surface(texture);
            bytes = ByteBuffer.allocateDirect(w * h * 4).order(ByteOrder.nativeOrder());
            texture.setOnFrameAvailableListener((t) -> {
                if (closed) return;
                try {
                    if (egl == null) begin();
                    texture.updateTexImage();
                } catch (RuntimeException e) {
                    Log.w("Magpie", "The graphics chip would not take the picture", e);
                    return;
                }
                frames++;
                onFrame.run();
            }, capture);
        }

        private void begin() {
            EGLDisplay d = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY);
            int[] version = new int[2], found = new int[1];
            EGL14.eglInitialize(d, version, 0, version, 1);
            EGLConfig[] configs = new EGLConfig[1];
            EGL14.eglChooseConfig(d, new int[]{EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8,
                    EGL14.EGL_ALPHA_SIZE, 8, EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT,
                    EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGL14.EGL_NONE}, 0, configs, 0, 1, found, 0);
            if (found[0] == 0) throw new IllegalStateException("no config");
            context = EGL14.eglCreateContext(d, configs[0], EGL14.EGL_NO_CONTEXT,
                    new int[]{EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE}, 0);
            sheet = EGL14.eglCreatePbufferSurface(d, configs[0],
                    new int[]{EGL14.EGL_WIDTH, w, EGL14.EGL_HEIGHT, h, EGL14.EGL_NONE}, 0);
            egl = d;
            if (!current()) throw new IllegalStateException("EGL " + EGL14.eglGetError());
            program = GLES20.glCreateProgram();
            GLES20.glAttachShader(program, shader(GLES20.GL_VERTEX_SHADER, VERTEX));
            GLES20.glAttachShader(program, shader(GLES20.GL_FRAGMENT_SHADER, FRAGMENT));
            GLES20.glLinkProgram(program);
            int[] name = new int[1];
            GLES20.glGenTextures(1, name, 0);
            texture.attachToGLContext(name[0]);
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
        }

        private boolean current() { return EGL14.eglMakeCurrent(egl, sheet, sheet, context); }

        private static int shader(int type, String code) {
            int s = GLES20.glCreateShader(type);
            GLES20.glShaderSource(s, code);
            GLES20.glCompileShader(s);
            return s;
        }

        @Override
        Surface surface() { return surface; }

        /** Only fetched from the chip when somebody wants to look. */
        @Override
        ByteBuffer pixels() {
            if (frames == 0) return null;
            if (readAt == frames) return bytes;
            float[] turn = new float[16];
            texture.getTransformMatrix(turn);
            GLES20.glViewport(0, 0, w, h);
            GLES20.glUseProgram(program);
            GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(program, "turn"), 1, false, turn, 0);
            FloatBuffer corners = ByteBuffer.allocateDirect(32).order(ByteOrder.nativeOrder()).asFloatBuffer();
            corners.put(new float[]{-1, -1, 1, -1, -1, 1, 1, 1}).position(0);
            int at = GLES20.glGetAttribLocation(program, "at");
            GLES20.glEnableVertexAttribArray(at);
            GLES20.glVertexAttribPointer(at, 2, GLES20.GL_FLOAT, false, 0, corners);
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
            bytes.position(0);
            GLES20.glReadPixels(0, 0, w, h, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, bytes);
            readAt = frames;
            return bytes;
        }

        @Override
        int stride() { return w * 4; }

        @Override
        void close() {
            closed = true;
            surface.release();
            texture.release();
            if (egl == null) return;
            EGL14.eglMakeCurrent(egl, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT);
            if (sheet != null) EGL14.eglDestroySurface(egl, sheet);
            if (context != null) EGL14.eglDestroyContext(egl, context);
            EGL14.eglReleaseThread();
        }
    }
}
