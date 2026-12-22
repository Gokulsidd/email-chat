"""Demo-safe, zero-contamination seeder for the AI Task Management OS.

Populates ONLY the isolated `task_emails`, `tasks`, `task_activity`, and
`task_linked_documents` tables. NEVER writes to `emails`, `documents`,
`security_groups`, `collections`, or Vespa.

Usage (inside Docker API container or local venv):
    python scripts/seed_tasks.py
    python scripts/seed_tasks.py --reset
"""

from __future__ import annotations

import argparse
import asyncio
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import delete, func, select

from app.db.models import Document
from app.db.session import AsyncSessionLocal, engine, init_db
from app.db.task_models import (
    Task,
    TaskActionProposal,
    TaskActivity,
    TaskEmail,
    TaskLinkedDocument,
)
from app.services.task_service import (
    DEPARTMENT_SECURITY_GROUPS,
    ROSTER_BY_USERNAME,
    SLA_HOURS_BY_PRIORITY,
)


def _build_realistic_scenarios() -> list[dict[str, Any]]:
    """48 authentic XECTEC / CORIENT multi-department operational email tasks."""
    return [
        # =====================================================================
        # SIGNATURE SCENARIOS (TSK-1001 .. TSK-1010)
        # =====================================================================
        {
            "key": "TSK-1001",
            "title": "URGENT: Wire Batch #WR-4491 ($485,000) Held Before 4:00 PM Cutoff",
            "client_org": "Apex Institutional Custody",
            "sender_name": "Daniel Brooks",
            "sender_email": "d.brooks@apexcustody.com",
            "to": ["payments@xectec.in", "treasury@corient-ops.com"],
            "cc": ["priya.menon@xectec.io", "ananya@xectec.in"],
            "department": "Payment Teams",
            "team": "Finance Team",
            "owner": "priya",
            "assignee": "ananya",
            "status": "in_progress",
            "priority": "critical",
            "created_days_ago": 5,
            "due_days_offset": -4,  # 4 days overdue (4-10 Days bucket)
            "tags": ["wire-cutoff", "high-value", "dual-control"],
            "ai_handoff_summary": "Custody desk flagged missing beneficiary BIC confirmation on $485k wire batch #WR-4491. Ananya verified callback #1; awaiting secondary treasury release.",
            "body": (
                "Hi Treasury & Payment Team,\n\n"
                "Wire Batch #WR-4491 totaling $485,000.00 for Corient Client Trust Account #88219 has been placed on compliance hold by our clearing intermediary due to an unverified intermediary BIC code.\n\n"
                "Unless we receive signed dual-control confirmation and updated SWIFT MT103 routing instructions before the 4:00 PM EST Fedwire cutoff, settlement will roll to T+1 and trigger a late-delivery penalty under our Custody SLA.\n\n"
                "Please confirm callback verification status immediately.\n\n"
                "Best regards,\nDaniel Brooks\nVP Wire Operations, Apex Institutional Custody"
            ),
            "thread": [
                {
                    "direction": "inbound",
                    "sender_name": "Daniel Brooks",
                    "sender_email": "d.brooks@apexcustody.com",
                    "hours_after": 0,
                    "body": "Wire Batch #WR-4491 ($485,000.00) is on hold pending intermediary BIC confirmation before 4:00 PM EST cutoff. Please treat as Sev-1.",
                },
                {
                    "direction": "outbound",
                    "sender_name": "Priya Menon",
                    "sender_email": "priya.menon@xectec.io",
                    "hours_after": 2,
                    "body": "Daniel — escalated internally to Ananya Iyer on our Finance/Treasury desk. We are pulling the signed wire instruction pack from Laserfiche now.",
                },
                {
                    "direction": "inbound",
                    "sender_name": "Daniel Brooks",
                    "sender_email": "d.brooks@apexcustody.com",
                    "hours_after": 18,
                    "body": "Following up — we still do not see the countersigned MT103 release in our portal. Please confirm ETA.",
                },
            ],
            "attachments": [
                {
                    "filename": "WR-4491_MT103_Hold_Notice.pdf",
                    "content_type": "application/pdf",
                    "size_bytes": 248120,
                    "summary": "SWIFT MT103 compliance hold notice specifying intermediary BIC mismatch on $485,000 trust transfer.",
                }
            ],
            "activities": [
                ("created", "priya", {}, {"status": "open", "team": "Finance Team"}, "Auto-created from Payment Teams inbox", 0, False, 120),
                ("handoff", "priya", {"assignee": "Priya Menon"}, {"assignee": "Ananya Iyer", "status": "in_progress"}, "Handed to Ananya for dual-control callback & SWIFT release", 140, True, 96),
            ],
        },
        {
            "key": "TSK-1002",
            "title": "Client Portal Document Pack Export Returning 502 Bad Gateway",
            "client_org": "Corient Family Office",
            "sender_name": "Rachel Alvarez",
            "sender_email": "ralvarez@corientwealth.com",
            "to": ["support@xectec.in", "issuespc@xectec.in"],
            "cc": ["arjun.rao@xectec.io", "karthik@xectec.in"],
            "department": "IssuesPC",
            "team": "DevOps",
            "owner": "meera",
            "assignee": "karthik",
            "status": "in_progress",
            "priority": "critical",
            "created_days_ago": 3,
            "due_days_offset": -2,  # 2 days overdue (1-3 Days)
            "tags": ["production-incident", "502-error", "document-pack"],
            "ai_handoff_summary": "PDF bundler worker OOM-killed on 40+ page quarterly Document Packs; Karthik increasing ingress timeout and worker memory limits.",
            "body": (
                "Hello XecTec Production Support,\n\n"
                "Since 08:45 AM today, multiple Relationship Managers at Corient Wealth are getting HTTP 502 Bad Gateway errors whenever generating the Q4 Consolidated Client Document Pack (>30 attachments).\n\n"
                "We have 14 client board meetings scheduled tomorrow morning and cannot download statements. Attached is the HAR trace from Chrome DevTools showing the timeout at /api/v2/document-pack/render after 60.0s.\n\n"
                "Please prioritize immediately.\n\nRachel Alvarez\nDirector of Client Reporting, Corient Family Office"
            ),
            "attachments": [
                {
                    "filename": "HAR_Trace_502_DocumentPack.har",
                    "content_type": "application/json",
                    "size_bytes": 412900,
                    "summary": "Network trace showing nginx upstream timeout at 60s during PDF merge endpoint call.",
                }
            ],
            "activities": [
                ("created", "meera", {}, {"status": "open", "team": "Support Team"}, "Logged as Critical IssuesPC incident", 0, False, 72),
                ("handoff", "meera", {"team": "Support Team", "assignee": "Meera Krishnan"}, {"team": "DevOps", "assignee": "Karthik Subramanian", "status": "in_progress"}, "Reproduced 502 on packs >35MB; handed to DevOps for container memory + proxy timeout fix", 190, True, 48),
            ],
        },
        {
            "key": "TSK-1003",
            "title": "RE: TASK MANAGEMENT REPLY TESTING — Accounting Thread Sync Audit",
            "client_org": "Silicon Hominids / XecTec QA",
            "sender_name": "Kavitha R",
            "sender_email": "kavithaR@siliconhominids.in",
            "to": ["Accounting@xectec.in"],
            "cc": ["kavitham719@gmail.com", "muthu@xectec.in"],
            "department": "Accounting",
            "team": "QA Testing Team",
            "owner": "kavitha",
            "assignee": "parthipan",
            "status": "in_progress",
            "priority": "medium",
            "created_days_ago": 11,
            "due_days_offset": -7,  # 7 days overdue (4-10 Days)
            "tags": ["reply-threading", "regression", "accounting"],
            "ai_handoff_summary": "Outbound reply tracking ID (01OVQWWVGUS5ZTOF3BS5EI2Q75ZOIQNY6K) verified on Exchange; Parthipan completing final UAT sign-off before handoff to UI Dev.",
            "body": (
                "Hi Team,\n\n"
                "Reply to TASK MANAGEMENT REPLY TESTING 01OVQWWVGUS5ZTOF3BS5EI2Q75ZOIQNY6K.\n\n"
                "We verified that inbound Accounting emails link back into the parent task when the tracking token is preserved in the subject line. However, when a user replies from Outlook Web with an inline attachment, the CC recipients were dropped in Task History.\n\n"
                "Please validate the patch and assign back to UI Dev once QA regression passes.\n\nRegards,\nKavitha R"
            ),
            "activities": [
                ("created", "muthu", {}, {"status": "open", "team": "UI Dev Team"}, "Created from Accounting reply verification thread", 0, False, 260),
                ("handoff", "muthu", {"team": "UI Dev Team", "assignee": "Muthu Krishnan"}, {"team": "QA Testing Team", "assignee": "Parthipan Subramani", "status": "in_progress"}, "Deployed CC header fix to staging; handed off to Parthipan for QA validation", 4200, False, 140),
            ],
        },
        {
            "key": "TSK-1004",
            "title": "Q4 Advisory Fee Reconciliation Discrepancy — Invoice #INV-2026-8841 ($62,400 Variance)",
            "client_org": "Corient Family Office",
            "sender_name": "Marcus Vance",
            "sender_email": "mvance@corientwealth.com",
            "to": ["Accounting@xectec.in"],
            "cc": ["priya.menon@xectec.io", "kavitha@xectec.in"],
            "department": "Accounting",
            "team": "API Developers",
            "owner": "priya",
            "assignee": "arjun",
            "status": "in_progress",
            "priority": "high",
            "created_days_ago": 19,
            "due_days_offset": -15,  # 15 days overdue (2-5 Weeks)
            "tags": ["invoice-dispute", "billing-engine", "reconciliation"],
            "ai_handoff_summary": "Support & Accounts confirmed $62,400 double-accrual came from a duplicate billing webhook retry on Dec 2. Arjun patching idempotency key; ready to hand off to QA & Accounts.",
            "body": (
                "Hi Accounting Team,\n\n"
                "During our Q4 close review, we spotted a $62,400.00 variance on Invoice #INV-2026-8841 for Tier-2 Private Equity custody fees. It appears November's management fee line item was billed twice after your billing sync rerun.\n\n"
                "Attached is our line-by-line Excel reconciliation schedule. Please issue a corrected credit memo and confirm root cause so our external auditors can sign off on Q4 close.\n\n"
                "Regards,\nMarcus Vance\nController, Corient Family Office"
            ),
            "attachments": [
                {
                    "filename": "INV-2026-8841_Fee_Reconciliation.xlsx",
                    "content_type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    "size_bytes": 94320,
                    "summary": "Spreadsheet contrasting expected $187,200 fee against billed $249,600 showing duplicate Nov line item.",
                }
            ],
            "activities": [
                ("created", "kavitha", {}, {"status": "open", "team": "Support Team"}, "Received client billing variance email with reconciliation spreadsheet", 0, False, 456),
                ("handoff", "meera", {"team": "Support Team", "assignee": "Meera Krishnan"}, {"team": "Accounts Team", "assignee": "Kavitha Rathnavel"}, "Verified duplicate journal entry #JE-99041; routed to Accounts Team", 1440, False, 400),
                ("handoff", "kavitha", {"team": "Accounts Team", "assignee": "Kavitha Rathnavel"}, {"team": "API Developers", "assignee": "Arjun Rao", "status": "in_progress"}, "Traced duplicate entry to billing webhook retry; handed to Arjun for API idempotency fix", 5760, True, 240),
            ],
        },
        {
            "key": "TSK-1005",
            "title": "Vendor Bank Detail Change & MSA Amendment Compliance Sign-Off",
            "client_org": "Meridian Cloud Partners",
            "sender_name": "Elena Rostova",
            "sender_email": "erostova@meridiancloud.io",
            "to": ["Accounting@xectec.in", "procurement@xectec.in"],
            "cc": ["priya.menon@xectec.io"],
            "department": "Accounting",
            "team": "Finance Team",
            "owner": "priya",
            "assignee": "priya",
            "status": "open",
            "priority": "high",
            "created_days_ago": 6,
            "due_days_offset": -1,  # 1 day overdue (1-3 Days)
            "tags": ["vendor-compliance", "document-pack", "bank-change", "msa"],
            "ai_handoff_summary": "Vendor submitted updated ACH routing and MSA Schedule B discount addendum. Requires linking Procurement Policy & MSA from Laserfiche/OneDrive before Finance approval.",
            "body": (
                "Dear XecTec Accounts Payable & Legal,\n\n"
                "Effective next billing cycle, Meridian Cloud Partners is migrating our corporate treasury account to Silicon Valley Commercial Bank. Attached please find our updated W-9, signed voided check letter, and MSA Schedule B renewal terms reflecting a 14% volume discount and 99.95% uptime SLA.\n\n"
                "Please confirm compliance verification against your internal procurement policy so we can finalize the Q1 invoice cycle without interruption.\n\n"
                "Kind regards,\nElena Rostova\nVP Commercial Operations, Meridian Cloud Partners"
            ),
            "attachments": [
                {
                    "filename": "Meridian_W9_Bank_Change_Packet.pdf",
                    "content_type": "application/pdf",
                    "size_bytes": 512040,
                    "summary": "Signed IRS W-9, bank letterhead routing confirmation, and MSA Schedule B renewal addendum.",
                }
            ],
            "activities": [
                ("created", "priya", {}, {"status": "open", "team": "Finance Team", "assignee": "Priya Menon"}, "High-risk vendor bank change flagged for dual-control & Laserfiche policy verification", 0, False, 144),
            ],
            "link_doc_hint": "policy",
        },
        {
            "key": "TSK-1006",
            "title": "CR-412: Automated Q1 Executive Document Pack Template & Scheduled Delivery",
            "client_org": "Vanguardia Wealth Management",
            "sender_name": "Sophia Chen",
            "sender_email": "schen@vanguardiawealth.com",
            "to": ["cr-intake@xectec.in", "gokul.nair@xectec.io"],
            "cc": ["muthu@xectec.in", "arjun.rao@xectec.io"],
            "department": "Issues_CR",
            "team": "UI Dev Team",
            "owner": "gokul",
            "assignee": "gokul",
            "status": "in_progress",
            "priority": "high",
            "created_days_ago": 8,
            "due_days_offset": 4,  # On track
            "tags": ["change-request", "document-pack", "multi-team"],
            "ai_handoff_summary": "High-visibility client CR requiring UI PDF cover designer, API batch zip endpoint, and QA regression sign-off before Q1 close.",
            "body": (
                "Hi Gokul & XecTec Product Engineering,\n\n"
                "Following our quarterly business review, Vanguardia Wealth would like to formally submit Change Request CR-412 for our Q1 client reporting cycle:\n"
                "1. Branded executive cover sheet + dynamic table of contents in the Document Pack UI.\n"
                "2. Scheduled API job to bundle tax forms, portfolio PDFs, and fee invoices on the 5th business day.\n"
                "3. Audit receipt showing exact download timestamps per family office member.\n\n"
                "Please break this down across UI, API, and QA and confirm delivery dates.\n\nThanks,\nSophia Chen\nHead of Operations, Vanguardia Wealth"
            ),
            "attachments": [
                {
                    "filename": "CR-412_Vanguardia_DocumentPack_Spec_v2.docx",
                    "content_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    "size_bytes": 184220,
                    "summary": "Functional spec with mockups for branded cover page, TOC layout, and audit receipt schema.",
                }
            ],
            "subtasks": [
                {"title": "Build branded cover-page & TOC layout in Document Pack UI", "team": "UI Dev Team", "assignee": "muthu", "status": "in_progress", "priority": "high"},
                {"title": "Implement scheduled batch Document Pack bundler API endpoint", "team": "API Developers", "assignee": "arjun", "status": "open", "priority": "high"},
                {"title": "Execute end-to-end UAT & PDF fidelity check across 50-doc bundle", "team": "QA Testing Team", "assignee": "parthipan", "status": "unassigned", "priority": "medium"},
            ],
            "activities": [
                ("created", "gokul", {}, {"status": "open", "team": "UI Dev Team"}, "Scoped CR-412 from Vanguardia QBR intake email", 0, False, 192),
                ("subtask_created", "gokul", {}, {"subtasks": 3}, "Decomposed CR-412 across UI Dev, API Developers, and QA Testing Team", 60, True, 180),
            ],
        },
        {
            "key": "TSK-1007",
            "title": "Waiting Client Sign-Off: Multi-Entity Tax Withholding Certificate Update (W-8BEN-E)",
            "client_org": "Helios Capital Partners",
            "sender_name": "Henrik Lindqvist",
            "sender_email": "hlindqvist@helioscap.eu",
            "to": ["Accounting@xectec.in"],
            "cc": ["kavitha@xectec.in"],
            "department": "Accounting",
            "team": "Accounts Team",
            "owner": "kavitha",
            "assignee": "kavitha",
            "status": "waiting_confirmation",
            "priority": "high",
            "created_days_ago": 16,
            "due_days_offset": -9,  # 9 days overdue (4-10 Days)
            "tags": ["tax-compliance", "w8-ben-e", "stalled-client"],
            "ai_handoff_summary": "Accounts updated treaty rate (15% → 0%) for 3 Luxembourg feeder funds; waiting 9 days for Henrik to confirm updated preview before IRS filing lock.",
            "body": (
                "Hello Accounts Team,\n\n"
                "Please update the W-8BEN-E treaty exemption codes for our three Luxembourg feeder entities (Helios Lux I, II, and III) prior to Q4 dividend distribution.\n\n"
                "Let us know once the draft tax withholding schedules are ready for our tax counsel's final sign-off.\n\n"
                "Best,\nHenrik Lindqvist\nManaging Director, Helios Capital Partners"
            ),
            "activities": [
                ("created", "kavitha", {}, {"status": "open", "team": "Accounts Team"}, "Ingested tax treaty update request", 0, False, 384),
                ("reply_sent", "kavitha", {"status": "in_progress"}, {"status": "waiting_confirmation"}, "Sent updated W-8BEN-E withholding preview to Helios counsel; awaiting confirmation", 1800, False, 216),
            ],
        },
        {
            "key": "TSK-1008",
            "title": "SSO SAML Token Expiry Causing Random Logouts for Corient Advisors",
            "client_org": "Corient Family Office",
            "sender_name": "David Morales",
            "sender_email": "dmorales@corientwealth.com",
            "to": ["issuespc@xectec.in", "support@xectec.in"],
            "cc": ["arjun.rao@xectec.io"],
            "department": "IssuesPC",
            "team": "API Developers",
            "owner": "arjun",
            "assignee": "arjun",
            "status": "open",
            "priority": "high",
            "created_days_ago": 4,
            "due_days_offset": -2,  # 2 days overdue
            "tags": ["sso", "saml", "auth", "client-impact"],
            "body": (
                "Hi Engineering Team,\n\n"
                "Around 25 advisors in our Miami and New York offices are being logged out every 15 minutes with 'Session assertion expired' even while actively reviewing client documents.\n\n"
                "Our Okta IdP logs show SAML assertion lifetime is set to 8 hours, so the issue appears to be on the XecTec token refresh middleware.\n\n"
                "Please investigate and advise.\n\nDavid Morales\nIT Security Manager, Corient"
            ),
            "activities": [
                ("created", "arjun", {}, {"status": "open", "team": "API Developers", "assignee": "Arjun Rao"}, "Assigned to Staff Engineer for SAML refresh token inspection", 0, False, 96),
            ],
        },
        {
            "key": "TSK-1009",
            "title": "ACH Settlement Batch #ACH-20914 Returned Code R03 (No Account / Unable to Locate)",
            "client_org": "Silverline Clearing",
            "sender_name": "Nadia Patel",
            "sender_email": "npatel@silverlineclearing.com",
            "to": ["payments@xectec.in"],
            "cc": ["meera.krishnan@xectec.io"],
            "department": "Payment Teams",
            "team": "Finance Team",
            "owner": "meera",
            "assignee": "priya",
            "status": "waiting_confirmation",
            "priority": "high",
            "created_days_ago": 9,
            "due_days_offset": -5,  # 5 days overdue
            "tags": ["ach-return", "r03", "settlement"],
            "body": (
                "Hi Payment Operations,\n\n"
                "Three disbursement records ($41,200 total) in ACH Batch #ACH-20914 returned with NACHA code R03 (No Account / Unable to Locate Account). Affected beneficiaries: Redwood Advisory LLC, Pinecrest Trust, and Kestrel Partners.\n\n"
                "Please verify beneficiary routing numbers and confirm whether we should re-initiate via same-day ACH or Fedwire.\n\n"
                "Regards,\nNadia Patel\nSettlement Operations, Silverline Clearing"
            ),
            "activities": [
                ("created", "meera", {}, {"status": "open", "team": "Finance Team"}, "ACH R03 return alert logged", 0, False, 216),
                ("handoff", "meera", {"assignee": "Meera Krishnan"}, {"assignee": "Priya Menon", "status": "waiting_confirmation"}, "Priya sent updated beneficiary verification forms; waiting confirmation from Silverline", 2400, True, 120),
            ],
        },
        {
            "key": "TSK-1010",
            "title": "UI Table Horizontal Scroll Clipping on 13-inch MacBooks in Client Documents",
            "client_org": "Pinnacle Family Office",
            "sender_name": "Claire Bennett",
            "sender_email": "cbennett@pinnaclefo.com",
            "to": ["support@xectec.in", "issues_cr@xectec.in"],
            "cc": ["gokul.nair@xectec.io"],
            "department": "Issues_CR",
            "team": "UI Dev Team",
            "owner": "gokul",
            "assignee": "muthu",
            "status": "in_progress",
            "priority": "medium",
            "created_days_ago": 7,
            "due_days_offset": 2,
            "tags": ["ui-ux", "data-grid", "responsive"],
            "body": (
                "Hi Team,\n\n"
                "On 13-inch laptops (1280px width), the 'Actions' column in Search Client Documents clips slightly off-screen and the horizontal scrollbar is hard to spot until hovering.\n\n"
                "Could the UI team pin the Actions column sticky-right and tighten column padding?\n\nThanks,\nClaire Bennett\nOperations Analyst, Pinnacle Family Office"
            ),
            "activities": [
                ("created", "gokul", {}, {"status": "open", "team": "UI Dev Team"}, "Logged responsive grid enhancement", 0, False, 168),
                ("assigned", "gokul", {}, {"assignee": "Muthu Krishnan", "status": "in_progress"}, "Assigned to Muthu for sticky action column implementation", 480, False, 90),
            ],
        },

        # =====================================================================
        # UNASSIGNED QUEUE (TSK-1011 .. TSK-1026 — 16 Realistic Unassigned Emails
        # designed specifically to shine with AI /triage!)
        # =====================================================================
        {
            "key": "TSK-1011",
            "title": "URGENT: Production Webhook Listener Dropping Payment Settlement Callbacks",
            "client_org": "Citi Treasury Services",
            "sender_name": "Automated Gateway Alert",
            "sender_email": "treasury-alerts@citi-institutional.com",
            "to": ["issuespc@xectec.in", "payments@xectec.in"],
            "cc": [],
            "department": "IssuesPC",
            "team": "Support Team",
            "owner": "meera",
            "assignee": None,
            "status": "unassigned",
            "priority": "high",
            "created_days_ago": 1,
            "due_days_offset": 0,
            "tags": ["webhook", "api", "settlement"],
            "body": (
                "Alert: 19 consecutive HTTPS POST settlement webhook payloads to https://api.xectec.io/v2/webhooks/citi-settlement returned HTTP 500 JSON deserialization error since 11:20 UTC.\n\n"
                "Retry queue will dead-letter in 4 hours unless the endpoint schema handler is patched."
            ),
        },
        {
            "key": "TSK-1012",
            "title": "CRITICAL: Production Redis Cache Exhaustion on Search Cluster Node-02",
            "client_org": "XecTec Cloud Ops",
            "sender_name": "Datadog SRE Monitor",
            "sender_email": "alerts@datadog-ops.xectec.io",
            "to": ["issuespc@xectec.in"],
            "cc": [],
            "department": "IssuesPC",
            "team": "Support Team",
            "owner": "gokul",
            "assignee": None,
            "status": "unassigned",
            "priority": "critical",
            "created_days_ago": 1,
            "due_days_offset": -1,
            "tags": ["redis", "infrastructure", "sev1"],
            "body": (
                "PRODUCTION ALERT [SEV-1]: Redis cluster node-02 memory utilization reached 96.8% with eviction spikes causing intermittent timeouts on Client Workspace session lookups.\n\n"
                "Immediate DevOps intervention needed to scale memory limit and inspect TTL leak on document preview keys."
            ),
        },
        {
            "key": "TSK-1013",
            "title": "Month-End Close: Missing Accrual Journal for November Legal Retainer ($28,500)",
            "client_org": "KPMG Tax & Audit",
            "sender_name": "Laura Jenkins",
            "sender_email": "ljenkins@kpmg-advisory.com",
            "to": ["Accounting@xectec.in"],
            "cc": [],
            "department": "Accounting",
            "team": "Support Team",
            "owner": "priya",
            "assignee": None,
            "status": "unassigned",
            "priority": "high",
            "created_days_ago": 2,
            "due_days_offset": 1,
            "tags": ["month-end", "journal-entry", "audit"],
            "body": (
                "Hi Accounting,\n\n"
                "In our pre-close trial balance tie-out, we do not see the $28,500 November legal retainer accrual journal entry posted to GL Account 6410-Legal.\n\n"
                "Please confirm whether the accrual ledger entry will be posted before the 5:00 PM ledger freeze today."
            ),
        },
        {
            "key": "TSK-1014",
            "title": "URGENT: Same-Day FX Wire Settlement Variance EUR/USD ($19,320)",
            "client_org": "Northern Trust Custody",
            "sender_name": "Oliver Grant",
            "sender_email": "ogrant@ntrs-custody.com",
            "to": ["payments@xectec.in"],
            "cc": [],
            "department": "Payment Teams",
            "team": "Support Team",
            "owner": "meera",
            "assignee": None,
            "status": "unassigned",
            "priority": "high",
            "created_days_ago": 2,
            "due_days_offset": -1,
            "tags": ["fx-settlement", "wire", "treasury"],
            "body": (
                "Hello Payment Teams,\n\n"
                "FX trade #FX-90342 (EUR 1,450,000 -> USD) settled with a $19,320.00 variance against the contracted spot rate of 1.0842. Our treasury desk needs immediate confirmation of the SWIFT value-date adjustment before European market close."
            ),
        },
        {
            "key": "TSK-1015",
            "title": "Search Client Documents Filter Dropdown Not Resetting After Department Switch",
            "client_org": "Corient Family Office",
            "sender_name": "Hannah Kim",
            "sender_email": "hkim@corientwealth.com",
            "to": ["issuespc@xectec.in"],
            "cc": [],
            "department": "IssuesPC",
            "team": "Support Team",
            "owner": "gokul",
            "assignee": None,
            "status": "unassigned",
            "priority": "medium",
            "created_days_ago": 3,
            "due_days_offset": 1,
            "tags": ["ui-bug", "search-filter"],
            "body": (
                "Hi Support,\n\n"
                "When I switch from 'Accounting' to 'Payment Teams' in the portal screen filter dropdown, the previous client tag chip stays stuck until I refresh the browser page. Minor UI annoyance but causing confusion for new analysts."
            ),
        },
        {
            "key": "TSK-1016",
            "title": "Duplicate Client Invoice Sent to Redwood Asset Management (#INV-2026-9012)",
            "client_org": "Redwood Asset Management",
            "sender_name": "Trevor Walsh",
            "sender_email": "twalsh@redwoodam.com",
            "to": ["Accounting@xectec.in"],
            "cc": [],
            "department": "Accounting",
            "team": "Support Team",
            "owner": "priya",
            "assignee": None,
            "status": "unassigned",
            "priority": "high",
            "created_days_ago": 4,
            "due_days_offset": -2,
            "tags": ["billing", "credit-memo", "invoice"],
            "body": (
                "Hi Accounts Team,\n\n"
                "We received two identical PDF invoices (#INV-2026-9012 and #INV-2026-9013) for December platform licensing ($14,800 each). Please void #INV-2026-9013 and send an updated statement for our AP ledger."
            ),
        },
        {
            "key": "TSK-1017",
            "title": "SSL Certificate Renewal Warning on Laserfiche Integration Gateway (Expires in 6 Days)",
            "client_org": "XecTec Security Ops",
            "sender_name": "CertManager Bot",
            "sender_email": "secops@xectec.io",
            "to": ["issuespc@xectec.in"],
            "cc": [],
            "department": "IssuesPC",
            "team": "Support Team",
            "owner": "gokul",
            "assignee": None,
            "status": "unassigned",
            "priority": "high",
            "created_days_ago": 3,
            "due_days_offset": 2,
            "tags": ["ssl", "devops", "laserfiche"],
            "body": (
                "Security Notice: The TLS certificate for lf-gateway.xectec.io expires in 6 days. Automated ACME renewal failed due to DNS-01 TXT validation timeout. DevOps needs to rotate the Kubernetes ingress secret manually."
            ),
        },
        {
            "key": "TSK-1018",
            "title": "Request: Add CSV Export Button to Overdue Tasks Analytics Panel",
            "client_org": "Corient Family Office",
            "sender_name": "Rachel Alvarez",
            "sender_email": "ralvarez@corientwealth.com",
            "to": ["issues_cr@xectec.in"],
            "cc": [],
            "department": "Issues_CR",
            "team": "Support Team",
            "owner": "gokul",
            "assignee": None,
            "status": "unassigned",
            "priority": "low",
            "created_days_ago": 5,
            "due_days_offset": 6,
            "tags": ["enhancement", "ui-dashboard", "export"],
            "body": (
                "Hi Product Team,\n\n"
                "Would it be possible to add a one-click CSV export button to the dashboard screen so operations leads can attach weekly overdue metrics into our Monday partner slide deck? Low priority, whenever UI Dev has bandwidth."
            ),
        },
        {
            "key": "TSK-1019",
            "title": "Beneficiary Wire Callback Verification Required — Atlas Infrastructure ($112,000)",
            "client_org": "Atlas Infrastructure Fund",
            "sender_name": "James O'Connor",
            "sender_email": "joconnor@atlasinfra.com",
            "to": ["payments@xectec.in"],
            "cc": [],
            "department": "Payment Teams",
            "team": "Support Team",
            "owner": "meera",
            "assignee": None,
            "status": "unassigned",
            "priority": "high",
            "created_days_ago": 2,
            "due_days_offset": 0,
            "tags": ["wire-callback", "treasury", "fraud-control"],
            "body": (
                "Hi Treasury Desk,\n\n"
                "We submitted capital call wire instruction #CC-2026-19 for $112,000. Per your dual-control policy, please call our authorized signatory (+1-212-555-0194) to complete verbal callback verification before releasing payment."
            ),
        },
        {
            "key": "TSK-1020",
            "title": "API Rate Limit 429 Errors During Nightly Portfolio Sync for Helios Capital",
            "client_org": "Helios Capital Partners",
            "sender_name": "Sven Lindholm",
            "sender_email": "slindholm@helioscap.eu",
            "to": ["issuespc@xectec.in"],
            "cc": [],
            "department": "IssuesPC",
            "team": "Support Team",
            "owner": "arjun",
            "assignee": None,
            "status": "unassigned",
            "priority": "medium",
            "created_days_ago": 4,
            "due_days_offset": -1,
            "tags": ["api", "rate-limit", "sync"],
            "body": (
                "Hi API Team,\n\n"
                "Our nightly ETL job pulling client documents via /api/v1/documents/sync is hitting HTTP 429 Too Many Requests at 02:15 UTC after 500 calls/minute. Could you raise our tenant API rate limit to 1,200 rpm?"
            ),
        },
        {
            "key": "TSK-1021",
            "title": "Q4 1099-NEC Vendor Tax Filing Readiness Check — 14 Missing W-9 Forms",
            "client_org": "XecTec Internal Finance",
            "sender_name": "Priya Menon",
            "sender_email": "priya.menon@xectec.io",
            "to": ["Accounting@xectec.in"],
            "cc": [],
            "department": "Accounting",
            "team": "Support Team",
            "owner": "priya",
            "assignee": None,
            "status": "unassigned",
            "priority": "medium",
            "created_days_ago": 6,
            "due_days_offset": 3,
            "tags": ["tax", "1099", "w-9"],
            "body": (
                "Team,\n\n"
                "We have 14 independent advisory vendors paid >$600 this year who still do not have a current W-9 on file in Laserfiche. Accounts Team needs to send reminder packets before Jan 10 filing prep."
            ),
        },
        {
            "key": "TSK-1022",
            "title": "Regression Test Request: Document Pack Watermark Alignment on Landscape PDFs",
            "client_org": "Vanguardia Wealth Management",
            "sender_name": "Sophia Chen",
            "sender_email": "schen@vanguardiawealth.com",
            "to": ["issuespc@xectec.in"],
            "cc": [],
            "department": "IssuesPC",
            "team": "Support Team",
            "owner": "gokul",
            "assignee": None,
            "status": "unassigned",
            "priority": "medium",
            "created_days_ago": 5,
            "due_days_offset": 1,
            "tags": ["qa", "pdf", "watermark"],
            "body": (
                "Hi QA & Support,\n\n"
                "On landscape investment performance PDFs, the 'CONFIDENTIAL' diagonal watermark overlaps the bottom-right footnote numbers. Please verify in UAT and log a regression check."
            ),
        },
        {
            "key": "TSK-1023",
            "title": "New Client Onboarding: Provision Security Groups & Public Folders for Blackrock Ops",
            "client_org": "Blackrock Ops Desk",
            "sender_name": "Gregory Shaw",
            "sender_email": "gshaw@blackrock-ops.example.com",
            "to": ["issues_cr@xectec.in"],
            "cc": [],
            "department": "Issues_CR",
            "team": "Support Team",
            "owner": "meera",
            "assignee": None,
            "status": "unassigned",
            "priority": "high",
            "created_days_ago": 2,
            "due_days_offset": 2,
            "tags": ["onboarding", "rbac", "security-groups"],
            "body": (
                "Hello XecTec Onboarding,\n\n"
                "Please provision 12 advisor accounts, dedicated Security Groups (Finance + Legal), and initial Public Folders for Blackrock Ops Desk ahead of our Monday go-live."
            ),
        },
        {
            "key": "TSK-1024",
            "title": "Unmatched Incoming Wire $74,500 — Missing Client Reference Number",
            "client_org": "Northern Trust Custody",
            "sender_name": "Treasury Cash Ops",
            "sender_email": "cashops@ntrs-custody.com",
            "to": ["Accounting@xectec.in", "payments@xectec.in"],
            "cc": [],
            "department": "Accounting",
            "team": "Support Team",
            "owner": "priya",
            "assignee": None,
            "status": "unassigned",
            "priority": "medium",
            "created_days_ago": 8,
            "due_days_offset": -4,  # 4 days overdue
            "tags": ["unapplied-cash", "reconciliation"],
            "body": (
                "Hi Accounting,\n\n"
                "We received an incoming Fedwire of $74,500.00 from Northern Trust Omnibus with blank originator reference. Please match against open Q4 client fee invoices so we can clear unapplied cash before month-end."
            ),
        },
        {
            "key": "TSK-1025",
            "title": "Low Priority: Update Footer Copyright Year & Brand Logo on Legacy Export Email",
            "client_org": "XecTec Marketing",
            "sender_name": "Neha Kapoor",
            "sender_email": "nkapoor@xectec.io",
            "to": ["issues_cr@xectec.in"],
            "cc": [],
            "department": "Issues_CR",
            "team": "Support Team",
            "owner": "gokul",
            "assignee": None,
            "status": "unassigned",
            "priority": "low",
            "created_days_ago": 9,
            "due_days_offset": 5,
            "tags": ["branding", "email-template"],
            "body": (
                "Hi Team,\n\n"
                "Minor cosmetic update: please refresh the automated notification email header logo and update the copyright footer to 2025-2026 in the UI email templates."
            ),
        },
        {
            "key": "TSK-1026",
            "title": "Intermittent Slowness Loading 'View My Documents' Folder with 4,000+ PDFs",
            "client_org": "Pinnacle Family Office",
            "sender_name": "Claire Bennett",
            "sender_email": "cbennett@pinnaclefo.com",
            "to": ["issuespc@xectec.in"],
            "cc": [],
            "department": "IssuesPC",
            "team": "Support Team",
            "owner": "arjun",
            "assignee": None,
            "status": "unassigned",
            "priority": "medium",
            "created_days_ago": 11,
            "due_days_offset": -6,  # 6 days overdue
            "tags": ["performance", "pagination", "api"],
            "body": (
                "Hi Support,\n\n"
                "Opening our '2025 Tax Archive' folder (4,200 PDFs) takes ~14 seconds to render. Looks like the backend API is fetching all document metadata rows without cursor pagination."
            ),
        },

        # =====================================================================
        # ACTIVE / OPEN / IN PROGRESS / WAITING / COMPLETED (TSK-1027 .. TSK-1048)
        # =====================================================================
        {
            "key": "TSK-1027",
            "title": "Quarterly Audit Evidence Export — Role Change & Access Log Pack",
            "client_org": "KPMG Tax & Audit",
            "sender_name": "Laura Jenkins",
            "sender_email": "ljenkins@kpmg-advisory.com",
            "to": ["Accounting@xectec.in"],
            "cc": ["gokul.nair@xectec.io"],
            "department": "Accounting",
            "team": "DevOps",
            "owner": "priya",
            "assignee": "karthik",
            "status": "open",
            "priority": "medium",
            "created_days_ago": 15,
            "due_days_offset": -12,  # 2-5 Weeks overdue
            "tags": ["soc2", "audit-log", "compliance"],
            "body": "Please export Q4 RBAC role assignment changes and admin login audit trails for SOC2 Type II sampling.",
        },
        {
            "key": "TSK-1028",
            "title": "Wire Fee Schedule Override for Preferred Institutional Tier Clients",
            "client_org": "Apex Institutional Custody",
            "sender_name": "Daniel Brooks",
            "sender_email": "d.brooks@apexcustody.com",
            "to": ["payments@xectec.in"],
            "cc": [],
            "department": "Payment Teams",
            "team": "Finance Team",
            "owner": "priya",
            "assignee": "ananya",
            "status": "open",
            "priority": "medium",
            "created_days_ago": 10,
            "due_days_offset": -4,
            "tags": ["fee-waiver", "treasury"],
            "body": "Requesting fee-table override to waive $25 outgoing wire fees for Apex Tier-1 custody accounts effective Dec 1.",
        },
        {
            "key": "TSK-1029",
            "title": "Fix Broken Deep-Link URLs in Task Assignment Notification Emails",
            "client_org": "XecTec Internal",
            "sender_name": "Muthu Krishnan",
            "sender_email": "muthu@xectec.in",
            "to": ["issuespc@xectec.in"],
            "cc": ["gokul.nair@xectec.io"],
            "department": "IssuesPC",
            "team": "UI Dev Team",
            "owner": "gokul",
            "assignee": "gokul",
            "status": "open",
            "priority": "medium",
            "created_days_ago": 4,
            "due_days_offset": 1,
            "tags": ["routing", "email-links", "ui"],
            "body": "Clicking 'Open Task' inside Outlook redirects to the dashboard root instead of opening the specific Edit Task drawer when the user wasn't previously signed in.",
        },
        {
            "key": "TSK-1030",
            "title": "Reconcile Credit Card Clearing Suspense Account — November Statement",
            "client_org": "XecTec Finance",
            "sender_name": "Kavitha Rathnavel",
            "sender_email": "kavitha@xectec.in",
            "to": ["Accounting@xectec.in"],
            "cc": [],
            "department": "Accounting",
            "team": "Accounts Team",
            "owner": "priya",
            "assignee": "kavitha",
            "status": "in_progress",
            "priority": "medium",
            "created_days_ago": 18,
            "due_days_offset": -14,  # 2-5 Weeks overdue
            "tags": ["reconciliation", "gl-suspense"],
            "body": "Clearing $8,940 remaining variance in GL 1190 credit card suspense before external audit lock.",
        },
        {
            "key": "TSK-1031",
            "title": "Upgrade Search Widgets Auto-Suggest Debounce & Keyboard Navigation",
            "client_org": "Corient Family Office",
            "sender_name": "Hannah Kim",
            "sender_email": "hkim@corientwealth.com",
            "to": ["issues_cr@xectec.in"],
            "cc": [],
            "department": "Issues_CR",
            "team": "UI Dev Team",
            "owner": "gokul",
            "assignee": "muthu",
            "status": "open",
            "priority": "medium",
            "created_days_ago": 6,
            "due_days_offset": 3,
            "tags": ["search-widgets", "keyboard-ux"],
            "body": "Advisors want arrow-key navigation and Enter selection in the global search bar without lifting hands off the keyboard.",
        },
        {
            "key": "TSK-1032",
            "title": "Automated SFTP Custody Statement Ingestion Failing on UTF-8 BOM Headers",
            "client_org": "Northern Trust Custody",
            "sender_name": "Oliver Grant",
            "sender_email": "ogrant@ntrs-custody.com",
            "to": ["issuespc@xectec.in"],
            "cc": [],
            "department": "IssuesPC",
            "team": "API Developers",
            "owner": "arjun",
            "assignee": "arjun",
            "status": "in_progress",
            "priority": "high",
            "created_days_ago": 17,
            "due_days_offset": -15,  # 2-5 Weeks overdue
            "tags": ["sftp", "csv-parser", "custody"],
            "body": "Morning custody position CSV drops include a UTF-8 BOM prefix causing column 'AccountNumber' validation to fail silently.",
        },
        {
            "key": "TSK-1033",
            "title": "Waiting Confirmation: Corient Year-End Fee Waiver Credit Memo ($12,000)",
            "client_org": "Corient Family Office",
            "sender_name": "Marcus Vance",
            "sender_email": "mvance@corientwealth.com",
            "to": ["Accounting@xectec.in"],
            "cc": ["priya.menon@xectec.io"],
            "department": "Accounting",
            "team": "Finance Team",
            "owner": "priya",
            "assignee": "priya",
            "status": "waiting_confirmation",
            "priority": "medium",
            "created_days_ago": 12,
            "due_days_offset": -6,  # 4-10 Days overdue
            "tags": ["credit-memo", "approval-pending"],
            "body": "Issued draft Credit Memo #CM-2026-309 for $12,000 loyalty rebate; awaiting Corient CFO email sign-off.",
        },
        {
            "key": "TSK-1034",
            "title": "Waiting Confirmation: DevOps Firewall IP Whitelist for Silverline Clearing SFTP",
            "client_org": "Silverline Clearing",
            "sender_name": "Nadia Patel",
            "sender_email": "npatel@silverlineclearing.com",
            "to": ["issuespc@xectec.in"],
            "cc": [],
            "department": "IssuesPC",
            "team": "DevOps",
            "owner": "meera",
            "assignee": "karthik",
            "status": "waiting_confirmation",
            "priority": "medium",
            "created_days_ago": 8,
            "due_days_offset": -3,
            "tags": ["firewall", "sftp", "network"],
            "body": "Added Silverline new egress CIDR 198.51.100.0/28 to staging & prod NAT rules; waiting on Nadia to confirm successful SFTP handshake.",
        },
        {
            "key": "TSK-1035",
            "title": "Waiting Confirmation: QA Sign-Off on Bulk Document Tagging Performance Fix",
            "client_org": "Vanguardia Wealth Management",
            "sender_name": "Sophia Chen",
            "sender_email": "schen@vanguardiawealth.com",
            "to": ["issues_cr@xectec.in"],
            "cc": [],
            "department": "Issues_CR",
            "team": "QA Testing Team",
            "owner": "gokul",
            "assignee": "parthipan",
            "status": "waiting_confirmation",
            "priority": "medium",
            "created_days_ago": 14,
            "due_days_offset": -8,
            "tags": ["uat", "bulk-tagging"],
            "body": "Bulk tagging 500 documents now finishes in 1.2s in UAT; awaiting Vanguardia ops lead confirmation to promote to production.",
        },
        {
            "key": "TSK-1036",
            "title": "Waiting Confirmation: Client Portal Role Matrix Review for Pinnacle Advisors",
            "client_org": "Pinnacle Family Office",
            "sender_name": "Claire Bennett",
            "sender_email": "cbennett@pinnaclefo.com",
            "to": ["support@xectec.in"],
            "cc": [],
            "department": "Issues_CR",
            "team": "Support Team",
            "owner": "meera",
            "assignee": "meera",
            "status": "waiting_confirmation",
            "priority": "low",
            "created_days_ago": 10,
            "due_days_offset": -2,
            "tags": ["rbac", "client-review"],
            "body": "Sent updated advisor/analyst permission matrix spreadsheet; waiting for Pinnacle compliance officer sign-off.",
        },
        {
            "key": "TSK-1037",
            "title": "Investigate Missing Email Attachments on Forwarded Outlook .msg Files",
            "client_org": "Redwood Asset Management",
            "sender_name": "Trevor Walsh",
            "sender_email": "twalsh@redwoodam.com",
            "to": ["issuespc@xectec.in"],
            "cc": [],
            "department": "IssuesPC",
            "team": "API Developers",
            "owner": "arjun",
            "assignee": "arjun",
            "status": "open",
            "priority": "medium",
            "created_days_ago": 5,
            "due_days_offset": 1,
            "tags": ["outlook", "mime-parser", "attachments"],
            "body": "Nested .msg attachments forwarded from desktop Outlook are not extracting inner PDF invoices into Task Attachments.",
        },
        {
            "key": "TSK-1038",
            "title": "Treasury Dual-Control Limit Increase Request ($500K -> $1M) for Q4 Distributions",
            "client_org": "Helios Capital Partners",
            "sender_name": "Henrik Lindqvist",
            "sender_email": "hlindqvist@helioscap.eu",
            "to": ["payments@xectec.in"],
            "cc": ["priya.menon@xectec.io"],
            "department": "Payment Teams",
            "team": "Finance Team",
            "owner": "priya",
            "assignee": "priya",
            "status": "open",
            "priority": "high",
            "created_days_ago": 3,
            "due_days_offset": 1,
            "tags": ["treasury-limit", "distributions", "approval"],
            "body": "Temporarily raise daily wire authorization cap from $500k to $1M through Dec 31 for Q4 LP distributions.",
        },
        {
            "key": "TSK-1039",
            "title": "Build Dark Mode Contrast Audit for Executive Dashboard Charts",
            "client_org": "XecTec Product Design",
            "sender_name": "Gokul Nair",
            "sender_email": "gokul.nair@xectec.io",
            "to": ["issues_cr@xectec.in"],
            "cc": [],
            "department": "Issues_CR",
            "team": "UI Dev Team",
            "owner": "gokul",
            "assignee": "gokul",
            "status": "in_progress",
            "priority": "medium",
            "created_days_ago": 2,
            "due_days_offset": 3,
            "tags": ["a11y", "design-system", "charts"],
            "body": "Ensure WCAG AA contrast compliance on all KPI cards, tooltips, and status pills across both dark and light modes.",
        },
        {
            "key": "TSK-1040",
            "title": "Monthly Vendor Aging Report Automation for Accounting Leadership",
            "client_org": "XecTec Internal Finance",
            "sender_name": "Kavitha Rathnavel",
            "sender_email": "kavitha@xectec.in",
            "to": ["Accounting@xectec.in"],
            "cc": [],
            "department": "Accounting",
            "team": "Accounts Team",
            "owner": "priya",
            "assignee": "kavitha",
            "status": "open",
            "priority": "low",
            "created_days_ago": 7,
            "due_days_offset": 4,
            "tags": ["reporting", "ap-aging"],
            "body": "Automate 30/60/90-day AP vendor aging summary every Friday at 09:00 AM.",
        },
        {
            "key": "TSK-1041",
            "title": "QA Automated Regression Suite for Email-to-Task Deduplication Rules",
            "client_org": "XecTec Engineering",
            "sender_name": "Arjun Rao",
            "sender_email": "arjun.rao@xectec.io",
            "to": ["issuespc@xectec.in"],
            "cc": [],
            "department": "IssuesPC",
            "team": "QA Testing Team",
            "owner": "arjun",
            "assignee": "parthipan",
            "status": "in_progress",
            "priority": "medium",
            "created_days_ago": 6,
            "due_days_offset": 2,
            "tags": ["qa-automation", "dedup"],
            "body": "Verify Reply-All threads with altered subject prefixes do not spawn duplicate tasks.",
        },

        # =====================================================================
        # COMPLETED TASKS (TSK-1042 .. TSK-1048 — populates 14-day velocity chart!)
        # =====================================================================
        {
            "key": "TSK-1042",
            "title": "Completed: November Payroll Tax Remittance Verification ($194,200)",
            "client_org": "XecTec Finance",
            "sender_name": "Ananya Iyer",
            "sender_email": "ananya@xectec.in",
            "to": ["Accounting@xectec.in"],
            "cc": [],
            "department": "Accounting",
            "team": "Finance Team",
            "owner": "priya",
            "assignee": "ananya",
            "status": "completed",
            "priority": "high",
            "created_days_ago": 12,
            "completed_days_ago": 10,
            "due_days_offset": -9,
            "tags": ["payroll", "tax", "closed"],
            "body": "Confirmed EFTPS federal and state payroll remittance confirmation receipts archived in Laserfiche.",
        },
        {
            "key": "TSK-1043",
            "title": "Completed: Patch Exchange OAuth2 Token Auto-Refresh Before Secret Expiry",
            "client_org": "XecTec Cloud Ops",
            "sender_name": "Karthik Subramanian",
            "sender_email": "karthik@xectec.in",
            "to": ["issuespc@xectec.in"],
            "cc": [],
            "department": "IssuesPC",
            "team": "DevOps",
            "owner": "gokul",
            "assignee": "karthik",
            "status": "completed",
            "priority": "critical",
            "created_days_ago": 9,
            "completed_days_ago": 8,
            "due_days_offset": -8,
            "tags": ["oauth2", "exchange", "zero-downtime"],
            "body": "Rotated Azure AD client secret and verified continuous Exchange mail ingestion with zero dropped messages.",
        },
        {
            "key": "TSK-1044",
            "title": "Completed: Client Onboarding Document Pack Setup for Atlas Infrastructure",
            "client_org": "Atlas Infrastructure Fund",
            "sender_name": "James O'Connor",
            "sender_email": "joconnor@atlasinfra.com",
            "to": ["issues_cr@xectec.in"],
            "cc": [],
            "department": "Issues_CR",
            "team": "Support Team",
            "owner": "meera",
            "assignee": "meera",
            "status": "completed",
            "priority": "medium",
            "created_days_ago": 8,
            "completed_days_ago": 5,
            "due_days_offset": -4,
            "tags": ["onboarding", "document-pack"],
            "body": "Provisioned Atlas Infrastructure folder taxonomy, Security Groups, and welcome credentials.",
        },
        {
            "key": "TSK-1045",
            "title": "Completed: Fix Currency Symbol Formatting (EUR/GBP) in Invoice PDF Preview",
            "client_org": "Helios Capital Partners",
            "sender_name": "Henrik Lindqvist",
            "sender_email": "hlindqvist@helioscap.eu",
            "to": ["issuespc@xectec.in"],
            "cc": [],
            "department": "IssuesPC",
            "team": "UI Dev Team",
            "owner": "gokul",
            "assignee": "muthu",
            "status": "completed",
            "priority": "medium",
            "created_days_ago": 6,
            "completed_days_ago": 3,
            "due_days_offset": -2,
            "tags": ["i18n", "currency", "ui-fix"],
            "body": "Updated Intl.NumberFormat formatter in invoice preview drawer to respect invoice currency code.",
        },
        {
            "key": "TSK-1046",
            "title": "Completed: Wire Batch #WR-4410 Quarterly Dividend Release ($1.24M)",
            "client_org": "Apex Institutional Custody",
            "sender_name": "Daniel Brooks",
            "sender_email": "d.brooks@apexcustody.com",
            "to": ["payments@xectec.in"],
            "cc": [],
            "department": "Payment Teams",
            "team": "Finance Team",
            "owner": "priya",
            "assignee": "priya",
            "status": "completed",
            "priority": "high",
            "created_days_ago": 5,
            "completed_days_ago": 2,
            "due_days_offset": -2,
            "tags": ["wire", "dividend", "settled"],
            "body": "Dual-control release completed at 1:42 PM EST; Fedwire IMAD confirmation archived.",
        },
        {
            "key": "TSK-1047",
            "title": "Completed: Resolve Duplicate GL Export Rows for Multi-Currency Fee Accruals",
            "client_org": "Corient Family Office",
            "sender_name": "Marcus Vance",
            "sender_email": "mvance@corientwealth.com",
            "to": ["Accounting@xectec.in"],
            "cc": [],
            "department": "Accounting",
            "team": "Accounts Team",
            "owner": "priya",
            "assignee": "kavitha",
            "status": "completed",
            "priority": "medium",
            "created_days_ago": 4,
            "completed_days_ago": 1,
            "due_days_offset": -1,
            "tags": ["gl-export", "accounting"],
            "body": "Applied distinct key grouping on FX accrual export; verified clean NetSuite import.",
        },
        {
            "key": "TSK-1048",
            "title": "Completed: UAT Sign-Off on Search Explorer Hybrid RRF Score Comparison",
            "client_org": "XecTec Product QA",
            "sender_name": "Parthipan Subramani",
            "sender_email": "parthipan@xectec.in",
            "to": ["issues_cr@xectec.in"],
            "cc": [],
            "department": "Issues_CR",
            "team": "QA Testing Team",
            "owner": "gokul",
            "assignee": "parthipan",
            "status": "completed",
            "priority": "low",
            "created_days_ago": 3,
            "completed_days_ago": 0,
            "due_days_offset": 0,
            "tags": ["qa", "vespa", "search"],
            "body": "All 12 Golden Eval search cases verified passing at 100% Recall@5.",
        },
    ]


async def seed(reset: bool = False) -> dict[str, Any]:
    await init_db()
    now = datetime.now(timezone.utc)

    async with AsyncSessionLocal() as db:
        if reset:
            await db.execute(delete(TaskActionProposal))
            await db.execute(delete(TaskLinkedDocument))
            await db.execute(delete(TaskActivity))
            await db.execute(delete(Task))
            await db.execute(delete(TaskEmail))
            await db.commit()

        existing_count = int(
            (await db.execute(select(func.count(Task.id)).where(Task.parent_task_id.is_(None)))).scalar_one() or 0
        )
        if existing_count > 0 and not reset:
            return {
                "status": "already_seeded",
                "existing_root_tasks": existing_count,
                "hint": "Pass --reset to cleanly rebuild isolated task_* tables.",
            }

        # Read-only lookup of existing enterprise documents for realistic Document Pack links
        existing_docs = list((await db.execute(select(Document).limit(10))).scalars().all())
        policy_doc = next(
            (d for d in existing_docs if any(k in (d.title or "").lower() for k in ("policy", "procurement", "msa", "sla"))),
            existing_docs[0] if existing_docs else None,
        )

        scenarios = _build_realistic_scenarios()
        created_tasks = 0
        created_subtasks = 0
        created_activities = 0
        subtask_counter = 2001

        for sc in scenarios:
            created_at = now - timedelta(days=sc["created_days_ago"], hours=2)
            due_offset = sc.get("due_days_offset")
            if due_offset is not None:
                due_at = now + timedelta(days=due_offset)
            else:
                due_at = created_at + timedelta(hours=SLA_HOURS_BY_PRIORITY.get(sc["priority"], 72))

            completed_at = None
            if sc["status"] == "completed":
                completed_at = now - timedelta(days=sc.get("completed_days_ago", 1))

            sg_slugs = list(DEPARTMENT_SECURITY_GROUPS.get(sc["department"], ["sg-executive"]))

            # Build multi-turn thread messages
            raw_thread = sc.get("thread")
            if raw_thread:
                thread_msgs = [
                    {
                        "id": f"{sc['key'].lower()}-m{i+1}",
                        "sender_name": m["sender_name"],
                        "sender_email": m["sender_email"],
                        "to": sc["to"] if m["direction"] == "inbound" else [sc["sender_email"]],
                        "cc": sc.get("cc", []),
                        "sent_at": (created_at + timedelta(hours=m.get("hours_after", 0))).isoformat(),
                        "body": m["body"],
                        "direction": m["direction"],
                    }
                    for i, m in enumerate(raw_thread)
                ]
            else:
                thread_msgs = [
                    {
                        "id": f"{sc['key'].lower()}-m1",
                        "sender_name": sc["sender_name"],
                        "sender_email": sc["sender_email"],
                        "to": sc["to"],
                        "cc": sc.get("cc", []),
                        "sent_at": created_at.isoformat(),
                        "body": sc["body"],
                        "direction": "inbound",
                    }
                ]

            te = TaskEmail(
                thread_key=f"thread-{sc['key'].lower()}",
                external_message_id=f"<{sc['key'].lower()}.demo@xectec.in>",
                client_org=sc["client_org"],
                sender_name=sc["sender_name"],
                sender_email=sc["sender_email"],
                recipients_to=sc["to"],
                recipients_cc=sc.get("cc", []),
                subject=sc["title"],
                body=sc["body"],
                thread_messages=thread_msgs,
                attachments=sc.get("attachments", []),
                department=sc["department"],
                security_group_slugs=sg_slugs,
                received_at=created_at,
                created_at=created_at,
            )
            db.add(te)
            await db.flush()

            owner_info = ROSTER_BY_USERNAME.get(sc["owner"], ROSTER_BY_USERNAME["gokul"])
            assignee_un = sc.get("assignee")
            assignee_info = ROSTER_BY_USERNAME.get(assignee_un) if assignee_un else None

            task = Task(
                task_key=sc["key"],
                task_email_id=te.id,
                parent_task_id=None,
                title=sc["title"],
                description=sc["body"][:420],
                ai_handoff_summary=sc.get("ai_handoff_summary"),
                department=sc["department"],
                team=sc["team"],
                owner_username=owner_info["username"],
                owner_name=owner_info["name"],
                owner_email=owner_info["email"],
                assignee_username=assignee_info["username"] if assignee_info else None,
                assignee_name=assignee_info["name"] if assignee_info else None,
                status=sc["status"],
                priority=sc["priority"],
                security_group_slugs=sg_slugs,
                tags=sc.get("tags", []),
                due_at=due_at,
                stage_entered_at=created_at + timedelta(hours=6),
                completed_at=completed_at,
                created_at=created_at,
                updated_at=completed_at or (created_at + timedelta(hours=6)),
            )
            db.add(task)
            await db.flush()
            created_tasks += 1

            # Seed activities
            acts = sc.get("activities")
            if acts:
                for act_type, actor_un, f_st, t_st, note, dwell, ai_flag, hours_ago in acts:
                    actor = ROSTER_BY_USERNAME.get(actor_un, ROSTER_BY_USERNAME["gokul"])
                    db.add(
                        TaskActivity(
                            task_id=task.id,
                            action_type=act_type,
                            actor_username=actor["username"],
                            actor_name=actor["name"],
                            from_state=f_st,
                            to_state=t_st,
                            note=note,
                            dwell_minutes=dwell if dwell > 0 else None,
                            ai_assisted=ai_flag,
                            created_at=now - timedelta(hours=hours_ago),
                        )
                    )
                    created_activities += 1
            else:
                db.add(
                    TaskActivity(
                        task_id=task.id,
                        action_type="created",
                        actor_username=owner_info["username"],
                        actor_name=owner_info["name"],
                        from_state={},
                        to_state={"status": sc["status"], "department": sc["department"], "team": sc["team"]},
                        note=f"Auto-ingested from {sc['department']} email queue ({sc['client_org']})",
                        dwell_minutes=None,
                        ai_assisted=False,
                        created_at=created_at,
                    )
                )
                created_activities += 1

            # Seed sub-tasks if specified
            for sub_spec in sc.get("subtasks", []):
                sub_assignee = ROSTER_BY_USERNAME.get(sub_spec.get("assignee", "")) if sub_spec.get("assignee") else None
                db.add(
                    Task(
                        task_key=f"TSK-{subtask_counter}",
                        task_email_id=te.id,
                        parent_task_id=task.id,
                        title=sub_spec["title"],
                        description=f"Sub-task of {sc['key']} ({sub_spec['team']})",
                        department=sc["department"],
                        team=sub_spec["team"],
                        owner_username=owner_info["username"],
                        owner_name=owner_info["name"],
                        owner_email=owner_info["email"],
                        assignee_username=sub_assignee["username"] if sub_assignee else None,
                        assignee_name=sub_assignee["name"] if sub_assignee else None,
                        status=sub_spec["status"],
                        priority=sub_spec["priority"],
                        security_group_slugs=sg_slugs,
                        tags=["subtask", sc["key"]],
                        due_at=due_at,
                        stage_entered_at=created_at + timedelta(hours=12),
                        created_at=created_at + timedelta(hours=12),
                        updated_at=created_at + timedelta(hours=12),
                    )
                )
                subtask_counter += 1
                created_subtasks += 1

            # Link an existing enterprise document read-only if hinted
            if sc.get("link_doc_hint") and policy_doc is not None:
                db.add(
                    TaskLinkedDocument(
                        task_id=task.id,
                        document_id=str(policy_doc.id),
                        document_title=policy_doc.title,
                        document_source=policy_doc.source or "laserfiche",
                        link_reason="Referenced for vendor bank-detail & MSA compliance verification",
                        linked_by="Priya Menon",
                        created_at=created_at + timedelta(hours=3),
                    )
                )

        await db.commit()
        return {
            "status": "seeded",
            "root_tasks_created": created_tasks,
            "subtasks_created": created_subtasks,
            "activities_created": created_activities,
            "existing_tables_touched": False,
            "vespa_touched": False,
        }


def main() -> None:
    parser = argparse.ArgumentParser(description="Demo-safe seeder for AI Task Management OS")
    parser.add_argument("--reset", action="store_true", help="Wipe and re-seed isolated task_* tables only")
    args = parser.parse_args()
    result = asyncio.run(seed(reset=args.reset))
    print(json.dumps(result, indent=2), flush=True)


if __name__ == "__main__":
    main()
