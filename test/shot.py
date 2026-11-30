import asyncio, sys
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        for name, vp, scheme in [('desktop', {'width': 1100, 'height': 900}, 'light'), ('mobile', {'width': 390, 'height': 844}, 'light'), ('desktop-dark', {'width': 1100, 'height': 900}, 'dark')]:
            pg = await b.new_page(viewport=vp, color_scheme=scheme, device_scale_factor=1)
            errs = []
            pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
            pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto('http://localhost:8765/index.html')
            await pg.wait_for_timeout(1500)
            await pg.screenshot(path=f'test/{sys.argv[1]}-{name}.png', full_page=True)
            # hover test on level chart
            if name == 'desktop':
                await pg.wait_for_timeout(800)
                loc = pg.locator('#chart-level svg')
                await loc.scroll_into_view_if_needed()
                box = await loc.bounding_box()
                await pg.mouse.move(box['x'] + box['width'] * 0.55, box['y'] + box['height'] / 2)
                await pg.wait_for_timeout(200)
                await pg.screenshot(path=f'test/{sys.argv[1]}-hover.png', clip={'x': box['x'] - 20, 'y': box['y'] - 80, 'width': box['width'] + 40, 'height': box['height'] + 100})
            print(name, 'errors:', errs)
        await b.close()
asyncio.run(main())
