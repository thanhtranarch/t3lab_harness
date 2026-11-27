"""Small DXF, IFC and PDF files made in the tests, so no third-party sample files are vendored."""

from __future__ import annotations

from pathlib import Path


def make_dxf(path: Path) -> Path:
    """A sheet A-101: walls and notes in model space, a title block with attributes on layout A1, one dimension."""
    import ezdxf

    doc = ezdxf.new("R2018", setup=True)
    doc.units = 4  # millimetres
    for name, color in [("A-WALL", 1), ("A-ANNO", 2), ("A-DIMS", 3), ("TITLE", 7), ("A-DOOR", 4)]:
        doc.layers.add(name, color=color)
    doc.layers.get("A-DOOR").off()
    msp = doc.modelspace()
    msp.add_lwpolyline([(0, 0), (10000, 0), (10000, 6000), (0, 6000)], close=True, dxfattribs={"layer": "A-WALL"})
    msp.add_text("PLANT ROOM", height=250, dxfattribs={"layer": "A-ANNO"}).set_placement((2000, 3000))
    msp.add_mtext("NOTE 4: ALL FIRE DOORS\\PTO BE SELF CLOSING", dxfattribs={"layer": "A-ANNO", "insert": (500, 5500), "char_height": 120})
    door = doc.blocks.new("DOOR-900")
    door.add_line((0, 0), (900, 0))
    door.add_attdef("MARK", (0, 100), dxfattribs={"height": 100})
    for i, x in enumerate([1000, 3000, 5000]):
        msp.add_blockref("DOOR-900", (x, 0), dxfattribs={"layer": "A-DOOR"}).add_auto_attribs({"MARK": f"D-10{i + 1}"})
    msp.add_linear_dim(base=(0, -800), p1=(0, 0), p2=(10000, 0), dxfattribs={"layer": "A-DIMS"}).render()

    tb = doc.blocks.new("TITLEBLOCK-A1")
    tb.add_line((0, 0), (180, 0))
    for tag in ["DWG_NO", "TITLE", "REV", "SCALE", "DATE"]:
        tb.add_attdef(tag, (0, 0), dxfattribs={"height": 3})
    layout = doc.layouts.new("A1")
    layout.page_setup(size=(841, 594), margins=(0, 0, 0, 0), units="mm")
    layout.add_blockref("TITLEBLOCK-A1", (650, 10), dxfattribs={"layer": "TITLE"}).add_auto_attribs({"DWG_NO": "A-101", "TITLE": "GROUND FLOOR PLAN", "REV": "C", "SCALE": "1:100", "DATE": "2026-11-20"})
    layout.add_text("GENERAL NOTES", height=5, dxfattribs={"layer": "A-ANNO"}).set_placement((20, 560))
    doc.saveas(path)
    return path


GLOBAL_WALL = "2O2Fr$t4X7Zf8NOew3FLOH"


def make_ifc(path: Path) -> Path:
    """Project > site > building > two storeys; walls with Pset_WallCommon and quantities, a door, a space."""
    import ifcopenshell.api.aggregate as aggregate
    import ifcopenshell.api.project as project
    import ifcopenshell.api.pset as pset
    import ifcopenshell.api.root as root
    import ifcopenshell.api.spatial as spatial
    import ifcopenshell.api.type as type_
    import ifcopenshell.api.unit as unit

    f = project.create_file(version="IFC4")
    p = root.create_entity(f, ifc_class="IfcProject", name="Clinic")
    unit.assign_unit(f)
    site = root.create_entity(f, ifc_class="IfcSite", name="Site")
    bld = root.create_entity(f, ifc_class="IfcBuilding", name="Block A")
    l1 = root.create_entity(f, ifc_class="IfcBuildingStorey", name="Level 1")
    l1.Elevation = 0.0
    l2 = root.create_entity(f, ifc_class="IfcBuildingStorey", name="Level 2")
    l2.Elevation = 3600.0
    aggregate.assign_object(f, products=[site], relating_object=p)
    aggregate.assign_object(f, products=[bld], relating_object=site)
    aggregate.assign_object(f, products=[l1, l2], relating_object=bld)
    wt = root.create_entity(f, ifc_class="IfcWallType", name="Basic Wall:Ext 300")
    for i, (storey, rating) in enumerate([(l1, "EI60"), (l1, "EI60"), (l2, "EI30")]):
        w = root.create_entity(f, ifc_class="IfcWall", name=f"Wall {i + 1}")
        if i == 0:
            w.GlobalId = GLOBAL_WALL
        type_.assign_type(f, related_objects=[w], relating_type=wt)
        spatial.assign_container(f, products=[w], relating_structure=storey)
        ps = pset.add_pset(f, product=w, name="Pset_WallCommon")
        pset.edit_pset(f, pset=ps, properties={"FireRating": rating, "IsExternal": i < 2})
        q = pset.add_qto(f, product=w, name="Qto_WallBaseQuantities")
        pset.edit_qto(f, qto=q, properties={"Length": 5.0 + i, "Width": 0.3})
    d = root.create_entity(f, ifc_class="IfcDoor", name="D-101")
    spatial.assign_container(f, products=[d], relating_structure=l1)
    pset.edit_pset(f, pset=pset.add_pset(f, product=d, name="Pset_DoorCommon"), properties={"FireRating": "EI30"})
    sp = root.create_entity(f, ifc_class="IfcSpace", name="101", )
    sp.LongName = "Plant room"
    aggregate.assign_object(f, products=[sp], relating_object=l1)
    f.write(str(path))
    return path


def make_table_pdf(path: Path) -> Path:
    """Page 1: a heading and a ruled door schedule (4 x 3); page 2: text only."""
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Table, TableStyle

    styles = getSampleStyleSheet()
    rows = [["Mark", "Size", "Fire rating"], ["D-101", "900 x 2100", "EI 60"], ["D-102", "1000 x 2100", "EI 30"], ["D-103", "800 x 2100", "-"]]
    t = Table(rows)
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.black)]))
    doc = SimpleDocTemplate(str(path), pagesize=A4)
    doc.build([Paragraph("Door schedule", styles["Heading1"]), t, PageBreak(), Paragraph("General notes without a table.", styles["Normal"])])
    return path
