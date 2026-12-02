using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal sealed class Igromater : Form
{
    private readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    private readonly string session;
    private readonly Label state = new Label();
    private readonly Label activity = new Label();
    private readonly Label stats = new Label();
    private readonly Timer timer = new Timer();
    private readonly JavaScriptSerializer json = new JavaScriptSerializer();
    private Process worker;
    private long commandId = DateTime.UtcNow.Ticks;
    private bool closing;
    private bool canClose;

    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Igromater());
    }

    public Igromater()
    {
        string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Igromater");
        session = Path.Combine(home, "sessions", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(session);
        Directory.CreateDirectory(Path.Combine(root, "logs"));
        Text = "Игроматер · StalkerBot";
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(625, 321);
        MinimumSize = new Size(640, 360);
        Font = new Font("Segoe UI", 10);
        BackColor = Color.FromArgb(244, 247, 244);
        ForeColor = Color.FromArgb(26, 39, 29);

        var title = new Label { Text = "Игроматер", AutoSize = true, Font = new Font("Segoe UI", 23, FontStyle.Bold), Location = new Point(18, 16) };
        activity.Font = new Font("Segoe UI", 11, FontStyle.Bold);
        activity.TextAlign = ContentAlignment.MiddleLeft;
        activity.Padding = new Padding(10, 0, 0, 0);
        activity.SetBounds(22, 70, 580, 32);
        ShowActivity("opening");
        state.Text = "Подключаюсь к Chrome…";
        state.SetBounds(22, 111, 580, 54);
        stats.SetBounds(22, 166, 580, 23);
        var actions = new FlowLayoutPanel { AutoSize = true, Location = new Point(17, 198), WrapContents = false };
        actions.Controls.Add(MakeButton("Играть / продолжить", () => Send("start"), 168));
        actions.Controls.Add(MakeButton("Пауза", () => Send("pause"), 79));
        actions.Controls.Add(MakeButton("Стоп после аномалии", () => Send("finishAnomaly"), 168));
        actions.Controls.Add(MakeButton("Показать игру", ShowGame, 116));
        var files = new FlowLayoutPanel { AutoSize = true, Location = new Point(17, 252), WrapContents = false };
        files.Controls.Add(MakeButton("Последняя остановка", OpenLastStop, 168));
        files.Controls.Add(MakeButton("Папка журналов", () => Open(Path.Combine(root, "logs")), 145));
        files.Controls.Add(MakeButton("Правила", () => Process.Start("notepad.exe", Quote(Path.Combine(root, "rules.json"))), 100));
        files.Controls.Add(MakeButton("Расширение Chrome", () => OpenChrome("chrome://extensions/"), 152));
        Controls.AddRange(new Control[] { title, activity, state, stats, actions, files });

        timer.Interval = 250;
        timer.Tick += (_, __) => RefreshState();
        Shown += (_, __) => LaunchWorker();
        FormClosing += CloseWorker;
    }

    private Button MakeButton(string text, Action action, int width)
    {
        var button = new Button { Text = text, Width = width, Height = 37, BackColor = Color.White, UseVisualStyleBackColor = false };
        button.Click += (_, __) => {
            try { action(); }
            catch (Exception error) { state.Text = error.Message; }
        };
        return button;
    }

    private static string Quote(string value) { return "\"" + value + "\""; }

    private static void OpenChrome(string url)
    {
        Process.Start(new ProcessStartInfo("chrome.exe", Quote(url)) { UseShellExecute = true });
    }

    private void ShowGame()
    {
        string statusFile = Path.Combine(session, "status.json");
        var data = File.Exists(statusFile) ? json.Deserialize<Dictionary<string, object>>(ReadStatus(statusFile)) : null;
        if (data == null || Get(data, "mode") == "chrome") OpenChrome("https://stalkerbot.ru/miniapp/#/game");
        else Send("show");
    }

    private void LaunchWorker()
    {
        string node = Path.Combine(root, "runtime", "node.exe");
        try
        {
            File.WriteAllText(Path.Combine(session, "heartbeat"), "ready");
            var start = new ProcessStartInfo(node, Quote(Path.Combine(root, "main.cjs")) + " " + Quote(session));
            start.WorkingDirectory = root;
            start.UseShellExecute = false;
            start.CreateNoWindow = true;
            start.RedirectStandardError = true;
            worker = Process.Start(start);
            worker.ErrorDataReceived += (_, e) => {
                if (e.Data != null) File.AppendAllText(Path.Combine(session, "error.txt"), e.Data + Environment.NewLine);
            };
            worker.BeginErrorReadLine();
            timer.Start();
        }
        catch (Exception error)
        {
            ShowActivity("closed");
            state.Text = "Не удалось запустить приложение. " + error.Message;
        }
    }

    private void Send(string action)
    {
        if (worker == null || worker.HasExited) throw new InvalidOperationException("Окно или процесс игры закрыты. Запустите Игроматер снова.");
        string name = Path.Combine(session, "cmd-" + (++commandId).ToString("D19") + ".json");
        File.WriteAllText(name + ".tmp", json.Serialize(new { action }), new UTF8Encoding(false));
        File.Move(name + ".tmp", name);
    }

    private void RefreshState()
    {
        try
        {
            File.SetLastWriteTimeUtc(Path.Combine(session, "heartbeat"), DateTime.UtcNow);
            string status = Path.Combine(session, "status.json");
            var data = File.Exists(status) ? json.Deserialize<Dictionary<string, object>>(ReadStatus(status)) : null;
            string mode = data == null ? "opening" : Get(data, "mode");
            if (worker != null && worker.HasExited)
            {
                timer.Stop();
                ShowActivity("closed");
                state.Text = mode == "closed" ? Get(data, "message") : "Игровой процесс завершился. Запустите Игроматер снова.";
                return;
            }
            if (data != null)
            {
                ShowActivity(mode);
                state.Text = Get(data, "message");
                stats.Text = "Здоровье " + Get(data, "hp") + "   ·   Сытость " + Get(data, "satiety") + "   ·   Садок " + Get(data, "fish") + "   ·   Сигнал " + Get(data, "signal");
            }
        }
        catch (IOException) { }
        catch (ArgumentException) { }
    }

    private void ShowActivity(string mode)
    {
        switch (mode)
        {
            case "running": SetActivity("Играет", 221, 241, 225); break;
            case "waiting": SetActivity("Играет · ждёт событие", 221, 241, 225); break;
            case "paused": SetActivity("Пауза", 255, 236, 191); break;
            case "ready": SetActivity("Готов к запуску", 222, 235, 247); break;
            case "chrome": SetActivity("Ждёт подключения Chrome", 255, 236, 191); break;
            case "closed": SetActivity("Остановлен", 249, 221, 219); break;
            default: SetActivity("Запускается", 230, 234, 232); break;
        }
    }

    private void SetActivity(string label, int red, int green, int blue)
    {
        activity.Text = "●  " + label;
        activity.BackColor = Color.FromArgb(red, green, blue);
    }

    private static string ReadStatus(string status)
    {
        using (var file = new FileStream(status, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        using (var reader = new StreamReader(file, Encoding.UTF8)) return reader.ReadToEnd();
    }

    private static string Get(Dictionary<string, object> data, string key)
    {
        object value;
        return data.TryGetValue(key, out value) && value != null ? value.ToString() : "—";
    }

    private static void Open(string file) { Process.Start(new ProcessStartInfo(file) { UseShellExecute = true }); }

    private void OpenLastStop()
    {
        string file = Path.Combine(root, "logs", "Последняя остановка.md");
        if (!File.Exists(file)) { MessageBox.Show(this, "Остановок пока не было.", Text); return; }
        Process.Start("notepad.exe", Quote(file));
    }

    private async void CloseWorker(object sender, FormClosingEventArgs args)
    {
        if (canClose || worker == null || worker.HasExited) return;
        args.Cancel = true;
        if (closing) return;
        closing = true;
        try { Send("quit"); }
        catch (InvalidOperationException) { }
        for (int attempt = 0; attempt < 40 && !worker.HasExited; attempt++) await Task.Delay(100);
        timer.Stop();
        canClose = true;
        Close();
    }
}
