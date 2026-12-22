package com.chandellesoftworks.magpie;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.File;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;

/** Runs OneDrive.java against a small stand-in for Microsoft's sign-in and file service. */
public class OneDriveTest {
    static String challenge;
    static String stored;
    static int refreshes;
    static boolean revoked;
    static boolean downloadSawToken;

    public static void main(String[] args) throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        server.createContext("/login/token", OneDriveTest::token);
        server.createContext("/graph/me/drive/special/approot:/magpie-nest-backup.magpie.json:/content", x -> file(x, base));
        server.createContext("/download", x -> {
            downloadSawToken = x.getRequestHeaders().containsKey("Authorization");
            reply(x, 200, stored);
        });
        server.start();
        try {
            File store = File.createTempFile("onedrive", ".json");
            OneDrive drive = new OneDrive(base + "/login", base + "/graph", "client-1", store);

            String url = drive.signInUrl();
            check("client-1".equals(param(url, "client_id")), "client id is sent");
            check(OneDrive.REDIRECT.equals(param(url, "redirect_uri")), "redirect is sent");
            check(param(url, "scope").contains("offline_access"), "asks to stay signed in");
            challenge = param(url, "code_challenge");
            String state = param(url, "state");

            fails(() -> drive.finishSignIn(OneDrive.REDIRECT + "?code=good&state=someone-else"), "out of date");
            // Android may close Magpie while the browser is open, so finish with a fresh object.
            OneDrive reopened = new OneDrive(base + "/login", base + "/graph", "client-1", store);
            check(reopened.finishSignIn(OneDrive.REDIRECT + "?code=good&state=" + state), "sign-in finishes");
            fails(() -> reopened.finishSignIn(OneDrive.REDIRECT + "?code=good&state=" + state), "out of date");

            check(reopened.read() == null, "no backup yet");
            String nest = "{\"note\":\"brass clé ✨\"}";
            reopened.write(nest);
            check(nest.equals(reopened.read()), "reads back what it wrote");
            check(!downloadSawToken, "the token stays with Graph");

            OneDrive nextDay = new OneDrive(base + "/login", base + "/graph", "client-1", store);
            check(nest.equals(nextDay.read()), "stays signed in after a restart");
            check(refreshes == 1, "by refreshing once");
            OneDrive dayAfter = new OneDrive(base + "/login", base + "/graph", "client-1", store);
            check(nest.equals(dayAfter.read()), "keeps the replaced refresh token");

            revoked = true;
            OneDrive later = new OneDrive(base + "/login", base + "/graph", "client-1", store);
            fails(later::read, "sign in again");

            String again = drive.signInUrl();
            check(!drive.finishSignIn(OneDrive.REDIRECT + "?error=access_denied&state=" + param(again, "state")), "backing out is not an error");
            drive.signOut();
            check(!store.exists(), "unlinking forgets the sign-in");
        } finally {
            server.stop(0);
        }
        check(!OneDrive.CLIENT_ID.isEmpty(), "OneDrive.CLIENT_ID is set (Magpie's Microsoft app registration)");
        System.out.println("OneDrive checks passed");
    }

    private static void token(HttpExchange x) throws IOException {
        String body = "?" + new String(x.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        String grant = param(body, "grant_type");
        boolean ok;
        if ("authorization_code".equals(grant)) {
            ok = "good".equals(param(body, "code")) && challenge.equals(sha(param(body, "code_verifier")));
        } else {
            ok = !revoked && ("refresh-" + refreshes).equals(param(body, "refresh_token"));
            if (ok) refreshes++;
        }
        if (ok) reply(x, 200, "{\"access_token\":\"access\",\"expires_in\":3600,\"refresh_token\":\"refresh-" + refreshes + "\"}");
        else reply(x, 400, "{\"error\":\"invalid_grant\"}");
    }

    private static void file(HttpExchange x, String base) throws IOException {
        if (!"Bearer access".equals(x.getRequestHeaders().getFirst("Authorization"))) {
            reply(x, 401, "{}");
        } else if ("PUT".equals(x.getRequestMethod())) {
            stored = new String(x.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            reply(x, 201, "{}");
        } else if (stored == null) {
            reply(x, 404, "{}");
        } else {
            x.getResponseHeaders().set("Location", base + "/download");
            reply(x, 302, "");
        }
    }

    private static void reply(HttpExchange x, int status, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        x.sendResponseHeaders(status, bytes.length == 0 ? -1 : bytes.length);
        if (bytes.length > 0) x.getResponseBody().write(bytes);
        x.close();
    }

    private static String sha(String text) {
        try {
            return Base64.getUrlEncoder().withoutPadding().encodeToString(
                    MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.US_ASCII)));
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    private static String param(String url, String name) throws IOException {
        for (String pair : url.substring(url.indexOf('?') + 1).split("&")) {
            if (pair.startsWith(name + "=")) return URLDecoder.decode(pair.substring(name.length() + 1), "UTF-8");
        }
        return null;
    }

    private interface Step { void run() throws Exception; }

    private static void fails(Step step, String expected) {
        try {
            step.run();
        } catch (Exception e) {
            check(e.getMessage() != null && e.getMessage().contains(expected), "error says \"" + expected + "\", got: " + e.getMessage());
            return;
        }
        throw new AssertionError("should have failed: " + expected);
    }

    private static void check(boolean ok, String what) {
        if (!ok) throw new AssertionError(what);
    }
}
