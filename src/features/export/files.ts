/** Exported workbooks: written to the cache (they're reports, not backups) and handed to the share sheet. */
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { dataSet } from '../../state/dataSet';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function writeExportFile(fileName: string, bytes: Uint8Array): File {
  const dir = new Directory(Paths.cache, 'exports');
  dir.create({ intermediates: true, idempotent: true });
  // Only the workbook being shared stays on the phone: older ones are copies of data nobody needs here.
  for (const old of dir.list()) if (old instanceof File) old.delete();
  // A demo workbook must never pass for a real one once it's been shared.
  const file = new File(dir, dataSet() === 'real' ? fileName : `DEMO_${fileName}`);
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  return file;
}

export async function shareExportFile(file: File): Promise<void> {
  await Sharing.shareAsync(file.uri, { mimeType: XLSX_MIME, UTI: 'org.openxmlformats.spreadsheetml.sheet', dialogTitle: file.name });
}
