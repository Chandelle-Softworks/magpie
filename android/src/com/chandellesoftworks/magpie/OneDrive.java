package com.chandellesoftworks.magpie;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;

/**
 * Keeps the nest backup in the user's own OneDrive, in the folder Microsoft sets aside for Magpie
 * (Apps/Magpie). Android's file picker can't do this: OneDrive doesn't take new files through it.
 *
 * Sign-in happens in the browser (authorization code with PKCE), so Magpie never sees the password
 * and there is no app secret. No Android classes here, so it can be tested on a plain JVM.
 */
class OneDrive {
    /** Magpie's Microsoft app registration. An identifier, not a secret. */
    static final String CLIENT_ID = "06eb435c-d4e5-4ff3-92f5-928235103310";
    static final String REDIRECT = "com.chandellesoftworks.magpie://auth";
    static final String FILE_NAME = "magpie-nest-backup.magpie.json";
    private static final String SCOPE = "Files.ReadWrite.AppFolder offline_access";

    private final String login;
    private final String graph;
    private final String clientId;
    private final File store;
    private String accessToken;
    private long accessTokenEnds;

    OneDrive(File store) {
        this("https://login.microsoftonline.com/common/oauth2/v2.0", "https://graph.microsoft.com/v1.0", CLIENT_ID, store);
    }

    OneDrive(String login, String graph, String clientId, File store) {
        this.login = login;
        this.graph = graph;
        this.clientId = clientId;
        this.store = store;
    }

    /** Starts a sign-in and returns the page to open. Survives Magpie being closed behind the browser. */
    synchronized String signInUrl() throws Exception {
        String verifier = random();
        String state = random();
        JSONObject saved = load();
        saved.put("verifier", verifier);
        saved.put("state", state);
        save(saved);
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII));
        return login + "/authorize?" + form(
                "client_id", clientId,
                "response_type", "code",
                "redirect_uri", REDIRECT,
                "scope", SCOPE,
                "state", state,
                "code_challenge", Base64.getUrlEncoder().withoutPadding().encodeToString(hash),
                "code_challenge_method", "S256",
                "prompt", "select_account");
    }

    /** Finishes the sign-in from the address the browser came back to. False if the user backed out. */
    synchronized boolean finishSignIn(String redirect) throws Exception {
        JSONObject saved = load();
        String state = saved.optString("state");
        if (state.isEmpty() || !state.equals(param(redirect, "state"))) {
            throw new IOException("That OneDrive sign-in is out of date. Try again.");
        }
        String verifier = saved.optString("verifier");
        saved.remove("state");
        saved.remove("verifier");
        save(saved);
        String error = param(redirect, "error");
        if ("access_denied".equals(error)) return false;
        String code = param(redirect, "code");
        if (code == null) {
            String detail = param(redirect, "error_description");
            throw new IOException("OneDrive sign-in failed: " + (detail != null ? detail : error));
        }
        takeTokens(form(
                "client_id", clientId,
                "grant_type", "authorization_code",
                "code", code,
                "redirect_uri", REDIRECT,
                "code_verifier", verifier));
        return true;
    }

    /** The backup in OneDrive, or null when there isn't one yet. */
    synchronized String read() throws Exception {
        Response r = send("GET", fileUrl(), token(), null, null);
        // Graph hands out a temporary download address, which must not be sent the token.
        if (r.status / 100 == 3 && r.location != null) r = send("GET", r.location, null, null, null);
        if (r.status == 404) return null;
        if (r.status != 200) throw failure("read the backup from", r);
        return r.body;
    }

    synchronized void write(String json) throws Exception {
        Response r = send("PUT", fileUrl(), token(), "application/json", json);
        if (r.status != 200 && r.status != 201) throw failure("save the backup to", r);
    }

    synchronized void signOut() {
        accessToken = null;
        store.delete();
    }

    private String fileUrl() {
        return graph + "/me/drive/special/approot:/" + FILE_NAME + ":/content";
    }

    private String token() throws Exception {
        if (accessToken != null && System.currentTimeMillis() < accessTokenEnds) return accessToken;
        String refresh = load().optString("refresh");
        if (refresh.isEmpty()) throw signInAgain();
        takeTokens(form("client_id", clientId, "grant_type", "refresh_token", "refresh_token", refresh, "scope", SCOPE));
        return accessToken;
    }

    private void takeTokens(String request) throws Exception {
        Response r = send("POST", login + "/token", null, "application/x-www-form-urlencoded", request);
        if (r.status != 200) {
            if (r.body.contains("invalid_grant")) throw signInAgain();
            throw failure("sign in to", r);
        }
        JSONObject t = new JSONObject(r.body);
        accessToken = t.getString("access_token");
        accessTokenEnds = System.currentTimeMillis() + (t.optLong("expires_in", 3600) - 120) * 1000;
        // Microsoft replaces the refresh token as it is used; the newest one has to be kept.
        if (t.has("refresh_token")) save(load().put("refresh", t.getString("refresh_token")));
    }

    private static IOException signInAgain() {
        return new IOException("OneDrive needs you to sign in again. Tap Unlink, then OneDrive.");
    }

    private static IOException failure(String doing, Response r) {
        String detail = "";
        try {
            JSONObject body = new JSONObject(r.body);
            JSONObject error = body.optJSONObject("error");
            detail = error != null ? error.optString("message") : body.optString("error_description");
        } catch (Exception ignored) {}
        return new IOException("Couldn’t " + doing + " OneDrive (" + r.status + ")" + (detail.isEmpty() ? "." : ": " + detail));
    }

    private JSONObject load() {
        try {
            return new JSONObject(new String(Files.readAllBytes(store.toPath()), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private void save(JSONObject data) throws IOException {
        File next = new File(store.getPath() + ".new");
        try (FileOutputStream out = new FileOutputStream(next)) {
            out.write(data.toString().getBytes(StandardCharsets.UTF_8));
        }
        Files.move(next.toPath(), store.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
    }

    private static String random() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String form(String... pairs) throws IOException {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < pairs.length; i += 2) {
            if (i > 0) out.append('&');
            out.append(pairs[i]).append('=').append(URLEncoder.encode(pairs[i + 1], "UTF-8").replace("+", "%20"));
        }
        return out.toString();
    }

    private static String param(String url, String name) throws IOException {
        int start = url.indexOf('?');
        if (start < 0) return null;
        for (String pair : url.substring(start + 1).split("#")[0].split("&")) {
            if (pair.startsWith(name + "=")) return URLDecoder.decode(pair.substring(name.length() + 1), "UTF-8");
        }
        return null;
    }

    private static final class Response {
        int status;
        String body = "";
        String location;
    }

    private static Response send(String method, String url, String token, String type, String body) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setRequestMethod(method);
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000);
            c.setReadTimeout(120000);
            if (token != null) c.setRequestProperty("Authorization", "Bearer " + token);
            if (body != null) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                c.setRequestProperty("Content-Type", type);
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = c.getOutputStream()) {
                    out.write(bytes);
                }
            }
            Response r = new Response();
            r.status = c.getResponseCode();
            r.location = c.getHeaderField("Location");
            try (InputStream in = r.status >= 400 ? c.getErrorStream() : c.getInputStream()) {
                if (in != null) {
                    ByteArrayOutputStream all = new ByteArrayOutputStream();
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) != -1) all.write(buf, 0, n);
                    r.body = all.toString("UTF-8");
                }
            }
            return r;
        } finally {
            c.disconnect();
        }
    }
}
