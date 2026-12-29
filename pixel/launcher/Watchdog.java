package dev.switkobo.home;

import android.app.*;
import android.content.*;
import android.os.*;
import android.util.Log;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.concurrent.*;

public final class Watchdog extends Service {
    static final String TAG = "SwitkoboWatch";
    private static final String CHANNEL = "server_monitor";
    private static final int ID = 411;
    private final Recovery recovery = new Recovery();
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile boolean stopped;
    private String lastState = "";
    private PendingIntent fallback;
    private PowerManager.WakeLock checkLock;
    private long nextRefresh;

    // Termux normally keeps the CPU awake. While checks run, move the alarm
    // forward so a healthy server never requires a second wake lock.
    private synchronized void armFallback() {
        if (stopped) return;
        long now = SystemClock.elapsedRealtime();
        if (now < nextRefresh) return;
        getSystemService(AlarmManager.class).setAndAllowWhileIdle(
                AlarmManager.ELAPSED_REALTIME_WAKEUP, now + 90000L, fallback);
        nextRefresh = now + 45000L;
    }

    static boolean enabled(Context c) {
        return c.getSharedPreferences("starts", MODE_PRIVATE).getBoolean("watchdog", true);
    }

    static void start(Context c) {
        if (!enabled(c)) return;
        try {
            c.startForegroundService(new Intent(c, Watchdog.class));
        } catch (RuntimeException e) {
            Log.w(TAG, "Could not start monitoring", e);
        }
    }

    public static final class Startup extends BroadcastReceiver {
        @Override public void onReceive(Context c, Intent i) {
            if (Intent.ACTION_BOOT_COMPLETED.equals(i.getAction()) ||
                    Intent.ACTION_MY_PACKAGE_REPLACED.equals(i.getAction())) start(c);
        }
    }

    private boolean isHome() {
        android.content.pm.ResolveInfo target = getPackageManager().resolveActivity(
            new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME),
            android.content.pm.PackageManager.MATCH_DEFAULT_ONLY);
        return target != null && target.activityInfo != null &&
            getPackageName().equals(target.activityInfo.packageName);
    }

    private Notification notification(String text) {
        return new Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_sync_noanim)
            .setContentTitle("Switkobo server monitor").setContentText(text)
            .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, Home.class),
                PendingIntent.FLAG_IMMUTABLE)).build();
    }

    @Override public void onCreate() {
        super.onCreate();
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL,
                "Server monitor", NotificationManager.IMPORTANCE_LOW));
        startForeground(ID, notification("Checking local services"));
        fallback = PendingIntent.getForegroundService(this, 1,
            new Intent(this, Watchdog.class).setAction("dev.switkobo.home.RECHECK"),
            PendingIntent.FLAG_IMMUTABLE);
        checkLock = getSystemService(PowerManager.class).newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK, "SwitkoboHome:Recovery");
        checkLock.setReferenceCounted(false);
        worker.scheduleWithFixedDelay(this::poll, 2, 10, TimeUnit.SECONDS);
    }

    @Override public int onStartCommand(Intent i, int flags, int startId) {
        if (!enabled(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (i != null && "dev.switkobo.home.RECHECK".equals(i.getAction())) {
            // Keep the CPU available just long enough for the missed checks.
            checkLock.acquire(40000L);
            Log.i(TAG, "Checking services after sleep");
        }
        return START_STICKY;
    }

    private boolean listening(int port) {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress("127.0.0.1", port), 900);
            return true;
        } catch (IOException e) { return false; }
    }

    private void report(String state) {
        if (stopped || lastState.equals(state)) return;
        lastState = state;
        Log.i(TAG, state);
        getSharedPreferences("starts", MODE_PRIVATE).edit().putString("watchState", state).apply();
        getSystemService(NotificationManager.class).notify(ID, notification(state));
    }

    private void poll() {
        try {
            if (stopped || !enabled(this)) return;
            if (!isHome()) {
                report("Waiting for Switkobo Home to be the default launcher");
                return;
            }
            armFallback();
            boolean remote = listening(48765);
            boolean manager = !remote && listening(48767);
            if ((remote || manager) && checkLock.isHeld()) checkLock.release();
            report(remote ? "Remote is listening" : manager ? "Manager online, remote stopped" :
                "Both services offline");
            if (!recovery.check(SystemClock.elapsedRealtime(), remote, manager)) return;
            if (stopped || listening(48765) || listening(48767)) return;
            main.post(() -> {
                try {
                    if (stopped || !enabled(this) || !isHome()) return;
                    Intent terminal = getPackageManager().getLaunchIntentForPackage("com.termux");
                    if (terminal == null) { Log.w(TAG, "Termux unavailable"); return; }
                    Log.i(TAG, "Requesting Termux after consecutive missed checks");
                    startActivity(terminal.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                } catch (RuntimeException e) { Log.w(TAG, "Termux could not open", e); }
            });
        } catch (RuntimeException e) {
            Log.w(TAG, "Monitor check failed", e);
        }
    }

    @Override public synchronized void onDestroy() {
        stopped = true;
        worker.shutdownNow();
        getSystemService(AlarmManager.class).cancel(fallback);
        if (checkLock.isHeld()) checkLock.release();
        main.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}