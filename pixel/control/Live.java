package dev.switkobo.control;

import android.app.*;
import android.content.*;
import android.graphics.Point;
import android.hardware.display.*;
import android.media.*;
import android.media.projection.*;
import android.os.*;
import android.view.*;
import java.io.*;
import java.nio.ByteBuffer;
import java.util.concurrent.atomic.AtomicReference;
import javax.net.ssl.SSLSocket;

// One authenticated connection owns exactly one user-approved capture.
public final class Live extends Service {
    private static final AtomicReference<Session> current=new AtomicReference<>();
    private static class Session {
        final SSLSocket client;
        final long id=SystemClock.elapsedRealtimeNanos();
        volatile boolean started;
        Session(SSLSocket client){this.client=client;}
        void end(){
            if(current.compareAndSet(this,null)){
                new Thread(()->{try{client.close();}catch(IOException ignored){}}).start();
            }
        }
    }
    static void request(Context ctx,SSLSocket client) throws IOException {
        Session s=new Session(client);
        if(!current.compareAndSet(null,s))return;
        try{
            client.setTcpNoDelay(true);
            client.setSoTimeout(45000);
            ctx.startActivity(new Intent(ctx,Permission.class).putExtra("id",s.id)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS));
            // Node sends a heartbeat only while the HTTPS viewer is connected.
            long deadline=SystemClock.elapsedRealtime()+45000;
            client.setSoTimeout(8000);
            while(current.get()==s && client.getInputStream().read()==1){
                if(!s.started && SystemClock.elapsedRealtime()>deadline)break;
            }
        }finally{s.end();}
    }
    public static final class Permission extends Activity {
        private long id;
        @Override public void onCreate(Bundle state){
            super.onCreate(state);
            id=getIntent().getLongExtra("id",-1);
            if(state==null)startActivityForResult(getSystemService(MediaProjectionManager.class).createScreenCaptureIntent(),1);
        }
        @Override protected void onActivityResult(int request,int result,Intent data){
            super.onActivityResult(request,result,data);
            Session s=current.get();
            if(s!=null && s.id==id){
                if(result==RESULT_OK && data!=null){
                    startForegroundService(new Intent(this,Live.class).putExtra("id",id).putExtra("grant",data));
                }else s.end();
            }
            finish();
        }
    }
    private Session owned;
    @Override public IBinder onBind(Intent intent){return null;}
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        Session s=current.get();
        if(s==null||s.id!=intent.getLongExtra("id",-1)){stopSelf(startId);return START_NOT_STICKY;}
        owned=s;
        String channel="live";
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(channel,"Pixel screen sharing",NotificationManager.IMPORTANCE_LOW));
        startForeground(19,new Notification.Builder(this,channel).setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentTitle("Sharing Pixel screen").setContentText("Tap Done in Switkobo to stop.").setOngoing(true).build());
        Intent grant=intent.getParcelableExtra("grant");
        new Thread(()->{
            try{encode(s,grant);}catch(Exception e){
                if(current.get()==s)android.util.Log.w("SwitLive","Stream ended",e);
            }finally{s.end();stopSelf(startId);}
        },"Switkobo-video").start();
        return START_NOT_STICKY;
    }
    @Override public void onDestroy(){
        if(owned!=null)owned.end();
        super.onDestroy();
    }
    private void encode(Session s,Intent grant)throws Exception{
        MediaProjection projection=getSystemService(MediaProjectionManager.class).getMediaProjection(Activity.RESULT_OK,grant);
        MediaCodec codec=null;
        Surface surface=null;
        VirtualDisplay display=null;
        PowerManager power=getSystemService(PowerManager.class);
        try{
            projection.registerCallback(new MediaProjection.Callback(){
                @Override public void onStop(){s.end();}
            },new Handler(getMainLooper()));
            Display screen=getSystemService(WindowManager.class).getDefaultDisplay();
            int rotation=screen.getRotation();
            Point p=new Point();screen.getRealSize(p);
            int w=p.x>p.y?1248:576,h=p.x>p.y?576:1248;
            MediaFormat format=MediaFormat.createVideoFormat("video/avc",w,h);
            format.setInteger(MediaFormat.KEY_COLOR_FORMAT,MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
            format.setInteger(MediaFormat.KEY_BIT_RATE,2200000);
            format.setInteger(MediaFormat.KEY_FRAME_RATE,30);
            format.setFloat(MediaFormat.KEY_MAX_FPS_TO_ENCODER,30f);
            format.setInteger(MediaFormat.KEY_PROFILE,MediaCodecInfo.CodecProfileLevel.AVCProfileBaseline);
            format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL,1);
            format.setInteger(MediaFormat.KEY_MAX_B_FRAMES,0);
            format.setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER,500000L);
            codec=MediaCodec.createEncoderByType("video/avc");
            codec.configure(format,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);
            surface=codec.createInputSurface();
            codec.start();
            display=projection.createVirtualDisplay("Switkobo",w,h,getResources().getDisplayMetrics().densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,surface,null,null);
            if(display==null)throw new IOException("Display unavailable");
            s.started=true;
            DataOutputStream out=new DataOutputStream(new BufferedOutputStream(s.client.getOutputStream(),32768));
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
            byte[] config=new byte[0],bytes=new byte[65536];
            long check=0;
            while(current.get()==s){
                if(SystemClock.elapsedRealtime()>check){
                    if(screen.getRotation()!=rotation||!power.isInteractive()||
                       power.getCurrentThermalStatus()>=PowerManager.THERMAL_STATUS_MODERATE)break;
                    check=SystemClock.elapsedRealtime()+1000;
                }
                int i=codec.dequeueOutputBuffer(info,100000);
                if(i<0)continue;
                try{
                    ByteBuffer buf=codec.getOutputBuffer(i);
                    if(info.size==0||buf==null)continue;
                    if((info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)!=0){
                        config=new byte[info.size];buf.get(config);continue;
                    }
                    boolean key=(info.flags&MediaCodec.BUFFER_FLAG_KEY_FRAME)!=0;
                    // Big-endian packet length, key flag and one Annex B access unit.
                    out.writeInt(info.size+1+(key?config.length:0));out.writeByte(key?1:0);
                    if(key)out.write(config);
                    while(buf.hasRemaining()){
                        int n=Math.min(buf.remaining(),bytes.length);buf.get(bytes,0,n);out.write(bytes,0,n);
                    }
                    out.flush();
                }finally{codec.releaseOutputBuffer(i,false);}
            }
        }finally{
            if(display!=null)display.release();
            if(codec!=null)codec.release();
            if(surface!=null)surface.release();
            projection.stop();
        }
    }
}