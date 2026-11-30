import asyncio, sys
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--enable-gpu-rasterization'])
        for name, vp in [('d', {'width': 1280, 'height': 860}), ('m', {'width': 390, 'height': 844})]:
            pg = await b.new_page(viewport=vp, device_scale_factor=2 if name=='m' else 1)
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.on('console', lambda m: errs.append(m.text) if m.type=='error' else None)
            await pg.goto('http://localhost:8765/index.html')
            await pg.wait_for_timeout(2500)
            info = await pg.evaluate("() => ({refract: document.documentElement.classList.contains('refract'), filters: document.querySelectorAll('filter').length, bf: getComputedStyle(document.querySelector('.card')).backdropFilter})")
            await pg.mouse.move(vp['width']*0.75, vp['height']*0.35)
            await pg.wait_for_timeout(1200)
            await pg.screenshot(path=f'test/{sys.argv[1]}-{name}.png')
            print(name, info, errs[:3])
        await b.close()
asyncio.run(main())
