# Renders public/logo-small.svg (the bolder small-size helmet) into the PNG app icons. Run after changing the logo:
#   python tools/render-icons.py
# Needs Playwright with Chromium (already used by tests/e2e.py).
import asyncio, pathlib
from playwright.async_api import async_playwright

PUB = pathlib.Path(__file__).resolve().parent.parent / 'public'
SVG = (PUB / 'logo-small.svg').read_text(encoding='utf-8')

def page(size, scale):
    # maskable icons get cropped to a circle by Android: draw the mark smaller on a full dark square
    pad = (1 - scale) / 2 * size
    return f'''<html><body style="margin:0;background:#121212;width:{size}px;height:{size}px">
<div style="position:absolute;left:{pad}px;top:{pad}px;width:{size*scale}px;height:{size*scale}px">{SVG.replace('<svg ', '<svg width="100%" height="100%" ', 1)}</div></body></html>'''

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for name, size, scale, bg in (('icon-192.png', 192, 1, False), ('icon-512.png', 512, 1, False), ('icon-maskable-512.png', 512, 0.8, True)):
            pg = await b.new_page(viewport={'width': size, 'height': size})
            html = page(size, scale) if bg else page(size, scale).replace('background:#121212;', '')
            await pg.set_content(html)
            await pg.screenshot(path=str(PUB / name), omit_background=not bg)
            print('wrote', name)
        await b.close()

asyncio.run(main())
