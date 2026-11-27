using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace T3Lab.AutoCAD.Core
{
    /// <summary>
    /// The bridge methods (apps/core/src/tools/autocad.ts calls them), on top of IDrawingHost.
    /// Filtering, paging, text search and counting live here so they are tested without AutoCAD.
    /// </summary>
    public static class Dispatcher
    {
        public const int MaxLimit = 500;

        static string? S(Dictionary<string, object?> p, string key) => p.TryGetValue(key, out object? v) && v is string s && s.Length > 0 ? s : null;
        static bool B(Dictionary<string, object?> p, string key) => p.TryGetValue(key, out object? v) && v is bool b && b;
        static int I(Dictionary<string, object?> p, string key, int dflt) => p.TryGetValue(key, out object? v) && v is long l ? (int)Math.Max(0, Math.Min(l, int.MaxValue)) : dflt;

        static Dictionary<string, object?> Page(IEnumerable<Dictionary<string, object?>> all, Dictionary<string, object?> p)
        {
            int offset = I(p, "offset", 0);
            int limit = Math.Max(1, Math.Min(I(p, "limit", 100), MaxLimit));
            var list = all.ToList();
            return new Dictionary<string, object?> { ["total"] = (long)list.Count, ["items"] = list.Skip(offset).Take(limit).Cast<object?>().ToList() };
        }

        static Dictionary<string, object?> Items(IEnumerable<Dictionary<string, object?>> all) => new Dictionary<string, object?> { ["items"] = all.Cast<object?>().ToList() };

        /// <summary>A block name pattern with * and ? (case ignored).</summary>
        public static bool NameMatches(string name, string? pattern)
        {
            if (pattern == null) return true;
            string re = "^" + Regex.Escape(pattern).Replace("\\*", ".*").Replace("\\?", ".") + "$";
            return Regex.IsMatch(name, re, RegexOptions.IgnoreCase);
        }

        public static object? Dispatch(IDrawingHost host, string method, Dictionary<string, object?> p, Func<long> nowMs)
        {
            host.Select(S(p, "document"));
            switch (method)
            {
                case "document.info":
                    return host.DocumentInfo();
                case "layers.list":
                    return Items(host.Layers());
                case "blocks.list":
                    return Items(host.Blocks(B(p, "withAttributes")));
                case "attributes.query":
                {
                    string? block = S(p, "block");
                    var refs = host.AttributeReferences(block, S(p, "layout")).Where(r => NameMatches(r.TryGetValue("block", out object? b) ? b as string ?? "" : "", block));
                    return Page(refs, p);
                }
                case "text.search":
                {
                    string query = S(p, "query") ?? throw new InvalidOperationException("query is required");
                    var match = TextMatcher(query, B(p, "regex"), B(p, "matchCase"));
                    return Page(host.Texts(S(p, "layout")).Where(t => match(t.TryGetValue("text", out object? x) ? x as string ?? "" : "")), p);
                }
                case "layouts.list":
                    return Items(host.Layouts());
                case "xrefs.list":
                    return Items(host.Xrefs());
                case "entities.count":
                {
                    string by = S(p, "by") ?? "type";
                    var counts = new SortedDictionary<string, long>(StringComparer.OrdinalIgnoreCase);
                    long total = 0;
                    foreach (var e in host.Entities(S(p, "layout")))
                    {
                        string key = by == "layer" ? e.Layer : by == "layout" ? e.Layout : e.Type;
                        counts[key] = counts.TryGetValue(key, out long n) ? n + 1 : 1;
                        total++;
                    }
                    var items = counts.OrderByDescending(kv => kv.Value).Select(kv => new Dictionary<string, object?> { [by] = kv.Key, ["count"] = kv.Value });
                    return new Dictionary<string, object?> { ["total"] = total, ["items"] = items.Cast<object?>().ToList() };
                }
                case "changes.preview":
                    return Changes.Preview(host, p);
                case "changes.apply":
                    return Changes.Apply(host, p, nowMs());
                default:
                    throw new InvalidOperationException("Unknown method " + method + ". Update the T3Lab AutoCAD plug-in.");
            }
        }

        public static Func<string, bool> TextMatcher(string query, bool regex, bool matchCase)
        {
            if (regex)
            {
                Regex re;
                try
                {
                    re = new Regex(query, (matchCase ? RegexOptions.None : RegexOptions.IgnoreCase) | RegexOptions.CultureInvariant, TimeSpan.FromSeconds(2));
                }
                catch (ArgumentException ex)
                {
                    throw new InvalidOperationException("Not a valid regular expression: " + ex.Message);
                }
                return s => re.IsMatch(s);
            }
            var cmp = matchCase ? StringComparison.Ordinal : StringComparison.OrdinalIgnoreCase;
            return s => s.IndexOf(query, cmp) >= 0;
        }

        /// <summary>MTEXT contents without formatting codes (\P paragraph, \f font, {…} groups, %%c and friends).</summary>
        public static string PlainMText(string contents)
        {
            string s = contents.Replace("\\P", "\n").Replace("\\~", " ");
            s = Regex.Replace(s, @"\\[ACcFfHhQqTtWwp][^;]*;", "");
            s = Regex.Replace(s, @"\\[LlOoKk]", "");
            s = Regex.Replace(s, @"\\S([^;]*)[\^#/]([^;]*);", "$1/$2");
            s = s.Replace("{", "").Replace("}", "").Replace("\\\\", "\\");
            s = Regex.Replace(s, "%%[cC]", "Ø").Replace("%%d", "°").Replace("%%D", "°").Replace("%%p", "±").Replace("%%P", "±");
            return s;
        }
    }
}
