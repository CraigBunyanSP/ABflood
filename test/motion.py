import asyncio, sys
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        pg = await b.new_page(viewport={'width': 1280, 'height': 860})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html')
        await pg.wait_for_timeout(2500)
        await pg.screenshot(path=f'test/{sys.argv[1]}-a.png')
        await pg.wait_for_timeout(3000)
        await pg.screenshot(path=f'test/{sys.argv[1]}-b.png')
        for i in range(30):
            await pg.mouse.move(300 + i * 20, 300 + i * 5)
            await pg.wait_for_timeout(30)
        await pg.wait_for_timeout(800)
        await pg.screenshot(path=f'test/{sys.argv[1]}-c.png')
        fps = await pg.evaluate("""() => new Promise(r => { let n=0; const s=performance.now(); function f(){ n++; if(performance.now()-s<2000) requestAnimationFrame(f); else r(n/2);} requestAnimationFrame(f); })""")
        print('errors', errs, 'fps', fps)
        await b.close()
asyncio.run(main())
