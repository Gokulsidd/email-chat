import asyncio
import calendar
from datetime import datetime, timezone
import json
import re
import time
from typing import Any
from uuid import UUID

import httpx

from app.core.config import get_settings
from app.core.security import validate_safe_acl_token
from app.db.models import Document, Email

# Vespa rejects illegal XML/control characters in string fields.
VESPA_ILLEGAL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffe\uffff]")
EMBEDDER_ID = "bge_base"


def parse_date_epoch(value: str | int | None, *, end_of_period: bool = False) -> int | None:
    """Parse YYYY, YYYY-MM, YYYY-MM-DD, ISO-8601, or Unix seconds into UTC epoch seconds."""
    if value is None:
        return None
    if isinstance(value, int):
        return value
    raw = str(value).strip()
    if not raw or raw.lower() in {"none", "null", "any"}:
        return None
    if raw.isdigit():
        if len(raw) == 4:
            yr = int(raw)
            dt = datetime(yr, 12, 31, 23, 59, 59, tzinfo=timezone.utc) if end_of_period else datetime(yr, 1, 1, 0, 0, 0, tzinfo=timezone.utc)
            return int(dt.timestamp())
        return int(raw)
    m_ym = re.fullmatch(r"(\d{4})-(\d{2})", raw)
    if m_ym:
        yr, mo = int(m_ym.group(1)), int(m_ym.group(2))
        if 1 <= mo <= 12:
            last_day = calendar.monthrange(yr, mo)[1]
            dt = datetime(yr, mo, last_day, 23, 59, 59, tzinfo=timezone.utc) if end_of_period else datetime(yr, mo, 1, 0, 0, 0, tzinfo=timezone.utc)
            return int(dt.timestamp())
    m_ymd = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", raw)
    if m_ymd:
        yr, mo, dy = int(m_ymd.group(1)), int(m_ymd.group(2)), int(m_ymd.group(3))
        try:
            dt = datetime(yr, mo, dy, 23, 59, 59, tzinfo=timezone.utc) if end_of_period else datetime(yr, mo, dy, 0, 0, 0, tzinfo=timezone.utc)
            return int(dt.timestamp())
        except ValueError:
            return None
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return int(dt.timestamp())
    except ValueError:
        return None


def _sanitize_vespa_text(value: str | None, max_len: int | None = None) -> str:
    if not value:
        return ""
    cleaned = VESPA_ILLEGAL_CHARS_RE.sub(" ", value)
    if max_len is not None and len(cleaned) > max_len:
        return cleaned[:max_len]
    return cleaned


def _collapse_spaces(value: str | None, max_len: int | None = None) -> str:
    cleaned = re.sub(r"\s+", " ", _sanitize_vespa_text(value)).strip()
    if max_len is not None and len(cleaned) > max_len:
        return cleaned[:max_len]
    return cleaned


class VespaServiceError(RuntimeError):
    """Raised when Vespa returns an unexpected error or cannot be reached."""


class VespaClient:
    """Pooled async HTTP client wrapping Vespa Document v1, Query, Hybrid/RAG, and Health APIs."""

    def __init__(self, timeout_seconds: float = 30.0) -> None:
        self.settings = get_settings()
        self.timeout = httpx.Timeout(timeout_seconds)
        self._client: httpx.AsyncClient | None = None

    async def start(self) -> None:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                timeout=self.timeout,
                limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
            )

    async def close(self) -> None:
        if self._client is not None and not self._client.is_closed:
            await self._client.aclose()
            self._client = None

    async def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            await self.start()
        assert self._client is not None
        return self._client

    def _doc_endpoint(self, doc_type: str, document_id: UUID | str) -> str:
        base = self.settings.vespa_url.rstrip("/")
        ns = self.settings.vespa_namespace
        return f"{base}/document/v1/{ns}/{doc_type}/docid/{document_id}"

    async def check_health(self) -> dict[str, Any]:
        started = time.perf_counter()
        query_url = f"{self.settings.vespa_url.rstrip('/')}/state/v1/health"
        config_url = f"{self.settings.vespa_config_url.rstrip('/')}/state/v1/health"
        client = await self._get_client()

        try:
            config_resp = await client.get(config_url)
            config_code = (
                config_resp.json().get("status", {}).get("code", "unknown")
                if config_resp.status_code == 200
                else f"http_{config_resp.status_code}"
            )
        except Exception as exc:
            config_code = f"error: {exc}"

        try:
            query_resp = await client.get(query_url)
            query_code = (
                query_resp.json().get("status", {}).get("code", "unknown")
                if query_resp.status_code == 200
                else f"http_{query_resp.status_code}"
            )
        except Exception as exc:
            query_code = f"error: {exc}"

        latency_ms = round((time.perf_counter() - started) * 1000, 2)
        overall_ok = config_code == "up" and query_code == "up"
        return {
            "status": "ok" if overall_ok else "degraded",
            "config_server_status": config_code,
            "query_container_status": query_code,
            "vespa_url": self.settings.vespa_url,
            "vespa_config_url": self.settings.vespa_config_url,
            "latency_ms": latency_ms,
        }

    # --- Generic Documents (`doc` schema) ---

    async def upsert_document(
        self,
        document: Document,
        *,
        security_group_ids: list[str] | None = None,
        collection_ids: list[str] | None = None,
    ) -> dict[str, Any]:
        title = _sanitize_vespa_text(document.title)
        content = _sanitize_vespa_text(document.content)
        embed_text = f"{title}\n{content[:3500]}".strip() or "empty document"

        payload = {
            "fields": {
                "id": str(document.id),
                "title": title,
                "content": content,
                "source": _sanitize_vespa_text(document.source),
                "metadata_json": json.dumps(document.doc_metadata or {}),
                "created_at": int(document.created_at.timestamp()),
                "updated_at": int(document.updated_at.timestamp()),
                "security_group_ids": list(security_group_ids or []),
                "collection_ids": list(collection_ids or []),
                "embed_text": embed_text,
            }
        }
        url = self._doc_endpoint(self.settings.vespa_document_type, document.id)
        client = await self._get_client()
        try:
            resp = await client.post(url, json=payload)
        except httpx.HTTPError as exc:
            raise VespaServiceError(f"Failed to reach Vespa at {url}: {exc}") from exc

        if resp.status_code >= 400:
            raise VespaServiceError(
                f"Vespa upsert failed ({resp.status_code}): {resp.text}"
            )
        return resp.json()

    async def partial_update_document_acls(
        self,
        document_id: UUID | str,
        security_group_ids: list[str],
        collection_ids: list[str],
    ) -> bool:
        """Fast Vespa Partial Update (PUT assign) for doc ACL attributes without re-embedding. Returns False if 404."""
        url = self._doc_endpoint(self.settings.vespa_document_type, document_id)
        payload = {
            "fields": {
                "security_group_ids": {"assign": list(security_group_ids)},
                "collection_ids": {"assign": list(collection_ids)},
            }
        }
        client = await self._get_client()
        try:
            resp = await client.put(url, params={"create": "false"}, json=payload)
        except httpx.HTTPError as exc:
            raise VespaServiceError(f"Failed to reach Vespa at {url}: {exc}") from exc

        if resp.status_code == 404:
            return False
        if resp.status_code >= 400:
            raise VespaServiceError(
                f"Vespa doc partial update failed ({resp.status_code}): {resp.text}"
            )
        return True

    async def partial_update_documents_acls_batch(
        self,
        updates: list[tuple[UUID | str, list[str], list[str]]],
        concurrency: int = 16,
    ) -> tuple[int, int, list[str]]:
        semaphore = asyncio.Semaphore(max(1, concurrency))
        updated = 0
        not_found = 0
        errors: list[str] = []

        async def _worker(doc_id: UUID | str, sgs: list[str], cols: list[str]) -> None:
            nonlocal updated, not_found
            async with semaphore:
                try:
                    ok = await self.partial_update_document_acls(doc_id, sgs, cols)
                    if ok:
                        updated += 1
                    else:
                        not_found += 1
                except VespaServiceError as exc:
                    errors.append(f"{doc_id}: {exc}")

        await asyncio.gather(*(_worker(did, sgs, cols) for did, sgs, cols in updates))
        return updated, not_found, errors

    async def delete_document(self, document_id: UUID | str) -> dict[str, Any]:
        url = self._doc_endpoint(self.settings.vespa_document_type, document_id)
        client = await self._get_client()
        try:
            resp = await client.delete(url)
        except httpx.HTTPError as exc:
            raise VespaServiceError(f"Failed to reach Vespa at {url}: {exc}") from exc

        if resp.status_code >= 400:
            raise VespaServiceError(
                f"Vespa delete failed ({resp.status_code}): {resp.text}"
            )
        return resp.json()

    def _build_sg_yql_clause(self, security_group_ids: list[str] | None) -> str | None:
        """Build a safe Vespa 8 YQL `in` filter over `security_group_ids` (fast-search attribute)."""
        if security_group_ids is None:
            return None
        safe_tokens = [validate_safe_acl_token(tok) for tok in security_group_ids if tok and tok.strip()]
        if not safe_tokens:
            raise ValueError("Empty security_group_ids filter is forbidden (fail-closed).")
        quoted = ", ".join(f'"{tok}"' for tok in dict.fromkeys(safe_tokens))
        return f"security_group_ids in ({quoted})"

    def _build_query_clause(self, ranking: str, limit: int) -> tuple[str, bool]:
        """Return (match_clause, needs_query_embedding)."""
        target_hits = max(limit * 5, 50)
        if ranking == "semantic":
            return f"({{targetHits:{target_hits}}}nearestNeighbor(embedding, q_emb))", True
        if ranking == "hybrid":
            return (
                f"(({{targetHits:{target_hits}}}nearestNeighbor(embedding, q_emb)) or userQuery())",
                True,
            )
        return "userQuery()", False

    async def search_documents(
        self,
        query: str,
        source: str | None = None,
        limit: int = 10,
        ranking: str = "hybrid",
        query_vector: list[float] | None = None,
        security_group_ids: list[str] | None = None,
    ) -> dict[str, Any]:
        doc_type = self.settings.vespa_document_type
        match_clause, needs_embed = self._build_query_clause(ranking, limit)
        clauses = [match_clause]
        sg_clause = self._build_sg_yql_clause(security_group_ids)
        if sg_clause:
            clauses.append(sg_clause)
        if source:
            escaped_source = source.replace("\\", "\\\\").replace('"', '\\"')
            clauses.append(f'source contains "{escaped_source}"')

        yql = f"select * from {doc_type} where " + " and ".join(clauses)
        body: dict[str, Any] = {
            "yql": yql,
            "query": query,
            "hits": limit,
            "ranking.profile": ranking,
            "timeout": "5s",
        }
        vector_source = "none"
        if needs_embed:
            if query_vector:
                body["input.query(q_emb)"] = {"values": query_vector}
                vector_source = "explicit_vector"
            else:
                body["input.query(q_emb)"] = f"embed({EMBEDDER_ID}, @query)"
                vector_source = "vespa_embedder"

        url = f"{self.settings.vespa_url.rstrip('/')}/search/"
        started = time.perf_counter()
        client = await self._get_client()

        try:
            resp = await client.post(url, json=body)
        except httpx.HTTPError as exc:
            raise VespaServiceError(f"Failed to query Vespa at {url}: {exc}") from exc

        latency_ms = round((time.perf_counter() - started) * 1000, 2)
        if resp.status_code >= 400:
            raise VespaServiceError(
                f"Vespa search failed ({resp.status_code}): {resp.text}"
            )

        data = resp.json()
        root = data.get("root", {})
        total_count = root.get("fields", {}).get("totalCount", 0)
        raw_hits = root.get("children", []) or []

        hits: list[dict[str, Any]] = []
        for hit in raw_hits:
            fields = hit.get("fields", {})
            raw_meta = fields.get("metadata_json") or "{}"
            try:
                parsed_meta = json.loads(raw_meta)
            except json.JSONDecodeError:
                parsed_meta = {}
            hits.append(
                {
                    "id": fields.get("id", hit.get("id", "")),
                    "relevance": hit.get("relevance", 0.0),
                    "title": fields.get("title", ""),
                    "content": fields.get("content", ""),
                    "source": fields.get("source", ""),
                    "doc_metadata": parsed_meta,
                    "security_group_ids": fields.get("security_group_ids", []) or [],
                    "collection_ids": fields.get("collection_ids", []) or [],
                    "created_at": fields.get("created_at"),
                    "updated_at": fields.get("updated_at"),
                }
            )

        return {
            "query": query,
            "ranking": ranking,
            "vector_source": vector_source,
            "total_hits": total_count,
            "latency_ms": latency_ms,
            "hits": hits,
        }

    # --- Emails (`email` schema) ---

    async def upsert_email(
        self,
        email_obj: Email,
        *,
        security_group_ids: list[str] | None = None,
        collection_ids: list[str] | None = None,
    ) -> dict[str, Any]:
        recipients: list[str] = []
        seen_recips: set[str] = set()
        for addr in (
            (email_obj.recipients_to or [])
            + (email_obj.recipients_cc or [])
            + (email_obj.recipients_bcc or [])
        ):
            clean_addr = _sanitize_vespa_text(addr, max_len=255)
            if clean_addr and clean_addr not in seen_recips:
                seen_recips.add(clean_addr)
                recipients.append(clean_addr)

        attachment_names = [
            _sanitize_vespa_text(att.filename, max_len=500)
            for att in (email_obj.attachments or [])
            if att.filename
        ]
        attachment_text_parts = [
            _sanitize_vespa_text(att.extracted_text, max_len=100_000)
            for att in (email_obj.attachments or [])
            if att.extracted_text
        ]
        attachment_text = "\n".join(attachment_text_parts)

        clean_subject = _collapse_spaces(email_obj.subject, max_len=2000)
        clean_body = _sanitize_vespa_text(email_obj.body, max_len=200_000)
        clean_sender = _sanitize_vespa_text(email_obj.sender)

        embed_sections: list[str] = []
        if clean_subject:
            embed_sections.append(f"Subject: {clean_subject}")
        if clean_sender:
            embed_sections.append(f"From: {clean_sender}")
        if attachment_names:
            embed_sections.append("Attachments: " + ", ".join(attachment_names[:10]))
        if clean_body:
            embed_sections.append(clean_body[:3000])
        if attachment_text:
            embed_sections.append(attachment_text[:1000])
        embed_text = "\n".join(embed_sections).strip() or "empty email"

        payload = {
            "fields": {
                "id": str(email_obj.id),
                "source_system": _sanitize_vespa_text(email_obj.source_system),
                "source_file": _sanitize_vespa_text(email_obj.source_file),
                "message_id": _sanitize_vespa_text(email_obj.message_id),
                "mailbox": _sanitize_vespa_text(email_obj.mailbox),
                "folder": _sanitize_vespa_text(email_obj.folder),
                "sender": clean_sender,
                "recipients": recipients,
                "subject": clean_subject,
                "body": clean_body,
                "has_attachments": bool(email_obj.has_attachments),
                "attachment_names": attachment_names,
                "attachment_text": attachment_text,
                "sent_at": int(email_obj.sent_at.timestamp()) if email_obj.sent_at else 0,
                "security_group_ids": list(security_group_ids or []),
                "collection_ids": list(collection_ids or []),
                "metadata_json": _sanitize_vespa_text(
                    json.dumps(email_obj.headers_metadata or {}, default=str),
                    max_len=32_000,
                ),
                "embed_text": embed_text,
            }
        }
        url = self._doc_endpoint(self.settings.vespa_email_type, email_obj.id)
        client = await self._get_client()
        try:
            resp = await client.post(url, json=payload)
        except httpx.HTTPError as exc:
            raise VespaServiceError(f"Failed to reach Vespa at {url}: {exc}") from exc

        if resp.status_code >= 400:
            raise VespaServiceError(
                f"Vespa email upsert failed ({resp.status_code}): {resp.text}"
            )
        return resp.json()

    async def upsert_emails_batch(
        self,
        emails: list[Email],
        concurrency: int = 8,
        *,
        acls_by_email_id: dict[UUID, tuple[list[str], list[str]]] | None = None,
    ) -> tuple[list[UUID], list[str]]:
        semaphore = asyncio.Semaphore(max(1, concurrency))
        synced_ids: list[UUID] = []
        errors: list[str] = []

        async def _worker(item: Email) -> None:
            async with semaphore:
                try:
                    cols, sgs = (
                        acls_by_email_id.get(item.id, ([], []))
                        if acls_by_email_id is not None
                        else ([], [])
                    )
                    await self.upsert_email(
                        item,
                        security_group_ids=sgs,
                        collection_ids=cols,
                    )
                    synced_ids.append(item.id)
                except VespaServiceError as exc:
                    errors.append(f"{item.id}: {exc}")

        await asyncio.gather(*(_worker(e) for e in emails))
        return synced_ids, errors

    async def partial_update_email_acls(
        self,
        email_id: UUID | str,
        security_group_ids: list[str],
        collection_ids: list[str],
    ) -> bool:
        """Fast Vespa Partial Update (PUT assign) for email ACL attributes without re-embedding. Returns False if 404."""
        url = self._doc_endpoint(self.settings.vespa_email_type, email_id)
        payload = {
            "fields": {
                "security_group_ids": {"assign": list(security_group_ids)},
                "collection_ids": {"assign": list(collection_ids)},
            }
        }
        client = await self._get_client()
        try:
            resp = await client.put(url, params={"create": "false"}, json=payload)
        except httpx.HTTPError as exc:
            raise VespaServiceError(f"Failed to reach Vespa at {url}: {exc}") from exc

        if resp.status_code == 404:
            return False
        if resp.status_code >= 400:
            raise VespaServiceError(
                f"Vespa email partial update failed ({resp.status_code}): {resp.text}"
            )
        return True

    async def partial_update_emails_acls_batch(
        self,
        updates: list[tuple[UUID | str, list[str], list[str]]],
        concurrency: int = 16,
    ) -> tuple[int, int, list[str]]:
        semaphore = asyncio.Semaphore(max(1, concurrency))
        updated = 0
        not_found = 0
        errors: list[str] = []

        async def _worker(email_id: UUID | str, sgs: list[str], cols: list[str]) -> None:
            nonlocal updated, not_found
            async with semaphore:
                try:
                    ok = await self.partial_update_email_acls(email_id, sgs, cols)
                    if ok:
                        updated += 1
                    else:
                        not_found += 1
                except VespaServiceError as exc:
                    errors.append(f"{email_id}: {exc}")

        await asyncio.gather(*(_worker(eid, sgs, cols) for eid, sgs, cols in updates))
        return updated, not_found, errors

    async def search_emails(
        self,
        query: str,
        sender: str | None = None,
        recipient: str | None = None,
        mailbox: str | None = None,
        folder: str | None = None,
        has_attachments: bool | None = None,
        date_from: str | int | None = None,
        date_to: str | int | None = None,
        limit: int = 10,
        ranking: str = "hybrid",
        snippet_chars: int = 300,
        deduplicate: bool = True,
        query_vector: list[float] | None = None,
        security_group_ids: list[str] | None = None,
    ) -> dict[str, Any]:
        doc_type = self.settings.vespa_email_type
        fetch_hits = min(limit * 4, 200) if deduplicate else limit
        clean_query = (query or "").strip()
        clauses: list[str] = []
        needs_embed = False

        if clean_query:
            match_clause, needs_embed = self._build_query_clause(ranking, fetch_hits)
            clauses.append(match_clause)

        sg_clause = self._build_sg_yql_clause(security_group_ids)
        if sg_clause:
            clauses.append(sg_clause)

        if sender:
            # Convert "Phillip Allen" -> "phillip.*allen" or "Muthu" -> "muthu" for case-insensitive substring match on Vespa attribute.
            sender_tokens = [re.escape(tok) for tok in sender.strip().lower().split() if tok]
            if sender_tokens:
                sender_pattern = ".*".join(sender_tokens).replace("\\", "\\\\").replace('"', '\\"')
                clauses.append(f'sender matches "{sender_pattern}"')
        if recipient:
            recip_tokens = [re.escape(tok) for tok in recipient.strip().lower().split() if tok]
            if recip_tokens:
                recip_pattern = ".*".join(recip_tokens).replace("\\", "\\\\").replace('"', '\\"')
                clauses.append(f'recipients matches "{recip_pattern}"')
        if mailbox:
            esc = mailbox.replace("\\", "\\\\").replace('"', '\\"')
            clauses.append(f'mailbox contains "{esc}"')
        if folder:
            esc = folder.replace("\\", "\\\\").replace('"', '\\"')
            clauses.append(f'folder contains "{esc}"')
        if has_attachments is not None:
            clauses.append(f"has_attachments = {'true' if has_attachments else 'false'}")
        from_epoch = parse_date_epoch(date_from, end_of_period=False)
        if from_epoch is not None:
            clauses.append(f"sent_at >= {from_epoch}")
        to_epoch = parse_date_epoch(date_to, end_of_period=True)
        if to_epoch is not None:
            clauses.append(f"sent_at <= {to_epoch}")

        if not clauses:
            clauses.append("true")

        yql = f"select * from {doc_type} where " + " and ".join(clauses)
        if not clean_query:
            yql += " order by sent_at desc"

        effective_ranking = ranking if clean_query else "unranked"
        body: dict[str, Any] = {
            "yql": yql,
            "hits": fetch_hits,
            "ranking.profile": effective_ranking,
            "timeout": "5s",
        }
        if clean_query:
            body["query"] = clean_query
        vector_source = "none"
        if needs_embed and clean_query:
            if query_vector:
                body["input.query(q_emb)"] = {"values": query_vector}
                vector_source = "explicit_vector"
            else:
                body["input.query(q_emb)"] = f"embed({EMBEDDER_ID}, @query)"
                vector_source = "vespa_embedder"

        url = f"{self.settings.vespa_url.rstrip('/')}/search/"
        started = time.perf_counter()
        client = await self._get_client()

        try:
            resp = await client.post(url, json=body)
        except httpx.HTTPError as exc:
            raise VespaServiceError(f"Failed to query Vespa at {url}: {exc}") from exc

        latency_ms = round((time.perf_counter() - started) * 1000, 2)
        if resp.status_code >= 400:
            raise VespaServiceError(
                f"Vespa email search failed ({resp.status_code}): {resp.text}"
            )

        data = resp.json()
        root = data.get("root", {})
        total_count = root.get("fields", {}).get("totalCount", 0)
        raw_hits = root.get("children", []) or []

        hits: list[dict[str, Any]] = []
        dedup_index: dict[str, dict[str, Any]] = {}

        for hit in raw_hits:
            fields = hit.get("fields", {})
            body_text = fields.get("body", "") or ""
            msg_id = (fields.get("message_id") or "").strip()
            subject = fields.get("subject", "") or ""
            sender_val = fields.get("sender", "") or ""
            sent_at_val = fields.get("sent_at")
            folder_val = fields.get("folder", "") or ""

            # Enron/Exchange copies in different folders often share subject+sender+sent_at even if Message-ID differs per PST export.
            if msg_id:
                dedup_key = f"mid:{msg_id}"
            else:
                dedup_key = f"sig:{sender_val.lower()}|{subject.lower()}|{sent_at_val}"
            # Also catch identical content copies across folders that received different JavaMail IDs.
            content_sig = f"csig:{sender_val.lower()}|{subject.lower()}|{sent_at_val}|{len(body_text)}"

            if deduplicate:
                existing = dedup_index.get(dedup_key) or dedup_index.get(content_sig)
                if existing is not None:
                    if folder_val and folder_val != existing["folder"] and folder_val not in existing["duplicate_folders"]:
                        existing["duplicate_folders"].append(folder_val)
                    continue

            record = {
                "id": fields.get("id", hit.get("id", "")),
                "message_id": msg_id or None,
                "relevance": hit.get("relevance", 0.0),
                "source_system": fields.get("source_system", ""),
                "source_file": fields.get("source_file", ""),
                "mailbox": fields.get("mailbox", ""),
                "folder": folder_val,
                "sender": sender_val,
                "recipients": fields.get("recipients", []) or [],
                "subject": subject,
                "body_preview": body_text[:snippet_chars],
                "has_attachments": bool(fields.get("has_attachments", False)),
                "attachment_names": fields.get("attachment_names", []) or [],
                "security_group_ids": fields.get("security_group_ids", []) or [],
                "collection_ids": fields.get("collection_ids", []) or [],
                "duplicate_folders": [],
                "sent_at": sent_at_val,
            }
            if deduplicate:
                dedup_index[dedup_key] = record
                dedup_index[content_sig] = record
            hits.append(record)
            if len(hits) >= limit:
                break

        return {
            "query": query,
            "ranking": ranking,
            "vector_source": vector_source,
            "deduplicated": deduplicate,
            "total_hits": total_count,
            "latency_ms": latency_ms,
            "hits": hits,
        }

    # --- Unified RAG Retrieval (`email` + `doc`) ---

    async def retrieve_for_rag(
        self,
        query: str,
        mode: str = "hybrid",
        sources: list[str] | None = None,
        top_k: int = 5,
        sender: str | None = None,
        recipient: str | None = None,
        mailbox: str | None = None,
        folder: str | None = None,
        has_attachments: bool | None = None,
        date_from: str | int | None = None,
        date_to: str | int | None = None,
        doc_source: str | None = None,
        max_snippet_chars: int = 1200,
        query_vector: list[float] | None = None,
        security_group_ids: list[str] | None = None,
    ) -> dict[str, Any]:
        active_sources = sources or ["email", "doc"]
        started = time.perf_counter()

        tasks: list[tuple[str, Any]] = []
        if "email" in active_sources:
            tasks.append(
                (
                    "email",
                    self.search_emails(
                        query=query,
                        sender=sender,
                        recipient=recipient,
                        mailbox=mailbox,
                        folder=folder,
                        has_attachments=has_attachments,
                        date_from=date_from,
                        date_to=date_to,
                        limit=top_k,
                        ranking=mode,
                        snippet_chars=max_snippet_chars,
                        deduplicate=True,
                        query_vector=query_vector,
                        security_group_ids=security_group_ids,
                    ),
                )
            )
        if "doc" in active_sources and not sender and not recipient and (query or "").strip():
            tasks.append(
                (
                    "doc",
                    self.search_documents(
                        query=query,
                        source=doc_source,
                        limit=top_k,
                        ranking=mode,
                        query_vector=query_vector,
                        security_group_ids=security_group_ids,
                    ),
                )
            )

        results = await asyncio.gather(*(coro for _, coro in tasks))

        total_candidates = 0
        merged: list[dict[str, Any]] = []

        for (src_kind, _), res in zip(tasks, results):
            total_candidates += res["total_hits"]
            if src_kind == "email":
                for hit in res["hits"]:
                    merged.append(
                        {
                            "source_type": "email",
                            "source_system": hit["source_system"] or "enron_csv",
                            "document_id": hit["id"],
                            "title": hit["subject"] or "(no subject)",
                            "content_snippet": hit["body_preview"][:max_snippet_chars],
                            "score": hit["relevance"],
                            "sender": hit["sender"] or None,
                            "recipients": hit["recipients"],
                            "sent_at": hit["sent_at"],
                            "attachment_names": hit["attachment_names"],
                            "metadata": {
                                "message_id": hit.get("message_id"),
                                "source_file": hit["source_file"],
                                "mailbox": hit["mailbox"],
                                "folder": hit["folder"],
                                "has_attachments": hit["has_attachments"],
                                "duplicate_folders": hit.get("duplicate_folders", []),
                            },
                        }
                    )
            else:
                for hit in res["hits"]:
                    merged.append(
                        {
                            "source_type": "doc",
                            "source_system": hit["source"] or "manual",
                            "document_id": hit["id"],
                            "title": hit["title"],
                            "content_snippet": (hit["content"] or "")[:max_snippet_chars],
                            "score": hit["relevance"],
                            "sender": None,
                            "recipients": [],
                            "sent_at": hit.get("created_at"),
                            "attachment_names": [],
                            "metadata": hit.get("doc_metadata") or {},
                        }
                    )

        merged.sort(key=lambda item: item["score"], reverse=True)
        top_items = merged[:top_k]
        for idx, item in enumerate(top_items, start=1):
            item["citation_id"] = f"C{idx}"

        latency_ms = round((time.perf_counter() - started) * 1000, 2)
        return {
            "query": query,
            "mode": mode,
            "sources_queried": active_sources,
            "total_candidates": total_candidates,
            "latency_ms": latency_ms,
            "contexts": top_items,
        }


vespa_client = VespaClient()
