package io.github.feriaapp9.feriaapp;

import android.content.Intent;
import android.net.Uri;
import com.google.androidbrowserhelper.trusted.LauncherActivity;
import com.google.androidbrowserhelper.trusted.TwaLauncher;

/** Launch only the existing sales app, sharing the browser's site storage. */
public final class FeriaActivity extends LauncherActivity {
    @Override
    protected Uri getLaunchingUrl() {
        return Uri.parse(getString(R.string.start_url));
    }

    @Override
    protected Uri getUrlForIntent(Intent ignored) {
        // Never use a URL supplied by an external intent.
        return getLaunchingUrl();
    }

    @Override
    protected TwaLauncher.FallbackStrategy getFallbackStrategy() {
        return TwaLauncher.CCT_FALLBACK_STRATEGY;
    }
}
