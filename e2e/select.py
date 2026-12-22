# End-to-end test of Sublime's selection keys in the journal: several selections typed over at
# once, with the browser's own keys, clipboard and undo. Run with
#   scripts/e2e http://127.0.0.1:8790/ chromium select.py
from playwright.sync_api import sync_playwright, expect
from common import BROWSER, OUT, URL, attach, local_date, report, step, wait_synced

with sync_playwright() as p:
    browser = getattr(p, BROWSER).launch()
    page = browser.new_context(viewport={"width": 1200, "height": 900}).new_page()
    attach(page, "laptop")
    page.goto(URL)
    wait_synced(page)
    page.locator(f'.heatmap .cell[data-date="{local_date(page, -6)}"]').click()
    prose = page.locator(".day-page .prose")
    expect(prose).to_have_text("")
    keys = page.keyboard
    lines = lambda *texts: expect(prose.locator("p")).to_have_text(list(texts))
    extras = lambda n: expect(prose.locator(".extra-cursor")).to_have_count(n)

    prose.click()
    keys.type("star one")
    keys.press("Enter")
    keys.type("star two")
    keys.press("Enter")
    keys.type("starspot star")
    page.wait_for_timeout(700)  # So undo stops here.

    keys.press("Control+d")
    keys.press("Control+d")
    keys.press("Control+d")
    extras(2)
    page.screenshot(path=f"{OUT}/select-{BROWSER}.png")
    keys.type("sun")
    lines("sun one", "sun two", "starspot sun")
    step("Ctrl+D picks whole words, and typing replaces them all")

    keys.press("Backspace")
    keys.press("ArrowLeft")
    keys.press("Home")
    keys.type("> ")
    lines("> su one", "> su two", "> starspot su")
    page.screenshot(path=f"{OUT}/select-cursors-{BROWSER}.png")
    step("Backspace, the arrows and Home act on every cursor")

    keys.press("Escape")
    extras(0)
    keys.type("x")
    expect(prose.locator("p", has_text="x")).to_have_count(1)
    step("Esc goes back to one cursor")

    keys.press("Control+a")
    keys.press("Control+Shift+l")
    extras(2)
    keys.press("Control+x")
    lines("", "", "")
    keys.type("- ")
    extras(2)
    keys.press("Control+v")
    expect(prose.locator("p").nth(1)).to_have_text("- > xsu two")
    step("Ctrl+Shift+L splits lines; cut and paste give each its own back")

    keys.press("Escape")
    keys.press("Control+l")
    keys.type("last")
    keys.press("Control+Alt+ArrowUp")
    keys.type("!")
    lines_now = prose.locator("p").all_inner_texts()
    assert sum("!" in t for t in lines_now) == 2, lines_now
    prose.locator("p").first.click()
    extras(0)
    step("Ctrl+L and Ctrl+Alt+Up; a click drops the extra cursors")

    before = prose.inner_text()
    page.wait_for_timeout(700)
    keys.press("Control+d")
    keys.press("Alt+F3")
    keys.type("zz")
    assert prose.inner_text() != before
    keys.press("Control+z")
    assert prose.inner_text() == before, prose.inner_text()
    step("one undo takes back every place")

    wait_synced(page)
    report()
    browser.close()
