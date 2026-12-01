"""Isolated Playwright/Chromium browser worker (production image).

Used only for pages that require JS rendering AND permit public automation.
The sandbox preview does not ship Chromium; connectors fall back to HTTP or
report 'unavailable' honestly. Never used to bypass CAPTCHAs or logins.
"""
from __future__ import annotations

from app.core.config import get_settings
from app.core.logging import get_logger
from app.core.ssrf import validate_public_url

log = get_logger("browser_worker")


class BrowserUnavailableError(RuntimeError):
    pass


def playwright_available() -> bool:
    try:
        import playwright  # noqa: F401
        return True
    except ImportError:
        return False


def fetch_rendered_html(url: str, timeout_ms: int = 30000) -> str:
    """Render a public page in headless Chromium and return HTML.

    Raises BrowserUnavailableError when Playwright/Chromium is not installed.
    """
    validate_public_url(url, resolve=True)
    if not playwright_available():
        raise BrowserUnavailableError("Playwright is not installed in this environment (see Dockerfile.worker)")
    from playwright.sync_api import sync_playwright

    settings = get_settings()
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=settings.playwright_headless,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
        )
        try:
            context = browser.new_context(user_agent=settings.user_agent)
            page = context.new_page()
            page.goto(url, timeout=timeout_ms, wait_until="domcontentloaded")
            page.wait_for_timeout(1500)
            html = page.content()
            return html
        finally:
            browser.close()
