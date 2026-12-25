from pathlib import Path
from playwright.sync_api import sync_playwright
import os
root=Path(__file__).resolve().parents[1]
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox']);page=b.new_page(viewport={'width':940,'height':1150});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.set_content((root/'production-preview.html').read_text(),wait_until='load');page.wait_for_function('!!window.etherealProduction')
 def sel(label,v):page.locator('label').filter(has_text=label).locator('select').select_option(v)
 page.get_by_label('Reduced motion').check();sel('Character','Seraph');sel('Evolution','10');sel('Theme','Void');sel('Placement','Network')
 page.locator('#pending').click();assert 'MEMORY CORE' in page.locator('#summary').inner_text() and 'confirmed false' in page.locator('#summary').inner_text()
 page.locator('#commit').click();assert 'RECONSTRUCTING' in page.locator('#summary').inner_text() and 'confirmed true' in page.locator('#summary').inner_text()
 page.locator('#fail').click();assert 'Error' in page.locator('#summary').inner_text()
 page.locator('#success').click();assert 'Success' in page.locator('#summary').inner_text()
 for i in range(6):page.locator('#spawn').click()
 assert '6 children' in page.locator('#summary').inner_text();sel('Child page','2');assert 'page 2/2' in page.locator('#summary').inner_text()
 sel('Activity','Idle');sel('Experimental form','Neural bloom');page.locator('#question').fill('status?');page.locator('#ask').click();assert 'Local demo only' in page.locator('#answer').inner_text()
 page.get_by_label('ASCII',exact=True).check();assert '▀' not in page.locator('#surface').inner_text()
 page.get_by_label('Enabled',exact=True).uncheck();assert page.locator('#summary').inner_text()=='Disabled';page.get_by_label('Enabled',exact=True).check()
 page.set_viewport_size({'width':375,'height':812});page.wait_for_timeout(200);assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth')
 assert not errors,errors;b.close();print('Production browser PASS: gates, 6 children, paging, settings, experiments, local Q&A, ASCII, disable, responsive width; no JS errors.')
