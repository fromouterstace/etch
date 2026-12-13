---
name: Slab physical location vs. reservation availability
description: Keep a slab's physical bay location separate from quote/invoice reservation availability and lock rows atomically.
---

Never overwrite a showroom slab's physical `denCode` (`whId`, `whLocationId`, `whSlot`) when reserving it on a draft quote, sent quote, finalized invoice, or in-payment invoice. Track availability separately via `activeQuoteId` and `movementStage`, and lock rows with `SELECT ... FOR UPDATE` plus an atomic `active_quote_id IS NULL` guard before claiming.

**Why:** The user established keeping physical location and availability separate as a core warehouse design rule, and concurrent sales reps must never double-reserve the same slab.

**How to apply:** Use the shared atomic reservation helpers for all quote/invoice slab attachments and releases; only move `denCode` off the physical bay when ownership transfers on Paid/Sold (`3.0.0`) or Closed (`3.0.1`), and keep Zone 0 virtual rollups (`2.0.4`, `2.0.5`, `2.0.6`) collecting reserved slabs by stage so both physical bay drawers and Zone 0 summaries stay accurate.
