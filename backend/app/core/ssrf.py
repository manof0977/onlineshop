"""SSRF protection for user-supplied URLs and outbound connector requests."""
from __future__ import annotations

import ipaddress
import socket
from urllib.parse import urlparse

_ALLOWED_SCHEMES = {"http", "https"}
_BLOCKED_HOSTS = {"localhost", "metadata.google.internal", "metadata"}


class UnsafeUrlError(ValueError):
    pass


def _is_public_ip(ip: str) -> bool:
    addr = ipaddress.ip_address(ip)
    return not (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_reserved
        or addr.is_multicast
        or addr.is_unspecified
    )


def validate_public_url(url: str, *, resolve: bool = True) -> str:
    """Reject non-HTTP schemes, embedded credentials, and private/internal targets.

    DNS resolution failures raise UnsafeUrlError so callers can report honestly.
    """
    parsed = urlparse(url)
    if parsed.scheme not in _ALLOWED_SCHEMES:
        raise UnsafeUrlError(f"Scheme '{parsed.scheme or '(none)'}' is not allowed")
    if not parsed.hostname:
        raise UnsafeUrlError("URL has no hostname")
    if parsed.username or parsed.password:
        raise UnsafeUrlError("Credentials embedded in URL are not allowed")
    host = parsed.hostname.lower()
    if host in _BLOCKED_HOSTS or host.endswith(".local") or host.endswith(".internal"):
        raise UnsafeUrlError("Internal hostnames are not allowed")
    try:
        addr = ipaddress.ip_address(host)
    except ValueError:
        addr = None
    if addr is not None:
        if not _is_public_ip(host):
            raise UnsafeUrlError("Private/internal IP addresses are not allowed")
    elif resolve:
        try:
            infos = socket.getaddrinfo(host, None)
        except socket.gaierror as exc:
            raise UnsafeUrlError(f"DNS resolution failed for {host}") from exc
        for info in infos:
            ip = info[4][0]
            if not _is_public_ip(ip):
                raise UnsafeUrlError(f"{host} resolves to a non-public address")
    return url
