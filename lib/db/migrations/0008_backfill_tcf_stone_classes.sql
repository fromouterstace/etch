-- Migration 0008: Backfill all 31 canonical stone classes into tcf.stone_classes
-- for every organization, preserving existing IDs and foreign keys for GRA and QTE.

WITH canonical_stone_classes(stone_class_id, name, description) AS (
  VALUES
    -- Igneous (formed from cooled magma)
    ('GRA', 'Granite', 'Igneous — in trade this covers almost any hard, crystalline igneous stone, including gneiss, gabbro, diorite, syenite, anorthosite and charnockite.'),
    ('BAS', 'Basalt', 'Igneous — dense and dark, used for paving, cladding and some countertops.'),
    ('GAB', 'Gabbro', 'Igneous — many "black granites," such as Absolute Black, are actually gabbro or diabase.'),
    ('LAB', 'Labradorite and Anorthosite', 'Igneous — sometimes listed separately because of their blue flash, as in Blue Pearl and Volga Blue.'),
    ('POR', 'Porphyry', 'Igneous — mostly used for pavers and setts.'),
    ('VOL', 'Volcanic Stone', 'Igneous — lava stone, basalt lava; used for tables and cladding.'),
    -- Sedimentary (formed from deposited material)
    ('LIM', 'Limestone', 'Sedimentary — soft and calcite-based. Many "marbles" sold commercially are polished limestones.'),
    ('TRV', 'Travertine', 'Sedimentary — a porous limestone that forms around hot springs, sold filled or unfilled.'),
    ('SND', 'Sandstone', 'Sedimentary — includes bluestone, a dense sandstone used for paving in the US.'),
    ('ONX', 'Onyx', 'Sedimentary — usually calcite or aragonite onyx, which is translucent and often backlit. True chalcedony onyx is rare in slabs.'),
    ('SHL', 'Shell Stone and Coral Stone', 'Sedimentary — fossil-rich limestones.'),
    ('FOS', 'Fossil Stone', 'Sedimentary — the trade name for limestones with visible fossils.'),
    -- Metamorphic (transformed by heat and pressure)
    ('MRB', 'Marble', 'Metamorphic — recrystallized limestone. Dolomitic marble is a common subtype.'),
    ('QTE', 'Quartzite', 'Metamorphic — recrystallized sandstone, very hard. It''s often confused with or mislabeled as "soft quartzite," which is usually dolomitic marble.'),
    ('DOL', 'Dolomite', 'Metamorphic — sits between marble and quartzite in hardness. Super White and some "Taj Mahal" material are often classed here.'),
    ('SOA', 'Soapstone', 'Metamorphic — talc-rich, soft and non-porous.'),
    ('SLT', 'Slate', 'Metamorphic — splits into sheets, used for roofing, flooring and some counters.'),
    ('SCH', 'Schist', 'Metamorphic — layered and mica-rich, sometimes sold as granite or quartzite. Black Taurus is an example.'),
    ('GNS', 'Gneiss', 'Metamorphic — banded, and usually sold as granite.'),
    ('SRP', 'Serpentine', 'Metamorphic — green, usually sold as "marble," as in Verde Guatemala.'),
    -- Gem and specialty
    ('GEM', 'Semi-Precious and Gemstone Slabs', 'Gem and specialty — agate, amethyst, quartz crystal, petrified wood, tiger''s eye, malachite and similar stones, usually resin-backed.'),
    ('PTW', 'Petrified Wood', 'Gem and specialty — sometimes its own category.'),
    -- Engineered and manufactured
    ('QTZ', 'Quartz (Engineered Quartz)', 'Engineered and manufactured — crushed quartz bound with resin, such as Caesarstone and Silestone.'),
    ('SNT', 'Sintered Stone and Ultra-Compact Surfaces', 'Engineered and manufactured — pressed and fired minerals, such as Dekton and Neolith.'),
    ('PRC', 'Porcelain and Large-Format Porcelain Slabs', 'Engineered and manufactured — examples include Laminam and Florim.'),
    ('EMR', 'Engineered Marble (Agglomerate Marble)', 'Engineered and manufactured — marble chips bound with resin.'),
    ('TRZ', 'Terrazzo', 'Engineered and manufactured — chips set in cement or epoxy.'),
    ('SLS', 'Solid Surface', 'Engineered and manufactured — acrylic or polyester with mineral fill, such as Corian. It isn''t stone, but it''s often sold alongside it.'),
    ('RGL', 'Recycled Glass Surfaces', 'Engineered and manufactured — glass bound with cement or resin.'),
    ('CLM', 'Cultured Marble and Cast Stone', 'Engineered and manufactured — poured resin or concrete products.'),
    ('CNC', 'Concrete', 'Engineered and manufactured — precast or cast-in-place counters.')
)
INSERT INTO tcf.stone_classes (organization_id, stone_class_id, name, description)
SELECT o.id, c.stone_class_id, c.name, c.description
FROM tenants.organizations o
CROSS JOIN canonical_stone_classes c
ON CONFLICT (organization_id, stone_class_id) DO UPDATE
SET
  name = EXCLUDED.name,
  description = EXCLUDED.description;
