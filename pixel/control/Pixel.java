package dev.switkobo.control;

import android.accessibilityservice.*;
import android.content.*;
import android.graphics.*;
import java.net.*;
import java.security.*;
import javax.net.ssl.*;
import android.security.keystore.*;
import javax.security.auth.x500.X500Principal;
import android.os.*;
import android.view.*;
import android.view.accessibility.AccessibilityEvent;
import java.io.*;
import java.util.concurrent.*;

public final class Pixel extends AccessibilityService {
    private volatile SSLServerSocket server;
    private volatile boolean closed;
    private PowerManager.WakeLock wake;
    private final Handler handler=new Handler(Looper.getMainLooper());

    @Override public void onAccessibilityEvent(AccessibilityEvent event) {}
    @Override public void onInterrupt() {}
    @Override public void onServiceConnected(){
        if(server!=null)return;
        closed=false;
        new Thread(this::listen,"Switkobo-local").start();
    }
    @Override public void onDestroy(){
        closed=true;clients.shutdownNow();
        try{if(server!=null)server.close();}catch(IOException ignored){}
        if(wake!=null&&wake.isHeld())wake.release();
        super.onDestroy();
    }
    private SSLServerSocket localServer() throws Exception{
        final String alias="pixel-control-tls";
        KeyStore keys=KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        if(keys.containsAlias("pixel-control"))keys.deleteEntry("pixel-control");
        if(!keys.containsAlias(alias)){
            KeyPairGenerator generator=KeyPairGenerator.getInstance("EC","AndroidKeyStore");
            generator.initialize(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_SIGN|KeyProperties.PURPOSE_VERIFY)
                .setCertificateSubject(new X500Principal("CN=localhost"))
                .setDigests(KeyProperties.DIGEST_NONE,KeyProperties.DIGEST_SHA256,KeyProperties.DIGEST_SHA384,KeyProperties.DIGEST_SHA512)
                .build());
            generator.generateKeyPair();
        }
        android.util.Log.i("SwitCert",android.util.Base64.encodeToString(keys.getCertificate(alias).getEncoded(),android.util.Base64.NO_WRAP));
        KeyManagerFactory km=KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        km.init(keys,null);
        KeyStore trust=KeyStore.getInstance(KeyStore.getDefaultType());
        trust.load(null);
        try(InputStream in=getResources().openRawResource(getResources().getIdentifier("dashboard","raw",getPackageName()))){
            trust.setCertificateEntry("dashboard",java.security.cert.CertificateFactory.getInstance("X.509").generateCertificate(in));
        }
        TrustManagerFactory tm=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        tm.init(trust);
        SSLContext context=SSLContext.getInstance("TLS");
        context.init(km.getKeyManagers(),tm.getTrustManagers(),null);
        SSLServerSocket listener=(SSLServerSocket)context.getServerSocketFactory().createServerSocket(48769,4,InetAddress.getByName("127.0.0.1"));
        listener.setEnabledProtocols(new String[]{"TLSv1.2"});
        listener.setNeedClientAuth(true);
        return listener;
    }
    private final ThreadPoolExecutor clients=new ThreadPoolExecutor(0,5,20,TimeUnit.SECONDS,new SynchronousQueue<>());
    private void listen(){
        try{
            server=localServer();
            while(!closed){
                SSLSocket socket=(SSLSocket)server.accept();
                try{clients.execute(()->serve(socket));}
                catch(RejectedExecutionException e){socket.close();}
            }
        }catch(Exception e){if(!closed)android.util.Log.e("SwitControl","Local service unavailable",e);}
    }
    private void serve(SSLSocket socket){
                try(SSLSocket client=socket){
                    client.setSoTimeout(2500);
                    client.startHandshake();
                    InputStream in=client.getInputStream();
                    StringBuilder cmd=new StringBuilder();
                    for(int i=0;i<80;i++){
                        int b=in.read();
                        if(b<0)break;
                        if(b==10){
                            if("video".equals(cmd.toString())){Live.request(this,client);return;}
                            byte[] reply=handle(cmd.toString());
                            client.getOutputStream().write(reply);
                            break;
                        }
                        cmd.append((char)b);
                    }
                }catch(Exception e){android.util.Log.w("SwitControl","Local connection closed",e);}
    }
    private byte[] handle(String command)throws Exception{
        CompletableFuture<byte[]> result=new CompletableFuture<>();
        handler.post(()->{
            try{
                if("frame".equals(command)){
                    takeScreenshot(Display.DEFAULT_DISPLAY,getMainExecutor(),new TakeScreenshotCallback(){
                        public void onFailure(int code){result.complete(new byte[0]);}
                        public void onSuccess(ScreenshotResult shot){
                            try{
                                Bitmap hw=Bitmap.wrapHardwareBuffer(shot.getHardwareBuffer(),shot.getColorSpace());
                                if(hw==null)throw new IllegalStateException();
                                CompletableFuture.runAsync(()->{
                                    try{
                                        Bitmap bitmap=hw.copy(Bitmap.Config.ARGB_8888,false);
                                        double scale=Math.min(1,1280.0/Math.max(bitmap.getWidth(),bitmap.getHeight()));
                                        Bitmap small=Bitmap.createScaledBitmap(bitmap,(int)(bitmap.getWidth()*scale),(int)(bitmap.getHeight()*scale),true);
                                        ByteArrayOutputStream out=new ByteArrayOutputStream();
                                        small.compress(Bitmap.CompressFormat.JPEG,72,out);
                                        small.recycle();if(small!=bitmap)bitmap.recycle();
                                        result.complete(out.toByteArray());
                                    }catch(Exception e){result.completeExceptionally(e);}
                                    finally{hw.recycle();}
                                });
                            }catch(Exception e){result.completeExceptionally(e);}
                            finally{shot.getHardwareBuffer().close();}
                        }
                    });
                    return;
                }
                boolean ok=false;
                switch(command){
                    case "wake":
                        PowerManager pm=getSystemService(PowerManager.class);
                        if(wake==null){
                            wake=pm.newWakeLock(PowerManager.SCREEN_DIM_WAKE_LOCK|PowerManager.ACQUIRE_CAUSES_WAKEUP,"Switkobo:Control");
                            wake.setReferenceCounted(false);
                        }
                        wake.acquire(15000);ok=true;break;
                    case "back": ok=performGlobalAction(GLOBAL_ACTION_BACK);break;
                    case "recents": ok=performGlobalAction(GLOBAL_ACTION_RECENTS);break;
                    case "home": ok=performGlobalAction(GLOBAL_ACTION_HOME);break;
                    default:
                        if(command.startsWith("gesture "))ok=gesture(command.split(" "));
                }
                result.complete((ok?"ok":"no").getBytes());
            }catch(Exception e){result.completeExceptionally(e);}
        });
        return result.get(3500,TimeUnit.MILLISECONDS);
    }
    private boolean gesture(String[] args){
        if(args.length!=6)return false;
        Point size=new Point();
        getSystemService(WindowManager.class).getDefaultDisplay().getRealSize(size);
        float[] xy=new float[4];
        for(int i=0;i<4;i++){
            int value=Integer.parseInt(args[i+1]);
            if(value<0||value>10000)return false;
            xy[i]=value*((i%2==0?size.x:size.y)-1)/10000f;
        }
        Path path=new Path();path.moveTo(xy[0],xy[1]);
        if(xy[0]!=xy[2]||xy[1]!=xy[3])path.lineTo(xy[2],xy[3]);
        int duration=Math.max(50,Math.min(1200,Integer.parseInt(args[5])));
        return dispatchGesture(new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path,0,duration)).build(),null,null);
    }
}