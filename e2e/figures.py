# End-to-end test of figures: an .html page dropped on a note shows in place in a sandboxed frame
# that fits its height and follows the theme, the script it loads from a CDN written into it, so
# another device shows it without fetching anything. Run with
#   scripts/e2e http://127.0.0.1:8790/ chromium figures.py
import re
from playwright.sync_api import sync_playwright, expect
from common import BROWSER, OUT, URL, attach, local_date, report, step, sync_now, wait_synced

LIB = "https://cdnjs.cloudflare.com/ajax/libs/fakechart/1.0.0/fakechart.min.js"
PAGE = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Band Kernels</title>
<style>
:root {{ --bg: #ffffff; --ink: #111111; }}
:root[data-theme="dark"] {{ --bg: #101216; --ink: #eceef3; }}
body {{ margin: 0; padding: 12px; background: var(--bg); color: var(--ink); font: 14px sans-serif; }}
#chart {{ height: 400px; background: linear-gradient(#4a3fb3, #1baf7a); }}
</style>
<script src="{LIB}" integrity="sha512-abc" crossorigin="anonymous"></script>
</head><body>
<h1>Band Kernels</h1>
<p id="lib"></p><p id="escape"></p><p id="storage"></p>
<button id="grow">Grow</button>
<div id="chart"></div>
<script>
const say = (id, text) => (document.getElementById(id).textContent = text);
say('lib', window.fakeChart ? 'lib ' + fakeChart.version : 'no lib');
try {{ parent.document.title; say('escape', 'reached the app'); }} catch {{ say('escape', 'kept out'); }}
try {{ localStorage.length; say('storage', 'has storage'); }} catch {{ say('storage', 'no storage'); }}
document.getElementById('grow').onclick = () => (document.getElementById('chart').style.height = '900px');
</script></body></html>"""

drop_page = """({ html, name, x, y }) => {
  const data = new DataTransfer();
  data.items.add(new File([html], name, { type: 'text/html' }));
  const prose = document.querySelector('.day-page .prose');
  prose.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data, clientX: x, clientY: y }));
}"""

frame_height = "document.querySelector('.figure-block iframe').getBoundingClientRect().height"

with sync_playwright() as p:
    browser = getattr(p, BROWSER).launch()
    laptop = browser.new_context(viewport={"width": 1200, "height": 1300}, color_scheme="light")
    page = laptop.new_page()
    attach(page, "laptop")
    fetched = []

    def answer_lib(route):
        fetched.append(route.request.url)
        route.fulfill(status=200, content_type="application/javascript", headers={"Access-Control-Allow-Origin": "*"},
                      body="window.fakeChart = { version: '1.0' };")

    page.route(LIB, answer_lib)
    page.goto(URL)
    wait_synced(page)

    day = local_date(page, -4)
    page.locator(f'.heatmap .cell[data-date="{day}"]').click()
    expect(page).to_have_url(re.compile(day))
    expect(page.locator(".day-page .prose")).to_have_text("")
    page.locator(".journal-rest").click()
    expect(page.locator(".day-page .prose")).to_be_focused()
    page.keyboard.type("Kernels:")
    line = page.locator(".prose > p", has_text="Kernels:").bounding_box()
    page.evaluate(drop_page, {"html": PAGE, "name": "kernels.html", "x": line["x"] + line["width"] - 10, "y": line["y"] + line["height"] / 2})
    figure = page.locator(".prose .figure-block")
    expect(figure).to_have_count(1)
    expect(figure.locator(".figure-title")).to_have_text("Band Kernels")
    frame_el = figure.locator("iframe")
    expect(frame_el).to_have_attribute("sandbox", "allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads")
    expect(frame_el).to_have_attribute("title", "Band Kernels")
    expect(page.locator(".prose > *").nth(1)).to_have_class(re.compile(r"\bnode-figure\b"))
    assert fetched == [LIB], fetched
    step("an .html file dropped on the journal goes in where it's dropped as a figure, named by its <title>, the script it loads fetched once")

    frame = page.frame_locator(".figure-block iframe")
    expect(frame.locator("#lib")).to_have_text("lib 1.0")
    expect(frame.locator("#escape")).to_have_text("kept out")
    expect(frame.locator("#storage")).to_have_text("no storage")
    step("its page runs, with the CDN script written in, but can't reach the app's page or storage")

    # Dragged by its title bar down past its own frame, which lets the drag through, it moves.
    page.locator(".journal-rest").click()
    expect(page.locator(".day-page .prose")).to_be_focused()
    page.keyboard.type("After the figure.")
    after = page.locator(".prose > p", has_text="After the figure.")
    expect(page.locator(".prose > *").nth(2)).to_have_text("After the figure.")
    # In steps, as a hand moves: Playwright's drag_to jumps straight there.
    head = figure.locator(".figure-head").bounding_box()
    box_ = after.bounding_box()
    page.mouse.move(head["x"] + 40, head["y"] + head["height"] / 2)
    page.mouse.down()
    page.mouse.move(head["x"] + 45, head["y"] + head["height"] / 2 + 5, steps=3)
    page.mouse.move(box_["x"] + box_["width"] - 10, box_["y"] + box_["height"] / 2, steps=10)
    page.mouse.up()
    expect(page.locator(".prose > *").nth(1)).to_have_text("After the figure.")
    expect(page.locator(".prose > *").nth(2)).to_have_class(re.compile(r"\bnode-figure\b"))
    expect(figure).to_have_count(1)
    expect(page.frame_locator(".figure-block iframe").locator("#lib")).to_have_text("lib 1.0")
    expect(page.locator("html")).not_to_have_class(re.compile(r"\bdragging\b"))
    step("dragged by its title bar past its own frame, a figure moves, and runs again where it lands")

    page.wait_for_function(f"{frame_height} > 500")
    tall = page.evaluate(frame_height)
    frame.locator("#grow").click()
    page.wait_for_function(f"{frame_height} > {tall + 400}")
    expect(frame.locator("html")).to_have_attribute("data-theme", "light")
    page.emulate_media(color_scheme="dark")
    expect(frame.locator("html")).to_have_attribute("data-theme", "dark")
    expect(frame.locator("body")).to_have_css("background-color", "rgb(16, 18, 22)")
    page.emulate_media(color_scheme="light")
    expect(frame.locator("html")).to_have_attribute("data-theme", "light")
    figure.scroll_into_view_if_needed()
    page.screenshot(path=f"{OUT}/{BROWSER}-figure.png")
    step("the frame grows to fit its page as it changes, with no scrollbar of its own, and the page follows the app's light or dark")

    page.wait_for_timeout(1200)
    sync_now(page)
    phone_ctx = browser.new_context(viewport={"width": 390, "height": 844})
    phone = phone_ctx.new_page()
    attach(phone, "phone")
    phone_fetched = []
    phone.route(LIB, lambda route: (phone_fetched.append(route.request.url), route.abort()))
    phone.goto(f"{URL}#/{day}")
    wait_synced(phone)
    expect(phone.locator(".prose .figure-block iframe")).to_have_count(1, timeout=10000)
    expect(phone.frame_locator(".figure-block iframe").locator("#lib")).to_have_text("lib 1.0")
    assert phone_fetched == [], phone_fetched
    phone.screenshot(path=f"{OUT}/{BROWSER}-figure-phone.png")
    step("it reaches the phone and runs there without fetching the script")

    # Edited in place: the source shows the CDN script linked again, not written in.
    figure.hover()
    figure.get_by_role("button", name="Edit the HTML of Band Kernels").click()
    source = figure.locator("textarea.figure-source")
    expect(source).to_be_focused()
    text = source.input_value()
    assert f'<script src="{LIB}"></script>' in text, text[:400]
    assert "fakeChart = {" not in text and "data-almanac-src" not in text
    edited = text.replace("<title>Band Kernels</title>", "<title>Band Kernels, edited</title>").replace("<h1>Band Kernels</h1>", "<h1>Kernels v2</h1>")
    source.fill(edited)
    source.press("Control+Enter")
    expect(frame.locator("h1")).to_have_text("Kernels v2")
    expect(frame.locator("#lib")).to_have_text("lib 1.0")
    expect(figure.locator(".figure-preview-note")).to_be_visible()
    expect(figure.locator(".figure-title")).to_have_text("Band Kernels")
    figure.scroll_into_view_if_needed()
    page.screenshot(path=f"{OUT}/{BROWSER}-figure-edit.png")
    step("Edit HTML shows the page's source with its CDN script linked again, and Ctrl+Enter previews the edit in the frame")

    figure.get_by_role("button", name="Save").click()
    expect(source).to_have_count(0)
    expect(figure.locator(".figure-preview-note")).to_have_count(0)
    expect(figure.locator(".figure-title")).to_have_text("Band Kernels, edited")
    expect(frame.locator("h1")).to_have_text("Kernels v2")
    expect(frame.locator("#lib")).to_have_text("lib 1.0")
    assert fetched == [LIB], fetched
    step("saved, the figure takes the new page and its <title>, its script written back in without fetching it again")

    after.click()
    page.keyboard.press("Control+z")
    expect(figure.locator(".figure-title")).to_have_text("Band Kernels")
    expect(frame.locator("h1")).to_have_text("Band Kernels")
    page.keyboard.press("Control+Shift+z")
    expect(figure.locator(".figure-title")).to_have_text("Band Kernels, edited")
    expect(frame.locator("h1")).to_have_text("Kernels v2")
    step("undo brings the page from before the edit back, and redo the edit")

    figure.hover()
    with page.expect_download() as download:
        figure.get_by_role("button", name="Export Band Kernels, edited as an HTML file").click()
    assert download.value.suggested_filename == "Band Kernels, edited.html", download.value.suggested_filename
    exported = open(download.value.path(), encoding="utf-8").read()
    assert "<h1>Kernels v2</h1>" in exported and "window.fakeChart = { version: '1.0' };" in exported, exported[:400]
    assert f'src="{LIB}"' not in exported.replace("data-almanac-src", "")
    step("Export saves the page as an .html file named for it, its script written in, so it opens anywhere")

    page.wait_for_timeout(1200)
    sync_now(page)
    sync_now(phone)
    expect(phone.locator(".prose .figure-block .figure-title")).to_have_text("Band Kernels, edited", timeout=10000)
    expect(phone.frame_locator(".figure-block iframe").locator("h1")).to_have_text("Kernels v2")
    expect(phone.frame_locator(".figure-block iframe").locator("#lib")).to_have_text("lib 1.0")
    assert phone_fetched == [], phone_fetched
    step("the edit reaches the phone, which runs it without fetching the script")

    figure.locator(".figure-head").click()
    expect(page.locator(".figure-block.selected")).to_have_count(1)
    page.keyboard.press("Backspace")
    expect(figure).to_have_count(0)
    page.wait_for_timeout(1200)
    sync_now(page)
    sync_now(phone)
    expect(phone.locator(".prose .figure-block")).to_have_count(0)
    step("clicking its title bar selects it, and Backspace removes it, on both devices")

    browser.close()

report()
