const DRIVE_FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";

export function escapeDriveQueryLiteral(value: string): string {
  let escaped = "";
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code < 32 || code === 127) {
      escaped += " ";
    } else if (character === "\\" || character === "'") {
      escaped += `\\${character}`;
    } else {
      escaped += character;
    }
  }
  return escaped;
}

export function buildDriveFolderSearchQuery(name: string, parentId?: string): string {
  const parentClause = parentId
    ? ` and '${escapeDriveQueryLiteral(parentId)}' in parents`
    : "";
  return `mimeType = '${DRIVE_FOLDER_MIME_TYPE}' and name = '${escapeDriveQueryLiteral(name)}' and trashed = false${parentClause}`;
}
