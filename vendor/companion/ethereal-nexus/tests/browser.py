from pathlib import Path
import os
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox']);page=b.new_page(viewport={'width':1440,'height':1100});errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
 page.set_content((root/'preview.html').read_text(),wait_until='load');page.wait_for_function('document.querySelectorAll("#labButtons button").length===57');page.locator('#labPause').click()
 for n in [1,2,5,12,50]:
  page.locator('#size').fill(str(n));page.locator('#new').click();assert f'0/{n} tasks' in page.locator('#summary').inner_text()
  for v in ['Colony','Neural universe','Living graph']:page.get_by_role('button',name=v,exact=True).click()
 page.locator('#size').fill('5');page.locator('#new').click();page.get_by_role('button',name='Colony',exact=True).click();page.locator('#step').click();page.locator('#after').select_option('plan');page.locator('#before').select_option('verify');page.locator('#name').fill('Extra memory');page.locator('#kind').select_option('Memory');page.locator('#add').click();assert 'Graph revision accepted' in page.locator('#notice').inner_text();assert '/6 tasks' in page.locator('#summary').inner_text()
 page.locator('#from').select_option('output');page.locator('#to').select_option('verify');page.locator('#connect').click();assert 'Circular dependency' in page.locator('#notice').inner_text()
 for i in range(8):page.locator('#step').click()
 page.screenshot(path=str(root/'reference/preview-colony.png'));page.get_by_role('button',name='Neural universe',exact=True).click();page.screenshot(path=str(root/'reference/preview-neural.png'));page.get_by_role('button',name='Living graph',exact=True).click();page.screenshot(path=str(root/'reference/preview-graph.png'))
 for i in range(30):page.locator('#step').click()
 assert '/7 tasks complete' in page.locator('#summary').inner_text(),page.locator('#summary').inner_text();assert '7/7' in page.locator('#summary').inner_text()
 page.locator('#replay').evaluate('(e)=>{e.value=0;e.dispatchEvent(new Event("input"))}');assert 'Replay revision' in page.locator('#replayLabel').inner_text();assert '0/5 tasks' in page.locator('#summary').inner_text();page.locator('#live').click();assert '7/7' in page.locator('#summary').inner_text()
 page.locator('#zoomIn').click();page.locator('#zoomOut').click();page.locator('#fit').click();page.locator('#theme').select_option('Void');page.locator('#skin').select_option('Seraph');page.locator('#level').fill('10');page.locator('#level').dispatch_event('change');page.get_by_role('button',name='Carry artifact',exact=True).click();page.locator('#lab').screenshot(path=str(root/'reference/preview-motion.png'));page.get_by_role('button',name='Compaction',exact=True).click();page.locator('#lab').screenshot(path=str(root/'reference/preview-compaction.png'))
 for name in ['Portal travel','Fusion','Greeting','Knowledge bloom','Observe user','Operate station','Recovery','Shielding','Evolution']:
  page.get_by_role('button',name=name,exact=True).click();assert name in page.locator('#labDesc').inner_text()
 page.locator('#motion').uncheck();page.locator('#ascii').check();page.set_viewport_size({'width':375,'height':812});page.wait_for_timeout(150);assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');assert not errors,errors
 b.close();print('Browser PASS: graph sizes 1/2/5/12/50, all three views, live task insertion, cycle rejection, automatic recovery, verified completion, replay, zoom/fit, themes, motion selection, reduced motion, ASCII, responsive width, zero JS errors.')
