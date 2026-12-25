from pathlib import Path
import base64, io, re, os
from PIL import Image
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
html=(root/'visual-gallery.html').read_text()
paths=re.findall(r'class="original" href="([^"]+)"',html)
images=re.findall(r'src="data:image/png;base64,([^"]+)"',html)
assert len(paths)==len(images)==17
for path,encoded in zip(paths,images):
    data=base64.b64decode(encoded,validate=True)
    assert data==(root/path).read_bytes(),path
    with Image.open(io.BytesIO(data)) as im: im.load(); assert im.format=='PNG'
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox'])
    page=b.new_page(viewport={'width':1200,'height':800},offline=True)
    page.set_content(html,wait_until='load')
    assert page.evaluate('Array.from(document.images).every(i=>i.complete&&i.naturalWidth>0&&i.naturalHeight>0)')
    assert page.locator('img').count()==17
    page.locator('summary').first.click(); assert page.locator('details').first.get_attribute('open') is None
    page.locator('summary').first.click(); assert page.locator('details').first.get_attribute('open') is not None
    page.set_viewport_size({'width':375,'height':812});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    b.close()
print('PASS: 17 embedded PNGs byte-identical to source; all decoded with Pillow and rendered in offline Chromium; collapse/expand and mobile layout passed.')
