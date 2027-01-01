using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;

partial class Manager {
    static PixelViewer pixelViewer;
    static void ShowPixel(){
        if(pixelViewer==null)pixelViewer=new PixelViewer();
        var view=pixelViewer;
        view.Show();
        if(view.WindowState==WindowState.Minimized)view.WindowState=WindowState.Normal;
        view.Activate();
    }

    sealed class PixelViewer : Window {
        readonly Image screen=new Image{Stretch=Stretch.Uniform,Cursor=Cursors.Hand};
        readonly TextBlock message=new TextBlock{TextWrapping=TextWrapping.Wrap,TextAlignment=TextAlignment.Center,Margin=new Thickness(22)};
        readonly StackPanel notice=new StackPanel{VerticalAlignment=VerticalAlignment.Center};
        readonly Button retry,alternate;
        readonly Stopwatch press=new Stopwatch();
        Point origin;
        Process channel;
        bool closed,ready;
        string pending;
        int failures;
        public PixelViewer(){
            Title="Pixel Control";Owner=window;Icon=window.Icon;
            Width=386;Height=Math.Min(850,SystemParameters.WorkArea.Height-24);
            MinWidth=320;MinHeight=390;WindowStartupLocation=WindowStartupLocation.CenterScreen;
            Background=Color("#101113");Foreground=Brushes.White;FontFamily=window.FontFamily;
            FontSize=14;FontWeight=FontWeights.SemiBold;
            var root=new DockPanel();
            Content=root;
            var bar=new System.Windows.Controls.Primitives.UniformGrid{Rows=1,Margin=new Thickness(8)};
            DockPanel.SetDock(bar,Dock.Bottom);
            root.Children.Add(bar);
            foreach(string label in new[]{"Back","Home","Recents","Wake"}){
                var key=label.ToLowerInvariant();
                var button=MakeButton(label);
                button.Click+=(s,e)=>Queue(key);
                bar.Children.Add(button);
            }
            var area=new Grid{Background=Brushes.Black,ClipToBounds=true};
            root.Children.Add(area);
            area.Children.Add(screen);area.Children.Add(notice);
            notice.Children.Add(message);
            retry=MakeButton("Retry");
            alternate=MakeButton("Use USB or wireless debugging");
            retry.Background=Color("#B6F68B");retry.Foreground=Color("#14200E");
            foreach(var b in new[]{retry,alternate}){
                b.Width=270;b.Margin=new Thickness(0,4,0,4);notice.Children.Add(b);
            }
            retry.Click+=(s,e)=>{failures=0;pending="wake";ShowNotice("Connecting to Pixel…",false);};
            alternate.Click+=async(s,e)=>{Close();await ControlPixel();};
            screen.MouseLeftButtonDown+=(s,e)=>{
                if(!ready||pending!=null)return;
                origin=e.GetPosition(screen);screen.CaptureMouse();press.Restart();
            };
            screen.LostMouseCapture+=(s,e)=>press.Reset();
            screen.MouseLeftButtonUp+=(s,e)=>{
                if(!press.IsRunning)return;
                var end=e.GetPosition(screen);
                var duration=press.ElapsedMilliseconds;
                screen.ReleaseMouseCapture();
                if((end-origin).Length<5)end=origin;
                Gesture(origin,end,(int)Math.Max(55,Math.Min(duration,end==origin?1200:350)));
            };
            screen.MouseWheel+=(s,e)=>{
                double x=screen.ActualWidth/2,y=screen.ActualHeight/2,dy=Math.Sign(e.Delta)*y*.38;
                Gesture(new Point(x,y-dy),new Point(x,y+dy),220);
            };
            PreviewKeyDown+=(s,e)=>{
                if(e.Key==Key.Escape){e.Handled=true;Close();}
            };
            Closed+=(s,e)=>{closed=true;Disconnect();screen.Source=null;pixelViewer=null;};
            DarkCaption(this);
            Loaded+=async(s,e)=>{await Run();};
            ShowNotice("Connecting to Pixel…",false);
        }
        Button MakeButton(string label){
            return new Button{Content=label,Style=(Style)window.FindResource(typeof(Button)),
                Margin=new Thickness(3),Padding=new Thickness(3,7,3,7),MinHeight=38};
        }
        void ShowNotice(string text,bool actions){
            ready=false;screen.Source=null;
            notice.Visibility=Visibility.Visible;message.Text=text;
            retry.Visibility=alternate.Visibility=actions?Visibility.Visible:Visibility.Collapsed;
        }
        void Gesture(Point a,Point b,int ms){
            if(!ready||screen.ActualHeight<1||screen.ActualWidth<1)return;
            Func<double,double,int> scale=(v,max)=>(int)Math.Round(Math.Max(0,Math.Min(1,v/max))*10000);
            Queue(String.Join(" ","gesture",scale(a.X,screen.ActualWidth),scale(a.Y,screen.ActualHeight),
                scale(b.X,screen.ActualWidth),scale(b.Y,screen.ActualHeight),ms));
        }
        void Queue(string command){
            if(!ready&&command!="wake")return;
            if(command=="wake")failures=0;
            if(pending==null)pending=command;
        }
        void Disconnect(){
            var p=channel;channel=null;pending=null;
            if(p==null)return;
            try{if(!p.HasExited)p.Kill();}catch(InvalidOperationException){}
            p.Dispose();
        }
        async Task<string> Exchange(string command){
            var p=channel;
            await p.StandardInput.WriteAsync(command+"\n");
            await p.StandardInput.FlushAsync();
            var line=p.StandardOutput.ReadLineAsync();
            if(await Task.WhenAny(line,Task.Delay(9000))!=line)throw new TimeoutException();
            var result=await line;
            if(result==null||result.StartsWith("{"))throw new IOException();
            return result;
        }
        static BitmapImage Decode(string encoded){
            if(encoded.Length>2400000)throw new InvalidDataException();
            using(var input=new MemoryStream(Convert.FromBase64String(encoded))){
                var bitmap=new BitmapImage();
                bitmap.BeginInit();bitmap.CacheOption=BitmapCacheOption.OnLoad;
                bitmap.StreamSource=input;bitmap.EndInit();bitmap.Freeze();
                return bitmap;
            }
        }
        async Task Run(){
            while(!closed){
                if(WindowState==WindowState.Minimized||failures>=3){await Task.Delay(350);continue;}
                try{
                    if(channel==null){
                        var info=await Task.Run(()=>ManagerSsh("pixel-control",true));
                        if(closed)return;
                        channel=Process.Start(info);channel.BeginErrorReadLine();
                        pending="wake";
                    }
                    if(pending!=null){
                        var cmd=pending;pending=null;
                        if(await Exchange(cmd)!="ok")throw new IOException();
                        await Task.Delay(cmd=="wake"?400:100);
                    }
                    if(closed)return;
                    var frame=await Exchange("frame");
                    if(closed)return;
                    if(frame=="unavailable"){
                        ShowNotice("Screen unavailable. Wake or unlock the Pixel, or leave the protected screen.",true);
                        await Task.Delay(1200);continue;
                    }
                    var bitmap=await Task.Run(()=>Decode(frame));
                    if(closed)return;
                    if(!ready)Activity("Pixel Control connected over Wi-Fi.");
                    failures=0;screen.Source=bitmap;ready=true;notice.Visibility=Visibility.Collapsed;
                    for(int i=0;i<8&&pending==null&&!closed;i++)await Task.Delay(50);
                }catch(Exception){
                    Disconnect();
                    if(closed)return;
                    failures++;
                    ShowNotice(failures<3?"Reconnecting to Pixel…":"Check Wi-Fi and enable Switkobo Pixel Control in Accessibility on the Pixel.",failures>=3);
                }
                if(channel==null&&!closed)await Task.Delay(1200);
            }
        }
    }
}
