package dev.switkobo.home;

import android.app.Activity;
import android.content.*;
import android.content.pm.*;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.*;
import java.util.*;

public final class Home extends Activity {
    private TextView status;
    private LinearLayout apps;

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void button(LinearLayout parent, String title, Intent intent) {
        Button b = new Button(this);
        b.setAllCaps(false);
        b.setText(title);
        b.setGravity(Gravity.CENTER_VERTICAL | Gravity.START);
        b.setPadding(dp(18), 0, dp(18), 0);
        b.setOnClickListener(v -> open(intent));
        parent.addView(b, -1, dp(56));
    }

    private boolean open(Intent intent) {
        try {
            if (intent != null) {
                startActivity(intent);
                return true;
            }
        } catch (ActivityNotFoundException | SecurityException ignored) {}
        status.setText("App unavailable. Check Android settings.");
        return false;
    }

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(0xff101923);
        scroll.setFitsSystemWindows(true);
        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setPadding(dp(20), dp(44), dp(20), dp(44));
        TextView title = new TextView(this);
        title.setText("Switkobo Home");
        title.setTextSize(30);
        title.setTextColor(0xff81ebcf);
        body.addView(title);
        status = new TextView(this);
        status.setTextSize(16);
        status.setPadding(0, dp(12), 0, dp(20));
        status.setText("Termux opens once per restart.");
        body.addView(status);
        Intent terminal = getPackageManager().getLaunchIntentForPackage("com.termux");
        button(body, "Open Termux", terminal);
        Switch monitor = new Switch(this);
        monitor.setText("Recover Termux automatically");
        monitor.setChecked(Watchdog.enabled(this));
        monitor.setOnCheckedChangeListener((v, checked) -> {
            getSharedPreferences("starts", MODE_PRIVATE).edit().putBoolean("watchdog", checked).apply();
            if (checked) Watchdog.start(this);
            else stopService(new Intent(this, Watchdog.class));
        });
        body.addView(monitor, -1, dp(56));
        button(body, "Choose default home app", new Intent(Settings.ACTION_HOME_SETTINGS));
        button(body, "Android settings", new Intent(Settings.ACTION_SETTINGS));
        apps = new LinearLayout(this);
        apps.setOrientation(LinearLayout.VERTICAL);
        apps.setPadding(0, dp(24), 0, 0);
        body.addView(apps);
        scroll.addView(body);
        setContentView(scroll);
    }

    @Override protected void onResume() {
        super.onResume();
        Wireless.schedule(this);
        Watchdog.start(this);
        int boot = Settings.Global.getInt(getContentResolver(), Settings.Global.BOOT_COUNT, -1);
        SharedPreferences prefs = getSharedPreferences("starts", MODE_PRIVATE);
        if (boot >= 0 && boot != prefs.getInt("lastBoot", -1)) {
            Intent terminal = getPackageManager().getLaunchIntentForPackage("com.termux");
            if (open(terminal)) {
                prefs.edit().putInt("lastBoot", boot).putLong("launchMs", SystemClock.elapsedRealtime()).apply();
                return;
            }
        } else if (boot >= 0) {
            status.setText("Termux launch requested " + prefs.getLong("launchMs", 0)/1000 + " seconds after boot.");
        }
        PackageManager pm = getPackageManager();
        List<ResolveInfo> list = new ArrayList<>(pm.queryIntentActivities(
            new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0));
        Collections.sort(list, new ResolveInfo.DisplayNameComparator(pm));
        apps.removeAllViews();
        for (ResolveInfo app : list) {
            ActivityInfo info = app.activityInfo;
            if (!info.packageName.equals("com.termux"))
                button(apps, app.loadLabel(pm).toString(),
                    Intent.makeMainActivity(new ComponentName(info.packageName, info.name)));
        }
    }
}
