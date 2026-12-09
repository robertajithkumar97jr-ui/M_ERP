"""
Real SMTP email sending for tenant-facing transactional mail (student portal
credentials, outsourced-staff invoices) — distinct from app.core.email's
StubEmailService, which only handles the platform's own signup-approval
notifications. This module sends for real whenever SMTP_HOST is configured
(same as the source app), now parameterized by the CURRENT tenant's own name
instead of a hardcoded "IAT Technologies", since every company on the
platform must see their own branding in mail sent on their behalf, never
another tenant's.
"""
import asyncio
import logging
import smtplib
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

from app.core.config import settings

logger = logging.getLogger(__name__)

DEFAULT_COMPANY_NAME = "gudBro mERP"
DEFAULT_PORTAL_URL = "http://localhost:18090/login"

MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
]


def _build_student_credentials_email(
    to_email: str,
    student_name: str,
    username: str,
    password: str,
    course: str,
    company_name: str = DEFAULT_COMPANY_NAME,
    portal_url: str = DEFAULT_PORTAL_URL,
) -> MIMEMultipart:
    plain = f"""Dear {student_name},

Welcome to {company_name}. Your intranet login credentials are ready.

Portal  : {portal_url}
Username: {username}
Password: {password}

After logging in, go to Learning in the left menu to access your course: {course}

Please change your password after first login.

Thank you,
{company_name} Team"""

    html = f"""<html>
<body style="font-family:Arial,sans-serif;color:#333;max-width:560px;margin:0 auto;padding:24px;">
  <p style="font-size:15px;">Dear <strong>{student_name}</strong>,</p>
  <p style="font-size:15px;">
    Welcome to <strong>{company_name}</strong>.
    Your intranet login credentials are ready.
  </p>
  <table style="border-collapse:collapse;width:100%;margin:20px 0;background:#f8f9fa;border-radius:6px;">
    <tr>
      <td style="padding:10px 16px;font-weight:bold;color:#555;width:120px;border-bottom:1px solid #e9ecef;">Portal</td>
      <td style="padding:10px 16px;border-bottom:1px solid #e9ecef;"><a href="{portal_url}">{portal_url}</a></td>
    </tr>
    <tr>
      <td style="padding:10px 16px;font-weight:bold;color:#555;border-bottom:1px solid #e9ecef;">Username</td>
      <td style="padding:10px 16px;font-family:monospace;border-bottom:1px solid #e9ecef;">{username}</td>
    </tr>
    <tr>
      <td style="padding:10px 16px;font-weight:bold;color:#555;">Password</td>
      <td style="padding:10px 16px;font-family:monospace;">{password}</td>
    </tr>
  </table>
  <p style="font-size:14px;color:#555;">
    After logging in, click <strong>Learning</strong> in the left sidebar to access your course:
    <strong>{course}</strong>.
  </p>
  <p style="font-size:13px;color:#888;">Please change your password after first login.</p>
  <p style="font-size:15px;margin-top:24px;">
    Thank you,<br/>Regards,<br/><strong>{company_name} Team</strong>
  </p>
</body>
</html>"""

    from_header = f"{company_name} <{settings.EMAIL_FROM}>" if settings.EMAIL_FROM else company_name
    msg = MIMEMultipart("alternative")
    msg["Subject"] = f"{company_name} – Your Learning Portal Access"
    msg["From"] = from_header
    msg["To"] = f"{student_name} <{to_email}>"
    msg.attach(MIMEText(plain, "plain", "utf-8"))
    msg.attach(MIMEText(html, "html", "utf-8"))
    return msg


def _smtp_send(msg: MIMEMultipart, to_email: str) -> None:
    from_addr = settings.EMAIL_FROM or settings.SMTP_USER
    with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=15) as smtp:
        smtp.ehlo()
        smtp.starttls()
        smtp.ehlo()
        if settings.SMTP_USER and settings.SMTP_PASSWORD:
            smtp.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
        smtp.sendmail(from_addr, to_email, msg.as_string())


def _build_invoice_email(to_email: str, invoice: dict, sender_company_name: str = DEFAULT_COMPANY_NAME) -> MIMEMultipart:
    company_name = invoice["company_name"]
    month_name = MONTH_NAMES[invoice["month"] - 1]

    item_rows_plain = "\n".join(
        f"  {it['designation']:<30} {it['num_staff']:>3}  =  {it['amount']:>12,.2f}"
        for it in invoice["items"]
    )
    tax_rows_plain = "\n".join(
        f"{t['description']} @ {t['percent']}%".ljust(20) + f": {t['amount']:>12,.2f}"
        for t in invoice["taxes"]
    )
    plain = f"""Dear Sir/Madam,

Please find below the invoice for outsourced staff deployed for {month_name} {invoice['year']}.

Invoice No   : {invoice['invoice_no']}
Invoice Date : {invoice['invoice_date']}

{item_rows_plain}

Total             : {invoice['subtotal']:>12,.2f}
Commission @ {invoice['commission_percent']}%: {invoice['commission_amount']:>12,.2f}
Sub-grand Total   : {invoice['sub_grand_total']:>12,.2f}
{tax_rows_plain}
Grand Total       : {invoice['grand_total']:>12,.2f}

Kindly process the payment at the earliest.

Thank you,
{sender_company_name} Team"""

    item_rows_html = "".join(
        f"""<tr>
          <td style="padding:8px 12px;border:1px solid #eee;">{it['designation']}</td>
          <td style="padding:8px 12px;border:1px solid #eee;text-align:center;">{it['num_staff']}</td>
          <td style="padding:8px 12px;border:1px solid #eee;text-align:right;">{it['amount']:,.2f}</td>
        </tr>"""
        for it in invoice["items"]
    )
    tax_rows_html = "".join(
        f"""<tr><td colspan="2" style="padding:8px 12px;text-align:right;font-weight:bold;">{t['description']} @ {t['percent']}%</td><td style="padding:8px 12px;text-align:right;font-weight:bold;border:1px solid #eee;">{t['amount']:,.2f}</td></tr>"""
        for t in invoice["taxes"]
    )

    html = f"""<html>
<body style="font-family:Arial,sans-serif;color:#333;max-width:620px;margin:0 auto;padding:24px;">
  <h2 style="color:#1a2540;letter-spacing:2px;">INVOICE {invoice['invoice_no']}</h2>
  <p style="font-size:14px;">Dear Sir/Madam,</p>
  <p style="font-size:14px;">
    Please find below the invoice for outsourced staff deployed to <strong>{company_name}</strong>
    for <strong>{month_name} {invoice['year']}</strong>.
  </p>
  <table style="border-collapse:collapse;width:100%;margin:16px 0;font-size:13px;">
    <tr><td style="padding:4px 12px;color:#666;">Invoice No</td><td style="padding:4px 12px;font-weight:bold;">{invoice['invoice_no']}</td></tr>
    <tr><td style="padding:4px 12px;color:#666;">Invoice Date</td><td style="padding:4px 12px;font-weight:bold;">{invoice['invoice_date']}</td></tr>
  </table>
  <table style="border-collapse:collapse;width:100%;font-size:13px;">
    <thead>
      <tr style="background:#f0f0f0;">
        <th style="padding:8px 12px;border:1px solid #eee;text-align:left;">Designation</th>
        <th style="padding:8px 12px;border:1px solid #eee;">No. of Staff</th>
        <th style="padding:8px 12px;border:1px solid #eee;text-align:right;">Amount (Rs)</th>
      </tr>
    </thead>
    <tbody>
      {item_rows_html}
      <tr><td colspan="2" style="padding:8px 12px;text-align:right;font-weight:bold;">Total</td><td style="padding:8px 12px;text-align:right;font-weight:bold;border:1px solid #eee;">{invoice['subtotal']:,.2f}</td></tr>
      <tr><td colspan="2" style="padding:8px 12px;text-align:right;font-weight:bold;">Commission @ {invoice['commission_percent']}%</td><td style="padding:8px 12px;text-align:right;font-weight:bold;border:1px solid #eee;">{invoice['commission_amount']:,.2f}</td></tr>
      <tr><td colspan="2" style="padding:8px 12px;text-align:right;font-weight:bold;">Sub-grand Total</td><td style="padding:8px 12px;text-align:right;font-weight:bold;border:1px solid #eee;">{invoice['sub_grand_total']:,.2f}</td></tr>
      {tax_rows_html}
      <tr style="background:#1a2540;color:white;"><td colspan="2" style="padding:10px 12px;text-align:right;font-weight:bold;">GRAND TOTAL</td><td style="padding:10px 12px;text-align:right;font-weight:bold;">Rs {invoice['grand_total']:,.2f}</td></tr>
    </tbody>
  </table>
  <p style="font-size:14px;margin-top:20px;">Kindly process the payment at the earliest.</p>
  <p style="font-size:15px;margin-top:24px;">
    Thank you,<br/>Regards,<br/><strong>{sender_company_name} Team</strong>
  </p>
</body>
</html>"""

    from_header = f"{sender_company_name} <{settings.EMAIL_FROM}>" if settings.EMAIL_FROM else sender_company_name
    msg = MIMEMultipart("alternative")
    msg["Subject"] = f"Invoice {invoice['invoice_no']} — {company_name} — {month_name} {invoice['year']}"
    msg["From"] = from_header
    msg["To"] = to_email
    msg.attach(MIMEText(plain, "plain", "utf-8"))
    msg.attach(MIMEText(html, "html", "utf-8"))
    return msg


async def send_invoice_email(to_email: str, invoice: dict, sender_company_name: str = DEFAULT_COMPANY_NAME) -> dict:
    if not settings.SMTP_HOST:
        raise RuntimeError("SMTP is not configured on the server (SMTP_HOST missing).")
    msg = _build_invoice_email(to_email, invoice, sender_company_name)
    loop = asyncio.get_event_loop()
    await loop.run_in_executor(None, _smtp_send, msg, to_email)
    logger.info("Invoice %s emailed to %s", invoice["invoice_no"], to_email)
    return {
        "subject": msg["Subject"],
        "body_html": msg.get_payload()[1].get_payload(decode=True).decode("utf-8"),
        "sent_from": settings.EMAIL_FROM or settings.SMTP_USER,
    }


async def send_student_credentials(
    to_email: str,
    student_name: str,
    username: str,
    password: str,
    course: str,
    company_name: str = DEFAULT_COMPANY_NAME,
    portal_url: str = DEFAULT_PORTAL_URL,
) -> None:
    if not settings.SMTP_HOST:
        logger.warning("SMTP_HOST not configured — skipping credentials email to %s", to_email)
        return
    try:
        msg = _build_student_credentials_email(to_email, student_name, username, password, course, company_name, portal_url)
        loop = asyncio.get_event_loop()
        await loop.run_in_executor(None, _smtp_send, msg, to_email)
        logger.info("Student credentials email sent to %s", to_email)
    except Exception as exc:
        logger.error("Failed to send credentials email to %s: %s", to_email, exc)
