using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

internal static class ZeroMailLauncher
{
    private const string AppUrl = "http://127.0.0.1:4319/";
    private const string HealthUrl = "http://127.0.0.1:4319/api/health";
    private const int MaxLogBytes = 65536;
    private static readonly string RootDir = Directory.GetParent(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location)).FullName;
    private static readonly string LogDir = ResolveLogDir();
    private static readonly string LogPath = Path.Combine(LogDir, "launcher.log");
    private static readonly string IdentityPath = Path.Combine(RootDir, "server.process");
    private static readonly object LogLock = new object();

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--stop") {
            try {
                StopRecordedServer();
                return 0;
            } catch (Exception error) {
                ShowError(error.Message);
                return 1;
            }
        }
        if (args.Length != 0) {
            ShowError("Usage : ZeroMailLauncher.exe [--stop]");
            return 2;
        }

        Process startedServer = null;
        try {
            using (Mutex mutex = new Mutex(false, @"Local\zero-mail-launcher")) {
                bool owner = mutex.WaitOne(0);
                try {
                    if (!owner && !WaitUntilHealthy(null)) {
                        throw new InvalidOperationException("Une autre instance de zero-mail ne répond pas.");
                    }
                    if (owner && !IsHealthy()) {
                        if (IsPortOpen()) {
                            if (!WaitUntilHealthy(null, 12)) {
                                throw new InvalidOperationException("Le port 4319 est déjà utilisé par une instance zero-mail qui ne répond pas ou par un autre processus. Arrêtez ce processus puis relancez zero-mail ; aucun processus n’a été arrêté automatiquement.");
                            }
                        } else {
                            startedServer = StartServer();
                            RecordServer(startedServer);
                            if (!WaitUntilHealthy(startedServer)) {
                                throw new InvalidOperationException("Le serveur local n’a pas démarré. Consultez " + LogPath + ".");
                            }
                        }
                    }
                    OpenBrowser();
                    return 0;
                } finally {
                    if (owner) mutex.ReleaseMutex();
                }
            }
        } catch (Exception error) {
            if (startedServer != null) StopProcess(startedServer);
            Log(error.Message);
            ShowError(error.Message);
            return 1;
        }
    }

    private static bool IsHealthy()
    {
        try {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(HealthUrl);
            request.Method = "GET";
            request.Timeout = 1000;
            request.ReadWriteTimeout = 1000;
            request.Proxy = null;
            using (HttpWebResponse response = (HttpWebResponse)request.GetResponse()) {
                if (response.StatusCode != HttpStatusCode.OK) return false;
                using (StreamReader reader = new StreamReader(response.GetResponseStream())) {
                    char[] buffer = new char[4096];
                    int count = reader.Read(buffer, 0, buffer.Length);
                    string body = new string(buffer, 0, count);
                    return Regex.IsMatch(body, "\"status\"\\s*:\\s*\"ok\"")
                        && Regex.IsMatch(body, "\"schemaVersion\"\\s*:\\s*[0-9]+");
                }
            }
        } catch (WebException) {
            return false;
        } catch (ProtocolViolationException) {
            return false;
        } catch (IOException) {
            return false;
        }
    }

    private static bool IsPortOpen()
    {
        try {
            using (TcpClient client = new TcpClient()) {
                IAsyncResult attempt = client.BeginConnect("127.0.0.1", 4319, null, null);
                try {
                    if (!attempt.AsyncWaitHandle.WaitOne(1000)) return false;
                    client.EndConnect(attempt);
                    return client.Connected;
                } finally {
                    attempt.AsyncWaitHandle.Close();
                }
            }
        } catch (SocketException) {
            return false;
        } catch (ObjectDisposedException) {
            return false;
        }
    }

    private static bool WaitUntilHealthy(Process server, int attempts = 60)
    {
        for (int attempt = 0; attempt < attempts; attempt++) {
            if (IsHealthy()) return true;
            if (server != null && server.HasExited) return false;
            Thread.Sleep(250);
        }
        return false;
    }

    private static Process StartServer()
    {
        string node = FindNode();
        string script = Path.Combine(RootDir, "scripts", "serve.mjs");
        if (!File.Exists(script)) throw new FileNotFoundException("Serveur zero-mail introuvable.", script);
        ProcessStartInfo start = new ProcessStartInfo {
            FileName = node,
            Arguments = "\"" + script + "\"",
            WorkingDirectory = RootDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        Process server = Process.Start(start);
        if (server == null) throw new InvalidOperationException("Impossible de démarrer Node.js.");
        server.OutputDataReceived += delegate(object sender, DataReceivedEventArgs data) {
            if (data.Data != null) Log(data.Data);
        };
        server.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs data) {
            if (data.Data != null) Log(data.Data);
        };
        server.BeginOutputReadLine();
        server.BeginErrorReadLine();
        return server;
    }

    private static string FindNode()
    {
        string path = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string directory in path.Split(Path.PathSeparator)) {
            string candidate = Path.Combine(directory.Trim().Trim('"'), "node.exe");
            if (File.Exists(candidate)) return candidate;
        }
        string[] roots = {
            Environment.GetEnvironmentVariable("ProgramFiles"),
            Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
            Environment.GetEnvironmentVariable("LOCALAPPDATA")
        };
        foreach (string root in roots) {
            if (string.IsNullOrEmpty(root)) continue;
            string[] candidates = {
                Path.Combine(root, "nodejs", "node.exe"),
                Path.Combine(root, "Programs", "nodejs", "node.exe")
            };
            foreach (string candidate in candidates) {
                if (File.Exists(candidate)) return candidate;
            }
        }
        throw new FileNotFoundException("Node.js >= 22.23.3 est requis. Réinstallez zero-mail avec son bootstrap PowerShell.");
    }

    private static void OpenBrowser()
    {
        Process.Start(new ProcessStartInfo {
            FileName = AppUrl,
            UseShellExecute = true
        });
    }

    private static void RecordServer(Process server)
    {
        File.WriteAllText(IdentityPath, server.Id + ":" + server.StartTime.Ticks);
    }

    private static void StopRecordedServer()
    {
        if (!File.Exists(IdentityPath)) return;
        string[] parts = File.ReadAllText(IdentityPath).Trim().Split(':');
        int pid;
        long startedTicks;
        if (parts.Length != 2 || !int.TryParse(parts[0], out pid) || !long.TryParse(parts[1], out startedTicks)) {
            throw new InvalidDataException("Identifiant du serveur local invalide.");
        }
        try {
            Process server = Process.GetProcessById(pid);
            if (server.StartTime.Ticks != startedTicks) {
                throw new InvalidOperationException("Le PID appartient à un autre processus ; aucun arrêt effectué.");
            }
            if (!string.Equals(server.ProcessName, "node", StringComparison.OrdinalIgnoreCase)) {
                throw new InvalidOperationException("Le processus enregistré n’est pas Node.js ; aucun arrêt effectué.");
            }
            StopProcess(server);
        } catch (ArgumentException) {
        } finally {
            File.Delete(IdentityPath);
        }
    }

    private static void StopProcess(Process server)
    {
        bool stopped = false;
        try {
            if (!server.HasExited) {
                server.Kill();
                if (!server.WaitForExit(5000)) {
                    throw new InvalidOperationException("Node.js ne s’est pas arrêté dans les cinq secondes.");
                }
            }
            stopped = true;
        } finally {
            if (stopped && File.Exists(IdentityPath)) File.Delete(IdentityPath);
            server.Dispose();
        }
    }

    private static string ResolveLogDir()
    {
        string localAppData = Environment.GetEnvironmentVariable("LOCALAPPDATA");
        if (string.IsNullOrEmpty(localAppData)) {
            string userProfile = Environment.GetEnvironmentVariable("USERPROFILE");
            if (!string.IsNullOrEmpty(userProfile)) {
                localAppData = Path.Combine(userProfile, "AppData", "Local");
            }
        }
        if (!string.IsNullOrEmpty(localAppData)) {
            return Path.Combine(localAppData, "zero-mail", "logs");
        }
        return Path.Combine(RootDir, "logs");
    }

    private static void Log(string message)
    {
        lock (LogLock) {
            Directory.CreateDirectory(LogDir);
            string line = DateTime.UtcNow.ToString("o") + " " + message + Environment.NewLine;
            if (File.Exists(LogPath) && new FileInfo(LogPath).Length + System.Text.Encoding.UTF8.GetByteCount(line) > MaxLogBytes) {
                File.Copy(LogPath, LogPath + ".1", true);
                File.WriteAllText(LogPath, "");
            }
            File.AppendAllText(LogPath, line);
        }
    }

    private static void ShowError(string message)
    {
        MessageBox.Show(message, "zero-mail", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }
}
