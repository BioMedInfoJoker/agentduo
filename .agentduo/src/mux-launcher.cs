using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading.Tasks;

internal static class MuxLauncher
{
    private static int Main(string[] args)
    {
        try
        {
            string launcher = Assembly.GetExecutingAssembly().Location;
            string script = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(launcher), "..",
                "src", "codex-mux.mjs"));
            var arguments = new StringBuilder(Quote(script));
            foreach (string arg in args)
                arguments.Append(' ').Append(Quote(arg));

            var start = new ProcessStartInfo("node.exe", arguments.ToString())
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            start.EnvironmentVariables["AGENTDUO_MUX_LAUNCHER"] = launcher;
            using (Process child = Process.Start(start))
            {
                // .NET Framework loses inherited handles with CreateNoWindow on Windows.
                // Relay raw bytes so both JSON-RPC and plain CLI output keep their encoding.
                Stream input = child.StandardInput.BaseStream;
                Task.Run(() => ForwardInput(input));
                Task output = child.StandardOutput.BaseStream.CopyToAsync(Console.OpenStandardOutput());
                Task errors = child.StandardError.BaseStream.CopyToAsync(Console.OpenStandardError());
                child.WaitForExit();
                Task.WaitAll(output, errors);
                return child.ExitCode;
            }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("AgentDuo launcher: " + error.Message);
            return 1;
        }
    }

    private static void ForwardInput(Stream destination)
    {
        using (destination)
        {
            try
            {
                Stream source = Console.OpenStandardInput();
                var buffer = new byte[8192];
                int length;
                while ((length = source.Read(buffer, 0, buffer.Length)) != 0)
                {
                    destination.Write(buffer, 0, length);
                    destination.Flush();
                }
            }
            catch (IOException)
            {
                // The child can close stdin before its caller does.
            }
        }
    }

    private static string Quote(string argument)
    {
        var quoted = new StringBuilder("\"");
        int slashes = 0;
        foreach (char character in argument)
        {
            if (character == '\\')
            {
                slashes++;
                continue;
            }
            quoted.Append('\\', character == '"' ? slashes * 2 + 1 : slashes);
            quoted.Append(character);
            slashes = 0;
        }
        return quoted.Append('\\', slashes * 2).Append('"').ToString();
    }
}
