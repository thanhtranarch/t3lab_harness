using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using Autodesk.AutoCAD.ApplicationServices;
using Autodesk.AutoCAD.DatabaseServices;
using T3Lab.AutoCAD.Core;
using T3Lab.AutoCAD.Core.Bridge;
using AcApp = Autodesk.AutoCAD.ApplicationServices.Application;

namespace T3Lab.AutoCAD
{
    /// <summary>
    /// IDrawingHost with the AutoCAD .NET API. Main thread only (App drains the request queue
    /// there). Every call locks the document; reads use an open-close transaction, the staged
    /// changes a normal transaction that is aborted (dry run) or committed under one document
    /// lock named T3LAB_APPLY, which AutoCAD records as one undo group.
    /// </summary>
    public sealed class AcadHost : IDrawingHost
    {
        public const string UndoCommand = "T3LAB_APPLY";
        Document? doc;

        static string TitleOf(Document d) => System.IO.Path.GetFileName(d.Name);
        static string PathOf(Document d) => d.IsNamedDrawing ? d.Name : "";

        public static List<DrawingInfo> OpenDrawings()
        {
            var list = new List<DrawingInfo>();
            var active = AcApp.DocumentManager.MdiActiveDocument;
            foreach (Document d in AcApp.DocumentManager)
                list.Add(new DrawingInfo { Title = TitleOf(d), Path = PathOf(d), ReadOnly = d.IsReadOnly, Active = active != null && d == active });
            return list;
        }

        public void Select(string? document)
        {
            var dm = AcApp.DocumentManager;
            if (document == null)
            {
                doc = dm.MdiActiveDocument ?? throw new InvalidOperationException("No drawing is open in AutoCAD.");
                return;
            }
            string want = document.Replace('/', '\\');
            Document? byTitle = null;
            Document? byFile = null;
            foreach (Document d in dm)
            {
                if (PathOf(d).Length > 0 && string.Equals(PathOf(d), want, StringComparison.OrdinalIgnoreCase))
                {
                    doc = d;
                    return;
                }
                if (TitleOf(d) == document) byTitle ??= d;
                if (string.Equals(TitleOf(d), System.IO.Path.GetFileName(want), StringComparison.OrdinalIgnoreCase)) byFile ??= d;
            }
            doc = byTitle ?? byFile ?? throw new InvalidOperationException("No open drawing \"" + document + "\". Open it in AutoCAD, then try again.");
        }

        Document D => doc ?? throw new InvalidOperationException("No drawing selected.");
        Database Db => D.Database;
        public bool ReadOnly => D.IsReadOnly;
        public string Title => TitleOf(D);
        public string Path => PathOf(D);

        T Read<T>(Func<Transaction, T> work)
        {
            using (D.LockDocument())
            using (var tr = Db.TransactionManager.StartOpenCloseTransaction())
            {
                T r = work(tr);
                tr.Commit();
                return r;
            }
        }

        static string P(Autodesk.AutoCAD.Geometry.Point3d p) => p.X.ToString("0.###", CultureInfo.InvariantCulture) + "," + p.Y.ToString("0.###", CultureInfo.InvariantCulture);

        /// <summary>The model space and every layout block, with the layout's name.</summary>
        static IEnumerable<(BlockTableRecord Btr, string Layout)> Spaces(Transaction tr, Database db, string? onlyLayout)
        {
            var layouts = (DBDictionary)tr.GetObject(db.LayoutDictionaryId, OpenMode.ForRead);
            foreach (DBDictionaryEntry e in layouts)
            {
                var lay = (Layout)tr.GetObject(e.Value, OpenMode.ForRead);
                if (onlyLayout != null && !string.Equals(lay.LayoutName, onlyLayout, StringComparison.OrdinalIgnoreCase)) continue;
                yield return ((BlockTableRecord)tr.GetObject(lay.BlockTableRecordId, OpenMode.ForRead), lay.LayoutName);
            }
        }

        static string BlockName(Transaction tr, BlockReference br)
        {
            var id = br.IsDynamicBlock ? br.DynamicBlockTableRecord : br.BlockTableRecord;
            return ((BlockTableRecord)tr.GetObject(id, OpenMode.ForRead)).Name;
        }

        static string ClassName(ObjectId id)
        {
            string n = id.ObjectClass.Name;
            return n.StartsWith("AcDb", StringComparison.Ordinal) ? n.Substring(4) : n;
        }

        public Dictionary<string, object?> DocumentInfo() => Read(tr =>
        {
            var db = Db;
            int layers = 0, blocks = 0, xrefs = 0, layouts = 0;
            long entities = 0;
            foreach (ObjectId _ in (LayerTable)tr.GetObject(db.LayerTableId, OpenMode.ForRead)) layers++;
            foreach (ObjectId id in (BlockTable)tr.GetObject(db.BlockTableId, OpenMode.ForRead))
            {
                var b = (BlockTableRecord)tr.GetObject(id, OpenMode.ForRead);
                if (b.IsFromExternalReference) xrefs++;
                else if (!b.IsLayout && !b.IsAnonymous && !b.IsDependent) blocks++;
            }
            foreach (var (btr, _) in Spaces(tr, db, null))
            {
                layouts++;
                foreach (ObjectId _ in btr) entities++;
            }
            bool active = AcApp.DocumentManager.MdiActiveDocument == D;
            return new Dictionary<string, object?>
            {
                ["title"] = Title, ["path"] = Path, ["readOnly"] = ReadOnly, ["version"] = db.OriginalFileVersion.ToString(), ["units"] = db.Insunits.ToString(),
                ["layout"] = active ? LayoutManager.Current.CurrentLayout : null, ["extmin"] = P(db.Extmin), ["extmax"] = P(db.Extmax),
                ["layers"] = (long)layers, ["blocks"] = (long)blocks, ["layouts"] = (long)(layouts - 1), ["xrefs"] = (long)xrefs, ["entities"] = entities,
                ["unsavedChanges"] = Convert.ToInt32(AcApp.GetSystemVariable("DBMOD"), CultureInfo.InvariantCulture) != 0 && active,
            };
        });

        public List<Dictionary<string, object?>> Layers() => Read(tr =>
        {
            var counts = new Dictionary<ObjectId, long>();
            foreach (var (btr, _) in Spaces(tr, Db, null))
                foreach (ObjectId id in btr)
                {
                    if (tr.GetObject(id, OpenMode.ForRead) is Entity ent) counts[ent.LayerId] = counts.TryGetValue(ent.LayerId, out long n) ? n + 1 : 1;
                }
            var list = new List<Dictionary<string, object?>>();
            foreach (ObjectId id in (LayerTable)tr.GetObject(Db.LayerTableId, OpenMode.ForRead))
            {
                var l = (LayerTableRecord)tr.GetObject(id, OpenMode.ForRead);
                var lt = (LinetypeTableRecord)tr.GetObject(l.LinetypeObjectId, OpenMode.ForRead);
                list.Add(new Dictionary<string, object?>
                {
                    ["name"] = l.Name, ["on"] = !l.IsOff, ["frozen"] = l.IsFrozen, ["locked"] = l.IsLocked, ["plot"] = l.IsPlottable, ["color"] = l.Color.ToString(),
                    ["linetype"] = lt.Name, ["entities"] = counts.TryGetValue(id, out long c) ? c : 0L, ["current"] = Db.Clayer == id, ["xrefDependent"] = l.IsDependent,
                });
            }
            return list;
        });

        public List<Dictionary<string, object?>> Blocks(bool withAttributes) => Read(tr =>
        {
            var list = new List<Dictionary<string, object?>>();
            foreach (ObjectId id in (BlockTable)tr.GetObject(Db.BlockTableId, OpenMode.ForRead))
            {
                var b = (BlockTableRecord)tr.GetObject(id, OpenMode.ForRead);
                if (b.IsLayout || b.IsAnonymous || b.IsFromExternalReference || b.IsDependent) continue;
                var tags = new List<string>();
                if (b.HasAttributeDefinitions)
                    foreach (ObjectId e in b)
                    {
                        if (tr.GetObject(e, OpenMode.ForRead) is AttributeDefinition ad && !ad.Constant) tags.Add(ad.Tag);
                    }
                if (withAttributes && tags.Count == 0) continue;
                long refs = b.GetBlockReferenceIds(true, false).Count;
                if (b.IsDynamicBlock)
                    foreach (ObjectId anon in b.GetAnonymousBlockIds()) refs += ((BlockTableRecord)tr.GetObject(anon, OpenMode.ForRead)).GetBlockReferenceIds(true, false).Count;
                list.Add(new Dictionary<string, object?> { ["name"] = b.Name, ["references"] = refs, ["attributes"] = string.Join(", ", tags), ["dynamic"] = b.IsDynamicBlock, ["description"] = b.Comments });
            }
            return list;
        });

        public IEnumerable<Dictionary<string, object?>> AttributeReferences(string? blockPattern, string? layout) => Read(tr =>
        {
            var list = new List<Dictionary<string, object?>>();
            foreach (var (btr, layoutName) in Spaces(tr, Db, layout))
                foreach (ObjectId id in btr)
                {
                    if (id.ObjectClass.Name != "AcDbBlockReference" || !(tr.GetObject(id, OpenMode.ForRead) is BlockReference br) || br.AttributeCollection.Count == 0) continue;
                    string name = BlockName(tr, br);
                    if (!Dispatcher.NameMatches(name, blockPattern)) continue;
                    var atts = new Dictionary<string, object?>();
                    foreach (ObjectId a in br.AttributeCollection)
                    {
                        var ar = (AttributeReference)tr.GetObject(a, OpenMode.ForRead);
                        atts[ar.Tag] = ar.IsMTextAttribute ? ar.MTextAttribute.Text : ar.TextString;
                    }
                    list.Add(new Dictionary<string, object?> { ["handle"] = br.Handle.ToString(), ["block"] = name, ["layout"] = layoutName, ["attributes"] = atts });
                }
            return list;
        });

        public IEnumerable<Dictionary<string, object?>> Texts(string? layout) => Read(tr =>
        {
            var list = new List<Dictionary<string, object?>>();
            foreach (var (btr, layoutName) in Spaces(tr, Db, layout))
                foreach (ObjectId id in btr)
                {
                    var obj = tr.GetObject(id, OpenMode.ForRead);
                    switch (obj)
                    {
                        case DBText t:
                            list.Add(new Dictionary<string, object?> { ["handle"] = t.Handle.ToString(), ["kind"] = "Text", ["layout"] = layoutName, ["layer"] = t.Layer, ["text"] = t.TextString, ["x"] = t.Position.X, ["y"] = t.Position.Y });
                            break;
                        case MText m:
                            list.Add(new Dictionary<string, object?> { ["handle"] = m.Handle.ToString(), ["kind"] = "MText", ["layout"] = layoutName, ["layer"] = m.Layer, ["text"] = m.Text, ["x"] = m.Location.X, ["y"] = m.Location.Y });
                            break;
                        case BlockReference br when br.AttributeCollection.Count > 0:
                            string name = BlockName(tr, br);
                            foreach (ObjectId a in br.AttributeCollection)
                            {
                                var ar = (AttributeReference)tr.GetObject(a, OpenMode.ForRead);
                                list.Add(new Dictionary<string, object?> { ["handle"] = br.Handle.ToString(), ["kind"] = "Attribute", ["layout"] = layoutName, ["layer"] = br.Layer, ["block"] = name, ["tag"] = ar.Tag, ["text"] = ar.IsMTextAttribute ? ar.MTextAttribute.Text : ar.TextString, ["x"] = br.Position.X, ["y"] = br.Position.Y });
                            }
                            break;
                    }
                }
            return list;
        });

        public List<Dictionary<string, object?>> Layouts() => Read(tr =>
        {
            bool active = AcApp.DocumentManager.MdiActiveDocument == D;
            string? current = active ? LayoutManager.Current.CurrentLayout : null;
            var list = new List<Dictionary<string, object?>>();
            foreach (DBDictionaryEntry e in (DBDictionary)tr.GetObject(Db.LayoutDictionaryId, OpenMode.ForRead))
            {
                var lay = (Layout)tr.GetObject(e.Value, OpenMode.ForRead);
                long entities = 0;
                foreach (ObjectId _ in (BlockTableRecord)tr.GetObject(lay.BlockTableRecordId, OpenMode.ForRead)) entities++;
                int vps = lay.ModelType ? 0 : Math.Max(0, lay.GetViewports().Count - 1); // the first one is the paper space viewport
                list.Add(new Dictionary<string, object?> { ["name"] = lay.LayoutName, ["tabOrder"] = (long)lay.TabOrder, ["current"] = lay.LayoutName == current, ["device"] = lay.PlotConfigurationName, ["paper"] = lay.CanonicalMediaName, ["viewports"] = (long)vps, ["entities"] = entities });
            }
            list.Sort((a, b) => ((long)a["tabOrder"]!).CompareTo((long)b["tabOrder"]!));
            return list;
        });

        public List<Dictionary<string, object?>> Xrefs() => Read(tr =>
        {
            var list = new List<Dictionary<string, object?>>();
            XrefGraph g = Db.GetHostDwgXrefGraph(true);
            for (int i = 1; i < g.NumNodes; i++) // node 0 is this drawing
            {
                XrefGraphNode n = g.GetXrefNode(i);
                var b = n.BlockTableRecordId.IsNull ? null : tr.GetObject(n.BlockTableRecordId, OpenMode.ForRead) as BlockTableRecord;
                list.Add(new Dictionary<string, object?>
                {
                    ["name"] = n.Name, ["status"] = n.XrefStatus.ToString(), ["type"] = b != null && b.IsFromOverlayReference ? "Overlay" : "Attach",
                    ["path"] = b?.PathName ?? "", ["foundPath"] = n.Database?.Filename ?? "", ["nested"] = n.IsNested,
                });
            }
            return list;
        });

        public IEnumerable<(string Type, string Layer, string Layout)> Entities(string? layout) => Read(tr =>
        {
            var list = new List<(string, string, string)>();
            foreach (var (btr, layoutName) in Spaces(tr, Db, layout))
                foreach (ObjectId id in btr)
                {
                    if (tr.GetObject(id, OpenMode.ForRead) is Entity ent) list.Add((ClassName(id), ent.Layer, layoutName));
                }
            return list;
        });

        public T InTransaction<T>(bool commit, string? undoName, Func<IChangeScope, T> work)
        {
            // Committed changes run under a document lock with a command name: AutoCAD records
            // them as one undo group, so one U in AutoCAD takes the whole Apply back.
            using (commit && undoName != null ? D.LockDocument(DocumentLockMode.Write, UndoCommand, UndoCommand, false) : D.LockDocument())
            using (var tr = Db.TransactionManager.StartTransaction())
            {
                T r = work(new Scope(Db, tr));
                if (commit) tr.Commit();
                else tr.Abort();
                return r;
            }
        }

        sealed class Scope : IChangeScope
        {
            readonly Database db;
            readonly Transaction tr;

            public Scope(Database db, Transaction tr)
            {
                this.db = db;
                this.tr = tr;
            }

            BlockReference Ref(string handle)
            {
                long h;
                try
                {
                    h = Convert.ToInt64(handle, 16);
                }
                catch (FormatException)
                {
                    throw new ChangeRefused("\"" + handle + "\" is not a handle.");
                }
                if (!db.TryGetObjectId(new Handle(h), out ObjectId id) || id.IsErased) throw new ChangeRefused("No object with handle " + handle + ".");
                if (!(tr.GetObject(id, OpenMode.ForRead) is BlockReference br)) throw new ChangeRefused(handle + " is not a block reference.");
                return br;
            }

            AttributeReference Att(BlockReference br, string tag)
            {
                foreach (ObjectId a in br.AttributeCollection)
                {
                    var ar = (AttributeReference)tr.GetObject(a, OpenMode.ForRead);
                    if (string.Equals(ar.Tag, tag, StringComparison.OrdinalIgnoreCase)) return ar;
                }
                throw new ChangeRefused(BlockName(tr, br) + " has no attribute " + tag + ".");
            }

            public ChangeTarget Attribute(string handle, string tag)
            {
                var br = Ref(handle);
                var layer = (LayerTableRecord)tr.GetObject(br.LayerId, OpenMode.ForRead);
                if (layer.IsLocked) throw new ChangeRefused("The block reference is on the locked layer " + layer.Name + ".");
                var ar = Att(br, tag);
                if (ar.IsConstant) throw new ChangeRefused(tag + " is a constant attribute.");
                var t = new ChangeTarget { Target = handle, ObjectType = "Block reference", ObjectName = BlockName(tr, br), Field = ar.Tag, Before = ar.TextString };
                if (ar.IsMTextAttribute) t.Warnings.Add("Multiline attribute: formatting is replaced by plain text.");
                return t;
            }

            public void SetAttribute(string handle, string tag, string value)
            {
                var ar = Att(Ref(handle), tag);
                ar.UpgradeOpen();
                ar.TextString = value;
                if (ar.Justify != AttachmentPoint.BaseLeft)
                {
                    // AdjustAlignment uses the working database; point it at this drawing for the call.
                    var working = HostApplicationServices.WorkingDatabase;
                    HostApplicationServices.WorkingDatabase = db;
                    try { ar.AdjustAlignment(db); } finally { HostApplicationServices.WorkingDatabase = working; }
                }
            }

            public ChangeTarget Layer(string name, string newName)
            {
                var lt = (LayerTable)tr.GetObject(db.LayerTableId, OpenMode.ForRead);
                if (!lt.Has(name)) throw new ChangeRefused("No layer " + name + ".");
                var l = (LayerTableRecord)tr.GetObject(lt[name], OpenMode.ForRead);
                if (l.Name == "0" || string.Equals(l.Name, "Defpoints", StringComparison.OrdinalIgnoreCase) || l.IsDependent) throw new ChangeRefused("Layer " + l.Name + " cannot be renamed.");
                try
                {
                    SymbolUtilityServices.ValidateSymbolName(newName, false);
                }
                catch (Autodesk.AutoCAD.Runtime.Exception)
                {
                    throw new ChangeRefused("\"" + newName + "\" is not a valid layer name.");
                }
                if (lt.Has(newName) && !string.Equals(newName, l.Name, StringComparison.OrdinalIgnoreCase)) throw new ChangeRefused("A layer named " + newName + " already exists.");
                return new ChangeTarget { Target = l.Name, ObjectType = "Layer", ObjectName = l.Name, Field = "Name", Before = l.Name };
            }

            public void RenameLayer(string name, string newName)
            {
                var lt = (LayerTable)tr.GetObject(db.LayerTableId, OpenMode.ForRead);
                var l = (LayerTableRecord)tr.GetObject(lt[name], OpenMode.ForWrite);
                l.Name = newName;
            }
        }
    }
}
