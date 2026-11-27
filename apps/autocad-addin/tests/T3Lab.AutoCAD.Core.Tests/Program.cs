using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using T3Lab.AutoCAD.Core;
using T3Lab.AutoCAD.Core.Bridge;

namespace T3Lab.AutoCAD.Core.Tests
{
    /// <summary>An in-memory drawing with the rules of the AutoCAD host (AcadHost.cs).</summary>
    sealed class FakeDrawing : IDrawingHost
    {
        public readonly Dictionary<string, (string Block, string Layout, Dictionary<string, string> Atts, bool LockedLayer)> Refs = new Dictionary<string, (string, string, Dictionary<string, string>, bool)>
        {
            ["2F1"] = ("TB-A1", "A-101", new Dictionary<string, string> { ["SHEET_NO"] = "A-101", ["TITLE"] = "GROUND FLOOR PLAN" }, false),
            ["3A0"] = ("TB-A1", "A-102", new Dictionary<string, string> { ["SHEET_NO"] = "A-102", ["TITLE"] = "first floor" }, false),
            ["3B0"] = ("TB-A1", "A-103", new Dictionary<string, string> { ["SHEET_NO"] = "A-103", ["TITLE"] = "roof" }, true),
        };
        public readonly List<string> LayerNames = new List<string> { "0", "Defpoints", "A-WALL", "A-DOOR", "XREF|A-GRID" };
        public readonly List<string> UndoGroups = new List<string>();
        public bool ReadOnly { get; set; }
        public string Title => "A-101.dwg";
        public string Path => "C:\\P\\A-101.dwg";
        public string? Selected;

        public void Select(string? document)
        {
            if (document != null && document != Path && document != Title) throw new InvalidOperationException("No open drawing " + document);
            Selected = document;
        }

        public Dictionary<string, object?> DocumentInfo() => new Dictionary<string, object?> { ["title"] = Title };
        public List<Dictionary<string, object?>> Layers() => LayerNames.Select(n => new Dictionary<string, object?> { ["name"] = n }).ToList();
        public List<Dictionary<string, object?>> Blocks(bool withAttributes) => new List<Dictionary<string, object?>> { new Dictionary<string, object?> { ["name"] = "TB-A1" } };
        public IEnumerable<Dictionary<string, object?>> AttributeReferences(string? blockPattern, string? layout) =>
            Refs.Where(r => layout == null || r.Value.Layout == layout).Select(r => new Dictionary<string, object?> { ["handle"] = r.Key, ["block"] = r.Value.Block, ["layout"] = r.Value.Layout, ["attributes"] = r.Value.Atts.ToDictionary(a => a.Key, a => (object?)a.Value) });
        public IEnumerable<Dictionary<string, object?>> Texts(string? layout)
        {
            yield return new Dictionary<string, object?> { ["handle"] = "4B2", ["kind"] = "MText", ["text"] = "FIRE RATED DOOR" };
            foreach (var r in Refs) foreach (var a in r.Value.Atts) yield return new Dictionary<string, object?> { ["handle"] = r.Key, ["kind"] = "Attribute", ["tag"] = a.Key, ["text"] = a.Value };
        }
        public List<Dictionary<string, object?>> Layouts() => new List<Dictionary<string, object?>>();
        public List<Dictionary<string, object?>> Xrefs() => new List<Dictionary<string, object?>>();
        public IEnumerable<(string Type, string Layer, string Layout)> Entities(string? layout)
        {
            yield return ("Line", "A-WALL", "Model");
            yield return ("Line", "A-WALL", "Model");
            yield return ("BlockReference", "TB", "A-101");
        }

        public T InTransaction<T>(bool commit, string? undoName, Func<IChangeScope, T> work)
        {
            var refs = Refs.ToDictionary(r => r.Key, r => (r.Value.Block, r.Value.Layout, new Dictionary<string, string>(r.Value.Atts), r.Value.LockedLayer));
            var layers = new List<string>(LayerNames);
            var scope = new Scope(refs, layers);
            T result = work(scope);
            if (commit)
            {
                Refs.Clear();
                foreach (var r in refs) Refs[r.Key] = r.Value;
                LayerNames.Clear();
                LayerNames.AddRange(layers);
                if (undoName != null) UndoGroups.Add(undoName);
            }
            return result;
        }

        sealed class Scope : IChangeScope
        {
            readonly Dictionary<string, (string Block, string Layout, Dictionary<string, string> Atts, bool LockedLayer)> refs;
            readonly List<string> layers;
            public Scope(Dictionary<string, (string, string, Dictionary<string, string>, bool)> refs, List<string> layers)
            {
                this.refs = refs;
                this.layers = layers;
            }
            public ChangeTarget Attribute(string handle, string tag)
            {
                if (!refs.TryGetValue(handle, out var r)) throw new ChangeRefused("No block reference with handle " + handle + ".");
                if (!r.Atts.TryGetValue(tag, out string? v)) throw new ChangeRefused(r.Block + " has no attribute " + tag + ".");
                if (r.LockedLayer) throw new ChangeRefused("The block reference is on a locked layer.");
                return new ChangeTarget { Target = handle, ObjectType = "Block reference", ObjectName = r.Block, Field = tag, Before = v };
            }
            public void SetAttribute(string handle, string tag, string value) => refs[handle].Atts[tag] = value;
            public ChangeTarget Layer(string name, string newName)
            {
                if (!layers.Contains(name)) throw new ChangeRefused("No layer " + name + ".");
                if (name == "0" || name == "Defpoints" || name.Contains("|")) throw new ChangeRefused("Layer " + name + " cannot be renamed.");
                if (layers.Contains(newName, StringComparer.OrdinalIgnoreCase)) throw new ChangeRefused("A layer named " + newName + " already exists.");
                return new ChangeTarget { Target = name, ObjectType = "Layer", ObjectName = name, Field = "Name", Before = name };
            }
            public void RenameLayer(string name, string newName) => layers[layers.IndexOf(name)] = newName;
        }
    }

    static class Program
    {
        static int failed;
        static int passed;

        static void Check(bool ok, string what)
        {
            if (ok) passed++;
            else
            {
                failed++;
                Console.Error.WriteLine("FAIL: " + what);
            }
        }

        static Dictionary<string, object?> Obj(string json) => (Dictionary<string, object?>)Json.Parse(json)!;
        static List<object?> Rows(object? r) => (List<object?>)((Dictionary<string, object?>)r!)["rows"]!;
        static Dictionary<string, object?> Row(object? r, int i) => (Dictionary<string, object?>)Rows(r)[i]!;

        static void Test(string name, Action body)
        {
            try
            {
                body();
            }
            catch (Exception ex)
            {
                failed++;
                Console.Error.WriteLine("FAIL: " + name + ": " + ex);
            }
        }

        static int Main()
        {
            Test("hello says AutoCAD, the year, the add-in version and every drawing", () =>
            {
                var h = Hello.Message("2026", 42, new List<DrawingInfo> { new DrawingInfo { Title = "A.dwg", Path = "C:\\A.dwg", Active = true }, new DrawingInfo { Title = "B.dwg", ReadOnly = true } });
                var j = Obj(Json.Write(h));
                Check((string?)j["type"] == "hello" && (string?)j["app"] == "AutoCAD" && (string?)j["version"] == "2026" && (long?)j["pid"] == 42, "hello fields");
                Check((string?)((Dictionary<string, object?>)j["document"]!)["title"] == "A.dwg", "active drawing");
                Check(((List<object?>)j["documents"]!).Count == 2, "documents list");
                Check(Hello.YearOf(24, 3) == "2024" && Hello.YearOf(25, 0) == "2025" && Hello.YearOf(25, 1) == "2026" && Hello.YearOf(26, 0) == "2027", "years from versions");
            });

            Test("pipe name and framing match the Core", () =>
            {
                Check(PipeClient.PipeName("Anna Nguyễn") == "t3lab-harness-bridge-anna_nguy_n", "pipe name: " + PipeClient.PipeName("Anna Nguyễn"));
                var frame = PipeClient.Frame(new Dictionary<string, object?> { ["id"] = 7L, ["method"] = "layers.list", ["params"] = new Dictionary<string, object?> { ["document"] = "A.dwg" } });
                Check(BitConverter.ToInt32(frame, 0) == frame.Length - 4, "length prefix");
                var seen = new List<(long, string, Dictionary<string, object?>)>();
                PipeClient.ReadLoop(new MemoryStream(frame.Concat(frame).ToArray()), (id, m, p) => seen.Add((id, m, p)), () => false);
                Check(seen.Count == 2 && seen[0].Item1 == 7 && seen[0].Item2 == "layers.list" && (string?)seen[0].Item3["document"] == "A.dwg", "read loop");
            });

            Test("reads: attribute filters, paging, text search, counts", () =>
            {
                var d = new FakeDrawing();
                var r = (Dictionary<string, object?>)Dispatcher.Dispatch(d, "attributes.query", Obj("{\"block\":\"tb-*\",\"offset\":1,\"limit\":1}"), () => 0)!;
                Check((long?)r["total"] == 3 && ((List<object?>)r["items"]!).Count == 1, "paged attribute query");
                var t = (Dictionary<string, object?>)Dispatcher.Dispatch(d, "text.search", Obj("{\"query\":\"^A-10[12]$\",\"regex\":true}"), () => 0)!;
                Check((long?)t["total"] == 2, "regex search");
                var t2 = (Dictionary<string, object?>)Dispatcher.Dispatch(d, "text.search", Obj("{\"query\":\"door\"}"), () => 0)!;
                Check((long?)t2["total"] == 1, "plain search ignores case");
                var c = (Dictionary<string, object?>)Dispatcher.Dispatch(d, "entities.count", Obj("{\"by\":\"layer\"}"), () => 0)!;
                Check((long?)c["total"] == 3 && (string?)((Dictionary<string, object?>)((List<object?>)c["items"]!)[0]!)["layer"] == "A-WALL", "counts by layer, most first");
                Check(Dispatcher.NameMatches("TB-A1", "tb-?1") && !Dispatcher.NameMatches("TB-A1", "TB"), "wildcards");
                Dispatcher.Dispatch(d, "layers.list", Obj("{\"document\":\"A-101.dwg\"}"), () => 0);
                Check(d.Selected == "A-101.dwg", "document selects the drawing");
                Expect(() => Dispatcher.Dispatch(d, "nope", Obj("{}"), () => 0), "Unknown method");
                Expect(() => Dispatcher.Dispatch(d, "text.search", Obj("{\"query\":\"(\",\"regex\":true}"), () => 0), "regular expression");
            });

            Test("MTEXT formatting is removed", () =>
            {
                Check(Dispatcher.PlainMText("{\\fArial|b1;FIRE}\\PRATED \\LDOOR\\l 60%%d") == "FIRE\nRATED DOOR 60°", "plain mtext: " + Dispatcher.PlainMText("{\\fArial|b1;FIRE}\\PRATED \\LDOOR\\l 60%%d"));
            });

            Test("dry run changes nothing and reports before and after", () =>
            {
                var d = new FakeDrawing();
                var r = Dispatcher.Dispatch(d, "changes.preview", Obj("{\"ops\":[{\"kind\":\"setAttribute\",\"handle\":\"3a0\",\"tag\":\"title\",\"value\":\"FIRST FLOOR\"},{\"kind\":\"renameLayer\",\"name\":\"0\",\"newName\":\"Z\"},{\"kind\":\"renameLayer\",\"name\":\"A-DOOR\",\"newName\":\"bad|name\"},{\"kind\":\"setAttribute\",\"handle\":\"3B0\",\"tag\":\"TITLE\",\"value\":\"x\"}]}"), () => 0);
                Check((bool?)Row(r, 0)["ok"] == true && (string?)Row(r, 0)["before"] == "first floor" && (string?)Row(r, 0)["after"] == "FIRST FLOOR", "row 0");
                Check((bool?)Row(r, 1)["ok"] == false && ((string)Row(r, 1)["error"]!).Contains("cannot be renamed"), "layer 0 refused");
                Check(((string)Row(r, 2)["error"]!).Contains("not a valid layer name"), "bad name refused");
                Check(((string)Row(r, 3)["error"]!).Contains("locked layer"), "locked layer refused");
                Check(d.Refs["3A0"].Atts["TITLE"] == "first floor" && d.UndoGroups.Count == 0, "nothing changed");
            });

            Test("apply: one undo group, conflicts skipped, late requests refused, read-only refused", () =>
            {
                var d = new FakeDrawing();
                var r = Dispatcher.Dispatch(d, "changes.apply", Obj("{\"label\":\"T3Lab: 3 changes\",\"notAfter\":1000,\"ops\":[{\"kind\":\"setAttribute\",\"handle\":\"3A0\",\"tag\":\"TITLE\",\"value\":\"FIRST FLOOR\",\"expected\":\"first floor\"},{\"kind\":\"setAttribute\",\"handle\":\"2F1\",\"tag\":\"TITLE\",\"value\":\"X\",\"expected\":\"changed meanwhile\"},{\"kind\":\"renameLayer\",\"name\":\"A-DOOR\",\"newName\":\"A-DOOR-NEW\",\"expected\":\"A-DOOR\"}]}"), () => 500);
                Check((string?)Row(r, 0)["status"] == "applied" && (string?)Row(r, 1)["status"] == "conflict" && (string?)Row(r, 2)["status"] == "applied", "statuses");
                Check(d.Refs["3A0"].Atts["TITLE"] == "FIRST FLOOR" && d.Refs["2F1"].Atts["TITLE"] == "GROUND FLOOR PLAN" && d.LayerNames.Contains("A-DOOR-NEW"), "drawing changed once");
                Check(d.UndoGroups.SequenceEqual(new[] { "T3Lab: 3 changes" }), "one undo group");
                Check((string?)((Dictionary<string, object?>)r!)["undoName"] == "T3Lab: 3 changes", "undo name");
                Expect(() => Dispatcher.Dispatch(d, "changes.apply", Obj("{\"notAfter\":1000,\"ops\":[{\"kind\":\"renameLayer\",\"name\":\"A-WALL\",\"newName\":\"W\"}]}"), () => 2000), "too late");
                Check(d.LayerNames.Contains("A-WALL"), "late request changed nothing");
                d.ReadOnly = true;
                Expect(() => Dispatcher.Dispatch(d, "changes.preview", Obj("{\"ops\":[{\"kind\":\"renameLayer\",\"name\":\"A-WALL\",\"newName\":\"W\"}]}"), () => 0), "read-only");
                Expect(() => Dispatcher.Dispatch(new FakeDrawing(), "changes.preview", Obj("{\"ops\":[]}"), () => 0), "No changes");
            });

            Test("JSON round trip keeps text, numbers and nesting", () =>
            {
                string s = Json.Write(new Dictionary<string, object?> { ["a"] = "x\"y\\z\n", ["n"] = 12L, ["d"] = 1.5, ["l"] = new List<object?> { true, null } });
                var back = Obj(s);
                Check((string?)back["a"] == "x\"y\\z\n" && (long?)back["n"] == 12 && (double?)back["d"] == 1.5 && ((List<object?>)back["l"]!).Count == 2, "round trip");
            });

            Console.WriteLine(passed + " checks passed, " + failed + " failed");
            return failed == 0 ? 0 : 1;
        }

        static void Expect(Action a, string message)
        {
            try
            {
                a();
                Check(false, "expected an error with \"" + message + "\"");
            }
            catch (Exception ex)
            {
                Check(ex.Message.Contains(message), "error \"" + ex.Message + "\" should contain \"" + message + "\"");
            }
        }
    }
}
