// Pulls readable text out of an uploaded file so the AI can read it.
// PDFs with a text layer are read directly. Photos and scans need an AI provider that reads images.
// @ts-expect-error no types for the inner module
import pdfParse from "pdf-parse/lib/pdf-parse.js";

export async function extractText(fileName: string, data: Buffer): Promise<string> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pdf")) {
    try {
      const out = await pdfParse(data);
      return String(out.text ?? "");
    } catch {
      return "";
    }
  }
  if (lower.endsWith(".txt") || lower.endsWith(".md") || lower.endsWith(".csv")) return data.toString("utf8");
  return "";
}
