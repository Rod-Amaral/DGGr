package dggr.android.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

/**
 * Keeps DGGr's process alive while it's in the background, only when the user
 * turned on "Stay connected in the background". Android requires a visible
 * notification for this. The chat connection itself lives in DggNativePlugin.
 *
 * Stopping goes through the service itself (ACTION_STOP), never stopService():
 * after startForegroundService() Android requires startForeground() within a
 * few seconds, and stopping the service before it gets there (screen off then
 * straight back on) makes Android kill the app
 * (ForegroundServiceDidNotStartInTimeException). Every start command therefore
 * calls startForeground() first, then stops itself if asked to.
 */
public class ChatConnectionService extends Service {
    private static final String CHANNEL = "connection";
    private static final int NOTIFICATION_ID = 1;
    private static final String ACTION_STOP = "dggr.android.app.STOP_CONNECTION_SERVICE";

    /** Whether we asked Android to run the service (so stop() only sends a stop when it's needed). */
    private static volatile boolean requested = false;

    static void start(Context context) {
        Intent intent = new Intent(context, ChatConnectionService.class);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent);
            else context.startService(intent);
            requested = true;
        } catch (Exception ignored) {
            // Android refused (e.g. background start limits): the app just won't stay connected.
        }
    }

    static void stop(Context context) {
        if (!requested) return;
        requested = false;
        Intent intent = new Intent(context, ChatConnectionService.class).setAction(ACTION_STOP);
        try {
            // Plain startService: the app is in front when this is called (resume / setting turned off).
            context.startService(intent);
        } catch (Exception e) {
            // Not allowed to deliver it (app already in the background): fall back to stopping directly.
            context.stopService(new Intent(context, ChatConnectionService.class));
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        boolean stopping = intent != null && ACTION_STOP.equals(intent.getAction());
        try {
            startForegroundWithNotification();
        } catch (Exception e) {
            // e.g. not allowed to go to the foreground right now: don't leave a half-started service.
            stopSelf();
            return START_NOT_STICKY;
        }
        if (stopping) {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    private void startForegroundWithNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "Background connection", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("Shown while DGGr stays connected to chat in the background");
            channel.setShowBadge(false);
            nm.createNotificationChannel(channel);
        }
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pending = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_dggr)
                .setContentTitle("DGGr is connected to chat")
                .setContentText("Staying connected in the background. Turn this off in Settings.")
                .setContentIntent(pending)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .build();
        int type = Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING : 0;
        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type);
    }

    @Override
    public void onDestroy() {
        requested = false;
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
