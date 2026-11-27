using System;
using System.Collections.Generic;

namespace T3Lab.AutoCAD.Core
{
    /// <summary>A change was refused for this object (unknown handle, protected layer…); the message goes to the row.</summary>
    public sealed class ChangeRefused : Exception
    {
        public ChangeRefused(string message) : base(message) { }
    }

    /// <summary>What one operation changes, as the drawing has it now.</summary>
    public sealed class ChangeTarget
    {
        /// <summary>Handle (hex) of the block reference, or the layer's name.</summary>
        public string Target = "";
        public string ObjectType = "";
        public string? ObjectName;
        /// <summary>Attribute tag, or "Name".</summary>
        public string Field = "";
        public string? Before;
        public List<string> Warnings = new List<string>();
    }

    /// <summary>The objects a transaction can change. Implemented with the AutoCAD API in the plug-in and in memory in the tests.</summary>
    public interface IChangeScope
    {
        /// <summary>Finds the attribute of a block reference. Throws ChangeRefused when it is missing or locked.</summary>
        ChangeTarget Attribute(string handle, string tag);
        void SetAttribute(string handle, string tag, string value);
        /// <summary>Finds a layer that can be renamed to newName. Throws ChangeRefused otherwise.</summary>
        ChangeTarget Layer(string name, string newName);
        void RenameLayer(string name, string newName);
    }

    /// <summary>
    /// The open drawing, as the dispatcher sees it. Every call runs on AutoCAD's main thread
    /// (the plug-in's request queue makes sure of that).
    /// </summary>
    public interface IDrawingHost
    {
        /// <summary>The drawing a request names (path, file name or title), or the active one. Throws when none matches.</summary>
        void Select(string? document);
        bool ReadOnly { get; }
        string Title { get; }
        string Path { get; }

        Dictionary<string, object?> DocumentInfo();
        List<Dictionary<string, object?>> Layers();
        List<Dictionary<string, object?>> Blocks(bool withAttributes);
        /// <summary>Block references with attributes: handle, block, layout, attributes (tag → text).</summary>
        IEnumerable<Dictionary<string, object?>> AttributeReferences(string? blockPattern, string? layout);
        /// <summary>Every text item: handle, kind (Text, MText, Attribute), layout, layer, block, tag, text (plain), x, y.</summary>
        IEnumerable<Dictionary<string, object?>> Texts(string? layout);
        List<Dictionary<string, object?>> Layouts();
        List<Dictionary<string, object?>> Xrefs();
        /// <summary>Entity class name (Line, BlockReference…), layer and layout of every entity.</summary>
        IEnumerable<(string Type, string Layer, string Layout)> Entities(string? layout);

        /// <summary>
        /// Runs work in one transaction. commit false: aborted afterwards (dry run). With an undo
        /// name, the work is one undo group of that name (the plug-in locks the document with it as
        /// the command name, so AutoCAD's U takes it all back).
        /// </summary>
        T InTransaction<T>(bool commit, string? undoName, Func<IChangeScope, T> work);
    }
}
