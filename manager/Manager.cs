using System;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Markup;
using System.Windows.Threading;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using System.Reflection;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Net;

partial class Manager {
    static readonly string Dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SwitkoboManager");
    static Window window;
    const string LocalName="switkobo.local";
    static string host=LocalName,service="",last="",summary="",lastIp="";
    static bool busy,online,check;
    static string source="",previous="",release="";
    static bool publishing;
    static string alerted="";
    const string Missing="Not available";
    static DispatcherTimer timer=new DispatcherTimer();
    static T Find<T>(string name) where T:class {return window.FindName(name) as T;}
    static Button Btn(string name){return Find<Button>(name);}
    static TextBlock Label(string name){return Find<TextBlock>(name);}
    static void Set(string name,string value){Label(name).Text=value;}
    static Brush Color(string hex){return (Brush)new BrushConverter().ConvertFromString(hex);}
    static void Activity(string message){
        var history=Find<StackPanel>("History");
        var row=new DockPanel{Margin=new Thickness(0,5,8,5)};
        row.Children.Add(new TextBlock{
            Text=DateTime.Now.ToString("HH:mm:ss"),FontWeight=FontWeights.SemiBold,
            Foreground=Color("#C1C4CA"),Width=82,Margin=new Thickness(0,2,0,0)
        });
        row.Children.Add(new TextBox{
            Text=message,FontWeight=FontWeights.SemiBold,IsReadOnly=true,TextWrapping=TextWrapping.Wrap,BorderThickness=new Thickness(0),
            Padding=new Thickness(0),Background=Brushes.Transparent,Foreground=Color("#DADCE0")
        });
        history.Children.Insert(0,row);
        if(history.Children.Count>100)history.Children.RemoveAt(100);
        Find<ScrollViewer>("Events").ScrollToHome();
    }
    static string Duration(string s){
        double seconds;
        if(!double.TryParse(s,out seconds))return "Unknown";
        TimeSpan t=TimeSpan.FromSeconds(seconds);
        return (t.Days>0?t.Days+"d ":"")+(t.TotalHours>=1?t.Hours+"h ":"")+t.Minutes+"m "+t.Seconds+"s";
    }
    static string Title(string s){return s.Length==0?"Unknown":char.ToUpper(s[0])+s.Substring(1).ToLower();}
    static bool Valid(string ip){
        IPAddress v;
        if(!IPAddress.TryParse(ip,out v)||v.ToString()!=ip)return false;
        byte[] b=v.GetAddressBytes();
        return b.Length==4&&(b[0]==10||(b[0]==192&&b[1]==168)||(b[0]==172&&b[1]>=16&&b[1]<=31));
    }
    static void ShowBackupInfo(){
        var folder=new DirectoryInfo(Path.Combine(Dir,"Backups"));
        try{
            FileInfo latest=null;
            if(folder.Exists){
                foreach(var file in folder.EnumerateFiles("settings-*.dpapi")){
                    if(file.Length>0&&(latest==null||file.LastWriteTime>latest.LastWriteTime))latest=file;
                }
            }
            Set("BackupInfo",latest==null?"No backups on this PC":"Last saved "+latest.LastWriteTime.ToString("d MMM yyyy, HH:mm"));
        }catch(IOException){Set("BackupInfo","Cannot read backup folder");}
        catch(UnauthorizedAccessException){Set("BackupInfo","Cannot access backup folder");}
    }
    static void SetProject(string folder){
        source=folder;
        Set("SourceAction",source==""?"Browse":"Change");
        var text=Label("Source");
        if(source==""){text.Text="Select a project folder";return;}
        var parent=Directory.GetParent(source);
        text.Text=(parent==null?"":parent.Name+"  /  ")+Path.GetFileName(source);
        text.ToolTip=source;
    }
    static void Choose(){
        using(var picker=new System.Windows.Forms.FolderBrowserDialog()){
            picker.Description="Choose the TV remote project or its web folder. Deploy only code you trust.";
            picker.ShowNewFolderButton=false;
            if(Directory.Exists(source))picker.SelectedPath=source;
            if(picker.ShowDialog()!=System.Windows.Forms.DialogResult.OK)return;
            string folder=picker.SelectedPath;
            if(File.Exists(Path.Combine(folder,"web","server.mjs")))folder=Path.Combine(folder,"web");
            if(!File.Exists(Path.Combine(folder,"server.mjs"))||!File.Exists(Path.Combine(folder,"public","app.js"))){
                Activity("Choose a project containing web/server.mjs and web/public/app.js.");return;
            }
            File.WriteAllText(Path.Combine(Dir,"project"),folder);
            SetProject(folder);
        }
    }
    static string Bundle(){
        string node=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs","node.exe");
        if(!File.Exists(node))throw new Exception("Node.js is missing from Program Files.");
        if(!Directory.Exists(source))throw new Exception("Project missing. Choose the web folder again.");
        string work=Path.Combine(Dir,"build-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(work);
        try{
            foreach(string name in new[]{"bundle.cjs","pwa-assets.mjs"})
                using(var input=Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
                using(var output=File.Create(Path.Combine(work,name)))input.CopyTo(output);
            var info=new ProcessStartInfo(node,"--experimental-vm-modules --no-warnings bundle.cjs \""+source+"\"");
            info.WorkingDirectory=work;info.UseShellExecute=false;info.CreateNoWindow=true;
            info.RedirectStandardOutput=true;info.RedirectStandardError=true;info.StandardErrorEncoding=Encoding.UTF8;
            using(var proc=Process.Start(info)){
                var output=proc.StandardOutput.ReadToEndAsync();var error=proc.StandardError.ReadToEndAsync();
                if(!proc.WaitForExit(40000)){proc.Kill();throw new Exception("Local packaging timed out.");}
                if(proc.ExitCode!=0||output.Result.Length==0)throw new Exception("Build failed. "+error.Result.Trim());
                return output.Result;
            }
        }finally{Directory.Delete(work,true);}
    }
    static string Resolve(){
        if(Valid(host))return host;
        if(host!=LocalName)throw new Exception("Use switkobo.local or a private IPv4 address.");
        try{
            foreach(var ip in Dns.GetHostAddresses(LocalName))if(Valid(ip.ToString()))return ip.ToString();
        }catch(System.Net.Sockets.SocketException){}
        if(Valid(lastIp))return lastIp;
        throw new Exception("Local name unavailable. Enter the Pixel's Wi-Fi IP.");
    }
    static ProcessStartInfo ManagerSsh(string command,bool input,string target=null){
        target=target??Resolve();
        if(!File.Exists(Path.Combine(Dir,"manager"))||!File.Exists(Path.Combine(Dir,"hosts")))throw new Exception("The Windows SSH pairing files are missing.");
        var info=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,@"OpenSSH\ssh.exe"),
            "-F none -T -o BatchMode=yes -o ConnectTimeout=5 -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=hosts -o HostKeyAlias=switkobo-pixel -i manager -p 48767 u0_a220@"+target+" "+command);
        info.WorkingDirectory=Dir;info.UseShellExecute=false;info.CreateNoWindow=true;
        info.RedirectStandardOutput=true;info.RedirectStandardError=true;info.StandardOutputEncoding=Encoding.UTF8;
        info.RedirectStandardInput=input;
        return info;
    }
    static Dictionary<string,object> Query(string command,string payload=null,string target=null){
        target=target??Resolve();
        var info=ManagerSsh(command,payload!=null,target);
        using(var proc=Process.Start(info)){
            var output=proc.StandardOutput.ReadToEndAsync();var error=proc.StandardError.ReadToEndAsync();
            if(payload!=null){
                byte[] bytes=Encoding.ASCII.GetBytes(payload);
                var send=proc.StandardInput.BaseStream.WriteAsync(bytes,0,bytes.Length);
                if(!send.Wait(45000)){proc.Kill();throw new Exception("Upload timed out. Check Wi-Fi.");}
                proc.StandardInput.Close();
            }
            if(!proc.WaitForExit(command=="deploy"||command=="rollback"?110000:command=="wireless"?8000:32000)){proc.Kill();throw new Exception("No response. Refresh to check the last action.");}
            if(proc.ExitCode!=0)throw new Exception(error.Result.Contains("HOST IDENTIFICATION")?"Host key mismatch. Recheck the Pixel over USB.":error.Result.Trim().Length>0?error.Result.Trim():"The Pixel rejected the action.");
            var data=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(output.Result);
            if(data.ContainsKey("error"))throw new Exception(data["error"].ToString());
            if(target!=lastIp||!File.Exists(Path.Combine(Dir,"last-ip"))){
                lastIp=target;
                File.WriteAllText(Path.Combine(Dir,"last-ip"),target);
            }
            return data;
        }
    }
    static void Enable(){
        Btn("SelectSource").IsEnabled=!busy;
        Btn("Deploy").IsEnabled=!busy&&online&&service=="Running"&&source!=""&&release!="";
        Btn("Deploy").ToolTip=!online?"Connect to the Pixel first":service!="Running"?"Start the server first":source==""?"Choose a project folder first":release==""?"No active release found":"Deploy the selected project";
        Btn("Rollback").IsEnabled=!busy&&online&&service=="Running"&&previous!="";
        foreach(string n in new[]{"Refresh","Connect"})Btn(n).IsEnabled=!busy;
        foreach(string n in new[]{"Backup","Logs"})Btn(n).IsEnabled=!busy&&online;
        Btn("Restart").IsEnabled=!busy&&online&&service=="Running";
        Btn("QR").IsEnabled=!busy&&online&&service=="Running";
        Btn("Toggle").IsEnabled=!busy&&online&&(service=="Running"||service=="Stopped");
        Find<TextBox>("Host").IsEnabled=!busy;
    }
    static string PowerState(string value){
        switch(value){
            case "CHARGING":return "Charging";
            case "DISCHARGING":return "On battery";
            case "FULL":return "Full";
            case "NOT_CHARGING":return "Not charging";
            default:return Missing;
        }
    }
    // The Pixel decides which alerts apply, using the limits in health.mjs.
    static string AlertText(string code,string level,string temp){
        switch(code){
            case "critical":return "The Pixel is very hot at "+temp+" °C. Stop playback and let it cool before leaving it unattended.";
            case "hot":return "The Pixel is running hot at "+temp+" °C. Give it more airflow or pause playback.";
            case "low":return "Battery is at "+level+"% and not charging. Check the charger and cable.";
            default:return "";
        }
    }
    static void Display(Dictionary<string,object> data){
        Func<string,string> get=k=>data.ContainsKey(k)?Convert.ToString(data[k],System.Globalization.CultureInfo.InvariantCulture):"";
        online=true;service=get("service");
        previous=get("previous");release=get("release");
        Btn("Rollback").ToolTip=previous==""?"No previous release yet":"Restore "+previous;
        Set("Deployment",release==""?"Original":release);
        last=DateTime.Now.ToString("HH:mm:ss");
        Set("Link","Wi-Fi connected");Label("Link").Foreground=Color("#B6F68B");
        SetServiceStatus(service);
        Set("ToggleLabel",service=="Stopped"?"Start":"Stop");
        Btn("Toggle").ToolTip=service=="Stopped"?"Start server":"Stop server";
        Set("Age",Duration(get("age")));
        Set("DeviceAge",Duration(get("uptime")));
        Set("Tv",get("tv")==""?"TV":get("tv"));Set("Connection",Title(get("connection")));
        Label("Connection").Foreground=Color(Title(get("connection"))=="Connected"?"#B6F68B":"#FFBD78");
        Set("Battery",get("battery")==""?Missing:get("battery")+"%");
        int percent;
        int.TryParse(get("battery"),out percent);
        Find<Border>("Charge").RenderTransform=new ScaleTransform(Math.Min(100,Math.Max(0,percent))/100.0,1);
        Set("Power",PowerState(get("power")));
        Set("Temp",get("temp")==""?Missing:get("temp")+" °C");
        Set("Health",get("health")=="DEAD"?"Fault detected":get("health")==""?Missing:Title(get("health")).Replace('_',' '));
        Label("Health").Foreground=Color(get("health")=="DEAD"?"#FFBD78":"#C1C4CA");
        Set("Memory",get("rss")==""?"Unknown":get("rss")+" MB");
        Set("Device",get("free")==""?"Unknown":get("free")+" MB");
        Set("Footer","TV Remote build "+get("version"));
        var alerts=new List<string>();
        string active=get("health")=="GOOD"?"":get("health");
        var codes=data.ContainsKey("alerts")?data["alerts"] as System.Collections.IEnumerable:null;
        if(codes!=null&&!(codes is string))foreach(object code in codes){
            string text=AlertText(Convert.ToString(code),get("battery"),get("temp"));
            if(text!=""){alerts.Add(text);active+=" "+code;}
        }
        if(get("health")=="DEAD")alerts.Add("Unplug the Pixel and have the battery inspected before leaving it unattended.");
        else if(get("health")!=""&&get("health")!="GOOD")alerts.Add("Check the battery on the Pixel. Health is "+Title(get("health")).Replace('_',' ').ToLower()+".");
        Find<Border>("Warning").Visibility=alerts.Count>0?Visibility.Visible:Visibility.Collapsed;
        Set("Alert",string.Join("\n",alerts));
        // Log a warning when it starts or changes, not on every reading.
        if(alerted!=active){
            foreach(string text in alerts)Activity(text);
            if(alerts.Count==0)Activity("Pixel battery warnings cleared.");
            alerted=active;
        }
        string message="Server "+service.ToLower()+". TV "+Title(get("connection")).ToLower()+".";
        if(summary!=message){summary=message;Activity(message);}
    }
    static void SetServiceStatus(string value){
        Set("Service",value);
        bool running=value=="Running";
        Label("Service").Foreground=Color(running?"#B6F68B":"#FFDFAE");
    }
    static BitmapSource PairingCode(){
        if(host==LocalName){
            var raw=Convert.FromBase64String((string)Query("backup")["backup"]);
            var settings=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(raw));
            return LocalQR((string)settings["accessKey"],false);
        }
        var data=Query("qr");
        if((string)data["host"]!=host)throw new Exception("The Pixel address changed. Reconnect before pairing.");
        var bitmap=new BitmapImage();
        using(var stream=new MemoryStream(Convert.FromBase64String((string)data["qr"]))){
            bitmap.BeginInit();bitmap.CacheOption=BitmapCacheOption.OnLoad;
            bitmap.StreamSource=stream;bitmap.EndInit();bitmap.Freeze();
        }
        return bitmap;
    }
    static BitmapSource LocalQR(string key,bool pixel){
        string node=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs","node.exe");
        string script=Path.Combine(Dir,"qr-"+Guid.NewGuid().ToString("N")+".cjs");
        try{
            using(var input=Assembly.GetExecutingAssembly().GetManifestResourceStream("local-qr.cjs"))
            using(var output=File.Create(script))input.CopyTo(output);
            var info=new ProcessStartInfo(node,"\""+script+"\""+(pixel?" pixel":"")){UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true};
            using(var proc=Process.Start(info)){
                var result=proc.StandardOutput.ReadToEndAsync();
                proc.StandardInput.Write(key);proc.StandardInput.Close();
                if(!proc.WaitForExit(6000)){proc.Kill();throw new Exception("QR generation timed out.");}
                if(proc.ExitCode!=0)throw new Exception("QR generation failed.");
                var pixels=Convert.FromBase64String(result.Result);
                int side=(int)Math.Sqrt(pixels.Length);
                var code=BitmapSource.Create(side,side,96,96,PixelFormats.Gray8,null,pixels,side);
                code.Freeze();return code;
            }
        }finally{File.Delete(script);}
    }
    static BitmapSource PixelCode(){
        var path=Path.Combine(Dir,"Mobile","admin.key");
        if(!File.Exists(path))throw new Exception("Pixel Control is not set up on this PC.");
        return LocalQR(File.ReadAllText(path).Trim(),true);
    }
    static async Task OpenPixelQR(Window owner,Button trigger){
        trigger.IsEnabled=false;
        try{
            var bitmap=await Task.Run(()=>PixelCode());
            if(owner.IsVisible)ShowQR(bitmap,true,owner);
        }catch(Exception ex){
            if(owner.IsVisible)MessageBox.Show(owner,ex.Message,"Pixel Control",MessageBoxButton.OK,MessageBoxImage.Warning);
        }finally{trigger.IsEnabled=true;}
    }
    static void ShowQR(BitmapSource bitmap,bool pixel=false,Window owner=null){
        var panel=new StackPanel{Margin=new Thickness(22),Width=340};
        var dialog=new Window{Owner=owner??window,Title=pixel?"Pixel Control":"Connect a phone",Content=panel,Background=Color("#1B1D20"),Foreground=Brushes.White,
            SizeToContent=SizeToContent.WidthAndHeight,ResizeMode=ResizeMode.NoResize,ShowInTaskbar=false,
            WindowStartupLocation=WindowStartupLocation.CenterOwner};
        panel.Children.Add(new TextBlock{Text=pixel?"Scan to open Pixel Control":"Scan to open TV Remote",FontSize=23,FontWeight=FontWeights.SemiBold,Foreground=Brushes.White});
        panel.Children.Add(new TextBlock{Text="Use your phone’s camera on the same Wi-Fi as the Pixel.",TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,7,0,0),FontSize=14});
        var side=Math.Min(320,Math.Max(180,SystemParameters.WorkArea.Height-310));
        var image=new Image{Source=bitmap,Width=side,Height=side};
        RenderOptions.SetBitmapScalingMode(image,BitmapScalingMode.NearestNeighbor);
        panel.Children.Add(new Border{Child=image,Margin=new Thickness(0,12,0,12)});
        panel.Children.Add(new TextBlock{Text=pixel?"https://switkobo.local:48768":"http://"+host+":48765",HorizontalAlignment=HorizontalAlignment.Center,FontSize=15,Margin=new Thickness(0,0,0,10)});
        panel.Children.Add(new TextBlock{Text=pixel?"Keep this code private. It grants control of the Pixel and server on your Wi-Fi.":"Keep this code private. Anyone who scans it on your network can control the TV.",TextWrapping=TextWrapping.Wrap,Foreground=Color("#BEC4C9"),FontSize=14});
        var close=new Button{Content="Hide QR code",IsCancel=true,Margin=new Thickness(0,16,0,0),Padding=new Thickness(10),Style=(Style)window.FindResource(typeof(Button)),Background=Color("#B6F68B"),Foreground=Color("#14200E")};
        panel.Children.Add(close);
        var hide=new DispatcherTimer{Interval=TimeSpan.FromSeconds(90)};
        hide.Tick+=(s,e)=>dialog.Close();
        dialog.Closed+=(s,e)=>{hide.Stop();image.Source=null;};
        DarkCaption(dialog);
        if(!check){hide.Start();dialog.ShowDialog();}
    }
    static void ShowLogs(string text){
        var viewer=new Window{Owner=window,Title="Pixel service logs",Width=760,Height=500,WindowStartupLocation=WindowStartupLocation.CenterOwner};
        viewer.Content=new TextBox{Text=text,IsReadOnly=true,Padding=new Thickness(18),TextWrapping=TextWrapping.Wrap,FontFamily=new FontFamily("Consolas"),FontSize=14,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,Background=Color("#141618"),Foreground=Brushes.White};
        DarkCaption(viewer);
        viewer.Show();
    }
    static async Task<bool> Publish(bool rollback){
        if(busy)return false;
        if(rollback&&MessageBox.Show(window,"Restore "+previous+" and restart the remote? Your TV pairing and settings will stay in place.","Roll back release",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)!=MessageBoxResult.Yes)return false;
        busy=publishing=true;Enable();
        try{
          string failure;
          try{
            string payload=null;
            if(!rollback){
                Set("Sync","Building…");Activity("Packaging "+source);
                payload=await Task.Run(()=>Bundle());
                Activity("Sending "+(payload.Length/1024)+" KB over SSH. The Pixel will check the release before switching.");
            }
            Set("Sync",rollback?"Restoring…":"Deploying…");
            var result=await Task.Run(()=>Query(rollback?"rollback":"deploy",payload));
            Display(result);Activity(Convert.ToString(result["result"]));return true;
          }catch(Exception e){failure=e.GetBaseException().Message;}
            try{Display(await Task.Run(()=>Query("status")));}catch{online=false;Set("Link","Check connection");SetServiceStatus("Unavailable");}
            Activity("Update failed. "+failure);
            return false;
        }finally{
            busy=publishing=false;Enable();Set("Sync","Updated at "+last);
        }
    }
    static async Task Execute(string cmd){
        if(busy)return;
        busy=true;Enable();Set("Sync",cmd=="status"?"Refreshing…":Title(cmd)+" in progress…");
        try{
            if(cmd=="qr"){ShowQR(await Task.Run(()=>PairingCode()));return;}
            var data=await Task.Run(()=>Query(cmd));
            if(cmd=="logs")ShowLogs((string)data["logs"]);
            else if(cmd=="backup"){
                var dir=Path.Combine(Dir,"Backups");Directory.CreateDirectory(dir);
                string path=Path.Combine(dir,"settings-"+DateTime.Now.ToString("yyyyMMdd-HHmmss")+".dpapi");
                var plain=Convert.FromBase64String((string)data["backup"]);
                File.WriteAllBytes(path,ProtectedData.Protect(plain,null,DataProtectionScope.CurrentUser));
                var restored=ProtectedData.Unprotect(File.ReadAllBytes(path),null,DataProtectionScope.CurrentUser);
                if(!System.Linq.Enumerable.SequenceEqual(plain,restored))throw new Exception("Backup verification failed.");
                ShowBackupInfo();
                Activity("Saved and verified "+Path.GetFileName(path));
            }else{
                Display(data);
                if(cmd!="status")Activity(Title(cmd)+" confirmed.");
                if(!check)File.WriteAllText(Path.Combine(Dir,"address"),host);
            }
        }catch(Exception e){
            if(cmd!="status"||summary!=e.Message)Activity(e.Message);
            if(cmd!="backup"&&cmd!="logs"&&cmd!="qr"){
                online=false;summary=e.Message;
                Set("Link","Disconnected");Label("Link").Foreground=Color("#FFBD78");
                SetServiceStatus("Unavailable");
                foreach(var n in new[]{"Age","DeviceAge","Deployment","Connection","Battery","Power","Temp","Health","Memory","Device"})Set(n,"");
                foreach(var n in new[]{"Age","Battery","Temp","Memory","Deployment","DeviceAge","Device","Health","Power"})Set(n,"No data");
                Set("Tv","TV");Set("Connection","Unavailable");
                Find<Border>("Charge").RenderTransform=new ScaleTransform(0,1);
                Label("Connection").Foreground=Color("#FFBD78");
                Find<Border>("Warning").Visibility=Visibility.Collapsed;
                Set("Footer","Check Wi-Fi and the Pixel address. Retrying automatically.");
            }
        }finally{busy=false;Enable();Set("Sync",last==""?"No readings yet":"Updated at "+last);}
    }
    static async void Change(string command){
        if(command!="start"&&MessageBox.Show(window,Title(command)+" the TV remote? This interrupts active sessions. The manager will stay available.","Switkobo",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)!=MessageBoxResult.Yes)return;
        await Execute(command);
    }
    [System.Runtime.InteropServices.DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd,int attribute,ref int value,int size);

    static void DarkCaption(Window target){
        target.SourceInitialized+=(s,e)=>{
            int dark=1;
            DwmSetWindowAttribute(new System.Windows.Interop.WindowInteropHelper(target).Handle,20,ref dark,4);
        };
    }

    // Layout units can span fractional pixels on scaled Windows displays.
    static void SetLineMetrics(){
        var scale=PresentationSource.FromVisual(window).CompositionTarget.TransformFromDevice;
        double x=scale.M11,y=scale.M22;
        window.Resources["PixelHeight"]=y;
        window.Resources["OutlineWidth"]=new Thickness(x,y,x,y);
        window.Resources["SidebarEdge"]=new Thickness(0,0,x,0);
        window.Resources["FooterEdge"]=new Thickness(0,y,0,0);
    }

    static void FitDashboard(){
        window.SourceInitialized+=(s,e)=>SetLineMetrics();
        window.DpiChanged+=(s,e)=>window.Dispatcher.BeginInvoke(new Action(SetLineMetrics));
        // SystemParameters and WPF layout both use device-independent units.
        Rect area=SystemParameters.WorkArea;
        window.MinHeight=Math.Min(window.MinHeight,area.Height);
        window.MinWidth=Math.Min(window.MinWidth,area.Width);
        window.Width=Math.Max(window.MinWidth,Math.Min(window.Width,area.Width-16));
        window.Height=Math.Max(window.MinHeight,Math.Min(window.Height,area.Height-12));
        window.Left=area.Left+(area.Width-window.Width)/2;
        window.Top=area.Top+(area.Height-window.Height)/2;
        var viewport=Find<ScrollViewer>("Viewport");
        var body=Find<Grid>("Body");
        var warning=Find<Border>("Warning");
        // Grow the page when battery warnings extend past the sidebar.
        Action fit=()=>{
            double needed=warning.IsVisible?warning.TranslatePoint(new Point(0,warning.ActualHeight),body).Y+26:0;
            body.Height=Math.Max(Math.Max(639,needed),viewport.ActualHeight);
        };
        viewport.SizeChanged+=(s,e)=>{
            viewport.HorizontalScrollBarVisibility=viewport.ActualWidth<875?ScrollBarVisibility.Auto:ScrollBarVisibility.Disabled;
            fit();
        };
        warning.SizeChanged+=(s,e)=>fit();
        warning.IsVisibleChanged+=(s,e)=>window.Dispatcher.BeginInvoke(fit,DispatcherPriority.Loaded);
    }
    [STAThread] static int Main(string[] args){
        check=Array.IndexOf(args,"--check")>=0;
        var app=new Application();
        using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("Main.xaml"))window=(Window)XamlReader.Load(stream);
        DarkCaption(window);
        FitDashboard();
        string address=Path.Combine(Dir,"address");
        var ipFile=Path.Combine(Dir,"last-ip");
        if(File.Exists(ipFile))lastIp=File.ReadAllText(ipFile).Trim();
        if(File.Exists(address)&&Valid(File.ReadAllText(address).Trim())){
            if(Valid(lastIp))host=File.ReadAllText(address).Trim();
            else lastIp=File.ReadAllText(address).Trim();
        }
        string project=Path.Combine(Dir,"project");
        ShowBackupInfo();
        SetProject(File.Exists(project)?File.ReadAllText(project).Trim():"");
        Btn("SelectSource").Click+=(s,e)=>Choose();
        Btn("Deploy").Click+=async(s,e)=>await Publish(false);
        Btn("Rollback").Click+=async(s,e)=>await Publish(true);
        window.Closing+=(s,e)=>{if(publishing){e.Cancel=true;Activity("Wait for deployment to finish before closing.");}};
        var input=Find<TextBox>("Host");input.Text=host;
        input.KeyDown+=(s,e)=>{if(e.Key==System.Windows.Input.Key.Enter)Btn("Connect").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));};
        Btn("Connect").Click+=async(s,e)=>{
            string value=input.Text.Trim().ToLowerInvariant();
            if(!Valid(value)&&value!=LocalName){Activity("Enter switkobo.local or a private IPv4 address.");return;}
            host=value;input.Text=host;await Execute("status");
        };
        Btn("Refresh").Click+=async(s,e)=>await Execute("status");
        Btn("Restart").Click+=(s,e)=>Change("restart");
        Btn("Toggle").Click+=(s,e)=>Change(service=="Stopped"?"start":"stop");
        Btn("Logs").Click+=async(s,e)=>await Execute("logs");
        Btn("ControlPixel").Click+=(s,e)=>ShowPixel();
        Btn("PixelQR").Click+=async(s,e)=>await OpenPixelQR(window,Btn("PixelQR"));
        Btn("QR").Click+=async(s,e)=>await Execute("qr");
        Btn("Backup").Click+=async(s,e)=>await Execute("backup");
        Btn("Folder").Click+=(s,e)=>{
            var folder=Path.Combine(Dir,"Backups");
            Directory.CreateDirectory(folder);
            Process.Start("explorer.exe","\""+folder+"\"");
        };
        timer.Interval=TimeSpan.FromSeconds(60);
        timer.Tick+=async(s,e)=>{if(window.WindowState!=WindowState.Minimized)await Execute("status");};
        window.Loaded+=async(s,e)=>{
            await Execute("status");
            if(check){
                bool ok=online;
                if(Array.IndexOf(args,"--pixel-qr")>=0)ShowQR(await Task.Run(()=>PixelCode()),true);
                if(online&&Array.IndexOf(args,"--deploy")>=0)ok=await Publish(false);
                if(online&&Array.IndexOf(args,"--qr")>=0)ShowQR(await Task.Run(()=>PairingCode()));
                if(online&&Array.IndexOf(args,"--backup")>=0)await Execute("backup");
                window.UpdateLayout();
                var ui=(FrameworkElement)window.Content;
                var image=new RenderTargetBitmap((int)ui.ActualWidth,(int)ui.ActualHeight,96,96,PixelFormats.Pbgra32);
                image.Render(ui);
                var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(image));
                using(var f=File.Create(Path.Combine(Dir,"check.png")))encoder.Save(f);
                app.Shutdown(ok?0:1);return;
            }
            if(Array.IndexOf(args,"--control")>=0)ShowPixel();
            timer.Start();
        };
        if(check){
            window.ShowInTaskbar=false;window.WindowStartupLocation=WindowStartupLocation.Manual;window.Left=-5000;
            if(Array.IndexOf(args,"--narrow")>=0)window.Width=window.MinWidth;
        }
        return app.Run(window);
    }
}
