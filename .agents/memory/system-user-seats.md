---
name: System-user seat creation
description: The product boundary for creating internal operator profiles versus granting app access.
---

Add Seats creates an internal system-user profile only. It does not create a login account, grant sign-in access, or send an invitation.

**Why:** The user chose profile-only seats so role setup does not imply account access.

**How to apply:** Store the person's name, email, and assigned role as an internal profile. Do not create authentication records or send invitations unless the user separately requests that capability.

Removing a seat means reversible deactivation, not permanent deletion. Inactive profiles disappear from operator and sales selectors, while their quote and audit references remain intact and authorized users can reactivate them. A seat's team stays fixed; create a new profile and deactivate the old one to move teams.

**Why:** Quote ownership and audit rows refer to stable system-user codes, and the project keeps history rather than hard-deleting operational records.

**How to apply:** Keep user codes stable, permit role changes only within the existing team, and preserve inactive profile rows for historical attribution.
