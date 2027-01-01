package io.github.wishmitha.landform;

import static org.junit.Assert.*;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.WebView;
import android.view.MotionEvent;
import android.view.InputDevice;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class AtlasTest {
    private String evaluate(ActivityScenario<MainActivity> app, String js) throws Exception {
        CompletableFuture<String> result = new CompletableFuture<>();
        app.onActivity(activity -> {
            WebView view = activity.getBridge().getWebView();
            view.evaluateJavascript(js, result::complete);
        });
        return result.get(10, TimeUnit.SECONDS);
    }

    private void waitFor(ActivityScenario<MainActivity> app, String expression) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 60000;
        while (SystemClock.elapsedRealtime() < deadline) {
            if ("true".equals(evaluate(app, "Boolean(" + expression + ")"))) return;
            SystemClock.sleep(250);
        }
        fail(expression + " " + evaluate(app, "document.body.innerText.slice(0,500)"));
    }

    // Dispatch touch events to the app WebView, keeping the test independent of screen density.
    private void tap(ActivityScenario<MainActivity> app, float x, float y) {
        app.onActivity(activity -> {
            WebView view = activity.getBridge().getWebView();
            long time = SystemClock.uptimeMillis();
            for (int action : new int[] { MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP }) {
                MotionEvent event = MotionEvent.obtain(time, SystemClock.uptimeMillis(), action,
                    view.getWidth() * x, view.getHeight() * y, 0);
                event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
                view.dispatchTouchEvent(event);
                event.recycle();
            }
        });
    }

    private void pinchOut(ActivityScenario<MainActivity> app) {
        long down = SystemClock.uptimeMillis();
        for (int step = 0; step < 12; ++step) {
            final int i = step;
            app.onActivity(activity -> {
                WebView view = activity.getBridge().getWebView();
                int second = 1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT;
                int action = i == 0 ? MotionEvent.ACTION_DOWN
                    : i == 1 ? MotionEvent.ACTION_POINTER_DOWN | second
                    : i == 10 ? MotionEvent.ACTION_POINTER_UP | second
                    : i == 11 ? MotionEvent.ACTION_UP : MotionEvent.ACTION_MOVE;
                int count = i == 0 || i == 11 ? 1 : 2;
                MotionEvent.PointerProperties[] fingers = new MotionEvent.PointerProperties[count];
                MotionEvent.PointerCoords[] coords = new MotionEvent.PointerCoords[count];
                for (int j = 0; j < count; ++j) {
                    fingers[j] = new MotionEvent.PointerProperties();
                    fingers[j].id = j;
                    fingers[j].toolType = MotionEvent.TOOL_TYPE_FINGER;
                    coords[j] = new MotionEvent.PointerCoords();
                    coords[j].x = view.getWidth() * (.5f + (2*j-1)*(.065f+.025f*i));
                    coords[j].y = view.getHeight() * .5f;
                    coords[j].pressure = 1;
                }
                MotionEvent event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action,
                    count, fingers, coords, 0, 0, 1, 1, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0);
                view.dispatchTouchEvent(event);
                event.recycle();
            });
            SystemClock.sleep(32);
        }
    }

    @Test
    public void localAtlasLoadsAndBackCancelsSelection() throws Exception {
        long start = SystemClock.elapsedRealtime();
        try (ActivityScenario<MainActivity> app = ActivityScenario.launch(MainActivity.class)) {
            waitFor(app, "document.querySelector('canvas.maplibregl-canvas') && !document.querySelector('.status')");
            Log.i("LandformTest", "Map ready in " + (SystemClock.elapsedRealtime() - start) + " ms");
            assertEquals("\"https://localhost\"", evaluate(app, "location.origin"));
            assertEquals("\"android\"", evaluate(app, "Capacitor.getPlatform()"));
            assertEquals("true", evaluate(app, "!!document.querySelector('.maplibregl-canvas').getContext('webgl2')"));
            // Android's asset packager normally strips .gz, so check a real shard in the WebView.
            evaluate(app, "fetch('/features/0.gz.bin').then(r=>r.arrayBuffer()).then(b=>window.shardMagic=new DataView(b).getUint16(0))");
            waitFor(app, "window.shardMagic === 0x1f8b");
            evaluate(app, "document.querySelector('.tour-top button')?.click();document.querySelector('.profile-tool').click()");
            waitFor(app, "document.querySelector('.profile-prompt')");
            app.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
            waitFor(app, "!document.querySelector('.profile-prompt') && document.querySelector('.profile-tool')");

            evaluate(app, "document.querySelector('.key-trigger')?.click()");
            waitFor(app, "document.querySelector('aside footer')");
            app.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
            waitFor(app, "!document.querySelector('.key-box')");
            evaluate(app, "document.querySelector('.layers').click()");
            waitFor(app, "document.querySelector('.options')");
            evaluate(app, "document.querySelector('.layers').click();document.querySelector('.profile-tool').click()");
            waitFor(app, "document.querySelector('.profile-prompt')");
            tap(app, .21f, .46f);
            waitFor(app, "document.body.innerText.includes('Select Point B')");
            tap(app, .77f, .46f);
            waitFor(app, "document.querySelector('.profile-resolution')");
            for (int i = 0; i < 5; ++i) {
                evaluate(app, "document.querySelector('.profile-resolution button:last-child').click()");
                SystemClock.sleep(150);
            }
            waitFor(app, "document.querySelector('.profile-plot')?.getAttribute('aria-valuemax') === '4999'");
            Log.i("LandformTest", evaluate(app, "document.querySelector('.profile-stats').innerText"));
            evaluate(app, "document.querySelector('[data-relative]').click()");
            waitFor(app, "document.querySelector('[data-relative=true]')");
            app.moveToState(Lifecycle.State.CREATED);
            app.moveToState(Lifecycle.State.RESUMED);
            waitFor(app, "document.querySelector('[data-relative=true]') && document.querySelector('.profile-plot')");
            app.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
            waitFor(app, "!document.querySelector('.profile-chart')");
            String scale = "document.querySelector('.maplibregl-ctrl-scale').textContent";
            String before = evaluate(app, scale);
            pinchOut(app);
            waitFor(app, scale + " !== " + before);
            assertEquals("1", evaluate(app, "visualViewport.scale"));
        }
    }
}
