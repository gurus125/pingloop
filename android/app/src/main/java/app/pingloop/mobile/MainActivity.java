package app.pingloop.mobile;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import org.json.JSONObject;

/**
 * Native shell for the PingLoop web app.
 * - App Links (https://<host>/...) open the matching screen.
 * - "Share" from other apps opens the composer prefilled with the shared text.
 * Navigation is replayed inside the WebView once the PingLoop site (not the bundled
 * connect screen on https://localhost) has loaded, so it works in both build modes.
 */
public class MainActivity extends BridgeActivity {

    private String pendingPath = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(PingLoopNativePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        bridge.addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView webView) {
                flushPending();
            }
        });
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleIntent(intent);
        flushPending();
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_SEND.equals(action) && "text/plain".equals(intent.getType())) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (text != null && !text.isEmpty()) {
                if (text.length() > 2000) text = text.substring(0, 2000);
                pendingPath = "/new?text=" + Uri.encode(text);
            }
        } else if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
            Uri uri = intent.getData();
            String path = uri.getEncodedPath();
            if (path != null && path.startsWith("/") && !path.startsWith("//")) {
                String query = uri.getEncodedQuery();
                pendingPath = query != null ? path + "?" + query : path;
            }
        }
    }

    private void flushPending() {
        if (pendingPath == null || bridge == null) return;
        WebView webView = bridge.getWebView();
        String current = webView.getUrl();
        // Wait until the PingLoop site itself is showing (not the bundled connect screen).
        if (current == null || Uri.parse(current).getHost() == null || "localhost".equals(Uri.parse(current).getHost())) return;
        final String js = "window.location.assign(location.origin + " + JSONObject.quote(pendingPath) + ");";
        pendingPath = null;
        webView.post(() -> webView.evaluateJavascript(js, null));
    }
}
