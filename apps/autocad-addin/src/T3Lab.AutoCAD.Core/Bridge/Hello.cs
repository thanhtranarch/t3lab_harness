using System.Collections.Generic;

namespace T3Lab.AutoCAD.Core.Bridge
{
    /// <summary>One drawing open in AutoCAD, as the plug-in reports it.</summary>
    public sealed class DrawingInfo
    {
        public string Title = "";
        /// <summary>Empty for a drawing that was never saved.</summary>
        public string Path = "";
        public bool ReadOnly;
        public bool Active;

        public Dictionary<string, object?> ToJson() => new Dictionary<string, object?> { ["title"] = Title, ["path"] = Path, ["readOnly"] = ReadOnly, ["active"] = Active };
    }

    /// <summary>The messages the plug-in sends by itself: hello on connect and the drawing list when it changes.</summary>
    public static class Hello
    {
        /// <summary>Same version as the app (scripts/bump-version.mjs writes it).</summary>
        public const string AddinVersion = "0.1.0";

        /// <summary>AutoCAD release year from the product version (Application.Version): R24.3 is 2024, R25.0 2025, R25.1 2026, R26.0 2027.</summary>
        public static string YearOf(int major, int minor)
        {
            if (major == 24 && minor >= 3) return "2024";
            if (major == 25 && minor == 0) return "2025";
            if (major == 25 && minor >= 1) return "2026";
            if (major == 26) return "2027";
            return major + "." + minor;
        }

        public static Dictionary<string, object?> Message(string year, long pid, IList<DrawingInfo> drawings)
        {
            object? active = null;
            var list = new List<object?>();
            foreach (var d in drawings)
            {
                list.Add(d.ToJson());
                if (d.Active) active = new Dictionary<string, object?> { ["title"] = d.Title, ["path"] = d.Path };
            }
            return new Dictionary<string, object?>
            {
                ["type"] = "hello",
                ["app"] = "AutoCAD",
                ["version"] = year,
                ["pid"] = pid,
                ["addinVersion"] = AddinVersion,
                ["document"] = active,
                ["documents"] = list,
            };
        }

        public static Dictionary<string, object?> Documents(IList<DrawingInfo> drawings)
        {
            var list = new List<object?>();
            foreach (var d in drawings) list.Add(d.ToJson());
            return new Dictionary<string, object?> { ["type"] = "documents", ["documents"] = list };
        }

        public static Dictionary<string, object?> Reply(long id, object? result) => new Dictionary<string, object?> { ["id"] = id, ["result"] = result };

        public static Dictionary<string, object?> Error(long id, string message) => new Dictionary<string, object?> { ["id"] = id, ["error"] = new Dictionary<string, object?> { ["message"] = message } };
    }
}
