"""Binary document & attachment text extractors plus overlapping text chunker."""

from io import BytesIO
import logging
import mimetypes
from pathlib import Path
import re

from docx import Document as DocxDocument
from openpyxl import load_workbook
from pypdf import PdfReader

logger = logging.getLogger(__name__)

TEXT_EXTENSIONS = {".txt", ".md", ".csv", ".json", ".xml", ".html", ".htm", ".log", ".yaml", ".yml"}
MAX_EXTRACTED_CHARS = 250_000


def _clean_extracted(text: str, max_chars: int = MAX_EXTRACTED_CHARS) -> str:
    cleaned = text.replace("\x00", "")
    cleaned = re.sub(r"\r\n?", "\n", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    if len(cleaned) > max_chars:
        return cleaned[:max_chars]
    return cleaned


def extract_text_from_bytes(
    filename: str,
    data: bytes,
    content_type: str | None = None,
) -> tuple[str, str, dict]:
    """Extract plain text from PDF, DOCX, XLSX, or text-based binary payloads.

    Returns (extracted_text, resolved_content_type, extraction_metadata).
    """
    ext = Path(filename or "").suffix.lower()
    guessed_mime, _ = mimetypes.guess_type(filename or "")
    mime = (content_type or guessed_mime or "application/octet-stream").lower()

    if not data:
        return "", mime, {"extractor": "empty", "char_count": 0}

    try:
        if ext == ".pdf" or mime == "application/pdf":
            reader = PdfReader(BytesIO(data))
            pages = [page.extract_text() or "" for page in reader.pages]
            text = _clean_extracted("\n\n".join(pages))
            return text, "application/pdf", {
                "extractor": "pypdf",
                "page_count": len(reader.pages),
                "char_count": len(text),
            }

        if ext == ".docx" or mime == "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
            doc = DocxDocument(BytesIO(data))
            parts = [p.text for p in doc.paragraphs if p.text.strip()]
            for table in doc.tables:
                for row in table.rows:
                    row_text = " | ".join(cell.text.strip() for cell in row.cells if cell.text.strip())
                    if row_text:
                        parts.append(row_text)
            text = _clean_extracted("\n".join(parts))
            return text, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", {
                "extractor": "python-docx",
                "paragraph_count": len(doc.paragraphs),
                "table_count": len(doc.tables),
                "char_count": len(text),
            }

        if ext in {".xlsx", ".xlsm"} or mime == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
            wb = load_workbook(BytesIO(data), read_only=True, data_only=True)
            lines: list[str] = []
            sheet_names = list(wb.sheetnames)
            for name in sheet_names:
                ws = wb[name]
                lines.append(f"[Sheet: {name}]")
                for row in ws.iter_rows(values_only=True):
                    vals = [str(v).strip() for v in row if v is not None and str(v).strip()]
                    if vals:
                        lines.append(" | ".join(vals))
            wb.close()
            text = _clean_extracted("\n".join(lines))
            return text, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", {
                "extractor": "openpyxl",
                "sheets": sheet_names,
                "char_count": len(text),
            }

        if ext in TEXT_EXTENSIONS or mime.startswith("text/") or mime in {"application/json", "application/xml"}:
            text = _clean_extracted(data.decode("utf-8", errors="replace"))
            return text, mime, {
                "extractor": "utf8_text",
                "char_count": len(text),
            }

        return "", mime, {
            "extractor": "unsupported_binary",
            "char_count": 0,
            "extension": ext,
        }
    except Exception as exc:
        logger.warning("Text extraction failed for %s (%s): %s", filename, mime, exc)
        return "", mime, {
            "extractor": "error",
            "error": str(exc)[:300],
            "char_count": 0,
        }


def chunk_text(text: str, chunk_size: int = 1200, overlap: int = 200) -> list[str]:
    """Split long document text into overlapping chunks along natural boundaries."""
    cleaned = text.strip()
    if not cleaned:
        return []
    if len(cleaned) <= chunk_size:
        return [cleaned]

    chunks: list[str] = []
    step = max(1, chunk_size - overlap)
    start = 0
    length = len(cleaned)

    while start < length:
        end = min(length, start + chunk_size)
        if end < length:
            # Prefer breaking on paragraph or sentence/space boundary near the end of window.
            split_at = cleaned.rfind("\n\n", start + int(chunk_size * 0.5), end)
            if split_at == -1:
                split_at = cleaned.rfind(". ", start + int(chunk_size * 0.5), end)
                if split_at != -1:
                    split_at += 1
            if split_at == -1:
                split_at = cleaned.rfind(" ", start + int(chunk_size * 0.5), end)
            if split_at != -1 and split_at > start:
                end = split_at
        piece = cleaned[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= length:
            break
        start = max(end - overlap, start + step // 2)

    return chunks
