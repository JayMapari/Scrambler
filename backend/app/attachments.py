"""Bound a single raw attachment before sending any bytes to the provider."""
import re

from fastapi import HTTPException, Request
from starlette.requests import ClientDisconnect

MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024
MIME_TYPES = {"application/pdf", "image/png", "image/jpeg", "image/webp"}


def valid_signature(content: bytes, mime_type: str) -> bool:
    if mime_type == "application/pdf":
        return bool(re.match(rb"%PDF-[12]\.[0-9](?:\r|\n)", content)) and content.rstrip().endswith(b"%%EOF")
    if mime_type == "image/png":
        return (len(content) >= 57 and content.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
                and content.endswith(b"\x00\x00\x00\x00IEND\xaeB`\x82"))
    if mime_type == "image/jpeg":
        return len(content) >= 12 and content.startswith(b"\xff\xd8\xff") and content.endswith(b"\xff\xd9")
    if mime_type == "image/webp":
        return (len(content) >= 20 and content.startswith(b"RIFF") and content[8:12] == b"WEBP"
                and content[12:16] in (b"VP8 ", b"VP8L", b"VP8X")
                and int.from_bytes(content[4:8], "little") == len(content) - 8)
    return False


async def read_attachment(request: Request) -> tuple[bytes, str]:
    mime_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if mime_type not in MIME_TYPES:
        raise HTTPException(415, "Unsupported attachment type.")
    length = request.headers.get("content-length")
    if length is not None:
        if not length.isascii() or not length.isdecimal():
            raise HTTPException(422, "Invalid attachment.")
        # Compare as strings to avoid unbounded integer conversion on hostile headers.
        normalized = length.lstrip("0") or "0"
        limit = str(MAX_ATTACHMENT_BYTES)
        if len(normalized) > len(limit) or (len(normalized) == len(limit) and normalized > limit):
            raise HTTPException(413, "Attachment is too large.")
    content = bytearray()
    try:
        async for chunk in request.stream():
            if len(chunk) > MAX_ATTACHMENT_BYTES - len(content):
                raise HTTPException(413, "Attachment is too large.")
            content.extend(chunk)
    except ClientDisconnect:
        raise HTTPException(422, "Invalid attachment.") from None
    body = bytes(content)
    if not valid_signature(body, mime_type):
        raise HTTPException(422, "Invalid attachment.")
    return body, mime_type
