import { ReplitConnectors } from "@replit/connectors-sdk";

const DRIVE_CONNECTOR = "google-drive";
const ROOT_FOLDER_NAME = "etch-tenants";

function getConnectors(): ReplitConnectors {
  return new ReplitConnectors();
}

export interface GoogleDriveStatus {
  connected: boolean;
  accountEmail: string | null;
  displayName: string | null;
  usageBytes: number | null;
  limitBytes: number | null;
  error: string | null;
}

export async function getGoogleDriveStatus(): Promise<GoogleDriveStatus> {
  try {
    const res = await getConnectors().proxy(
      DRIVE_CONNECTOR,
      "/drive/v3/about?fields=user(displayName,emailAddress),storageQuota(limit,usage)",
      { method: "GET" },
    );
    if (!res.ok) {
      return {
        connected: false,
        accountEmail: null,
        displayName: null,
        usageBytes: null,
        limitBytes: null,
        error: `Google Drive returned HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as {
      user?: { displayName?: string; emailAddress?: string };
      storageQuota?: { limit?: string; usage?: string };
    };
    return {
      connected: true,
      accountEmail: data.user?.emailAddress ?? null,
      displayName: data.user?.displayName ?? null,
      usageBytes: data.storageQuota?.usage ? Number(data.storageQuota.usage) : null,
      limitBytes: data.storageQuota?.limit ? Number(data.storageQuota.limit) : null,
      error: null,
    };
  } catch (err) {
    return {
      connected: false,
      accountEmail: null,
      displayName: null,
      usageBytes: null,
      limitBytes: null,
      error: err instanceof Error ? err.message : "Google Drive unavailable",
    };
  }
}

async function findOrCreateFolder(name: string, parentId?: string): Promise<string> {
  const safeName = name.replace(/'/g, "\\'");
  const parentClause = parentId ? ` and '${parentId}' in parents` : "";
  const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${safeName}' and trashed = false${parentClause}`;
  const listRes = await getConnectors().proxy(
    DRIVE_CONNECTOR,
    `/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`,
    { method: "GET" },
  );
  if (listRes.ok) {
    const listed = (await listRes.json()) as { files?: Array<{ id: string }> };
    if (listed.files?.[0]?.id) return listed.files[0].id;
  }

  const createRes = await getConnectors().proxy(DRIVE_CONNECTOR, "/drive/v3/files?fields=id,name", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      mimeType: "application/vnd.google-apps.folder",
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  if (!createRes.ok) {
    throw new Error(`Failed to create Google Drive folder "${name}" (HTTP ${createRes.status}).`);
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function ensureTenantDriveFolder(
  organizationId: number,
  orgSlug: string,
): Promise<string> {
  const rootId = await findOrCreateFolder(ROOT_FOLDER_NAME);
  const tenantFolderName = `tenant_${organizationId}_${orgSlug.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  return findOrCreateFolder(tenantFolderName, rootId);
}

export async function syncFileToGoogleDrive(input: {
  organizationId: number;
  orgSlug: string;
  originalName: string;
  mimeType: string;
  bytes: Buffer;
  subfolders?: string[];
}): Promise<{ fileId: string; webViewLink: string | null }> {
  let folderId = await ensureTenantDriveFolder(input.organizationId, input.orgSlug);
  for (const sub of input.subfolders ?? []) {
    if (sub.trim()) {
      folderId = await findOrCreateFolder(sub.trim(), folderId);
    }
  }
  const boundary = `etch_drive_${Date.now()}`;
  const metadataPart = JSON.stringify({
    name: input.originalName,
    parents: [folderId],
  });
  const bodyStr =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataPart}\r\n` +
    `--${boundary}\r\nContent-Type: ${input.mimeType}\r\nContent-Transfer-Encoding: base64\r\n\r\n` +
    input.bytes.toString("base64") +
    `\r\n--${boundary}--`;

  const res = await getConnectors().proxy(
    DRIVE_CONNECTOR,
    "/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink",
    {
      method: "POST",
      headers: {
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body: bodyStr,
    },
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Google Drive upload failed (HTTP ${res.status}): ${errText.slice(0, 200)}`);
  }
  const uploaded = (await res.json()) as { id: string; webViewLink?: string };
  return {
    fileId: uploaded.id,
    webViewLink: uploaded.webViewLink ?? null,
  };
}
