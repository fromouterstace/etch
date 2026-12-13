-- Migration 0011: Backfill all 33 canonical stone finishes into tcf.stone_finishes
-- across all organizations, preserving existing POL, HON, and LTH IDs and foreign keys.

WITH canonical_stone_finishes(stone_finish_id, name, description) AS (
  VALUES
    -- Smooth finishes
    ('POL', 'Polished', 'Smooth — a high-gloss mirror surface made by progressively finer abrasives. It shows the stone''s color and pattern most fully.'),
    ('HON', 'Honed (Matte)', 'Smooth — smooth and flat with no gloss. Its depth varies, with a "high hone" having a slight sheen.'),
    ('SAT', 'Satin (Satinado, Silk)', 'Smooth — a low sheen between honed and polished.'),
    ('LAP', 'Lappato (Semi-Polished)', 'Smooth — a mix of polished high points and matte low points. Mostly used on porcelain, and sometimes on stone.'),
    ('GLS', 'Glossy or High-Gloss', 'Smooth — used mainly for engineered quartz and sintered stone.'),
    -- Textured, soft-touch finishes
    ('LTH', 'Leathered (Leather, Antique Leather)', 'Textured, soft-touch — brushed with diamond brushes to a soft, slightly undulating texture. Popular on granite and quartzite.'),
    ('BRS', 'Brushed', 'Textured, soft-touch — a worn, gently textured surface made with abrasive brushes.'),
    ('SUE', 'Suede, Velvet or Caressed', 'Textured, soft-touch — very soft, matte, touchable finishes; often brand names for brushed or leathered variants.'),
    ('ANT', 'Antiqued (Aged)', 'Textured, soft-touch — looks worn, made with acid washing, brushing or both.'),
    ('ACD', 'Acid-Washed (Acid-Etched)', 'Textured, soft-touch — a matte, slightly pitted surface made by an acid treatment. Used on marble and limestone.'),
    ('RIV', 'River-Washed (Riverwashed, River-Polished)', 'Textured, soft-touch — smooth but wavy, like stone worn by water.'),
    ('SLK', 'Silk Finish', 'Textured, soft-touch — a smooth, low-sheen texture, usually on engineered quartz.'),
    ('RMT', 'Concrete or Rough Matte', 'Textured, soft-touch — textured quartz finishes made to look like concrete.'),
    -- Rough and heat- or impact-made finishes
    ('FLM', 'Flamed (Thermal, Flameado, Fiammato)', 'Rough / exterior — a torch-blasted surface that fractures the crystals; rough and slip-resistant, mainly on granite.'),
    ('BSH', 'Bush-Hammered (Martelinado, Bocciardato)', 'Rough / exterior — a pitted texture made with a toothed hammer.'),
    ('SBL', 'Sandblasted', 'Rough / exterior — a uniform matte, grainy texture.'),
    ('SHB', 'Shot-Blasted', 'Rough / exterior — similar to sandblasted, but made with steel shot.'),
    ('WJT', 'Waterjet (Hydro-Finished)', 'Rough / exterior — a rough texture made with high-pressure water.'),
    ('CHS', 'Chiseled, Pointed or Picked', 'Rough / exterior — grooves or pockmarks made by hand or by machine.'),
    ('GRV', 'Grooved or Striated (Rigato)', 'Rough / exterior — parallel lines cut into the surface for traction.'),
    ('TLD', 'Tooled (Rusticated, Rock-Pitched)', 'Rough / exterior — traditional masonry dressings with patterned or rough-hewn faces.'),
    -- Natural and as-cut finishes
    ('NAT', 'Natural', 'Natural / as-cut — the stone''s own surface with no added treatment.'),
    ('SWN', 'Sawn (Sawn-Cut, Diamond-Sawn, Gang-Sawn)', 'Natural / as-cut — straight off the saw, with saw marks often visible.'),
    ('SPL', 'Split-Face (Natural Cleft)', 'Natural / as-cut — the raw face left when the stone is split. Common on slate and wall cladding.'),
    ('TMB', 'Tumbled', 'Natural / as-cut — rounded edges and a softened, rustic surface made by tumbling small pieces in a drum.'),
    ('RCK', 'Rockface (Pitched Face)', 'Natural / as-cut — a rough, irregular face shaped by hand.'),
    -- Treatments often listed alongside finishes
    ('FIL', 'Filled or Unfilled', 'Treatment — for travertine, whether the natural holes are filled with resin or cement.'),
    ('RSN', 'Resined (Resinado)', 'Treatment — resin applied to the slab to strengthen it and fill tiny pores.'),
    ('MSH', 'Mesh-Backed or Reinforced', 'Treatment — fiberglass mesh on the back for strength. Common on marble and onyx.'),
    ('VCT', 'Vein-Cut or Cross-Cut', 'Treatment / cut — how the block is cut (linear veins vs. cloudy pattern), often shown in the finish field.'),
    -- Combination finishes
    ('DUL', 'Dual Finish', 'Combination — two finishes on one slab (e.g. polished with leathered, polished with honed, or flamed with brushed).'),
    ('FLB', 'Flamed and Brushed', 'Combination — the roughness of flaming softened for interior use.'),
    ('LHN', 'Leathered and Honed', 'Combination — the texture of leather with a flatter feel.')
)
INSERT INTO tcf.stone_finishes (organization_id, stone_finish_id, name, description)
SELECT o.id, f.stone_finish_id, f.name, f.description
FROM tenants.organizations o
CROSS JOIN canonical_stone_finishes f
ON CONFLICT (organization_id, stone_finish_id) DO UPDATE
SET
  name = EXCLUDED.name,
  description = EXCLUDED.description;
