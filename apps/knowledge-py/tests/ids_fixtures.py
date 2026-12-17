"""T3Lab's own IDS 1.0 test file (written for these tests; not a buildingSMART example).

Each specification has a known result on the model of fixtures.make_ifc (3 walls: two external EI60,
one internal EI30, lengths 5, 6 and 7 in millimetres; a door with FireRating EI30; a space
aggregated to Level 1; the project "Clinic").
"""

from __future__ import annotations

from pathlib import Path

#: Specification name → the status the checker must give, and how many elements fail.
EXPECTED: dict[str, tuple[str, int]] = {
    "Walls have a fire rating": ("pass", 0),
    "External walls are EI60 or EI90": ("pass", 0),
    "Every wall is EI60": ("fail", 1),
    "Doors have an acoustic rating": ("fail", 1),
    "Wall length 5 to 6.5 mm": ("fail", 1),
    "Spaces are part of a storey": ("pass", 0),
    "Walls have a material": ("fail", 3),
    "The project is named Clinic": ("pass", 0),
    "No beams": ("pass", 0),
    "At least one slab": ("fail", 0),
    "Old schema only": ("skipped", 0),
    "Walls are not classified as doors": ("pass", 0),
    "Door names look like D-000": ("pass", 0),
    "Unknown facet": ("not_checked", 0),
}

IDS = """<?xml version="1.0" encoding="UTF-8"?>
<ids xmlns="http://standards.buildingsmart.org/IDS" xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <info>
    <title>T3Lab test requirements</title>
    <version>1.0</version>
    <author>tests@t3lab.example</author>
  </info>
  <specifications>
    <specification name="Walls have a fire rating" ifcVersion="IFC4">
      <applicability minOccurs="1" maxOccurs="unbounded"><entity><name><simpleValue>IFCWALL</simpleValue></name></entity></applicability>
      <requirements>
        <property dataType="IFCLABEL"><propertySet><simpleValue>Pset_WallCommon</simpleValue></propertySet><baseName><simpleValue>FireRating</simpleValue></baseName></property>
      </requirements>
    </specification>
    <specification name="External walls are EI60 or EI90" ifcVersion="IFC4">
      <applicability minOccurs="0" maxOccurs="unbounded">
        <entity><name><simpleValue>IFCWALL</simpleValue></name></entity>
        <property><propertySet><simpleValue>Pset_WallCommon</simpleValue></propertySet><baseName><simpleValue>IsExternal</simpleValue></baseName><value><simpleValue>true</simpleValue></value></property>
      </applicability>
      <requirements>
        <property><propertySet><simpleValue>Pset_WallCommon</simpleValue></propertySet><baseName><simpleValue>FireRating</simpleValue></baseName>
          <value><xs:restriction base="xs:string"><xs:enumeration value="EI60"/><xs:enumeration value="EI90"/></xs:restriction></value></property>
      </requirements>
    </specification>
    <specification name="Every wall is EI60" ifcVersion="IFC4">
      <applicability><entity><name><simpleValue>IFCWALL</simpleValue></name></entity></applicability>
      <requirements>
        <property><propertySet><simpleValue>Pset_WallCommon</simpleValue></propertySet><baseName><simpleValue>FireRating</simpleValue></baseName><value><simpleValue>EI60</simpleValue></value></property>
      </requirements>
    </specification>
    <specification name="Doors have an acoustic rating" ifcVersion="IFC4">
      <applicability><entity><name><simpleValue>IFCDOOR</simpleValue></name></entity></applicability>
      <requirements>
        <property cardinality="required"><propertySet><simpleValue>Pset_DoorCommon</simpleValue></propertySet><baseName><simpleValue>AcousticRating</simpleValue></baseName></property>
      </requirements>
    </specification>
    <specification name="Wall length 5 to 6.5 mm" ifcVersion="IFC4">
      <applicability><entity><name><simpleValue>IFCWALL</simpleValue></name></entity></applicability>
      <requirements>
        <property dataType="IFCLENGTHMEASURE"><propertySet><simpleValue>Qto_WallBaseQuantities</simpleValue></propertySet><baseName><simpleValue>Length</simpleValue></baseName>
          <value><xs:restriction base="xs:double"><xs:minInclusive value="0.005"/><xs:maxInclusive value="0.0065"/></xs:restriction></value></property>
      </requirements>
    </specification>
    <specification name="Spaces are part of a storey" ifcVersion="IFC4">
      <applicability><entity><name><simpleValue>IFCSPACE</simpleValue></name></entity></applicability>
      <requirements>
        <partOf relation="IFCRELAGGREGATES"><entity><name><simpleValue>IFCBUILDINGSTOREY</simpleValue></name></entity></partOf>
      </requirements>
    </specification>
    <specification name="Walls have a material" ifcVersion="IFC4">
      <applicability><entity><name><simpleValue>IFCWALL</simpleValue></name></entity></applicability>
      <requirements><material/></requirements>
    </specification>
    <specification name="The project is named Clinic" ifcVersion="IFC4">
      <applicability><entity><name><simpleValue>IFCPROJECT</simpleValue></name></entity></applicability>
      <requirements><attribute><name><simpleValue>Name</simpleValue></name><value><simpleValue>Clinic</simpleValue></value></attribute></requirements>
    </specification>
    <specification name="No beams" ifcVersion="IFC4">
      <applicability minOccurs="0" maxOccurs="0"><entity><name><simpleValue>IFCBEAM</simpleValue></name></entity></applicability>
      <requirements/>
    </specification>
    <specification name="At least one slab" ifcVersion="IFC4">
      <applicability minOccurs="1" maxOccurs="unbounded"><entity><name><simpleValue>IFCSLAB</simpleValue></name></entity></applicability>
      <requirements/>
    </specification>
    <specification name="Old schema only" ifcVersion="IFC2X3">
      <applicability><entity><name><simpleValue>IFCWALL</simpleValue></name></entity></applicability>
      <requirements><attribute><name><simpleValue>Description</simpleValue></name></attribute></requirements>
    </specification>
    <specification name="Walls are not classified as doors" ifcVersion="IFC4">
      <applicability><entity><name><simpleValue>IFCWALL</simpleValue></name></entity></applicability>
      <requirements><classification cardinality="prohibited"><value><simpleValue>Ss_25_30_20</simpleValue></value></classification></requirements>
    </specification>
    <specification name="Door names look like D-000" ifcVersion="IFC4">
      <applicability><entity><name><simpleValue>IFCDOOR</simpleValue></name></entity></applicability>
      <requirements><attribute><name><simpleValue>Name</simpleValue></name><value><xs:restriction base="xs:string"><xs:pattern value="D-[0-9]{3}"/></xs:restriction></value></attribute></requirements>
    </specification>
    <specification name="Unknown facet" ifcVersion="IFC4">
      <applicability><entity><name><simpleValue>IFCWALL</simpleValue></name></entity></applicability>
      <requirements><geometry/></requirements>
    </specification>
  </specifications>
</ids>
"""


def make_ids(path: Path) -> Path:
    path.write_text(IDS, encoding="utf-8")
    return path
