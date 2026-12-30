import { Capacitor } from "@capacitor/core";
import { Filesystem, Directory, Encoding } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

export function sanitizeFileName(name: string): string {
  return name.replace(/[/\\:*?"<>|]/g, "_").trim() || `ayvelin_export_${Date.now()}`;
}

export async function exportWorkbookFile(
  xlsxModule: { write: Function; writeFile: Function },
  wb: any,
  filename: string
): Promise<void> {
  const safeName = sanitizeFileName(filename);

  if (Capacitor.isNativePlatform()) {
    const base64Data = xlsxModule.write(wb, { type: "base64", bookType: "xlsx" });
    const fileResult = await Filesystem.writeFile({
      path: safeName,
      data: base64Data,
      directory: Directory.Cache,
    });
    await Share.share({
      title: safeName,
      url: fileResult.uri,
      dialogTitle: "Excel faylını yadda saxla və ya paylaş",
    });
    return;
  }

  xlsxModule.writeFile(wb, safeName);
}

export async function exportTextFile(
  content: string,
  filename: string,
  mimeType = "text/plain;charset=utf-8"
): Promise<void> {
  const safeName = sanitizeFileName(filename);

  if (Capacitor.isNativePlatform()) {
    const fileResult = await Filesystem.writeFile({
      path: safeName,
      data: content,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    await Share.share({
      title: safeName,
      url: fileResult.uri,
      dialogTitle: "Faylı yadda saxla və ya paylaş",
    });
    return;
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = safeName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function printOrShareHtmlDocument(
  html: string,
  title: string,
  filename: string
): Promise<void> {
  const safeName = sanitizeFileName(filename.endsWith(".html") ? filename : `${filename}.html`);

  if (Capacitor.isNativePlatform()) {
    const fileResult = await Filesystem.writeFile({
      path: safeName,
      data: html,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    await Share.share({
      title,
      url: fileResult.uri,
      dialogTitle: "Sənədi aç və ya çap et",
    });
    return;
  }

  const printWindow = window.open("", "_blank");
  if (!printWindow) return;
  printWindow.document.write(html);
  printWindow.document.close();
}
