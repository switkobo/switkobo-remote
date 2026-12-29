package dev.switkobo.home;

import android.app.job.*;
import android.content.*;
import android.net.*;
import android.provider.Settings;
import android.util.Log;

public final class Wireless extends JobService {
    private static final int JOB = 410;
    private static final String TAG = "SwitkoboWifi";

    public static final class Boot extends BroadcastReceiver {
        @Override public void onReceive(Context context, Intent intent) {
            if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) schedule(context);
        }
    }

    static void schedule(Context context) {
        try {
            int boot = Settings.Global.getInt(context.getContentResolver(), Settings.Global.BOOT_COUNT, -1);
            if (boot < 0 || context.getSharedPreferences("starts", MODE_PRIVATE)
                    .getInt("lastWirelessBoot", -1) == boot) return;
            if (context.checkSelfPermission("android.permission.WRITE_SECURE_SETTINGS")
                    != android.content.pm.PackageManager.PERMISSION_GRANTED) return;
            JobScheduler jobs = context.getSystemService(JobScheduler.class);
            if (jobs.getPendingJob(JOB) != null) return;
            NetworkRequest wifi = new NetworkRequest.Builder()
                    .addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build();
            jobs.schedule(new JobInfo.Builder(JOB, new ComponentName(context, Wireless.class))
                    .setRequiredNetwork(wifi).build());
        } catch (RuntimeException e) {
            Log.w(TAG, "Unable to schedule wireless debugging", e);
        }
    }

    @Override public boolean onStartJob(JobParameters params) {
        try {
            ConnectivityManager cm = getSystemService(ConnectivityManager.class);
            NetworkCapabilities caps = cm.getNetworkCapabilities(params.getNetwork());
            LinkProperties links = cm.getLinkProperties(params.getNetwork());
            if (links == null || links.getLinkAddresses().isEmpty() || caps == null || !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                jobFinished(params, true);
                return true;
            }
            ContentResolver resolver = getContentResolver();
            int boot = Settings.Global.getInt(resolver, Settings.Global.BOOT_COUNT, -1);
            SharedPreferences prefs = getSharedPreferences("starts", MODE_PRIVATE);
            if (boot < 0 || boot == prefs.getInt("lastWirelessBoot", -1)) return false;
            if (!prefs.edit().putInt("lastWirelessBoot", boot).commit()) return false;
            // Android checks its trusted Wi-Fi list and paired PC keys. Never approve prompts.
            if (Settings.Global.getInt(resolver, "adb_wifi_enabled", 0) == 1) {
                Log.i(TAG, "Wireless debugging already enabled");
            } else {
                boolean requested = Settings.Global.putInt(resolver, "adb_wifi_enabled", 1);
                Log.i(TAG, "Wireless debugging request accepted: " + requested);
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "Unable to request wireless debugging", e);
        }
        return false;
    }

    @Override public boolean onStopJob(JobParameters params) { return true; }
}