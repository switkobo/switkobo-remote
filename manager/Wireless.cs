using System;
using System.IO;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Runtime.InteropServices;

partial class Manager {
    static readonly string ToolsDir=Path.Combine(Dir,"scrcpy");
    static readonly string PortFile=Path.Combine(Dir,"pixel-port");
    static Process mirror;
    static bool usingUsb;
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr handle);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr handle);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr handle,int cmd);

    static ProcessStartInfo Tool(string name,string args,int server=5039){
        var info=new ProcessStartInfo(Path.Combine(ToolsDir,name+".exe"),args);
        info.WorkingDirectory=ToolsDir;
        info.UseShellExecute=false;
        info.CreateNoWindow=true;
        // Isolate the bundled ADB from the older USB service on this PC.
        info.EnvironmentVariables["ANDROID_ADB_SERVER_PORT"]=server.ToString();
        info.EnvironmentVariables["ADB"]=Path.Combine(ToolsDir,"adb.exe");
        return info;
    }
    static string Adb(string args,int server=5039){
        var info=Tool("adb",args,server);
        info.RedirectStandardOutput=true;
        using(var p=Process.Start(info)){
            var output=p.StandardOutput.ReadToEndAsync();
            if(!p.WaitForExit(5500)){p.Kill();return "";}
            return p.ExitCode==0 && output.Wait(1000)?output.Result.Trim():"";
        }
    }
    static int PixelPort(string value){
        ushort port;
        return ushort.TryParse(value,out port)&&port>1024?port:0;
    }
    static bool TryPixel(string ip,int port,string serial){
        if(port==0)return false;
        string endpoint=ip+":"+port;
        Adb("connect "+endpoint);
        string id=Adb("-s "+endpoint+" shell getprop ro.serialno");
        if(id=="")return false;
        if(id!=serial)throw new Exception("Device mismatch. Check the Pixel address before trying again.");
        File.WriteAllText(PortFile,port.ToString());
        return LaunchMirror(endpoint,5039,false);
    }
    static bool TryUsb(string serial){
        if(!System.Text.RegularExpressions.Regex.IsMatch(serial,@"^[A-Za-z0-9_-]+$"))return false;
        // Windows may give the USB interface to either running ADB server.
        var listeners=System.Net.NetworkInformation.IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners();
        foreach(int server in new[]{5039,5037}){
            if(server==5037 && !Array.Exists(listeners,ep=>ep.Port==5037))continue;
            if(Adb("-s "+serial+" get-state",server)!="device")continue;
            if(Adb("-s "+serial+" shell getprop ro.serialno",server)!=serial)continue;
            return LaunchMirror(serial,server,true);
        }
        return false;
    }
    static bool LaunchMirror(string endpoint,int server,bool usb){
        usingUsb=usb;
        mirror=Process.Start(Tool("scrcpy","--serial="+endpoint+" --window-title=\"Switkobo - Pixel 4a\" --turn-screen-off --no-audio --max-size=1280 --max-fps=30 --video-bit-rate=4M",server));
        var watch=Stopwatch.StartNew();
        while(!mirror.WaitForExit(150)){
            mirror.Refresh();
            if(mirror.MainWindowHandle!=IntPtr.Zero)return true;
            if(watch.ElapsedMilliseconds>12000){
                mirror.Kill();
                break;
            }
        }
        throw new Exception("scrcpy could not open a window. Check Wi-Fi and retry.");
    }
    // A PC that wakes after the phone may miss the multicast announcement.
    // Ask only the configured Pixel for its Android TLS service (DNS-SD PTR).
    static int Read16(byte[] data,int pos){
        if(pos<0 || pos+2>data.Length)throw new InvalidDataException();
        return (data[pos]<<8)|data[pos+1];
    }
    static string DnsName(byte[] data,ref int pos){
        var labels=new System.Collections.Generic.List<string>();
        int next=-1;
        for(int count=0;count<64 && pos<data.Length;count++){
            int size=data[pos++];
            if(size==0){
                if(next>=0)pos=next;
                return string.Join(".",labels);
            }
            if((size&192)==192){
                if(next<0)next=pos+1;
                pos=Read16(data,pos-1)&16383;
            }else{
                if(size>63 || pos+size>data.Length)break;
                labels.Add(System.Text.Encoding.ASCII.GetString(data,pos,size));
                pos+=size;
            }
        }
        throw new InvalidDataException();
    }
    static int DirectPort(string ip,string serial){
        try{
            using(var udp=new System.Net.Sockets.UdpClient()){
                udp.Ttl=255;
                udp.Client.ReceiveTimeout=1200;
                udp.Connect(ip,5353);
                var query=System.Text.Encoding.ASCII.GetBytes(
                    "\0\0\0\0\0\u0001\0\0\0\0\0\0\u0010_adb-tls-connect\u0004_tcp\u0005local\0\0\u000c\0\u0001");
                var id=Guid.NewGuid().ToByteArray();
                query[0]=id[0];query[1]=id[1];
                udp.Send(query,query.Length);
                System.Net.IPEndPoint peer=null;
                byte[] data=udp.Receive(ref peer);
                if(Read16(data,0)!=Read16(query,0) || (Read16(data,2)&0x800f)!=0x8000)return 0;
                int pos=12;
                for(int i=0;i<Read16(data,4);i++){DnsName(data,ref pos);pos+=4;}
                int records=Read16(data,6)+Read16(data,8)+Read16(data,10);
                for(int i=0;i<records;i++){
                    string name=DnsName(data,ref pos);
                    int type=Read16(data,pos),len=Read16(data,pos+8);
                    pos+=10;
                    if(pos+len>data.Length)return 0;
                    if(type==33 && len>=7 && name.StartsWith("adb-"+serial+"-",StringComparison.OrdinalIgnoreCase)
                        && name.EndsWith("._adb-tls-connect._tcp.local",StringComparison.OrdinalIgnoreCase)){
                        int port=Read16(data,pos+4);
                        if(port>1024)return port;
                    }
                    pos+=len;
                }
            }
        }catch(System.Net.Sockets.SocketException){}catch(InvalidDataException){}
        return 0;
    }
    static bool OpenPixel(int manual){
        string serial=File.ReadAllText(Path.Combine(Dir,"pixel-serial")).Trim();
        if(serial.Length==0)throw new Exception("Missing Pixel serial number.");
        string ip;
        try{ip=Resolve();}catch{if(manual==0&&TryUsb(serial))return true;throw;}
        if(manual!=0)return TryPixel(ip,manual,serial);
        var tried=new System.Collections.Generic.HashSet<int>();
        Func<int,bool> open=port=>port>0 && tried.Add(port) && TryPixel(ip,port,serial);
        // Ask the paired host at click time, even after a successful dashboard refresh.
        int reported=0;
        try{
            object value;
            if(Query("wireless",null,ip).TryGetValue("port",out value))
                reported=PixelPort(Convert.ToString(value));
        }catch(Exception){
            // Earlier Pixel managers don't support the wireless command.
        }
        if(open(reported))return true;
        if(TryUsb(serial))return true;
        if(File.Exists(PortFile) && open(PixelPort(File.ReadAllText(PortFile))))return true;
        if(open(DirectPort(ip,serial)))return true;
        foreach(string line in Adb("mdns services").Split('\n')){
            if(!line.StartsWith("adb-"+serial+"-",StringComparison.OrdinalIgnoreCase)||!line.Contains("_adb-tls-connect._tcp"))continue;
            var parts=line.Trim().Split(' ','\t');
            string endpoint=parts[parts.Length-1];
            if(!endpoint.StartsWith(ip+":",StringComparison.Ordinal))continue;
            int port=PixelPort(endpoint.Substring(ip.Length+1));
            if(open(port))return true;
        }
        return false;
    }
    static int AskPort(){
        var dialog=new Window{Owner=window,Title="Control Pixel",Width=406,SizeToContent=SizeToContent.Height,
            ResizeMode=ResizeMode.NoResize,WindowStartupLocation=WindowStartupLocation.CenterOwner};
        var panel=new StackPanel{Margin=new Thickness(22)};
        panel.Children.Add(new TextBlock{Text="Connect the Pixel by USB or turn on Wireless debugging in Developer options. Choose Retry to find the port automatically. You can also enter the port shown on the Pixel.",TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,0,0,12)});
        var qr=new Button{Content="Show Pixel Control QR",MinHeight=36,Margin=new Thickness(0,0,0,14)};
        qr.Click+=async(s,e)=>await OpenPixelQR(dialog,qr);
        panel.Children.Add(qr);
        var field=new TextBox{MaxLength=5,Height=36,VerticalContentAlignment=VerticalAlignment.Center};
        panel.Children.Add(field);
        var connect=new Button{Content="Retry",IsDefault=true,IsEnabled=true,Height=36,Margin=new Thickness(0,14,0,0)};
        field.TextChanged+=(s,e)=>{
            connect.Content=field.Text.Length==0?"Retry":"Connect";
            connect.IsEnabled=field.Text.Length==0||PixelPort(field.Text)>0;
        };
        connect.Click+=(s,e)=>dialog.DialogResult=true;
        panel.Children.Add(connect);
        dialog.Content=panel;
        dialog.Loaded+=(s,e)=>field.Focus();
        return dialog.ShowDialog()==true?PixelPort(field.Text):-1;
    }
    static async Task ControlPixel(){
        if(mirror!=null&&!mirror.HasExited){
            var handle=mirror.MainWindowHandle;
            if(IsIconic(handle))ShowWindow(handle,9);
            SetForegroundWindow(handle);
            return;
        }
        Btn("ControlPixel").IsEnabled=false;
        Set("ControlLabel","Connecting…");
        try{
            bool ok=await Task.Run(()=>OpenPixel(0));
            if(!ok&&!check){
                int port=AskPort();
                if(port>=0)ok=await Task.Run(()=>OpenPixel(port));
            }
            Activity(ok?(usingUsb?"Pixel control opened over USB.":"Pixel control opened over Wi-Fi."):"Pixel unavailable. Check Wireless debugging and Wi-Fi.");
        }catch(Exception ex){Activity("Pixel control failed. "+ex.Message);}
        finally{Btn("ControlPixel").IsEnabled=true;Set("ControlLabel","Control Pixel");}
    }
}