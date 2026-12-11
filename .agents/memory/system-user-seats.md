---
name: System-user seat creation
description: The product boundary for creating internal operator profiles versus granting app access.
---

Add Seats creates an internal system-user profile only. It does not create a login account, grant sign-in access, or send an invitation.

**Why:** The user chose profile-only seats so role setup does not imply account access.

**How to apply:** Store the person's name, email, and assigned role as an internal profile. Do not create authentication records or send invitations unless the user separately requests that capability.

Seat removal supports reversible deactivation and permanent deletion. Deactivation removes the profile from operator and sales selectors while retaining its history. Permanent deletion is restricted to inactive profiles with no quote, goal, audit, approval, or settings references; otherwise the profile must remain deactivated. A seat's team stays fixed; create a new profile and deactivate the old one to move teams.

**Why:** Quote ownership and audit rows refer to stable system-user codes, and the project keeps history rather than hard-deleting operational records. The user explicitly wants both deactivation and permanent removal options.

**How to apply:** Keep user codes stable, permit role changes only within the existing team, and preserve inactive profile rows for historical attribution. For permanent removal, require Finance Admin or Owner authority and explicit user-code confirmation, then block deletion if any known reference exists.

Seat creation and seat lifecycle management are separate permissions. Warehouse Leads and Operations Managers may edit and reversibly deactivate/reactivate seats across teams, but this does not grant them permission to add seats.

**Why:** The requested expansion applies to existing seats only; changing who can add seats is explicitly out of scope.

**How to apply:** Keep creation authorization separate from edit/deactivation/reactivation authorization so a broader management role cannot gain creation rights unintentionally.
