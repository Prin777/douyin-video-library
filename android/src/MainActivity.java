package online.morrispan.videolibrary;

import android.app.Activity;
import android.content.pm.ActivityInfo;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

public final class MainActivity extends Activity {
    private static final Uri HOME = Uri.parse("https://video.morris-pan.online:58443/");
    private WebView browser;
    private View fullscreenView;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    private int previousUi;
    private int previousOrientation;
    private LinearLayout errorPanel;
    private TextView errorMessage;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout screen = new FrameLayout(this);
        browser = new WebView(this);
        browser.setBackgroundColor(Color.rgb(17, 18, 22));
        browser.getSettings().setUserAgentString(browser.getSettings().getUserAgentString() + " VideoLibraryAndroid/1.3");
        browser.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (fullscreenView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                fullscreenView = view;
                fullscreenCallback = callback;
                previousUi = screen.getSystemUiVisibility();
                previousOrientation = getRequestedOrientation();
                browser.setVisibility(View.INVISIBLE);
                screen.addView(view, new FrameLayout.LayoutParams(-1, -1));
                screen.setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            }

            @Override
            public void onHideCustomView() {
                closeFullscreen();
            }
        });
        browser.getSettings().setJavaScriptEnabled(true);
        browser.getSettings().setDomStorageEnabled(true);
        browser.getSettings().setMediaPlaybackRequiresUserGesture(false);
        browser.getSettings().setAllowFileAccess(false);
        browser.getSettings().setAllowContentAccess(false);
        screen.addView(browser, new FrameLayout.LayoutParams(-1, -1));

        errorPanel = new LinearLayout(this);
        errorPanel.setOrientation(LinearLayout.VERTICAL);
        errorPanel.setGravity(Gravity.CENTER);
        errorPanel.setPadding(32, 24, 32, 24);
        errorPanel.setBackgroundColor(Color.rgb(17, 18, 22));
        errorPanel.setVisibility(View.GONE);
        errorMessage = new TextView(this);
        errorMessage.setGravity(Gravity.CENTER);
        errorMessage.setTextColor(Color.WHITE);
        errorPanel.addView(errorMessage);
        Button retry = new Button(this);
        retry.setText("重试");
        retry.setOnClickListener(view -> openHome());
        errorPanel.addView(retry);
        screen.addView(errorPanel, new FrameLayout.LayoutParams(-1, -1));

        browser.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                return !"https".equals(url.getScheme())
                    || !HOME.getHost().equalsIgnoreCase(url.getHost())
                    || url.getPort() != HOME.getPort();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                CookieManager.getInstance().flush();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    errorMessage.setText("无法连接视频库\n" + error.getDescription());
                    errorPanel.setVisibility(View.VISIBLE);
                }
            }
        });
        setContentView(screen);
        openHome();
    }

    private void closeFullscreen() {
        if (fullscreenView == null) return;
        FrameLayout screen = (FrameLayout) browser.getParent();
        screen.removeView(fullscreenView);
        fullscreenView = null;
        browser.setVisibility(View.VISIBLE);
        screen.setSystemUiVisibility(previousUi);
        setRequestedOrientation(previousOrientation);
        WebChromeClient.CustomViewCallback callback = fullscreenCallback;
        fullscreenCallback = null;
        callback.onCustomViewHidden();
    }

    private void openHome() {
        errorPanel.setVisibility(View.GONE);
        browser.loadUrl(HOME.toString());
    }

    @Override
    protected void onPause() {
        CookieManager.getInstance().flush();
        browser.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        browser.onResume();
    }

    @Override
    public void onBackPressed() {
        if (fullscreenView != null) closeFullscreen();
        else if (errorPanel.getVisibility() != View.VISIBLE && browser.canGoBack()) browser.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        closeFullscreen();
        ((FrameLayout) browser.getParent()).removeView(browser);
        browser.destroy();
        super.onDestroy();
    }
}
