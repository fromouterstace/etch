---
name: TCF material identifiers
description: Canonical TCF stone component codes and QBR identity semantics.
---

The TCF catalog uses distinct 3-character alphanumeric IDs for supplier, class, species, and finish. `material_code` is CLS+SPE+FIN (9 characters) and stores a name and description. `material_order_code` is SUP+material_code (12 characters). TCF and THR are different supplier IDs.

The QBR string is immutable at ingestion and excludes Den. Den is the mutable current location. Bundle and slab IDs extend their parent business ID with their sequence; they must not include internal database row IDs.

**Why:** The user clarified these meanings as the source of truth for inventory, quotes, and invoices.

**How to apply:** Use the TCF catalog tables and canonical code builders for all material references; keep location updates separate from supplier/container identity.
