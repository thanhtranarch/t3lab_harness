using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;

namespace T3Lab.AutoCAD.Core
{
    /// <summary>
    /// Staged changes (docs/architecture.md 5.8), the same pattern as the Revit add-in:
    /// - changes.preview: a dry run inside a transaction that is aborted, one row per operation
    ///   with the value before and after, or why it was refused. Nothing in the drawing changes.
    /// - changes.apply: the rows the user kept, in one transaction and one undo group named by the
    ///   label; a row whose value is no longer its `expected` (the dry run's before) is skipped as
    ///   a conflict. A request that arrives after `notAfter` is refused, so a busy AutoCAD never
    ///   changes the drawing later behind the user's back.
    /// </summary>
    public static class Changes
    {
        public const int MaxOps = 500;
        static readonly Regex Handle = new Regex("^[0-9A-Fa-f]{1,16}$");
        /// <summary>AutoCAD symbol names: up to 255 characters, none of these.</summary>
        static readonly Regex BadName = new Regex("[<>/\\\\\":;?*|,=`]");

        static string Str(Dictionary<string, object?> op, string key)
        {
            if (op.TryGetValue(key, out object? v) && v is string s) return s;
            throw new ChangeRefused("Missing " + key + ".");
        }

        /// <summary>Checks the operation's shape and finds what it changes.</summary>
        static ChangeTarget Resolve(IChangeScope scope, Dictionary<string, object?> op, out Action apply, out string after)
        {
            string kind = op.TryGetValue("kind", out object? k) && k is string ks ? ks : "";
            if (kind == "setAttribute")
            {
                string handle = Str(op, "handle").ToUpperInvariant();
                if (!Handle.IsMatch(handle)) throw new ChangeRefused("\"" + handle + "\" is not a handle.");
                string tag = Str(op, "tag").Trim().ToUpperInvariant();
                if (tag.Length == 0) throw new ChangeRefused("Missing tag.");
                string value = Str(op, "value");
                var t = scope.Attribute(handle, tag);
                apply = () => scope.SetAttribute(handle, tag, value);
                after = value;
                return t;
            }
            if (kind == "renameLayer")
            {
                string name = Str(op, "name");
                string newName = Str(op, "newName").Trim();
                if (newName.Length == 0 || newName.Length > 255 || BadName.IsMatch(newName)) throw new ChangeRefused("\"" + newName + "\" is not a valid layer name.");
                var t = scope.Layer(name, newName);
                apply = () => scope.RenameLayer(name, newName);
                after = newName;
                return t;
            }
            throw new ChangeRefused("Unknown change kind \"" + kind + "\".");
        }

        static List<Dictionary<string, object?>> Ops(Dictionary<string, object?> p)
        {
            var list = new List<Dictionary<string, object?>>();
            if (p.TryGetValue("ops", out object? o) && o is List<object?> items)
            {
                foreach (object? i in items) list.Add(i as Dictionary<string, object?> ?? new Dictionary<string, object?>());
            }
            if (list.Count == 0) throw new InvalidOperationException("No changes given.");
            if (list.Count > MaxOps) throw new InvalidOperationException("At most " + MaxOps + " changes per request.");
            return list;
        }

        public static Dictionary<string, object?> Preview(IDrawingHost host, Dictionary<string, object?> p)
        {
            if (host.ReadOnly) throw new InvalidOperationException("\"" + host.Title + "\" is open read-only. Nothing was changed.");
            var ops = Ops(p);
            var rows = host.InTransaction(false, null, scope =>
            {
                var result = new List<object?>();
                for (int i = 0; i < ops.Count; i++)
                {
                    try
                    {
                        var t = Resolve(scope, ops[i], out Action apply, out string after);
                        apply(); // inside the transaction that is aborted afterwards
                        result.Add(new Dictionary<string, object?>
                        {
                            ["index"] = (long)i, ["ok"] = true, ["target"] = t.Target, ["objectType"] = t.ObjectType, ["objectName"] = t.ObjectName,
                            ["field"] = t.Field, ["before"] = t.Before, ["after"] = after, ["warnings"] = new List<object?>(t.Warnings),
                        });
                    }
                    catch (Exception ex)
                    {
                        result.Add(new Dictionary<string, object?> { ["index"] = (long)i, ["ok"] = false, ["error"] = ex.Message });
                    }
                }
                return result;
            });
            return new Dictionary<string, object?> { ["document"] = new Dictionary<string, object?> { ["title"] = host.Title, ["path"] = host.Path }, ["rows"] = rows };
        }

        public static Dictionary<string, object?> Apply(IDrawingHost host, Dictionary<string, object?> p, long nowMs)
        {
            if (p.TryGetValue("notAfter", out object? na) && na is long notAfter && nowMs > notAfter)
                throw new InvalidOperationException("The request came too late (AutoCAD was busy). Nothing was changed; press Apply again.");
            if (host.ReadOnly) throw new InvalidOperationException("\"" + host.Title + "\" is open read-only. Nothing was changed.");
            var ops = Ops(p);
            string label = p.TryGetValue("label", out object? l) && l is string ls && ls.Length > 0 ? ls : "T3Lab changes";
            var rows = host.InTransaction(true, label, scope =>
            {
                var result = new List<object?>();
                for (int i = 0; i < ops.Count; i++)
                {
                    try
                    {
                        var t = Resolve(scope, ops[i], out Action apply, out string after);
                        if (ops[i].TryGetValue("expected", out object? exp) && exp is string expected && t.Before != expected)
                        {
                            result.Add(new Dictionary<string, object?> { ["index"] = (long)i, ["status"] = "conflict" });
                            continue;
                        }
                        apply();
                        result.Add(new Dictionary<string, object?> { ["index"] = (long)i, ["status"] = "applied", ["after"] = after });
                    }
                    catch (Exception ex)
                    {
                        result.Add(new Dictionary<string, object?> { ["index"] = (long)i, ["status"] = "failed", ["message"] = ex.Message });
                    }
                }
                return result;
            });
            return new Dictionary<string, object?> { ["rows"] = rows, ["undoName"] = label };
        }
    }
}
